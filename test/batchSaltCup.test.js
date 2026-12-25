import assert from "node:assert/strict";
import test from "node:test";
import * as contests from "../src/tasks/contests.js";
import * as plan from "../src/tasks/plan.js";
import * as connect from "../src/utils/batch/connectTask.js";
import { actionCost } from "../src/utils/batch/runScope.js";
import { loadModule } from "./helpers/loadModule.js";

const start = 1800000000;
const end = start + 3600;
const config = {
  FootballMatchScheduleConf: {
    10: {
      id: 10,
      actId: 5,
      matchType: 1,
      betStart: start,
      betEnd: end,
      matchStart: end,
    },
  },
  FootballMatchConstantConf: {
    footballMatchStart: start,
    footballMatchEnd: end,
    betReward: [{ value: 10 }],
    betParticipationReward: [{ value: 1 }],
  },
  ActFestivalConf: {
    5: { id: 5, actType: 32, itemId: 0, price: 0, start, end },
  },
};

const { createTasksFootball } = await loadModule(
  new URL("../src/utils/batch/tasksFootball.js", import.meta.url),
  {
    "../../tasks/contests.js": contests,
    "../../tasks/plan.js": plan,
    "./connectTask.js": connect,
    "../periodicTaskConfig.js": { loadPeriodicTaskConfig: async () => config },
  },
);
function fixture({ shared = true, onRead, confirm = true } = {}) {
  const calls = [];
  const writes = [];
  const log = [];
  const current = { a: { pick: 0 }, b: { pick: 3 } };
  const roleData = {
    roleId: 99,
    betRecord: { 10: current, 11: { c: { pick: 0 } } },
  };
  const deps = {
    tokens: { value: [{ id: "main", roleId: 99, name: "模拟角色" }] },
    selectedTokens: { value: ["main", "main"] },
    tokenStatus: { value: {} },
    isRunning: { value: false },
    shouldStop: { value: false },
    currentRunningTokenId: { value: null },
    addLog: ({ message }) => log.push(message),
    async ensureConnection(id, retries, notify, battle) {
      assert.equal(battle, false);
      if (!shared) notify(true);
    },
    releaseConnectionSlot: () => calls.push("release"),
    tokenStore: {
      wsConnections: {
        main: { client: { serverTime: (start + 10) * 1000, socket: {} } },
      },
      closeWebSocketConnection: () => calls.push("close"),
      async sendMessageWithPromise(id, cmd, params) {
        calls.push(cmd);
        assert.equal(id, "main");
        if (cmd === "role_getroleinfo") {
          deps.tokens.value[0] = { ...deps.tokens.value[0], avatar: "avatar" };
          return { role: { roleId: 99, levelId: 6001, level: 6000 } };
        }
        if (cmd === "saltcup26_getbetinfo") {
          onRead?.(deps);
          return { roleData: structuredClone(roleData) };
        }
        assert.equal(cmd, "saltcup26_placebet");
        writes.push({ ...params });
        if (confirm) current[params.matchId].pick = params.pick;
        return {};
      },
    },
  };
  return {
    run: createTasksFootball(deps).batchFootballBet,
    status: () => deps.tokenStatus.value.main,
    calls,
    writes,
    log,
  };
}

test("批量盐杯只投当期未选对阵，确认回读后完成并保留原连接", async () => {
  const f = fixture();
  await f.run(2);
  assert.equal(f.status(), "completed");
  assert.deepEqual(f.writes, [{ matchId: "a", pick: 2 }]);
  assert.deepEqual(f.calls, [
    "role_getroleinfo",
    "saltcup26_getbetinfo",
    "saltcup26_placebet",
    "saltcup26_getbetinfo",
  ]);
  await f.run(3);
  assert.equal(f.writes.length, 1);
  assert.match(actionCost("batchFootballBet", {}, null, [2]), /平局/);
});

test("批量从众仅按全服票数，缺少全服票数时跳过，不按已有选择或固定选项补投", async () => {
  const f = fixture({ shared: false });
  assert.match(
    actionCost("batchFootballBet", {}, null, ["popular"]),
    /当前票数多的那队.*全服.*跳过/,
  );
  await f.run("popular");
  assert.equal(f.status(), "skipped");
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.calls, [
    "role_getroleinfo",
    "saltcup26_getbetinfo",
    "close",
    "release",
  ]);
  assert.match(f.log.at(-1), /全服票数/);
});

test("批量盐杯拒绝未授权选项，换号或停止后不再提交，已发未确认不补投", async () => {
  const f = fixture();
  for (const value of [undefined, 4, "2", true])
    await assert.rejects(f.run(value), /竞猜策略/);
  assert.deepEqual(f.calls, []);
  for (const onRead of [
    (d) => {
      d.tokens.value[0].roleId = 88;
    },
    (d) => {
      d.tokenStore.wsConnections.main.client.socket = {};
    },
    (d) => {
      d.shouldStop.value = true;
    },
  ]) {
    const interrupted = fixture({ onRead });
    await interrupted.run(1);
    assert.deepEqual(interrupted.writes, []);
    assert.ok(["failed", "stopped"].includes(interrupted.status()));
  }
  const unverified = fixture({ confirm: false });
  await unverified.run(1);
  assert.equal(unverified.status(), "pending");
  assert.equal(unverified.writes.length, 1);
});
