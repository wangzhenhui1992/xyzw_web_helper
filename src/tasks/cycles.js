import { readyCampTasks } from "../utils/campChallenge.js";
import { gameDay, inWeek, weekStart } from "./plan.js";

const map = (value) =>
  value && typeof value === "object" && !Array.isArray(value);
const count = (value) => Number.isSafeInteger(value) && value >= 0;
const result = (status, reason) => ({ status, reason });
const pending = (reason) => result("deferred", reason);
const skipped = (reason) => result("skipped", reason);

export function summarizeCamp(siege, now) {
  if (!map(siege)) return pending("未取得营地状态");
  const level = siege.level;
  const levels =
    count(level) && level <= 30 && map(siege.levelReward)
      ? Array.from({ length: level }, (_, i) => i + 1).filter(
          (i) => !Object.hasOwn(siege.levelReward, i),
        ).length
      : null;
  const tasks =
    count(siege.taskResetTime) &&
    gameDay(siege.taskResetTime * 1000) === gameDay(now) &&
    map(siege.taskClaimedMap)
      ? Object.keys(siege.taskClaimedMap).length
      : null;
  const ready = tasks === null ? null : readyCampTasks(siege);
  if (tasks === null && levels === null) return pending("营地任务尚未同步");
  return result(
    levels > 0 || ready > 0 ? "claimable" : "checked",
    `今日已领 ${tasks ?? "—"} 项 · 任务待领 ${ready ?? "—"} · 声望待领 ${levels ?? "—"} 档`,
  );
}

// Only missions present in both this role's active pass and the official weekly table qualify.
export async function weeklyPass({ read, write, config, now, inspectOnly }) {
  const definitions = Object.values(config.BattlePassMissionConf ?? {}).filter(
    (t) =>
      t.periodType === 2 &&
      count(t.id) &&
      t.id > 0 &&
      count(t.actId) &&
      t.actId > 0 &&
      count(t.completeValue) &&
      t.completeValue > 0,
  );
  if (!definitions.length) return skipped("暂无可核对的周任务配置");
  const activity = (await read("activity_get"))?.activity;
  const known = activity?.warOrderActivityInfo;
  if (!map(known)) return pending("未取得通行证列表");
  const ids = [...new Set(definitions.map((t) => t.actId))].filter((id) =>
    Object.hasOwn(known, id),
  );
  if (!ids.length) return skipped("暂无匹配的周通行证");
  let ready = 0;
  let claimed = 0;
  let eligible = 0;
  let unknown = false;
  const missions = [];
  for (const actId of ids) {
    const lookup = async () =>
      (await read("activity_warorderget", { actId }))?.activity
        ?.warOrderActivityInfo?.[actId];
    let pass = await lookup();
    const current = () =>
      inWeek(pass?.weekTime, now()) &&
      map(pass?.complete) &&
      map(pass?.taskClaimed);
    if (!current()) {
      unknown = true;
      continue;
    }
    const stamp = pass.weekTime;
    const tasks = definitions.filter((t) => t.actId === actId);
    for (const t of tasks) {
      if (!current() || stamp !== pass.weekTime)
        return pending("通行证周期已变化");
      if (pass.taskClaimed[t.id] === true) continue;
      if (
        !count(pass.complete[t.id] ?? 0) ||
        typeof (pass.taskClaimed[t.id] ?? false) !== "boolean"
      ) {
        unknown = true;
        continue;
      }
      if (!(pass.complete[t.id] >= t.completeValue)) continue;
      ready++;
      if (inspectOnly) continue;
      await write("activity_warordertaskclaim", { actId, missionId: t.id });
      pass = await lookup();
      if (
        !current() ||
        pass.weekTime !== stamp ||
        pass.taskClaimed[t.id] !== true
      )
        return pending("周任务经验领取待核实");
      claimed++;
      if (count(t.expPoints)) eligible += t.expPoints;
    }
    // Use the final read, including claims just confirmed for this pass.
    for (const t of tasks) {
      const progress = pass.complete[t.id];
      const taken = pass.taskClaimed[t.id] ?? false;
      missions.push({
        actId,
        id: t.id,
        condition: count(t.completeCondition) ? t.completeCondition : null,
        target: t.completeValue,
        progress: count(progress) ? progress : null,
        claimed: typeof taken === "boolean" ? taken : null,
        exp: count(t.expPoints) ? t.expPoints : null,
      });
    }
  }
  const outcome = unknown
    ? pending(`已领 ${claimed} 项 · 部分通行证周状态未知`)
    : claimed
      ? result("completed", `已领 ${claimed} 项 · 配置经验 ${eligible}`)
      : ready
        ? result("claimable", `可领 ${ready} 项周任务经验`)
        : skipped("本周暂无可领经验");
  return { ...outcome, missions };
}

export function peachState(data, config) {
  if (
    !map(data?.taskMap) ||
    !map(data?.progressMap) ||
    !count(data.legionPoint) ||
    !count(data.selfPoint)
  )
    return null;
  const available = [];
  const ids = new Set();
  const tasks = Object.values(config.PayLoadTasks ?? {});
  const thresholds = Object.values(config.PayLoadTaskProgress ?? {});
  if (!tasks.length || !thresholds.length) return null;
  for (const state of Object.values(data.taskMap)) {
    if (
      !count(state?.typ) ||
      !count(state.progress) ||
      !count(state.claimedProgress)
    )
      return null;
    for (const task of tasks) {
      if (
        task.payLoadTaskType !== state.typ ||
        !count(task.taskPara) ||
        !count(task.Id) ||
        task.Id < 1 ||
        ids.has(task.Id)
      )
        continue;
      if (
        state.progress < task.taskPara ||
        state.claimedProgress >= task.taskPara
      )
        continue;
      ids.add(task.Id);
      available.push(task);
    }
  }
  available.sort((a, b) => a.taskPara - b.taskPara || a.Id - b.Id);
  const groups = [];
  for (const group of [1, 2]) {
    const points = group === 1 ? data.legionPoint : data.selfPoint;
    const collected = data.progressMap[group] ?? 0;
    const stages = thresholds
      .filter((t) => t.payLoadTaskGroup === group)
      .map((t) => t.taskPointRequire);
    if (
      !count(collected) ||
      !stages.length ||
      !stages.every((n) => count(n) && n > 0)
    )
      return null;
    const targets = stages
      .filter((n) => n <= points && n > collected)
      .sort((a, b) => a - b);
    if (targets.length) groups.push({ group, targets });
  }
  return {
    available,
    groups,
    summary: `个人 ${data.selfPoint} · 俱乐部 ${data.legionPoint} 分`,
  };
}

// The competition slot and an account's outstanding rewards are independent.
// Only claim when the server explicitly returns progress and a matching threshold.
export async function peachRewards({ read, write, config, inspectOnly, now }) {
  const lookup = async () => {
    const response = await read("legion_getpayloadtask");
    return response?.payloadTask ?? response?.data?.payloadTask;
  };
  let data = await lookup();
  let state = peachState(data, config);
  if (!state) return pending("未取得蟠桃任务和积分状态");
  const start = weekStart(now());
  const legion = data.firstLegionId;
  const ready =
    state.available.length +
    state.groups.reduce((n, g) => n + g.targets.length, 0);
  if (inspectOnly || !ready)
    return result(
      ready ? "claimable" : "checked",
      `${state.summary} · 待领 ${ready}`,
    );
  let claims = 0;
  const limit =
    Object.keys(config.PayLoadTasks).length +
    Object.keys(config.PayLoadTaskProgress).length;
  while (state.available.length || state.groups.length) {
    if (claims >= limit || weekStart(now()) !== start)
      return pending("蟠桃任务周期或进度有变");
    const task = state.available[0];
    const target = state.groups[0];
    if (task) await write("legion_claimpayloadtask", { taskId: task.Id });
    else
      await write("legion_claimpayloadtaskprogress", {
        taskGroup: target.group,
      });
    data = await lookup();
    state = peachState(data, config);
    if (!state || weekStart(now()) !== start || data.firstLegionId !== legion)
      return pending("蟠桃任务状态有变，请重新同步");
    const confirmed = task
      ? Object.values(data.taskMap).some(
          (t) =>
            t.typ === task.payLoadTaskType &&
            t.claimedProgress >= task.taskPara,
        )
      : data.progressMap[target.group] >= target.targets[0];
    if (!confirmed) return pending("蟠桃奖励回读未确认");
    claims++;
  }
  return result("completed", `${state.summary} · 已核实 ${claims} 次领取`);
}
