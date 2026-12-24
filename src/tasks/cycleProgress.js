import { cycleWindow } from "@/tasks/catalog";
import { extras, hostedIds, participation, trackingIds } from "@/tasks/plan";
import { canRun } from "@/tasks/unlocks.js";
import { HERO_DICT } from "@/utils/HeroList.js";
import { bossTargets, dreamEnd, towers } from "./taskReview.js";
export { taskReview } from "./taskReview.js";
export const spendTask = {
  recruit: "4",
  box: "7",
  "box-all": "7",
  market: "12",
  "market-first": "12",
};
const shortNames = {
  "daily-boss": "每日咸王",
  "club-boss": "俱乐部BOSS",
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
export const dailyColumns = [...Object.keys(bossTargets), "tower-rewards"];
export const weekColumns = [
  "weekly-points",
  "deep-sea",
  "pass-weekly",
  "dream",
];
export const eventColumns = trackingIds.filter(
  (id) => !dailyColumns.includes(id),
);
export const cycleColumns = [
  ...dailyColumns,
  ...weekColumns,
  ...eventColumns,
].map((id) => {
  const tower = towers[id];
  const actionId = id === "dream" ? "dream-team" : id;
  const action = extras.find((t) => t.id === actionId);
  return {
    short: shortNames[id],
    weekly: weekColumns.includes(id),
    readOnly: !action,
    ...action,
    id,
    actionId,
    ...(bossTargets[id] && { boss: true }),
    ...(id === "dream" && { name: "咸王梦境" }),
    ...(tower && { tower, name: tower.name }),
  };
});
export function canRunCycle(row, id) {
  if (row.locks?.[id] || (!row.managed && hostedIds.includes(id))) return false;
  // Only these two original actions support one-off browser consent.
  if (!row.managed && participation.includes(id))
    return !!row.local && ["camp-attack", "apex-guess"].includes(id);
  return canRun(row.plan, id, row.locks);
}

function bossState(row, id, enabled) {
  const item = row.latest[id];
  const daily = id === "daily-boss";
  const count = daily ? item?.battles : (row.view?.clubBoss ?? item?.battles);
  if (item?.status === "running") return { label: "执行中", tone: "info" };
  if (!enabled && !count) return { label: "未启用" };
  if (!count && item?.status === "skipped")
    return { label: "已跳过", note: item.note };
  if (count == null && !daily)
    return item ? { label: "已检查", note: item.note } : { label: "待同步" };
  const target = bossTargets[id];
  const short = `${count ?? 0}/${target}`;
  return {
    label: `${daily ? "助手已核实" : "免费挑战"} ${short} 场`,
    short,
    tone: count === target ? "good" : count ? "info" : "",
    note: item?.note,
    battles: count,
    full: count === target,
  };
}
function state(row, id, now) {
  const view = weekColumns.includes(id) ? row.weekView : row.view;
  if (id === "dream") {
    const hero = row.view?.dream;
    const team = row.view?.dreamTeam;
    const ended =
      row.dreamEnded ?? dreamEnd(row.view, row.latest?.["dream-team"], now);
    if (ended && !ended.cleared)
      return {
        full: true,
        label: "本期已结束",
        short: "已结束",
        tone: "",
        note: [
          team?.floor > 0 ? `第 ${team.floor} 层` : "",
          ended.reason,
          "等待下期开放",
        ]
          .filter(Boolean)
          .join(" · "),
      };
    if (ended?.cleared && !team?.ids?.length)
      return {
        full: true,
        label: "梦境已通关",
        short: "已通关",
        tone: "good",
        note: "本期已结束",
      };
    if (hero === "本期已选将" && team?.ids?.length) {
      const floor =
        team.cleared || team.floor === 201
          ? "已通关"
          : team.floor > 0
            ? `第 ${team.floor} 层`
            : "";
      return {
        label: `已选 ${team.ids.length} 人`,
        full: Boolean(ended),
        short: ended?.cleared ? "已通关" : `已选${team.ids.length}人`,
        tone: "good",
        note: [
          floor,
          team.ids.map((id) => HERO_DICT[id]?.name ?? `#${id}`).join("、"),
        ]
          .filter(Boolean)
          .join(" · "),
      };
    }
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
  const item =
    row.passes[id]?.status === "running"
      ? row.passes[id]
      : (row.actions?.[id] ?? row.passes[id]);
  if (
    id === "salt-cup" &&
    ((!item && cycleWindow("C18", now).order === 2) ||
      (item?.status === "skipped" && !item.until))
  )
    return { label: "无后续赛程", note: "等待本服公告" };
  if (!item) return { label: "待同步" };
  if (item.status === "available")
    return {
      label: id === "apex-guess" || id === "salt-cup" ? "可竞猜" : "可挑战",
      tone: "info",
      note: item.note,
      available: true,
    };
  const fields = {
    running: ["执行中", "info"],
    blocked: ["需处理", "warn"],
    claimable: ["可领取", "warn"],
    completed: ["已核实", "good"],
    deferred: ["暂未确认", ""],
    skipped: ["已检查", ""],
    checked: ["已检查", "info"],
  };
  const [label, tone] = fields[item.status] ?? ["暂未确认", ""];
  return { label, tone, note: item.note, blocked: item.status === "blocked" };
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
  暂未确认: "—",
  已检查: "已查",
  可领取: "待领",
  可竞猜: "可猜",
  可挑战: "可战",
};
export function cycleCell(row, column, now) {
  const { id, actionId = id } = column;
  const reason = row.locks?.[id] || row.locks?.[actionId];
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
  const enabled = canRunCycle(row, actionId);
  const value = column.boss ? bossState(row, id, enabled) : state(row, id, now);
  const item = column.boss ? row.latest[id] : row.passes[id];
  let short = value.short ?? captions[value.label] ?? value.label;
  if (item) {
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
    if (
      !value.blocked &&
      ["camp-attack", "apex-guess", "salt-cup"].includes(id)
    )
      short = item.note?.match(/(?:挑战|已猜|已选)\s*(\d+\/\d+)/)?.[1] ?? short;
  }
  const tower = column.tower && item?.tower;
  if (tower) {
    short = `${tower.cleared}层`;
    if (tower.pending && !["deferred", "running"].includes(item.status)) {
      value.tone = "warn";
      value.label = "可领取";
    }
  }
  const issue = row.issues[actionId] || row.issues[column.tower?.challenge];
  if (issue && id === "dream" && value.tone === "good") {
    value.note = [value.note, issue.note].filter(Boolean).join(" · ");
  } else if (issue && (value.tone === "warn" || value.available)) {
    value.note = [value.note, `上次记录 · ${issue.note}`]
      .filter(Boolean)
      .join(" · ");
  } else if (issue && item?.status !== "running") {
    value.note =
      column.boss && value.short
        ? `${value.label} · ${issue.note}`
        : issue.note;
    const scheduled =
      row.managed &&
      row.plan.enabled &&
      !issue.historyOnly &&
      (issue.retryAt ||
        (row.reviewAt &&
          row.reviewTasks?.some(
            (task) => task === actionId || task === column.tower?.challenge,
          )));
    value.label = scheduled ? "等待同步" : "暂未确认";
    value.tone = scheduled ? "info" : "";
    if (!tower && !value.battles) short = scheduled ? "稍后" : "—";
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
      : !enabled
        ? "未启用 · 设置"
        : participation.includes(actionId)
          ? row.managed
            ? "已启用"
            : "手动执行"
          : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return { ...value, enabled, short, tip, tower };
}
