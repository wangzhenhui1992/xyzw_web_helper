const count = (n) => Number.isSafeInteger(n) && n >= 0;
const record = (value) =>
  value && typeof value === "object" && !Array.isArray(value);

// Module 10003 uses the main stage (levelId). TowerReward is keyed by
// completed chapter, starting at 1. Each chapter contains ten floors.
function towerRules(config) {
  const conditions = config?.ModuleConf?.[10003]?.condition;
  const rewards = config?.TowerReward;
  if (
    !Array.isArray(conditions) ||
    conditions.length !== 1 ||
    conditions[0]?.type !== 1 ||
    !count(conditions[0].value) ||
    !conditions[0].value ||
    !record(rewards)
  )
    return;
  const chapters = Object.keys(rewards).length;
  if (!chapters) return;
  for (let i = 1; i <= chapters; i++) {
    if (rewards[i]?.id !== i) return;
  }
  return { unlock: conditions[0].value, total: chapters * 10 };
}

// Ordinary tower progress comes from role.tower.id. The reward map is
// independent of the floor count and does not use evoTower.rewardTowerId.
function progress(role, { unlock, total }, now) {
  const { id, energy, reward } = role?.tower ?? {};
  if (
    !count(role?.levelId) ||
    role.levelId < unlock ||
    !count(id) ||
    id > total ||
    !count(energy) ||
    !record(reward)
  )
    return;
  const chapters = Math.floor(id / 10);
  // Live accounts use server timestamps in seconds for claimed chapters.
  // Do not treat an arbitrary truthy value as a receipt.
  const seconds = Math.floor(now() / 1000);
  for (const [key, flag] of Object.entries(reward)) {
    const receipt = count(flag) && flag >= 1000000000 && flag <= seconds;
    if (
      !/^[1-9]\d*$/.test(key) ||
      Number(key) > total / 10 ||
      (!receipt && ![true, false, 1, 0].includes(flag)) ||
      (flag && Number(key) > chapters)
    )
      return;
  }
  // The game only returns a short reward history. Entering the next
  // chapter requires claiming the previous one (game code 1500040).
  const claimed = !!reward[chapters];
  const pending = Number(id > 0 && id % 10 === 0 && !claimed);
  return {
    tower: { cleared: id, energy, pending, total },
    chapter: chapters,
    claimed,
  };
}

export async function runTower({
  role,
  readRole,
  now = Date.now,
  write,
  config,
  battleVersion,
  challenge,
  claim,
  onProgress,
  yieldTurn,
}) {
  const rules = towerRules(config);
  if (!rules || !count(role?.levelId))
    return { status: "deferred", reason: "咸将塔配置或主线进度待核对" };
  if (role.levelId < rules.unlock)
    return { status: "skipped", reason: "咸将塔尚未解锁" };
  let state = progress(role, rules, now);
  const result = (status, reason) => ({
    status,
    reason,
    ...(state && { tower: state.tower }),
  });
  if (!state) return result("deferred", "塔层、鱼干或领奖记录待核对");
  if (challenge !== true && claim !== true)
    return result("skipped", "已核对咸将塔进度");

  let fights = 0;
  let wins = 0;
  let claims = 0;
  let supplied = false;
  const tally = () =>
    [
      fights && `挑战 ${fights} 场，通过 ${wins} 层`,
      claims && `已领 ${claims} 份章奖`,
    ]
      .filter(Boolean)
      .join(" · ");
  const done = (reason) =>
    result(
      fights || claims ? "completed" : "skipped",
      [tally(), reason].filter(Boolean).join(" · "),
    );
  const defer = (reason) =>
    result("deferred", [tally(), reason].filter(Boolean).join(" · "));
  const report = () => onProgress?.(state.tower, tally());

  // Confirm every charge. A defeat must reduce the balance, and a win
  // must advance exactly one floor. No loop waits for regeneration.
  while (true) {
    if (state.tower.pending) {
      if (claim !== true) return done("有待领章奖，暂停挑战");
      const rewardId = state.chapter;
      const energy = state.tower.energy;
      await write("tower_claimreward", { rewardId });
      state = progress(await readRole(), rules, now);
      if (!state || state.tower.cleared !== rewardId * 10 || !state.claimed)
        return defer("咸将塔章奖领取待确认");
      claims++;
      const gain = state.tower.energy - energy;
      if (gain !== 0 && (supplied || gain !== 10))
        return defer("章奖补给数量待确认，已停止");
      report();
    }
    if (state.tower.cleared === rules.total) return done("已全部通关");
    if (challenge !== true) return done(claims ? "" : "暂无待领章奖");
    if (!state.tower.energy)
      return done(fights ? "小鱼干已用完" : "小鱼干不足，等待恢复");
    if (
      !count(battleVersion) ||
      !battleVersion ||
      config.ConstantConf?.towerEnergyMax !== 10 ||
      config.ConstantConf.towerEnergyUp !== 1800
    )
      return defer("战斗版本或鱼干恢复规则待核对");

    if (fights && fights % 5 === 0 && (await yieldTurn?.())) {
      const previous = state;
      state = progress(await readRole(), rules, now);
      if (
        !state ||
        state.tower.cleared !== previous.tower.cleared ||
        state.claimed !== previous.claimed ||
        state.tower.energy !== previous.tower.energy
      )
        return defer("轮转期间塔进度或鱼干发生变化，已停止");
    }
    const before = state;
    await write("fight_starttower", { battleVersion });
    state = progress(await readRole(), rules, now);
    // The first read may still show the pre-fight balance. Refresh once
    // without replaying the fight. A surviving team does not prove a clear.
    if (
      state?.tower.cleared === before.tower.cleared &&
      state.tower.energy === before.tower.energy &&
      state.claimed === before.claimed
    )
      state = progress(await readRole(), rules, now);
    if (!state) return defer("战后塔层、鱼干或领奖记录待核对，已停止");
    const advanced = state.tower.cleared - before.tower.cleared;
    if (advanced !== 0 && advanced !== 1)
      return defer(
        `塔层异常变化（${before.tower.cleared} → ${state.tower.cleared}），已停止`,
      );
    if (state.chapter === before.chapter && before.claimed && !state.claimed)
      return defer("历史章奖记录变化，请重新同步");

    // Ten bonus fish can arrive with the clear or with the subsequent
    // reward, never both. Continue from the observed balance in either case.
    const net = state.tower.energy - before.tower.energy;
    supplied = state.chapter === before.chapter + 1 && net === 9;
    if (net !== -1 && !supplied)
      return defer(
        `小鱼干消耗待确认（${before.tower.energy} → ${state.tower.energy}），已停止`,
      );
    fights++;
    wins += advanced;
    report();
  }
}
