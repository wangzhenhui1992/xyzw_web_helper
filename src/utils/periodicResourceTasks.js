const DAY_MS = 86400000;
const GMT8_MS = 8 * 3600000;
const DEEP_SEA_KEY = "genie:daily:free:5";

function record(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function count(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function result(status, reason, claimed = 0) {
  return { status, reason, claimed };
}

function weekStart(now) {
  const day = Math.floor((now + GMT8_MS) / DAY_MS);
  return (day - ((day + 3) % 7)) * DAY_MS - GMT8_MS;
}

// GenieModule.isSweepFree uses a weekly counter for SHENHAI, not a Monday-only reward.
export function getDeepSeaState(role, now) {
  if (
    !Number.isFinite(now) ||
    now <= 0 ||
    !record(role?.genie) ||
    !record(role.statistics) ||
    !record(role.statisticsTime)
  )
    return null;
  const index = role.genie[5];
  if (index === undefined || index === null)
    return { unlocked: false, claimed: false, weekStart: weekStart(now) };
  const uses = Object.hasOwn(role.statistics, DEEP_SEA_KEY)
    ? role.statistics[DEEP_SEA_KEY]
    : 0;
  const time = Object.hasOwn(role.statisticsTime, DEEP_SEA_KEY)
    ? role.statisticsTime[DEEP_SEA_KEY]
    : 0;
  if (!count(index) || !count(uses) || !count(time) || time * 1000 > now)
    return null;
  const start = weekStart(now);
  return {
    unlocked: true,
    claimed: time * 1000 >= start && uses >= 1,
    weekStart: start,
  };
}

async function claimDeepSea(ctx) {
  const before = getDeepSeaState(await ctx.readRole(), ctx.now());
  if (!before) return result("deferred", "深海灯神免费扫荡状态不完整");
  if (!before.unlocked) return result("skipped", "深海灯神尚未通关可扫荡层");
  if (before.claimed) return result("skipped", "本周深海灯神免费扫荡已领取");
  await ctx.write("genie_sweep", { genieId: 5, sweepCnt: 1 });
  const after = getDeepSeaState(await ctx.readRole(), ctx.now());
  return after?.claimed && after.weekStart === before.weekStart
    ? result("completed", "已回读确认本周深海灯神免费扫荡", 1)
    : result("deferred", "深海灯神领取后未确认本周计数，等待重新读取");
}

function activeSchedule(table, startField, endField, now) {
  if (!record(table) || !Number.isFinite(now) || now <= 0) return undefined;
  const entries = Object.values(table);
  if (
    entries.length === 0 ||
    entries.some(
      (row) =>
        !count(row?.id) ||
        !count(row[startField]) ||
        !count(row[endField]) ||
        row[startField] >= row[endField],
    )
  )
    return undefined;
  const matches = entries.filter(
    (row) => now >= row[startField] * 1000 && now < row[endField] * 1000,
  );
  return matches.length > 1 ? undefined : (matches[0] ?? null);
}

function mergeBoxState(body) {
  const state = body?.mergeBox;
  return record(state) &&
    count(state.actType) &&
    count(state.actId) &&
    count(state.freeEnergy)
    ? state
    : null;
}

async function claimWeirdTowerFree(ctx) {
  const config = await ctx.loadConfig();
  const now = ctx.now();
  const schedule = activeSchedule(
    config?.EvoTowerScheduleConf,
    "evoGachaStart",
    "evoGachaEnd",
    now,
  );
  if (schedule === undefined)
    return result("deferred", "怪异寻宝活动时间配置不完整");
  if (!schedule) return result("skipped", "怪异寻宝尚未开放或已经结束");
  const until = schedule.evoGachaEnd * 1000;
  const day = Math.floor((now + GMT8_MS) / DAY_MS);
  const current = () => {
    const at = ctx.now();
    return (
      at >= schedule.evoGachaStart * 1000 &&
      at < until &&
      Math.floor((at + GMT8_MS) / DAY_MS) === day
    );
  };
  const guard = () => {
    if (!current()) throw new Error("怪异寻宝已结束");
  };
  const lookup = async () => {
    const state = mergeBoxState(
      await ctx.read("mergebox_getinfo", { actType: 1 }, guard),
    );
    if (
      state?.roleId !== undefined &&
      ctx.roleId !== undefined &&
      String(state.roleId) !== String(ctx.roleId)
    )
      return null;
    return state;
  };
  const before = await lookup();
  if (!current()) return result("deferred", "怪异寻宝活动已变化");
  if (!before) return result("deferred", "怪异寻宝免费能量状态不完整");
  if (before.actType !== 1 || before.actId === 0)
    return result("skipped", "怪异寻宝未开放");
  if (before.freeEnergy === 0)
    return result("skipped", "怪异寻宝暂无累计免费能量");
  if (ctx.inspectOnly)
    return {
      ...result("claimable", `可领 ${before.freeEnergy} 点免费能量`),
      until,
    };
  await ctx.write("mergebox_claimfreeenergy", { actType: 1 }, guard);
  const after = await lookup();
  return after?.actType === 1 &&
    after.actId === before.actId &&
    after.freeEnergy < before.freeEnergy &&
    current()
    ? result("completed", "已回读确认怪异寻宝免费能量领取", 1)
    : result("deferred", "怪异寻宝领取后未确认能量扣减，等待重新读取");
}

function legacyState(body) {
  const state = body?.roleLegacy;
  return record(state) &&
    count(state.scheduleId) &&
    count(state.hangUpBeginTime) &&
    count(state.produceLevelId) &&
    count(state.produceItemCnt)
    ? state
    : null;
}

async function claimLegacyHangUp(ctx) {
  const config = await ctx.loadConfig();
  const schedule = activeSchedule(
    config?.LegacyScheduleConf,
    "legacyStart",
    "legacyEnd",
    ctx.now(),
  );
  if (schedule === undefined) return result("deferred", "功法赛季配置不完整");
  if (!schedule) return result("skipped", "功法赛季尚未开放或已经结束");
  const before = legacyState(await ctx.read("legacy_getinfo"));
  if (!before) return result("deferred", "功法探索状态不完整");
  if (before.scheduleId !== schedule.id)
    return result("deferred", "功法状态尚未同步至当前赛季");
  if (before.hangUpBeginTime === 0)
    return result("skipped", "功法探索尚未开始，无挂机奖励可领");
  const minCollect = config?.LegacyConstant?.minDreamDustCollect;
  const level = config?.LegacyDreamDustConf?.[before.produceLevelId];
  if (
    !count(minCollect) ||
    !count(level?.produceSpeed) ||
    level.produceSpeed === 0 ||
    !count(level.produceTimeMax) ||
    level.produceTimeMax * 1000 < level.produceSpeed
  )
    return result("deferred", "功法探索生产或冷却配置不完整");
  const elapsed = ctx.now() - before.hangUpBeginTime;
  if (elapsed < 0) return result("deferred", "功法探索开始时间晚于当前时间");
  // LegacyMainPanel uses milliseconds for begin/speed, seconds for minDreamDustCollect.
  const production = {
    level: before.produceLevelId,
    capacity: Math.floor((level.produceTimeMax * 1000) / level.produceSpeed),
    estimated: Math.floor(
      Math.min(elapsed, level.produceTimeMax * 1000) / level.produceSpeed,
    ),
    fullAt: before.hangUpBeginTime + level.produceTimeMax * 1000,
    season: schedule.id,
  };
  const until = schedule.legacyEnd * 1000;
  const note = `Lv.${production.level} · 预计 ${production.estimated}/${production.capacity} 残卷`;
  if (elapsed < minCollect * 1000 || elapsed < level.produceSpeed)
    return {
      ...result("skipped", `${note} · 待产出或冷却中`),
      production,
      until,
    };
  if (ctx.inspectOnly)
    return { ...result("claimable", note), production, until };
  if (ctx.now() >= until) return result("deferred", "功法赛季已切换");
  const response = await ctx.write("legacy_claimhangup", {}, () => {
    if (ctx.now() >= until) throw new Error("功法赛季已切换");
  });
  const after = legacyState(await ctx.read("legacy_getinfo"));
  const itemId = config.LegacyConstant.dreamDustItemId;
  const amount =
    count(itemId) && itemId > 0 && Array.isArray(response?.reward)
      ? response.reward.reduce(
          (n, r) => (r?.itemId === itemId && count(r.value) ? n + r.value : n),
          0,
        )
      : 0;
  // A new start alone does not establish what was awarded.
  const advanced =
    after &&
    after.hangUpBeginTime > before.hangUpBeginTime &&
    after.hangUpBeginTime <= ctx.now();
  if (
    !after ||
    after.scheduleId !== before.scheduleId ||
    ctx.now() >= until ||
    !(
      after.produceItemCnt > before.produceItemCnt ||
      (amount > 0 && (advanced || after.hangUpBeginTime === 0))
    )
  ) {
    return result("deferred", "功法领取后未确认生产状态变化，等待重新读取");
  }
  const confirmed = result(
    "completed",
    amount > 0 ? `已领残卷 ×${amount}` : "已回读确认功法探索挂机奖励领取",
    1,
  );
  if (advanced && after.produceLevelId === before.produceLevelId) {
    return {
      ...confirmed,
      until,
      production: {
        ...production,
        estimated: 0,
        fullAt: after.hangUpBeginTime + level.produceTimeMax * 1000,
      },
    };
  }
  return { ...confirmed, until };
}

/** Independently callable free reward tasks; the caller owns locking and cancellation. */
export function createPeriodicResourceTasks() {
  return [
    {
      id: "deep-sea",
      name: "深海灯神每周免费扫荡",
      group: "weekly",
      run: claimDeepSea,
    },
    {
      id: "weird-tower-free",
      name: "怪异寻宝挂机免费能量",
      group: "rewards",
      run: claimWeirdTowerFree,
    },
    {
      id: "legacy-hangup",
      name: "功法探索挂机奖励",
      group: "rewards",
      run: claimLegacyHangUp,
    },
  ];
}
