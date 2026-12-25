import { gameDay, weekStart } from "./plan.js";
import { batchThrottle, reviewResult } from "./results.js";

// Towers are persistent progress, independent of the ten daily point goals.
// One cell per tower combines the chapter rewards and optional challenge.
export const towers = {
  "tower-rewards": { challenge: "tower", name: "咸将塔", energy: "小鱼干" },
  "evo-tower-rewards": {
    challenge: "evo-fight",
    name: "变异咸将塔",
    energy: "怪异鱼干",
  },
};
export const bossTargets = { "daily-boss": 3, "club-boss": 2 };

const unresolved = ["deferred", "sent", "failed"];
function confirmed(id, item, issue) {
  // A fresh personal camp count verifies the previous attempt even below the cap.
  return (
    ["completed", "checked"].includes(item.status) ||
    (id === "camp-attack" &&
      issue?.status === "deferred" &&
      item.status === "available")
  );
}
// Today's older runs have no structured count. Only use their explicit
// confirmations, never a reservation or an exhausted assistant budget.
function bossBattles(id, item, previous) {
  if (id === "daily-boss") {
    const count =
      item.battles ??
      Number(
        item.status === "completed" &&
          item.note?.match(/^已核实本轮咸王挑战 ([1-3]) 场$/)?.[1],
      );
    return (previous ?? 0) + (Number.isInteger(count) && count > 0 ? count : 0);
  }
  if (Number.isInteger(item.battles)) return item.battles;
  if (
    (item.status === "completed" &&
      item.note === "军团首领免费次数已确认 2/2") ||
    (item.status === "skipped" && item.note === "军团首领免费次数已用完")
  )
    return 2;
}
// Only these preflight outcomes prove nothing was submitted. Preserve any
// earlier unresolved write to the same task and the original run history.
function noAction(id, item) {
  return (
    (id === "gacha" &&
      [
        "免费单抽记录缺失，未抽取",
        "无法核实当日免费单抽",
        "免费单抽资格未确认，本轮未抽取",
      ].includes(item.note)) ||
    (id === "study" &&
      item.status === "blocked" &&
      /^第 \d+ 题.*与官方题库不符，.*未提交答案，今日不重开$/.test(item.note))
  );
}

export function dreamEnd(view, latest, now) {
  const team = view?.dreamTeam;
  const end = team?.terminal;
  if (end && end.until > now && end.beginTime * 1000 <= view.updated)
    return end;
  if (team?.cleared || team?.floor === 201)
    return { cleared: true, reason: "梦境已通关" };
  // Older snapshots had neither HP nor a period id. Only the exact same-day
  // terminal result from the scheduler can stand in for a missing marker.
  if (
    !end &&
    latest?.status === "skipped" &&
    latest.note === "本期梦境咸将均已阵亡" &&
    gameDay(latest.at) === gameDay(now) &&
    view?.updated >= latest.at &&
    view.dream === "本期已选将" &&
    team?.ids?.length &&
    !team.beginTime
  )
    return { cleared: false, reason: latest.note };
  return null;
}

export function taskReview(
  { history, view, weekView, locks, busy, pendingChecks = {} },
  now,
) {
  const notices = {};
  const latest = {};
  const issues = {};
  const actions = {};
  const passes = {};
  const live = busy && history[0]?.status === "running" ? history[0] : null;
  const interrupted = (run) => ({
    status: "deferred",
    note: run?.status === "failed" ? run.note : "已中止，结果待核实",
  });
  // A later run may only check a different task. A skipped task also says
  // nothing about an earlier write whose acknowledgement never arrived.
  for (const run of history.toReversed()) {
    const entries = Object.entries(run.results ?? {});
    // Recovery of the connection clears the batch-level throttle only. The
    // result of any specific request still needs its own confirmation.
    if (
      issues.all?.throttled &&
      (run.status === "done" || (run.status === "partial" && entries.length))
    )
      delete issues.all;
    let affected = false;
    for (const [id, result] of entries) {
      let item =
        result.status === "running" && run !== live
          ? { ...result, ...interrupted(run) }
          : reviewResult(id, result);
      if (noAction(id, item)) {
        item = { ...item, status: "skipped" };
        if (!locks[id]) notices[id] = { ...item, at: run.start };
      } else if (item.status !== "running") delete notices[id];
      const previous = latest[id];
      latest[id] = { ...item, at: run.start };
      if (bossTargets[id])
        latest[id].battles = bossBattles(id, item, previous?.battles);
      if (unresolved.includes(item.status)) {
        issues[id] = latest[id];
        affected = true;
      } else if (item.status === "blocked") {
        // A failed preflight cannot resolve an earlier uncertain purchase.
        // Camp formation checks run after reading today's personal attack count.
        if (
          id === "camp-attack" ||
          !issues[id] ||
          issues[id].status === "blocked"
        )
          issues[id] = latest[id];
        affected = true;
      } else if (confirmed(id, item, issues[id])) delete issues[id];
    }
    // Connection and initial read errors can occur before the first step.
    const mode = run.mode || "all";
    if (
      run.reviewOf == null &&
      !affected &&
      (run.status === "failed" || (run.status === "partial" && !entries.length))
    ) {
      const throttled = mode === "all" && run.note === batchThrottle;
      const note = !throttled
        ? run.note
        : run.kind === "auto"
          ? "本轮限流（200400），冷却 5～6 分钟后仅续做时段内未开始的项目"
          : "本轮限流（200400），请稍后同步进度再补做";
      issues[mode] = { at: run.start, status: run.status, note, throttled };
    } else if (run.status === "done" && !run.results?.[mode])
      delete issues[mode];
  }

  const entries = {
    ...view?.passes,
    "pass-weekly": weekView?.passes?.["pass-weekly"],
  };
  for (const [id, snapshot] of Object.entries(entries)) {
    if (!snapshot || locks[id]) continue;
    const entry = reviewResult(id, snapshot);
    const challenge = towers[id]?.challenge;
    if (
      (entry.until && now >= entry.until) ||
      (entry.at &&
        (id === "pass-weekly"
          ? entry.at < weekStart(now)
          : gameDay(entry.at) !== gameDay(now)))
    ) {
      for (const key of [id, challenge].filter(Boolean)) {
        if (latest[key]?.at <= entry.at) delete latest[key];
        if (issues[key]?.at <= entry.at) delete issues[key];
      }
      continue;
    }
    // A tower challenge and its chapter rewards share one progress cell.
    const owner =
      challenge && latest[challenge]?.at >= (latest[id]?.at ?? 0)
        ? challenge
        : id;
    const running = live?.results?.[owner]?.status === "running";
    const item =
      entry.status === "running" && !running
        ? {
            ...entry,
            status: "deferred",
            note: issues[owner]?.note || "已中止，结果待核实",
          }
        : entry;
    passes[id] = item;
    if (item.at < latest[owner]?.at) continue;
    if (unresolved.includes(item.status)) issues[owner] ??= item;
    else if (confirmed(id, item, issues[id])) delete issues[id];
  }
  const dreamEnded = dreamEnd(view, latest["dream-team"], now);
  for (const [id, check] of Object.entries(pendingChecks)) {
    if (live?.results?.[id]?.status === "running") continue;
    issues[id] = {
      ...(issues[id] ?? { at: check.at, note: check.note, status: "deferred" }),
      retryAt: check.retryAt,
    };
  }
  for (const [id, item] of Object.entries(issues)) {
    if (locks[id]) {
      delete issues[id];
      continue;
    }
    if (id.startsWith("claim-")) {
      const goal = view?.states?.find((g) => String(g.id) === id.slice(6));
      if (
        locks.points ||
        locks[goal?.condition] ||
        (view?.updated >= item.at && goal?.status === "claimed")
      )
        delete issues[id];
      continue;
    }
    // Daily points alone cannot confirm a batch size or the price paid.
    if (item.verifySpend || !(view?.updated >= item.at)) continue;
    if (
      ["genie-auto", "deep-auto"].includes(id) &&
      !pendingChecks[id] &&
      view.genieReview?.at >= item.at &&
      Number.isSafeInteger(view.genieReview[id]) &&
      /^(?:本轮已核实 \d+ 场，通过 \d+ 层 · )?灯神战斗结果、挑战次数或通关层数不一致，已停止$/.test(
        item.note,
      )
    ) {
      const used = view.genieReview[id];
      const task = id === "deep-auto" ? "深海灯神本周" : "四阵营灯神今日";
      const floors = view.genieReview.floors?.[id];
      const detail = !floors
        ? ""
        : id === "deep-auto"
          ? `，已过 ${floors[0]} 层`
          : `，魏/蜀/吴/群分别已过 ${floors.join("/")} 层`;
      issues[id] = {
        ...item,
        historyOnly: true,
        note: `${task}已挑战 ${used}/10${detail}，旧记录缺少战前数据，无法确认当场胜负。未补发挑战`,
      };
    }
    const team = view.dreamTeam;
    if (
      id === "dream-team" &&
      !pendingChecks[id] &&
      view.dream === "本期已选将" &&
      team?.reviewedAt >= item.at &&
      team.beginTime * 1000 <= team.reviewedAt &&
      team.ids.length &&
      Number.isInteger(team.floor) &&
      team.floor >= 1 &&
      team.floor <= 200 &&
      /^(?:已核实选将 5 名 · )?梦境战斗结果待核对$/.test(item.note)
    )
      issues[id] = {
        ...item,
        historyOnly: true,
        note: `本期梦境第 ${team.floor} 层，旧记录缺少战前数据，无法确认当场胜负。未补发挑战`,
      };
    const goal = view.states?.find((g) => String(g.condition) === id);
    if (
      id === "13"
        ? view.arena === 3
        : ["claimed", "claimable"].includes(goal?.status) ||
          (id === "points" && view.daily?.unclaimed?.length === 0) ||
          (id === "weekly-points" && view.weekly?.unclaimed?.length === 0) ||
          (id === "club-boss" && view.clubBoss === 2) ||
          (id === "deep-sea" && view.deepSea?.claimed) ||
          (id === "dream-team" && dreamEnded) ||
          view.confirmedTasks?.includes(id) ||
          id === "sync"
    )
      delete issues[id];
  }
  for (const [id, item] of Object.entries(latest)) {
    if (
      (unresolved.includes(item.status) || item.status === "blocked") &&
      !issues[id]
    )
      delete latest[id];
  }
  for (const [id, item] of Object.entries(issues)) {
    if (item.status !== "blocked") continue;
    delete issues[id];
    actions[id] = item;
  }
  return { latest, issues, actions, passes, notices, dreamEnded };
}
