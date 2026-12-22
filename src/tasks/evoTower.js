import { gameDay } from "./plan.js";

const count = (v) => Number.isSafeInteger(v) && v >= 0;
const deferred = (reason) => ({ status: "deferred", reason });
class PeriodChanged extends Error {}

// The module's main-stage requirement and the role's live event state are
// independent. Do not infer eligibility from the three-week rotation.
function activePeriod(config, time) {
  const rows = Object.values(config?.EvoTowerScheduleConf ?? {});
  if (
    !rows.length ||
    rows.some(
      (row) =>
        !count(row?.id) ||
        !row.id ||
        !count(row.evoTowerStart) ||
        !count(row.evoTowerEnd) ||
        row.evoTowerStart >= row.evoTowerEnd,
    )
  )
    return undefined;
  const current = rows.filter(
    (row) => row.evoTowerStart * 1000 <= time && time < row.evoTowerEnd * 1000,
  );
  if (current.length > 1) return undefined;
  return current[0] ?? null;
}

function progress(state, role, period, total) {
  if (
    !count(state?.towerId) ||
    state.towerId > total ||
    !count(state.energy) ||
    !count(state.rewardTowerId) ||
    state.rewardTowerId > Math.floor(state.towerId / 10) ||
    (Object.hasOwn(state, "roleId") &&
      String(state.roleId) !== String(role.roleId ?? role.id)) ||
    (Object.hasOwn(state, "scheduleId") && state.scheduleId !== period.id)
  )
    return null;
  return {
    cleared: state.towerId,
    energy: state.energy,
    pending: Math.floor(state.towerId / 10) - state.rewardTowerId,
    total,
  };
}

// The repository's old battle shortcut supplies an assumed win count. Keep
// hosted operations restricted to the server's already-cleared chapters.
export async function runEvoTower({ role, read, write, now, config, claim }) {
  const at = now();
  const period = activePeriod(config, at);
  if (period === undefined) return deferred("怪异塔赛程待确认");
  if (!period) return { status: "skipped", reason: "怪异塔未开放" };
  const conditions = config.ModuleConf?.[10137]?.condition;
  const required =
    Array.isArray(conditions) && conditions.find((c) => c?.type === 1)?.value;
  if (
    !count(required) ||
    !required ||
    conditions.length !== 2 ||
    !conditions.some((c) => c?.type === 32 && c.value === 0) ||
    !count(role?.levelId)
  )
    return deferred("怪异塔解锁条件待确认");
  if (role.levelId < required)
    return { status: "skipped", reason: "主线未达怪异塔解锁关卡" };
  const rewards = config.EvoTowerReward;
  const chapters = Object.keys(rewards ?? {}).length;
  if (
    !chapters ||
    Object.values(rewards).some(
      (row, i) => row?.id !== i + 1 || row !== rewards[i + 1],
    )
  )
    return deferred("怪异塔章节配置待确认");
  const until = period.evoTowerEnd * 1000;
  const day = gameDay(at);
  const guard = () => {
    const time = now();
    if (
      time < period.evoTowerStart * 1000 ||
      time >= until ||
      gameDay(time) !== day
    )
      throw new PeriodChanged();
  };
  async function lookup() {
    const body = await read("evotower_getinfo", {}, guard);
    guard();
    return progress(body?.evoTower, role, period, chapters * 10);
  }
  try {
    let tower = await lookup();
    if (!tower) return deferred("怪异塔进度待确认");
    const claimed = claim === true ? tower.pending : 0;
    for (let i = 0; i < claimed; i++) {
      await write("evotower_claimreward", {}, guard);
      const after = await lookup();
      if (
        !after ||
        after.cleared !== tower.cleared ||
        after.pending !== tower.pending - 1
      )
        return deferred("怪异塔章奖回读未确认");
      tower = after;
    }
    const reason = claimed
      ? `已核实领取 ${claimed} 份章奖`
      : `已过 ${tower.cleared} 层 · 待领 ${tower.pending} 章`;
    return { status: claimed ? "completed" : "skipped", reason, until, tower };
  } catch (error) {
    if (!(error instanceof PeriodChanged)) throw error;
    return deferred("怪异塔赛期或游戏日已变化");
  }
}
