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
  ["points", "日周积分宝箱", "P02", "领取已达标的每日、每周档位"],
  ["signin", "福利签到", "B27", "按当期累计签到档发放"],
  ["club", "俱乐部签到", "C01", "仅限已加入俱乐部的角色"],
  ["camp", "篝火营地领奖", "C15", "仅收已达成任务和声望奖励，不发起挑战"],
  ["gift", "每日免费特惠", "B28", "金砖 ×66、木材火把 ×5、进阶石 ×50"],
  ["cards", "每日卡礼包", "B29", "仅领免费卡和已有永久卡，不开卡或续费"],
  ["collection", "珍宝阁免费礼包", "B30", "仅发送免费档领取请求"],
  ["gacha", "扭蛋免费单抽", "B31", "周二、四、六核对免费次数，不用扭蛋币"],
  ["mail", "邮件附件", "B33", "领取已送达的普通附件"],
  ["tickets", "灯神扫荡券", "B19", "已解锁时每日最多领 3 张"],
  ["sweeps", "四阵营灯神", "B21", "只扫荡已通关且免费次数可用的阵营"],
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
  times: ["08:00", "20:30"],
  tasks: options.map((t) => t.id),
  spend: [],
});
export function validPlan(plan) {
  const valid = (list, all) =>
    Array.isArray(list) &&
    new Set(list).size === list.length &&
    list.every((v) => all.some((t) => t.id === v));
  return (
    typeof plan?.enabled === "boolean" &&
    Array.isArray(plan.times) &&
    plan.times.length >= 1 &&
    plan.times.length <= 6 &&
    plan.times.every(
      (t) => typeof t === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t),
    ) &&
    new Set(plan.times).size === plan.times.length &&
    valid(plan.tasks, options) &&
    valid(plan.spend, costs) &&
    (!plan.spend.includes("recruit") || plan.tasks.includes("4")) &&
    (plan.tasks.length > 0 || plan.spend.includes("box"))
  );
}

export const gameTime = (now) => new Date(now + 28800000).toISOString();
export const gameDay = (now) => gameTime(now).slice(0, 10);
export const clock = (now) => gameTime(now).slice(11, 16);
export function nextSlot(times, now) {
  const next = times.toSorted().find((t) => t > clock(now));
  return next || `明天 ${times.toSorted()[0]}`;
}
export function allowed(plan, id) {
  if (id === "sync" || id === "all") return true;
  if (id === "7") return plan.spend.includes("box");
  return plan.tasks.includes(id);
}
