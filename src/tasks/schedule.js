import {
  campSeasons,
  campWindow,
  cupWindows,
  guessWindows,
} from "./contestTimes.js";
import { allowed, gameDay, gameWeekday, goals, weeklyIds } from "./plan.js";

const MINUTE = 60000;
const DAY = 86400000;
const midnight = (ms) => Math.floor((ms + 28800000) / DAY) * DAY - 28800000;
// Times here are queue targets in Beijing time. They never override a game window.
const rounds = [
  ["00:10", "signin", "club", "gift", "cards", "collection", "mail"],
  ["00:25", "2", "3", "4", "6", "7", "12", "points", "weekly-points"],
  ["01:10", "tickets", "sweeps", "deep-sea"],
  ["00:16", "pass-daily", "free-events"],
  ["08:15", "free-fish"],
  ["08:45", "study"],
  [
    "09:10",
    "pass-weekly",
    "weekly-points",
    "weekly-rewards",
    "nightmare-rewards",
  ],
  ["09:30", "daily-boss"],
  ["10:30", "genie-fight", "genie-auto"],
  ["10:40", "deep-fight", "deep-auto"],
  ["12:10", "pass-daily", "free-events"],
  ["15:30", "daily-boss"],
  ["21:30", "daily-boss"],
  ["21:40", "gift", "cards", "collection"],
  [
    "23:45",
    "points",
    "weekly-points",
    "pass-daily",
    "pass-weekly",
    "weekly-rewards",
    "nightmare-rewards",
    "free-events",
  ],
  [
    "17:10",
    "2",
    "3",
    "4",
    "6",
    "7",
    "12",
    "tickets",
    "sweeps",
    "deep-sea",
    "club",
    "signin",
  ],
  [
    "23:15",
    "points",
    "weekly-points",
    "pass-weekly",
    "mail",
    "peach",
    "monthly-progress",
    "pass-daily",
    "weekly-rewards",
    "free-events",
    "5",
    "14",
  ],
];
const resourceTimes = ["00:05", "06:05", "12:05", "18:05"];
const events = [
  [
    "legacy-hangup",
    "LegacyScheduleConf",
    "legacyStart",
    "legacyEnd",
    resourceTimes,
  ],
  [
    "merge-rewards",
    "EvoTowerScheduleConf",
    "evoGachaStart",
    "evoGachaEnd",
    resourceTimes,
  ],
  [
    "weird-tower-free",
    "EvoTowerScheduleConf",
    "evoGachaStart",
    "evoGachaEnd",
    resourceTimes,
  ],
  [
    "evo-tower-rewards",
    "EvoTowerScheduleConf",
    "evoTowerStart",
    "evoTowerEnd",
    ["00:20", "04:20", "08:20", "12:20", "16:20", "20:20", "22:30"],
  ],
  [
    "weird-tower-tasks",
    "EvoTowerScheduleConf",
    "evoTowerStart",
    "evoTowerEnd",
    ["12:20", "22:30"],
  ],
];
const valid = Number.isSafeInteger;
function minute(t) {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}

// Eight days includes the next occurrence of a weekday already past today.
// The same calendar is used for the UI and the scheduler, never the UI snapshot.
export function buildCalendar(raw, now) {
  const first = midnight(now);
  const slots = [];
  const contests = [
    ["apex-guess", guessWindows(raw.ApexScheduleConf)],
    ["salt-cup", cupWindows(raw.FootballMatchScheduleConf)],
  ];
  const seasons = campSeasons(raw.ClubWarScheduleConf);
  const battle = raw.ClubWarConstantConf?.matchDayBattleTime;
  const peach = raw.PayLoadConstant;
  const dates = new Set(
    Object.values(raw.PayLoadScheduleConf ?? {}).map((row) => row?.serverDate),
  );
  const arena = raw.ConstantConf;
  const draw = raw.GachaConstant;
  for (let day = first; day < first + 8 * DAY; day += DAY) {
    const tomorrow = day + DAY;
    const weekday = gameWeekday(day);
    const time = (t) => day + minute(t) * MINUTE;
    function add(id, at, until = tomorrow) {
      if (valid(at) && valid(until) && day <= at && at < tomorrow && at < until)
        slots.push({ id, at, until: Math.min(until, tomorrow), weekday });
    }
    for (const [t, ...ids] of rounds) for (const id of ids) add(id, time(t));
    for (let hour = 0; hour < 24; hour++) {
      const t = time("00:35") + hour * 60 * MINUTE;
      if (hour % 4 === 0) add("hangup-help", t - 3 * MINUTE);
      if (hour % 2 === 0) {
        add("hangup-income", t);
        add("5", t);
      }
      add("bottle-auto", t);
      add("14", t);
    }
    for (let t = time("00:42"); t < tomorrow; t += 4 * 60 * MINUTE)
      add("tower-rewards", t);
    for (const t of ["09:35", "15:35", "22:35"])
      add("club-boss", time(t), time("23:30"));
    if (
      arena?.dreamTime === 172800 &&
      Array.isArray(arena.dreamUnlock) &&
      arena.dreamUnlock.some(
        (d) =>
          Number.isInteger(d) && d >= 1 && d <= 7 && (weekday - d + 7) % 7 < 2,
      )
    )
      for (let t = time("00:48"); t < tomorrow; t += 60 * MINUTE)
        add("dream-team", t, t + 55 * MINUTE);
    if (arena?.evoTowerEnergyMax === 10 && arena.evoTowerEnergyUp === 1800) {
      for (const row of Object.values(raw.EvoTowerScheduleConf ?? {})) {
        if (
          !valid(row?.id) ||
          !valid(row.evoTowerStart) ||
          !valid(row.evoTowerEnd)
        )
          continue;
        const start = row.evoTowerStart * 1000;
        const end = row.evoTowerEnd * 1000;
        if (start >= tomorrow || end <= day) continue;
        for (let t = time("00:20"); t < tomorrow; t += 60 * MINUTE)
          if (t >= start) add("evo-fight", t, Math.min(t + 55 * MINUTE, end));
      }
    }
    // One round per hour, even though a fish regenerates every 30 minutes.
    // Leave five minutes between rounds. add() also clips at game midnight.
    if (arena?.towerEnergyMax === 10 && arena.towerEnergyUp === 1800) {
      for (let t = time("00:12"); t < tomorrow; t += 60 * MINUTE)
        add("tower", t, t + 55 * MINUTE);
    }
    if (
      draw?.gachaFreeNum === 1 &&
      Array.isArray(draw.gachaFreeDay) &&
      draw.gachaFreeDay.includes(weekday)
    ) {
      for (const t of ["01:25", "17:10"]) add("gacha", time(t));
    }
    if (
      arena?.arenaStarTime === 21600 &&
      arena.arenaOverTime === 79200 &&
      arena.arenaMaxFreeNum === 3
    ) {
      for (const t of ["06:15", "19:10"])
        add("13", time(t), day + arena.arenaOverTime * 1000);
    }
    if (seasons.some(([start, end]) => day >= start && day < end))
      add("camp", time("22:10"));
    const camp = campWindow(seasons, day);
    if (
      camp?.start < tomorrow &&
      battle?.[0] === 36000 &&
      battle[1] === 79200
    ) {
      add("camp-attack", camp.start + 10 * MINUTE, camp.end);
      add("camp-attack", time("15:00"), camp.end);
      add("camp-attack", camp.end - 60 * MINUTE, camp.end);
    }
    for (const [id, windows] of contests) {
      for (const slot of windows) {
        if (slot.end <= day || slot.start >= tomorrow) continue;
        const first = Math.max(slot.start, slot.end - 60 * MINUTE);
        add(id, first, slot.end);
        const last = slot.end - 15 * MINUTE;
        if (last > first) add(id, last, slot.end);
      }
    }
    // Unclaimed peach rewards also remain eligible outside the competition.
    if (
      dates.has(gameDay(day).replaceAll("-", "/")) &&
      valid(peach?.matchStartTime) &&
      valid(peach.totalTime) &&
      peach.totalTime > 0
    ) {
      add(
        "peach",
        day +
          peach.matchStartTime * 3600000 +
          peach.totalTime * 1000 +
          10 * MINUTE,
      );
    }
    for (const [id, table, from, to, times] of events) {
      for (const row of Object.values(raw[table] ?? {})) {
        if (!valid(row?.[from]) || !valid(row[to]) || !valid(row.id)) continue;
        const start = row[from] * 1000;
        const end = row[to] * 1000;
        if (start >= tomorrow || end <= day || end <= start) continue;
        for (const t of times) if (time(t) >= start) add(id, time(t), end);
        // Reserve queue time before the season closes, even on a short final day.
        add(id, Math.max(start, end - 30 * MINUTE), end);
      }
    }
  }
  return slots.sort((a, b) => a.at - b.at);
}

export function selectSchedule(calendar, plan, now, marks = {}) {
  const due = new Map();
  const upcoming = {};
  if (plan.enabled)
    for (const slot of calendar) {
      const { id, at, until, weekday } = slot;
      if (until <= now || at <= (marks[id] ?? 0) || !allowed(plan, id))
        continue;
      if (
        weeklyIds.includes(id) &&
        plan.weekdays &&
        !plan.weekdays.includes(weekday)
      )
        continue;
      if (at <= now) due.set(id, slot);
      if (at <= now || upcoming[id] === undefined) upcoming[id] = at;
    }
  // These follow-up claims are part of the triggering task, not extra runs.
  function follow(id, at) {
    if (at && allowed(plan, id) && (!upcoming[id] || at < upcoming[id]))
      upcoming[id] = at;
  }
  for (const { id } of goals) {
    const at = upcoming[id];
    if (!at) continue;
    follow("points", at);
    if (!plan.weekdays || plan.weekdays.includes(gameWeekday(at)))
      follow("weekly-points", at);
  }
  follow("camp", upcoming["camp-attack"]);
  follow("tower-rewards", upcoming.tower);
  follow("evo-tower-rewards", upcoming["evo-fight"]);
  return { due: [...due.values()], upcoming };
}
