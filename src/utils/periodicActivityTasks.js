const GAME_OFFSET_MS = 8 * 3600000;

// Official config_ap bundle 01298, asset 185ae3cd-...96405.json (2026-12-06).
const MONTHLY_THRESHOLDS = [
  [1, 1, 60],
  [2, 1, 120],
  [3, 1, 180],
  [4, 1, 240],
  [5, 2, 80],
  [6, 2, 160],
  [7, 2, 240],
  [8, 2, 320],
  [9, 3, 40],
  [10, 3, 80],
  [11, 3, 120],
  [12, 3, 160],
].map(([id, monthActivityTaskType, limitMonth]) => ({
  id,
  monthActivityTaskType,
  limitMonth,
}));

function isMap(value) {
  return (
    value instanceof Map ||
    (!!value && typeof value === "object" && !Array.isArray(value))
  );
}

function get(map, key) {
  return map instanceof Map
    ? (map.get(key) ?? map.get(String(key)))
    : map?.[key];
}

function values(map) {
  return map instanceof Map ? [...map.values()] : Object.values(map || {});
}

function number(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

function gameDate(now) {
  return new Date(now + GAME_OFFSET_MS).toISOString().slice(0, 10);
}

function result(status, reason, claimed = 0, details) {
  return { status, reason, claimed, ...(details ? { details } : {}) };
}

function taskMaps(tower, task, day) {
  const daily = task.evoTowerTaskType === 1;
  const progress = daily ? tower?.taskMap : tower?.legionTaskMap;
  const claims = daily ? tower?.taskClaimMap : tower?.legionTaskClaimMap;
  if (!isMap(progress) || !isMap(claims)) return null;
  const progressMap = daily ? (get(progress, day) ?? {}) : progress;
  const claimMap = daily ? (get(claims, day) ?? {}) : claims;
  if (!isMap(progressMap) || !isMap(claimMap)) return null;
  const count = number(get(progressMap, task.Id) ?? 0);
  const claimed = get(claimMap, task.Id) ?? 0;
  if (
    count === null ||
    (typeof claimed !== "boolean" && number(claimed) === null)
  ) {
    return null;
  }
  return { count, claimed: !!claimed };
}

export async function claimWeirdTowerTasks(ctx) {
  const config = await ctx.loadConfig();
  const now = ctx.now();
  const schedules = values(config.EvoTowerScheduleConf).filter(
    (row) =>
      number(row.evoTowerStart) !== null &&
      number(row.evoTowerEnd) !== null &&
      row.evoTowerEnd > row.evoTowerStart,
  );
  if (!schedules.length) {
    return result("deferred", "怪异塔赛程配置缺失，无法确认当前活动");
  }
  const active = schedules.filter(
    (row) => now >= row.evoTowerStart * 1000 && now < row.evoTowerEnd * 1000,
  );
  if (active.length > 1) return result("deferred", "怪异塔赛程重叠，待核对");
  const [schedule] = active;
  if (!schedule) return result("skipped", "怪异塔当前未开放");
  const tasks = values(config.EvoTowerTaskConf)
    .filter((row) => row.Id >= 1 && row.Id <= 9)
    .sort((a, b) => a.Id - b.Id);
  if (
    tasks.length !== 9 ||
    tasks.some(
      (row, index) =>
        row.Id !== index + 1 ||
        row.evoTowerTaskType !== (row.Id <= 3 ? 1 : 2) ||
        !(number(row.taskPara) > 0),
    )
  ) {
    return result("deferred", "怪异塔任务配置不完整");
  }
  const date = gameDate(now);
  const day = date.replaceAll("-", "").slice(2);
  const until = schedule.evoTowerEnd * 1000;
  const current = () => {
    const at = ctx.now();
    return (
      gameDate(at) === date && at >= schedule.evoTowerStart * 1000 && at < until
    );
  };
  const guard = () => {
    if (!current()) throw new Error("怪异塔任务周期已变化");
  };
  const lookup = async () =>
    (await ctx.read("evotower_getinfo", {}, guard))?.evoTower;
  let tower = await lookup();
  const samePeriod = () =>
    current() &&
    (ctx.roleId === undefined ||
      tower?.roleId === undefined ||
      String(tower.roleId) === String(ctx.roleId)) &&
    (tower?.scheduleId === undefined || tower.scheduleId === schedule.id);
  if (!samePeriod()) return result("deferred", "怪异塔任务周期已变化");
  let claimed = 0;
  let unknown = false;
  let ready = 0;
  let collected = 0;
  for (const task of tasks) {
    if (ctx.dailyOnly && task.evoTowerTaskType !== 1) continue;
    const state = taskMaps(tower, task, day);
    if (!state) {
      unknown = true;
      continue;
    }
    if (state.claimed) {
      collected++;
      continue;
    }
    if (state.count < task.taskPara) continue;
    if (ctx.inspectOnly) {
      ready++;
      continue;
    }
    if (!samePeriod()) {
      return result("deferred", "怪异塔任务周期已变化，请重新执行", claimed);
    }
    const command =
      task.evoTowerTaskType === 1
        ? "evotower_claimtask"
        : "evotower_claimlegiontask";
    try {
      await ctx.write(command, { taskId: task.Id }, guard);
      tower = await lookup();
    } catch (error) {
      // Preserve the game code so the scheduler can stop this role on throttling.
      if (
        error.interrupted ||
        error.gameCode ||
        /\b(?:200400|200760|12400000)\b/.test(error.message)
      ) {
        error.claimed = claimed;
        throw error;
      }
      return result("deferred", error.message, claimed);
    }
    if (!samePeriod() || !taskMaps(tower, task, day)?.claimed) {
      return result("deferred", `怪异塔任务 ${task.Id} 领取后未确认`, claimed);
    }
    claimed++;
  }
  if (ctx.inspectOnly)
    return {
      ...result(
        ready ? "claimable" : unknown ? "deferred" : "skipped",
        `已领 ${collected}/9 · 待领 ${ready}${unknown ? " · 部分待核实" : ""}`,
      ),
      until,
    };
  if (unknown) {
    return result("deferred", "部分怪异塔任务状态缺失，已保留待核验", claimed);
  }
  return result(
    claimed ? "completed" : "skipped",
    claimed
      ? `已核验领取 ${claimed} 项怪异塔任务奖励`
      : "怪异塔暂无可领取任务奖励",
    claimed,
  );
}

async function inspectBossTower(ctx) {
  const config = await ctx.loadConfig();
  const closeTime = number(config.ConstantConf?.bossTowerCloseTime);
  if (closeTime !== null && closeTime > 0 && ctx.now() >= closeTime * 1000) {
    return result("skipped", "咸王宝库已按游戏配置关闭");
  }
  return result("deferred", "咸王宝库领奖选择条件尚未核实");
}

async function inspectMonthlyProgress(ctx) {
  const response = await ctx.read("activity_get", {});
  const activity = response?.activity;
  const config = await ctx.loadConfig();
  const configured = values(config.MonthActivityConf);
  const thresholds = configured.length ? configured : MONTHLY_THRESHOLDS;
  const currentMonth = gameDate(ctx.now()).slice(0, 7);
  const progress = [
    { type: 1, name: "竞技场", state: activity?.myArenaInfo },
    { type: 2, name: "普通捕获", state: get(activity?.myMonthInfo, 2) },
    { type: 3, name: "高级捕获", state: get(activity?.myMonthInfo, 3) },
  ].map(({ type, name, state }) => {
    const num = number(state?.num);
    const openTime = number(state?.openTime);
    const rows = thresholds
      .filter((row) => row.monthActivityTaskType === type)
      .sort((a, b) => a.limitMonth - b.limitMonth);
    const known =
      num !== null &&
      openTime > 0 &&
      gameDate(openTime * 1000).slice(0, 7) === currentMonth &&
      rows.length > 0 &&
      rows.every((row) => number(row.limitMonth) > 0);
    const target = known ? rows.at(-1).limitMonth : null;
    return {
      type,
      name,
      num,
      target,
      reached: known ? num >= target : null,
      remaining: known ? Math.max(0, target - num) : null,
      rounds: number(state?.rounds),
      openTime,
      milestones: known
        ? rows.map((row) => ({
            id: row.id,
            target: row.limitMonth,
            reached: num >= row.limitMonth,
          }))
        : [],
    };
  });
  const known = progress.every((item) => item.reached !== null);
  return result(
    known ? "completed" : "deferred",
    known
      ? "已核验月度进度；达标奖励由游戏自动发放"
      : "部分月度进度或周期信息缺失，请刷新后核验",
    0,
    {
      automaticRewards: true,
      configSource: configured.length ? "game-config" : "config-ap-01298",
      progress,
    },
  );
}

export function createPeriodicActivityTasks() {
  return [
    {
      id: "weird-tower-tasks",
      name: "怪异塔任务奖励",
      group: "rewards",
      run: claimWeirdTowerTasks,
    },
    {
      id: "boss-tower-rewards",
      name: "咸王宝库奖励",
      group: "rewards",
      run: inspectBossTower,
    },
    {
      id: "monthly-progress",
      name: "月度进度核验",
      group: "monthly",
      run: inspectMonthlyProgress,
    },
  ];
}
