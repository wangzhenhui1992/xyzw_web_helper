import { isSameGameValue } from "./gameValue.js";

export async function queryPeachOpponentId(
  store,
  tokenId,
  { ownLegionId, shortDate, live },
) {
  if (live) {
    const battlefield = await store.sendMessageWithPromise(
      tokenId,
      "legion_getpayloadbf",
      {},
      10000,
    );
    const opponent = Object.values(battlefield?.legions ?? {}).find(
      (club) => club?.id && !isSameGameValue(club.id, ownLegionId),
    );
    if (opponent) return opponent.id;
  } else {
    await store.sendMessageWithPromise(
      tokenId,
      "legion_getpayloadtask",
      {},
      10000,
    );
  }

  // 实时战场还没有对手时，只补查所选日期，避免误用上周的对阵。
  const records = await store.sendMessageWithPromise(
    tokenId,
    "legion_getpayloadrecord",
    {},
    10000,
  );
  const id = records?.enemyLegionMap?.[shortDate]?.id;
  return isSameGameValue(id, ownLegionId) ? null : id;
}
