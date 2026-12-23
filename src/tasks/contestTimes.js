import { gameTime, weekStart } from "./plan.js";

const DAY = 86400000;
const valid = Number.isSafeInteger;
export const shortTime = (ms) => gameTime(ms).slice(5, 16).replace("T", " ");
function midnight(date) {
  if (!/^\d{4}\/\d{2}\/\d{2}$/.test(date)) return Number.NaN;
  const iso = date.replaceAll("/", "-");
  const ms = Date.parse(`${iso}T00:00:00+08:00`);
  return valid(ms) && gameTime(ms).startsWith(iso) ? ms : Number.NaN;
}

// The calendar uses the bundled snapshot. Commands use the live configuration only.
export function guessWindows(table) {
  const slots = [];
  const previous = new Map();
  const rows = Object.entries(table ?? {}).sort(
    ([a], [b]) => Number(a) - Number(b),
  );
  for (const [key, t] of rows) {
    if (!t) continue;
    const date = t.serverDate ?? t.date;
    const zero = midnight(date);
    const group = [t.season, t.round, date].join("/");
    const start = previous.has(group) ? previous.get(group) : zero;
    const end = zero + t.fightTime * 1000;
    const ok =
      valid(zero) &&
      valid(t.fightTime) &&
      valid(t.endTime) &&
      t.fightTime > 0 &&
      t.fightTime < 86400 &&
      t.endTime > t.fightTime &&
      t.endTime <= 86400;
    previous.set(group, ok ? zero + t.endTime * 1000 : Number.NaN);
    const id = t.id ?? Number(key);
    const stage = t.ApexStage ?? t.stage;
    const limit = stage === 9 ? 1 : t.advanceNum;
    if (
      !ok ||
      !valid(id) ||
      id <= 0 ||
      !valid(stage) ||
      stage < 4 ||
      stage > 10 ||
      !valid(t.round) ||
      t.round <= 0 ||
      !valid(t.season) ||
      !valid(limit) ||
      limit <= 0 ||
      limit > 32 ||
      !valid(start) ||
      start >= end
    )
      continue;
    slots.push({
      id,
      round: t.round,
      season: t.season,
      stage,
      limit,
      start,
      end,
    });
  }
  return slots.sort((a, b) => a.start - b.start);
}
export function campSeasons(table) {
  return Object.values(table ?? {})
    .map((t) => [midnight(t?.startDate), midnight(t?.endDate) + DAY])
    .filter(([s, e]) => s < e)
    .sort((a, b) => a[0] - b[0]);
}
export function campWindow(seasons, now) {
  for (const [start, end] of seasons) {
    if (end <= now) continue;
    const first = weekStart(Math.max(now, start));
    for (const day of [1, 2, 3, 8]) {
      const base = first + day * DAY;
      const from = base + 36000000;
      const until = base + 79200000;
      if (from >= start && until <= end && now < until)
        return { start: from, end: until };
    }
  }
}
export function cupWindows(table) {
  return Object.values(table ?? {})
    .filter(
      (t) =>
        valid(t?.id) &&
        t.id > 0 &&
        valid(t.betStart) &&
        valid(t.betStart * 1000) &&
        valid(t.betEnd) &&
        valid(t.betEnd * 1000) &&
        valid(t.matchStart) &&
        t.betStart > 0 &&
        t.betStart < t.betEnd &&
        t.betEnd <= t.matchStart,
    )
    .map((t) => ({ id: t.id, start: t.betStart * 1000, end: t.betEnd * 1000 }))
    .sort((a, b) => a.start - b.start);
}
