import {
  allowed,
  gameDay,
  gameWeekday,
  scheduledToday,
  weeklyIds,
} from "../src/tasks/plan.js";
import { taskReview } from "../src/tasks/taskReview.js";

// Link an automatic read to the original run in the same transaction as
// admission. A disconnect or restart spends a retry, never creating a new
// source from the review itself. Hand-back has its own (negative) key.
export function createProgressReviews(db, now) {
  const latest = db.prepare(
    "SELECT n,status FROM runs WHERE id=? AND day=? ORDER BY n DESC LIMIT 1",
  );
  const history = db.prepare(
    "SELECT n,mode,kind,start,end,status,note,results,reviewOf FROM runs WHERE id=? AND day=? ORDER BY n DESC",
  );
  const cached = new Map();
  function next(account, plan, checks) {
    const { id, needsSync } = account;
    const time = now();
    if (!plan.enabled || !scheduledToday(plan, time)) return;
    const day = gameDay(time);
    const last = latest.get(id, day);
    if (!last && !needsSync) return;
    if (last?.status === "running" || last?.status === "queued") return;
    const key = [
      day,
      account.revision,
      needsSync,
      last?.n,
      Object.keys(checks).join(","),
    ].join("/");
    const seen = cached.get(id);
    if (seen?.key === key && time < seen.until) return seen.review;
    const runs = history
      .all(id, day)
      .map((r) => ({ ...r, results: JSON.parse(r.results) }));
    const snapshot = JSON.parse(account.view);
    const view =
      snapshot?.roleId === account.gameId && snapshot.day === day
        ? snapshot
        : null;
    const until = Math.min(
      ...Object.values(view?.passes ?? {})
        .map((x) => x?.until)
        .filter((x) => x > time),
    );
    const review = planReview({ runs, view, needsSync, checks, plan, time });
    cached.set(id, { key, until, review });
    return review;
  }
  return { next, remove: (id) => cached.delete(id) };
}

function planReview({ runs, view, needsSync, checks, plan, time }) {
  const original = runs.filter((r) => r.reviewOf == null);
  let source;
  let tasks;
  if (needsSync) {
    source = original[0];
  } else {
    const { issues } = taskReview(
      {
        history: runs,
        view,
        weekView: view,
        locks: view?.locks ?? {},
        pendingChecks: checks,
      },
      time,
    );
    tasks = Object.keys(issues).filter((id) => {
      if (checks[id] || issues[id].historyOnly || issues[id].throttled)
        return false;
      const goal = id.startsWith("claim-") ? "points" : id;
      return (
        allowed(plan, goal) &&
        (!weeklyIds.includes(goal) ||
          !plan.weekdays ||
          plan.weekdays.includes(gameWeekday(time)))
      );
    });
    // Keep one source for the whole group even if only some tasks were
    // resolved by the first read. Never follow up a cancelled job.
    source = original.find(
      (run) =>
        ["partial", "failed"].includes(run.status) &&
        tasks.some(
          (id) =>
            run.mode === id ||
            ["deferred", "sent", "failed", "running"].includes(
              run.results[id]?.status,
            ),
        ),
    );
    if (!source) return;
  }
  const key = needsSync ? -(source?.n ?? 1) : source.n;
  // One grouped read also used a retry for any older unresolved source.
  // When the newest source settles, the older item must not get a new budget.
  const reads = runs.filter((r) =>
    needsSync ? r.reviewOf === key : r.reviewOf >= key,
  );
  // A failed hand-back protects the whole plan. Continue at a low rate
  // until a verified read clears that gate, without retrying any writes.
  if (!needsSync && reads.length >= 2) return;
  const last = reads[0] ?? source;
  const delay =
    reads.length >= 2
      ? 1800000
      : reads.length || last?.status === "failed"
        ? 300000
        : 60000;
  return {
    source: key,
    at: last ? (last.end ?? last.start) + delay : time,
    tasks,
  };
}
