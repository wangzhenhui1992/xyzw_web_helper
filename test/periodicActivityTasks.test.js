import assert from "node:assert/strict";
import { test } from "node:test";
import { createPeriodicActivityTasks } from "../src/utils/periodicActivityTasks.js";

const NOW = Date.parse("2026-12-06T16:30:00Z");
const DAY = "261207";
const MONTH_START = Date.parse("2026-12-01T00:00:00+08:00") / 1000;

function configuration() {
  return {
    ConstantConf: { bossTowerCloseTime: 1771171199 },
    EvoTowerScheduleConf: {
      1: {
        evoTowerStart: NOW / 1000 - 86400,
        evoTowerEnd: NOW / 1000 + 86400,
      },
    },
    EvoTowerTaskConf: Object.fromEntries(
      [3, 6, 10, 5, 10, 10, 10, 10, 5].map((taskPara, index) => [
        index + 1,
        {
          Id: index + 1,
          evoTowerTaskType: index < 3 ? 1 : 2,
          taskPara,
        },
      ]),
    ),
  };
}

function tower() {
  return {
    taskMap: { [DAY]: {} },
    taskClaimMap: { [DAY]: {} },
    legionTaskMap: {},
    legionTaskClaimMap: {},
  };
}

function activity() {
  return {
    myArenaInfo: { num: 240, rounds: 1, complete: {}, openTime: MONTH_START },
    myMonthInfo: {
      2: { num: 320, rounds: 1, complete: {}, openTime: MONTH_START },
      3: { num: 80, rounds: 1, complete: {}, openTime: MONTH_START },
    },
  };
}

function fixture({
  config = configuration(),
  evo = tower(),
  act = activity(),
} = {}) {
  const calls = [];
  const ctx = {
    now: () => NOW,
    loadConfig: async () => config,
    async read(command, params) {
      calls.push({ kind: "read", command, params });
      return command === "activity_get"
        ? { activity: structuredClone(act) }
        : { evoTower: structuredClone(evo) };
    },
    async write(command, params) {
      calls.push({ kind: "write", command, params });
      if (command === "evotower_claimtask") {
        evo.taskClaimMap[DAY][params.taskId] = 1;
      } else if (command === "evotower_claimlegiontask") {
        evo.legionTaskClaimMap[params.taskId] = 1;
      } else {
        throw new Error(`Unexpected write ${command}`);
      }
      return {};
    },
  };
  return { ctx, calls, config, evo, act };
}

async function run(id, fixture) {
  return createPeriodicActivityTasks()
    .find((task) => task.id === id)
    .run(fixture.ctx);
}

test("怪异塔按上海日期领取日任务，军团任务使用独立命令并逐笔回读", async () => {
  const f = fixture();
  f.evo.taskMap[DAY] = { 1: 3, 2: 6, 3: 9 };
  f.evo.taskClaimMap[DAY] = { 2: 1 };
  f.evo.legionTaskMap = { 4: 5, 5: 9, 9: 5 };
  const response = await run("weird-tower-tasks", f);
  assert.equal(response.status, "completed");
  assert.equal(response.claimed, 3);
  assert.deepEqual(
    f.calls.map(({ command, params }) => [command, params]),
    [
      ["evotower_getinfo", {}],
      ["evotower_claimtask", { taskId: 1 }],
      ["evotower_getinfo", {}],
      ["evotower_claimlegiontask", { taskId: 4 }],
      ["evotower_getinfo", {}],
      ["evotower_claimlegiontask", { taskId: 9 }],
      ["evotower_getinfo", {}],
    ],
  );
  assert.equal((await run("weird-tower-tasks", f)).claimed, 0);
});

test("怪异塔奖励逐项依据对应进度，缺少当日记录不借用昨日进度", async () => {
  const f = fixture();
  f.evo.taskMap = { 261206: { 1: 10, 2: 10, 3: 10 } };
  const response = await run("weird-tower-tasks", f);
  assert.equal(response.status, "skipped");
  assert.equal(f.calls.length, 1);
});

test("怪异塔兼容服务端 Map，已领取的非零数值不再重复发送", async () => {
  const f = fixture();
  f.evo.taskMap = new Map([[DAY, new Map([[1, 3]])]]);
  f.evo.taskClaimMap = new Map([[DAY, new Map([[1, 1]])]]);
  f.evo.legionTaskMap = new Map([[4, 5]]);
  f.evo.legionTaskClaimMap = new Map([[4, 5]]);
  assert.equal((await run("weird-tower-tasks", f)).status, "skipped");
});

test("怪异塔缺少关键状态不等同于已完成", async () => {
  const f = fixture();
  delete f.evo.legionTaskClaimMap;
  const response = await run("weird-tower-tasks", f);
  assert.equal(response.status, "deferred");
  assert.equal(response.claimed, 0);
  assert.equal(f.calls.length, 1);
});

test("怪异塔异常领取标志不触发写操作", async () => {
  const f = fixture();
  f.evo.taskMap[DAY][1] = 3;
  f.evo.taskClaimMap[DAY][1] = "unknown";
  assert.equal((await run("weird-tower-tasks", f)).status, "deferred");
  assert.equal(f.calls.length, 1);
});

test("怪异塔领取响应成功但回读未变化时保留待核验，不继续领取", async () => {
  const f = fixture();
  f.evo.taskMap[DAY] = { 1: 3, 2: 6 };
  f.ctx.write = async () => ({});
  const response = await run("weird-tower-tasks", f);
  assert.equal(response.status, "deferred");
  assert.equal(response.claimed, 0);
  assert.match(response.reason, /任务 1/);
  assert.equal(f.calls.length, 2);
});

test("怪异塔后续领取或回读失败时保留此前已确认数量，不继续写入", async () => {
  for (const failAt of ["write", "readback"]) {
    const f = fixture();
    f.evo.taskMap[DAY] = { 1: 3, 2: 6, 3: 10 };
    const write = f.ctx.write;
    const read = f.ctx.read;
    let writes = 0;
    let reads = 0;
    f.ctx.write = async (...args) => {
      writes++;
      if (failAt === "write" && writes === 2) throw new Error("领取超时");
      return write(...args);
    };
    f.ctx.read = async (...args) => {
      reads++;
      if (failAt === "readback" && reads === 3) throw new Error("回读超时");
      return read(...args);
    };
    const response = await run("weird-tower-tasks", f);
    assert.equal(response.status, "deferred");
    assert.equal(response.claimed, 1);
    assert.match(response.reason, /超时/);
    assert.equal(writes, 2);
  }
});

test("怪异塔部分领取后停止仍向执行器传递中断及已确认数量", async () => {
  const f = fixture();
  f.evo.taskMap[DAY] = { 1: 3, 2: 6 };
  const write = f.ctx.write;
  const interruption = Object.assign(new Error("已停止"), {
    interrupted: true,
  });
  f.ctx.write = async (...args) => {
    if (args[1].taskId === 2) throw interruption;
    return write(...args);
  };
  await assert.rejects(run("weird-tower-tasks", f), (error) => {
    assert.equal(error, interruption);
    assert.equal(error.interrupted, true);
    assert.equal(error.claimed, 1);
    return true;
  });
});

test("怪异塔跨日后不再发送上一周期领取", async () => {
  const f = fixture();
  f.evo.taskMap[DAY][1] = 3;
  let times = 0;
  f.ctx.now = () => (times++ ? NOW + 86400000 : NOW);
  assert.equal((await run("weird-tower-tasks", f)).status, "deferred");
  assert.equal(f.calls.length, 1);
});

test("怪异塔未开放跳过，赛程或任务配置缺失则待核验", async () => {
  const closed = fixture();
  closed.config.EvoTowerScheduleConf[1].evoTowerEnd = NOW / 1000;
  assert.equal((await run("weird-tower-tasks", closed)).status, "skipped");
  assert.equal(closed.calls.length, 0);
  const missing = fixture();
  delete missing.config.EvoTowerScheduleConf;
  assert.equal((await run("weird-tower-tasks", missing)).status, "deferred");
  const incomplete = fixture();
  delete incomplete.config.EvoTowerTaskConf[9];
  assert.equal((await run("weird-tower-tasks", incomplete)).status, "deferred");
  assert.equal(incomplete.calls.length, 0);
});

test("咸王宝库遵守关闭配置；未核实选择条件时不发送领奖", async () => {
  const closed = fixture();
  assert.equal((await run("boss-tower-rewards", closed)).status, "skipped");
  const open = fixture();
  open.config.ConstantConf.bossTowerCloseTime = NOW / 1000 + 86400;
  assert.equal((await run("boss-tower-rewards", open)).status, "deferred");
  assert.equal(closed.calls.length + open.calls.length, 0);
});

test("月度核验只读且区分普通、高级与竞技目标，不伪造领奖", async () => {
  const f = fixture();
  const response = await run("monthly-progress", f);
  assert.equal(response.status, "completed");
  assert.equal(response.claimed, 0);
  assert.equal(response.details.automaticRewards, true);
  assert.equal(response.details.configSource, "config-ap-01298");
  assert.deepEqual(
    response.details.progress.map(({ type, target, reached, remaining }) => ({
      type,
      target,
      reached,
      remaining,
    })),
    [
      { type: 1, target: 240, reached: true, remaining: 0 },
      { type: 2, target: 320, reached: true, remaining: 0 },
      { type: 3, target: 160, reached: false, remaining: 80 },
    ],
  );
  assert.deepEqual(f.calls, [
    { kind: "read", command: "activity_get", params: {} },
  ]);
});

test("月度核验优先使用当前配置门槛", async () => {
  const f = fixture();
  f.config.MonthActivityConf = Object.fromEntries(
    [1, 2, 3].map((type) => [
      type,
      { id: type, monthActivityTaskType: type, limitMonth: 500 },
    ]),
  );
  const response = await run("monthly-progress", f);
  assert.equal(response.details.configSource, "game-config");
  assert.equal(response.details.progress[0].target, 500);
  assert.equal(response.details.progress[0].reached, false);
});

test("月度缺失或上月状态保持未知，完整配置缺行时不混用旧门槛", async () => {
  const f = fixture();
  delete f.act.myMonthInfo[3];
  f.act.myMonthInfo[2].openTime = MONTH_START - 86400;
  const response = await run("monthly-progress", f);
  assert.equal(response.status, "deferred");
  assert.equal(response.details.progress[1].reached, null);
  assert.equal(response.details.progress[2].reached, null);
  const incomplete = fixture();
  incomplete.config.MonthActivityConf = {
    1: { id: 1, monthActivityTaskType: 1, limitMonth: 60 },
  };
  assert.equal((await run("monthly-progress", incomplete)).status, "deferred");
});
