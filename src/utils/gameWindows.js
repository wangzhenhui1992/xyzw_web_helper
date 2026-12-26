import { clock, gameTime, gameWeekday } from "../tasks/plan.js";
import windows from "../tasks/windows.json" with { type: "json" };

export function arenaOpen(now) {
  const at = clock(now);
  return at >= "06:00" && at < "22:00";
}

export function monthInfo(now) {
  const date = new Date(gameTime(now));
  const day = date.getUTCDate();
  const days = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0),
  ).getUTCDate();
  return { day, days };
}

export function evoActivity(key) {
  if (key === "climbWeirdTower") return "evoTower";
  if (
    ["batchUseItems", "batchMergeItems", "batchClaimFreeEnergy"].includes(key)
  )
    return "evoGacha";
  return null;
}

// The bundled calendar is only a display fallback. Execution uses current config.
export function activityOpen(key, now, config) {
  const day = gameWeekday(now);
  if (["batchbaoku45", "batchbaoku13"].includes(key))
    return day !== 1 && day !== 2;
  if (["batchmengjing", "batchBuyDreamItems"].includes(key))
    return [1, 3, 4, 7].includes(day);
  if (["batchTopUpArena", "batcharenafight"].includes(key))
    return arenaOpen(now);
  const event = evoActivity(key);
  if (event) {
    const spans =
      config === undefined
        ? windows[`EvoTowerScheduleConf:${event}Start`].windows
        : Object.values(config?.EvoTowerScheduleConf ?? {}).map((row) => [
            row?.[`${event}Start`],
            row?.[`${event}End`],
          ]);
    return (
      spans.filter(
        ([start, end]) =>
          Number.isSafeInteger(start) &&
          Number.isSafeInteger(end) &&
          start * 1000 <= now &&
          now < end * 1000,
      ).length === 1
    );
  }
  return true;
}
