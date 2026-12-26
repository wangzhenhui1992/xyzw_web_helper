import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import vm from "node:vm";
import {
  computed,
  effectScope,
  nextTick,
  onScopeDispose,
  reactive,
  ref,
  watch,
} from "vue";
import { buildTenBatchPlan } from "../src/utils/helperTaskRunner.js";
import { loadModule } from "./helpers/loadModule.js";

// Run the actual setup functions with Vue's synchronous watchers and fake game
// transports. No game account, browser, network or real delays are needed.
function fixture(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const scope = effectScope();
  t.after(() => scope.stop());
  const calls = [];
  const closed = [];
  const notices = [];
  const store = reactive({
    selectedToken: { id: "A", token: "synthetic" },
    gameTokens: ["A", "B", "C"].map((id) => ({ id, name: id, roleId: id })),
    wsConnections: {
      A: { status: "connected", client: {} },
      B: { status: "connected", client: {} },
    },
    getWebSocketStatus(id) {
      return this.wsConnections[id]?.status ?? "disconnected";
    },
    getWebSocketClient(id) {
      return this.wsConnections[id]?.client;
    },
    async createWebSocketConnection(id) {
      this.wsConnections[id] = { status: "connected", client: {} };
      return this.getWebSocketClient(id);
    },
    isKeptOnline() {
      return false;
    },
    reconnectState() {
      return null;
    },
    closeWebSocketConnection(id) {
      closed.push(id);
      delete this.wsConnections[id];
    },
    async sendMessageWithPromise(id, cmd, params) {
      calls.push({ id, cmd, params });
      return this.reply(id, cmd, params);
    },
    reply() {
      return {};
    },
    sendMessage() {},
  });
  function ui(path, names, extra = {}) {
    const source = readFileSync(
      new URL(`../src/${path}.vue`, import.meta.url),
      "utf8",
    );
    const setup = source
      .match(/<script setup>([\s\S]*?)<\/script>/)[1]
      .replace(/^import [^;]+;/gm, "")
      .replaceAll("import.meta.env.BASE_URL", '"/"');
    const notify = (text) => notices.push(text);
    return scope.run(() =>
      vm.runInNewContext(`${setup}\n;({${names}})`, {
        computed,
        reactive,
        ref,
        watch,
        nextTick,
        onScopeDispose,
        onBeforeUnmount: onScopeDispose,
        onMounted() {},
        clearInterval,
        setTimeout,
        clearTimeout,
        AbortController,
        useMessage: () => ({
          info: notify,
          warning: notify,
          error: notify,
          success: notify,
        }),
        useTokenStore: () => store,
        buildTenBatchPlan,
        ...extra,
      }),
    );
  }
  return { store, calls, closed, notices, ui, dispose: () => scope.stop() };
}

function quench(t, attrNum = 10) {
  const f = fixture(t);
  const ui = f.ui(
    "components/cards/RefineHelperCard",
    "state,quenchContinuous,startAutoQuench,stopQuench,heroEquipment,selectedHeroId,selectedPart,quenchCount,targetConditions,password,isPasswordValidated",
  );
  ui.selectedHeroId.value = 101;
  ui.selectedPart.value = 2;
  ui.heroEquipment.value = { 2: { quenches: { 1: { attrNum } } } };
  ui.targetConditions.value = [{ attrId: 1, attrValue: 25 }];
  return { ...f, ...ui };
}

test("淬炼超时、回执无装备或确认无种子时不再排队", async (t) => {
  const f = quench(t);
  f.store.reply = () => {
    throw new Error("模拟超时");
  };
  await f.quenchContinuous();
  assert.equal(f.state.value.isRunning, false);
  f.store.reply = () => ({});
  await f.startAutoQuench();
  f.heroEquipment.value[2].quenches[1].attrNum = 80;
  await f.quenchContinuous();
  assert.equal(f.state.value.isRunning, false);
  t.mock.timers.tick(2000);
  assert.deepEqual(
    f.calls.map((v) => v.cmd),
    ["equipment_quench", "equipment_quench", "equipment_confirm"],
  );
});

test("淬炼确认过程中切换角色后，不根据旧确认写入，清空密码与装备", async (t) => {
  const f = quench(t, 80);
  const pending = Promise.withResolvers();
  f.store.reply = () => pending.promise;
  f.password.value = "synthetic";
  f.isPasswordValidated.value = true;
  const start = f.startAutoQuench();
  f.store.selectedToken = { id: "B" };
  pending.resolve({ seed: 111 });
  await start;
  t.mock.timers.tick(2000);
  assert.deepEqual(
    f.calls.map((v) => v.cmd),
    ["equipment_confirm"],
  );
  assert.equal(f.isPasswordValidated.value, false);
  assert.equal(f.password.value, "");
  assert.equal(f.selectedPart.value, null);
  assert.equal(f.state.value.isRunning, false);
});

test("连续淬炼切换角色或卸载取消定时器，旧回执不会覆盖新一轮结果", async (t) => {
  const f = quench(t);
  const pending = Promise.withResolvers();
  f.store.reply = () => pending.promise;
  const old = f.quenchContinuous();
  f.stopQuench();
  f.store.reply = () => ({ quenches: { 1: { attrId: 1, attrNum: 26 } } });
  await f.startAutoQuench();
  assert.equal(f.state.value.isRunning, false);
  pending.resolve({ quenches: { 1: { attrNum: 9 } } });
  await old;
  assert.equal(f.heroEquipment.value[2].quenches[1].attrNum, 26);
  assert.equal(f.quenchCount.value, 1);
  await f.quenchContinuous();
  assert.equal(f.state.value.isRunning, true);
  f.store.selectedToken = { id: "B" };
  t.mock.timers.tick(2000);
  assert.equal(f.calls.length, 3);
  f.selectedHeroId.value = 110;
  f.selectedPart.value = 3;
  f.heroEquipment.value = { 3: { quenches: { 1: { attrNum: 10 } } } };
  await f.quenchContinuous();
  f.dispose();
  t.mock.timers.tick(2000);
  assert.equal(f.calls.length, 4);
});

test("钓鱼锁定本次鱼竿及数量，第二批超时可恢复，切换或退出停止后续批次", async (t) => {
  const f = fixture(t);
  const ui = f.ui(
    "components/cards/FishHelperCard",
    "handleHelper,number,type,state",
  );
  ui.number.value = 30;
  f.store.reply = () => {
    ui.type.value = 2;
    ui.number.value = 10;
    if (f.calls.length === 2) throw new Error("超时");
  };
  await ui.handleHelper();
  assert.equal(ui.state.value.isRunning, false);
  assert.deepEqual(
    f.calls.map((v) => v.params.type),
    [1, 1],
  );
  ui.number.value = 20;
  f.store.reply = () => {
    f.store.selectedToken = { id: "B" };
  };
  await ui.handleHelper();
  assert.equal(f.calls.length, 3);
  f.store.reply = () => f.dispose();
  await ui.handleHelper();
  assert.equal(f.calls.length, 4);
  assert.equal(ui.state.value.isRunning, false);
});

function push(t) {
  const f = fixture(t);
  const ui = f.ui(
    "views/PushingLevels",
    "selectedTokenIds, startSelected, stopSelected, clearSelection, startOne, stopOne, useTorchForSelected, torchItemId, torchQuantity, runningStates",
  );
  ui.selectedTokenIds.value = ["A", "B", "C"];
  return { ...f, ...ui };
}

for (const cancel of ["stopSelected", "clearSelection", "dispose"]) {
  test(`推图 ${cancel} 撤销待启动角色，旧请求返回后不再开战`, async (t) => {
    const f = push(t);
    const pending = Promise.withResolvers();
    f.store.reply = () => pending.promise;
    const queue = f.startSelected();
    await setImmediate();
    f[cancel]();
    pending.resolve({});
    t.mock.timers.tick(5000);
    await queue;
    await setImmediate();
    assert.deepEqual(
      f.calls.map((v) => [v.id, v.cmd]),
      [["A", "role_getroleinfo"]],
    );
    assert.deepEqual(f.closed, []);
  });
}

test("推图旧请求结束不影响重启的同角色", async (t) => {
  const f = push(t);
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  f.store.reply = () => first.promise;
  const old = f.startOne("A");
  await setImmediate();
  f.stopOne("A");
  f.store.reply = () => second.promise;
  const next = f.startOne("A");
  await setImmediate();
  first.resolve({});
  await old;
  assert.equal(f.runningStates.A.running, true);
  assert.equal(f.runningStates.A.stopFlag, false);
  f.stopOne("A");
  second.resolve({});
  await next;
  assert.equal(f.calls.length, 2);
});

test("火把固定本批道具及数量，不断开共用连接，仅释放临时连接", async (t) => {
  const f = push(t);
  f.torchQuantity.value = 1;
  f.store.reply = () => {
    f.torchQuantity.value = 100;
    f.torchItemId.value = 1010;
    return {};
  };
  await f.useTorchForSelected();
  assert.deepEqual(
    f.calls
      .filter((v) => v.cmd === "item_consume")
      .map((v) => [v.id, v.params.itemId, v.params.quantity]),
    [
      ["A", 1008, 1],
      ["B", 1008, 1],
      ["C", 1008, 1],
    ],
  );
  assert.deepEqual(f.closed, ["C"]);
  assert.equal(f.runningStates.C.running, false);
});

test("火把借用推图连接时不关闭，全部停止后不再消耗", async (t) => {
  const f = push(t);
  const pending = Promise.withResolvers();
  f.store.reply = () => pending.promise;
  const running = f.startOne("C");
  await setImmediate();
  f.selectedTokenIds.value = ["C", "A"];
  f.store.reply = (_id, cmd) => {
    if (cmd === "item_consume") f.stopSelected();
  };
  await f.useTorchForSelected();
  pending.resolve({});
  await running;
  assert.deepEqual(
    f.calls.map((v) => v.id),
    ["C", "C"],
  );
  assert.deepEqual(f.closed, ["C"]);
});

async function warView(t) {
  const f = fixture(t);
  const sockets = [];
  const sent = [];
  class WarSocket {
    constructor({ url }) {
      this.url = new URL(url);
      sockets.push(this);
    }
    init() {
      this.onConnect();
    }
    setMessageListener(fn) {
      this.listener = fn;
    }
    disconnect() {
      this.closed = true;
    }
    send(cmd, args) {
      sent.push([cmd, args.battlefieldId]);
    }
  }
  const { useLegionWarStore } = await loadModule(
    new URL("../src/stores/legionWarStore.js", import.meta.url),
    {
      pinia: { defineStore: (_name, setup) => () => reactive(setup()) },
      vue: { ref, watch },
      "@/stores/tokenStore": { useTokenStore: () => f.store },
      "@/utils/clubWarrankUtils": {},
      "@/utils/DateTimeUtils": {},
      "@/utils/legionWar": {},
      "@/utils/saltMembers": {
        saltRequest: (store, id, _signal, cmd) =>
          store.sendMessageWithPromise(id, cmd, {}),
      },
      "@/utils/xyzwLegionWarWebSocket": {
        XyzwLegionWarWebSocketClient: WarSocket,
      },
    },
    { AbortController },
  );
  const ui = f.ui("views/LegionWar", "enter,war,sendMessageToLegion", {
    window: { removeEventListener() {} },
    getCurrentTimeByFormat: () => "",
    useLegionWarStore,
  });
  f.store.reply = () => ({ info: { sid: 700, battlefieldId: "79" } });
  return { ...f, ...ui, sockets, sent };
}

test("实时盐场主连接已就绪仍查战场，单一 sid，离开关闭独立连接", async (t) => {
  const f = await warView(t);
  await f.enter();
  assert.deepEqual(
    f.calls.map((v) => v.cmd),
    ["legion_getbattlefield"],
  );
  assert.deepEqual(f.sockets[0].url.searchParams.getAll("sid2"), ["700"]);
  t.mock.timers.tick(1000);
  assert.deepEqual(f.sent, [
    ["war_enterbattlefield", "79"],
    ["war_getbattlefieldinfo", "79"],
  ]);
  f.dispose();
  assert.equal(f.sockets[0].closed, true);
  assert.deepEqual(f.closed, []);
});

test("盐场等待慢连接，退出后延迟入场不再发送", async (t) => {
  const f = await warView(t);
  f.store.wsConnections.A.status = "connecting";
  const entered = f.enter();
  for (let i = 0; i < 15; i++) {
    t.mock.timers.tick(200);
    await setImmediate();
  }
  assert.equal(f.calls.length, 0);
  f.store.wsConnections.A.status = "connected";
  t.mock.timers.tick(200);
  await entered;
  assert.equal(f.sockets.length, 1);
  f.dispose();
  t.mock.timers.tick(5000);
  assert.equal(f.sockets[0].closed, true);
  assert.equal(f.sent.length, 0);
});

test("盐场编号不完整或查战场时切换角色，不打开专用连接", async (t) => {
  const f = await warView(t);
  f.store.reply = () => ({ info: { sid: 700 } });
  await f.enter();
  assert.equal(f.sockets.length, 0);
  assert.match(f.notices.at(-1), /信息不完整/);
  const pending = Promise.withResolvers();
  f.store.reply = () => pending.promise;
  const entered = f.enter();
  f.store.selectedToken = { id: "B" };
  pending.resolve({ info: { sid: 700, battlefieldId: "79" } });
  await entered;
  assert.equal(f.sockets.length, 0);
});

test("淬炼等待下一轮时连接被替换，旧定时器不在新连接上工作", async (t) => {
  const f = quench(t);
  f.store.reply = () => ({ quenches: { 1: { attrId: 1, attrNum: 10 } } });
  await f.quenchContinuous();
  f.store.wsConnections.A.client = {};
  assert.equal(f.state.value.isRunning, false);
  t.mock.timers.tick(2000);
  assert.equal(f.calls.length, 1);
});

test("推图写入本次角色的战斗版本，连接更换后停止不关闭替换连接", async (t) => {
  const f = push(t);
  const version = [];
  const waiting = Promise.withResolvers();
  f.store.setBattleVersion = (v, id) => version.push([v, id]);
  f.store.reply = (_id, cmd) => {
    if (cmd === "fight_startlevel") return { battleData: { version: 23 } };
    if (cmd === "fight_calcleveltime") return waiting.promise;
    return {};
  };
  const started = f.startOne("C");
  await setImmediate();
  assert.deepEqual(version, [[23, "C"]]);
  f.store.wsConnections.C.client = {};
  f.stopOne("C");
  waiting.resolve({ battleTime: 5 });
  await started;
  assert.deepEqual(f.closed, []);
  assert.ok(!f.calls.some((v) => v.cmd === "fight_level"));
});
