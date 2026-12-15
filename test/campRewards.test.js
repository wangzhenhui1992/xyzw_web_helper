import assert from "node:assert/strict";
import test from "node:test";
import { claimCampLevelRewards } from "../src/utils/campRewards.js";

test("声望奖励只领取已解锁档位，使用服务器最新领奖记录", async () => {
  const calls = [];
  const send = async (...args) => {
    calls.push(args);
    return { siege: { levelReward: { 2: true, 3: true } } };
  };
  assert.equal(await claimCampLevelRewards(send, {}), 0);
  assert.equal(await claimCampLevelRewards(send, { level: 0 }), 0);
  assert.equal(
    await claimCampLevelRewards(send, { level: 3, levelReward: { 1: true } }),
    2,
  );
  assert.equal(
    await claimCampLevelRewards(send, {
      level: 3,
      levelReward: { 1: true, 2: true, 3: true },
    }),
    0,
  );
  assert.deepEqual(calls, [["club_claimlevelreward", {}]]);
});

test("声望等级超过最高奖励档时，领取记录中存在的键均视为已领", async () => {
  const levelReward = Object.fromEntries(
    Array.from({ length: 30 }, (_, index) => [index + 1, 0]),
  );
  assert.equal(
    await claimCampLevelRewards(assert.fail, { level: 31, levelReward }),
    0,
  );
});

test("部分声望奖励返回增量记录时，仅在已确认进度后继续领取", async () => {
  const calls = [];
  const responses = [
    {},
    { siege: { level: 3, levelReward: { 1: true, 2: true } } },
    { siege: { levelReward: { 3: true } } },
  ];
  const result = await claimCampLevelRewards(
    async (cmd) => {
      calls.push(cmd);
      return responses.shift();
    },
    { level: 3 },
  );
  assert.equal(result, 3);
  assert.deepEqual(calls, [
    "club_claimlevelreward",
    "club_getinfo",
    "club_claimlevelreward",
  ]);
  await assert.rejects(
    claimCampLevelRewards(async () => ({ siege: { levelReward: {} } }), {
      level: 2,
    }),
    /未确认声望奖励领取进度/,
  );
});

test("声望领取失败向调用方报告并允许下次按服务器状态重试", async () => {
  await assert.rejects(
    claimCampLevelRewards(
      async () => {
        throw new Error("请求超时");
      },
      { level: 1 },
    ),
    /请求超时/,
  );
});
