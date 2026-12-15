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

test("the active pass supplies the IDs for goods and sign-in, and a draw unlocks a second task claim", async () => {
  let actId;
  let probes = 0;
  let drew = false;
  let hasPassReward = false;
  const calls = [];
  const options = createOptions(async (tokenId, command, params) => {
    calls.push({ tokenId, command, params });
    switch (command) {
      case "activity_warorderget":
        if (++probes === 1) return {};
        actId ??= params.actId;
        if (params.actId !== actId) return {};
        return warOrder(actId, {
          complete: { 101: 1, 102: drew ? 1 : 0, 103: 1 },
          taskClaimed: { 101: drew, 103: true },
        });
      case "activity_warordertaskclaim":
        hasPassReward = true;
        return reward;
      case "activity_warorderrewardclaim":
        if (!hasPassReward) return {};
        hasPassReward = false;
        return reward;
      case "activity_lottery":
        drew = true;
        return reward;
      case "activity_claimsignreward":
        return params.patchDay === 1 ? reward : {};
      default:
        return {};
    }
  });

  const result = await runTreasureHunt(options);
  assert.deepEqual(result, {
    taskRewards: 2,
    passRewards: 2,
    signDays: 1,
    draws: 1,
  });
  assert.ok(calls.every(({ tokenId }) => tokenId === options.tokenId));
  const paramsFor = (command) =>
    calls.filter((call) => call.command === command).map((call) => call.params);
  assert.deepEqual(paramsFor("activity_warordertaskclaim"), [
    { actId, missionId: 101 },
    { actId, missionId: 102 },
  ]);
  const eventDate = String(actId).slice(0, 6);
  assert.deepEqual(paramsFor("activity_commonbuygoods"), [
    { goodsId: Number(`${eventDate}41`) },
  ]);
  assert.deepEqual(paramsFor("activity_lottery"), [{ times: 1 }]);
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

test("stopping during the free goods request suppresses the draw and all later requests", async () => {
  const commands = [];
  let stopped = false;
  const options = createOptions(async (_tokenId, command, params) => {
    commands.push(command);
    if (command === "activity_warorderget") return warOrder(params.actId, {});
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
  const accountIds = ["already-connected", "batch-connected"];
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
      async sendMessageWithPromise(_id, command, params) {
        if (command === "activity_warorderget")
          return warOrder(params.actId, {});
        return {};
      },
    },
  });
  await batchXuanwuBlessing();
  assert.deepEqual(tokenStatus.value, {
    "already-connected": "completed",
    "batch-connected": "completed",
  });
  assert.deepEqual(closed, ["batch-connected"]);
  assert.equal(released, 1);
});
