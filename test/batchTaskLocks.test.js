import assert from "node:assert/strict";
import test from "node:test";
import * as blackMarketConfig from "../src/utils/batch/blackMarketConfig.js";
import * as connect from "../src/utils/batch/connectTask.js";
import { createTasksLegacy } from "../src/utils/batch/tasksLegacy.js";
import { loadModule } from "./helpers/loadModule.js";

const batch = (file) =>
  new URL(`../src/utils/batch/${file}.js`, import.meta.url);
async function fixture(roles) {
  const calls = [];
  const logs = [];
  const ids = Object.keys(roles);
  const deps = {
    tokens: { value: ids.map((id) => ({ id, name: id })) },
    selectedTokens: { value: ids },
    tokenStatus: { value: {} },
    currentRunningTokenId: { value: null },
    isRunning: { value: false },
    shouldStop: { value: false },
    ensureConnection: async (
      id,
      retries,
      onSlotChange,
      initializeBattle = true,
    ) => {
      if (initializeBattle) calls.push([id, "fight_startlevel"]);
    },
    releaseConnectionSlot() {},
    connectionQueue: { active: 0 },
    batchSettings: { maxActive: 2 },
    currentSettings: { towerFormation: 1 },
    message: { success() {}, warning() {} },
    addLog: ({ message }) => logs.push(message),
    tokenStore: {
      gameData: { roleInfo: { role: { levelId: 9999, level: 6000 } } },
      closeWebSocketConnection() {},
      async sendMessageWithPromise(id, cmd) {
        calls.push([id, cmd]);
        if (cmd === "role_getroleinfo") return { body: { role: roles[id] } };
        if (cmd === "mergebox_getinfo") return { mergeBox: { freeEnergy: 1 } };
        return {};
      },
    },
  };
  const dependencies = { "./connectTask.js": connect };
  const { createTasksTower } = await loadModule(
    batch("tasksTower"),
    {
      ...dependencies,
      "@/utils/gameValue.js": {},
      "../towerActId.js": {},
      "../foregroundEvoFight.js": {},
    },
    { console: { error() {} } },
  );
  const { createTasksStore } = await loadModule(
    batch("tasksStore"),
    {
      ...dependencies,
      "./blackMarketConfig.js": blackMarketConfig,
    },
    { console: { error() {} } },
  );
  const { createTasksLegacy } = await loadModule(
    batch("tasksLegacy"),
    dependencies,
    { console: { error() {} } },
  );
  return {
    calls,
    logs,
    deps,
    tasks: {
      ...createTasksTower(deps),
      ...createTasksStore(deps),
      ...createTasksLegacy(deps),
    },
  };
}

test("旧批量入口先读取指定角色，未达门槛时不初始化战斗、换阵、领取或合成", async () => {
  const f = await fixture({ low: { level: 1, levelId: 2 }, missing: {} });
  for (const task of [
    "climbTower",
    "climbWeirdTower",
    "batchClaimFreeEnergy",
    "batchUseItems",
    "batchMergeItems",
    "collection_claimfreereward",
    "batchLegacyClaim",
  ]) {
    f.calls.length = 0;
    f.logs.length = 0;
    await f.tasks[task]();
    assert.deepEqual(
      f.calls,
      [
        ["low", "role_getroleinfo"],
        ["missing", "role_getroleinfo"],
      ],
      task,
    );
    assert.ok(
      f.logs.some((msg) => /关|解锁|等级/.test(msg)),
      task,
    );
    assert.notEqual(f.deps.tokenStatus.value.low, "completed");
  }
});

test("怪异寻宝按每个角色独立判断，不用当前页面高等级角色代替", async () => {
  const f = await fixture({
    low: { levelId: 4000, level: 6000 },
    ready: { levelId: 4001, level: 6000 },
  });
  await f.tasks.batchClaimFreeEnergy();
  assert.deepEqual(f.calls, [
    ["low", "role_getroleinfo"],
    ["ready", "role_getroleinfo"],
    ["ready", "mergebox_getinfo"],
    ["ready", "mergebox_claimfreeenergy"],
  ]);
  assert.equal(f.deps.tokenStatus.value.ready, "completed");
});

test("角色核对中切换连接，不可用旧快照初始化新会话", async () => {
  const f = await fixture({ a: { levelId: 51, level: 100 } });
  const client = { socket: {} };
  f.deps.tokenStore.wsConnections = { a: { client } };
  const send = f.deps.tokenStore.sendMessageWithPromise;
  f.deps.tokenStore.sendMessageWithPromise = async (...args) => {
    client.socket = {};
    return send(...args);
  };
  await f.tasks.climbTower();
  assert.deepEqual(f.calls, [["a", "role_getroleinfo"]]);
  assert.ok(f.logs.some((text) => /会话|连接.*变化/.test(text)));
});

test("赠送已发出但未收到响应时不再重试或提示成功", async () => {
  const f = await fixture({
    a: { levelId: 9001, level: 6000, items: { 37007: { quantity: 20 } } },
  });
  Object.assign(f.deps, {
    recipientIdInput: { value: 123 },
    recipientInfo: { value: { roleId: 123 } },
    securityPassword: { value: "fixture" },
    giftQuantity: { value: 1 },
    delayConfig: { long: 0 },
  });
  const send = f.deps.tokenStore.sendMessageWithPromise;
  f.deps.tokenStore.sendMessageWithPromise = async (id, cmd) => {
    const result = await send(id, cmd);
    if (cmd === "role_commitpassword")
      return { role: { statistics: { "que:wh:tm": 1 } } };
    if (cmd === "legacy_sendgift") throw new Error("timeout");
    return result;
  };
  await createTasksLegacy(f.deps).batchLegacyGiftSendEnhanced();
  assert.equal(
    f.calls.filter(([, cmd]) => cmd === "legacy_sendgift").length,
    1,
  );
  assert.equal(f.deps.tokenStatus.value.a, "pending");
  assert.ok(f.logs.some((text) => /未重复发送/.test(text)));
});

test("黑市采购清单为空或次数超出确认范围时不提交购买", async () => {
  const f = await fixture({ a: { levelId: 9001, level: 6000 } });
  const send = f.deps.tokenStore.sendMessageWithPromise;
  for (const config of [
    { purchaseCnt: 1, purchaseItemList: [] },
    { purchaseCnt: 16, purchaseItemList: [{ itemId: 2002 }] },
  ]) {
    f.deps.tokenStore.sendMessageWithPromise = async (id, cmd) => {
      const result = await send(id, cmd);
      return cmd === "store_getpurchase" ? config : result;
    };
    await f.tasks.store_purchase();
    assert.equal(f.deps.tokenStatus.value.a, "failed");
    assert.equal(
      f.calls.some(([, cmd]) => cmd === "store_purchase"),
      false,
    );
    assert.ok(f.calls.some(([, cmd]) => cmd === "store_getpurchase"));
  }
});

test("扫荡券未按本次请求扣减时立即停止并保留待核实", async () => {
  const f = await fixture({
    a: {
      levelId: 9001,
      level: 6000,
      items: { 1021: { quantity: 40 } },
      genie: { 1: 1 },
    },
  });
  const { createTasksItem } = await loadModule(batch("tasksItem"), {
    "./connectTask.js": connect,
    "../roleOperation.js": {},
    "./boxPoints.js": {},
    "@/tasks/cycles": {},
    "@/utils/HeroList": { HERO_DICT: {} },
    "@/utils/periodicTaskConfig": {},
  });
  const send = f.deps.tokenStore.sendMessageWithPromise;
  f.deps.tokenStore.sendMessageWithPromise = async (id, cmd) => {
    const result = await send(id, cmd);
    return cmd === "genie_sweep"
      ? { role: { items: { 1021: { quantity: 40 } } } }
      : result;
  };
  await createTasksItem(f.deps).batchGenieSweep();
  assert.equal(f.calls.filter(([, cmd]) => cmd === "genie_sweep").length, 1);
  assert.equal(f.deps.tokenStatus.value.a, "pending");
});
