// 蟠桃、盐场使用同一组角色详情参数，每批最多同时查询 5 人。
export function* memberBatches(members) {
  for (let i = 0; i < members.length; i += 5) {
    yield members.slice(i, i + 5);
  }
}

export function roleParams(roleId) {
  return {
    roleId: Number(roleId),
    bottleType: 0,
    includeBottleTeam: false,
    isSearch: false,
    includeHero: true,
    includeHeroDetail: true,
    includePearl: true,
  };
}

export function queryClubMember(store, tokenId, roleId) {
  return store.sendMessageWithPromise(
    tokenId,
    "rank_getroleinfo",
    roleParams(roleId),
    5000,
  );
}
