import { outcomeOf, receiptIssues } from "./battleReceipt.js";
import { runEvoTower } from "./evoTower.js";
import { gameDay } from "./plan.js";

class PeriodChanged extends Error {}

// Use only a result actually returned by the game. Older clients ignored the
// response to readyfight. A missing result is not a victory or a defeat.
export async function runEvoFight(ctx) {
  const { now, config, plan, battleVersion, inspectOnly, yieldTurn } = ctx;
  const enabled = (id) => plan?.tasks?.includes(id) === true;
  const day = gameDay(now());
  let snapshot = await runEvoTower({ ...ctx, claim: false });
  if (!snapshot.tower || inspectOnly || !enabled("evo-fight")) return snapshot;
  const { until } = snapshot;
  const period = Object.values(config.EvoTowerScheduleConf).find(
    (row) =>
      row.evoTowerEnd * 1000 === until && row.evoTowerStart * 1000 <= now(),
  );
  const roleId = ctx.role.roleId ?? ctx.role.id;
  const guard = () => {
    const at = now();
    if (
      !period ||
      at < period.evoTowerStart * 1000 ||
      at >= until ||
      gameDay(at) !== day
    )
      throw new PeriodChanged();
  };
  let fights = 0;
  let wins = 0;
  let claimed = 0;
  const result = (reason, uncertain = false) => ({
    status: uncertain
      ? "deferred"
      : fights || claimed
        ? "completed"
        : "skipped",
    reason: [
      fights && `挑战 ${fights} 场，通过 ${wins} 层`,
      claimed && `领取 ${claimed} 份章奖`,
      reason,
    ]
      .filter(Boolean)
      .join(" · "),
    tower: snapshot.tower,
    until,
  });
  let supplied = false;
  const refresh = async (claim = false) => {
    guard();
    const next = await runEvoTower({
      ...ctx,
      claim,
      expectedTower: claim ? snapshot.tower : undefined,
      alreadySupplied: supplied,
    });
    if (!next.tower || next.until !== until) return false;
    snapshot = next;
    return true;
  };
  const report = () => ctx.onProgress?.(snapshot.tower, result("").reason);
  try {
    while (true) {
      guard();
      if (snapshot.tower.pending) {
        if (!enabled("evo-tower-rewards")) return result("待领章奖，暂停挑战");
        if (!(await refresh(true))) return result("变异塔章奖领取待核实", true);
        claimed += snapshot.claimed;
        if (snapshot.status !== "completed" || snapshot.tower.pending)
          return result(snapshot.reason, true);
        report();
      }
      const before = snapshot.tower;
      if (before.cleared === before.total) return result("已全部通关");
      if (
        ctx.maxFights !== undefined &&
        (!Number.isSafeInteger(ctx.maxFights) || fights >= ctx.maxFights)
      )
        return result("已达到本轮挑战上限");
      if (!before.energy) return result("怪异鱼干已用完，等待恢复");
      if (
        !Number.isSafeInteger(battleVersion) ||
        battleVersion <= 0 ||
        config.ConstantConf?.evoTowerEnergyMax !== 10 ||
        config.ConstantConf.evoTowerEnergyUp !== 1800
      )
        return result("战斗版本或怪异鱼干恢复规则待核实", true);
      if (fights && fights % 5 === 0 && (await yieldTurn?.())) {
        if (
          !(await refresh()) ||
          snapshot.tower.cleared !== before.cleared ||
          snapshot.tower.energy !== before.energy ||
          snapshot.tower.pending
        )
          return result("轮转期间变异塔进度变化，已停止", true);
      }
      const ready = await ctx.write("evotower_readyfight", {}, guard);
      guard();
      for (const state of [ready, ready?.evoTower]) {
        if (
          (state?.roleId !== undefined &&
            String(state.roleId) !== String(roleId)) ||
          (state?.scheduleId !== undefined && state.scheduleId !== period.id)
        )
          return result("准备响应与当前角色或赛期不符，未结算", true);
      }
      const verdict = outcomeOf(ready, battleVersion);
      if (verdict !== "won" && verdict !== "lost")
        return result(
          `${
            receiptIssues[verdict] ?? "准备响应未确认本场胜负"
          }，未提交结算，请在游戏内核对`,
          true,
        );
      const won = verdict === "won";
      await ctx.write(
        "evotower_fight",
        { battleNum: 1, winNum: Number(won) },
        guard,
      );
      if (!(await refresh()))
        return result("变异塔战后进度待确认，已停止", true);
      // A delayed snapshot must never trigger another settlement.
      if (
        snapshot.tower.cleared === before.cleared &&
        snapshot.tower.energy === before.energy &&
        snapshot.tower.pending === before.pending &&
        !(await refresh())
      )
        return result("变异塔战后进度待确认，已停止", true);
      if (snapshot.tower.cleared !== before.cleared + Number(won))
        return result("变异塔本场层数待确认，已停止", true);
      const net = snapshot.tower.energy - before.energy;
      supplied = won && snapshot.tower.cleared % 10 === 0 && net === 9;
      if (net !== -1 && !supplied)
        return result("怪异鱼干扣减待核实，已停止", true);
      fights++;
      if (won) wins++;
      report();
      if (ctx.afterFight) {
        guard();
        await ctx.afterFight(fights);
      }
    }
  } catch (error) {
    if (!(error instanceof PeriodChanged)) throw error;
    return result("变异塔已结束或游戏日已改变", true);
  }
}
