import { LINEUP_RULES } from "../utils/HeroList.js";

export const participation = ["camp-attack", "apex-guess"];
export const extraLegacyTimes = ["00:05", "06:05", "12:05", "18:05"];
export const campDefaults = () => ({
  campGroup: 0,
  campSlotType: 0,
  campLevel: 0,
  campFormation: 1,
  campEnemyLineup: "",
});
const validCamp = (settings) =>
  settings &&
  typeof settings === "object" &&
  Object.keys(settings).every((k) => Object.hasOwn(campDefaults(), k)) &&
  [settings.campGroup, settings.campSlotType, settings.campLevel].every((v) =>
    [0, 1, 2, 3].includes(v),
  ) &&
  [1, 2, 3, 4, 5, 6].includes(settings.campFormation) &&
  ["", "其他", ...LINEUP_RULES.map((t) => t.name)].includes(
    settings.campEnemyLineup,
  );

// IDs are game completion conditions. The reward command takes a different ID.
export const goals = [
  [1, "登录", 1, 5, "P01"],
  [2, "分享", 1, 5, "P01"],
  [3, "赠金", 3, 15, "B32"],
  [4, "招募", 2, 15, "B07"],
  [5, "挂机", 5, 5, "B03"],
  [6, "点金", 3, 15, "B10"],
  [7, "开箱", 3, 15, "B08"],
  [13, "竞技场", 1, 5, "B11"],
  [12, "黑市", 1, 15, "B35"],
  [14, "盐罐", 1, 15, "B05"],
].map(([condition, name, count, points, code]) => ({
  id: String(condition),
  condition,
  name,
  count,
  points,
  code,
}));

export const extras = [
  ["points", "日活跃宝箱", "P02", "领取已达标的每日积分和宝箱"],
  ["weekly-points", "周活跃宝箱", "P03", "仅领取本周已达标的宝箱"],
  ["signin", "福利签到", "B27", "按当期累计签到档发放"],
  ["club", "俱乐部签到", "C01", "仅限已加入俱乐部的角色"],
  [
    "camp-attack",
    "篝火营地挑战",
    "C14",
    "基础次数内按所选阵容出战，最多 10 次或 3 胜，不使用道具",
  ],
  [
    "apex-guess",
    "盐山竞猜",
    "C17",
    "开赛前选助威数领先的一方，平票跳过，不投鼓槌",
  ],
  ["camp", "篝火营地领奖", "C15", "仅收已达成任务和声望奖励，不发起挑战"],
  ["gift", "每日免费特惠", "B28", "金砖 ×66、木材火把 ×5、进阶石 ×50"],
  ["cards", "每日卡礼包", "B29", "仅领免费卡和已有永久卡，不开卡或续费"],
  ["collection", "珍宝阁免费礼包", "B30", "仅发送免费档领取请求"],
  ["gacha", "扭蛋免费单抽", "B31", "周二、四、六核对免费次数，不用扭蛋币"],
  ["mail", "邮件附件", "B33", "领取已送达的普通附件"],
  ["tickets", "灯神扫荡券", "B19", "已解锁时每日最多领 3 张"],
  ["sweeps", "四阵营灯神", "B21", "只扫荡已通关且免费次数可用的阵营"],
  [
    "pass-weekly",
    "通行证周任务",
    "A13",
    "只领当期已达标的周任务经验，不购买或抽奖",
  ],
  ["peach", "蟠桃大会领奖", "C13", "核对个人和俱乐部任务及双方积分奖励"],
  ["deep-sea", "深海灯神", "B23", "周一刷新，核对本周首次免费扫荡"],
  ["weird-tower-free", "怪异寻宝", "A09", "当期累计的免费能量"],
  ["weird-tower-tasks", "怪异塔任务", "A08", "当期个人与军团达标奖"],
  ["legacy-hangup", "功法探索", "A14", "当季挂机残卷"],
  ["monthly-progress", "月度进度", "P06", "核对竞技和捕获档位，达标自动发奖"],
].map(([id, name, code, note]) => ({ id, name, code, note }));

export const options = [
  ...goals.filter((t) => ![1, 7, 12].includes(t.condition)),
  ...extras,
];
export const costs = [
  {
    id: "recruit",
    name: "招募令",
    note: "免费次数用完后，每天最多 1 枚",
    max: 1,
    item: 1001,
  },
  {
    id: "box",
    name: "木质宝箱",
    note: "只补每日开箱缺口，每天最多 3 个",
    max: 3,
    item: 2001,
  },
];
export const defaults = () => ({
  enabled: false,
  keepOnline: false,
  times: ["08:00", "20:30"],
  tasks: options.map((t) => t.id).filter((id) => !participation.includes(id)),
  campSettings: campDefaults(),
  legacyExtra: false,
  spend: [],
  weekdays: [1, 2, 3, 4, 5, 6, 7],
});
export function validPlan(plan) {
  const valid = (list, all) =>
    Array.isArray(list) &&
    new Set(list).size === list.length &&
    list.every((v) => all.some((t) => t.id === v));
  return (
    typeof plan?.enabled === "boolean" &&
    (plan.keepOnline === undefined || typeof plan.keepOnline === "boolean") &&
    Array.isArray(plan.times) &&
    plan.times.length >= 1 &&
    plan.times.length <= 6 &&
    plan.times.every(
      (t) => typeof t === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t),
    ) &&
    new Set(plan.times).size === plan.times.length &&
    valid(plan.tasks, options) &&
    (plan.campSettings === undefined || validCamp(plan.campSettings)) &&
    (plan.legacyExtra === undefined ||
      (typeof plan.legacyExtra === "boolean" &&
        (!plan.legacyExtra || plan.tasks.includes("legacy-hangup")))) &&
    (plan.weekdays === undefined ||
      (Array.isArray(plan.weekdays) &&
        plan.weekdays.length > 0 &&
        new Set(plan.weekdays).size === plan.weekdays.length &&
        plan.weekdays.every((d) => Number.isInteger(d) && d >= 1 && d <= 7))) &&
    valid(plan.spend, costs) &&
    (!plan.spend.includes("recruit") || plan.tasks.includes("4")) &&
    (plan.tasks.length > 0 || plan.spend.includes("box"))
  );
}

export const gameTime = (now) => new Date(now + 28800000).toISOString();
export const gameDay = (now) => gameTime(now).slice(0, 10);
export const clock = (now) => gameTime(now).slice(11, 16);
export function scheduledToday(plan, now) {
  return (
    !plan.weekdays ||
    plan.weekdays.includes(gameWeekday(now)) ||
    plan.spend.length > 0 ||
    plan.tasks.some((id) => !weeklyIds.includes(id))
  );
}
export function nextSlot(plan, now) {
  const times = [
    ...plan.times,
    ...(plan.legacyExtra ? extraLegacyTimes : []),
  ].sort();
  for (let days = 0; days <= 7; days++) {
    const day = now + days * 86400000;
    if (!scheduledToday(plan, day)) continue;
    const next = times.find((t) => days > 0 || t > clock(now));
    if (next)
      return days === 0
        ? next
        : `${days === 1 ? "明天" : gameDay(day).slice(5)} ${next}`;
  }
  return "—";
}
export const weeklyIds = ["weekly-points", "deep-sea", "pass-weekly"];
export const eventIds = [
  "peach",
  "camp",
  "weird-tower-free",
  "weird-tower-tasks",
  "legacy-hangup",
];
export const trackingIds = [...eventIds, ...participation, "salt-cup"];
// An explicit allowlist keeps new challenges, draws and purchases out of claim-only runs.
export const groups = {
  weekly: weeklyIds,
  events: eventIds,
  rewards: [
    "points",
    "weekly-points",
    "pass-weekly",
    "gift",
    "cards",
    "collection",
    "mail",
    "tickets",
    ...eventIds,
  ],
};
export const isSync = (mode) =>
  ["sync", "weekly-sync", "events-sync", "overview-sync"].includes(mode);
export const gameWeekday = (now) => new Date(now + 28800000).getUTCDay() || 7;
export const weekStart = (now) =>
  Math.floor((now + 28800000) / 86400000) * 86400000 -
  28800000 -
  (gameWeekday(now) - 1) * 86400000;
export function inWeek(stamp, now) {
  return (
    Number.isSafeInteger(stamp) &&
    stamp > 0 &&
    stamp * 1000 >= weekStart(now) &&
    stamp * 1000 <= now
  );
}
export function allowed(plan, id) {
  if (typeof id !== "string") return false;
  if (isSync(id) || id === "all") return true;
  if (Object.hasOwn(groups, id))
    return groups[id].some((t) => allowed(plan, t));
  if (id === "weekly-points" && !plan.weekdays && plan.tasks.includes("points"))
    return true;
  if (id === "7") return plan.spend.includes("box");
  return plan.tasks.includes(id);
}
