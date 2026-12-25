import { createHmac, hkdfSync, randomBytes } from "node:crypto";
import { Secret, TOTP } from "otpauth";
import { TaskError } from "../src/tasks/run.js";
import { open, seal } from "./vault.js";

const fiveMinutes = 300_000;
const randomId = () => randomBytes(32).toString("base64url");
const authenticator = (secret, label) =>
  new TOTP({
    issuer: "咸鱼助手",
    label,
    secret,
    period: 30,
    digits: 6,
    algorithm: "SHA1",
  });

export class MfaError extends TaskError {
  constructor(status, message, retryAfter) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

function verifyCounter(totp, token, timestamp, afterCounter = null) {
  if (!/^\d{6}$/.test(token)) return null;
  const delta = totp.validate({ token, timestamp, window: 1, afterCounter });
  return delta === null ? null : totp.counter({ timestamp }) + delta;
}

// Challenges and unconfirmed seeds belong to this process, never to a
// browser backup or database. Expired entries are rejected on every read.
function temporary(clock) {
  const entries = new Map();
  function get(key) {
    const value = entries.get(key);
    if (value?.until > clock()) return value;
    entries.delete(key);
  }
  function put(key, value, ttl) {
    for (const id of entries.keys()) get(id);
    if (entries.size >= 128) entries.delete(entries.keys().next().value);
    entries.set(key, { ...value, until: clock() + ttl });
  }
  function clear(userId, except) {
    for (const [key, item] of entries)
      if (item.userId === userId && key !== except) entries.delete(key);
  }
  return { get, put, clear, remove: (key) => entries.delete(key) };
}

export function createMfa(db, access, clock) {
  db.exec(`CREATE TABLE IF NOT EXISTS account_mfa(
    user_id INTEGER PRIMARY KEY REFERENCES users(id),secret BLOB NOT NULL,
    counter INTEGER NOT NULL,recovery TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS mfa_attempts(
    user_id INTEGER PRIMARY KEY REFERENCES users(id),failures INTEGER NOT NULL,until INTEGER NOT NULL);`);
  const key = hkdfSync("sha256", access, "xyzw-mfa", "authenticator", 32);
  const recoveryKey = hkdfSync("sha256", access, "xyzw-mfa", "recovery", 32);
  const digest = (id, value) =>
    createHmac("sha256", recoveryKey).update(`${id}\n${value}`).digest("hex");
  const byId = db.prepare("SELECT * FROM account_mfa WHERE user_id=?");
  const attempts = db.prepare("SELECT * FROM mfa_attempts WHERE user_id=?");
  const reset = db.prepare("DELETE FROM mfa_attempts WHERE user_id=?");
  const logins = temporary(clock);
  const setups = temporary(clock);
  const recoverySessions = temporary(clock);

  function info(id, session) {
    const data = byId.get(id);
    const recovered = recoverySessions.get(session);
    const canRebind = !!data && recovered?.userId === id;
    return {
      enabled: !!data,
      remaining: data ? JSON.parse(data.recovery).length : 0,
      canRebind,
      ...(canRebind
        ? {
            rebindSeconds: Math.max(
              0,
              Math.ceil((recovered.until - clock()) / 1000),
            ),
          }
        : {}),
    };
  }
  function checkLimit(id) {
    const until = attempts.get(id)?.until;
    const now = clock();
    if (until > now)
      throw new MfaError(
        429,
        `本账号验证错误次数过多，请 ${Math.ceil((until - now) / 60000)} 分钟后重新验证`,
        Math.ceil((until - now) / 1000),
      );
  }
  function fail(id, message) {
    const failures = (attempts.get(id)?.failures ?? 0) + 1;
    const blocked = failures >= 5;
    db.prepare(
      "INSERT OR REPLACE INTO mfa_attempts(user_id,failures,until) VALUES(?,?,?)",
    ).run(id, blocked ? 0 : failures, blocked ? clock() + fiveMinutes : 0);
    checkLimit(id);
    throw new MfaError(400, message);
  }

  // No await between reading and consuming a time step or a recovery code.
  function verify(id, code, { keepLast = false } = {}) {
    checkLimit(id);
    const data = byId.get(id);
    if (!data) throw new MfaError(410, "验证设置已变化，请重新登录");
    const token =
      typeof code === "string" ? code.trim().replaceAll(/[\s-]/g, "") : "";
    let recovered = false;
    if (/^[0-9a-f]{16}$/i.test(token)) {
      const codes = JSON.parse(data.recovery);
      if (keepLast && codes.length === 1)
        throw new MfaError(
          400,
          "修改密码会退出所有设备，不能使用最后一个恢复码。请用动态码，或先更换验证器、重新生成恢复码",
        );
      const index = codes.indexOf(digest(id, token.toUpperCase()));
      if (index >= 0) {
        codes.splice(index, 1);
        db.prepare("UPDATE account_mfa SET recovery=? WHERE user_id=?").run(
          JSON.stringify(codes),
          id,
        );
        recovered = true;
      }
    }
    if (!recovered) {
      const secret = open(key, `mfa:${id}`, data.secret);
      const counter = verifyCounter(
        authenticator(secret),
        token,
        clock(),
        data.counter,
      );
      if (counter === null)
        fail(id, "动态码或恢复码无效或已使用，请检查时间或等待下一组动态码");
      db.prepare("UPDATE account_mfa SET counter=? WHERE user_id=?").run(
        counter,
        id,
      );
    }
    reset.run(id);
    return recovered;
  }

  function challenge(row, site, remember, newDigest) {
    checkLimit(row.id);
    const token = randomId();
    logins.put(
      token,
      { userId: row.id, version: row.version, site, remember, newDigest },
      fiveMinutes,
    );
    return { requireMfa: true, challenge: token, expiresIn: 300 };
  }
  function complete({ challenge: token, code }, site, lookup) {
    const request = logins.get(token);
    const row = request && lookup(request.userId);
    if (
      !row ||
      row.disabled ||
      request.version !== row.version ||
      request.site !== site
    )
      throw new MfaError(410, "二次验证已失效，请重新登录");
    const recovered = verify(row.id, code);
    logins.remove(token);
    return {
      row,
      remember: request.remember,
      newDigest: request.newDigest,
      recovered,
    };
  }

  function recovered(id, session) {
    recoverySessions.put(session, { userId: id }, fiveMinutes);
  }
  function start(row, session, code) {
    const { enabled, canRebind } = info(row.id, session);
    if (enabled && (!canRebind || code) && verify(row.id, code))
      recovered(row.id, session);
    const totp = authenticator(new Secret({ size: 20 }), row.username);
    const secret = totp.secret.base32;
    const setupId = randomId();
    setups.put(
      session,
      { userId: row.id, version: row.version, secret, setupId },
      2 * fiveMinutes,
    );
    return {
      setupId,
      secret,
      uri: totp.toString(),
      expiresIn: 600,
      mfa: info(row.id, session),
    };
  }
  function cancel(session, setupId) {
    if (setups.get(session)?.setupId === setupId) setups.remove(session);
    return { ok: true };
  }
  function prepareChange(row, session, action, data) {
    const id = row.id;
    checkLimit(id);
    let secret, counter;
    if (action === "mfa-confirm") {
      const pending = setups.get(session);
      if (
        !pending ||
        pending.userId !== id ||
        pending.version !== row.version ||
        pending.setupId !== data.setupId
      )
        throw new MfaError(410, "绑定已失效，请重新开始");
      const token = typeof data.code === "string" ? data.code.trim() : "";
      counter = verifyCounter(authenticator(pending.secret), token, clock());
      if (counter === null)
        fail(id, "新验证器动态码无效，请检查手机时间后重试");
      secret = seal(key, `mfa:${id}`, pending.secret);
    } else {
      verify(id, data.code);
    }
    const disable = action === "mfa-disable";
    const codes = disable
      ? []
      : Array.from({ length: 8 }, () =>
          randomBytes(8).toString("hex").toUpperCase(),
        );
    const recovery = JSON.stringify(codes.map((code) => digest(id, code)));
    return {
      save() {
        if (disable)
          db.prepare("DELETE FROM account_mfa WHERE user_id=?").run(id);
        else if (secret)
          db.prepare(
            "INSERT OR REPLACE INTO account_mfa(user_id,secret,counter,recovery) VALUES(?,?,?,?)",
          ).run(id, secret, counter, recovery);
        else
          db.prepare("UPDATE account_mfa SET recovery=? WHERE user_id=?").run(
            recovery,
            id,
          );
        reset.run(id);
      },
      recoveryCodes: codes.map((code) => code.match(/.{4}/g).join("-")),
    };
  }
  return {
    info,
    verify,
    challenge,
    complete,
    checkLimit,
    fail,
    start,
    cancel,
    prepareChange,
    recovered,
    revoke(session) {
      recoverySessions.remove(session);
      setups.remove(session);
    },
    invalidate(id, except) {
      logins.clear(id);
      setups.clear(id);
      recoverySessions.clear(id, except);
    },
  };
}
