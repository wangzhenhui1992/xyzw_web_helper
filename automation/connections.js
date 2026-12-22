import { getIdentity } from "../src/tasks/run.js";

const retryLimit = 5;
const retryDelay = 15000;
const cooldown = 60 * 60 * 1000;

// The scheduler owns the clock. A retry never sleeps in the serial task queue.
export function createConnections({ db, now, dial, onVerified }) {
  db.exec(`CREATE TABLE IF NOT EXISTS reconnect(
    id TEXT PRIMARY KEY REFERENCES roles(id) ON DELETE CASCADE,
    failures INTEGER NOT NULL, retryAt INTEGER NOT NULL)`);
  const waiting = db.prepare(
    "SELECT failures,retryAt FROM reconnect WHERE id=?",
  );
  const clear = db.prepare("DELETE FROM reconnect WHERE id=?");
  const save = db.prepare("INSERT OR REPLACE INTO reconnect VALUES(?,?,?)");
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

  function lost(id, link) {
    if (links.get(id) !== link) return;
    const failures = link.attempt;
    save.run(
      id,
      failures,
      now() + (failures >= retryLimit ? cooldown : retryDelay),
    );
    release(id);
  }

  async function verify(account, link) {
    const { id, gameId } = account;
    const current = () => links.get(id) === link;
    opening++;
    try {
      if (!link.session) {
        const session = await dial(account, link.controller.signal);
        if (!current()) {
          session.close();
          return null;
        }
        link.session = session;
        session.closed?.then(() => lost(id, link));
      }
      const reply = await link.session.send("role_getroleinfo");
      if (!current()) return null;
      if (link.session.isClosed || getIdentity(reply?.role) !== gameId) {
        lost(id, link);
        return null;
      }
      // Enrich a missing progress cell from this existing read. Loading
      // optional task config must not delay or invalidate a game connection.
      void onVerified?.(account, reply.role, current).catch(() => {});
      if (link.attempt) clear.run(id);
      link.attempt = 0;
      return link.session;
    } catch {
      lost(id, link);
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
        ? { state: "connecting", attempt: link.attempt }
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
    hasCapacity: () => opening < 3,
    current: (id) => links.get(id)?.session,
    adopt(id, session) {
      // The authorization handshake just verified this identity. Keep its
      // socket rather than immediately opening another game login.
      const link = { controller: new AbortController(), attempt: 0, session };
      links.set(id, link);
      session.closed?.then(() => lost(id, link));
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
