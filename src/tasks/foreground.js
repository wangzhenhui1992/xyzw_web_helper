import { appStorage } from "@/persistence/store";
import { isDailyTaskActive } from "@/utils/dailyTaskState";
import { releaseForeground } from "./api";
import { gameDay } from "./plan";

export const cacheKey = "xyzw:local-task-report:v1";
export function localCache() {
  try {
    const data = JSON.parse(appStorage.getItem(cacheKey));
    return Array.isArray(data)
      ? data.filter((r) => r?.id && Number.isFinite(r.start))
      : [];
  } catch {
    return [];
  }
}
export function recordCamp(id, outcome, start, mode = "camp-attack") {
  const { status, reason: note, until } = outcome;
  const run = {
    id,
    day: gameDay(start),
    kind: "local",
    mode,
    start,
    status: ["deferred", "blocked"].includes(status) ? "partial" : "done",
    note,
    results: { [mode]: { status, note, until, at: Date.now() } },
  };
  appStorage.setItem(
    cacheKey,
    JSON.stringify([run, ...localCache()].slice(0, 250)),
  );
}

export const taskSections = {
  "camp-attack": "campChallengeGroup",
  camp: "campChallengeGroup",
  "club-boss": "club",
  club: "club",
  "apex-guess": "apexChallengeGroup",
  peach: "peachGroup",
  dream: "tools",
  "dream-team": "tools",
  4: "tools",
  7: "tools",
  13: "tools",
  "free-fish": "tools",
  "weird-tower-free": "activity",
  "weird-tower-tasks": "activity",
  "monthly-progress": "activity",
  "pass-weekly": "activity",
};

// Only a later read of this role's own count can resolve a lost camp receipt.
export function campUnverified(id, remote = [], local = localCache()) {
  const today = gameDay(Date.now());
  let pending = 0;
  let verified = 0;
  for (const row of [...local, ...remote]) {
    if (row.id !== id || row.day !== today) continue;
    const item = row.results?.["camp-attack"];
    if (!item) continue;
    const at = item.at || row.start;
    if (["deferred", "sent", "failed", "running"].includes(item.status))
      pending = Math.max(pending, at);
    if (["checked", "available", "completed"].includes(item.status))
      verified = Math.max(verified, at);
  }
  return pending > 0 && verified <= pending;
}

const releasing = new Set();
export async function handBack(store, id, refresh, remote) {
  if (releasing.has(id)) throw new Error("该角色正在交还，请稍候");
  if (isDailyTaskActive(id) || store.getWebSocketStatus(id) === "connecting")
    throw new Error("该角色正在连接或执行任务，请等待结束后交还");
  const client = store.getWebSocketClient(id);
  // Never cancel a queued or unanswered game write to hand the role back early.
  // GameFeatures initializes the battle version with fight_startlevel.
  // Settling a fight is a separate command and must still block release.
  const writes = Object.values(client?.promises ?? {}).some(
    ({ originalCmd }) =>
      !/^(?:\w+_get|fight_startlevel$)/i.test(originalCmd ?? ""),
  );
  if (writes || client?.sendQueue?.length)
    throw new Error("仍在等待游戏回执，请稍后交还");
  releasing.add(id);
  try {
    const uncertain = campUnverified(id, remote);
    await store.closeWebSocketConnectionAsync(id);
    if (store.getWebSocketStatus(id) !== "disconnected")
      throw new Error("未能断开前台连接，尚未交还");
    return await releaseForeground(id, uncertain);
  } finally {
    releasing.delete(id);
    await refresh();
  }
}
