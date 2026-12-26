import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import process from "node:process";
import test from "node:test";
import { runInNewContext } from "node:vm";
import {
  calculateNextExecutionTime,
  calculateNextRuns,
  matchesCronExpression,
  matchesScheduledTask,
  validateCronExpression,
} from "../src/utils/batch/cronUtils.js";
import {
  costKeys,
  dailyCosts,
  freeSettings,
} from "../src/utils/batch/runScope.js";

const daily = (runTime) => ({ runType: "daily", runTime });
const cron = (cronExpression) => ({ runType: "cron", cronExpression });

test("日计划和 Cron 在不同时区只命中同一北京时间槽位，预览、倒计时和触发一致", () => {
  const original = process.env.TZ;
  try {
    for (const tz of [
      "Asia/Shanghai",
      "UTC",
      "America/New_York",
      "Asia/Kathmandu",
    ]) {
      process.env.TZ = tz;
      const start = new Date("2026-12-25T07:59:59+08:00");
      const due = new Date("2026-12-25T00:00:00Z");
      for (const task of [daily("08:00"), cron("0 8 * * *")]) {
        assert.equal(matchesScheduledTask(task, start), false);
        assert.equal(matchesScheduledTask(task, due), true);
        assert.equal(
          matchesScheduledTask(task, new Date("2026-12-25T08:00:00Z")),
          false,
        );
        assert.equal(
          calculateNextExecutionTime(task, start).getTime(),
          due.getTime(),
        );
        assert.equal(
          calculateNextExecutionTime(task, due).getTime(),
          due.getTime() + 86400000,
        );
      }
      assert.deepEqual(calculateNextRuns("0", "8", "*", "*", "*", 2, start), [
        "2026-12-25 08:00:00",
        "2026-12-26 08:00:00",
      ]);
      // The browser changes clocks overnight. The game day stays 24 hours.
      const dst = new Date("2026-03-08T02:30:00+08:00");
      assert.equal(
        calculateNextExecutionTime(daily("02:30"), dst).getTime(),
        dst.getTime() + 86400000,
      );
    }
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});

test("北京时间跨年、周日、闰日和复合 Cron 的预览与实际执行使用同一日期规则", () => {
  for (const [expression, expected] of [
    ["0 0 1 1 *", "2027-01-01 00:00:00"],
    ["0 9 * * 7", "2027-01-03 09:00:00"],
    ["0 9 ? * 0,2", "2027-01-03 09:00:00"],
    ["0 9 * * 7#2", "2027-01-10 09:00:00"],
    ["0 9 ? 1 5L", "2027-01-29 09:00:00"],
    ["0 9 L 1 *", "2027-01-31 09:00:00"],
    ["0 9 2W,15W 1 *", "2027-01-01 09:00:00"],
    ["0 9 29 2 *", "2028-02-29 09:00:00"],
    ["35,*/15 8-9 12 * 1", "2027-01-04 08:00:00"],
  ]) {
    const before = new Date("2026-12-31T23:59:50+08:00");
    const task = cron(expression);
    const next = calculateNextExecutionTime(task, before);
    assert.equal(
      next.toISOString(),
      new Date(`${expected.replace(" ", "T")}+08:00`).toISOString(),
      expression,
    );
    assert.equal(matchesCronExpression(expression, next), true);
    assert.deepEqual(calculateNextRuns(...expression.split(" "), 1, before), [
      expected,
    ]);
  }
});

test("旧计划中的无效时间、非法步长或超大范围不会触发或阻塞页面", () => {
  for (const expression of [
    "*/0 * * * *",
    "0 0 1-999999999 * *",
    "3.5 * * * *",
    "0 1 ? ? 5",
    "?? * * * *",
    "0 * * * * *",
  ]) {
    assert.equal(validateCronExpression(expression).valid, false);
    assert.equal(matchesCronExpression(expression), false);
    assert.equal(calculateNextExecutionTime(cron(expression)), null);
  }
  assert.equal(calculateNextExecutionTime(daily("24:00")), null);
  assert.equal(calculateNextExecutionTime(cron("0 1 31 2 *")), null);
});

function scheduler() {
  const src = readFileSync(
    new URL("../src/views/BatchDailyTasks.vue", import.meta.url),
    "utf8",
  );
  const block = (a, b) =>
    src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a)));
  const tasks = [];
  const runs = [];
  const errors = [];
  function capturePlan(task) {
    return {
      task,
      roles: [
        {
          id: "a",
          settings: { openBox: true, payRecruit: true, bossTimes: 5 },
        },
      ],
      steps: task.selectedTasks,
      towerLimit: 3,
      batch: { defaultBoxType: 2001, boxCount: 10 },
    };
  }
  const api = runInNewContext(
    `${block("function scopeOf", "function capturePlan") + block("async function executeScheduledTask", "// 注: boxTypeOptions")};({scopeOf,needsScheduleReview,executeScheduledTask})`,
    {
      capturePlan,
      costKeys,
      dailyCosts,
      freeSettings,
      executingTaskIds: { value: [] },
      scheduledTasks: { value: tasks },
      dispatchPlan: (p) => runs.push(p),
      planError: (e) => errors.push(e.message),
    },
  );
  const task = { id: 1, ...daily("08:00"), selectedTasks: [] };
  tasks.push(task);
  return {
    task,
    runs,
    errors,
    execute: () => api.executeScheduledTask(task),
    review: () => api.needsScheduleReview(task),
    approve: () => {
      task.approved = api.scopeOf(capturePlan(task));
    },
  };
}

test("未确认的旧耗材计划不能自动执行，免费日常仍会以无消耗设置运行", async () => {
  const s = scheduler();
  for (const key of [
    "batchOpenBox",
    "batchOpenBoxByPoints",
    "batchTopUpFish",
    "batchTopUpArena",
    "batchRecruit",
    "batchLegacyGiftSendEnhanced",
    "climbWeirdTower",
    "store_purchase",
  ]) {
    s.task.selectedTasks = ["startBatch", key];
    assert.equal(s.review(), true);
    await s.execute();
    assert.match(s.errors.at(-1), /请编辑并重新确认/);
    assert.equal(s.runs.length, 0);
  }
  s.task.selectedTasks = ["startBatch", "batchClaimWeeklyRewards"];
  assert.equal(s.review(), false);
  await s.execute();
  assert.equal(s.runs.length, 1);
  assert.deepEqual(dailyCosts(s.runs[0].roles[0].settings), []);
});

test("自动耗材授权绑定北京时间和执行频率，单纯改时间或切换 Cron 均需再确认", async () => {
  for (const key of ["batchOpenBox", "startBatch"]) {
    const s = scheduler();
    s.task.selectedTasks = [key];
    s.approve();
    delete s.task.approved.schedule;
    assert.equal(s.review(), true);
    await s.execute();
    assert.equal(s.runs.length, 0);
    s.approve();
    assert.equal(s.review(), false);
    await s.execute();
    assert.equal(s.runs.length, 1);
    s.task.runTime = "08:35";
    assert.equal(s.review(), true);
    await s.execute();
    Object.assign(s.task, cron("* * * * *"));
    assert.equal(s.review(), true);
    await s.execute();
    assert.equal(s.runs.length, 1);
    s.approve();
    await s.execute();
    assert.equal(s.runs.length, 2);
  }
});
