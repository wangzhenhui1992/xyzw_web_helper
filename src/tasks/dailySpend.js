// Keep the old wood-only authorization separate. Both modes debit "box".
const chests = [2001, 2002, 2003, 2004, 2005];
const count = (n) => Number.isSafeInteger(n) && n >= 0;

export function boxSequence(items, remaining) {
  if (
    !items ||
    typeof items !== "object" ||
    Array.isArray(items) ||
    !count(remaining) ||
    remaining > 3
  )
    return null;
  const order = [];
  for (const id of chests) {
    if (!Object.hasOwn(items, id)) continue;
    const entry = items[id];
    const n = entry?.quantity ?? entry?.count;
    if (
      !count(n) ||
      [entry.id, entry.itemId].some((v) => v != null && v !== id) ||
      (entry.count != null && entry.count !== n)
    )
      return null;
    for (let i = 0; i < n && order.length < remaining; i++) order.push(id);
    if (order.length === remaining) break;
  }
  return order;
}

// goodsId is a product, not a position. Object keys alone cannot tell us
// which product the player sees first. Never replace a sold-out first slot.
export function firstMarketOffer(body, config, role) {
  const store = body?.store ?? body;
  if (
    !store ||
    [body.storeId, store.storeId].some((id) => id != null && id !== 1)
  )
    return null;
  const goods = store.goodsList ?? store.goods ?? store.list;
  if (!goods || typeof goods !== "object") return null;
  let first;
  if (Array.isArray(goods)) {
    first = goods[0];
    if (
      goods.some((g, index) => g?.position != null && g.position !== index + 1)
    )
      return null;
  } else {
    const entries = Object.values(goods);
    if (
      entries.some(
        (g) => !Number.isSafeInteger(g?.position) || g.position < 1,
      ) ||
      new Set(entries.map((g) => g.position)).size !== entries.length
    )
      return null;
    first = entries.find((g) => g.position === 1);
  }
  const id = typeof first === "number" ? first : (first?.goodsId ?? first?.id);
  const item = config.GoodsConf?.[id];
  if (
    !Number.isSafeInteger(id) ||
    id < 1 ||
    item?.id !== id ||
    item.coin !== 3 ||
    item.costItemID !== 0 ||
    item.limit !== 1 ||
    !count(item.price) ||
    item.price < 1 ||
    item.price > 2500 ||
    !count(role.diamond) ||
    role.diamond < item.price
  )
    return null;
  if (
    (first.storeId != null && first.storeId !== 1) ||
    (first.id != null && first.id !== id)
  )
    return null;
  if (
    ["coin", "costItemID", "price", "limit"].some(
      (k) => first[k] != null && first[k] !== item[k],
    )
  )
    return null;
  if (
    first.soldOut ||
    first.sold ||
    first.bought ||
    first.isBuy ||
    (first.buyCount ?? 0) !== 0 ||
    (first.buyNum ?? 0) !== 0 ||
    (first.remaining ?? 1) !== 1 ||
    (first.stock ?? 1) !== 1 ||
    (store.buyMap?.[id] ?? 0) !== 0
  )
    return null;
  return { id, price: item.price };
}
