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
import { createScheduler } from "./scheduler.js";

const derive = promisify(scrypt);
const params = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const firstId = 1;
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
 id TEXT PRIMARY KEY,user_id INTEGER REFERENCES users(id),version INTEGER,expires INTEGER NOT NULL);`);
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
      record.expires <= clock() ||
      row.version !== record.version ||
      row.must_change
    ) {
      revoke(id);
      return;
    }
    return safeUser(row);
  }
  function issue(row, site, remember) {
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
    return { token, lifetime };
  }
  async function replacePassword(row, oldPassword, next) {
    if (
      typeof next !== "string" ||
      next.trim().length < 10 ||
      next.length > 128 ||
      next === oldPassword
    )
      throw new TaskError("新密码需 10 至 128 个字符，并与原密码不同");
    const digest = await passwordDigest(next);
    const result = db
      .prepare(
        "UPDATE users SET digest=?,must_change=0,version=version+1 WHERE id=? AND version=?",
      )
      .run(digest, row.id, row.version);
    if (!result.changes) throw new TaskError("密码已更新，请重新登录");
    db.prepare("DELETE FROM sessions WHERE user_id=?").run(row.id);
    return byId.get(row.id);
  }
  async function authenticate(data) {
    const name = normalize(data?.username);
    const row = name.length <= 32 ? byName.get(name) : undefined;
    const valid = await matches(
      data?.password,
      (row ?? byId.get(firstId)).digest,
    );
    if (!valid || !row || row.version !== byId.get(row.id)?.version)
      return null;
    if (!row.must_change) return row;
    if (!data.newPassword) return { requireChange: true };
    return replacePassword(row, data.password, data.newPassword);
  }
  async function change(user, data) {
    const row = byId.get(user.id);
    if (!(await matches(data?.password, row.digest)))
      throw new TaskError("原密码不正确");
    await replacePassword(row, data.password, data.newPassword);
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
  return {
    identify,
    current,
    revoke,
    issue,
    authenticate,
    change,
    create,
    list: () =>
      db
        .prepare(
          "SELECT id,username,role,created,last_login AS lastLogin,must_change AS pending FROM users ORDER BY id",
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
