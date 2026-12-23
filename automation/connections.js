import { getIdentity } from "../src/tasks/run.js";
import { ConnectionError, expiredLogin, gameRejection } from "./session.js";

const retryLimit = 5;
const retryDelay = 15000;
const cooldown = 60 * 60 * 1000;

// The scheduler owns the clock. A retry never sleeps in the serial task queue.
export function createConnections({ db, now, dial, renewals, onVerified }) {
  db.exec(`CREATE TABLE IF NOT EXISTS reconnect(
    id TEXT PRIMARY KEY REFERENCES roles(id) ON DELETE CASCADE,
    failures INTEGER NOT NULL, retryAt INTEGER NOT NULL, reason TEXT)`);
  // Keep existing cooldown deadlines. Old rows have no recoverable cause.
  if (
    !db
      .prepare("PRAGMA table_info(reconnect)")
      .all()
      .some((c) => c.name === "reason")
  )
    db.exec("ALTER TABLE reconnect ADD COLUMN reason TEXT");
  const waiting = db.prepare(
    "SELECT failures,retryAt,reason FROM reconnect WHERE id=?",
  );
  const clear = db.prepare("DELETE FROM reconnect WHERE id=?");
  const save = db.prepare(
    "INSERT OR REPLACE INTO reconnect(id,failures,retryAt,reason) VALUES(?,?,?,?)",
  );
  const links = new Map();
  let opening = 0;

  function release(id) {
    const link = links.get(id);
    if (!link) return;
    // Detach first. Closing an old socket cannot evict a replacement or schedule a retry.
    links.delete(id);
    link.controller.abort();
    link.session?.close();
  }

  function lost(id, link, error) {
    if (links.get(id) !== link) return;
    const failures = link.attempt;
    let reason = link.session ? "游戏连接已断开" : "未能建立游戏连接";
    if (error instanceof ConnectionError) reason = error.message;
    else if (error?.gameCode) reason = gameRejection(error.gameCode);
    if (reason === expiredLogin) renewals.expired(id);
    const delay = link.renewing ? 5 * 60000 : retryDelay;
    save.run(
      id,
      failures,
      now() + (failures >= retryLimit ? cooldown : delay),
      reason,
    );
    release(id);
  }

  async function verify(account, link) {
    const { id, gameId } = account;
    const current = () => links.get(id) === link;
    const { signal } = link.controller;
    opening++;
    try {
      let candidate;
      if (!link.session) {
        if (renewals.status(id).pending) {
          link.renewing = true;
          candidate = await renewals.candidate(account, signal);
          if (!current()) return null;
        }
        const session = await dial(account, signal, candidate);
        if (!current()) {
          session.close();
          return null;
        }
        link.session = session;
        session.closed?.then((error) => lost(id, link, error));
      }
      const reply = await link.session.send("role_getroleinfo");
      if (!current()) return null;
      if (link.session.isClosed) {
        lost(id, link);
        return null;
      }
      let actual;
      try {
        actual = getIdentity(reply?.role);
      } catch {
        throw new ConnectionError("游戏未返回有效角色 ID");
      }
      if (actual !== gameId) throw new ConnectionError("游戏角色 ID 不匹配");
      if (candidate) {
        renewals.commit(account, candidate);
        link.renewing = false;
      }
      // Enrich a missing progress cell from this existing read. Loading
      // optional task config must not delay or invalidate a game connection.
      void onVerified?.(account, reply.role, current).catch(() => {});
      if (link.attempt && !candidate) clear.run(id);
      link.attempt = 0;
      return link.session;
    } catch (error) {
      lost(id, link, error);
      return null;
    } finally {
      opening--;
      link.pending = null;
    }
  }

  function acquire(account) {
    const { id } = account;
    let link = links.get(id);
    if (link?.pending) return link.pending;
    if (link?.session && !link.session.idle)
      return Promise.resolve(link.session);
    if (!link) {
      const wait = waiting.get(id);
      if (wait && wait.retryAt > now()) return Promise.resolve(null);
      link = {
        controller: new AbortController(),
        attempt: wait ? (wait.failures % retryLimit) + 1 : 0,
      };
      links.set(id, link);
    }
    link.pending = verify(account, link);
    return link.pending;
  }

  function status(id) {
    const link = links.get(id);
    if (link)
      return link.pending
        ? {
            state: "connecting",
            attempt: link.attempt,
            ...(link.renewing && { renewing: true }),
          }
        : { state: "online" };
    const wait = waiting.get(id);
    if (!wait) return { state: "offline" };
    return {
      state: wait.failures >= retryLimit ? "cooldown" : "waiting",
      ...wait,
    };
  }

  return {
    acquire,
    status,
    release,
    cancelRenewal(id) {
      if (links.get(id)?.renewing) release(id);
    },
    hasCapacity: () => opening < 3,
    current: (id) => links.get(id)?.session,
    adopt(id, session) {
      // The authorization handshake just verified this identity. Keep its
      // socket rather than immediately opening another game login.
      const link = { controller: new AbortController(), attempt: 0, session };
      links.set(id, link);
      session.closed?.then((error) => lost(id, link, error));
    },
    reset(id) {
      release(id);
      clear.run(id);
    },
    close() {
      for (const id of links.keys()) release(id);
    },
  };
}
