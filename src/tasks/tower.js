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
  const pending = [];
  for (let i = 1; i <= chapters; i++) {
    if (!reward[i]) pending.push(i);
  }
  return {
    tower: { cleared: id, energy, pending: pending.length, total },
    pending,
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

  // Claim at most one outstanding chapter before fighting, and one just
  // cleared afterwards. A missing confirmation always ends this run.
  let claimed;
  async function claimChapter() {
    const before = state;
    const rewardId = before.pending[0];
    await write("tower_claimreward", { rewardId });
    state = progress(await readRole(), rules, now);
    if (
      !state ||
      state.tower.cleared !== before.tower.cleared ||
      state.pending.some((id, index) => id !== before.pending[index + 1]) ||
      state.tower.pending !== before.tower.pending - 1
    )
      return false;
    claimed = rewardId;
    return true;
  }
  if (claim === true && state.tower.pending && !(await claimChapter()))
    return result("deferred", "咸将塔章奖领取待确认");
  const stop = (note) =>
    claimed
      ? result("completed", `已领第 ${claimed} 章奖励 · ${note}`)
      : result("skipped", note);
  if (state.tower.pending) return stop("有待领章奖，暂停挑战");
  if (state.tower.cleared === rules.total) return stop("已全部通关");
  if (challenge !== true) return stop("暂无待领章奖");
  if (!state.tower.energy) return stop("小鱼干不足，等待恢复");
  // Ten is the natural regeneration cap, not an upper bound on the
  // balance after collecting a chapter. Never buy energy or switch teams.
  if (
    !count(battleVersion) ||
    !battleVersion ||
    config.ConstantConf?.towerEnergyMax !== 10 ||
    config.ConstantConf.towerEnergyUp !== 1800
  )
    return result("deferred", "战斗版本或鱼干恢复规则待核对");
  const before = state.tower.cleared;
  const battle = await write("fight_starttower", { battleVersion });
  const hp = battle?.battleData?.result?.sponsor?.ext?.curHP;
  state = progress(await readRole(), rules, now);
  if (hp === 0 && state?.tower.cleared === before)
    return stop("未通过，本轮停止挑战");
  if (!Number.isFinite(hp) || hp <= 0 || state?.tower.cleared !== before + 1)
    return result("deferred", "本层战斗结果待确认，已停止");
  // Only an exact chapter boundary can add a new claimable reward.
  if (state.pending.some((id) => id * 10 !== state.tower.cleared))
    return result("deferred", "历史章奖记录变化，请重新同步");
  if (claim === true && state.tower.pending && !(await claimChapter()))
    return result("deferred", "已通过一层，章奖领取待确认");
  return result(
    "completed",
    claimed ? `已通过一层 · 已领第 ${claimed} 章奖励` : "已通过一层",
  );
}
