import { gameDay } from "../src/tasks/plan.js";
import { buildCalendar, selectSchedule } from "../src/tasks/schedule.js";

// Keep one durable high-water mark per task. A daily run must not consume a
// later contest or suppress a collection whose season started during the day.
export function createTimetable(db, configuration, now) {
  if (
    !db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='task_slots'",
      )
      .get()
  ) {
    db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE task_slots (
        id TEXT REFERENCES roles(id) ON DELETE CASCADE,
        task TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(id,task));
      INSERT INTO task_slots(id,task,at)
        SELECT r.id, j.key, max(r.start) FROM runs r,json_each(r.results) j
        WHERE r.kind='auto' AND j.key NOT LIKE 'claim-%'
        GROUP BY r.id,j.key;
      COMMIT;`);
  }
  const list = db.prepare("SELECT task,at FROM task_slots WHERE id=?");
  const mark = db.prepare(`INSERT INTO task_slots VALUES(?,?,?)
     ON CONFLICT(id,task) DO UPDATE SET at=max(at,excluded.at)`);
  const failed = db.prepare(`SELECT COALESCE(end,start) AS stamp FROM runs
    WHERE id=? AND kind='auto' AND status='failed' ORDER BY n DESC LIMIT 1`);
  let calendar = [];
  let error;
  let rules;
  let expires = 0;
  let loading;
  const ready = () => now() < expires;
  async function refresh() {
    if (!loading)
      loading = Promise.resolve()
        .then(configuration)
        .then(({ raw }) => {
          const time = now();
          calendar = buildCalendar(raw, time);
          error = undefined;
          rules = {
            ModuleConf: raw.ModuleConf,
            ActivityConf: raw.ActivityConf,
          };
          expires = Math.min(
            time + 1800000,
            Date.parse(`${gameDay(time)}T00:00:00+08:00`) + 86400000,
          );
        })
        .catch(() => {
          // Do not plan from a stale calendar when the official feed is unavailable.
          calendar = [];
          error = "排程配置暂不可用，后台将在 1 分钟后重试";
          expires = now() + 60000;
        })
        .finally(() => {
          loading = null;
        });
    return loading;
  }
  function select(id, plan, until, cooldownUntil = 0) {
    const time = now();
    const marks = Object.fromEntries(
      list.all(id).map(({ task, at }) => [task, at]),
    );
    // Do not move the durable slot mark: an updated schedule or a new period
    // must remain eligible. Both the UI and the job queue use this projection.
    if (
      Number.isSafeInteger(until) &&
      until > time &&
      until <= time + 172800000
    )
      marks["dream-team"] = Math.max(marks["dream-team"] ?? 0, until - 1);
    const { due, upcoming } = selectSchedule(calendar, plan, time, marks);
    if (due.length) {
      // Leave untouched items pending after a failed batch, with time to cool down.
      const retryAt = Math.max(
        (failed.get(id)?.stamp ?? 0) + 300000,
        cooldownUntil,
      );
      if (time < retryAt) {
        for (const slot of due) {
          if (retryAt < slot.until) upcoming[slot.id] = retryAt;
          else delete upcoming[slot.id];
        }
        return { due: [], upcoming };
      }
    }
    return { due, upcoming };
  }
  return {
    ready,
    get error() {
      return error;
    },
    get rules() {
      return rules;
    },
    refresh,
    select,
    record(id, slot) {
      mark.run(id, slot.id, slot.at);
    },
  };
}
