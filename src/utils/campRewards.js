// ClubWarTalentConf grants one reputation reward at each level from 1 to 30.
const MAX_CAMP_REWARD_LEVEL = 30;

/** Claim unlocked reputation rewards from a fresh club_getinfo siege snapshot. */
export async function claimCampLevelRewards(send, siege) {
  const unlocked = Number(siege?.level ?? 0);
  if (!Number.isInteger(unlocked) || unlocked < 1) return 0;

  let remaining = Array.from(
    { length: Math.min(unlocked, MAX_CAMP_REWARD_LEVEL) },
    (_, index) => index + 1,
  ).filter((level) => !Object.hasOwn(siege.levelReward ?? {}, level));
  const unlockedCount = remaining.length;

  while (remaining.length) {
    const response = await send("club_claimlevelreward", {});
    // A response can update several levels. Read a fresh snapshot for a sparse reply.
    let claimed = response?.siege?.levelReward ?? {};
    if (!remaining.some((level) => Object.hasOwn(claimed, level)))
      claimed = (await send("club_getinfo", {}))?.siege?.levelReward ?? {};
    const pending = remaining.filter((level) => !Object.hasOwn(claimed, level));
    if (pending.length === remaining.length) {
      throw new Error("服务器未确认声望奖励领取进度");
    }
    remaining = pending;
  }
  return unlockedCount;
}
