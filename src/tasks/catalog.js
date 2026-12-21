import actions from "../../docs/reference/game-catalog/actions.csv?raw";
import tiers from "../../docs/reference/game-catalog/rewards.csv?raw";
import { gameTime, options } from "./plan.js";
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
const schedule = {
  P01: "每日重置 · 竞技场另限时",
  P02: "每日达标后",
  P03: "周一重置，周内补领",
  B03: "积累后领取 · 间隔 5 秒",
  B05: "成熟后 · 依罐型 3 / 3.5 / 5 小时",
  B10: "每日前 3 次免费",
  B11: "每日 06:00–22:00 · 前 3 场免费",
  B14: "每日 3 次免费 · 需在游戏确认剩余次数",
  B19: "每日 3 张 · 第 3001 关解锁",
  B21: "已通关阵营 · 每日各 1 次免费",
  B23: "周一重置 · 每周免费 1 次",
  B24: "周三、周日开启 · 每期 48 小时",
  B25: "周三至周四、周日至周一",
  B31: "周二、四、六 · 每次免费 1 抽",
  C02: "每日 23:30 截止 · 前 2 次免费",
  C13: "比赛日 20:00–20:30",
  C14: "赛期周二至四 10:00–22:00",
  C15: "当期奖励达标后",
};
const rewards = rows(tiers);
const limits = {
  P01: "按计划补做免费项目及已授权项目。登录随连接完成，黑市购物请手动处理。",
  B05: "只收获已成熟盐罐，不占罐或重置计时。",
  B07: "优先免费招募。单独授权后，每天最多再使用 1 枚招募令。",
  B08: "单独授权后，每天只按缺口开启至多 3 个木质宝箱。",
  B11: "仅补当日免费场次，不使用门票。",
  B21: "仅补已通关阵营当天的首次免费扫荡，不消耗库存券。",
  B29: "仅领取免费卡和已有永久卡的每日奖励。",
  B31: "只抽已核实的当日免费次数。",
  C15: "只领取已达标的任务和声望奖励。",
  A09: "仅收取累计免费能量。",
};
const automation = new Set([
  ...options.map((t) => t.code),
  "P03",
  "P01",
  "P04",
  "P05",
]);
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
    cost,
    reward,
    proof,
    source,
    limit: limits[code],
    timing:
      schedule[code] ??
      (period === "日"
        ? "每日 · 以本服重置为准"
        : period === "周"
          ? "每周 · 以本服重置为准"
          : period),
    tiers: rewards.filter(([key]) => key === code),
    kind:
      code === "B08"
        ? "单独授权"
        : ["P04", "P05", "P06"].includes(code)
          ? "只读核对"
          : limits[code]
            ? "部分托管"
            : automation.has(code)
              ? "可托管"
              : "仅查阅",
    group:
      period === "日"
        ? "每日"
        : period === "周"
          ? "每周"
          : period.includes("月")
            ? "月度"
            : "其他",
  }),
);
export const tierCount = rewards.length;
export function windowFor(code, now) {
  const entry = Object.entries(windows).find(([, r]) => r.ids.includes(code));
  if (!entry) return "";
  const slot = entry[1].windows.find(([, end]) => end * 1000 > now);
  if (!slot) return "暂无后续赛程，请以游戏公告为准";
  return `${now < slot[0] * 1000 ? "下期" : "当期"} ${format(slot[0])} 至 ${format(slot[1])} · ${entry[0].split(":")[0]}`;
}
