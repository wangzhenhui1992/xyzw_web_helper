import { gameTime } from "../../tasks/plan.js";

// Matching, previews and countdowns all use the game's UTC+8 calendar. A
// reservation and a countdown must still refer to the original UTC instant.
const fields = [
  [0, 59, "分钟"],
  [0, 23, "小时"],
  [1, 31, "日期"],
  [1, 12, "月份"],
  [0, 7, "星期"],
];

function rangeOf(part, min, max) {
  const match = /^(\*|\d+)(?:-(\d+))?(?:\/(\d+))?$/.exec(part);
  if (!match) return null;
  const [, first, last, every] = match;
  if (first === "*" && last != null) return null;
  const start = first === "*" ? min : Number(first);
  const end =
    last == null
      ? first === "*" || every != null
        ? max
        : start
      : Number(last);
  const step = Number(every ?? 1);
  if (
    start < min ||
    end > max ||
    end < start ||
    !Number.isSafeInteger(step) ||
    step < 1
  )
    return null;
  return { start, end, step };
}

export function validateCronField(field, min, max, name) {
  const valid =
    (field === "?" && ["日期", "星期"].includes(name)) ||
    field.split(",").every((part) => {
      if (
        name === "日期" &&
        (part === "L" || /^(?:0?[1-9]|[12]\d|3[01])W$/.test(part))
      )
        return true;
      if (name === "星期" && /^0?[0-7](?:L|#[1-5])$/.test(part)) return true;
      return rangeOf(part, min, max) !== null;
    });
  return valid
    ? { valid }
    : {
        valid,
        message: `${name}字段格式错误，请检查范围 ${min}～${max} 和步长`,
      };
}

export function validateCronExpression(expression) {
  const parts =
    typeof expression === "string" ? expression.trim().split(/\s+/) : [];
  if (parts.length !== fields.length)
    return {
      valid: false,
      message: "Cron表达式必须包含5个字段：分 时 日 月 周",
    };
  for (const [index, field] of fields.entries()) {
    const check = validateCronField(parts[index], ...field);
    if (!check.valid) return check;
  }
  return { valid: true, message: "Cron表达式格式正确" };
}

export function parseCronField(field, min, max) {
  const values = new Set();
  for (const part of field.split(",")) {
    const range = rangeOf(part, min, max);
    if (!range) continue; // Calendar constraints are evaluated per date below.
    for (let i = range.start; i <= range.end; i += range.step) values.add(i);
  }
  return [...values].sort((a, b) => a - b);
}

function nearestWeekday(year, month, target, last) {
  const day = Math.min(target, last);
  const weekday = new Date(Date.UTC(year, month, day)).getUTCDay();
  if (weekday === 6) return day === 1 ? day + 2 : day - 1;
  if (weekday === 0) return day === last ? day - 2 : day + 1;
  return day;
}

function compile(task) {
  let expression;
  if (task.runType === "daily") {
    if (
      typeof task.runTime !== "string" ||
      !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(task.runTime)
    )
      return null;
    const [hour, minute] = task.runTime.split(":");
    expression = `${minute} ${hour} * * *`;
  } else if (task.runType === "cron") {
    expression = task.cronExpression;
    // Imported schedules may bypass the editor, including a zero step.
    if (!validateCronExpression(expression).valid) return null;
  } else return null;
  const parts = expression.trim().split(/\s+/);
  const [minutes, hours, dates, months, weekdays] = parts.map((part, i) =>
    parseCronField(part, fields[i][0], fields[i][1]),
  );
  const anyDate = ["*", "?"].includes(parts[2]);
  const anyWeekday = ["*", "?"].includes(parts[4]);
  const dateRules = parts[2].split(",");
  const weekdayRules = parts[4].split(",");

  function matchesDate(current) {
    const month = current.getUTCMonth();
    if (!months.includes(month + 1)) return false;
    if (anyDate && anyWeekday) return true;
    const year = current.getUTCFullYear();
    const day = current.getUTCDate();
    const weekday = current.getUTCDay();
    const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const dateMatch =
      dates.includes(day) ||
      dateRules.some((rule) =>
        rule === "L"
          ? day === last
          : rule.endsWith("W") &&
            day ===
              nearestWeekday(year, month, Number(rule.slice(0, -1)), last),
      );
    const weekdayMatch =
      weekdays.includes(weekday) ||
      (weekday === 0 && weekdays.includes(7)) ||
      weekdayRules.some((rule) => {
        if (rule.endsWith("L"))
          return Number(rule.slice(0, -1)) % 7 === weekday && day + 7 > last;
        if (!rule.includes("#")) return false;
        const [target, nth] = rule.split("#").map(Number);
        return target % 7 === weekday && Math.ceil(day / 7) === nth;
      });
    // In five-field Cron, two restricted day fields are alternatives.
    if (anyDate) return weekdayMatch;
    if (anyWeekday) return dateMatch;
    return dateMatch || weekdayMatch;
  }
  return { minutes, hours, matchesDate };
}

export function matchesScheduledTask(task, now = new Date()) {
  const schedule = compile(task);
  if (!schedule) return false;
  const current = new Date(gameTime(now.getTime()));
  return (
    schedule.minutes.includes(current.getUTCMinutes()) &&
    schedule.hours.includes(current.getUTCHours()) &&
    schedule.matchesDate(current)
  );
}

export function matchesCronExpression(cronExpression, now) {
  return matchesScheduledTask({ runType: "cron", cronExpression }, now);
}

function nextTimes(task, count, now) {
  const schedule = compile(task);
  if (!schedule) return [];
  const times = [];
  const current = new Date(gameTime(now.getTime()));
  const offset = current.getTime() - now.getTime();
  current.setUTCHours(0, 0, 0, 0);
  // Search by calendar day, not minute. Bound impossible dates while allowing
  // Feb 29 to be found even when the next century year isn't a leap year.
  const limit = 8 * 366 * count;
  for (let day = 0; day <= limit; day++) {
    if (day) current.setUTCDate(current.getUTCDate() + 1);
    if (!schedule.matchesDate(current)) continue;
    for (const hour of schedule.hours) {
      for (const minute of schedule.minutes) {
        const instant =
          current.getTime() - offset + (hour * 60 + minute) * 60000;
        if (instant <= now.getTime()) continue;
        times.push(new Date(instant));
        if (times.length >= count) return times;
      }
    }
  }
  return times;
}

export function calculateNextExecutionTime(task, now = new Date()) {
  return nextTimes(task, 1, now)[0] ?? null;
}

export function calculateNextRuns(
  minute,
  hour,
  date,
  month,
  weekday,
  count = 5,
  now = new Date(),
) {
  const cronExpression = [minute, hour, date, month, weekday].join(" ");
  return nextTimes({ runType: "cron", cronExpression }, count, now).map(
    (instant) => gameTime(instant.getTime()).slice(0, 19).replace("T", " "),
  );
}

/**
 * 格式化时间差
 * @param {number} ms - 毫秒数
 * @returns {string} - 格式化后的时间字符串
 */
export const formatTimeDifference = (ms) => {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  const remainingHours = hours % 24;
  const remainingMinutes = minutes % 60;
  const remainingSeconds = seconds % 60;

  let result = "";
  if (days > 0) result += `${days}天`;
  if (remainingHours > 0 || days > 0) result += `${remainingHours}小时`;
  if (remainingMinutes > 0 || remainingHours > 0 || days > 0)
    result += `${remainingMinutes}分`;
  result += `${remainingSeconds}秒`;

  return result;
};
