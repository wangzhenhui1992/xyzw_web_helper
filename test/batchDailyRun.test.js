import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";
import {
  defaultSettings,
  defaultTemplate,
} from "../src/utils/batch/constants.js";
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
    `${declarations}\nglobalThis.api = { startBatch, waitForConnectionSlot, ensureConnection };`,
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
    defaultTemplate,
    CAMP_DEFAULTS,
    localStorage: {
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
