import assert from "node:assert/strict";
import { test } from "node:test";
import * as connect from "../src/utils/batch/connectTask.js";
import { isTaskBusinessError } from "../src/utils/dailyTaskState.js";
import { loadModule } from "./helpers/loadModule.js";

const moduleUrl = new URL(
  "../src/utils/batch/tasksCampChallenge.js",
  import.meta.url,
);

async function fixture({
  levelId = 201,
  shared = false,
  fail = false,
  petLimitReached = false,
  stopAfterAttack = false,
} = {}) {
  const id = "test-account";
  const calls = [];
  const runs = [];
  const statuses = {};
  const notices = [];
  const battleInitializations = [];
  const shouldStop = { value: false };
  const isRunning = { value: false };
  const settings = {
    campGroup: 2,
    campLevel: 3,
    campFormation: 4,
    arenaFormation: 1,
  };
  const team = { battleTeam: { 0: 101 }, lordWeaponId: 7, petUId: "pet" };

  const { createTasksCampChallenge } = await loadModule(moduleUrl, {
    "./connectTask.js": connect,
    "../campChallenge.js": {
      async runCampChallenge(options) {
        calls.push("run");
        runs.push(options);
        if (fail) throw new Error("领取失败");
        return { attacks: 0, claimed: 1 };
      },
      async readCampFormation(_request, formation) {
        calls.push(`formation-${formation}`);
        return team;
      },
    },
    "../dailyTaskState.js": {
      isTaskBusinessError,
      async runWithDailyTaskLock(tokenId, work) {
        assert.equal(tokenId, id);
        calls.push("lock");
        return work();
      },
    },
  });
  const tasks = createTasksCampChallenge({
    selectedTokens: { value: [id] },
    tokens: { value: [{ id, name: "模拟账号" }] },
    currentRunningTokenId: { value: null },
    tokenStatus: { value: statuses },
    batchSettings: { commandDelay: 0, battleDelay: 0 },
    shouldStop,
    isRunning,
    loadSettings: () => settings,
    addLog() {},
    message: Object.fromEntries(
      ["info", "success", "error", "warning"].map((level) => [
        level,
        () => notices.push(level),
      ]),
    ),
    ensureConnection: async (tokenId, _retries, onChange, initializeBattle) => {
      battleInitializations.push(initializeBattle);
      assert.equal(tokenId, id);
      calls.push("connect");
      if (!shared) onChange(true);
    },
    releaseConnectionSlot: () => calls.push("release"),
    tokenStore: {
      getWebSocketStatus: () => "connected",
      closeWebSocketConnection: () => calls.push("close"),
      async sendMessageWithPromise(tokenId, cmd, params) {
        assert.equal(tokenId, id);
        calls.push(cmd);
        if (cmd === "role_getroleinfo") return { role: { levelId, level: 31 } };
        if (cmd === "club_attackmonster") {
          assert.equal(params.useItem, false);
          assert.equal(params.teamSetParams, team);
          if (petLimitReached)
            throw new Error("服务器错误: 1000020 - 今日胜场已满");
          if (stopAfterAttack) shouldStop.value = true;
        }
        return { battleData: { result: { isWin: true } } };
      },
    },
  });
  return {
    tasks,
    runs,
    calls,
    notices,
    battleInitializations,
    isRunning,
    status: () => statuses[id],
  };
}

test("batch member challenges use the account's filters and claim through the same run", async () => {
  const f = await fixture();
  await f.tasks.batchCampChallenge();
  assert.equal(f.runs.length, 1);
  const [run] = f.runs;
  assert.equal(run.settings.campGroup, 2);
  assert.equal(run.settings.campLevel, 3);
  assert.equal(run.settings.campFormation, 4);
  assert.equal(run.maxAttacks, 3);
  assert.equal(run.shuffleTargets, true);
  assert.ok(!run.rewardsOnly);
  assert.deepEqual(
    f.calls.filter((c) => c === "connect" || c === "close" || c === "release"),
    ["connect", "close", "release"],
  );
  assert.equal(f.status(), "completed");
});

test("reward-only failures preserve an existing connection and report failure", async () => {
  const f = await fixture({ shared: true, fail: true });
  await f.tasks.batchCampClaimTasks();
  assert.deepEqual(f.battleInitializations, [false]);
  assert.equal(f.runs.length, 1);
  assert.equal(f.runs[0].rewardsOnly, true);
  assert.ok(!f.calls.includes("close"));
  assert.ok(!f.calls.includes("release"));
  assert.ok(!f.notices.includes("success"));
  assert.equal(f.status(), "failed");
  assert.equal(f.isRunning.value, false);
});

test("pet rounds attack three times and then claim within one connection", async () => {
  const f = await fixture();
  await f.tasks.batchCampChallengePet();
  assert.deepEqual(
    f.calls.filter((c) =>
      ["connect", "club_attackmonster", "run", "close", "release"].includes(c),
    ),
    [
      "connect",
      "club_attackmonster",
      "club_attackmonster",
      "club_attackmonster",
      "run",
      "close",
      "release",
    ],
  );
  assert.equal(f.runs[0].rewardsOnly, true);
  assert.equal(f.status(), "completed");
});

test("pet challenge limits still allow outstanding rewards to be claimed", async () => {
  const f = await fixture({ petLimitReached: true });
  await f.tasks.batchCampChallengePet();
  assert.equal(f.calls.filter((c) => c === "club_attackmonster").length, 1);
  assert.equal(f.runs.length, 1);
  assert.equal(f.runs[0].rewardsOnly, true);
  assert.ok(!f.notices.includes("success"));
});

test("stopping during the first pet attack prevents later rounds and reward commands", async () => {
  const f = await fixture({ stopAfterAttack: true });
  await f.tasks.batchCampChallengePet();
  assert.equal(f.calls.filter((c) => c === "club_attackmonster").length, 1);
  assert.equal(f.runs.length, 0);
  assert.ok(!f.notices.includes("success"));
  assert.equal(f.status(), "stopped");
  assert.equal(f.isRunning.value, false);
});

test("营地三种入口未到主线201关均不初始化战斗、换阵或领奖", async () => {
  for (const key of [
    "batchCampChallenge",
    "batchCampChallengePet",
    "batchCampClaimTasks",
  ]) {
    const f = await fixture({ levelId: 200 });
    await f.tasks[key]();
    assert.equal(f.status(), "skipped");
    assert.deepEqual(f.battleInitializations, [false]);
    assert.deepEqual(f.calls, [
      "lock",
      "connect",
      "role_getroleinfo",
      "close",
      "release",
    ]);
  }
});
