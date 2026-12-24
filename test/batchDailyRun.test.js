import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";
import {
  defaultSettings,
  defaultTemplate,
} from "../src/utils/batch/constants.js";
import {
  checkActionLimits,
  dailyCosts,
  enqueueRole,
  freeSettings,
  reviewedSettings,
  selectedRoleIds,
} from "../src/utils/batch/runScope.js";
import { CAMP_DEFAULTS } from "../src/utils/campChallenge.js";

const component = await readFile(
  new URL("../src/views/BatchDailyTasks.vue", import.meta.url),
  "utf8",
);
const script = component.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)?.[1];
assert.ok(script, "BatchDailyTasks must contain a setup script");
const source = ts.createSourceFile(
  "BatchDailyTasks.js",
  script,
  ts.ScriptTarget.Latest,
  true,
);
const getDeclarations = (...names) =>
  source.statements
    .filter(
      (statement) =>
        ts.isVariableStatement(statement) &&
        statement.declarationList.declarations.some((declaration) =>
          names.includes(declaration.name.getText(source)),
        ),
    )
    .map((statement) => statement.getText(source))
    .join("\n");

const declarations = getDeclarations(
  "waitForConnectionSlot",
  "releaseConnectionSlot",
  "ensureConnection",
  "startBatch",
);

/** Run the component's actual batch orchestration with isolated transports and refs. */
function fixture({
  connected = true,
  connectionSucceeds = true,
  runError = null,
  incomplete = 0,
} = {}) {
  const logs = [];
  const state = { runs: 0, closed: 0, connected, commands: [] };
  const context = {
    selectedTokens: { value: ["account-a"] },
    tokens: {
      value: [{ id: "account-a", name: "Test account", token: "fixture" }],
    },
    tokenStatus: { value: {} },
    isRunning: { value: false },
    shouldStop: { value: false },
    currentRunningTokenId: { value: null },
    loadSettings: () => ({}),
    connectionQueue: { active: 1 },
    batchSettings: {
      maxActive: 2,
      reconnectDelay: 0,
      commandDelay: 0,
      taskDelay: 0,
    },
    addLog: (log) => logs.push(log),
    message: { info() {}, warning() {}, success() {} },
    setTimeout: (callback) => {
      callback();
    },
    waitForConnection: async () => {
      state.connected = connectionSucceeds;
      return connectionSucceeds;
    },
    tokenStore: {
      getWebSocketStatus: () =>
        state.connected ? "connected" : "disconnected",
      createWebSocketConnection() {},
      closeWebSocketConnection() {
        state.closed++;
        state.connected = false;
      },
      sendMessageWithPromise: async (tokenId, cmd) => {
        state.commands.push(cmd);
        return {};
      },
    },
    DailyTaskRunner: class {
      async run() {
        state.runs++;
        if (runError) throw runError;
        return { incomplete };
      }
    },
  };
  vm.createContext(context);
  vm.runInContext(
    `${declarations}\nglobalThis.api = { startBatch: () => startBatch({...globalThis, ensureConnection, releaseConnectionSlot}), waitForConnectionSlot, ensureConnection };`,
    context,
  );
  return { context, state, logs, ...context.api };
}

test("batch rate-limit failure executes once and preserves another caller's connection and slot", async () => {
  const f = fixture({ runError: new Error("200400 操作太快") });
  await f.startBatch();
  assert.equal(f.state.runs, 1);
  assert.equal(f.state.closed, 0);
  assert.equal(f.context.connectionQueue.active, 1);
  assert.equal(f.context.tokenStatus.value["account-a"], "failed");
  assert.equal(f.context.isRunning.value, false);
});

test("failed connection releases its slot once without releasing another account's slot", async () => {
  const f = fixture({ connected: false, connectionSucceeds: false });
  await f.startBatch();
  assert.equal(f.state.runs, 0);
  assert.equal(f.context.connectionQueue.active, 1);
  assert.equal(f.context.tokenStatus.value["account-a"], "failed");
  assert.equal(f.context.isRunning.value, false);
});

test("batch releases the new connection it owns and respects the runner's pending result", async () => {
  const f = fixture({ connected: false, incomplete: 2 });
  await f.startBatch();
  assert.equal(f.state.runs, 1);
  assert.equal(f.state.closed, 1);
  assert.equal(f.context.connectionQueue.active, 1);
  assert.equal(f.context.tokenStatus.value["account-a"], "pending");
});

test("stop while waiting for a connection slot does not acquire a slot", async () => {
  const f = fixture();
  f.context.connectionQueue.active = 2;
  f.context.shouldStop.value = true;
  await assert.rejects(
    f.waitForConnectionSlot(),
    (error) => error.interrupted === true,
  );
  assert.equal(f.context.connectionQueue.active, 2);
});

test("reward connections can skip battle initialization while daily connections retain it", async () => {
  const f = fixture();
  await f.ensureConnection("account-a", 2, null, false);
  assert.deepEqual(f.state.commands, []);
  await f.ensureConnection("account-a");
  assert.deepEqual(f.state.commands, ["role_getroleinfo", "fight_startlevel"]);
});

test("legacy and new batch templates preserve per-account camp selections", () => {
  const templates = [
    { id: "legacy", settings: { bossTimes: 3 } },
    {
      id: "camp",
      settings: {
        ...CAMP_DEFAULTS,
        campEnable: true,
        campGroup: 2,
        campLevel: 3,
        campFormation: 4,
      },
    },
  ];
  const saved = new Map([
    ["task-templates", JSON.stringify(templates)],
    [
      "daily-settings:second",
      JSON.stringify({
        campEnable: true,
        campGroup: 1,
        campFormation: 2,
        apexVoteEnable: true,
      }),
    ],
  ]);
  const context = vm.createContext({
    defaultSettings,
    reviewedSettings,
    defaultTemplate,
    CAMP_DEFAULTS,
    appStorage: {
      getItem: (key) => saved.get(key) ?? null,
      setItem: (key, value) => saved.set(key, value),
    },
    currentTemplate: {},
    currentTemplateId: {},
    currentTemplateName: {},
    selectedTemplateId: { value: "legacy" },
    selectedTokensForApply: { value: ["first", "second"] },
    showApplyTemplateModal: {},
    showTaskTemplateModal: {},
    taskTemplates: {},
    message: { success() {} },
  });
  vm.runInContext(
    getDeclarations(
      "dailySettingsDefaults",
      "templateDefaults",
      "loadSettings",
      "loadTaskTemplates",
      "openEditTemplateModal",
      "applyTemplate",
      "resetTemplateForm",
    ),
    context,
  );

  vm.runInContext("applyTemplate()", context);
  const read = (id) => JSON.parse(saved.get(`daily-settings:${id}`));
  assert.equal(read("first").campEnable, false);
  assert.equal(read("first").apexGuessEnable, false);
  assert.equal(read("second").campEnable, true);
  assert.equal(read("second").bossTimes, 3);
  assert.equal(read("second").campFormation, 2);
  assert.equal(read("second").apexVoteEnable, true);

  context.selectedTemplateId.value = "camp";
  context.selectedTokensForApply.value = ["first"];
  vm.runInContext("applyTemplate()", context);
  assert.equal(read("first").campEnable, true);
  assert.equal(read("first").templateId, "camp");
  assert.equal(read("first").campGroup, 2);
  assert.equal(read("first").campLevel, 3);
  assert.equal(read("first").campFormation, 4);
  assert.equal(read("second").templateId, "legacy");

  vm.runInContext("openEditTemplateModal(loadTaskTemplates()[1])", context);
  assert.equal(context.currentTemplate.campEnable, true);
  vm.runInContext("openEditTemplateModal(loadTaskTemplates()[0])", context);
  for (const [key, value] of Object.entries(CAMP_DEFAULTS))
    assert.equal(context.currentTemplate[key], value);
});

test("reject stale automatic spending defaults and keep deliberate consent off for one free run", () => {
  const previous = {
    openBox: true,
    payRecruit: true,
    blackMarketPurchase: true,
    bossTimes: 4,
    apexVoteEnable: true,
  };
  const old = reviewedSettings(previous);
  assert.equal(old.openBox, false);
  assert.equal(old.payRecruit, false);
  assert.equal(old.blackMarketPurchase, false);
  const approved = reviewedSettings({ ...previous, costsReviewed: true });
  assert.equal(dailyCosts(approved).length, 5);
  assert.deepEqual(dailyCosts(freeSettings(approved)), []);
  assert.equal(approved.openBox, true);
  assert.equal(approved.bossTimes, 4);
  assert.equal(approved.apexVoteEnable, true);
  assert.deepEqual(
    selectedRoleIds(["a", "a", "removed"], [{ id: "a" }, { id: "b" }]),
    ["a"],
  );
  assert.deepEqual(selectedRoleIds("b", [{ id: "a" }, { id: "b" }]), ["b"]);
});

test("a rejected job releases the same role's queue without blocking another role", async () => {
  const events = [];
  let release;
  const wait = new Promise((resolve) => {
    release = resolve;
  });
  const first = enqueueRole("a", async () => {
    events.push("a1");
    await wait;
    throw new Error("interrupt");
  });
  const second = enqueueRole("a", () => {
    events.push("a2");
  });
  await enqueueRole("b", () => {
    events.push("b1");
  });
  assert.deepEqual(events, ["a1", "b1"]);
  release();
  await assert.rejects(first, /interrupt/);
  await second;
  assert.deepEqual(events, ["a1", "b1", "a2"]);
});

test("批量计划不接受清空的数量、无效道具或超出客户端上限的参数", () => {
  const batch = { boxCount: 20, defaultBoxType: 2001 };
  assert.doesNotThrow(() => checkActionLimits(["batchOpenBox"], batch));
  assert.throws(
    () => checkActionLimits(["batchOpenBox"], batch, { count: null }),
    /数量/,
  );
  assert.throws(
    () => checkActionLimits(["batchOpenBox"], { ...batch, defaultBoxType: 0 }),
    /宝箱/,
  );
  assert.throws(
    () => checkActionLimits(["batchFish"], { fishCount: 10010 }),
    /数量/,
  );
  assert.throws(
    () => checkActionLimits(["batchOpenBoxByPoints"], { targetBoxPoints: 0 }),
    /积分/,
  );
});
