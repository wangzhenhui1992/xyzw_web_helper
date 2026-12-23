import assert from "node:assert/strict";
import { test } from "node:test";
import { catalogOffer } from "../src/tasks/dailySpend.js";

function shop() {
  const ids = Array.from({ length: 16 }, (_, i) => i + 1);
  const item = {
    id: 1,
    coin: 3,
    costItemID: 0,
    price: 400,
    limit: 1,
    merchandise: [{ type: 3, itemId: 2002, value: 2 }],
  };
  const config = { blackMarketOrder: ids, GoodsConf: { 1: item } };
  const role = { diamond: 400 };
  const goodsList = Object.fromEntries(
    ids.map((id) => [id, { buy_quantity: 0, discount: 1 }]),
  );
  const offer = (body = { goodsList }) => catalogOffer(body, config, role);
  return { config, item, role, goodsList, offer };
}

test("无位置的完整黑市商品表按配置首件取青铜箱两枚，核验实时折扣、余额和已购", () => {
  const { role, goodsList, offer } = shop();
  goodsList[1].discount = 0.6000000238418579;
  goodsList[2].discount = 0.1;
  role.diamond = 240;
  assert.deepEqual(offer(), { id: 1, price: 240 });
  role.diamond = 239;
  assert.match(offer().reason, /余额/);
  role.diamond = 400;
  goodsList[1].buy_quantity = 1;
  assert.match(offer().reason, /售罄/);
});

test("商品表缺项、配置变更、规格或货币变化均禁止购买", () => {
  for (const alter of [
    ({ config }) => delete config.blackMarketOrder,
    ({ config }) => config.blackMarketOrder.reverse(),
    ({ config }) => delete config.blackMarketOrder[5],
    ({ goodsList }) => delete goodsList[16],
    ({ goodsList }) => (goodsList[1].discount = 0.661),
    ({ goodsList }) => delete goodsList[1].discount,
    ({ goodsList }) => delete goodsList[1].buy_quantity,
    ({ goodsList }) => (goodsList[1].stock = 1),
    ({ goodsList }) => (goodsList[2].position = 1),
    ({ item }) => (item.price = 401),
    ({ item }) => (item.coin = 1),
    ({ item }) => (item.costItemID = 3),
    ({ item }) => (item.merchandise[0].itemId = 2001),
    ({ item }) => (item.merchandise[0].value = 1),
  ]) {
    const f = shop();
    alter(f);
    assert.ok(f.offer().reason, String(alter));
  }
});

test("旧货架只认实际首格的商品 1，数组和有唯一位置的对象均核对折扣及配置", () => {
  const { offer, item } = shop();
  const first = { goodsId: 1, buyCount: 0 };
  assert.deepEqual(offer({ goodsList: [first, { goodsId: 2 }] }), {
    id: 1,
    price: 400,
  });
  const store = {
    storeId: 1,
    goods: {
      a: { goodsId: 2, position: 2 },
      b: { ...first, position: 1, discount: 0.5 },
    },
  };
  assert.deepEqual(offer({ store }), { id: 1, price: 200 });
  item.merchandise[0].value = 1;
  assert.ok(offer({ store }).reason);
});

test("首格换品、已售、冲突或无法确认位置时不买，不能顺延或把配置当界面顺序", () => {
  const { offer } = shop();
  const first = { goodsId: 1, buyCount: 0 };
  for (const change of [
    { id: 3 },
    { storeId: 2 },
    { position: 2 },
    { price: 500 },
    { coin: 1 },
    { costItemID: 1 },
    { limit: 2 },
    { stock: 0 },
    { buyCount: 1 },
    { buyNum: 1 },
    { buy_quantity: null },
    { soldOut: true },
    { discount: 0 },
    { discount: "0.5" },
    { merchandise: [{ type: 3, itemId: 2002, value: 1 }] },
  ]) {
    assert.ok(
      offer({ goodsList: [{ ...first, ...change }, { goodsId: 2 }] }).reason,
      JSON.stringify(change),
    );
  }
  for (const body of [
    { goodsList: [{ goodsId: 2 }, first] },
    { goodsList: [first, { goodsId: 2, position: 1 }] },
    { goodsList: { 1: first, 2: { goodsId: 2 } } },
    {
      goodsList: {
        1: { ...first, position: 1 },
        2: { goodsId: 2, position: 1 },
      },
    },
    {
      goodsList: {
        1: { ...first, position: 2 },
        2: { goodsId: 2, position: 1 },
      },
    },
    { storeId: 2, store: { storeId: 1, goodsList: [first] } },
    { buyMap: { 1: 1 }, store: { storeId: 1, goodsList: [first] } },
    { store: { storeId: 1, goodsList: [first], buyMap: { 1: 1 } } },
  ])
    assert.ok(offer(body).reason, JSON.stringify(body));
});
