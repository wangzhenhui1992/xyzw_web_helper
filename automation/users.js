import { Buffer } from "node:buffer";
import {
  createHmac,
  hkdfSync,
  randomBytes,
  scrypt,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { TaskError } from "../src/tasks/run.js";
import { createMfa, MfaError } from "./mfa.js";
import { createScheduler } from "./scheduler.js";

const derive = promisify(scrypt);
const params = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const firstId = 1;
const loginPause = 3 * 60 * 60 * 1000;
const encoded = (salt, key) => `${salt}.${key.toString("base64url")}`;
export function initialDigest(password) {
  const salt = randomBytes(16).toString("base64url");
  return encoded(salt, scryptSync(password, salt, 32, params));
}
async function passwordDigest(
  value,
  salt = randomBytes(16).toString("base64url"),
) {
  return encoded(salt, await derive(value, salt, 32, params));
}
async function matches(password, digest) {
  if (typeof password !== "string" || !password || password.length > 256)
    return false;
  const result = await passwordDigest(password, digest.split(".")[0]);
  const a = Buffer.from(result);
  const b = Buffer.from(digest);
  return a.length === b.length && timingSafeEqual(a, b);
}
function safeUser(row) {
  return { id: row.id, username: row.username, role: row.role };
}
const normalize = (name) =>
  typeof name === "string" ? name.trim().toLowerCase() : "";

export function createUsers({
  devicesPath,
  access,
  bootstrap,
  forceInitialChange,
  clock,
}) {
  if (!access) throw new Error("管理密钥缺失");
  const db = new DatabaseSync(devicesPath);
  db.exec(`PRAGMA secure_delete=ON;
 CREATE TABLE IF NOT EXISTS users(
 id INTEGER PRIMARY KEY AUTOINCREMENT,username TEXT UNIQUE NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('admin','user')),digest TEXT NOT NULL,
 must_change INTEGER NOT NULL,version INTEGER DEFAULT 1,created INTEGER NOT NULL,last_login INTEGER);
 CREATE TABLE IF NOT EXISTS sessions(
 id TEXT PRIMARY KEY,user_id INTEGER REFERENCES users(id),version INTEGER,expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS login_guard(
 id INTEGER PRIMARY KEY CHECK(id=1),failures INTEGER NOT NULL DEFAULT 0,
 lockedAt INTEGER,lockedUntil INTEGER,unread INTEGER NOT NULL DEFAULT 0);
 INSERT OR IGNORE INTO login_guard(id) VALUES(1);`);
  if (
    !db
      .prepare("PRAGMA table_info(users)")
      .all()
      .some((col) => col.name === "disabled")
  )
    db.exec("ALTER TABLE users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0");
  const byId = db.prepare("SELECT * FROM users WHERE id=?");
  const byName = db.prepare("SELECT * FROM users WHERE username=?");
  const insert = db.prepare(
    "INSERT INTO users (username,role,digest,must_change,created) VALUES(?,?,?,?,?)",
  );
  if (!byId.get(firstId)) {
    const digest =
      typeof bootstrap === "function"
        ? bootstrap()
        : (bootstrap ?? initialDigest(access));
    if (!/^[\w-]{22}\.[\w-]{43}$/.test(digest))
      throw new Error("管理员初始凭据格式无效");
    insert.run("admin", "admin", digest, forceInitialChange ? 1 : 0, clock());
  }
  const mfa = createMfa(db, access, clock);
  const ephemeral = new Map();
  const identify = (token, site) =>
    token &&
    createHmac("sha256", access).update(`v2\n${site}\n${token}`).digest("hex");
  const forget = db.prepare("DELETE FROM sessions WHERE id=?");
  const lookup = db.prepare(
    "SELECT user_id,version,expires FROM sessions WHERE id=?",
  );
  function revoke(id) {
    if (!id) return;
    mfa.revoke(id);
    ephemeral.delete(id);
    forget.run(id);
  }
  function current(id) {
    if (!id) return;
    const record = ephemeral.get(id) ?? lookup.get(id);
    if (!record) return;
    const row = byId.get(record.user_id);
    if (
      !row ||
      row.disabled ||
      record.expires <= clock() ||
      row.version !== record.version ||
      row.must_change
    ) {
      revoke(id);
      return;
    }
    return safeUser(row);
  }
  function issue(row, site, remember, recovered) {
    const now = clock();
    const token = randomBytes(32).toString("base64url");
    const id = identify(token, site);
    const lifetime = remember ? 30 * 86400 : 12 * 3600;
    for (const [old, session] of ephemeral)
      if (session.expires <= now) ephemeral.delete(old);
    db.prepare("DELETE FROM sessions WHERE expires<=?").run(now);
    const expires = now + lifetime * 1000;
    if (remember)
      db.prepare("INSERT INTO sessions VALUES(?,?,?,?)").run(
        id,
        row.id,
        row.version,
        expires,
      );
    else ephemeral.set(id, { user_id: row.id, version: row.version, expires });
    db.prepare("UPDATE users SET last_login=? WHERE id=?").run(now, row.id);
    if (recovered) mfa.recovered(row.id, id);
    return { token, lifetime };
  }
  function newPasswordDigest(oldPassword, next) {
    if (
      typeof next !== "string" ||
      next.trim().length < 10 ||
      next.length > 128 ||
      next === oldPassword
    )
      throw new TaskError("新密码需 10 至 128 个字符，并与原密码不同");
    return passwordDigest(next);
  }
  function replacePassword(row, digest) {
    const result = db
      .prepare(
        "UPDATE users SET digest=?,must_change=0,version=version+1 WHERE id=? AND version=?",
      )
      .run(digest, row.id, row.version);
    if (!result.changes) throw new TaskError("密码已更新，请重新登录");
    signOutOthers(row.id);
    return byId.get(row.id);
  }
  const guard = db.prepare("SELECT * FROM login_guard WHERE id=1");
  function loginLock(event = guard.get()) {
    const retryAfter = Math.ceil((event.lockedUntil - clock()) / 1000);
    return retryAfter > 0
      ? { lockedUntil: event.lockedUntil, retryAfter }
      : null;
  }
  function loginNotice(user) {
    if (user.role !== "admin") return null;
    const event = guard.get();
    if (!event.unread) return null;
    return {
      lockedAt: event.lockedAt,
      lockedUntil: event.lockedUntil,
      count: event.unread,
      retryAfter: loginLock(event)?.retryAfter ?? 0,
    };
  }
  function acknowledgeLoginNotice(user, lockedAt) {
    if (user.role !== "admin" || !Number.isSafeInteger(lockedAt))
      throw new TaskError("登录提醒无效");
    db.prepare("UPDATE login_guard SET unread=0 WHERE id=1 AND lockedAt=?").run(
      lockedAt,
    );
    return loginNotice(user);
  }
  // One statement records the third failure, starts a fixed pause and leaves
  // a durable notice. Expiry and later successful logins never mark it read.
  const failed = db.prepare(`UPDATE login_guard SET
    failures=CASE WHEN failures=2 THEN 0 ELSE failures+1 END,
    lockedAt=CASE WHEN failures=2 THEN ? ELSE lockedAt END,
    lockedUntil=CASE WHEN failures=2 THEN ? ELSE lockedUntil END,
    unread=unread+(failures=2)
    WHERE id=1 AND (lockedUntil IS NULL OR lockedUntil<=?)`);
  async function authenticate(data, site, httpSite) {
    if (data && Object.hasOwn(data, "challenge")) {
      if (httpSite) throw new MfaError(403, "请通过 HTTPS 进行二次验证");
      const result = mfa.complete(data, site, (id) => byId.get(id));
      if (result.newDigest)
        result.row = replacePassword(result.row, result.newDigest);
      return result;
    }
    const name = normalize(data?.username);
    if (
      !name ||
      name.length > 32 ||
      typeof data?.password !== "string" ||
      !data.password ||
      data.password.length > 256
    )
      return null;
    const row = byName.get(name);
    const valid = await matches(
      data.password,
      (row ?? byId.get(firstId)).digest,
    );
    if (!row || !valid || row.disabled) {
      const now = clock();
      failed.run(now, now + loginPause, now);
      return null;
    }
    if (row.version !== byId.get(row.id)?.version) return null;
    db.prepare(
      "UPDATE login_guard SET failures=0 WHERE id=1 AND failures>0",
    ).run();
    const enabled = mfa.info(row.id).enabled;
    if (enabled && httpSite)
      throw new MfaError(403, "请通过 HTTPS 进行二次验证");
    if (row.must_change && !data.newPassword) return { requireChange: true };
    const next = row.must_change
      ? await newPasswordDigest(data.password, data.newPassword)
      : null;
    if (row.version !== byId.get(row.id)?.version) return null;
    const remember = !httpSite && data.remember === true;
    if (enabled) return mfa.challenge(row, site, remember, next);
    return { row: next ? replacePassword(row, next) : row, remember };
  }

  async function confirmPassword(user, session, data) {
    const row = byId.get(user.id);
    mfa.checkLimit(user.id);
    const valid = await matches(data?.password, row.digest);
    if (
      current(session)?.id !== user.id ||
      row.version !== byId.get(user.id)?.version
    )
      throw new TaskError("登录状态已变更，请重新登录");
    mfa.checkLimit(user.id);
    if (!valid) mfa.fail(user.id, "原密码不正确");
    return row;
  }
  async function change(user, session, data) {
    const row = await confirmPassword(user, session, data);
    const next = await newPasswordDigest(data.password, data.newPassword);
    if (
      current(session)?.id !== row.id ||
      row.version !== byId.get(row.id)?.version
    )
      throw new TaskError("登录状态已变更，请重新登录");
    if (mfa.info(row.id).enabled)
      mfa.verify(row.id, data.code, { keepLast: true });
    replacePassword(row, next);
  }

  async function manageMfa(user, session, action, data) {
    if (action === "mfa-cancel") return mfa.cancel(session, data.setupId);
    const row =
      action === "mfa-confirm"
        ? byId.get(user.id)
        : await confirmPassword(user, session, data);
    if (action === "mfa-start") return mfa.start(row, session, data.code);
    const update = mfa.prepareChange(row, session, action, data);
    // The binding and session versions change together. Retain only this
    // verified browser's session, with its original expiry and trust level.
    const version = row.version + 1;
    db.exec("BEGIN IMMEDIATE");
    try {
      update.save();
      db.prepare("UPDATE users SET version=? WHERE id=?").run(version, user.id);
      db.prepare("UPDATE sessions SET version=? WHERE id=? AND user_id=?").run(
        version,
        session,
        user.id,
      );
      db.prepare("DELETE FROM sessions WHERE user_id=? AND id<>?").run(
        user.id,
        session,
      );
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    const active = ephemeral.get(session);
    if (active) active.version = version;
    mfa.invalidate(user.id);
    for (const [id, record] of ephemeral)
      if (id !== session && record.user_id === user.id) ephemeral.delete(id);
    return {
      mfa: mfa.info(user.id, session),
      recoveryCodes: update.recoveryCodes,
    };
  }
  async function create(name, stillAdmin) {
    const username = normalize(name);
    if (!/^[\p{L}\p{N}_.-]{2,32}$/u.test(username))
      throw new TaskError(
        "用户名需 2 至 32 个字符，可使用文字、数字、点、横线和下划线",
      );
    const temporaryPassword = randomBytes(15).toString("base64url");
    const digest = await passwordDigest(temporaryPassword);
    if (!stillAdmin()) throw new TaskError("请重新登录管理员");
    if (byName.get(username)) throw new TaskError("用户名已存在");
    insert.run(username, "user", digest, 1, clock());
    return { username, temporaryPassword };
  }
  function signOutOthers(userId, except) {
    mfa.invalidate(userId, except);
    for (const [id, record] of ephemeral)
      if (id !== except && record.user_id === userId) ephemeral.delete(id);
    db.prepare("DELETE FROM sessions WHERE user_id=? AND id<>?").run(
      userId,
      except ?? "",
    );
  }
  function member(data) {
    const row = Number.isSafeInteger(data?.id) && byId.get(data.id);
    if (!row || row.role !== "user" || row.version !== data.version)
      throw new TaskError("账号不存在或已变更，请刷新用户列表");
    return row;
  }
  async function resetMember(data, stillAdmin) {
    const row = member(data);
    if (row.disabled) throw new TaskError("请先恢复账号登录");
    const temporaryPassword = randomBytes(15).toString("base64url");
    const digest = await passwordDigest(temporaryPassword);
    if (!stillAdmin()) throw new TaskError("请重新登录管理员");
    const update = db
      .prepare(
        "UPDATE users SET digest=?,must_change=1,version=version+1 WHERE id=? AND version=?",
      )
      .run(digest, row.id, row.version);
    if (!update.changes) throw new TaskError("账号状态已变更，请刷新用户列表");
    signOutOthers(row.id);
    return { username: row.username, temporaryPassword };
  }
  function setDisabled(data, suspend) {
    const row = member(data);
    if (typeof data.disabled !== "boolean" || !!row.disabled === data.disabled)
      throw new TaskError("请刷新并检查当前账号状态");
    // Pause jobs before blocking login. An already sent game action is irreversible.
    if (data.disabled) suspend(row.id);
    db.prepare("UPDATE users SET disabled=?,version=version+1 WHERE id=?").run(
      Number(data.disabled),
      row.id,
    );
    signOutOthers(row.id);
  }
  return {
    signOutOthers,
    resetMember,
    setDisabled,
    identify,
    current,
    revoke,
    issue,
    loginLock,
    loginNotice,
    acknowledgeLoginNotice,
    authenticate,
    mfaInfo: mfa.info,
    manageMfa,
    change,
    create,
    list: () =>
      db
        .prepare(
          "SELECT id,username,role,created,last_login AS lastLogin,must_change AS pending,disabled,version FROM users ORDER BY id",
        )
        .all(),
    close: () => db.close(),
  };
}

// The original database and encryption key stay with the installation owner.
export function createUserSchedulers(dir, key) {
  const instances = new Map();
  function forUser(id) {
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error("无效用户");
    if (!instances.has(id)) {
      const owner = id === firstId;
      const path = join(dir, owner ? "scheduler.sqlite" : `user-${id}.sqlite`);
      const userKey = owner
        ? key
        : Buffer.from(hkdfSync("sha256", key, "xyzw-users", String(id), 32));
      instances.set(id, createScheduler({ path, key: userKey }));
    }
    return instances.get(id);
  }
  return {
    forUser,
    tick: () => {
      for (const service of instances.values()) service.tick();
    },
    close: () => {
      for (const service of instances.values()) service.close();
    },
  };
}
