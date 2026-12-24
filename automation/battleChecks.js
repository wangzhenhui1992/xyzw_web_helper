import {
  allowed,
  gameDay,
  gameWeekday,
  weeklyIds,
  weekStart,
} from "../src/tasks/plan.js";

// Only a verified game identity can mark a fight. A new receipt replaces the
// preliminary intent without resetting the retry budget of an existing check.
export function createBattleChecks(db, now) {
  db.exec(`CREATE TABLE IF NOT EXISTS battle_checks (
    gameId TEXT NOT NULL REFERENCES roles(gameId) ON DELETE CASCADE,
    task TEXT NOT NULL, proof TEXT NOT NULL, at INTEGER NOT NULL,
    retryAt INTEGER, attempts INTEGER NOT NULL, PRIMARY KEY(gameId,task))`);
  const save = db.prepare(`INSERT INTO battle_checks VALUES(?,?,?,?,?,0)
    ON CONFLICT(gameId,task) DO UPDATE SET proof=excluded.proof`);
  const clear = db.prepare(
    "DELETE FROM battle_checks WHERE gameId=? AND task=?",
  );
  const all = db.prepare("SELECT * FROM battle_checks WHERE gameId=?");
  const take =
    db.prepare(`UPDATE battle_checks SET attempts=attempts+1, retryAt=?
    WHERE gameId=? AND task=? AND retryAt<=?`);
  function current({ task, at }) {
    if (task === "dream-team") return true;
    const period = task === "deep-auto" ? weekStart : gameDay;
    return period(at) === period(now());
  }
  const outstanding = (gameId) =>
    all
      .all(gameId)
      .filter(
        (row) =>
          current(row) &&
          (row.task !== "dream-team" ||
            !(JSON.parse(row.proof).until <= now())),
      );
  // Daily tasks can keep a mixed plan active outside its weekly slots.
  const auto = (plan, task, dreamUntil) =>
    plan.enabled &&
    allowed(plan, task) &&
    (!weeklyIds.includes(task) ||
      !plan.weekdays ||
      plan.weekdays.includes(gameWeekday(now()))) &&
    !(task === "dream-team" && dreamUntil > now());
  return {
    mark(gameId, task, proof) {
      if (!proof) return clear.run(gameId, task);
      if (proof.roleId !== gameId) throw new Error("待核对挑战与角色不符");
      save.run(gameId, task, JSON.stringify(proof), now(), now() + 60000);
    },
    proofs(gameId) {
      return Object.fromEntries(
        all.all(gameId).map(({ task, proof }) => [task, JSON.parse(proof)]),
      );
    },
    // Consume a retry before the read, including a possible disconnect or crash.
    // The normal schedule and manual reads can still reconcile a later update.
    claim(gameId, plan, dreamUntil) {
      const time = now();
      let due = false;
      for (const { task, retryAt, attempts } of outstanding(gameId)) {
        if (!retryAt || retryAt > time || !auto(plan, task, dreamUntil))
          continue;
        if (
          take.run(attempts === 0 ? time + 300000 : null, gameId, task, time)
            .changes
        )
          due = true;
      }
      return due;
    },
    status(gameId, plan, dreamUntil) {
      return Object.fromEntries(
        outstanding(gameId).map(({ task, at, retryAt }) => [
          task,
          {
            at,
            note:
              task === "dream-team"
                ? "梦境挑战已发起，等待读取本期进度"
                : "灯神挑战已发起，等待核对次数和层数",
            ...(retryAt && auto(plan, task, dreamUntil) ? { retryAt } : {}),
          },
        ]),
      );
    },
  };
}
