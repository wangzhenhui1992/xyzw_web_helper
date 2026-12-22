// Keep the old wood-only authorization separate. Both modes debit "box".
const chests = [2001, 2002, 2003, 2004, 2005];
export const chestName = (id) =>
  ["木质宝箱", "青铜宝箱", "黄金宝箱", "铂金宝箱", "钻石宝箱"][
    chests.indexOf(id)
  ] ?? "宝箱";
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

// The live shop returns a product-indexed map, without any screen positions.
// Use the pinned catalog only with explicit product consent. Treat all
// server fields as untrusted, including single-precision discount factors.
export function catalogOffer(body, config, role) {
  const order = config.blackMarketOrder;
  const list = body?.goodsList;
  if (
    !Array.isArray(order) ||
    order.length !== 16 ||
    order[0] !== 1 ||
    !list ||
    typeof list !== "object" ||
    Array.isArray(list) ||
    Object.keys(list).length !== order.length ||
    order.some((id, i) => id !== i + 1 || !Object.hasOwn(list, id)) ||
    (body.storeId != null && body.storeId !== 1)
  )
    return { reason: "黑市商品表或配置版本已变化，未购买" };
  const item = config.GoodsConf?.[1];
  const pack = item?.merchandise?.[0];
  const offer = list[1];
  if (
    item?.id !== 1 ||
    item.coin !== 3 ||
    item.costItemID !== 0 ||
    item.limit !== 1 ||
    item.price !== 400 ||
    item.merchandise?.length !== 1 ||
    pack?.type !== 3 ||
    pack.itemId !== 2002 ||
    pack.value !== 2 ||
    !offer ||
    Object.keys(offer).some(
      (key) => !["buy_quantity", "discount"].includes(key),
    ) ||
    !count(offer.buy_quantity) ||
    (body.buyMap?.[1] ?? 0) !== 0
  )
    return { reason: "青铜宝箱规格、价格或可购状态不符，未购买" };
  if (offer.buy_quantity > 0)
    return { reason: "黑市第 1 件已售罄，不改买其他商品" };
  const rate = offer.discount;
  if (!Number.isFinite(rate) || rate <= 0 || rate > 1)
    return { reason: "黑市折扣无效，未购买" };
  const tenths = Math.round(rate * 10);
  if (tenths < 1 || Math.abs(rate - tenths / 10) > 1e-6)
    return { reason: "黑市折扣待核实，未购买" };
  const price = (item.price * tenths) / 10;
  if (!count(role.diamond) || role.diamond < price)
    return { reason: `青铜宝箱 ×2 需 ${price} 金砖，余额不足或未确认` };
  return { id: 1, price };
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
    (first.buy_quantity ?? 0) !== 0 ||
    (first.buyNum ?? 0) !== 0 ||
    (first.remaining ?? 1) !== 1 ||
    (first.stock ?? 1) !== 1 ||
    (store.buyMap?.[id] ?? 0) !== 0
  )
    return null;
  return { id, price: item.price };
}
