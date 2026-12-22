import assert from "node:assert/strict";
import { test } from "node:test";
import { runEvoTower } from "../src/tasks/evoTower.js";

const start = Date.parse("2026-12-25T12:00:00+08:00");
const end = Date.parse("2026-12-31T23:59:59+08:00");
function fixture() {
  const config = {
    ModuleConf: {
      10137: {
        condition: [
          { type: 1, value: 4001 },
          { type: 32, value: 0 },
        ],
      },
    },
    EvoTowerReward: Object.fromEntries(
      Array.from({ length: 100 }, (_, i) => [
        i + 1,
        { id: i + 1, towerReward: [{ type: 3, itemId: 37002, value: 40 }] },
      ]),
    ),
    EvoTowerScheduleConf: {
      20: {
        id: 20,
        evoTowerWhiteListStart: start / 1000 - 3600,
        evoTowerStart: start / 1000,
        evoTowerEnd: end / 1000,
        evoGachaEnd: end / 1000 + 36000,
      },
    },
  };
  const role = { roleId: 81, levelId: 4001 };
  const tower = { towerId: 23, rewardTowerId: 0, energy: 7 };
  const calls = [];
  const ctx = {
    role,
    config,
    claim: false,
    now: () => start,
    async read(cmd, params, guard) {
      guard();
      assert.equal(cmd, "evotower_getinfo");
      assert.deepEqual(params, {});
      calls.push(cmd);
      return { evoTower: structuredClone(tower) };
    },
    async write(cmd, params, guard) {
      guard();
      assert.equal(cmd, "evotower_claimreward");
      assert.deepEqual(params, {});
      calls.push(cmd);
      tower.rewardTowerId++;
      return {};
    },
  };
  return { ctx, tower, calls, config };
}

test("怪异咸将塔同步只读，进度按层、待领奖按章", async () => {
  const { ctx, calls } = fixture();
  const res = await runEvoTower(ctx);
  assert.equal(res.until, end);
  assert.deepEqual(res.tower, {
    cleared: 23,
    pending: 2,
    energy: 7,
    total: 1000,
  });
  assert.deepEqual(calls, ["evotower_getinfo"]);
});

test("怪异塔无鱼干、已通顶仍能逐章领取并回读，不能因成功回执继续领奖", async () => {
  const { ctx, tower, calls } = fixture();
  Object.assign(tower, {
    towerId: 1000,
    rewardTowerId: 98,
    energy: 0,
    scheduleId: 20,
    roleId: 81,
  });
  ctx.claim = true;
  const res = await runEvoTower(ctx);
  assert.equal(res.status, "completed");
  assert.deepEqual(res.tower, {
    cleared: 1000,
    pending: 0,
    energy: 0,
    total: 1000,
  });
  assert.deepEqual(calls, [
    "evotower_getinfo",
    "evotower_claimreward",
    "evotower_getinfo",
    "evotower_claimreward",
    "evotower_getinfo",
  ]);
  tower.rewardTowerId = 98;
  let writes = 0;
  ctx.write = async () => {
    writes++;
    return { evoTower: { rewardTowerId: 99 } };
  };
  assert.equal((await runEvoTower(ctx)).status, "deferred");
  assert.equal(writes, 1);
});

test("怪异塔使用公开挑战时段，寻宝期和白名单不构成授权，重叠赛程或等级不足均不发请求", async () => {
  const { ctx, config, calls } = fixture();
  ctx.claim = true;
  for (const t of [start - 1, end, end + 1000]) {
    ctx.now = () => t;
    assert.equal((await runEvoTower(ctx)).status, "skipped");
  }
  ctx.now = () => start;
  ctx.role.levelId = 4000;
  assert.equal((await runEvoTower(ctx)).status, "skipped");
  ctx.role.levelId = 4001;
  config.EvoTowerScheduleConf[21] = {
    ...config.EvoTowerScheduleConf[20],
    id: 21,
  };
  assert.equal((await runEvoTower(ctx)).status, "deferred");
  delete config.EvoTowerScheduleConf;
  assert.equal((await runEvoTower(ctx)).status, "deferred");
  assert.deepEqual(calls, []);
});

test("怪异塔拒绝异常或其他角色、期次的状态，领取时赛期过期立即停止", async () => {
  for (const patch of [
    { rewardTowerId: 3 },
    { towerId: 1001 },
    { energy: undefined },
    { energy: -1 },
    { scheduleId: 19 },
    { roleId: 82 },
  ]) {
    const { ctx, tower, calls } = fixture();
    Object.assign(tower, patch);
    ctx.claim = true;
    assert.equal((await runEvoTower(ctx)).status, "deferred");
    assert.deepEqual(calls, ["evotower_getinfo"]);
  }
  const { ctx, calls } = fixture();
  ctx.claim = true;
  let time = start;
  ctx.now = () => time;
  const write = ctx.write;
  ctx.write = async (...args) => {
    time = end;
    return write(...args);
  };
  assert.equal((await runEvoTower(ctx)).status, "deferred");
  assert.deepEqual(calls, ["evotower_getinfo"]);
  ctx.now = () => start;
  ctx.write = async () => {
    throw new Error("connection failed");
  };
  await assert.rejects(runEvoTower(ctx), /connection failed/);
});

test("怪异塔没有待领的章节时不开战、不重复领奖，超出自然恢复上限仍显示实际鱼干", async () => {
  const { ctx, tower, calls } = fixture();
  tower.rewardTowerId = 2;
  tower.energy = 13;
  ctx.claim = true;
  const result = await runEvoTower(ctx);
  assert.equal(result.status, "skipped");
  assert.equal(result.tower.energy, 13);
  assert.deepEqual(calls, ["evotower_getinfo"]);
});

test("变异塔缺少配置、缺少主线关卡或回读时角色、层数发生变化都停止", async () => {
  for (const change of [
    (f) => {
      delete f.config.ModuleConf;
    },
    (f) => {
      delete f.ctx.role.levelId;
    },
    (f) => {
      delete f.config.EvoTowerReward[2];
    },
    (f) => {
      f.config.ModuleConf[10137].condition[1].value = 1;
    },
  ]) {
    const f = fixture();
    f.ctx.claim = true;
    change(f);
    assert.equal((await runEvoTower(f.ctx)).status, "deferred");
    assert.deepEqual(f.calls, []);
  }
  for (const patch of [
    { roleId: 99 },
    { towerId: 24 },
    { scheduleId: 21 },
    { rewardTowerId: 2 },
  ]) {
    const { ctx, tower, calls } = fixture();
    ctx.claim = true;
    const write = ctx.write;
    ctx.write = async (...args) => {
      const res = await write(...args);
      Object.assign(tower, patch);
      return res;
    };
    assert.equal((await runEvoTower(ctx)).status, "deferred");
    assert.deepEqual(calls, [
      "evotower_getinfo",
      "evotower_claimreward",
      "evotower_getinfo",
    ]);
  }
});
