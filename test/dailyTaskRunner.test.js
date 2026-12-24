import assert from "node:assert/strict";
import { test } from "node:test";
import * as dreamSelection from "../src/tasks/dreamSelection.js";
import { taskLocks } from "../src/tasks/unlocks.js";
import * as stateHelpers from "../src/utils/dailyTaskState.js";
import { dreamSession } from "../src/utils/dreamConstants.js";
import { loadAutoGuess } from "./helpers/apexAutoGuess.js";
import { loadModule } from "./helpers/loadModule.js";

const accountSettings = new Map();
const runnerDependencies = {
  "@/tasks/unlocks.js": { taskLocks },
  "@/tasks/dreamSelection.js": dreamSelection,
  "@/utils/dreamConstants": { dreamSession },
  "@/utils/campChallenge.js": {
    CAMP_DEFAULTS: { campEnable: false },
    runCampChallenge: async ({ send, settings, tokenId, shouldStop, log }) => {
      assert.equal(shouldStop(), false);
      log("执行篝火挑战并领取奖励");
      await send("test_camp_run", {
        tokenId,
        group: settings.campGroup,
        level: settings.campLevel,
        formation: settings.campFormation,
        lineup: settings.campEnemyLineup,
      });
    },
  },
  "@/utils/dailyTaskState": stateHelpers,
  "@/utils/apexAutoCheer": {
    runApexAutoCheer: () => assert.fail("unexpected automatic cheer"),
  },
  "@/utils/apexAutoGuess": await loadAutoGuess({
    scheduleState: (id) => (id === 10 ? "Unlocked" : "Completed"),
  }),
};
const { DailyTaskRunner } = await loadModule(
  new URL("../src/utils/dailyTaskRunner.js", import.meta.url),
  {
    ...runnerDependencies,
    "@/persistence/store": {
      appStorage: { getItem: (key) => accountSettings.get(key) ?? null },
    },
  },
  { Date },
);
const definitions = [
  [1, 1, 1],
  [2, 2, 1],
  [3, 3, 3],
  [4, 4, 2],
  [5, 5, 5],
  [6, 6, 3],
  [7, 7, 3],
  [8, 13, 1],
  [9, 12, 1],
  [10, 14, 1],
].map(([id, completeCondition, completeValue]) => ({
  id,
  completeCondition,
  completeValue,
}));
const config = {
  tasks: definitions,
  genieUnlockLevel: 3001,
  purchaseUnlockLevel: 4000,
  gacha: { gachaFreeDay: [2, 4, 6], gachaFreeNum: 1 },
  dreamUnlock: [3, 7],
  dreamTime: 172800,
  dailyRewards: [
    { id: 1, limit: 20 },
    { id: 2, limit: 40 },
  ],
  weeklyRewards: [
    { id: 1, limit: 100 },
    { id: 2, limit: 200 },
  ],
};
const settings = {
  arenaFormation: 1,
  bossFormation: 1,
  payRecruit: true,
  claimHangUp: false,
  openBox: true,
  arenaEnable: false,
  claimBottle: false,
  claimEmail: false,
  blackMarketPurchase: true,
  bossTimes: 0,
  freeGachaEnable: false,
};
function fixture(progress = {}) {
  const calls = [];
  let connected = true;
  let readFailure = false;
  const role = {
    levelId: 6001,
    level: 100,
    legionId: 42,
    genie: { 1: 0, 2: 1, 3: 0, 4: 3, 5: 0 },
    dailyTask: {
      dailyTime: 1700000000,
      complete: {
        ...Object.fromEntries(
          definitions.map((d) => [d.completeCondition, -1]),
        ),
        ...progress,
      },
      dailyPoint: 0,
      dailyReward: {},
      weekPoint: 0,
      weekReward: {},
    },
    statistics: {
      "artifact:normal:lottery:time": 1700000010,
      "genie:sweep:buy": 3,
    },
    statisticsTime: {
      "genie:sweep:buy": 1700000010,
      "legion:sign:in": 1700000010,
      ...Object.fromEntries(
        [1, 2, 3, 4, 5].map((id) => [`genie:daily:free:${id}`, 1700000010]),
      ),
    },
    items: { 1021: { quantity: 9 } },
    dungeon: { beginTime: 1700000000 },
  };
  const client = {
    get serverTime() {
      return role.dailyTask.dailyTime * 1000;
    },
  };
  const store = {
    getWebSocketClient: () => client,
    gameTokens: [{ id: "account-a", name: "Test account" }],
    getWebSocketStatus: () => (connected ? "connected" : "disconnected"),
    async sendGetRoleInfo() {
      calls.push({ cmd: "role_getroleinfo" });
      if (readFailure) throw new Error("Cannot read server state");
      return { role: structuredClone(role) };
    },
    async sendMessageWithPromise(id, cmd, params) {
      calls.push({ cmd, params });
      if (cmd === "presetteam_getinfo")
        return { presetTeamInfo: { useTeamId: 1 } };
      if (cmd === "system_buygold") role.dailyTask.complete[6]++;
      if (cmd === "item_openbox") role.dailyTask.complete[7] += params.number;
      if (cmd === "hero_recruit")
        role.dailyTask.complete[4] += params.recruitNumber;
      if (cmd === "task_claimdailypoint") {
        const definition = definitions.find((d) => d.id === params.taskId);
        role.dailyTask.complete[definition.completeCondition] = -1;
        role.dailyTask.dailyPoint += 5;
      }
      if (cmd === "task_claimdailyreward") {
        assert.equal(params.rewardId, 0);
        for (const { id, limit } of config.dailyRewards) {
          if (role.dailyTask.dailyPoint >= limit)
            role.dailyTask.dailyReward[id] = true;
        }
      }
      if (cmd === "task_claimweekreward")
        role.dailyTask.weekReward[params.rewardId] = true;
      if (cmd === "genie_buysweep") {
        if (role.statisticsTime["genie:sweep:buy"] < role.dailyTask.dailyTime)
          role.statistics["genie:sweep:buy"] = 0;
        role.statistics["genie:sweep:buy"]++;
        role.statisticsTime["genie:sweep:buy"] = role.dailyTask.dailyTime;
        role.items[1021].quantity++;
      }
      if (cmd === "genie_sweep") {
        const key = `genie:daily:free:${params.genieId}`;
        assert.ok(
          (role.statisticsTime[key] ?? 0) < role.dailyTask.dailyTime,
          "a repeated sweep would consume a saved ticket",
        );
        role.statisticsTime[key] = role.dailyTask.dailyTime;
      }
      return {};
    },
  };
  const runner = () =>
    new DailyTaskRunner(
      store,
      { commandDelay: 0, taskDelay: 0 },
      {
        loadConfig: async () => config,
        sleep: async () => {},
      },
    );
  return {
    role,
    calls,
    store,
    runner,
    disconnect: () => {
      connected = false;
    },
    reconnect: () => {
      connected = true;
    },
    failReads: () => {
      readFailure = true;
    },
  };
}

function arenaFixture(count, claimed = false) {
  const f = fixture({ 13: claimed ? -1 : Math.min(count, 1) });
  f.role.statistics["area:arena:last"] = count;
  f.role.statisticsTime["area:arena:last"] = f.role.dailyTask.dailyTime;
  const send = f.store.sendMessageWithPromise.bind(f.store);
  f.store.sendMessageWithPromise = async (id, cmd, params) => {
    const response = await send(id, cmd, params);
    if (cmd === "arena_getareatarget") return { targets: [{ roleId: 12345 }] };
    if (cmd === "fight_startareaarena") {
      if (f.role.statisticsTime["area:arena:last"] < f.role.dailyTask.dailyTime)
        f.role.statistics["area:arena:last"] = 0;
      f.role.statistics["area:arena:last"]++;
      f.role.statisticsTime["area:arena:last"] = f.role.dailyTask.dailyTime;
      if (f.role.dailyTask.complete[13] !== -1)
        f.role.dailyTask.complete[13] = 1;
    }
    return response;
  };
  return f;
}

test("arena daily fills three fights even though the official task only requires one", async (t) => {
  t.mock.method(Date.prototype, "getUTCHours", () => 12);
  const f = arenaFixture(0);
  const result = await f.runner().run(
    "account-a",
    {},
    {
      ...settings,
      arenaEnable: true,
    },
  );
  assert.equal(
    f.calls.filter((call) => call.cmd === "fight_startareaarena").length,
    3,
  );
  assert.equal(result.incomplete, 0);
  assert.equal(f.role.dailyTask.complete[13], -1);
});

test("arena daily fills two remaining fights after the official point was claimed", async (t) => {
  t.mock.method(Date.prototype, "getUTCHours", () => 12);
  const f = arenaFixture(1, true);
  const result = await f.runner().run(
    "account-a",
    {},
    {
      ...settings,
      arenaEnable: true,
    },
  );
  assert.equal(
    f.calls.filter((call) => call.cmd === "fight_startareaarena").length,
    2,
  );
  assert.equal(result.incomplete, 0);
  assert.ok(
    !f.calls.some(
      (call) => call.cmd === "task_claimdailypoint" && call.params.taskId === 8,
    ),
  );
});

test("arena only fills the confirmed daily gap and does not repeat completed fights", async (t) => {
  t.mock.method(Date.prototype, "getUTCHours", () => 12);
  for (const count of [0, 1, 2, 3, 5]) {
    const f = arenaFixture(count);
    const arenaSettings = { ...settings, arenaEnable: true };
    f.role.items[1007] = { quantity: 0 };
    await f.runner().run("account-a", {}, arenaSettings);
    const fights = f.calls.filter(
      (call) => call.cmd === "fight_startareaarena",
    );
    assert.equal(fights.length, Math.max(3 - count, 0));
    if (count < 3)
      assert.ok(
        f.calls.some(
          (call) =>
            call.cmd === "task_claimdailypoint" && call.params.taskId === 8,
        ),
      );
    f.calls.length = 0;
    const result = await f.runner().run("account-a", {}, arenaSettings);
    assert.equal(result.incomplete, 0);
    assert.ok(!f.calls.some((call) => /arena/.test(call.cmd)));
    assert.ok(!f.calls.some((call) => call.cmd === "presetteam_saveteam"));
  }
});

test("arena starts a new server day without using yesterday's completed count", async (t) => {
  t.mock.method(Date.prototype, "getUTCHours", () => 12);
  const f = arenaFixture(3);
  f.role.dailyTask.dailyTime += 86400;
  f.role.dailyTask.complete[13] = 0;
  await f.runner().run("account-a", {}, { ...settings, arenaEnable: true });
  assert.equal(
    f.calls.filter((call) => call.cmd === "fight_startareaarena").length,
    3,
  );
});

test("disabled arena does not require arena state or defer the supplementary target", async () => {
  const f = arenaFixture(0, true);
  f.role.statistics["area:arena:last"] = "unknown";
  const result = await f.runner().run("account-a", {}, settings);
  assert.equal(result.incomplete, 0);
  assert.ok(!f.calls.some((call) => /arena/.test(call.cmd)));
});

test("arena unknown state or closed hours defer without sending arena commands", async (t) => {
  const hour = t.mock.method(Date.prototype, "getUTCHours", () => 12);
  for (const mode of ["unknown", "early", "late"]) {
    hour.mock.mockImplementation(() =>
      mode === "early" ? 5 : mode === "late" ? 22 : 12,
    );
    const f = arenaFixture(0, true);
    if (mode === "unknown") delete f.role.statistics;
    const result = await f.runner().run(
      "account-a",
      {},
      {
        ...settings,
        arenaEnable: true,
        claimGenieTickets: false,
        genieSweepEnable: false,
      },
    );
    assert.equal(result.incomplete, 1, mode);
    assert.ok(!f.calls.some((call) => /arena/.test(call.cmd)));
  }
});

for (const mode of [
  "no-target",
  "ticket-rejection",
  "unchanged-counter",
  "unknown-counter",
]) {
  test(`arena keeps partial completion pending after ${mode} and restores formation`, async (t) => {
    t.mock.method(Date.prototype, "getUTCHours", () => 12);
    const f = arenaFixture(0);
    let formation = 1;
    let fights = 0;
    const send = f.store.sendMessageWithPromise.bind(f.store);
    f.store.sendMessageWithPromise = async (id, cmd, params) => {
      if (
        cmd === "fight_startareaarena" &&
        fights === 1 &&
        mode === "ticket-rejection"
      ) {
        f.calls.push({ cmd, params });
        throw new Error("服务器错误: 400010 门票不足");
      }
      const response = await send(id, cmd, params);
      if (cmd === "presetteam_getinfo")
        return { presetTeamInfo: { useTeamId: formation } };
      if (cmd === "presetteam_saveteam") formation = params.teamId;
      if (cmd === "arena_getareatarget" && fights === 1 && mode === "no-target")
        return {};
      if (cmd === "fight_startareaarena") {
        fights++;
        if (mode === "unchanged-counter")
          f.role.statistics["area:arena:last"] = 0;
        if (mode === "unknown-counter")
          f.role.statistics["area:arena:last"] = null;
      }
      return response;
    };
    const result = await f.runner().run(
      "account-a",
      {},
      {
        ...settings,
        arenaEnable: true,
        arenaFormation: 2,
      },
    );
    assert.equal(fights, 1);
    assert.equal(result.incomplete, 1);
    assert.equal(f.role.dailyTask.complete[13], -1);
    assert.equal(formation, 1);
    assert.deepEqual(
      f.calls
        .filter((call) => call.cmd === "presetteam_saveteam")
        .map((call) => call.params.teamId),
      [2, 1],
    );
  });
}

for (const mode of [
  "timeout",
  "disconnect",
  "cancel",
  "session-change",
  "read-failure",
  "day-reset",
]) {
  test(`arena stops without replay after ${mode}`, async (t) => {
    t.mock.method(Date.prototype, "getUTCHours", () => 12);
    const f = arenaFixture(0);
    let stopped = false;
    f.store.wsConnections = { "account-a": { client: {} } };
    const send = f.store.sendMessageWithPromise.bind(f.store);
    f.store.sendMessageWithPromise = async (id, cmd, params) => {
      const response = await send(id, cmd, params);
      if (cmd === "fight_startareaarena") {
        if (mode === "timeout") throw new Error("battle response timeout");
        if (mode === "disconnect") f.disconnect();
        if (mode === "cancel") stopped = true;
        if (mode === "session-change") f.store.wsConnections[id].client = {};
        if (mode === "read-failure") f.failReads();
        if (mode === "day-reset") f.role.dailyTask.dailyTime += 86400;
      }
      return response;
    };
    await assert.rejects(
      f
        .runner()
        .run(
          "account-a",
          { shouldStop: () => stopped },
          { ...settings, arenaEnable: true },
        ),
      /timeout|断开|停止|会话|Cannot read|已重置/,
    );
    assert.equal(
      f.calls.filter((call) => call.cmd === "fight_startareaarena").length,
      1,
    );
  });
}

test("locked daily steps skip reads, formations and rewards while eligible steps continue", async (t) => {
  t.mock.method(Date.prototype, "getUTCHours", () => 12);
  for (const levelId of [10, 50, undefined]) {
    const f = fixture({ 6: 0, 12: 0, 13: 1, 14: 0 });
    f.role.levelId = levelId;
    f.role.statistics = {};
    f.role.statisticsTime = {};
    f.role.dungeon.beginTime = 0;
    f.role.dailyTask.dailyPoint = 20;
    f.role.dailyTask.weekPoint = 100;
    const logs = [];
    const result = await f.runner().run(
      "account-a",
      { onLog: ({ message }) => logs.push(message) },
      {
        ...settings,
        bossTimes: 1,
        arenaEnable: true,
        campEnable: true,
        claimBottle: true,
        apexGuessEnable: true,
        apexVoteEnable: true,
      },
    );
    const commands = f.calls
      .map(({ cmd }) => cmd)
      .filter((cmd) => cmd !== "role_getroleinfo");
    if (levelId === 50) {
      assert.ok(commands.includes("system_signinreward"));
      assert.ok(commands.includes("task_claimdailyreward"));
      assert.ok(commands.includes("task_claimweekreward"));
      assert.ok(
        commands.every((cmd) =>
          [
            "system_signinreward",
            "discount_claimreward",
            "card_claimreward",
            "task_claimdailyreward",
            "task_claimweekreward",
            "activity_recyclewarorderrewardclaim",
          ].includes(cmd),
        ),
        commands.join(", "),
      );
      assert.ok(
        logs.some((line) => line.includes("珍宝阁") && line.includes("4001")),
      );
    } else assert.deepEqual(commands, []);
    assert.equal(result.incomplete, 0);
    assert.equal(result.failed, 0);
  }
});

test("collection unlocks on reaching its configured main level and is checked again on rerun", async () => {
  const f = fixture();
  const runner = f.runner();
  for (const levelId of [4000, 4001]) {
    f.role.levelId = levelId;
    f.calls.length = 0;
    await runner.run("account-a", {}, settings);
    assert.deepEqual(
      f.calls.filter((c) => c.cmd.startsWith("collection_")).map((c) => c.cmd),
      levelId === 4001
        ? ["collection_goodslist", "collection_claimfreereward"]
        : [],
    );
  }
});

test("free gacha requires both the main stage and lord level even on a free day", async () => {
  for (const [levelId, level, expected] of [
    [400, 11, 0],
    [401, 10, 0],
    [401, undefined, 0],
    [401, 11, 1],
  ]) {
    const f = fixture();
    Object.assign(f.role, { levelId, level });
    f.role.statistics["gacha:free"] = 0;
    f.role.dailyTask.dailyTime = Date.parse("2026-12-08T00:00:00+08:00") / 1000;
    await f
      .runner()
      .run("account-a", {}, { ...settings, freeGachaEnable: true });
    assert.equal(
      f.calls.filter((c) => c.cmd === "gacha_drawreward").length,
      expected,
    );
  }
});

test("locked genie sends no claims or sweeps, even with saved statistics", async () => {
  const f = fixture();
  f.role.levelId = 3000;
  f.role.statisticsTime = {};
  const result = await f.runner().run("account-a", {}, settings);
  assert.ok(!f.calls.some((c) => c.cmd.startsWith("genie_")));
  assert.equal(result.failed, 0);
});

test("daily sweeps require a cleared layer in that faction, including deep sea", async () => {
  const f = fixture();
  f.role.levelId = 3001;
  f.role.dailyTask.dailyTime = Date.parse("2026-12-07T00:00:00+08:00") / 1000;
  f.role.genie = { 1: 0, 2: null, 4: 2 };
  await f.runner().run("account-a", {}, settings);
  assert.deepEqual(
    f.calls.filter((c) => c.cmd === "genie_sweep").map((c) => c.params.genieId),
    [1, 4],
  );
});

test("black market checks the saved purchase count and list before a single purchase request", async () => {
  for (const [level, count, items, expected] of [
    [3999, 1, [{ itemId: 2002 }], []],
    [4000, 0, [{ itemId: 2002 }], ["store_getpurchase"]],
    [4000, 16, [{ itemId: 2002 }], ["store_getpurchase"]],
    [4000, 1, [], ["store_getpurchase"]],
    [4000, 2, [{ itemId: 2002 }], ["store_getpurchase", "store_purchase"]],
  ]) {
    const f = fixture({ 12: 0 });
    f.role.levelId = level;
    const send = f.store.sendMessageWithPromise.bind(f.store);
    f.store.sendMessageWithPromise = async (id, cmd, params) => {
      const response = await send(id, cmd, params);
      if (cmd === "store_getpurchase")
        return { purchaseCnt: count, purchaseItemList: items };
      if (cmd === "store_purchase") {
        assert.deepEqual({ ...params }, {});
        f.role.dailyTask.complete[12] = 1;
      }
      return response;
    };
    const result = await f.runner().run("account-a", {}, settings);
    assert.deepEqual(
      f.calls.filter((c) => c.cmd.startsWith("store_")).map((c) => c.cmd),
      expected,
    );
    assert.equal(
      result.remainingTasks,
      expected.includes("store_purchase") ? 0 : 1,
    );
  }
});

test("daily genie claims three tickets, only uses free sweeps and does not repeat them", async () => {
  const f = fixture();
  f.role.statistics["genie:sweep:buy"] = 0;
  for (const key of Object.keys(f.role.statisticsTime))
    if (key.startsWith("genie:")) f.role.statisticsTime[key] = 0;

  await f.runner().run("account-a", {}, settings);
  assert.equal(f.calls.filter((c) => c.cmd === "genie_buysweep").length, 3);
  assert.deepEqual(
    f.calls
      .filter((c) => c.cmd === "genie_sweep")
      .map((c) => ({ genieId: c.params.genieId, sweepCnt: c.params.sweepCnt })),
    [1, 2, 3, 4].map((genieId) => ({ genieId, sweepCnt: 1 })),
  );
  assert.equal(f.role.items[1021].quantity, 12);

  f.calls.length = 0;
  await f.runner().run("account-a", {}, settings);
  assert.ok(!f.calls.some((c) => c.cmd.startsWith("genie_")));
  assert.equal(f.role.items[1021].quantity, 12);
});

test("daily genie only fills missing claims and free sweeps", async () => {
  const f = fixture();
  f.role.statistics["genie:sweep:buy"] = 1;
  f.role.statisticsTime["genie:daily:free:2"] = 0;
  f.role.statisticsTime["genie:daily:free:4"] = 0;
  await f.runner().run("account-a", {}, settings);
  assert.equal(f.calls.filter((c) => c.cmd === "genie_buysweep").length, 2);
  assert.deepEqual(
    f.calls.filter((c) => c.cmd === "genie_sweep").map((c) => c.params.genieId),
    [2, 4],
  );
  assert.equal(f.role.items[1021].quantity, 11);
});

for (const [claimGenieTickets, genieSweepEnable] of [
  [false, true],
  [true, false],
  [false, false],
]) {
  test(`genie switches independently control claims (${claimGenieTickets}) and free sweeps (${genieSweepEnable})`, async () => {
    const f = fixture();
    f.role.dailyTask.dailyTime = Date.parse("2026-12-07T00:00:00+08:00") / 1000;
    await f.runner().run(
      "account-a",
      {},
      {
        ...settings,
        claimGenieTickets,
        genieSweepEnable,
      },
    );
    assert.equal(
      f.calls.filter((c) => c.cmd === "genie_buysweep").length,
      claimGenieTickets ? 3 : 0,
    );
    assert.equal(
      f.calls.filter((c) => c.cmd === "genie_sweep").length,
      genieSweepEnable ? 5 : 0,
    );
    assert.equal(f.role.items[1021].quantity, claimGenieTickets ? 12 : 9);
  });
}

test("disabled genie tasks do not require server genie statistics", async () => {
  const f = fixture();
  f.role.legionId = 0;
  delete f.role.statisticsTime;
  const result = await f.runner().run(
    "account-a",
    {},
    {
      ...settings,
      claimGenieTickets: false,
      genieSweepEnable: false,
    },
  );
  assert.ok(!f.calls.some((c) => c.cmd.startsWith("genie_")));
  assert.equal(result.incomplete, 0);
});

test("saved daily switches override defaults and older accounts keep their original behavior", async () => {
  const { DailyTaskRunner: SettingsRunner } = await loadModule(
    new URL("../src/utils/dailyTaskRunner.js", import.meta.url),
    {
      ...runnerDependencies,
      "@/persistence/store": {
        appStorage: {
          getItem(key) {
            if (key === "daily-settings:configured")
              return JSON.stringify({
                claimGenieTickets: false,
                genieSweepEnable: false,
                apexGuessEnable: true,
                apexVoteEnable: true,
              });
            if (key === "daily-settings:older")
              return JSON.stringify({ payRecruit: false });
            return null;
          },
        },
      },
    },
  );
  const runner = new SettingsRunner({});
  assert.equal(runner.loadSettings("configured").claimGenieTickets, false);
  assert.equal(runner.loadSettings("configured").genieSweepEnable, false);
  assert.equal(runner.loadSettings("older").claimGenieTickets, true);
  assert.equal(runner.loadSettings("older").genieSweepEnable, true);
  assert.equal(runner.loadSettings("configured").apexGuessEnable, true);
  assert.equal(runner.loadSettings("older").apexGuessEnable, false);
  assert.equal(runner.loadSettings("new").apexGuessEnable, false);
  assert.equal(runner.loadSettings("configured").apexVoteEnable, true);
  assert.equal(runner.loadSettings("older").apexVoteEnable, false);
  assert.equal(runner.loadSettings("new").apexVoteEnable, false);
});

test("daily genie allows fresh free sweeps and three claims after a server reset", async () => {
  const f = fixture();
  f.role.dailyTask.dailyTime += 86400;
  await f.runner().run("account-a", {}, settings);
  assert.equal(f.calls.filter((c) => c.cmd === "genie_buysweep").length, 3);
  assert.equal(f.calls.filter((c) => c.cmd === "genie_sweep").length, 4);
  assert.equal(f.role.items[1021].quantity, 12);
});

test("unknown genie state defers its actions without spending saved tickets", async () => {
  const f = fixture();
  delete f.role.statisticsTime;
  const result = await f.runner().run("account-a", {}, settings);
  assert.ok(!f.calls.some((c) => c.cmd.startsWith("genie_")));
  assert.ok(result.incomplete > 0);
  assert.equal(f.role.items[1021].quantity, 9);
});

test("Monday daily genie performs the deep-sea free sweep only once", async () => {
  const f = fixture();
  f.role.dailyTask.dailyTime = Date.parse("2026-12-07T00:00:00+08:00") / 1000;
  await f.runner().run("account-a", {}, settings);
  await f.runner().run("account-a", {}, settings);
  assert.deepEqual(
    f.calls.filter((c) => c.cmd === "genie_sweep").map((c) => c.params.genieId),
    [1, 2, 3, 4, 5],
  );
  assert.equal(f.role.items[1021].quantity, 12);
});

test("the default runner loads CDN conditions and uses module and activity thresholds", async (t) => {
  const f = fixture();
  const urls = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    urls.push(url);
    return {
      ok: true,
      json: async () =>
        url.endsWith("/version.json")
          ? { version: "runner-json-config" }
          : {
              DailyTaskConf: definitions,
              DayLimitConf: config.dailyRewards,
              WeekLimitConf: config.weeklyRewards,
              ModuleConf: { 10135: { condition: [{ type: 1, value: 6002 }] } },
              ActivityConf: { 12: { condition: [{ type: 1, value: 6002 }] } },
            },
    };
  });
  const runner = new DailyTaskRunner(
    f.store,
    { commandDelay: 0, taskDelay: 0 },
    { sleep: async () => {} },
  );
  await runner.run("account-a", {}, settings);
  assert.deepEqual(urls, [
    "https://xxz-xyzw-res.hortorgames.com/data/version.json",
    "https://xxz-xyzw-res.hortorgames.com/data/runner-json-config/config.json",
  ]);
  assert.ok(f.calls.some((c) => c.cmd === "role_getroleinfo"));
  assert.ok(!f.calls.some((c) => c.cmd === "system_getdatabundlever"));
  assert.ok(f.calls.some((c) => c.cmd === "discount_claimreward"));
  assert.ok(!f.calls.some((c) => c.cmd.startsWith("collection_")));
  assert.ok(!f.calls.some((c) => c.cmd === "system_signinreward"));
});

test("a failed CDN config download stops the default runner before game commands", async (t) => {
  const f = fixture({ 6: 0 });
  t.mock.method(globalThis, "fetch", async (url) =>
    url.endsWith("/version.json")
      ? { ok: true, json: async () => ({ version: "runner-config-failure" }) }
      : { ok: false, status: 404 },
  );
  await assert.rejects(
    new DailyTaskRunner(f.store).run("account-a", {}, settings),
    /HTTP 404.*runner-config-failure/,
  );
  assert.deepEqual(f.calls, []);
});

test("completed-but-unclaimed tasks only claim their configured task IDs", async () => {
  const f = fixture({ 6: 3, 7: 20, 12: 1 });
  await f.runner().run("account-a", {}, settings);
  assert.equal(
    f.calls.filter((c) =>
      ["system_buygold", "item_openbox", "store_purchase"].includes(c.cmd),
    ).length,
    0,
  );
  assert.deepEqual(
    f.calls
      .filter((c) => c.cmd === "task_claimdailypoint")
      .map((c) => c.params.taskId),
    [6, 7, 9],
  );
});

test("partial progress skips completed actions and preserves the original box batch", async () => {
  const f = fixture({ 6: 2, 7: 2 });
  const result = await f.runner().run("account-a", {}, settings);
  assert.equal(f.calls.filter((c) => c.cmd === "system_buygold").length, 1);
  assert.equal(f.calls.find((c) => c.cmd === "item_openbox").params.number, 10);
  assert.equal(result.deferred, 0);
});

test("a new runner skips claimed actions using new server data, without local progress", async () => {
  const f = fixture({ 6: 2 });
  await f.runner().run("account-a", {}, settings);
  f.calls.length = 0;
  await f.runner().run("account-a", {}, settings);
  assert.equal(
    f.calls.filter(
      (c) => c.cmd === "system_buygold" || c.cmd === "task_claimdailypoint",
    ).length,
    0,
  );
  assert.ok(f.calls.some((c) => c.cmd === "role_getroleinfo"));
});

test("a successful write followed by disconnect does not cause replay on reconnect", async () => {
  const f = fixture({ 6: 2 });
  const send = f.store.sendMessageWithPromise;
  let interrupted = false;
  f.store.sendMessageWithPromise = async (...args) => {
    const result = await send(...args);
    if (args[1] === "system_buygold" && !interrupted) {
      interrupted = true;
      f.disconnect();
    }
    return result;
  };
  await assert.rejects(
    f.runner().run("account-a", {}, settings),
    /WebSocket 已断开/,
  );
  f.reconnect();
  await f.runner().run("account-a", {}, settings);
  assert.equal(f.calls.filter((c) => c.cmd === "system_buygold").length, 1);
  assert.equal(
    f.calls.filter((c) => c.cmd === "task_claimdailypoint").length,
    1,
  );
});

test("a transport failure before execution leaves the server deficit available on retry", async () => {
  const f = fixture({ 6: 2 });
  const send = f.store.sendMessageWithPromise;
  let failed = false;
  f.store.sendMessageWithPromise = async (...args) => {
    if (args[1] === "system_buygold" && !failed) {
      failed = true;
      throw new Error("Network timeout");
    }
    return send(...args);
  };
  await assert.rejects(
    f.runner().run("account-a", {}, settings),
    /Network timeout/,
  );
  await f.runner().run("account-a", {}, settings);
  assert.equal(f.calls.filter((c) => c.cmd === "system_buygold").length, 1);
});

test("failed phase verification prevents all reward claims", async () => {
  const f = fixture({ 6: 2 });
  const send = f.store.sendMessageWithPromise;
  f.store.sendMessageWithPromise = async (...args) => {
    const result = await send(...args);
    if (args[1] === "system_buygold") f.failReads();
    return result;
  };
  await assert.rejects(
    f.runner().run("account-a", {}, settings),
    /Cannot read server state/,
  );
  assert.equal(f.calls.filter((c) => c.cmd === "system_buygold").length, 1);
  assert.equal(
    f.calls.filter((c) => c.cmd === "task_claimdailypoint").length,
    0,
  );
});

test("server day rollover stops the old run instead of assuming its tasks are complete", async () => {
  const f = fixture({ 6: 2 });
  const send = f.store.sendMessageWithPromise;
  f.store.sendMessageWithPromise = async (...args) => {
    const result = await send(...args);
    if (args[1] === "system_buygold") f.role.dailyTask.dailyTime++;
    return result;
  };
  await assert.rejects(
    f.runner().run("account-a", {}, settings),
    /服务器每日任务已重置/,
  );
  assert.equal(
    f.calls.filter((c) => c.cmd === "task_claimdailypoint").length,
    0,
  );
});

test("point rewards only include server-confirmed eligible unclaimed IDs", async () => {
  const f = fixture();
  f.role.dailyTask.dailyPoint = 40;
  f.role.dailyTask.dailyReward[1] = true;
  f.role.dailyTask.weekPoint = 150;
  await f.runner().run("account-a", {}, settings);
  assert.deepEqual(
    f.calls
      .filter((c) => c.cmd === "task_claimdailyreward")
      .map((c) => c.params.rewardId),
    [0],
  );
  assert.equal(f.role.dailyTask.dailyReward[2], true);
  assert.deepEqual(
    f.calls
      .filter((c) => c.cmd === "task_claimweekreward")
      .map((c) => c.params.rewardId),
    [1],
  );
});

test("stopping and missing server task data produce no game writes", async () => {
  const f = fixture();
  await assert.rejects(
    f.runner().run("account-a", { shouldStop: () => true }, settings),
    /任务已停止/,
  );
  assert.equal(f.calls.length, 0);
  delete f.role.dailyTask.complete;
  await assert.rejects(f.runner().run("account-a", {}, settings), /列表不完整/);
  assert.equal(f.calls.filter((c) => c.cmd !== "role_getroleinfo").length, 0);
});

test("free gacha checks the configured weekday and the latest free-use stamp", async () => {
  for (const mode of [
    "closed",
    "available",
    "used",
    "used-during-run",
    "missing-key",
    "used-secondary",
    "invalid-secondary",
    "future",
    "missing-level-on-refresh",
    "unknown",
  ]) {
    const f = fixture();
    const day =
      Date.parse(
        mode === "closed"
          ? "2026-12-07T00:00:00+08:00"
          : "2026-12-08T00:00:00+08:00",
      ) / 1000;
    f.role.dailyTask.dailyTime = day;
    const stamp = () => {
      f.role.statistics["gacha:free"] = day;
    };
    if (mode !== "missing-key") f.role.statistics["gacha:free"] = 0;
    if (mode === "used-secondary")
      f.role.statisticsTime = { "gacha:free": day };
    if (mode === "invalid-secondary")
      f.role.statisticsTime = { "gacha:free": null };
    if (mode === "future") f.role.statistics["gacha:free"] = day + 86400;
    if (mode === "used") stamp();
    if (mode === "unknown") f.role.statistics["gacha:free"] = null;
    await f.runner().run(
      "account-a",
      {
        onLog: ({ message }) => {
          if (!message.includes("执行中: 领取珍宝阁免费礼包")) return;
          if (mode === "used-during-run") stamp();
          if (mode === "missing-level-on-refresh") delete f.role.level;
        },
      },
      { ...settings, freeGachaEnable: true },
    );
    assert.equal(
      f.calls.filter((c) => c.cmd === "gacha_drawreward").length,
      mode === "available" ? 1 : 0,
      mode,
    );
  }
});

function dreamFixture() {
  const f = fixture();
  f.role.roleId = 813;
  f.role.dailyTask.dailyTime = Date.parse("2023-11-15T00:00:00+08:00") / 1000;
  f.role.dungeon.beginTime = 0;
  f.role.heroes = {
    101: { level: 100 },
    102: { level: 200 },
    103: { level: 200, equipment: { 1: { quenches: [{ colorId: 6 }] } } },
    104: { level: 300 },
    105: { level: 400 },
    106: { level: 500 },
  };
  return f;
}

function confirmSelection(role, team) {
  role.dungeon = {
    beginTime: role.dailyTask.dailyTime,
    id: 1,
    battleTeam: Object.fromEntries(
      Object.entries(team).map(([key, heroId]) => [key, { heroId, hp: 100 }]),
    ),
  };
}

test("梦境按当前角色等级和红淬选满五人，回读成功后不再提交", async () => {
  const f = dreamFixture();
  const send = f.store.sendMessageWithPromise;
  f.store.sendMessageWithPromise = async (id, cmd, params) => {
    const response = await send(id, cmd, params);
    if (cmd === "dungeon_selecthero")
      confirmSelection(f.role, params.battleTeam);
    return response;
  };
  for (let i = 0; i < 2; i++) {
    const result = await f.runner().run("account-a", {}, settings);
    assert.equal(result.incomplete, 0);
  }
  const selections = f.calls.filter((c) => c.cmd === "dungeon_selecthero");
  assert.equal(selections.length, 1);
  assert.deepEqual(structuredClone(selections[0].params.battleTeam), {
    0: 106,
    1: 105,
    2: 104,
    3: 103,
    4: 102,
  });
  assert.equal(
    f.calls[f.calls.indexOf(selections[0]) + 1].cmd,
    "role_getroleinfo",
  );
  assert.ok(!f.calls.some(({ cmd }) => cmd === "fight_startdungeon"));
});

test("梦境不足五人不提交，回读未确认时不记选将完成", async () => {
  for (const missing of [true, false]) {
    const f = dreamFixture();
    if (missing) {
      delete f.role.heroes[101];
      delete f.role.heroes[102];
    }
    const result = await f.runner().run("account-a", {}, settings);
    assert.equal(
      f.calls.filter((c) => c.cmd === "dungeon_selecthero").length,
      missing ? 0 : 1,
    );
    assert.equal(result.deferred, 1);
    assert.equal(result.incomplete, 1);
  }
});

test("dream selects once per open period, including the Sunday to Monday window", async () => {
  for (const [day, begin, expected] of [
    ["2026-12-07", "2026-12-06", 0],
    ["2026-12-07", "2026-12-03", 1],
    ["2026-12-08", "2026-12-03", 0],
    ["2026-12-07", null, 0],
  ]) {
    const f = dreamFixture();
    f.role.dailyTask.dailyTime = Date.parse(`${day}T00:00:00+08:00`) / 1000;
    f.role.dungeon.beginTime =
      begin && Date.parse(`${begin}T12:00:00+08:00`) / 1000;
    await f.runner().run("account-a", {}, settings);
    assert.equal(
      f.calls.filter((c) => c.cmd === "dungeon_selecthero").length,
      expected,
      day,
    );
  }
});

test("dream reports a server-confirmed selection race as skipped", async () => {
  const f = dreamFixture();
  const send = f.store.sendMessageWithPromise;
  f.store.sendMessageWithPromise = async (...args) => {
    if (args[1] === "dungeon_selecthero") {
      confirmSelection(f.role, { 0: 107 });
      throw new Error("服务器错误: 2600040 - 未知错误");
    }
    return send(...args);
  };
  const logs = [];
  const result = await f
    .runner()
    .run("account-a", { onLog: (log) => logs.push(log) }, settings);
  assert.equal(result.failed, 0);
  assert.ok(logs.some((log) => log.message.includes("已选将")));
  assert.ok(!logs.some((log) => log.type === "error"));
});

test("a 200020 daily claim requires the server to confirm every eligible tier", async () => {
  for (const confirmed of [false, true]) {
    const f = fixture();
    f.role.dailyTask.dailyPoint = 40;
    const send = f.store.sendMessageWithPromise;
    let writes = 0;
    f.store.sendMessageWithPromise = async (...args) => {
      if (args[1] !== "task_claimdailyreward") return send(...args);
      writes++;
      f.role.dailyTask.dailyReward = { 1: true, 2: confirmed };
      throw new Error("服务器错误: 200020 - 出了点小问题");
    };
    const result = await f.runner().run("account-a", {}, settings);
    assert.equal(writes, 1);
    assert.equal(result.failed, confirmed ? 0 : 1);
    assert.equal(result.remainingRewards, confirmed ? 0 : 1);
    assert.equal(result.incomplete, confirmed ? 0 : 1);
  }
});

test("a command acknowledgement without changed server progress is not completion", async () => {
  const f = fixture({ 6: 2 });
  const send = f.store.sendMessageWithPromise;
  f.store.sendMessageWithPromise = async (...args) => {
    const result = await send(...args);
    if (args[1] === "system_buygold") f.role.dailyTask.complete[6] = 2;
    return result;
  };
  const result = await f.runner().run("account-a", {}, settings);
  assert.equal(result.deferred, 1);
  assert.equal(
    f.calls.filter((c) => c.cmd === "task_claimdailypoint").length,
    0,
  );
});

test("lost acknowledgement after server execution is resolved by a fresh list on retry", async () => {
  const f = fixture({ 6: 2 });
  const send = f.store.sendMessageWithPromise;
  let failed = false;
  f.store.sendMessageWithPromise = async (...args) => {
    const result = await send(...args);
    if (args[1] === "system_buygold" && !failed) {
      failed = true;
      throw new Error("Acknowledgement lost");
    }
    return result;
  };
  await assert.rejects(
    f.runner().run("account-a", {}, settings),
    /Acknowledgement lost/,
  );
  await f.runner().run("account-a", {}, settings);
  assert.equal(f.calls.filter((c) => c.cmd === "system_buygold").length, 1);
});

test("a role response arriving after disconnect is discarded before game operations", async () => {
  const f = fixture({ 6: 2 });
  const read = f.store.sendGetRoleInfo;
  f.store.sendGetRoleInfo = async () => {
    const response = await read();
    f.disconnect();
    return response;
  };
  await assert.rejects(
    f.runner().run("account-a", {}, settings),
    /WebSocket 已断开/,
  );
  assert.equal(f.calls.filter((c) => c.cmd !== "role_getroleinfo").length, 0);
});

test("different accounts are judged by their own server response", async () => {
  const a = fixture();
  const b = fixture({ 6: 2 });
  await Promise.all([
    a.runner().run("account-a", {}, settings),
    b.runner().run("account-b", {}, settings),
  ]);
  assert.equal(a.calls.filter((c) => c.cmd === "system_buygold").length, 0);
  assert.equal(b.calls.filter((c) => c.cmd === "system_buygold").length, 1);
});

test("two entry points cannot execute the same account concurrently", async () => {
  const f = fixture();
  const original = f.store.sendGetRoleInfo;
  let release;
  const blocked = new Promise((resolve) => {
    release = resolve;
  });
  let entered;
  const reading = new Promise((resolve) => {
    entered = resolve;
  });
  f.store.sendGetRoleInfo = async () => {
    entered();
    await blocked;
    return original();
  };
  const first = f.runner().run("account-a", {}, settings);
  await reading;
  await assert.rejects(f.runner().run("account-a", {}, settings), /正在执行中/);
  release();
  await first;
});

test("used free recruitment is not repeated when only one server recruitment remains", async () => {
  const f = fixture({ 4: 1 });
  f.role.statistics["recruit:one:free"] = f.role.dailyTask.dailyTime + 10;
  await f.runner().run("account-a", {}, settings);
  const recruitment = f.calls.filter((call) => call.cmd === "hero_recruit");
  assert.equal(recruitment.length, 1);
  assert.equal(recruitment[0].params.recruitType, 1);
  assert.equal(recruitment[0].params.recruitNumber, 1);
});

test("disabled actions remain visibly unfinished according to the server", async () => {
  const f = fixture({ 5: 2 });
  const result = await f.runner().run("account-a", {}, settings);
  assert.equal(result.remainingTasks, 1);
  assert.equal(result.unclaimedTasks, 0);
  assert.equal(
    f.calls.filter((call) => call.cmd === "system_claimhangupreward").length,
    0,
  );
});

test("claimed tasks do not cause one role query per skipped reward", async () => {
  const f = fixture();
  await f.runner().run("account-a", {}, settings);
  assert.equal(f.calls.filter((c) => c.cmd === "role_getroleinfo").length, 3);
});

test("club sign-in verifies today's stamp and skips a second daily run", async () => {
  const f = fixture();
  delete f.role.statisticsTime["legion:sign:in"];
  const send = f.store.sendMessageWithPromise;
  f.store.sendMessageWithPromise = async (id, cmd, params) => {
    if (cmd === "legion_signin") {
      assert.equal(id, "account-a");
      assert.deepEqual(Object.keys(params), []);
      f.role.statisticsTime["legion:sign:in"] = f.role.dailyTask.dailyTime;
    }
    return send(id, cmd, params);
  };
  for (let i = 0; i < 2; i++) {
    const result = await f.runner().run("account-a", {}, settings);
    assert.equal(result.incomplete, 0);
  }
  assert.equal(
    f.calls.filter((call) => call.cmd === "legion_signin").length,
    1,
  );
});

test("club sign-in skips nonmembers and defers unknown or unconfirmed state", async () => {
  for (const [legionId, stamp, requests, incomplete] of [
    [0, 0, 0, 0],
    [42, null, 0, 1],
    [42, 1699999999, 1, 1],
  ]) {
    const f = fixture();
    f.role.legionId = legionId;
    f.role.statisticsTime["legion:sign:in"] = stamp;
    const result = await f.runner().run("account-a", {}, settings);
    assert.equal(
      f.calls.filter((call) => call.cmd === "legion_signin").length,
      requests,
    );
    assert.equal(result.incomplete, incomplete);
  }
});

test("server-claimed sign-in, cards and free gacha are not requested again", async () => {
  const f = fixture();
  const stamp = f.role.dailyTask.dailyTime + 10;
  f.role.signInReward = { 1: stamp };
  f.role.cardTime = {
    1: { lastClaimTime: stamp },
    4003: { lastClaimTime: stamp },
  };
  f.role.statistics["gacha:free"] = stamp;
  await f.runner().run("account-a", {}, { ...settings, freeGachaEnable: true });
  for (const cmd of [
    "system_signinreward",
    "card_claimreward",
    "gacha_drawreward",
  ])
    assert.equal(f.calls.filter((c) => c.cmd === cmd).length, 0);
  assert.equal(
    f.calls.filter((c) => c.cmd === "collection_claimfreereward").length,
    1,
  );
});

test("a failed formation query never triggers a forced switch", async () => {
  const f = fixture();
  const send = f.store.sendMessageWithPromise;
  f.store.sendMessageWithPromise = async (...args) => {
    if (args[1] === "presetteam_getinfo") throw new Error("Network timeout");
    return send(...args);
  };
  await assert.rejects(
    f.runner().switchToFormationIfNeeded("account-a", 2, "Test"),
    /Network timeout/,
  );
  assert.equal(
    f.calls.filter((c) => c.cmd === "presetteam_saveteam").length,
    0,
  );
});

test("unchanged formations are not queried again just to restore them", async () => {
  const f = fixture();
  await f.runner().run("account-a", {}, settings);
  assert.equal(f.calls.filter((c) => c.cmd === "presetteam_getinfo").length, 1);
  assert.equal(
    f.calls.filter((c) => c.cmd === "presetteam_saveteam").length,
    0,
  );
});

test("hang-up resumes from the server deficit and never substitutes share commands", async () => {
  const f = fixture({ 5: 3 });
  const send = f.store.sendMessageWithPromise;
  f.store.sendMessageWithPromise = async (...args) => {
    const result = await send(...args);
    if (args[1] === "system_claimhangupreward") f.role.dailyTask.complete[5]++;
    return result;
  };
  const progress = [];
  await f
    .runner()
    .run(
      "account-a",
      { onProgress: (value) => progress.push(value) },
      { ...settings, claimHangUp: true },
    );
  assert.equal(
    f.calls.filter((c) => c.cmd === "system_claimhangupreward").length,
    2,
  );
  assert.equal(
    f.calls.filter((c) => c.cmd === "system_mysharecallback").length,
    0,
  );
  assert.equal(f.role.dailyTask.complete[5], -1);
  assert.deepEqual(progress, [90, 100]);
  f.calls.length = 0;
  await f.runner().run("account-a", {}, { ...settings, claimHangUp: true });
  assert.equal(
    f.calls.filter((c) => c.cmd === "system_claimhangupreward").length,
    0,
  );
});

test("three unfinished gold operations do not query role info between actions", async () => {
  const f = fixture({ 6: 0 });
  await f.runner().run("account-a", {}, settings);
  const gold = f.calls
    .map((c, i) => (c.cmd === "system_buygold" ? i : -1))
    .filter((i) => i >= 0);
  assert.equal(gold.length, 3);
  assert.equal(
    f.calls
      .slice(gold[0] + 1, gold[2])
      .filter((c) => c.cmd === "role_getroleinfo").length,
    0,
  );
  assert.equal(f.calls.filter((c) => c.cmd === "role_getroleinfo").length, 4);
});

test("rate limits stop once without retries, polling or subsequent writes", async () => {
  const f = fixture({ 6: 2 });
  const send = f.store.sendMessageWithPromise;
  let attempts = 0;
  f.store.sendMessageWithPromise = async (...args) => {
    if (args[1] === "system_buygold") {
      attempts++;
      throw new Error("200400 操作太快");
    }
    return send(...args);
  };
  await assert.rejects(f.runner().run("account-a", {}, settings), /200400/);
  assert.equal(attempts, 1);
  assert.equal(f.calls.filter((c) => c.cmd === "role_getroleinfo").length, 1);
  assert.equal(
    f.calls.filter((c) => c.cmd === "task_claimdailypoint").length,
    0,
  );
});

test("a failed initial query is not retried and does not start game operations", async () => {
  const f = fixture();
  let reads = 0;
  f.store.sendGetRoleInfo = async (id, params, retryCount) => {
    assert.equal(retryCount, 2);
    reads++;
    throw new Error("200400 操作太快");
  };
  await assert.rejects(f.runner().run("account-a", {}, settings), /200400/);
  assert.equal(reads, 1);
  assert.equal(f.calls.length, 0);
});

test("free and paid recruitment together never exceed the initial server deficit", async () => {
  const f = fixture({ 4: 0 });
  await f.runner().run("account-a", {}, settings);
  const calls = f.calls.filter((c) => c.cmd === "hero_recruit");
  assert.equal(calls.length, 2);
  assert.equal(
    calls.reduce((total, c) => total + c.params.recruitNumber, 0),
    2,
  );
});

test("an explicit unavailable-card response does not interrupt remaining daily tasks", async () => {
  const f = fixture({ 6: 2 });
  const send = f.store.sendMessageWithPromise;
  f.store.sendMessageWithPromise = async (...args) => {
    if (args[1] === "card_claimreward")
      throw new Error("服务器错误: 1400010 - 没有购买月卡");
    return send(...args);
  };
  await f.runner().run("account-a", {}, settings);
  assert.equal(f.role.dailyTask.complete[6], -1);
});

test("box business error 400122 fails only that task and leaves it pending on the server", async () => {
  const f = fixture({ 7: 0 });
  const send = f.store.sendMessageWithPromise;
  let boxRequests = 0;
  f.store.sendMessageWithPromise = async (...args) => {
    if (args[1] === "item_openbox") {
      boxRequests++;
      assert.equal(args[2].itemId, 2001);
      assert.equal(args[2].number, 10);
      throw new Error("服务器错误: 400122 - 未知错误");
    }
    return send(...args);
  };
  const result = await f.runner().run("account-a", {}, settings);
  assert.equal(boxRequests, 1);
  assert.ok(f.calls.some((c) => c.cmd === "presetteam_getinfo"));
  assert.equal(f.role.dailyTask.complete[7], 0);
  assert.equal(result.failed, 1);
  assert.equal(result.remainingTasks, 1);
  assert.equal(result.incomplete, 1);
  assert.equal(
    f.calls.filter(
      (c) => c.cmd === "task_claimdailypoint" && c.params.taskId === 7,
    ).length,
    0,
  );
});

test("logs update execution immediately and only confirm completion from server checkpoints", async () => {
  const f = fixture({ 6: 2 });
  const logs = [];
  const send = f.store.sendMessageWithPromise;
  f.store.sendMessageWithPromise = async (...args) => {
    if (args[1] === "system_buygold") {
      assert.ok(logs.some((log) => log.includes("执行中: 免费点金")));
      assert.ok(!logs.some((log) => log.includes("点金: 3/3")));
    }
    return send(...args);
  };
  await f
    .runner()
    .run("account-a", { onLog: (log) => logs.push(log.message) }, settings);
  const initial = logs.findIndex((log) => log.includes("点金: 2/3 · 未完成"));
  const claimable = logs.findIndex((log) =>
    log.includes("点金: 3/3 · 已完成，待领奖"),
  );
  const claimed = logs.findIndex((log) =>
    log.includes("点金: 3/3 · 已完成并领奖"),
  );
  assert.ok(initial >= 0 && claimable > initial && claimed > claimable);
  assert.ok(logs.some((log) => log.includes("请求成功，待服务器确认任务状态")));
  assert.ok(logs.some((log) => log.includes("本轮步骤处理进度:")));
  assert.equal(f.calls.filter((c) => c.cmd === "role_getroleinfo").length, 4);
});

test("already completed actions omitted from the plan still appear as skipped in logs", async () => {
  const f = fixture();
  const logs = [];
  await f
    .runner()
    .run("account-a", { onLog: (log) => logs.push(log.message) }, settings);
  assert.equal(
    logs.filter((log) => log === "点金: 3/3 · 已完成并领奖，跳过").length,
    1,
  );
  assert.ok(!logs.some((log) => log.includes("执行中: 免费点金")));
  assert.equal(f.calls.filter((c) => c.cmd === "role_getroleinfo").length, 3);
});

test("a reward acknowledgement without a server claim remains pending in the final result", async () => {
  const f = fixture();
  f.role.dailyTask.dailyPoint = 40;
  f.role.dailyTask.weekPoint = 100;
  const send = f.store.sendMessageWithPromise;
  f.store.sendMessageWithPromise = async (...args) => {
    if (["task_claimdailyreward", "task_claimweekreward"].includes(args[1]))
      return {};
    return send(...args);
  };
  const result = await f.runner().run("account-a", {}, settings);
  assert.equal(result.remainingRewards, 3);
  assert.equal(result.incomplete, 3);
});

test("pending counts include distinct supplemental failures without counting a failed daily goal twice", async () => {
  const f = fixture({ 6: 2 });
  const send = f.store.sendMessageWithPromise;
  f.store.sendMessageWithPromise = async (...args) => {
    if (args[1] === "system_buygold")
      throw new Error("服务器错误: 400010 - 物品不足");
    if (args[1] === "discount_claimreward")
      throw new Error("服务器错误: 1000020 - 今天已经领取过奖励了");
    return send(...args);
  };
  const result = await f.runner().run("account-a", {}, settings);
  assert.equal(result.failed, 2);
  assert.equal(result.remainingTasks, 1);
  assert.equal(result.incomplete, 2);
});

test("daily guessing is opt-in and reruns only pick matches without a server record", async () => {
  const f = fixture();
  const picks = [];
  const send = f.store.sendMessageWithPromise;
  f.store.sendMessageWithPromise = async (id, cmd, params, timeout) => {
    if (!cmd.startsWith("apex_")) return send(id, cmd, params, timeout);
    assert.equal(id, "account-a");
    assert.ok(timeout > 0);
    f.calls.push({ cmd });
    if (cmd === "apex_getroleinfo")
      return { apexRoleInfo: { guessMap: { 10: [...picks] } } };
    if (cmd === "apex_getguesslist") {
      assert.equal(params.scheduleId, 10);
      assert.equal(params.idx, 0);
      return {
        apexGuessList: [
          [
            { teamId: "left", cheerCnt: 3 },
            { teamId: "right", cheerCnt: 12 },
          ],
        ],
        last: true,
      };
    }
    assert.equal(cmd, "apex_guess");
    picks.push(params.teamId);
    return {};
  };
  for (const configured of [
    settings,
    { ...settings, apexGuessEnable: false },
  ]) {
    await f.runner().run("account-a", {}, configured);
    assert.ok(!f.calls.some(({ cmd }) => cmd.startsWith("apex_")));
  }

  const enabled = { ...settings, apexGuessEnable: true };
  const first = await f.runner().run("account-a", {}, enabled);
  assert.equal(first.incomplete, 0);
  assert.deepEqual(picks, ["right"]);
  f.calls.length = 0;
  const again = await f.runner().run("account-a", {}, enabled);
  assert.equal(again.incomplete, 0);
  assert.equal(again.skipped, first.skipped + 1);
  assert.deepEqual(
    f.calls.filter(({ cmd }) => cmd.startsWith("apex_")).map(({ cmd }) => cmd),
    ["apex_getroleinfo", "apex_getguesslist"],
  );
});

test("daily cheering needs explicit opt-in and runs once for the requested account", async (t) => {
  const f = fixture();
  const params = { round: 2, teamId: "leader", voteCnt: 7 };
  const wire = t.mock.method(f.store, "sendMessageWithPromise");
  const cheer = t.mock.method(
    runnerDependencies["@/utils/apexAutoCheer"],
    "runApexAutoCheer",
    async ({ send }) => {
      await send("apex_vote", params, 8000);
      return { successCount: 1, skipCount: 0, failCount: 0, stopped: false };
    },
  );
  for (const apexVoteEnable of [undefined, false, "true"]) {
    await f.runner().run("account-a", {}, { ...settings, apexVoteEnable });
  }
  assert.equal(cheer.mock.callCount(), 0);
  const result = await f
    .runner()
    .run("account-a", {}, { ...settings, apexVoteEnable: true });
  assert.equal(result.incomplete, 0);
  assert.equal(cheer.mock.callCount(), 1);
  const [options] = cheer.mock.calls[0].arguments;
  assert.equal(options.tokenId, "account-a");
  assert.equal(options.round, undefined);
  assert.deepEqual(
    wire.mock.calls
      .map((call) => [...call.arguments])
      .filter(([, cmd]) => cmd.startsWith("apex_")),
    [["account-a", "apex_vote", params, 8000]],
  );
});

test("daily cheering reports skipped and unconfirmed results separately", async (t) => {
  const f = fixture();
  const enabled = { ...settings, apexVoteEnable: true };
  const baseline = await f.runner().run("account-a", {}, settings);
  const cheer = t.mock.method(
    runnerDependencies["@/utils/apexAutoCheer"],
    "runApexAutoCheer",
    async () => ({
      successCount: 0,
      skipCount: 1,
      failCount: 0,
      stopped: false,
    }),
  );
  const skipped = await f.runner().run("account-a", {}, enabled);
  assert.equal(skipped.skipped, baseline.skipped + 1);
  assert.equal(skipped.incomplete, 0);
  cheer.mock.mockImplementation(async () => ({
    successCount: 0,
    skipCount: 0,
    failCount: 1,
    stopped: true,
  }));
  const failed = await f.runner().run("account-a", {}, enabled);
  assert.equal(failed.deferred, 1);
  assert.equal(failed.incomplete, 1);
});

test("an unreadable guessing response defers the optional step and leaves daily rewards available", async () => {
  const f = fixture();
  f.role.dailyTask.dailyPoint = 20;
  // The empty response from this store represents unavailable salt mountain data.
  const result = await f.runner().run(
    "account-a",
    {},
    {
      ...settings,
      apexGuessEnable: true,
    },
  );
  assert.ok(f.calls.some(({ cmd }) => cmd === "apex_getroleinfo"));
  assert.ok(!f.calls.some(({ cmd }) => cmd === "apex_guess"));
  assert.equal(result.deferred, 1);
  assert.equal(result.incomplete, 1);
  assert.equal(f.role.dailyTask.dailyReward[1], true);
});

test("cancelling the daily run during a guessing read sends no guess", async () => {
  const f = fixture();
  let stopped = false;
  const send = f.store.sendMessageWithPromise;
  f.store.sendMessageWithPromise = async (...args) => {
    const result = await send(...args);
    if (args[1] === "apex_getroleinfo") {
      stopped = true;
      return { apexRoleInfo: { guessMap: {} } };
    }
    return result;
  };
  await assert.rejects(
    f.runner().run(
      "account-a",
      { shouldStop: () => stopped },
      {
        ...settings,
        apexGuessEnable: true,
      },
    ),
    (error) => error.interrupted === true,
  );
  assert.equal(f.calls.at(-1).cmd, "apex_getroleinfo");
});

test("single and batch daily runs inherit the selected account's camp settings", async () => {
  const selected = {
    ...settings,
    campEnable: true,
    campGroup: 2,
    campLevel: 3,
    campFormation: 4,
    campEnemyLineup: "fixture-lineup",
  };
  const f = fixture();
  accountSettings.set("daily-settings:account-a", JSON.stringify(selected));
  accountSettings.set("daily-settings:account-b", JSON.stringify(settings));
  try {
    await f.runner().run("account-b");
    assert.equal(
      f.calls.some((call) => call.cmd === "test_camp_run"),
      false,
    );
    await f.runner().run("account-a", {}, selected);
    await f.runner().run("account-a");

    const campCalls = f.calls.filter((call) => call.cmd === "test_camp_run");
    assert.equal(campCalls.length, 2);
    for (const { params } of campCalls) {
      assert.deepEqual(
        { ...params },
        {
          tokenId: "account-a",
          group: 2,
          level: 3,
          formation: 4,
          lineup: "fixture-lineup",
        },
      );
    }
  } finally {
    accountSettings.clear();
  }
});

test("an unavailable camp formation leaves the step pending while daily rewards continue", async () => {
  const f = fixture();
  const send = f.store.sendMessageWithPromise;
  f.store.sendMessageWithPromise = async (...args) => {
    if (args[1] === "test_camp_run")
      throw Object.assign(new Error("出战阵容 4 为空或未解锁"), {
        taskBusinessError: true,
      });
    return send(...args);
  };
  const result = await f
    .runner()
    .run("account-a", {}, { ...settings, campEnable: true });
  assert.equal(result.failed, 1);
  assert.ok(result.incomplete >= 1);
  assert.ok(f.calls.some(({ cmd }) => cmd === "discount_claimreward"));
});
