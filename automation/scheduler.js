import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { gameConfig } from "../src/tasks/config.js";
import {
  allowed,
  cupLabel,
  defaults,
  gameDay,
  options,
  scheduledToday,
  validPlan,
  weekStart,
} from "../src/tasks/plan.js";
import { runSummary } from "../src/tasks/results.js";
import {
  currentStep,
  getIdentity,
  runPlan,
  TaskError,
  taskFailure,
} from "../src/tasks/run.js";
import { runTower } from "../src/tasks/tower.js";
import { roleLevels, taskLocks } from "../src/tasks/unlocks.js";
import { createBattleChecks } from "./battleChecks.js";
import { createConnections, databaseBusy } from "./connections.js";
import { createProgressReviews } from "./progressReviews.js";
import { createRenewals } from "./renewal.js";
import { connect, ConnectionError, expiredLogin } from "./session.js";
import { createTimetable } from "./timetable.js";
import { open, seal } from "./vault.js";
import { createWorkspace } from "./workspace.js";

export class PlanConflict extends TaskError {}
const changed = "托管角色或计划已变化，请刷新并重新核对授权";
const validOwner = (owner) =>
  typeof owner === "string" && /^[\w.:-]{1,128}$/.test(owner);

const requireValue = (ok, reason) => {
  if (!ok) throw new TaskError(reason);
};
const clean = (s, max = 60) =>
  typeof s === "string" ? s.trim().slice(0, max) : "";
const encode = JSON.stringify;
// One-time upgrade for the previous complete free preset only. Freeze the
// old list so later additions cannot expand whom the migration affects.
function addTowerRewards(db) {
  if (db.prepare("PRAGMA user_version").get().user_version !== 0) return;
  const free = [
    "2",
    "3",
    "4",
    "5",
    "6",
    "13",
    "14",
    "points",
    "weekly-points",
    "signin",
    "club",
    "camp",
    "gift",
    "cards",
    "collection",
    "gacha",
    "mail",
    "tickets",
    "sweeps",
    "pass-weekly",
    "peach",
    "deep-sea",
    "weird-tower-free",
    "weird-tower-tasks",
    "legacy-hangup",
    "monthly-progress",
  ];
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(
      `UPDATE roles SET plan=json_insert(plan,'$.tasks[#]','tower-rewards','$.tasks[#]','evo-tower-rewards')
      WHERE json_extract(plan,'$.enabled')=1
        AND json_extract(plan,'$.spend')='[]'
        AND json_extract(plan,'$.weekdays')='[1,2,3,4,5,6,7]'
        AND coalesce(json_extract(plan,'$.legacyExtra'),0)=0
        AND json_extract(plan,'$.tasks')=?`,
    ).run(encode(free));
    db.exec("PRAGMA user_version=1; COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
export function createScheduler({
  path,
  key,
  transport = connect,
  exchange,
  configuration = gameConfig,
  loadMarket,
  random = Math.random,
  now = Date.now,
  sleep,
}) {
  requireValue(Buffer.isBuffer(key) && key.length === 32, "需要 32 字节密钥");
  // Give short-lived readers time to finish without blocking every workspace
  // on the shared event loop for a full scheduling interval.
  const db = new DatabaseSync(path, { timeout: 100 });
  db.exec(`PRAGMA foreign_keys=ON;
 PRAGMA secure_delete=ON;
 CREATE TABLE IF NOT EXISTS roles(
 id TEXT PRIMARY KEY,gameId TEXT UNIQUE NOT NULL,name TEXT,server TEXT,secret BLOB NOT NULL,
 plan TEXT NOT NULL,view TEXT,lastSlot TEXT);
 CREATE TABLE IF NOT EXISTS role_levels(
 id TEXT PRIMARY KEY REFERENCES roles(id) ON DELETE CASCADE, levels TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS spend(gameId TEXT,day TEXT,kind TEXT,used INTEGER,PRIMARY KEY(gameId,day,kind));
 CREATE TABLE IF NOT EXISTS task_cooldown(id INTEGER PRIMARY KEY CHECK(id=1), until INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS runs(
 n INTEGER PRIMARY KEY,id TEXT REFERENCES roles(id) ON DELETE CASCADE, day TEXT, mode TEXT,kind TEXT,
 start INTEGER, end INTEGER,status TEXT, note TEXT, results TEXT);
 CREATE INDEX IF NOT EXISTS history ON runs(id,n DESC);
 UPDATE runs SET status='failed',note='服务重启，请重新同步' WHERE status IN ('running','queued');`);
  addTowerRewards(db);
  // Revisions survive a restart but are never reused after reauthorisation.
  db.exec(`CREATE TABLE IF NOT EXISTS foreground(
    id TEXT PRIMARY KEY REFERENCES roles(id) ON DELETE CASCADE, until INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS local_windows(
      id TEXT PRIMARY KEY,gameId TEXT,owner TEXT NOT NULL,until INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS batch_receipts(
      batchId TEXT NOT NULL, id TEXT NOT NULL, day TEXT NOT NULL, start INTEGER NOT NULL,
      mode TEXT NOT NULL, n INTEGER, error TEXT, PRIMARY KEY(batchId,id));
    CREATE INDEX IF NOT EXISTS batch_history ON batch_receipts(day,start DESC);`);
  const ensureColumn = (table, column, type) => {
    if (
      !db
        .prepare(`PRAGMA table_info(${table})`)
        .all()
        .some((c) => c.name === column)
    )
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  };
  ensureColumn("roles", "revision", "TEXT");
  ensureColumn("roles", "needsSync", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn("runs", "batchId", "TEXT");
  ensureColumn("runs", "reviewOf", "INTEGER");
  ensureColumn("foreground", "owner", "TEXT");
  ensureColumn("foreground", "gameWindow", "INTEGER NOT NULL DEFAULT 0");
  // Revoking a plan must not unlock a running game. Transfer its short
  // lease in the same statement that removes the managed role.
  db.exec(`CREATE TEMP TRIGGER retain_game_window BEFORE DELETE ON roles
    BEGIN
      INSERT OR REPLACE INTO local_windows(id,gameId,owner,until)
        SELECT id,OLD.gameId,owner,until FROM foreground
        WHERE id=OLD.id AND gameWindow=1;
    END;`);
  db.exec(
    "UPDATE roles SET revision=hex(randomblob(16)) WHERE revision IS NULL",
  );
  const battles = createBattleChecks(db, now);
  const reviews = createProgressReviews(db, now);
  const renewals = createRenewals({ db, key, now, exchange });
  // One durable pause for this workspace. Neither queued jobs nor the 15 s
  // scheduler tick should keep extending it after the original rejection.
  const pacing = {
    cooldownUntil:
      db.prepare("SELECT until FROM task_cooldown WHERE id=1").get()?.until ??
      0,
  };
  const cooling = () => now() < pacing.cooldownUntil;
  let pendingCooldown = false;
  function saveCooldown() {
    db.prepare(
      "INSERT OR REPLACE INTO task_cooldown(id,until) VALUES(1,?)",
    ).run(pacing.cooldownUntil);
    pendingCooldown = false;
  }
  function onThrottle(error) {
    if (closed || error?.gameCode !== 200400 || cooling()) return;
    pacing.cooldownUntil = now() + 300000 + Math.floor(random() * 60001);
    try {
      saveCooldown();
    } catch (e) {
      if (!databaseBusy(e)) throw e;
      pendingCooldown = true;
    }
  }
  const dial = (account, signal, candidate) =>
    transport(
      candidate ?? open(key, `${account.id}:${account.gameId}`, account.secret),
      undefined,
      signal,
    );
  // Show the last verified levels even before a first daily snapshot. A
  // live session can advance between runs, so these never gate the calendar.
  const levels = db.prepare("SELECT levels FROM role_levels WHERE id=?");
  const saveLevels = db.prepare(`INSERT INTO role_levels VALUES(?,?)
    ON CONFLICT(id) DO UPDATE SET levels=excluded.levels WHERE levels<>excluded.levels`);
  function remember(id, role) {
    saveLevels.run(id, encode(roleLevels(role)));
  }
  const links = createConnections({
    db,
    now,
    dial,
    renewals,
    onThrottle,
    onVerified(account, role, current) {
      remember(account.id, role);
      return fillTower(account, role, current);
    },
  });
  const timetable = createTimetable(db, configuration, now);
  function dreamUntil(account, view = JSON.parse(account.view)) {
    return view?.roleId === account.gameId
      ? view?.dreamTeam?.terminal?.until
      : undefined;
  }
  function scheduleFor(account, plan) {
    return timetable.select(
      account.id,
      plan,
      dreamUntil(account),
      pacing.cooldownUntil,
    );
  }
  const confirmedGift = db.prepare(`SELECT 1 FROM runs WHERE id=? AND day=?
    AND json_extract(results,?) IN ('completed','checked') LIMIT 1`);
  const planning = new Set();
  const jobs = new Map();
  // Store only the final metadata, never a session or a replayable game job.
  const pendingFinishes = new Map();
  let closed = false;
  const toConnect = new Set();
  // A service restart must not take a role away from an active browser.
  const heldUntil = db.prepare("SELECT until,owner FROM foreground WHERE id=?");
  let suspension = 0;
  const authorizing = new Set();
  renewals.recoverLegacy(eligible);
  let active = false;
  const row = (id) => db.prepare("SELECT * FROM roles WHERE id=?").get(id);
  // A verified reconnect can fill a missing or outdated cell without a second
  // game request or changing the outcome of an earlier task.
  async function fillTower(account, role, current) {
    const { id, gameId, plan, view } = account;
    if (!role?.tower || !view || jobs.has(id)) return;
    const settings = JSON.parse(plan);
    if (!settings.enabled || !allowed(settings, "tower-rewards")) return;
    const at = now();
    const day = gameDay(at);
    const previous = JSON.parse(view);
    const stamp = role.dailyTask?.dailyTime;
    const lastTower = previous?.passes?.["tower-rewards"]?.tower;
    if (
      previous?.day !== day ||
      previous.roleId !== gameId ||
      (lastTower && lastTower.pending <= 1) ||
      !Number.isSafeInteger(stamp) ||
      stamp * 1000 > at ||
      gameDay(stamp * 1000) !== day
    )
      return;
    const { raw } = await configuration();
    const { tower, reason } = await runTower({
      role,
      config: raw,
      now: () => at,
      claim: false,
      challenge: false,
    });
    if (
      !tower ||
      closed ||
      !current() ||
      jobs.has(id) ||
      day !== gameDay(now())
    )
      return;
    previous.passes ??= {};
    previous.passes["tower-rewards"] = {
      at,
      tower,
      note: reason,
      status: tower.pending ? "claimable" : "checked",
    };
    db.prepare(
      "UPDATE roles SET view=? WHERE id=? AND gameId=? AND view=? AND plan=?",
    ).run(encode(previous), id, gameId, view, plan);
  }
  function ensureIdle(id) {
    requireValue(
      !jobs.has(id) && !authorizing.has(id),
      "角色正在排队或执行，请先停止",
    );
  }
  function inUse(id) {
    return heldUntil.get(id)?.until > now();
  }
  function confirmed(proof) {
    const account = typeof proof?.id === "string" && row(proof.id);
    if (
      !account ||
      account.gameId !== proof.gameId ||
      account.revision !== proof.revision
    )
      throw new PlanConflict(changed);
    return account;
  }
  function revision(id) {
    return db.prepare("SELECT revision FROM roles WHERE id=?").get(id)
      ?.revision;
  }
  // Unmanaged roles have no foreground foreign key yet. Keep their short
  // leases separately so a second tab cannot start hosting an open game.
  const localWindow = db.prepare(
    "SELECT * FROM local_windows WHERE (id=? OR gameId=?) AND until>?",
  );
  function hold(id, owner, renew = false, game) {
    const managed = row(id);
    if (
      !managed &&
      !game &&
      !authorizing.has(id) &&
      !localWindow.get(id, null, now())
    )
      return;
    ensureIdle(id);
    requireValue(
      validOwner(owner) && typeof renew === "boolean",
      "请刷新页面后重新接管",
    );
    const gameId = game?.gameId == null ? null : String(game.gameId);
    if (game) {
      requireValue(
        id.length > 0 &&
          id.length <= 192 &&
          validOwner(game.from) &&
          (!gameId || /^[1-9]\d{0,19}$/.test(gameId)),
        "请核对游戏角色",
      );
      if (
        gameId &&
        (managed
          ? managed.gameId !== gameId
          : db.prepare("SELECT 1 FROM roles WHERE gameId=?").get(gameId))
      )
        throw new PlanConflict("角色与托管记录不一致，请先核对角色");
    }
    const lease = managed
      ? heldUntil.get(id)
      : localWindow.get(id, gameId, now());
    const held = lease?.until > now();
    if (held && lease.owner !== owner && (renew || lease.owner !== game?.from))
      throw new PlanConflict("其他页面正在操作此角色，请先在原页面交还托管");
    if (renew && !held) throw new PlanConflict("前台接管已结束，请重新连接");
    if (!managed) {
      if (!game) return;
      if (held && (lease.id !== id || (gameId && lease.gameId !== gameId)))
        throw new PlanConflict("游戏窗口的角色已变化");
      db.prepare("DELETE FROM local_windows WHERE until<=?").run(now());
      db.prepare(
        "INSERT OR REPLACE INTO local_windows(id,gameId,owner,until) VALUES(?,?,?,?)",
      ).run(id, gameId ?? lease?.gameId ?? null, owner, now() + 90000);
      return;
    }
    db.prepare(
      "INSERT OR REPLACE INTO foreground(id,until,owner,gameWindow) VALUES(?,?,?,?)",
    ).run(id, now() + 90000, owner, game ? 1 : 0);
    links.release(id);
  }
  function release(id, owner, uncertain = false) {
    requireValue(typeof uncertain === "boolean", "请核对本次交还状态");
    const account = row(id);
    if (!account) {
      if (validOwner(owner))
        db.prepare("DELETE FROM local_windows WHERE id=? AND owner=?").run(
          id,
          owner,
        );
      return { ok: true, synced: false };
    }
    const lease = heldUntil.get(id);
    if (!validOwner(owner) || lease?.owner !== owner)
      throw new PlanConflict("接管状态已变化，不能交还其他页面的角色");
    ensureIdle(id);
    // Gate scheduling durably before releasing the lease. A failed read or
    // service restart leaves the gate in place until the next verified sync.
    db.prepare("UPDATE roles SET needsSync=1 WHERE id=?").run(id);
    db.prepare("DELETE FROM foreground WHERE id=?").run(id);
    try {
      const { results } = submit(
        [account],
        "overview-sync",
        false,
        null,
        null,
        uncertain,
      );
      const n = results[0].n;
      return { ok: true, synced: true, n };
    } catch (error) {
      if (!(error instanceof TaskError)) throw error;
      return { ok: true, synced: false, error: error.message };
    }
  }
  async function authorize({
    id,
    name,
    server,
    token,
    roleId,
    startFree = false,
    newOnly = false,
  }) {
    requireValue(
      typeof id === "string" &&
        /^[\w.-]{1,128}$/.test(id) &&
        typeof token === "string" &&
        token.length >= 8 &&
        token.length <= 16384 &&
        clean(name),
      "授权资料不完整",
    );
    requireValue(typeof startFree === "boolean", "托管设置无效");
    ensureIdle(id);
    if (startFree || newOnly) {
      requireValue(!row(id), "此角色已托管，请在托管计划中更新凭据");
      if (roleId)
        requireValue(
          !db.prepare("SELECT 1 FROM roles WHERE gameId=?").get(String(roleId)),
          "此角色已托管，请在托管计划中更新凭据",
        );
    }
    requireValue(
      !inUse(id) &&
        !localWindow.get(id, roleId == null ? null : String(roleId), now()),
      "请断开前台游戏连接，等待接管保护结束",
    );
    requireValue(!cooling(), "游戏限流中，请在今日进度查看恢复时间");
    const epoch = suspension;
    authorizing.add(id);
    links.release(id);
    let session;
    try {
      session = await transport(token);
      const { role } = await session.send("role_getroleinfo");
      const gameId = getIdentity(role);
      requireValue(
        !localWindow.get(id, gameId, now()),
        "请先关闭此角色的游戏窗口",
      );
      requireValue(!closed && epoch === suspension, "服务已停止或账号已停用");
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
      const plan = previous ? JSON.parse(previous.plan) : defaults(true);
      // Quick setup is only available for new roles. Never accept a plan or a
      // spending permission from an import form.
      plan.enabled = startFree;
      plan.keepOnline = startFree;
      db.prepare(
        `INSERT INTO roles(id,gameId,name,server,secret,plan,revision) VALUES(?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET secret=excluded.secret,name=excluded.name,server=excluded.server,plan=excluded.plan,revision=excluded.revision`,
      ).run(
        id,
        gameId,
        clean(name),
        clean(server),
        seal(key, `${id}:${gameId}`, token),
        encode(plan),
        randomUUID(),
      );
      remember(id, role);
      renewals.clear(id);
      links.reset(id);
      if (startFree) {
        links.adopt(id, session);
        session = null;
      }
      return gameId;
    } catch (error) {
      onThrottle(error);
      throw error;
    } finally {
      session?.close();
      authorizing.delete(id);
    }
  }
  function configure(proof, plan) {
    const { id, gameId, revision } = confirmed(proof);
    ensureIdle(id);
    requireValue(validPlan(plan), "任务设置无效");
    const {
      enabled,
      keepOnline,
      tasks,
      spend,
      weekdays,
      campSettings,
      cupPick,
    } = plan;
    if (
      !db
        .prepare(
          "UPDATE roles SET plan=?,revision=? WHERE id=? AND gameId=? AND revision=?",
        )
        .run(
          encode({
            enabled,
            keepOnline,
            tasks,
            spend,
            weekdays,
            campSettings,
            cupPick,
          }),
          randomUUID(),
          id,
          gameId,
          revision,
        ).changes
    )
      throw new PlanConflict(changed);
    if (!wantsConnection(plan)) links.release(id);
  }
  function presence(proof, enabled) {
    requireValue(typeof enabled === "boolean", "在线设置无效");
    const account = confirmed(proof);
    configure(account, { ...JSON.parse(account.plan), keepOnline: enabled });
  }
  // Merge only explicit changes into each role's confirmed plan.
  function batchPlan(proof, changes) {
    const account = confirmed(proof);
    requireValue(
      changes && typeof changes === "object" && Object.keys(changes).length,
      "批量设置无效",
    );
    // The explicit pause action is safe while the foreground owner is
    // disconnecting. Other batch changes must match the previewed scope.
    if (inUse(account.id))
      requireValue(
        Object.entries(changes).every(
          ([k, v]) => ["enabled", "keepOnline"].includes(k) && v === false,
        ),
        "前台正在使用此角色，请交还后重新设置",
      );
    const plan = JSON.parse(account.plan);
    const tasks = new Set(plan.tasks);
    const spend = new Set(plan.spend);
    for (const [field, enabled] of Object.entries(changes)) {
      if (field === "salt-cup") {
        requireValue(enabled === 0 || cupLabel(enabled), "请选择盐杯竞猜策略");
        if (enabled) {
          tasks.add(field);
          plan.cupPick = enabled;
        } else {
          tasks.delete(field);
          delete plan.cupPick;
        }
        continue;
      }
      if (field === "boxes") {
        requireValue(
          ["off", "box", "box-all"].includes(enabled),
          "开箱设置无效",
        );
        spend.delete("box");
        spend.delete("box-all");
        if (enabled !== "off") spend.add(enabled);
        continue;
      }
      requireValue(typeof enabled === "boolean", "批量开关无效");
      if (field === "enabled" || field === "keepOnline") plan[field] = enabled;
      else if (field === "recruit" || field === "market") {
        if (field === "market") spend.delete("market-first");
        if (enabled) spend.add(field);
        else spend.delete(field);
      } else {
        requireValue(
          options.some((t) => t.id === field),
          "未知托管项目",
        );
        if (enabled) tasks.add(field);
        else tasks.delete(field);
      }
    }
    requireValue(
      !spend.has("recruit") || tasks.has("4"),
      "招募令需要开启招募任务，请一并设置",
    );
    configure(account, { ...plan, tasks: [...tasks], spend: [...spend] });
  }
  function renewal(id, data) {
    requireValue(!authorizing.has(id), "正在核验授权，请稍后再试");
    links.flushFailures();
    if (renewals.configure(row(id), data, links.status(id)) !== false)
      links.cancelRenewal(id);
  }
  function wantsConnection(plan) {
    return plan.keepOnline || (plan.enabled && scheduledToday(plan, now()));
  }
  function stop(id) {
    const job = jobs.get(id);
    if (job) {
      job.cancelled = true;
      job.resume?.();
      job.controller.abort();
      if (job.persistent || job.temporaryLink) links.release(id);
      else job.session?.close();
      if (!job.started) {
        finish(job, "stopped", "已取消排队");
        jobs.delete(id);
      }
    } else if (links.status(id).state === "connecting") links.release(id);
  }
  function suspendAll() {
    // Invalidate pending authorizations before they can install a new login.
    suspension++;
    db.exec(`UPDATE roles SET
        plan=json_set(plan,'$.enabled',json('false'),'$.keepOnline',json('false')),
        revision=hex(randomblob(16))`);
    for (const id of jobs.keys()) stop(id);
    toConnect.clear();
    links.close();
  }
  function revoke(proof) {
    const { id } = confirmed(proof);
    requireValue(!authorizing.has(id), "正在核验授权，请稍后再试");
    stop(id);
    links.reset(id);
    db.prepare("DELETE FROM batch_receipts WHERE id=?").run(id);
    db.prepare("DELETE FROM roles WHERE id=?").run(id);
    pendingFinishes.delete(id);
    reviews.remove(id);
    toConnect.delete(id);
  }
  function reserve(gameId, day, kind, count, max) {
    if (
      !Number.isSafeInteger(count) ||
      !Number.isSafeInteger(max) ||
      count < 1 ||
      count > max
    )
      return false;
    if (kind === "club-boss-ordinal") {
      // Track the free slot itself: a manual first fight can leave only #2.
      // Legacy counts do not identify that slot, so keep that day on hold.
      if (count !== 1 || max > 2) return false;
      return (
        db
          .prepare(
            `INSERT INTO spend SELECT ?,?,?,? WHERE NOT EXISTS (
                SELECT 1 FROM spend WHERE gameId=? AND day=? AND kind='club-boss' AND used>0
              )
              ON CONFLICT(gameId,day,kind) DO UPDATE SET used=excluded.used
              WHERE used<excluded.used`,
          )
          .run(gameId, day, kind, max, gameId, day).changes === 1
      );
    }
    return (
      db
        .prepare(
          `INSERT INTO spend VALUES(?,?,?,?) ON CONFLICT(gameId,day,kind)
    DO UPDATE SET used=used+excluded.used WHERE used+excluded.used<=?`,
        )
        .run(gameId, day, kind, count, max).changes === 1
    );
  }
  function prepareJob(proof, mode, once, slot) {
    const account = confirmed(proof);
    const { id } = account;
    requireValue(
      typeof once === "boolean" && (!once || mode === "camp-attack"),
      "该项目不支持临时授权",
    );
    requireValue(
      once || allowed(JSON.parse(account.plan), mode),
      "请先授权并启用该任务",
    );
    ensureIdle(id);
    const lease = heldUntil.get(id);
    requireValue(
      !lease || lease.until <= now(),
      "前台正在使用此角色，请断开连接并等待保护结束",
    );
    requireValue(
      (!account.needsSync && !lease) || mode === "overview-sync",
      "交还后请先同步进度再恢复托管",
    );
    const day = gameDay(now());
    const connection = links.status(id);
    requireValue(
      connection.state !== "connecting",
      "角色连接正在排队，请稍后再试",
    );
    requireValue(
      !connection.retryAt || connection.retryAt <= now(),
      "正在等待重连，请查看下次重连时间",
    );
    return {
      id,
      day,
      mode,
      slot,
      once,
      revision: account.revision,
      controller: new AbortController(),
    };
  }
  const insertRun = db.prepare(
    "INSERT INTO runs(id,day,mode,kind,start,status,note,results,batchId,reviewOf) VALUES(?,?,?,?,?,'queued','等待执行','{}',?,?)",
  );
  const receipt = db.prepare(
    "INSERT INTO batch_receipts(batchId,id,day,start,mode,n,error) VALUES(?,?,?,?,?,?,?)",
  );
  // Admit a single request or a full batch synchronously. Nothing is sent
  // until all accepted jobs and individual rejections have been committed.
  function submit(
    roles,
    mode,
    once,
    batchId,
    slot = null,
    uncertain = false,
    review = null,
  ) {
    flushFinishes();
    const accepted = [];
    const start = now();
    const results = [];
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const proof of roles) {
        const id = proof?.id;
        let job;
        try {
          job = prepareJob(proof, mode, once, slot);
        } catch (e) {
          if (!batchId || !(e instanceof TaskError)) throw e;
          results.push({ id, ok: false, error: e.message });
          receipt.run(
            batchId,
            id,
            gameDay(start),
            start,
            mode,
            null,
            e.message,
          );
          continue;
        }
        job.uncertain = uncertain;
        job.review = review;
        // A timed-out lease is itself a durable barrier. Transfer it to
        // needsSync in the same transaction as the read, including when
        // the user requests a sync before the next scheduler tick.
        if (
          mode === "overview-sync" &&
          db.prepare("DELETE FROM foreground WHERE id=?").run(id).changes
        )
          db.prepare("UPDATE roles SET needsSync=1 WHERE id=?").run(id);
        job.n = insertRun.run(
          id,
          job.day,
          mode,
          slot || review ? "auto" : "manual",
          start,
          batchId,
          review?.source ?? null,
        ).lastInsertRowid;
        accepted.push(job);
        results.push({ id, ok: true, n: job.n });
        if (batchId)
          receipt.run(batchId, id, job.day, start, mode, job.n, null);
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    for (const job of accepted) jobs.set(job.id, job);
    void drain().catch(backgroundError);
    return { batchId, results };
  }
  function enqueue(proof, mode, once = false) {
    return submit([proof], mode, once, null).results[0].n;
  }
  function enqueueBatch({ roles, mode, once = false } = {}) {
    requireValue(
      Array.isArray(roles) &&
        roles.length > 0 &&
        roles.length <= 500 &&
        roles.every(
          (r) => typeof r?.id === "string" && /^[\w.-]{1,128}$/.test(r.id),
        ) &&
        new Set(roles.map((r) => r.id)).size === roles.length,
      "请核对本批角色，最多 500 个且不能重复",
    );
    requireValue(
      typeof mode === "string" && /^[\w-]{1,64}$/.test(mode),
      "任务无效",
    );
    return submit(roles, mode, once, randomUUID());
  }
  function batches(day) {
    const byId = new Map();
    for (const { batchId, id, start, mode, n, error } of db
      .prepare(
        "SELECT * FROM batch_receipts WHERE day=? ORDER BY start DESC,rowid",
      )
      .all(day)) {
      if (!byId.has(batchId))
        byId.set(batchId, { batchId, mode, start, results: [] });
      byId
        .get(batchId)
        .results.push(error ? { id, ok: false, error } : { id, ok: true, n });
    }
    return [...byId.values()];
  }
  function persistFinish({ id, n, slot, status, note, end, expired }) {
    if (expired) renewals.expired(id);
    if (slot && status !== "failed" && !closed && row(id)) {
      for (const item of slot) timetable.record(id, item);
    }
    // A revoke can free a SQLite rowid before a cancelled job unwinds.
    db.prepare("UPDATE runs SET status=?,end=?,note=? WHERE n=? AND id=?").run(
      status,
      end,
      note,
      n,
      id,
    );
  }
  function flushFinishes() {
    for (const [id, entry] of pendingFinishes) {
      persistFinish(entry);
      pendingFinishes.delete(id);
    }
  }
  function finish({ id, n, slot }, status, note, expired = false) {
    const entry = { id, n, slot, status, note, end: now(), expired };
    try {
      persistFinish(entry);
    } catch (error) {
      if (!databaseBusy(error)) throw error;
      pendingFinishes.set(id, entry);
      console.warn("托管数据库暂忙，任务已结束，稍后只补存结果");
    }
  }
  function backgroundError(error) {
    if (closed) return;
    if (databaseBusy(error)) console.warn("托管数据库暂忙，已推迟本轮调度");
    else console.error("后台调度异常，请检查托管数据库和执行记录", error?.code);
  }
  async function perform(job) {
    const { id, day, n, mode } = job;
    job.started = true;
    const check = () =>
      requireValue(
        !closed && !job.cancelled && day === gameDay(now()),
        "跨日或已取消",
      );
    try {
      check();
      const account = row(id);
      db.prepare(
        "UPDATE runs SET status='running',note='读取游戏状态' WHERE n=?",
      ).run(n);
      const { raw, battleVersion } = await configuration();
      check();
      requireValue(!cooling(), "游戏限流，后台稍后自动恢复");
      if (account.revision !== job.revision || revision(id) !== job.revision)
        throw new PlanConflict(changed);
      const saved = JSON.parse(account.plan);
      const plan = job.once
        ? {
            ...defaults(),
            tasks: ["camp-attack"],
            campSettings: saved.campSettings ?? defaults().campSettings,
          }
        : saved;
      job.persistent = wantsConnection(saved);
      // A paused account may renew during a user-requested read. Reuse the
      // identity-checked renewal path, never changing its persistent plan.
      job.temporaryLink = !job.persistent && renewals.status(id).pending;
      job.session =
        job.persistent || job.temporaryLink
          ? await links.acquire(account)
          : await dial(account, job.controller.signal);
      requireValue(job.session, "游戏连接中断，等待后台重连");
      check();
      if (job.slot?.length) {
        // A long queue may have passed another check for the same opportunity.
        const latest = scheduleFor(account, plan).due;
        job.slot = job.slot
          .filter((slot) => slot.until > now())
          .map(
            (slot) =>
              latest.find(
                (candidate) =>
                  candidate.id === slot.id &&
                  candidate.until === slot.until &&
                  candidate.at > slot.at,
              ) ?? slot,
          );
        if (!job.slot.length) return finish(job, "stopped", "本轮时段已结束");
      }
      job.session.battleVersion = battleVersion;
      const outcome = await runPlan({
        session: job.session,
        mode,
        scheduled: Boolean(job.slot),
        hosted: true,
        slots: job.slot,
        reviewTasks: job.review?.tasks,
        yieldTurn: async () => {
          check();
          if (jobs.size === 1) return false;
          // Retain the same run, connection and slot while another role
          // gets a turn. No duplicate enqueue or parallel game writes.
          jobs.delete(id);
          jobs.set(id, job);
          const turn = Promise.withResolvers();
          job.resume = turn.resolve;
          job.paused.resolve();
          await turn.promise;
          check();
          return true;
        },
        onStart: (task) => {
          check();
          // Persist before any write, including writes with a lost response.
          const slot = job.slot?.find((item) => item.id === task);
          if (slot) timetable.record(id, slot);
        },
        previous: JSON.parse(account.view),
        pendingChecks: battles.proofs(account.gameId),
        recordCheck: (task, proof) => {
          check();
          battles.mark(account.gameId, task, proof);
        },
        plan,
        config: raw,
        loadMarket,
        pacing,
        random,
        roleId: account.gameId,
        sleep,
        check,
        now,
        reserve: (...args) => reserve(account.gameId, ...args),
        confirmedGift: (task) =>
          Boolean(confirmedGift.get(id, day, `$.${task}.status`)),
        report: (view, results) => {
          check();
          remember(id, view);
          db.prepare("UPDATE roles SET view=? WHERE id=?").run(
            encode(view),
            id,
          );
          db.prepare("UPDATE runs SET results=?,note=? WHERE n=?").run(
            encode(results),
            currentStep(results) || "已回读进度",
            n,
          );
        },
      });
      check();
      const { status, note } = runSummary(mode, outcome.results);
      if (account.needsSync && mode === "overview-sync") {
        // The role and game day were verified. An inconclusive camp read
        // must not restore automatic challenges for that role.
        const camp = outcome.results["camp-attack"];
        if (
          job.uncertain ||
          (camp &&
            ["deferred", "sent", "failed", "blocked"].includes(camp.status))
        )
          return finish(job, "partial", "营地进度尚未同步，已暂停自动执行");
        db.prepare("UPDATE roles SET needsSync=0 WHERE id=?").run(id);
      }
      finish(job, status, note);
    } catch (e) {
      if (closed) return;
      onThrottle(e);
      const expired =
        !job.cancelled &&
        !job.persistent &&
        e instanceof ConnectionError &&
        e.message === expiredLogin;
      const reason = databaseBusy(e)
        ? "托管数据库暂忙，任务中止，请先同步核对结果"
        : taskFailure(e);
      finish(
        job,
        job.cancelled ? "stopped" : "failed",
        job.cancelled ? "已停止" : reason,
        expired,
      );
    } finally {
      jobs.delete(id);
      if (job.temporaryLink) links.release(id);
      else if (!job.persistent) job.session?.close();
    }
  }
  async function drain() {
    if (active) return;
    active = true;
    try {
      while (jobs.size && !pendingFinishes.size && !cooling()) {
        const job = jobs.values().next().value;
        job.paused = Promise.withResolvers();
        job.done ??= perform(job);
        job.resume?.();
        job.resume = null;
        await Promise.race([job.done, job.paused.promise]);
      }
    } finally {
      active = false;
    }
  }
  function eligible(id, schedule) {
    return wantsConnection(schedule) && !inUse(id) && !authorizing.has(id);
  }
  function scheduleDue({ id, plan, needsSync }) {
    if (cooling()) return;
    const schedule = JSON.parse(plan);
    if (
      jobs.has(id) ||
      planning.has(id) ||
      !schedule.enabled ||
      !scheduledToday(schedule, now()) ||
      !eligible(id, schedule)
    )
      return;
    // On a lost tab the lease expires without an explicit release. Use the
    // normal verified connection for one read before resuming the schedule.
    if (heldUntil.get(id)) {
      enqueue(row(id), "overview-sync");
      return;
    }
    const current = row(id);
    const until = dreamUntil(current);
    const pending = battles.status(current.gameId, schedule, until);
    const review = reviews.next(current, schedule, pending);
    if (needsSync) {
      if (review?.at <= now())
        submit([current], "overview-sync", false, null, null, false, review);
      return;
    }
    if (battles.claim(current.gameId, schedule, until)) {
      // A scheduled read with no gameplay slots must never consume a task mark.
      submit([current], "sync", false, null, []);
      return;
    }
    if (!timetable.ready()) {
      planning.add(id);
      const link = links.current(id);
      void timetable
        .refresh()
        .then(() => {
          planning.delete(id);
          if (closed || !link || links.current(id) !== link || link.isClosed)
            return;
          const fresh = row(id);
          if (fresh) scheduleDue(fresh);
        })
        .catch(backgroundError);
      return;
    }
    const { due } = scheduleFor(current, schedule);
    if (due.length)
      submit([current], due.length === 1 ? due[0].id : "all", false, null, due);
    else if (review?.at <= now())
      submit([current], "overview-sync", false, null, null, false, review);
  }
  // Limit concurrent handshakes, not the number of accounts served in one tick.
  function fillConnections() {
    if (closed || cooling()) return;
    while (toConnect.size && links.hasCapacity()) {
      const id = toConnect.values().next().value;
      toConnect.delete(id);
      const account = row(id);
      if (!account || jobs.has(id) || !eligible(id, JSON.parse(account.plan)))
        continue;
      // A role may have been paused, taken over or revoked while waiting.
      void links
        .acquire(account)
        .then((session) => {
          if (!closed && session && links.current(id) === session)
            scheduleDue(row(id));
          fillConnections();
        })
        .catch(backgroundError);
    }
  }
  function tick() {
    if (closed) return;
    try {
      dispatchTick();
    } catch (error) {
      if (!databaseBusy(error)) throw error;
      backgroundError(error);
    }
  }
  function dispatchTick() {
    const day = gameDay(now());
    flushFinishes();
    if (pendingCooldown) saveCooldown();
    links.flushFailures();
    if (cooling()) return;
    db.prepare("DELETE FROM local_windows WHERE until<=?").run(now());
    db.prepare("DELETE FROM spend WHERE day<?").run(day);
    db.prepare("DELETE FROM runs WHERE start<?").run(now() - 14 * 86400000);
    db.prepare("DELETE FROM batch_receipts WHERE day<?").run(day);
    const accounts = db
      .prepare("SELECT id,plan,needsSync FROM roles ORDER BY rowid")
      .all();
    if (jobs.size) void drain().catch(backgroundError);
    for (const account of accounts) {
      const { id } = account;
      if (jobs.has(id)) continue;
      const plan = JSON.parse(account.plan);
      if (plan.enabled && !timetable.ready()) void timetable.refresh();
      if (!eligible(id, plan)) {
        links.release(id);
        continue;
      }
      const state = links.status(id);
      if (state.state === "connecting" || state.retryAt > now()) continue;
      if (state.state === "online" && !links.current(id).idle) {
        scheduleDue(account);
        continue;
      }
      // Do not consume a schedule slot until the connection has proved its identity.
      toConnect.add(id);
    }
    fillConnections();
  }
  function status() {
    const day = gameDay(now());
    const roles = db
      .prepare(
        "SELECT id,name,server,gameId,plan,view,revision,needsSync FROM roles ORDER BY rowid",
      )
      .all()
      .map((r) => {
        const view = JSON.parse(r.view);
        const saved = levels.get(r.id);
        const profile = saved && JSON.parse(saved.levels);
        const locks = profile
          ? taskLocks(profile, timetable.rules)
          : (view?.locks ?? {});
        if (profile && view) Object.assign(view, profile, { locks });
        const plan = JSON.parse(r.plan);
        delete plan.times;
        delete plan.legacyExtra;
        const lease = heldUntil.get(r.id);
        const held = lease?.until > now();
        const needsSync = Boolean(r.needsSync || (lease && !held));
        const pendingChecks = battles.status(
          r.gameId,
          plan,
          dreamUntil(r, view),
        );
        const review =
          !lease && !jobs.has(r.id) && reviews.next(r, plan, pendingChecks);
        const state = links.status(r.id);
        const connection = held
          ? { state: "held" }
          : wantsConnection(plan) || state.retryAt > now()
            ? state
            : { state: "paused" };
        return {
          ...r,
          ...profile,
          locks,
          plan,
          needsSync,
          pendingChecks,
          ...(review && {
            reviewAt: Math.max(
              review.at,
              state.retryAt ?? 0,
              cooling() ? pacing.cooldownUntil : 0,
            ),
            reviewTasks: review.tasks,
          }),
          heldUntil: held ? lease.until : undefined,
          scheduleError: plan.enabled ? timetable.error : undefined,
          upcoming:
            plan.enabled && !needsSync && timetable.ready()
              ? scheduleFor(r, plan).upcoming
              : {},
          connection,
          renewal: renewals.status(r.id),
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
          held,
          busy:
            jobs.has(r.id) ||
            planning.has(r.id) ||
            connection.state === "connecting",
        };
      });
    const runs = db
      .prepare("SELECT * FROM runs WHERE day=? ORDER BY n DESC")
      .all(day)
      .map((r) => {
        const pending = pendingFinishes.get(r.id);
        if (pending?.n === r.n) {
          r.status = pending.status;
          r.end = pending.end;
          r.note = pending.note;
        }
        return { ...r, results: JSON.parse(r.results) };
      });
    return {
      day,
      roles,
      runs,
      batches: batches(day),
      ...(cooling() && { cooldownUntil: pacing.cooldownUntil }),
    };
  }
  const workspace = createWorkspace(db, key);
  function roleSummaries() {
    const roles = new Map(
      workspace.roleSummaries().map((r) => [r.id, { ...r, managed: false }]),
    );
    for (const { id, name, server, plan } of db
      .prepare("SELECT id,name,server,plan FROM roles")
      .all()) {
      roles.set(id, {
        id,
        name,
        server,
        managed: true,
        enabled: !!JSON.parse(plan).enabled,
        online: links.status(id).state === "online",
      });
    }
    return [...roles.values()].map(
      ({ name, server, managed, enabled, online }) => ({
        name,
        server,
        managed,
        enabled,
        online,
      }),
    );
  }
  return {
    status,
    roleSummaries,
    workspace,
    authorize,
    configure,
    batchPlan,
    presence,
    renewal,
    revoke,
    stop,
    enqueue,
    enqueueBatch,
    revision,
    suspendAll,
    tick,
    hold,
    release,
    close() {
      if (closed) return;
      closed = true;
      for (const id of jobs.keys()) stop(id);
      toConnect.clear();
      links.close();
      db.close();
    },
  };
}
