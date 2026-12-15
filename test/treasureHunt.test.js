import assert from "node:assert/strict";
import { test } from "node:test";
import { createTasksXuanwuBlessing } from "../src/utils/batch/tasksXuanwuBlessing.js";
import { runTreasureHunt } from "../src/utils/treasureHunt.js";

function createOptions(sendMessageWithPromise) {
  return {
    tokenId: "test-account",
    tokenName: "测试账号",
    tokenStore: { sendMessageWithPromise },
    shouldStop: () => false,
    log: () => {},
    commandDelay: 0,
  };
}

const warOrder = (actId, info) => ({
  activity: { warOrderActivityInfo: { [actId]: info } },
});
const reward = { reward: [{ type: 2, value: 5 }] };
const dragonPassId = 2612111;
const dailyMissionId = 261211105;

test.beforeEach((t) => {
  t.mock.timers.enable({
    apis: ["Date"],
    now: new Date("2026-12-15T07:00:00Z"),
  });
});

test("ten draws from zero unlock a second task claim in the active pass", async () => {
  const actId = dragonPassId;
  let dailyDraws = 0;
  let hasPassReward = false;
  const claimed = { 103: true };
  const claimedMissions = [];
  const calls = [];
  const options = createOptions(async (tokenId, command, params) => {
    calls.push({ tokenId, command, params });
    switch (command) {
      case "activity_warorderget":
        if (params.actId !== actId) return {};
        return warOrder(actId, {
          dailyTime: Date.now() / 1000,
          complete: { 101: 1, [dailyMissionId]: dailyDraws, 103: 1 },
          taskClaimed: { ...claimed },
        });
      case "activity_warordertaskclaim":
        if (params.actId !== actId || claimed[params.missionId]) return {};
        if (params.missionId === dailyMissionId && dailyDraws < 10) return {};
        claimed[params.missionId] = true;
        claimedMissions.push(params.missionId);
        hasPassReward = true;
        return {
          ...warOrder(actId, { taskClaimed: { ...claimed } }),
          ...reward,
        };
      case "activity_warorderrewardclaim":
        if (!hasPassReward) return {};
        hasPassReward = false;
        return reward;
      case "activity_lottery":
        dailyDraws += params.times;
        return reward;
      case "activity_claimsignreward":
        return params.patchDay === 1 ? reward : {};
      default:
        return {};
    }
  });

  const result = await runTreasureHunt(options);
  assert.equal(result.taskRewards, 2);
  assert.equal(result.passRewards, 2);
  assert.equal(result.signDays, 1);
  assert.equal(result.draws, 10);
  assert.equal(result.dailyDraws, 10);
  assert.ok(calls.every(({ tokenId }) => tokenId === options.tokenId));
  const paramsFor = (command) =>
    calls.filter((call) => call.command === command).map((call) => call.params);
  assert.deepEqual(claimedMissions, [101, dailyMissionId]);
  const eventDate = String(actId).slice(0, 6);
  assert.deepEqual(paramsFor("activity_commonbuygoods"), [
    { goodsId: Number(`${eventDate}41`) },
  ]);
  assert.equal(
    paramsFor("activity_lottery").reduce((sum, { times }) => sum + times, 0),
    10,
  );
  assert.deepEqual(
    paramsFor("activity_claimsignreward"),
    Array.from({ length: 7 }, (_, patchDay) => ({
      activityId: Number(`${eventDate}5`),
      patchDay,
    })),
  );
});

test("a missing pass produces only read requests", async () => {
  const commands = [];
  const options = createOptions(async (_tokenId, command) => {
    commands.push(command);
    return {};
  });
  await assert.rejects(runTreasureHunt(options), /未找到/);
  assert.ok(commands.length > 0);
  assert.ok(commands.every((command) => command === "activity_warorderget"));
});

function createDrawFixture({
  startingCount,
  failOnAttempt,
  stale,
  claimed,
  dailyTime = Date.now() / 1000,
}) {
  let serverCount = startingCount;
  const attempts = [];
  const options = createOptions(async (_id, command, params) => {
    if (command === "activity_warorderget" && params.actId === dragonPassId) {
      const complete =
        serverCount === undefined
          ? undefined
          : { [dailyMissionId]: serverCount };
      return warOrder(dragonPassId, {
        complete,
        dailyTime,
        taskClaimed: claimed ? { [dailyMissionId]: true } : {},
      });
    }
    if (command === "activity_lottery") {
      attempts.push(params.times);
      if (attempts.length === failOnAttempt) throw new Error("寻宝券不足");
      if (!stale) serverCount += params.times;
      return reward;
    }
    return {};
  });
  return { options, attempts };
}

test("a role with seven draws tops up to ten, and a second run draws nothing", async () => {
  const { options, attempts } = createDrawFixture({ startingCount: 7 });
  const first = await runTreasureHunt(options);
  assert.equal(first.dailyDraws, 10);
  assert.equal(first.draws, 3);
  assert.equal(
    attempts.reduce((sum, times) => sum + times, 0),
    3,
  );

  const afterFirst = [...attempts];
  const again = await runTreasureHunt(options);
  assert.equal(again.dailyDraws, 10);
  assert.equal(again.draws, 0);
  assert.deepEqual(attempts, afterFirst);
});

test("a rejected draw ends the run after the confirmed successes", async () => {
  const { options, attempts } = createDrawFixture({
    startingCount: 7,
    failOnAttempt: 2,
  });
  const result = await runTreasureHunt(options);
  assert.deepEqual(attempts, [1, 1]);
  assert.equal(result.draws, 1);
  assert.equal(result.dailyDraws, 8);
  assert.ok(result.drawNote);
});

test("missing daily progress cannot trigger a draw", async () => {
  const { options, attempts } = createDrawFixture({});
  const result = await runTreasureHunt(options);
  assert.deepEqual(attempts, []);
  assert.equal(result.draws, 0);
  assert.equal(result.dailyDraws, null);
  assert.ok(result.drawNote);
});

test("the claimed daily task proves completion even without a remaining progress entry", async () => {
  const { options, attempts } = createDrawFixture({ claimed: true });
  const result = await runTreasureHunt(options);
  assert.equal(result.dailyDraws, 10);
  assert.equal(result.draws, 0);
  assert.deepEqual(attempts, []);
});

test("an unknown task day cannot trigger a draw, even with a readable count", async () => {
  const { options, attempts } = createDrawFixture({
    startingCount: 0,
    dailyTime: null,
  });
  const result = await runTreasureHunt(options);
  assert.deepEqual(attempts, []);
  assert.equal(result.dailyDraws, null);
});

for (const [name, initial] of [
  [
    "a completed and claimed task from the previous day",
    {
      dailyTime: Date.parse("2026-12-14T07:00:00Z") / 1000,
      complete: { [dailyMissionId]: 10 },
      taskClaimed: { [dailyMissionId]: true },
    },
  ],
  [
    "a new mission with an empty progress map",
    { dailyTime: 0, complete: {}, taskClaimed: {} },
  ],
  [
    "today's progress map without the draw mission",
    {
      dailyTime: Date.parse("2026-12-15T07:00:00Z") / 1000,
      complete: { 101: 1 },
      taskClaimed: { 101: true },
    },
  ],
]) {
  test(`${name} starts today's draws at zero`, async () => {
    let todayDraws = 0;
    const options = createOptions(async (_id, command, params) => {
      if (command === "activity_warorderget" && params.actId === dragonPassId) {
        const progress =
          todayDraws === 0
            ? initial
            : {
                dailyTime: Date.now() / 1000,
                complete: { [dailyMissionId]: todayDraws },
                taskClaimed: {},
              };
        return warOrder(dragonPassId, progress);
      }
      if (command === "activity_lottery") {
        todayDraws += params.times;
        return reward;
      }
      return {};
    });
    const result = await runTreasureHunt(options);
    assert.equal(todayDraws, 10);
    assert.equal(result.dailyDraws, 10);
    assert.equal(result.draws, 10);
  });
}

test("a successful draw response with stale progress is not counted or retried", async () => {
  const { options, attempts } = createDrawFixture({
    startingCount: 7,
    stale: true,
  });
  const result = await runTreasureHunt(options);
  assert.deepEqual(attempts, [1]);
  assert.equal(result.draws, 0);
  assert.ok(result.drawNote);
});

test("stopping during the free goods request suppresses the draw and all later requests", async () => {
  const commands = [];
  let stopped = false;
  const options = createOptions(async (_tokenId, command, params) => {
    commands.push(command);
    if (command === "activity_warorderget" && params.actId === dragonPassId)
      return warOrder(dragonPassId, {});
    if (command === "activity_commonbuygoods") stopped = true;
    return {};
  });
  options.shouldStop = () => stopped;
  await assert.rejects(runTreasureHunt(options), { interrupted: true });
  assert.equal(commands.at(-1), "activity_commonbuygoods");
});

test("a concurrent run on the same account sends no requests and the account can run again afterwards", async () => {
  const pending = Promise.withResolvers();
  const firstRequest = Promise.withResolvers();
  const options = createOptions(async () => {
    firstRequest.resolve();
    return pending.promise;
  });
  const first = runTreasureHunt(options);
  await firstRequest.promise;
  let otherRequests = 0;
  const other = createOptions(async () => {
    otherRequests++;
    return {};
  });
  try {
    await assert.rejects(runTreasureHunt(other), /正在执行/);
    assert.equal(otherRequests, 0);
  } finally {
    pending.resolve({});
    await assert.rejects(first, /未找到/);
  }
  await assert.rejects(runTreasureHunt(other), /未找到/);
  assert.ok(otherRequests > 0);
});

test("batch treasure hunts leave the Game Features connection open and release their own connection", async () => {
  const closed = [];
  let released = 0;
  const tokenStatus = { value: {} };
  const accountIds = [
    "already-connected",
    "batch-connected",
    "unknown-progress",
  ];
  const { batchXuanwuBlessing } = createTasksXuanwuBlessing({
    selectedTokens: { value: accountIds },
    tokens: { value: accountIds.map((id) => ({ id, name: id })) },
    tokenStatus,
    isRunning: { value: false },
    shouldStop: { value: false },
    currentRunningTokenId: { value: null },
    delayConfig: { command: 0 },
    addLog() {},
    message: { success() {} },
    ensureConnection(id, _retries, onSlotChange) {
      if (id === "batch-connected") onSlotChange(true);
    },
    releaseConnectionSlot() {
      released++;
    },
    tokenStore: {
      closeWebSocketConnection(id) {
        closed.push(id);
      },
      async sendMessageWithPromise(id, command, params) {
        if (command === "activity_warorderget" && params.actId === dragonPassId)
          return warOrder(dragonPassId, {
            dailyTime: Date.now() / 1000,
            complete:
              id === "unknown-progress" ? undefined : { [dailyMissionId]: 10 },
          });
        return {};
      },
    },
  });
  await batchXuanwuBlessing();
  assert.deepEqual(tokenStatus.value, {
    "already-connected": "completed",
    "batch-connected": "completed",
    "unknown-progress": "pending",
  });
  assert.deepEqual(closed, ["batch-connected"]);
  assert.equal(released, 1);
});
