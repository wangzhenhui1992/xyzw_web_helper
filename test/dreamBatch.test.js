import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { effectScope, onScopeDispose, ref, watch } from "vue";
import * as selection from "../src/tasks/dreamSelection.js";
import * as connect from "../src/utils/batch/connectTask.js";
import * as daily from "../src/utils/dailyTaskState.js";
import { HERO_DICT as heroData } from "../src/utils/HeroList.js";
import { loadModule } from "./helpers/loadModule.js";

const constants = await loadModule(
  new URL("../src/utils/dreamConstants.js", import.meta.url),
  {},
  { setTimeout: (fn) => fn() },
);
const { createTasksDungeon } = await loadModule(
  new URL("../src/utils/batch/tasksDungeon.js", import.meta.url),
  {
    "@/tasks/dreamSelection.js": selection,
    "@/utils/dreamConstants": constants,
    "../dailyTaskState.js": daily,
    "./connectTask.js": connect,
  },
);

const day = Date.parse("2026-12-23T00:00:00+08:00") / 1000;
function fixture(ids) {
  const calls = [];
  const closed = [];
  const roles = {};
  const wsConnections = {};
  for (const [i, id] of ids.entries()) {
    wsConnections[id] = {
      client: { socket: {}, serverTime: (day + 20) * 1000 },
    };
    roles[id] = {
      id,
      levelId: 5000,
      dailyTask: { dailyTime: day },
      dungeon: { beginTime: 0 },
      heroes: Object.fromEntries(
        [101, 102, 103, 104, 105, 106].map((heroId) => [
          heroId,
          { level: i ? 200 - heroId : heroId },
        ]),
      ),
    };
  }
  const tokenStore = {
    wsConnections,
    getWebSocketClient: (id) => wsConnections[id].client,
    closeWebSocketConnection: (id) => closed.push(id),
    async sendMessageWithPromise(id, cmd, params) {
      calls.push([id, cmd, params]);
      const role = roles[id];
      if (cmd === "role_getroleinfo") return { role: structuredClone(role) };
      assert.equal(cmd, "dungeon_selecthero");
      role.dungeon = {
        beginTime: day,
        id: 1,
        battleTeam: Object.fromEntries(
          Object.entries(params.battleTeam).map(([key, heroId]) => [
            key,
            { heroId, hp: 100 },
          ]),
        ),
      };
      return {};
    },
  };
  const message = { info() {}, success() {}, warning() {}, error: assert.fail };
  const deps = {
    selectedTokens: { value: ids },
    tokens: { value: ids.map((id) => ({ id, name: id })) },
    tokenStatus: { value: {} },
    isRunning: { value: false },
    shouldStop: { value: false },
    currentRunningTokenId: { value: null },
    tokenStore,
    message,
    ensureConnection: async (id, _retries, onSlotChange, battle) => {
      assert.equal(battle, false);
      if (id !== "shared") onSlotChange(true);
    },
    releaseConnectionSlot: () => closed.push("release"),
    addLog() {},
  };
  return {
    roles,
    calls,
    closed,
    tokenStore,
    deps,
    run: createTasksDungeon(deps).batchmengjing,
  };
}

test("一键梦境按各号独立排名并回读，不推关、不关闭共享连接", async () => {
  const f = fixture(["shared", "second"]);
  await f.run();
  const writes = f.calls.filter(([, cmd]) => cmd === "dungeon_selecthero");
  assert.deepEqual(
    writes.map(([id, , p]) => [id, Object.values(p.battleTeam)]).sort(),
    [
      ["second", [101, 102, 103, 104, 105]],
      ["shared", [106, 105, 104, 103, 102]],
    ],
  );
  assert.equal(f.calls.length, 6);
  assert.deepEqual(f.closed, ["second", "release"]);
  assert.deepEqual(f.deps.tokenStatus.value, {
    shared: "completed",
    second: "completed",
  });
  await f.run();
  assert.equal(f.calls.length, 8);
  assert.deepEqual(f.deps.tokenStatus.value, {
    shared: "skipped",
    second: "skipped",
  });
});

test("批量梦境未解锁、候选不足或回读不符时不报完成", async () => {
  const f = fixture(["locked", "short", "changed"]);
  f.roles.locked.levelId = 1000;
  f.roles.short.heroes = { 107: { level: 7000 } };
  const send = f.tokenStore.sendMessageWithPromise;
  f.tokenStore.sendMessageWithPromise = async (id, cmd, params) => {
    const response = await send(id, cmd, params);
    if (cmd === "dungeon_selecthero") delete f.roles[id].dungeon.battleTeam[0];
    return response;
  };
  await f.run();
  assert.deepEqual(
    f.calls.filter(([, cmd]) => cmd === "dungeon_selecthero").map(([id]) => id),
    ["changed"],
  );
  assert.deepEqual(f.deps.tokenStatus.value, {
    locked: "skipped",
    short: "pending",
    changed: "pending",
  });
  assert.equal(f.deps.isRunning.value, false);
});

test("批量选将连接更换后不在新会话读写或关闭新会话", async () => {
  const f = fixture(["solo"]);
  const send = f.tokenStore.sendMessageWithPromise;
  f.tokenStore.sendMessageWithPromise = async (id, cmd, params) => {
    const response = await send(id, cmd, params);
    if (cmd === "dungeon_selecthero")
      f.tokenStore.getWebSocketClient(id).socket = {};
    return response;
  };
  await f.run();
  assert.equal(f.calls.length, 2);
  assert.equal(f.deps.tokenStatus.value.solo, "stopped");
  assert.deepEqual(f.closed, ["release"]);
});

const component = await readFile(
  new URL("../src/components/cards/DreamHelperCard.vue", import.meta.url),
  "utf8",
);
const setup = component.match(/<script setup>([\s\S]*?)<\/script>/)[1];
function card(t) {
  const f = fixture(["one", "two"]);
  const selected = ref({ id: "one" });
  Object.defineProperty(f.tokenStore, "selectedToken", {
    get: () => selected.value,
  });
  const scope = effectScope();
  t.after(() => scope.stop());
  const ui = scope.run(() =>
    vm.runInNewContext(
      `${setup.slice(
        setup.indexOf("const isRunning ="),
      )}\n;({getDreamTeam,refreshMerchantList,teamHeroes,teamLocked,merchantDataLoaded})`,
      {
        ref,
        watch,
        onScopeDispose,
        tokenStore: f.tokenStore,
        message: f.deps.message,
        heroData,
        ...selection,
        ...constants,
        isDungeonOpen: () => true,
        runWithDailyTaskLock: daily.runWithDailyTaskLock,
      },
    ),
  );
  return { ...f, ui, selected };
}

test("梦境助手查看队伍和商品只读，点击选择时重读排名并核实锁定", async (t) => {
  const f = card(t);
  await f.ui.getDreamTeam(false);
  assert.equal(f.ui.teamHeroes.value[0].id, 106);
  assert.equal(f.ui.teamLocked.value, false);
  f.roles.one.dungeon.merchant = { 1: [2] };
  await f.ui.refreshMerchantList();
  assert.equal(f.ui.merchantDataLoaded.value, false);
  assert.ok(f.calls.every(([, cmd]) => cmd === "role_getroleinfo"));
  f.roles.one.heroes[201] = { level: 5000 };
  await f.ui.getDreamTeam(true);
  assert.equal(f.ui.teamHeroes.value[0].id, 201);
  assert.equal(f.ui.teamLocked.value, true);
  assert.deepEqual(
    f.calls.slice(-3).map(([, cmd]) => cmd),
    ["role_getroleinfo", "dungeon_selecthero", "role_getroleinfo"],
  );
});

test("梦境助手在读取中切换角色时不锁阵、不显示旧角色阵容", async (t) => {
  const f = card(t);
  const request = f.ui.getDreamTeam(true);
  f.selected.value = { id: "two" };
  await request;
  assert.equal(f.calls.length, 1);
  assert.equal(f.ui.teamHeroes.value.length, 0);
});
