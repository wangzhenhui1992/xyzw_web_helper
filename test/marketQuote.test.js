import assert from "node:assert/strict";
import { test } from "node:test";
import { catalogOffer } from "../src/tasks/dailySpend.js";

function quote() {
  return {
    goodsId: 1,
    coin: 3,
    costItemID: 0,
    price: 360,
    limit: 1,
    merchandise: [{ type: 3, itemId: 2002, value: 2, weight: 1 }],
    buy_quantity: 0,
    discount: 0.6000000238418579,
  };
}

function ordered(offer, config = {}, diamond = 400) {
  return catalogOffer({ storeId: 1, goodsList: [offer] }, config, { diamond });
}

function catalog() {
  const { coin, costItemID, price, limit, merchandise } = quote();
  return {
    blackMarketOrder: Array.from({ length: 16 }, (_, n) => n + 1),
    GoodsConf: { 1: { id: 1, coin, costItemID, price, limit, merchandise } },
  };
}

test("无配置时只采信有明确首格、完整商品明细和实时折扣的货架", () => {
  assert.deepEqual(ordered(quote(), {}, 216), { id: 1, price: 216 });
  assert.match(ordered(quote(), {}, 215).reason, /余额/);
  const body = {
    store: {
      storeId: 1,
      goods: {
        a: { position: 2, goodsId: 2 },
        b: { ...quote(), position: 1, price: 400, discount: 1 },
      },
    },
  };
  const check = () => catalogOffer(body, {}, { diamond: 400 });
  assert.deepEqual(check(), { id: 1, price: 400 });
  body.store.goods.a.position = 1;
  assert.ok(check().reason);
  body.store.goods.a.position = 2;
  body.store.goods.a.goodsId = 1;
  assert.ok(check().reason);
});

test("缺少任何实时报价依据时，不使用未知版本的旧标价或猜测商品位置", () => {
  for (const key of Object.keys(quote())) {
    const offer = quote();
    delete offer[key];
    assert.ok(ordered(offer).reason, key);
  }
  const goodsList = Object.fromEntries(
    catalog().blackMarketOrder.map((id) => [
      id,
      { buy_quantity: 0, discount: 1 },
    ]),
  );
  const check = () => catalogOffer({ goodsList }, {}, { diamond: 400 });
  assert.match(check().reason, /未取得当期黑市标价/);
  goodsList[1] = quote();
  assert.ok(check().reason);
  for (const body of [
    { goodsList: [quote()], goods: [{ ...quote(), price: 400 }] },
    { goodsList: [quote()], store: { list: [{ ...quote(), price: 400 }] } },
    { store: { coin: 1, list: [quote()] } },
    { buyMap: { 1: 1 }, store: { list: [quote()] } },
  ])
    assert.ok(catalogOffer(body, {}, { diamond: 400 }).reason);
});

test("实时首格商品、余额、库存、币种和价格均须符合授权，折后价必须为整金砖", () => {
  for (const change of [
    { goodsId: 2 },
    { id: 2 },
    { storeId: 2 },
    { position: 2 },
    { coin: 1 },
    { costItemID: 1 },
    { price: 0 },
    { price: 500, discount: 0.5 },
    { price: 350.5 },
    { price: 399, discount: 0.5 },
    { price: "400" },
    { limit: 2 },
    { discount: 0.51 },
    { buy_quantity: 1 },
    { buyNum: 1 },
    { stock: 0 },
    { soldOut: true },
    { merchandise: [{ type: 3, itemId: 2002, value: 1 }] },
    { merchandise: [{ type: 3, itemId: 2001, value: 2 }] },
    { merchandise: [{ type: 3, itemId: 2002, value: 2, weight: 0 }] },
  ])
    assert.ok(
      ordered({ ...quote(), ...change }).reason,
      JSON.stringify(change),
    );
});

test("实时明细不能覆盖有冲突或残缺的版次配置，商品映射只用已核实的商品表定价", () => {
  const config = catalog();
  const goodsList = Object.fromEntries(
    config.blackMarketOrder.map((id) => [id, { buy_quantity: 0, discount: 1 }]),
  );
  goodsList[1].discount = 0.6;
  const check = () => catalogOffer({ goodsList }, config, { diamond: 400 });
  assert.deepEqual(check(), { id: 1, price: 216 });
  goodsList[2].goodsId = 1;
  assert.ok(check().reason);
  delete goodsList[2].goodsId;
  goodsList[2] = null;
  assert.ok(check().reason);
  goodsList[2] = { buy_quantity: 0, discount: 1 };
  assert.deepEqual(ordered(quote(), config), { id: 1, price: 216 });
  assert.ok(ordered({ ...quote(), price: 350 }, config).reason);
  assert.ok(ordered(quote(), { blackMarketOrder: null }).reason);
  config.GoodsConf[1].price = 399;
  assert.ok(check().reason);
  config.GoodsConf[1].price = 500;
  assert.ok(check().reason);
  for (const alter of [
    (c) => delete c.blackMarketOrder,
    (c) => delete c.GoodsConf,
    (c) => c.blackMarketOrder.reverse(),
    (c) => (c.GoodsConf[1].coin = 1),
    (c) => (c.GoodsConf[1].goodsId = 2),
    (c) => (c.GoodsConf[1].storeId = 2),
  ]) {
    const invalid = catalog();
    alter(invalid);
    assert.ok(ordered(quote(), invalid).reason);
  }
});
