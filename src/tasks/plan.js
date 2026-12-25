import { LINEUP_RULES } from "../utils/HeroList.js";

const contenders = ["camp-attack", "apex-guess", "salt-cup"];
export const defaultCupPick = "popular";
export const cupChoices = [
  { value: defaultCupPick, label: "当前票数多的那队" },
  { value: 1, label: "主胜" },
  { value: 2, label: "平局" },
  { value: 3, label: "客胜" },
];
export const cupLabel = (value) =>
  cupChoices.find((c) => c.value === value)?.label;
export const popularCupNotice =
  "只比较两队的全服票数，同票或票数不全时跳过，不自动选平局。当前盐杯无法读取双方支持率或票数，此策略会跳过竞猜。";
export function cupChoiceNotice(value) {
  if (value === defaultCupPick)
    return `未选的免费对阵选「${cupLabel(value)}」。${popularCupNotice}已提交的选择不能撤回。`;
  if (value === 2)
    return "仅在积分赛选「平局」，淘汰赛或赛制不明时跳过。已提交的选择不能撤回。";
  return `所有未选的免费对阵选「${cupLabel(value)}」，已提交的选择不能撤回。`;
}
export const extraOptIns = [
  "evo-fight",
  "bottle-auto",
  "daily-boss",
  "club-boss",
  "free-fish",
  "genie-fight",
  "deep-fight",
  "genie-auto",
  "deep-auto",
  "study",
  "dream-team",
];
export const participation = [...contenders, "tower", ...extraOptIns];
export const freeDailyIds = [
  "hangup-help",
  "hangup-income",
  "bottle-auto",
  "daily-boss",
  "club-boss",
  "free-fish",
  "genie-fight",
  "deep-fight",
  "genie-auto",
  "deep-auto",
  "study",
  "dream-team",
];
export const moreEventIds = [
  "pass-daily",
  "merge-rewards",
  "evo-fight",
  "weekly-rewards",
  "nightmare-rewards",
  "free-events",
];
export const hostedIds = [...freeDailyIds, ...moreEventIds];
export const hostedFreeIds = hostedIds.filter(
  (id) => !extraOptIns.includes(id),
);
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

export const dailyBottleNotice =
  "日常未达标时自动启动已停机的盐罐机器人，可能影响手动占罐。达标后持续收罐需单独开启。";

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
    "按两队助威数计算支持率，选领先队。平票跳过，不投鼓槌。",
  ],
  [
    "salt-cup",
    "盐杯竞猜",
    "C18",
    `只投未选的免费对阵，提交后不能改选。${popularCupNotice}`,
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
  [
    "tower",
    "咸将塔挑战",
    "B18",
    "每小时第 12 分挑战一轮，逐场用完现有小鱼干及本轮补给，不购买或换阵",
  ],
  [
    "tower-rewards",
    "咸将塔章节奖",
    "B18",
    "每 10 层一章，核实通关和已领奖记录后领取",
  ],
  [
    "evo-fight",
    "变异咸将塔挑战",
    "A07",
    "爬塔期内每小时第 20 分挑战一轮，只用已有变异鱼干，不购买、不换阵",
  ],
  [
    "evo-tower-rewards",
    "变异咸将塔章节奖",
    "A07",
    "活动期内领取怪异咸将塔已通关章节奖励，挑战需另行授权",
  ],
  ["weird-tower-free", "怪异寻宝", "A09", "当期累计的免费能量"],
  ["weird-tower-tasks", "怪异塔任务", "A08", "当期个人与军团达标奖"],
  ["legacy-hangup", "功法探索", "A14", "当季挂机残卷"],
  ["hangup-help", "挂机加钟", "B04", "只补可用的免费助力槽位，不购买时长"],
  [
    "hangup-income",
    "持续收挂机收益",
    "B03",
    "00:35 起每 2 小时收取一次，达标后继续收取",
  ],
  [
    "bottle-auto",
    "盐罐机器人与持续收罐",
    "B05",
    "每小时第 35 分检查，日常达标后也会启动和收取。运行中不重置计时，自动占罐可能影响手动占罐",
  ],
  [
    "daily-boss",
    "每日咸王",
    "B17",
    "09:30、15:30、21:30 检查，按当前阵容每天最多尝试 3 场",
  ],
  [
    "club-boss",
    "俱乐部BOSS",
    "C02",
    "09:35、15:35、22:35 检查，只打当天前两次免费挑战，不换阵或购买次数",
  ],
  [
    "free-fish",
    "普通免费捕获",
    "B14",
    "只用能核实的免费机会，无法排除消耗鱼竿时跳过",
  ],
  [
    "genie-fight",
    "四阵营灯神挑战核对",
    "B20",
    "只读核对通关层数、挑战进度与免费扫荡，不发起挑战",
  ],
  [
    "deep-fight",
    "深海灯神挑战核对",
    "B22",
    "只读核对本周挑战进度与免费扫荡，不发起挑战",
  ],
  [
    "genie-auto",
    "四阵营灯神免费挑战",
    "B20",
    "每天 10:30 检查，使用已保存阵容轮流挑战未通关阵营，每天合计最多 10 场。无法确认免费余量时跳过。",
  ],
  [
    "deep-auto",
    "深海灯神免费挑战",
    "B22",
    "每天 10:40 检查，使用已保存阵容，每周最多 10 场。无法确认免费余量时跳过。",
  ],
  ["study", "咸鱼大冲关", "B37", "只处理当日已确认的免费场次，不消耗能量"],
  [
    "dream-team",
    "咸王梦境推进",
    "B24",
    "本期未选时按等级从高到低锁定 5 名武将，同级优先红淬更多的。保留已选阵容，每轮至多推进 8 层，不购买商品。",
  ],
  [
    "pass-daily",
    "通行证日任务和等级奖",
    "A13",
    "只领取当期已达标且确认可领的奖励，不购买",
  ],
  [
    "merge-rewards",
    "怪异寻宝合成奖励",
    "A10",
    "只领取已合成进度奖励，不开箱、不自动合成",
  ],
  [
    "weekly-rewards",
    "宝箱周和招募周核对",
    "A01",
    "检查当期活动达标与奖励，不代开箱或招募",
  ],
  [
    "nightmare-rewards",
    "十殿试炼周奖励核对",
    "B38",
    "核对本周试炼资格和枕头，周奖请在游戏确认，不组队、不使用枕头",
  ],
  [
    "free-events",
    "活动免费礼包与卡权益",
    "A12",
    "核对当期免费档和已有权益，不补签、不付费",
  ],
  ["monthly-progress", "月度进度", "P06", "核对竞技和捕获档位，达标自动发奖"],
].map(([id, name, code, note]) => ({ id, name, code, note }));

export const options = [
  ...goals.filter((t) => ![1, 7, 12].includes(t.condition)),
  ...extras,
];
const bronzeMarket = {
  name: "黑市首格 · 青铜宝箱 ×2",
  note: "每天最多买一份，按实时折扣最高 400 金砖。售罄不换购，不刷新，不执行采购清单",
  max: 1,
};
export const costs = [
  {
    id: "box-all",
    name: "顺序开箱",
    note: "木质 → 青铜 → 黄金 → 铂金 → 钻石。选首个至少有 3 个的档位，3–9 个全开，10 个及以上开 10 个。每天最多一批，可能使用稀有箱",
    max: 10,
  },
  { id: "market", ...bronzeMarket },
  // Older saved plans used a separate ID for the same bronze pair.
  { id: "market-first", ...bronzeMarket },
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
    note: "仅开木质宝箱，少于 3 个跳过，3–9 个全开，10 个及以上开 10 个。与顺序开箱每天共用一批",
    max: 10,
    item: 2001,
  },
];
export const defaults = (hosted = false) => ({
  enabled: false,
  keepOnline: false,
  tasks: options
    .map((t) => t.id)
    .filter(
      (id) =>
        !participation.includes(id) &&
        (hosted === true || !hostedIds.includes(id)),
    ),
  campSettings: campDefaults(),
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
    (plan.times === undefined ||
      (Array.isArray(plan.times) &&
        plan.times.length >= 1 &&
        plan.times.length <= 6 &&
        plan.times.every(
          (t) => typeof t === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t),
        ) &&
        new Set(plan.times).size === plan.times.length)) &&
    valid(plan.tasks, options) &&
    (plan.campSettings === undefined || validCamp(plan.campSettings)) &&
    (plan.tasks.includes("salt-cup")
      ? !!cupLabel(plan.cupPick)
      : plan.cupPick === undefined) &&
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
    !(plan.spend.includes("box") && plan.spend.includes("box-all")) &&
    !(plan.spend.includes("market") && plan.spend.includes("market-first")) &&
    (plan.tasks.length > 0 || plan.spend.length > 0)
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
export const weeklyIds = [
  "weekly-points",
  "deep-sea",
  "pass-weekly",
  "weekly-rewards",
  "nightmare-rewards",
  "deep-fight",
  "deep-auto",
];
export const eventIds = [
  "peach",
  "camp",
  "evo-tower-rewards",
  "weird-tower-free",
  "weird-tower-tasks",
  "legacy-hangup",
];
export const trackingIds = ["tower-rewards", ...eventIds, ...contenders];
// An explicit allowlist keeps new challenges, draws and purchases out of claim-only runs.
export const groups = {
  weekly: weeklyIds.filter((id) => !participation.includes(id)),
  events: [...eventIds, "pass-daily", "merge-rewards", "free-events"],
  rewards: [
    "points",
    "weekly-points",
    "pass-weekly",
    "pass-daily",
    "weekly-rewards",
    "nightmare-rewards",
    "merge-rewards",
    "free-events",
    "gift",
    "cards",
    "collection",
    "mail",
    "tickets",
    "tower-rewards",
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
  if (id === "7")
    return plan.spend.includes("box") || plan.spend.includes("box-all");
  if (id === "12")
    return plan.spend.includes("market") || plan.spend.includes("market-first");
  return plan.tasks.includes(id);
}
