// Keep the old wood-only authorization separate. Both modes debit "box".
const chests = [2001, 2002, 2003, 2004, 2005];
export const chestName = (id) =>
  ["木质宝箱", "青铜宝箱", "黄金宝箱", "铂金宝箱", "钻石宝箱"][
    chests.indexOf(id)
  ] ?? "宝箱";
const count = (n) => Number.isSafeInteger(n) && n >= 0;

// Inventory is sparse. A missing ID is empty, but a malformed entry must
// not make us spend a rarer chest in its place.
export function chestStock(items, id) {
  if (!items || typeof items !== "object" || Array.isArray(items)) return null;
  if (!Object.hasOwn(items, id)) return 0;
  const entry = items[id];
  const n = entry?.quantity ?? entry?.count;
  if (
    !count(n) ||
    [entry.id, entry.itemId].some((v) => v != null && v !== id) ||
    (entry.count !== undefined && entry.count !== n) ||
    (entry.quantity !== undefined && entry.quantity !== n)
  )
    return null;
  return n;
}

export function boxBatch(items, woodOnly) {
  for (const itemId of chests) {
    const stock = chestStock(items, itemId);
    if (stock === null) return null;
    if (stock >= 3) return { itemId, number: Math.min(stock, 10), stock };
    if (woodOnly) break;
  }
  return undefined;
}

// Both authorizations refer to the same offer in StoreConf 1. The live
// response is keyed by product ID, so never infer order from object keys.
function bronzePair(items) {
  const pack = items?.[0];
  return (
    Array.isArray(items) &&
    items.length === 1 &&
    pack?.type === 3 &&
    pack.itemId === 2002 &&
    pack.value === 2
  );
}

function positionedFirst(list) {
  if (Array.isArray(list)) {
    if (list.some((g, i) => g?.position !== undefined && g.position !== i + 1))
      return null;
    return list[0];
  }
  const entries = Object.values(list);
  const positions = entries.map((g) => g?.position);
  if (
    positions.some((p) => !Number.isSafeInteger(p) || p < 1) ||
    new Set(positions).size !== entries.length
  )
    return null;
  return entries.find((g) => g.position === 1);
}

export function catalogOffer(body, config, role) {
  const order = config?.blackMarketOrder;
  const store = body?.store ?? body;
  const list = store?.goodsList ?? store?.goods ?? store?.list;
  if (
    !Array.isArray(order) ||
    order.length !== 16 ||
    [...order].some((id, i) => id !== i + 1) ||
    !list ||
    typeof list !== "object" ||
    [body.storeId, store.storeId].some((id) => id !== undefined && id !== 1)
  )
    return { reason: "黑市商品表或配置版本已变化，未购买" };
  const item = config.GoodsConf?.[1];
  if (
    item?.id !== 1 ||
    item.coin !== 3 ||
    item.costItemID !== 0 ||
    item.limit !== 1 ||
    item.price !== 400 ||
    !bronzePair(item.merchandise)
  )
    return { reason: "黑市首格青铜宝箱规格或标价不符，未购买" };

  const indexed =
    !Array.isArray(list) &&
    !Object.values(list).some((g) => g?.position !== undefined);
  const offer = indexed ? list[1] : positionedFirst(list);
  if (indexed) {
    // Only accept the complete, audited product map with an explicit
    // discount and purchase count. An arbitrary unordered map is ambiguous.
    if (
      Object.keys(list).length !== order.length ||
      order.some((id) => !Object.hasOwn(list, id)) ||
      !count(offer?.buy_quantity) ||
      Object.keys(offer).some((k) => !["buy_quantity", "discount"].includes(k))
    )
      return { reason: "黑市商品表不完整或回执不符，未购买" };
  } else if (
    !offer ||
    (offer.goodsId ?? offer.id) !== 1 ||
    ["id", "goodsId", "storeId"].some(
      (k) => offer[k] !== undefined && offer[k] !== 1,
    ) ||
    ["coin", "costItemID", "price", "limit"].some(
      (k) => offer[k] !== undefined && offer[k] !== item[k],
    ) ||
    (offer.merchandise !== undefined && !bronzePair(offer.merchandise))
  )
    return { reason: "未确认黑市首格为青铜宝箱 ×2，未购买" };

  const counts = [
    offer.buyCount,
    offer.buyNum,
    offer.buy_quantity,
    store.buyMap?.[1],
    body.buyMap?.[1],
  ].filter((n) => n !== undefined);
  if (!counts.length || !counts.every(count))
    return { reason: "黑市首格可购次数待核实，未购买" };
  if (
    counts.some((n) => n > 0) ||
    offer.soldOut ||
    offer.sold ||
    offer.bought ||
    offer.isBuy ||
    [offer.remaining, offer.stock].some((n) => n !== undefined && n !== 1)
  )
    return { reason: "黑市首格已售罄，不改买其他商品" };

  // Legacy ordered shelves without an explicit discount use the verified
  // sticker price. The live product-indexed response must provide a rate.
  const rate = !indexed && offer.discount === undefined ? 1 : offer.discount;
  if (!Number.isFinite(rate) || rate <= 0 || rate > 1)
    return { reason: "黑市折扣无效，未购买" };
  const tenths = Math.round(rate * 10);
  if (tenths < 1 || Math.abs(rate - tenths / 10) > 1e-6)
    return { reason: "黑市折扣待核实，未购买" };
  const price = (item.price * tenths) / 10;
  if (!count(role?.diamond) || role.diamond < price)
    return { reason: `青铜宝箱 ×2 需 ${price} 金砖，余额不足或未确认` };
  return { id: 1, price };
}
