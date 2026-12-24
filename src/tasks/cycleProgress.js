import { cycleWindow } from "@/tasks/catalog";
import {
  extras,
  gameDay,
  hostedIds,
  participation,
  trackingIds,
  weekStart,
} from "@/tasks/plan";
import { canRun } from "@/tasks/unlocks.js";
import { HERO_DICT } from "@/utils/HeroList.js";
import { batchThrottle, reviewResult } from "./results.js";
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
// Towers are persistent progress, independent of the ten daily point goals.
// One cell per tower combines the chapter rewards and optional challenge.
const towers = {
  "tower-rewards": { challenge: "tower", name: "咸将塔", energy: "小鱼干" },
  "evo-tower-rewards": {
    challenge: "evo-fight",
    name: "变异咸将塔",
    energy: "怪异鱼干",
  },
};
const bossTargets = { "daily-boss": 3, "club-boss": 2 };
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

const unresolved = ["deferred", "sent", "failed"];
function confirmed(id, item, issue) {
  // A fresh personal camp count verifies the previous attempt even below the cap.
  return (
    ["completed", "checked"].includes(item.status) ||
    (id === "camp-attack" &&
      issue?.status === "deferred" &&
      item.status === "available")
  );
}
// Today's older runs have no structured count. Only use their explicit
// confirmations, never a reservation or an exhausted assistant budget.
function bossBattles(id, item, previous) {
  if (id === "daily-boss") {
    const count =
      item.battles ??
      Number(
        item.status === "completed" &&
          item.note?.match(/^已核实本轮咸王挑战 ([1-3]) 场$/)?.[1],
      );
    return (previous ?? 0) + (Number.isInteger(count) && count > 0 ? count : 0);
  }
  if (Number.isInteger(item.battles)) return item.battles;
  if (
    (item.status === "completed" &&
      item.note === "军团首领免费次数已确认 2/2") ||
    (item.status === "skipped" && item.note === "军团首领免费次数已用完")
  )
    return 2;
}
// Only these preflight outcomes prove nothing was submitted. Preserve any
// earlier unresolved write to the same task and the original run history.
function noAction(id, item) {
  return (
    (id === "gacha" &&
      [
        "免费单抽记录缺失，未抽取",
        "无法核实当日免费单抽",
        "免费单抽资格未确认，本轮未抽取",
      ].includes(item.note)) ||
    (id === "study" &&
      item.status === "blocked" &&
      /^第 \d+ 题.*与官方题库不符，.*未提交答案，今日不重开$/.test(item.note))
  );
}

function dreamEnd(view, latest, now) {
  const team = view?.dreamTeam;
  const end = team?.terminal;
  if (end && end.until > now && end.beginTime * 1000 <= view.updated)
    return end;
  if (team?.cleared || team?.floor === 201)
    return { cleared: true, reason: "梦境已通关" };
  // Older snapshots had neither HP nor a period id. Only the exact same-day
  // terminal result from the scheduler can stand in for a missing marker.
  if (
    !end &&
    latest?.status === "skipped" &&
    latest.note === "本期梦境咸将均已阵亡" &&
    gameDay(latest.at) === gameDay(now) &&
    view?.updated >= latest.at &&
    view.dream === "本期已选将" &&
    team?.ids?.length &&
    !team.beginTime
  )
    return { cleared: false, reason: latest.note };
  return null;
}

export function taskReview(
  { history, view, weekView, locks, busy, pendingChecks = {} },
  now,
) {
  const notices = {};
  const latest = {};
  const issues = {};
  const actions = {};
  const passes = {};
  const live = busy && history[0]?.status === "running" ? history[0] : null;
  const interrupted = (run) => ({
    status: "deferred",
    note: run?.status === "failed" ? run.note : "已中止，结果待核实",
  });
  // A later run may only check a different task. A skipped task also says
  // nothing about an earlier write whose acknowledgement never arrived.
  for (const run of history.toReversed()) {
    const entries = Object.entries(run.results ?? {});
    // Recovery of the connection clears the batch-level throttle only. The
    // result of any specific request still needs its own confirmation.
    if (
      issues.all?.throttled &&
      (run.status === "done" || (run.status === "partial" && entries.length))
    )
      delete issues.all;
    let affected = false;
    for (const [id, result] of entries) {
      let item =
        result.status === "running" && run !== live
          ? { ...result, ...interrupted(run) }
          : reviewResult(id, result);
      if (noAction(id, item)) {
        item = { ...item, status: "skipped" };
        if (!locks[id]) notices[id] = { ...item, at: run.start };
      } else if (item.status !== "running") delete notices[id];
      const previous = latest[id];
      latest[id] = { ...item, at: run.start };
      if (bossTargets[id])
        latest[id].battles = bossBattles(id, item, previous?.battles);
      if (unresolved.includes(item.status)) {
        issues[id] = latest[id];
        affected = true;
      } else if (item.status === "blocked") {
        // A failed preflight cannot resolve an earlier uncertain purchase.
        // Camp formation checks run after reading today's personal attack count.
        if (
          id === "camp-attack" ||
          !issues[id] ||
          issues[id].status === "blocked"
        )
          issues[id] = latest[id];
        affected = true;
      } else if (confirmed(id, item, issues[id])) delete issues[id];
    }
    // Connection and initial read errors can occur before the first step.
    const mode = run.mode || "all";
    if (
      !affected &&
      (run.status === "failed" || (run.status === "partial" && !entries.length))
    ) {
      const throttled = mode === "all" && run.note === batchThrottle;
      const note = !throttled
        ? run.note
        : run.kind === "auto"
          ? "本轮限流（200400），冷却 5 分钟后仅续做时段内未开始的项目"
          : "本轮限流（200400），请稍后同步进度再补做";
      issues[mode] = { at: run.start, status: run.status, note, throttled };
    } else if (run.status === "done" && !run.results?.[mode])
      delete issues[mode];
  }

  const entries = {
    ...view?.passes,
    "pass-weekly": weekView?.passes?.["pass-weekly"],
  };
  for (const [id, snapshot] of Object.entries(entries)) {
    if (!snapshot || locks[id]) continue;
    const entry = reviewResult(id, snapshot);
    const challenge = towers[id]?.challenge;
    if (
      (entry.until && now >= entry.until) ||
      (entry.at &&
        (id === "pass-weekly"
          ? entry.at < weekStart(now)
          : gameDay(entry.at) !== gameDay(now)))
    ) {
      for (const key of [id, challenge].filter(Boolean)) {
        if (latest[key]?.at <= entry.at) delete latest[key];
        if (issues[key]?.at <= entry.at) delete issues[key];
      }
      continue;
    }
    // A tower challenge and its chapter rewards share one progress cell.
    const owner =
      challenge && latest[challenge]?.at >= (latest[id]?.at ?? 0)
        ? challenge
        : id;
    const running = live?.results?.[owner]?.status === "running";
    const item =
      entry.status === "running" && !running
        ? {
            ...entry,
            status: "deferred",
            note: issues[owner]?.note || "已中止，结果待核实",
          }
        : entry;
    passes[id] = item;
    if (item.at < latest[owner]?.at) continue;
    if (unresolved.includes(item.status)) issues[owner] ??= item;
    else if (confirmed(id, item, issues[id])) delete issues[id];
  }
  const dreamEnded = dreamEnd(view, latest["dream-team"], now);
  for (const [id, check] of Object.entries(pendingChecks)) {
    if (live?.results?.[id]?.status === "running") continue;
    issues[id] = {
      ...(issues[id] ?? { at: check.at, note: check.note, status: "deferred" }),
      retryAt: check.retryAt,
    };
  }
  for (const [id, item] of Object.entries(issues)) {
    if (locks[id]) {
      delete issues[id];
      continue;
    }
    if (id.startsWith("claim-")) {
      const goal = view?.states?.find((g) => String(g.id) === id.slice(6));
      if (
        locks.points ||
        locks[goal?.condition] ||
        (view?.updated >= item.at && goal?.status === "claimed")
      )
        delete issues[id];
      continue;
    }
    // Daily points alone cannot confirm a batch size or the price paid.
    if (item.verifySpend || !(view?.updated >= item.at)) continue;
    if (
      ["genie-auto", "deep-auto"].includes(id) &&
      !pendingChecks[id] &&
      view.genieReview?.at >= item.at &&
      Number.isSafeInteger(view.genieReview[id]) &&
      /^(?:本轮已核实 \d+ 场，通过 \d+ 层 · )?灯神战斗结果、挑战次数或通关层数不一致，已停止$/.test(
        item.note,
      )
    ) {
      const used = view.genieReview[id];
      const task = id === "deep-auto" ? "深海灯神本周" : "四阵营灯神今日";
      const floors = view.genieReview.floors?.[id];
      const detail = !floors
        ? ""
        : id === "deep-auto"
          ? `，已过 ${floors[0]} 层`
          : `，魏/蜀/吴/群分别已过 ${floors.join("/")} 层`;
      issues[id] = {
        ...item,
        historyOnly: true,
        note: `${task}已挑战 ${used}/10${detail}，旧记录缺少战前数据，无法确认当场胜负。未补发挑战`,
      };
    }
    const team = view.dreamTeam;
    if (
      id === "dream-team" &&
      !pendingChecks[id] &&
      view.dream === "本期已选将" &&
      team?.reviewedAt >= item.at &&
      team.beginTime * 1000 <= team.reviewedAt &&
      team.ids.length &&
      Number.isInteger(team.floor) &&
      team.floor >= 1 &&
      team.floor <= 200 &&
      /^(?:已核实选将 5 名 · )?梦境战斗结果待核对$/.test(item.note)
    )
      issues[id] = {
        ...item,
        historyOnly: true,
        note: `本期梦境第 ${team.floor} 层，旧记录缺少战前数据，无法确认当场胜负。未补发挑战`,
      };
    const goal = view.states?.find((g) => String(g.condition) === id);
    if (
      id === "13"
        ? view.arena === 3
        : ["claimed", "claimable"].includes(goal?.status) ||
          (id === "points" && view.daily?.unclaimed?.length === 0) ||
          (id === "weekly-points" && view.weekly?.unclaimed?.length === 0) ||
          (id === "club-boss" && view.clubBoss === 2) ||
          (id === "deep-sea" && view.deepSea?.claimed) ||
          (id === "dream-team" && dreamEnded) ||
          id === "sync"
    )
      delete issues[id];
  }
  for (const [id, item] of Object.entries(latest)) {
    if (
      (unresolved.includes(item.status) || item.status === "blocked") &&
      !issues[id]
    )
      delete latest[id];
  }
  for (const [id, item] of Object.entries(issues)) {
    if (item.status !== "blocked") continue;
    delete issues[id];
    actions[id] = item;
  }
  return { latest, issues, actions, passes, notices, dreamEnded };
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
    deferred: ["待核实", "bad"],
    skipped: ["已检查", ""],
    checked: ["已检查", "info"],
  };
  const [label, tone] = fields[item.status] ?? ["待核实", ""];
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
  待核实: "待核",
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
    value.note = [value.note, `上次操作待确认 · ${issue.note}`]
      .filter(Boolean)
      .join(" · ");
  } else if (issue && item?.status !== "running") {
    value.note =
      column.boss && value.short
        ? `${value.label} · ${issue.note}`
        : issue.note;
    value.label = "待核实";
    value.tone = "bad";
    if (!tower && !value.battles) short = "待核";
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
