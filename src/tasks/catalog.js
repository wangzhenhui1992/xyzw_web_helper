import actions from "../../docs/reference/game-catalog/actions.csv?raw";
import tiers from "../../docs/reference/game-catalog/rewards.csv?raw";
import { apexScheduleMap, apexStageNames } from "../utils/apexStageMap.js";
import { campWindow, guessWindows } from "./contestTimes.js";
import {
  costs,
  dailyBottleNotice,
  gameTime,
  options,
  popularCupNotice,
  weekStart,
} from "./plan.js";
import { unlockRequirement } from "./unlocks.js";
import windows from "./windows.json";

// These two versioned UTF-8 tables have one record per physical line.
function rows(csv) {
  return csv
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) =>
      Array.from(
        `,${line}`.matchAll(/,(?:"((?:[^"]|"")*)"|([^,]*))/g),
        (m) => m[1]?.replaceAll('""', '"') ?? m[2],
      ),
    );
}
export const towerRoundNotice =
  "每小时第 12 分自动挑战一轮，手动补做也执行一轮。逐场用完全部现有小鱼干，含本轮获得的补给。战败后确认已扣鱼干仍继续，异常或章节奖无法领取时停止。不购买，不换阵。";
const schedule = {
  P01: "每日重置 · 竞技场另限时",
  P02: "每日达标后",
  P03: "周一重置，周内补领",
  B03: "00:35 起每 2 小时 · 冷却 5 秒",
  B05: "每小时第 35 分检查 · 依罐型 3 / 3.5 / 5 小时",
  B10: "每日前 3 次免费",
  B11: "每日 06:00–22:00 · 前 3 场免费",
  B14: "每日 3 次免费 · 核实剩余次数后捕获",
  B17: "09:30、15:30、21:30 · 每日合计最多 3 场",
  B20: "10:30 · 四阵营每日共享 10 次挑战",
  B18: "解锁后按进度领奖 · 每小时第 12 分挑战一轮",
  A07: "爬塔期每小时挑战一轮 · 按进度领奖",
  B19: "每日 3 张 · 第 3001 关解锁",
  B21: "已通关阵营 · 每日各 1 次免费",
  B22: "10:40 · 每周最多挑战 10 次",
  B38: "周一刷新 · 按殿核对本周通关",
  B39: "本周通关后 · 与罗盘累计分开",
  B40: "周限额与图鉴累计分别核对",
  A13: "按活动开放 · 周任务单独重置",
  C16: "赛季内每周胜场累计",
  B23: "周一重置 · 每周免费 1 次",
  B24: "周三、周日开启 · 每期 48 小时",
  B25: "周三至周四、周日至周一",
  B31: "周二、四、六 · 每次免费 1 抽",
  C02: "09:35、15:35、22:35 · 23:30 截止，前 2 次免费",
  C13: "比赛日 20:00–20:30",
  C14: "赛期周二至四 10:00–22:00",
  C15: "当期奖励达标后",
  C17: "淘汰赛开放后至开赛前",
  C18: "按盐杯各场竞猜起止时间",
  A14: "基础容量 6 小时 · 已开始探索后累计",
};
const rewards = rows(tiers);
const weeklyCodes = new Set([
  "P03",
  "B13",
  "B22",
  "B23",
  "B24",
  "B25",
  "B38",
  "B39",
  "B40",
  "B41",
  "B42",
  "C05",
  "C06",
  "C13",
  "C14",
  "C15",
  "C16",
  "C17",
  "C18",
  "A13",
  "A26",
  "B31",
]);
const eventCodes = new Set([
  "B24",
  "B25",
  "B31",
  "B41",
  "C05",
  "C06",
  "C07",
  "C08",
  "C09",
  "C13",
  "C14",
  "C15",
  "C16",
  "C17",
  "C18",
  "C19",
  "C21",
  "C22",
  "G06",
  "G12",
]);
const limits = {
  P01: "按计划补做免费及已授权项目。登录随连接完成。黑市、开箱和额外招募需单独授权。",
  B03: "每日目标为收取 5 次，另可启用持续收取收益。",
  B04: "只补可用的免费助力槽位，不购买时长或快速挂机。",
  B05: dailyBottleNotice,
  B07: "优先免费招募。单独授权后，每天最多再使用 1 枚招募令。",
  B08: `单独授权，可选仅木质或按顺序开箱。${costs.find((t) => t.id === "box-all").note}。`,
  B35: "单独授权后每天只买一次黑市首格的青铜宝箱 ×2，按实时折扣最高 400 金砖。售罄或商品信息不符时跳过，不刷新货架。",
  B11: "仅补当日免费场次，不使用门票。",
  B18: `每通关 10 层可领章节奖励。仅后台托管角色可单独开启挑战。${towerRoundNotice}`,
  A07: "章节领奖与挑战分别授权。爬塔期内每小时用现有怪异鱼干挑战一轮，无法核实胜负时停止。个人和军团任务奖励见 A08。",
  A01: "只核对当期宝箱和招募消耗进度，周轮次奖请在游戏内核对。",
  A02: "只核对当期宝箱和招募消耗进度，周轮次奖请在游戏内核对。",
  A10: "只领已合成进度奖励，不代合成或开箱。",
  A12: "仅核对当期已知免费档和已有卡权益，不抽奖或补签。",
  B14: "仅在普通鱼竿库存为零且能核实免费次数时捕获。",
  B17: "按当前阵容每天最多挑战 3 场，伤害档奖励以游戏结算为准。",
  C02: "仅限当前俱乐部，最多使用当天前两次免费机会，不换阵、不购买次数。",
  B20: "核对和挑战分别授权，只有确认剩余免费次数并有保存阵容时才会出战。免费扫荡见 B21。",
  B22: "自动挑战另需主线第 6001 关、赛季资格和已保存的深海阵容。免费扫荡见 B23。",
  B24: `单独开启后，开放日每小时第 48 分检查。${options.find((t) => t.id === "dream-team").note}`,
  B37: "只答已确认的免费场次，核对新增答题奖励。",
  B38: "仅核对枕头库存。组队、挑战和周奖请在游戏内确认。",
  B21: "仅补已通关阵营当天的首次免费扫荡，不消耗库存券。",
  B29: "仅领取免费卡和已有永久卡的每日奖励。",
  B31: "只抽已核实的当日免费次数。",
  C13: "只领取已达标的运输任务及个人和俱乐部积分档。赛程表示比赛时间，能否补领以角色状态为准。",
  A13: "当期通行证日任务和等级奖、周任务分别授权。只领已达标部分，不购买。",
  C14: "逐角色开启。周二至四 10:00–22:00，挑战 10 次或胜 3 场停止。不会购买次数或用道具。",
  C15: "只领取已达标的任务和声望奖励。",
  C17: "仅在单独开启盐山竞猜后选择助威数较高的一方。已选、平票或数据不完整时跳过，不发起助威或兑换。",
  C18: `开启后默认选当前票数多的那队，也可固定选主胜、客胜或平局。平局仅限积分赛。截止前 60、15 分钟只投未选的免费对阵。${popularCupNotice}`,
  A14: "只收当季已开启探索的挂机残卷。托管约每 6 小时自动收取，不开箱、不赠送。",
  A09: "仅收取累计免费能量。",
};
const automation = new Set([
  ...options.map((t) => t.code),
  "P03",
  "P01",
  "P04",
  "P05",
]);
const consentCodes = new Set([
  "B08",
  "B14",
  "B17",
  "B24",
  "B35",
  "B37",
  "C02",
  "C14",
  "C17",
  "C18",
  "B20",
  "B22",
]);
const checkCodes = new Set(["P04", "P05", "P06", "A01", "A02", "B38"]);
const format = (t) =>
  gameTime(t * 1000)
    .slice(0, 16)
    .replace("T", " ");
export const catalog = rows(actions).map(
  ([code, title, action, period, cost, reward, proof, source]) => ({
    code,
    title,
    action,
    period,
    cost: [unlockRequirement(code), cost].filter(Boolean).join(" · "),
    reward,
    proof,
    source,
    limit: limits[code],
    weekly: weeklyCodes.has(code),
    event: code.startsWith("A") || eventCodes.has(code),
    timing:
      schedule[code] ??
      (period === "日"
        ? "每日 · 以本服重置为准"
        : period === "轮换周"
          ? "轮换开放 · 以本服公告为准"
          : period === "周"
            ? "每周 · 以本服重置为准"
            : period),
    tiers: rewards.filter(([key]) => key === code),
    kind: consentCodes.has(code)
      ? "单独授权"
      : checkCodes.has(code)
        ? "只读核对"
        : limits[code]
          ? "部分托管"
          : automation.has(code)
            ? "可托管"
            : "仅查阅",
    group:
      period === "日"
        ? "每日"
        : weeklyCodes.has(code) || period.includes("周")
          ? "每周"
          : period.includes("月")
            ? "月度"
            : "其他",
  }),
);
export const tierCount = rewards.length;
const guessSlots = guessWindows(apexScheduleMap);
const campPeriods = windows.ClubWarScheduleConf.windows.map(([a, b]) => [
  a * 1000,
  b * 1000,
]);
export function cycleWindow(code, now) {
  const entry = Object.entries(windows).find(([, r]) => r.ids.includes(code));
  let slot = entry?.[1].windows.find(([, end]) => end * 1000 > now);
  let source = entry?.[0].split(":")[0];
  let title;
  if (code === "C14" || code === "C17") {
    const current =
      code === "C14"
        ? campWindow(campPeriods, now)
        : guessSlots.find((t) => t.end > now);
    if (!current) return { label: "无后续赛程", order: 2 };
    if (code === "C17") {
      source = "ApexScheduleConf";
      title = `第${current.round}期 ${apexStageNames[current.stage]?.simpleName ?? "淘汰赛"}`;
    }
    slot = [current.start / 1000, current.end / 1000];
  }
  // A Sunday dream stays open through Monday, across the weekly reset.
  if (["B24", "B25", "B31"].includes(code)) {
    const dream = code !== "B31";
    const start = weekStart(now) / 1000;
    const offsets = dream ? [-1, 2, 6] : [1, 3, 5, 8];
    slot = offsets
      .map((d) => [start + d * 86400, start + (d + (dream ? 2 : 1)) * 86400])
      .find(([, end]) => end * 1000 > now);
    source = dream ? "ConstantConf.dreamUnlock" : "GachaConstant.gachaFreeDay";
  }
  if (!slot) return { label: entry ? "无后续赛程" : "待本服确认", order: 2 };
  const open = now >= slot[0] * 1000;
  return {
    label: open ? "当期" : "下期",
    order: open ? 0 : 1,
    start: slot[0],
    end: slot[1],
    source,
    title,
    text: `${title ? `${title} · ` : ""}${format(slot[0])} 至 ${format(slot[1])}`,
  };
}
export function windowFor(code, now) {
  const window = cycleWindow(code, now);
  return window.text
    ? `${window.label} ${window.text} · ${window.source}`
    : window.label === "无后续赛程"
      ? "暂无后续赛程，请以游戏公告为准"
      : "";
}
