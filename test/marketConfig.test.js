import assert from "node:assert/strict";
import test from "node:test";
import { catalogOffer, validMarketItem } from "../src/tasks/dailySpend.js";
import { loadModule } from "./helpers/loadModule.js";

const cdn = "https://xxz-xyzw-res.hortorgames.com/remote/config";
const manifest =
  "https://xxz-xyzw.hortorgames.com/login/manifest?platform=hortor&version=0.36.0-android";
const asset = `${cdn}/import/18/185ae3cd-fd69-4c4b-b2c9-b24af68d82f4.8188e.json`;

function sample() {
  const goods = Object.fromEntries(
    Array.from({ length: 16 }, (_, i) => [i + 1, { id: i + 1 }]),
  );
  goods[1] = {
    id: 1,
    price: 360,
    limit: 1,
    coin: 3,
    costItemID: 0,
    merchandise: [{ type: 3, itemId: 2002, value: 2, weight: 1 }],
  };
  const tables = {
    StoreConf: { 1: { id: 1, coin: 3, price: [0, 100] } },
    GoodsConf: goods,
    genieSweepConf: { 1: { price: 30 } },
  };
  return {
    version: "94cad",
    index: {
      name: "config",
      importBase: "import",
      paths: { 3: ["config_ap", 0] },
      types: ["cc.JsonAsset"],
      uuids: ["", "", "", "18WuPN/WlMS7LJskr2jYL0"],
      versions: { import: [5, "c7091", 3, "8188e"] },
    },
    json: [1, 0, 0, [["cc.JsonAsset"]], [], [[0, "config_ap", tables]]],
    tables,
    item: goods[1],
  };
}

async function fixture() {
  let time = 0;
  const calls = [];
  const state = { data: sample() };
  async function fetch(url, options) {
    calls.push({ url, ...options });
    const { version, index, json } = state.data;
    const content = {
      [manifest]: {
        cmd: "Login_ManifestResp",
        body: {
          battleVersion: 240529,
          bundleVers: JSON.stringify({ config: version }),
        },
      },
      [`${cdn}/config.${version}.json`]: index,
      [asset]: json,
    };
    return {
      ok: url !== state.fail && Object.hasOwn(content, url),
      redirected: state.redirect === url,
      json: async () => {
        if (url === state.holdUrl) await state.hold;
        return content[url];
      },
    };
  }
  const scope = {
    AbortSignal,
    fetch,
    structuredClone,
    Date: { now: () => time },
  };
  const market = await loadModule(
    new URL("../src/tasks/marketConfig.js", import.meta.url),
    { "./dailySpend.js": { validMarketItem } },
    scope,
  );
  const { marketConfig, gameConfig } = await loadModule(
    new URL("../src/tasks/config.js", import.meta.url),
    {
      "./marketConfig.js": market,
      "./run.js": { TaskError: Error },
      "../utils/periodicTaskConfig.js": {
        loadPeriodicTaskConfig: async () => ({
          DailyTaskConf: { id: 8 },
          blackMarketOrder: [1],
          GoodsConf: state.data.tables.GoodsConf,
          genieSweepConf: { 4: { price: 0 } },
        }),
      },
    },
    scope,
  );
  return {
    state,
    calls,
    marketConfig,
    gameConfig,
    advance: (ms) => (time += ms),
  };
}

test("每次购买前重新读清单，同版合并配置下载，取商品标价而非刷新费用", async () => {
  const { state, calls, marketConfig, advance } = await fixture();
  const [a, b] = await Promise.all([marketConfig(), marketConfig()]);
  assert.deepEqual(a, b);
  assert.deepEqual(
    a.blackMarketOrder,
    Array.from({ length: 16 }, (_, i) => i + 1),
  );
  assert.equal(a.GoodsConf[1].price, 360);
  assert.deepEqual(Object.keys(a.GoodsConf), ["1"]);
  assert.deepEqual(Object.keys(a).sort(), ["GoodsConf", "blackMarketOrder"]);
  assert.deepEqual(
    calls.map((x) => x.url),
    [manifest, manifest, `${cdn}/config.94cad.json`, asset],
  );
  assert.ok(
    calls.every((x) => x.redirect === "error" && x.cache === "no-store"),
  );
  a.GoodsConf[1].price = 20;
  assert.equal((await marketConfig()).GoodsConf[1].price, 360);
  assert.equal(calls.at(-1).url, manifest);
  advance(300000);
  state.data.item.price = 400;
  assert.equal((await marketConfig()).GoodsConf[1].price, 400);
  assert.equal(calls.at(-1).url, asset);
  state.data.version = "abc12";
  state.data.item.price = 1;
  assert.equal((await marketConfig()).GoodsConf[1].price, 1);
  assert.equal(calls.at(-2).url, `${cdn}/config.abc12.json`);
});

test("清单、索引或商品表失败和重定向均不沿用先前价格，恢复后可重试", async () => {
  const { state, marketConfig } = await fixture();
  assert.equal((await marketConfig()).GoodsConf[1].price, 360);
  for (const key of ["fail", "redirect"]) {
    for (const url of [manifest, `${cdn}/config.a1234.json`, asset]) {
      state.data.version = "a1234";
      state[key] = url;
      assert.equal((await marketConfig()).GoodsConf, undefined, url);
      delete state[key];
    }
  }
  state.data.item.price = 320;
  assert.equal((await marketConfig()).GoodsConf[1].price, 320);
});

test("仅使用固定官方配置资产，非法版本、冲突索引和错误类型不触发下载", async () => {
  const { state, calls, marketConfig } = await fixture();
  for (const version of ["../bad", "abcde?", "ABC21", ["abcde"], 12345]) {
    state.data.version = version;
    assert.equal((await marketConfig()).GoodsConf, undefined);
    assert.equal(calls.at(-1).url, manifest);
  }
  for (const alter of [
    (x) => (x.importBase = "other"),
    (x) => (x.paths[3][0] = "config_apc"),
    (x) => (x.paths[4] = x.paths[3]),
    (x) => (x.uuids[3] = "wrong"),
    (x) => (x.types[0] = "cc.BufferAsset"),
    (x) => x.versions.import.push(3, "cabba"),
    (x) => (x.versions.import[3] = "../../bad"),
  ]) {
    state.data = sample();
    alter(state.data.index);
    assert.equal((await marketConfig()).GoodsConf, undefined, String(alter));
  }
  assert.ok(
    calls.every((x) => [manifest, `${cdn}/config.94cad.json`].includes(x.url)),
  );
  state.data = sample();
  state.data.json[5][0][1] = "config";
  assert.equal((await marketConfig()).GoodsConf, undefined);
});

test("商品配置须匹配黑市、完整商品编号、青铜箱两枚和授权标价范围", async () => {
  const { state, marketConfig } = await fixture();
  const shelf = {
    goodsList: [{ ...sample().item, buy_quantity: 0, discount: 1 }],
  };
  const check = (config) => catalogOffer(shelf, config, { diamond: 400 });
  assert.equal(check({}).price, 360);
  for (const alter of [
    (x) => (x.tables.StoreConf[1].coin = 4),
    (x) => delete x.tables.GoodsConf[12],
    (x) => (x.tables.GoodsConf[2].id = 3),
    (x) => (x.tables.GoodsConf[2].position = 1),
    (x) => (x.item.goodsId = 2),
    (x) => (x.item.coin = 1),
    (x) => (x.item.costItemID = 2001),
    (x) => (x.item.limit = 2),
    (x) => (x.item.price = 0),
    (x) => (x.item.price = 401),
    (x) => (x.item.price = 199.5),
    (x) => (x.item.price = "300"),
    (x) => (x.item.merchandise[0].value = 1),
    (x) => (x.item.merchandise[0].weight = 2),
    (x) => (x.item.merchandise[0].itemId = 2001),
    (x) => x.item.merchandise.push({ type: 3, itemId: 2002, value: 2 }),
  ]) {
    state.data = sample();
    alter(state.data);
    const config = await marketConfig();
    assert.equal(config.blackMarketOrder, null, String(alter));
    assert.ok(check(config).reason);
  }
});

test("下载时新版本到达，旧版迟到的报价不能用于购买或覆盖新缓存", async () => {
  for (const holdUrl of [asset, manifest]) {
    const { state, calls, marketConfig } = await fixture();
    const block = Promise.withResolvers();
    state.holdUrl = holdUrl;
    state.hold = block.promise;
    const old = marketConfig();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(calls.at(-1).url, holdUrl);
    state.hold = undefined;
    state.data = sample();
    state.data.version = "c1234";
    state.data.item.price = 300;
    assert.equal((await marketConfig()).GoodsConf[1].price, 300);
    block.resolve();
    assert.equal((await old).blackMarketOrder, null);
    assert.equal((await marketConfig()).GoodsConf[1].price, 300);
    assert.equal(calls.at(-1).url, manifest);
  }
});

test("普通配置缓存不提供黑市价格，只为已审计版本补充前三张免费扫荡券", async () => {
  for (const version of ["71fa9", "94cad", "a1234"]) {
    const { state, gameConfig } = await fixture();
    state.data.version = version;
    const { raw, battleVersion } = await gameConfig();
    assert.equal(battleVersion, 240529);
    assert.equal(raw.DailyTaskConf.id, 8);
    assert.equal(raw.GoodsConf, undefined);
    assert.equal(raw.blackMarketOrder, undefined);
    if (version === "a1234") {
      assert.equal(raw.genieSweepConf, undefined);
      assert.equal(raw.CoinGetConf, undefined);
      continue;
    }
    assert.deepEqual(Object.keys(raw.genieSweepConf), ["1", "2", "3"]);
    for (const row of Object.values(raw.genieSweepConf)) {
      assert.equal(row.paymentType, 0);
      assert.equal(row.price, 0);
    }
    assert.equal(raw.CoinGetConf[3].diamondSpend, 0);
    assert.equal(raw.LegionBossCostConf[2].fightCost, 0);
  }
});

test("清单暂时失效时，双塔和其他挑战一分钟后可以重新获取战斗版本", async () => {
  const { state, gameConfig, calls, advance } = await fixture();
  state.fail = manifest;
  assert.equal((await gameConfig()).battleVersion, undefined);
  state.fail = undefined;
  advance(59000);
  assert.equal((await gameConfig()).battleVersion, undefined);
  advance(1000);
  assert.equal((await gameConfig()).battleVersion, 240529);
  advance(60000);
  assert.equal((await gameConfig()).battleVersion, 240529);
  assert.equal(calls.length, 2);
});
