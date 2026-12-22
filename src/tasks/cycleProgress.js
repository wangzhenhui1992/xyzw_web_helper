import { cycleWindow } from "@/tasks/catalog";
import { extras, participation, trackingIds, weeklyIds } from "@/tasks/plan";
import { canRun } from "@/tasks/unlocks.js";
const shortNames = {
  "weekly-points": "周活跃",
  "deep-sea": "深海",
  "pass-weekly": "通行证",
  dream: "梦境",
  peach: "蟠桃",
  camp: "营地奖",
  "weird-tower-free": "寻宝",
  "weird-tower-tasks": "塔任务",
  "tower-rewards": "咸将塔",
  "evo-tower-rewards": "变异塔",
  "legacy-hangup": "功法",
  "camp-attack": "篝火",
  "apex-guess": "盐山",
  "salt-cup": "盐杯",
};
const readOnly = {
  dream: {
    name: "咸王梦境",
    code: "B24",
    note: "周三、周日开放，每期 48 小时。请在游戏中选将。",
  },
  "salt-cup": {
    name: "盐杯竞猜",
    code: "C18",
    note: "仅核对赛程与已猜场次，不会提交竞猜。",
  },
};
// Towers are persistent progress, independent of the ten daily point goals.
// One cell per tower combines the chapter rewards and optional challenge.
const towers = {
  "tower-rewards": { challenge: "tower", name: "咸将塔", energy: "小鱼干" },
  "evo-tower-rewards": { name: "变异咸将塔", energy: "怪异鱼干" },
};
export const dailyColumns = trackingIds.filter((id) => id === "tower-rewards");
export const weekColumns = [...weeklyIds, "dream"];
export const eventColumns = trackingIds.filter(
  (id) => !dailyColumns.includes(id),
);
export const cycleColumns = [
  ...dailyColumns,
  ...weekColumns,
  ...eventColumns,
].map((id) => {
  const tower = towers[id];
  return {
    id,
    short: shortNames[id],
    weekly: weekColumns.includes(id),
    readOnly: !!readOnly[id],
    ...(readOnly[id] ?? extras.find((t) => t.id === id)),
    ...(tower && { tower, name: tower.name }),
  };
});
export function canRunCycle(row, id) {
  if (row.locks?.[id] || (!row.managed && id === "tower")) return false;
  return (
    canRun(row.plan, id, row.locks) ||
    (!row.managed && row.local && participation.includes(id))
  );
}
function state(row, id, now) {
  const view = weekColumns.includes(id) ? row.weekView : row.view;
  if (id === "dream") {
    const hero = row.view?.dream;
    return {
      label: hero === "" ? "待选将" : hero || "待同步",
      tone: hero === "本期已选将" ? "good" : "",
    };
  }
  if (id === "weekly-points") {
    const w = view?.weekly;
    if (!w) return { label: "待同步" };
    const pending = w.unclaimed.length;
    return {
      label: `${w.points} / 500 分`,
      short: `${w.points}/500`,
      tone: pending ? "warn" : w.points >= 500 ? "good" : "info",
      note: pending ? `${pending} 档待领` : "",
    };
  }
  if (id === "deep-sea") {
    const d = view?.deepSea;
    if (!d) return { label: "待同步" };
    if (!d.unlocked) return { label: "未通关" };
    return d.claimed
      ? { label: "已扫荡", tone: "good" }
      : { label: "免费 1 次", tone: "warn" };
  }
  const item = view?.passes?.[id];
  if (
    id === "salt-cup" &&
    ((!item && cycleWindow("C18", now).order === 2) ||
      (item?.status === "skipped" && !item.until))
  )
    return { label: "无后续赛程", note: "等待本服公告" };
  if (!item) return { label: "待同步" };
  if (item.until && now >= item.until)
    return { label: "待同步", note: "时段已变化" };
  if (item.status === "available")
    return {
      label: id === "apex-guess" ? "可竞猜" : "可挑战",
      tone: "info",
      note: item.note,
      available: true,
    };
  const fields = {
    running: ["执行中", "info"],
    claimable: ["可领取", "warn"],
    completed: ["已核实", "good"],
    deferred: ["待核实", "bad"],
    skipped: ["已检查", ""],
    checked: ["已检查", "info"],
  };
  const [label, tone] = fields[item.status] ?? ["待核实", ""];
  return { label, tone, note: item.note };
}

const captions = {
  待同步: "—",
  本期已选将: "已选",
  今天未开放: "未开",
  已扫荡: "✓",
  "免费 1 次": "免费",
  未通关: "未通",
  无后续赛程: "休赛",
  已核实: "✓",
  待核实: "待核",
  已检查: "已查",
  可领取: "待领",
  可竞猜: "可猜",
  可挑战: "可战",
};
export function cycleCell(row, column, now) {
  const { id } = column;
  const reason = row.locks?.[id];
  if (reason)
    return {
      locked: true,
      enabled: false,
      label: "未解锁",
      short: "未解锁",
      tone: "locked",
      note: reason,
      tip: [column.name, "未解锁", reason].join(" · "),
    };
  const value = state(row, id, now);
  const item = (column.weekly ? row.weekView : row.view)?.passes?.[id];
  let short = value.short ?? captions[value.label] ?? value.label;
  if (item && (!item.until || now < item.until)) {
    if (
      id === "legacy-hangup" &&
      item.production &&
      item.production.estimated >= item.production.capacity
    )
      short = "已满";
    if (id === "pass-weekly" && item.missions?.length)
      short = `${item.missions.filter((m) => m.claimed).length}/${
        item.missions.length
      }`;
    if (id === "camp-attack" || id === "apex-guess")
      short = item.note?.match(/(?:挑战|已猜)\s*(\d+\/\d+)/)?.[1] ?? short;
  }
  const enabled = canRunCycle(row, id);
  const tower =
    column.tower && (!item?.until || now < item.until) ? item?.tower : null;
  if (tower) {
    short = `${tower.cleared}层`;
    if (tower.pending && item.status !== "deferred") {
      value.tone = "warn";
      value.label = "可领取";
    }
  }
  const tip = [
    column.name,
    tower &&
      `已过 ${tower.cleared}/${tower.total} 层 · ${column.tower.energy} ${tower.energy} · 待领 ${tower.pending} 章`,
    column.tower?.challenge &&
      (row.locks?.[column.tower.challenge]
        ? `挑战未解锁 · ${row.locks[column.tower.challenge]}`
        : canRunCycle(row, column.tower.challenge)
          ? "已启用挑战"
          : "未启用挑战"),
    value.label,
    value.note,
    column.tower
      ? enabled
        ? "已启用领奖"
        : "未启用领奖"
      : column.readOnly
        ? "只读核对"
        : !enabled
          ? "未启用 · 设置"
          : participation.includes(id)
            ? row.managed
              ? "已启用"
              : "手动执行"
            : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return { ...value, enabled, short, tip, tower };
}
