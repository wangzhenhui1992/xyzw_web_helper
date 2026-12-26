import { Buffer } from "node:buffer";
import timers from "node:timers/promises";
import { getIdentity, TaskError } from "../src/tasks/run.js";
import { g_utils } from "../src/utils/bonProtocol.js";
import { forwardLogin } from "./login.js";
import { ConnectionError, expiredLogin } from "./session.js";
import { open, seal } from "./vault.js";

// Share a single queue across workspaces. The browser's authuser limit is 25/min.
export function createLoginQueue(
  post = forwardLogin,
  interval,
  random = Math.random,
) {
  let tail = Promise.resolve();
  let next = 0;
  let retryAt = 0;
  function throttled() {
    const error = new ConnectionError("续期请求过快，稍后重试");
    error.retryAt = retryAt;
    return error;
  }
  return (bin, signal) => {
    const task = tail.then(async () => {
      signal.throwIfAborted();
      // Release handshake capacity immediately. Only the scheduler may retry
      // after checking that the role is still eligible and authorized.
      if (Date.now() < retryAt) throw throttled();
      const delay = next - Date.now();
      if (delay > 0) await timers.setTimeout(delay, undefined, { signal });
      signal.throwIfAborted();
      next = Date.now() + (interval ?? 2500 + Math.floor(random() * 2001));
      const { status, body } = await post(
        {
          target: new URL(
            "https://xxz-xyzw.hortorgames.com/login/authuser?_seq=1",
          ),
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
        },
        bin,
        signal,
      );
      const packet = status === 200 ? g_utils.parse(body) : null;
      if (status === 429 || packet?.code === 200400) {
        retryAt = Date.now() + 300000 + Math.floor(random() * 60001);
        throw throttled();
      }
      if (!packet) throw new ConnectionError("续期服务暂时不可用");
      if (packet.code || packet.error)
        throw new ConnectionError("续期资料已失效，请重新扫码授权");
      return packet.getData();
    });
    tail = task.then(
      () => {},
      () => {},
    );
    return task;
  };
}
const exchangeLogin = createLoginQueue();

// The login envelope can carry the same roleId across different servers.
// Accept that value only if this exact role already used it successfully.
// The live role_getroleinfo check still gates every write and task.
function verifiedLoginId(account, key) {
  try {
    const previous = JSON.parse(
      open(key, `${account.id}:${account.gameId}`, account.secret),
    );
    if (
      typeof previous?.roleToken !== "string" ||
      !previous.roleToken.trim() ||
      previous.token != null ||
      previous.gameToken != null
    )
      return null;
    return getIdentity({ roleId: previous.roleId });
  } catch {
    return null;
  }
}

function matchesVerifiedLogin(account, key, roleId, structured) {
  try {
    const id = getIdentity({ roleId });
    return (
      id === account.gameId ||
      (structured && id === verifiedLoginId(account, key))
    );
  } catch {
    return false;
  }
}

function loginToken(data, account, key, now) {
  let token = data?.token || data?.gameToken;
  const structured =
    data?.token == null &&
    data?.gameToken == null &&
    typeof data?.roleToken === "string" &&
    !!data.roleToken.trim();
  const loginId = data?.roleId;
  if (
    loginId !== undefined &&
    !matchesVerifiedLogin(account, key, loginId, structured)
  )
    throw new ConnectionError("续期登录信息与该角色的已验证记录不匹配");
  if (structured)
    token = JSON.stringify({
      roleToken: data.roleToken,
      roleId: loginId,
      sessId: now * 100 + Math.floor(Math.random() * 100),
      connId: now + Math.floor(Math.random() * 10),
      isRestore: 0,
    });
  if (
    typeof token !== "string" ||
    token.trim().length < 8 ||
    token.length > 16384
  )
    throw new ConnectionError("续期未返回有效凭据，请重新授权");
  return token;
}

const binding = ({ id, gameId }) => JSON.stringify(["renewal", id, gameId]);

export function createRenewals({ db, key, now, exchange = exchangeLogin }) {
  db.exec(`CREATE TABLE IF NOT EXISTS renewals(
    id TEXT PRIMARY KEY REFERENCES roles(id) ON DELETE CASCADE,
    secret BLOB NOT NULL, pending INTEGER NOT NULL DEFAULT 0, lastAt INTEGER)`);
  const status = db.prepare("SELECT pending,lastAt FROM renewals WHERE id=?");
  const pending = db.prepare("UPDATE renewals SET pending=? WHERE id=?");
  const read = db.prepare(
    "SELECT secret FROM renewals WHERE id=? AND pending=1",
  );
  return {
    // Version 1 used the same error before and after connecting. Only advance
    // an old deadline when the verified login itself shows the known mismatch.
    // Keep failure counts and leave all logins to the normal scheduler queue.
    recoverLegacy(eligible) {
      if (db.prepare("PRAGMA user_version").get().user_version !== 1) return;
      db.exec("BEGIN IMMEDIATE");
      try {
        const at = now();
        const candidates = db
          .prepare(
            `SELECT r.id,r.gameId,r.secret,r.plan
          FROM roles r JOIN renewals v USING(id) JOIN reconnect c USING(id)
          WHERE v.pending=1 AND c.reason='游戏角色 ID 不匹配' AND c.retryAt>?`,
          )
          .all(at);
        const advance = db.prepare("UPDATE reconnect SET retryAt=? WHERE id=?");
        for (const account of candidates) {
          if (!eligible(account.id, JSON.parse(account.plan))) continue;
          const id = verifiedLoginId(account, key);
          if (id && id !== account.gameId) advance.run(at, account.id);
        }
        db.exec("PRAGMA user_version=2; COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    status(id) {
      const r = status.get(id);
      return r
        ? { enabled: true, pending: !!r.pending, lastAt: r.lastAt }
        : { enabled: false };
    },
    configure(account, { gameId, enabled, bin }, connection) {
      if (!account || account.gameId !== gameId || typeof enabled !== "boolean")
        throw new TaskError("请核对托管角色和续期设置");
      const { id } = account;
      if (!enabled) {
        db.prepare("DELETE FROM renewals WHERE id=?").run(id);
        return;
      }
      if (
        typeof bin !== "string" ||
        !bin.length ||
        bin.length > 131072 ||
        !/^[A-Z0-9+/]+={0,2}$/i.test(bin) ||
        Buffer.from(bin, "base64").toString("base64") !== bin
      )
        throw new TaskError("续期资料无效，请重新导入该角色");
      const previous = status.get(id);
      // Re-saving an existing grant must not restart an in-flight exchange
      // or discard a persisted backoff after a process restart.
      if (previous?.pending) {
        const stored = read.get(id);
        try {
          if (stored && open(key, binding(account), stored.secret) === bin)
            return false;
        } catch {
          // A damaged previous grant must still be replaceable.
        }
      }
      const needed = previous?.pending || connection.reason === expiredLogin;
      db.prepare(
        `INSERT INTO renewals(id,secret,pending) VALUES(?,?,?)
        ON CONFLICT(id) DO UPDATE SET secret=excluded.secret, pending=excluded.pending`,
      ).run(id, seal(key, binding(account), bin), Number(needed));
      // First grant on a legacy cooldown permits a read-only login check.
      // A normal network backoff stays in force.
      if (
        !previous &&
        (needed || (connection.state === "cooldown" && !connection.reason))
      )
        db.prepare("UPDATE reconnect SET retryAt=? WHERE id=?").run(now(), id);
    },
    expired(id) {
      pending.run(1, id);
    },
    clear(id) {
      pending.run(0, id);
    },
    async candidate(account, signal) {
      try {
        const stored = read.get(account.id);
        if (!stored) throw new ConnectionError("缺少续期资料");
        const bytes = Buffer.from(
          open(key, binding(account), stored.secret),
          "base64",
        );
        const data = await exchange(bytes, signal);
        signal.throwIfAborted();
        return loginToken(data, account, key, now());
      } catch (error) {
        if (error instanceof ConnectionError) throw error;
        throw new ConnectionError("自动续期暂未成功，稍后重试");
      }
    },
    // Called only after a live role_getroleinfo response matched this exact role.
    commit(account, token) {
      const { id, gameId } = account;
      const secret = seal(key, `${id}:${gameId}`, token);
      db.exec("BEGIN IMMEDIATE");
      try {
        if (
          !db
            .prepare(
              "UPDATE renewals SET lastAt=?,pending=0 WHERE id=? AND pending=1",
            )
            .run(now(), id).changes ||
          !db
            .prepare(
              "UPDATE roles SET secret=? WHERE id=? AND gameId=? AND secret=?",
            )
            .run(secret, id, gameId, account.secret).changes
        )
          throw new ConnectionError("续期授权已变更");
        db.prepare("DELETE FROM reconnect WHERE id=?").run(id);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
