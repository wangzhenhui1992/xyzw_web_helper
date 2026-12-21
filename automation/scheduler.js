import { Buffer } from "node:buffer";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { gameConfig } from "../src/tasks/config.js";
import {
  allowed,
  clock,
  defaults,
  extraLegacyTimes,
  gameDay,
  isSync,
  scheduledToday,
  validPlan,
  weekStart,
} from "../src/tasks/plan.js";
import { getIdentity, runPlan, TaskError } from "../src/tasks/run.js";
import { connect } from "./session.js";

function seal(key, id, token) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(id));
  const encrypted = Buffer.concat([
    cipher.update(token, "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]);
}
function open(key, id, bytes) {
  const decipher = createDecipheriv("aes-256-gcm", key, bytes.slice(0, 12));
  decipher.setAAD(Buffer.from(id));
  decipher.setAuthTag(bytes.slice(12, 28));
  return Buffer.concat([
    decipher.update(bytes.slice(28)),
    decipher.final(),
  ]).toString();
}
const requireValue = (ok, reason) => {
  if (!ok) throw new TaskError(reason);
};
const clean = (s, max = 60) =>
  typeof s === "string" ? s.trim().slice(0, max) : "";
const encode = JSON.stringify;
export function createScheduler({
  path,
  key,
  transport = connect,
  configuration = gameConfig,
  now = Date.now,
  sleep,
}) {
  requireValue(Buffer.isBuffer(key) && key.length === 32, "需要 32 字节密钥");
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA foreign_keys=ON;
 PRAGMA secure_delete=ON;
 CREATE TABLE IF NOT EXISTS roles(
 id TEXT PRIMARY KEY,gameId TEXT UNIQUE NOT NULL,name TEXT,server TEXT,secret BLOB NOT NULL,
 plan TEXT NOT NULL,view TEXT,lastSlot TEXT);
 CREATE TABLE IF NOT EXISTS spend(gameId TEXT,day TEXT,kind TEXT,used INTEGER,PRIMARY KEY(gameId,day,kind));
 CREATE TABLE IF NOT EXISTS runs(
 n INTEGER PRIMARY KEY,id TEXT REFERENCES roles(id) ON DELETE CASCADE, day TEXT, mode TEXT,kind TEXT,
 start INTEGER, end INTEGER,status TEXT, note TEXT, results TEXT);
 CREATE INDEX IF NOT EXISTS history ON runs(id,n DESC);
 UPDATE runs SET status='failed',note='服务重启，请重新同步' WHERE status IN ('running','queued');`);
  const jobs = new Map();
  const holds = new Map();
  const authorizing = new Set();
  let active = false;
  const row = (id) => db.prepare("SELECT * FROM roles WHERE id=?").get(id);
  function ensureIdle(id) {
    requireValue(
      !jobs.has(id) && !authorizing.has(id),
      "角色正在排队或执行，请先停止",
    );
  }
  function inUse(id) {
    return (holds.get(id) ?? 0) > now();
  }
  function hold(id) {
    if (!row(id) && !authorizing.has(id)) return;
    ensureIdle(id);
    holds.set(id, now() + 90000);
  }
  async function authorize({ id, name, server, token, roleId }) {
    requireValue(
      typeof id === "string" &&
        /^[\w.-]{1,128}$/.test(id) &&
        typeof token === "string" &&
        token.length >= 8 &&
        token.length <= 16384 &&
        clean(name),
      "授权资料不完整",
    );
    ensureIdle(id);
    requireValue(!inUse(id), "请断开前台游戏连接，等待接管保护结束");
    authorizing.add(id);
    let session;
    try {
      session = await transport(token);
      const gameId = getIdentity((await session.send("role_getroleinfo")).role);
      const previous = row(id);
      requireValue(
        (!roleId || String(roleId) === gameId) &&
          (!previous || previous.gameId === gameId),
        "与原角色 ID 不一致",
      );
      requireValue(
        !db
          .prepare("SELECT id FROM roles WHERE gameId=? AND id<>?")
          .get(gameId, id),
        "此游戏角色已授权，请勿重复绑定",
      );
      const plan = previous ? JSON.parse(previous.plan) : defaults();
      plan.enabled = false;
      db.prepare(
        `INSERT INTO roles(id,gameId,name,server,secret,plan) VALUES(?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET secret=excluded.secret,name=excluded.name,server=excluded.server,plan=excluded.plan`,
      ).run(
        id,
        gameId,
        clean(name),
        clean(server),
        seal(key, `${id}:${gameId}`, token),
        encode(plan),
      );
      return gameId;
    } finally {
      session?.close();
      authorizing.delete(id);
    }
  }
  function configure(id, plan) {
    ensureIdle(id);
    requireValue(validPlan(plan), "任务或时间设置无效");
    const {
      enabled,
      times,
      tasks,
      spend,
      weekdays,
      campSettings,
      legacyExtra,
    } = plan;
    requireValue(
      db.prepare("UPDATE roles SET plan=? WHERE id=?").run(
        encode({
          enabled,
          times: times.toSorted(),
          tasks,
          spend,
          weekdays,
          campSettings,
          legacyExtra,
        }),
        id,
      ).changes,
      "角色未授权",
    );
  }
  function stop(id) {
    const job = jobs.get(id);
    if (job) {
      job.cancelled = true;
      job.session?.close();
      if (!job.started) {
        finish(job, "stopped", "已取消排队");
        jobs.delete(id);
      }
    }
  }
  function revoke(id) {
    requireValue(!authorizing.has(id), "正在核验授权，请稍后再试");
    stop(id);
    db.prepare("DELETE FROM roles WHERE id=?").run(id);
    holds.delete(id);
  }
  function reserve(gameId, day, kind, count, max) {
    return (
      db
        .prepare(
          `INSERT INTO spend VALUES(?,?,?,?) ON CONFLICT(gameId,day,kind)
    DO UPDATE SET used=used+excluded.used WHERE used+excluded.used<=?`,
        )
        .run(gameId, day, kind, count, max).changes === 1
    );
  }
  function enqueue(id, mode, slot = null) {
    const account = row(id);
    requireValue(
      account && allowed(JSON.parse(account.plan), mode),
      "请先授权并启用该任务",
    );
    ensureIdle(id);
    requireValue(!inUse(id), "前台正在使用此角色，请断开连接并等待保护结束");
    const day = gameDay(now());
    const job = { id, day, mode, slot };
    db.exec("BEGIN IMMEDIATE");
    try {
      if (slot && mode === "all")
        db.prepare("UPDATE roles SET lastSlot=? WHERE id=?").run(slot, id);
      job.n = db
        .prepare(
          "INSERT INTO runs(id,day,mode,kind,start,status,note,results) VALUES(?,?,?,?,?,'queued','等待执行','{}')",
        )
        .run(id, day, mode, slot ? "auto" : "manual", now()).lastInsertRowid;
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    jobs.set(id, job);
    void drain();
  }
  function finish(job, status, note) {
    db.prepare("UPDATE runs SET status=?,end=?,note=? WHERE n=?").run(
      status,
      now(),
      note,
      job.n,
    );
  }
  async function perform(job) {
    const { id, day, n, mode } = job;
    const account = row(id);
    job.started = true;
    const check = () =>
      requireValue(!job.cancelled && day === gameDay(now()), "跨日或已取消");
    try {
      check();
      db.prepare(
        "UPDATE runs SET status='running',note='读取游戏状态' WHERE n=?",
      ).run(n);
      const { raw, battleVersion } = await configuration();
      check();
      job.session = await transport(
        open(key, `${id}:${account.gameId}`, account.secret),
      );
      check();
      job.session.battleVersion = battleVersion;
      const outcome = await runPlan({
        session: job.session,
        mode,
        scheduled: Boolean(job.slot),
        previous: JSON.parse(account.view),
        plan: JSON.parse(account.plan),
        config: raw,
        roleId: account.gameId,
        sleep,
        check,
        now,
        reserve: (...args) => reserve(account.gameId, ...args),
        report: (view, results) => {
          check();
          db.prepare("UPDATE roles SET view=? WHERE id=?").run(
            encode(view),
            id,
          );
          db.prepare(
            "UPDATE runs SET results=?,note='已回读进度' WHERE n=?",
          ).run(encode(results), n);
        },
      });
      const pending = Object.values(outcome.results).some((r) =>
        ["sent", "deferred"].includes(r.status),
      );
      finish(
        job,
        pending ? "partial" : "done",
        pending
          ? "部分项目待确认"
          : isSync(mode)
            ? "进度已同步"
            : "本轮核对结束",
      );
    } catch (e) {
      const reason =
        e instanceof TaskError ? e.message : "执行中断，请检查配置与登录状态";
      finish(
        job,
        job.cancelled ? "stopped" : "failed",
        job.cancelled ? "已停止" : reason,
      );
    } finally {
      job.session?.close();
      jobs.delete(id);
    }
  }
  async function drain() {
    if (active) return;
    active = true;
    try {
      while (jobs.size) await perform(jobs.values().next().value);
    } finally {
      active = false;
    }
  }
  function tick() {
    const day = gameDay(now());
    db.prepare("DELETE FROM spend WHERE day<?").run(day);
    db.prepare("DELETE FROM runs WHERE start<?").run(now() - 14 * 86400000);
    for (const { id, lastSlot, plan } of db
      .prepare("SELECT id,lastSlot,plan FROM roles ORDER BY rowid")
      .all()) {
      const schedule = JSON.parse(plan);
      const { enabled, times } = schedule;
      if (!scheduledToday(schedule, now())) continue;
      if (!enabled || jobs.has(id) || inUse(id) || authorizing.has(id))
        continue;
      // Coalesce missed slots into one reconciliation after a restart or foreground session.
      const due = times.filter((t) => t <= clock(now())).at(-1);
      const slot = `${day} ${due}`;
      if (due && (!lastSlot || slot > lastSlot)) {
        enqueue(id, "all", slot);
        continue;
      }
      if (!schedule.legacyExtra || !schedule.tasks.includes("legacy-hangup"))
        continue;
      const collect = extraLegacyTimes.filter((t) => t <= clock(now())).at(-1);
      if (!collect) continue;
      // A general run already checks exploration. Do not displace the regular
      // schedule or replay interrupted collections after restart.
      const cutoff = Date.parse(`${day}T${collect}:00+08:00`);
      const ran = db
        .prepare(
          "SELECT 1 FROM runs WHERE id=? AND start>=? AND mode IN ('all','legacy-hangup') LIMIT 1",
        )
        .get(id, cutoff);
      if (!ran) enqueue(id, "legacy-hangup", `${day} ${collect}`);
    }
  }
  function status() {
    const day = gameDay(now());
    const roles = db
      .prepare(
        "SELECT id,name,server,gameId,plan,view FROM roles ORDER BY rowid",
      )
      .all()
      .map((r) => {
        const view = JSON.parse(r.view);
        return {
          ...r,
          plan: JSON.parse(r.plan),
          view: view?.day === day ? view : null,
          weekView:
            view?.day !== day && view?.updated >= weekStart(now())
              ? {
                  roleId: view.roleId,
                  updated: view.updated,
                  weekly: view.weekly,
                  deepSea: view.deepSea,
                  passes: { "pass-weekly": view.passes?.["pass-weekly"] },
                }
              : null,
          held: inUse(r.id),
          busy: jobs.has(r.id),
        };
      });
    const runs = db
      .prepare("SELECT * FROM runs WHERE day=? ORDER BY n DESC LIMIT 500")
      .all(day)
      .map((r) => ({ ...r, results: JSON.parse(r.results) }));
    return { day, roles, runs };
  }
  return {
    status,
    authorize,
    configure,
    revoke,
    stop,
    enqueue,
    tick,
    hold,
    close: () => db.close(),
  };
}
