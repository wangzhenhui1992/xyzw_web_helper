import assert from "node:assert/strict";
import { test } from "node:test";
import { loadModule } from "./helpers/loadModule.js";

const completeSummary = () => ({
  completed: 1,
  skipped: 0,
  deferred: 0,
  failed: 0,
  stopped: false,
  incomplete: 0,
  results: [{ id: "fixture-reward", status: "completed" }],
});

async function fixture({ run, connect, selected = ["a", "b"] } = {}) {
  const calls = {
    runs: [],
    connections: [],
    closed: [],
    released: 0,
    logs: [],
  };
  const deps = {
    selectedTokens: { value: selected },
    tokens: {
      value: [
        { id: "a", name: "角色甲" },
        { id: "b", name: "角色乙" },
        { id: "c", name: "角色丙" },
      ],
    },
    tokenStatus: { value: {} },
    isRunning: { value: false },
    shouldStop: { value: false },
    currentRunningTokenId: { value: null },
    batchSettings: { commandDelay: 12 },
    tokenStore: {
      closeWebSocketConnection: (id) => calls.closed.push(id),
      sendMessageWithPromise() {
        throw new Error("批量适配不得直接发送游戏命令");
      },
    },
    async ensureConnection(id, retries, onSlotChange, initializeBattle) {
      calls.connections.push({ id, retries, initializeBattle });
      await connect?.(id, onSlotChange, deps);
    },
    releaseConnectionSlot: () => calls.released++,
    addLog: (entry) => calls.logs.push(entry),
    message: { warning() {}, success() {}, info() {} },
  };
  const { createTasksPeriodic } = await loadModule(
    new URL("../src/utils/batch/tasksPeriodic.js", import.meta.url),
    {
      "@/utils/periodicTaskRunner": {
        PeriodicTaskRunner: class {
          constructor(store, options) {
            assert.equal(store, deps.tokenStore);
            assert.equal(options.commandDelay, 12);
          }

          async run(id, callbacks, options) {
            calls.runs.push({ id, group: options.group });
            assert.equal(deps.currentRunningTokenId.value, id);
            assert.equal(callbacks.shouldStop(), deps.shouldStop.value);
            callbacks.onLog({ message: "领取测试奖励", type: "info" });
            callbacks.onProgress(100);
            return (await run?.(id, callbacks, deps)) || completeSummary();
          }
        },
      },
    },
  );
  return { deps, calls, tasks: createTasksPeriodic(deps) };
}

for (const [method, group] of [
  ["batchClaimWeeklyRewards", "weekly"],
  ["batchClaimActivityRewards", "rewards"],
  ["batchCheckMonthlyProgress", "monthly"],
]) {
  test(`${method} passes its group and requests a connection without battle initialization`, async () => {
    const f = await fixture({ selected: ["a"] });
    const result = await f.tasks[method]();
    assert.equal(result.group, group);
    assert.deepEqual(f.calls.runs, [{ id: "a", group }]);
    assert.deepEqual(f.calls.connections, [
      { id: "a", retries: 2, initializeBattle: false },
    ]);
    assert.equal(result.results[0].status, "completed");
    assert.equal(result.results[0].summary.results[0].id, "fixture-reward");
    assert.equal(f.deps.isRunning.value, false);
    assert.equal(f.deps.currentRunningTokenId.value, null);
  });
}

test("monthly checks log each visible progress result and retain the original summary", async () => {
  const monthly = {
    id: "monthly-progress",
    status: "deferred",
    reason: "部分月度进度或周期信息缺失，请刷新后核验",
    details: {
      progress: [
        {
          name: "竞技场",
          num: 240,
          target: 240,
          remaining: 0,
          reached: true,
          rounds: 1,
        },
        {
          name: "普通捕获",
          num: 80,
          target: 320,
          remaining: 240,
          reached: false,
          rounds: 0,
        },
        {
          name: "高级捕获",
          num: null,
          target: null,
          remaining: null,
          reached: null,
          rounds: null,
        },
      ],
    },
  };
  const summary = {
    ...completeSummary(),
    completed: 0,
    deferred: 1,
    incomplete: 1,
    results: [monthly],
  };
  const f = await fixture({
    selected: ["a"],
    run(id, callbacks) {
      callbacks.onTaskResult({ id: "weekly-points", details: monthly.details });
      callbacks.onTaskResult(monthly);
      return summary;
    },
  });
  const result = await f.tasks.batchCheckMonthlyProgress();
  assert.equal(result.results[0].summary, summary);
  const logs = f.calls.logs.filter((entry) =>
    /月度(?:竞技场|普通捕获|高级捕获)/.test(entry.message),
  );
  assert.equal(logs.length, 3);
  assert.ok(
    logs.every(
      (entry) => entry.tokenId === "a" && entry.tokenName === "角色甲",
    ),
  );
  assert.match(logs[0].message, /竞技场.*240.*240.*剩余 0.*轮数 1/);
  assert.match(logs[1].message, /普通捕获.*80.*320.*剩余 240.*轮数 0/);
  assert.match(
    logs[2].message,
    /高级捕获.*未知.*未知.*剩余 未知.*待确认.*周期信息缺失/,
  );
  assert.equal(logs[0].type, "info");
  assert.equal(logs[1].type, "info");
  assert.equal(logs[2].type, "warning");
  assert.doesNotMatch(logs[2].message, /轮数|已到账|已领取/);
});

test("batch snapshots and deduplicates selected accounts before asynchronous work", async () => {
  const f = await fixture({
    selected: ["a", "a", "b"],
    run(id, callbacks, deps) {
      if (id === "a") {
        deps.selectedTokens.value.splice(0, 3, "c");
        deps.tokens.value.find((token) => token.id === "b").name =
          "修改后的名称";
      }
    },
  });
  const result = await f.tasks.batchClaimWeeklyRewards();
  assert.deepEqual(
    f.calls.runs.map((call) => call.id),
    ["a", "b"],
  );
  assert.equal(result.results[1].tokenName, "角色乙");
  assert.equal(f.deps.tokenStatus.value.c, undefined);
  assert.ok(f.calls.logs.some((entry) => entry.tokenId === "b"));
});

test("one failed account does not prevent the next account and existing connections stay open", async () => {
  const f = await fixture({
    run(id) {
      if (id === "a") throw new Error("查询失败");
    },
  });
  const result = await f.tasks.batchClaimActivityRewards();
  assert.deepEqual(
    f.calls.runs.map((call) => call.id),
    ["a", "b"],
  );
  assert.equal(result.results[0].status, "failed");
  assert.equal(result.results[0].error, "查询失败");
  assert.equal(result.results[1].status, "completed");
  assert.deepEqual(f.calls.closed, []);
  assert.equal(f.calls.released, 0);
});

test("owned connections and slots are released after success and failure", async () => {
  const f = await fixture({
    connect(id, onSlotChange) {
      onSlotChange(true);
    },
    run(id) {
      if (id === "a") throw new Error("领奖失败");
    },
  });
  await f.tasks.batchClaimActivityRewards();
  assert.deepEqual(f.calls.closed, ["a", "b"]);
  assert.equal(f.calls.released, 2);
  assert.equal(f.deps.isRunning.value, false);
});

test("connection failure cleans only the slot that remains owned", async () => {
  const f = await fixture({
    connect(id, onSlotChange) {
      onSlotChange(true);
      if (id === "a") onSlotChange(false);
      throw new Error("连接失败");
    },
  });
  const result = await f.tasks.batchClaimActivityRewards();
  assert.equal(f.calls.runs.length, 0);
  assert.deepEqual(f.calls.closed, ["b"]);
  assert.equal(f.calls.released, 1);
  assert.ok(result.results.every((row) => row.status === "failed"));
});

test("deferred and failed runner summaries stay available with matching account statuses", async () => {
  const pending = { ...completeSummary(), deferred: 1, incomplete: 1 };
  const failed = { ...completeSummary(), failed: 1, incomplete: 1 };
  const f = await fixture({ run: (id) => (id === "a" ? pending : failed) });
  const result = await f.tasks.batchCheckMonthlyProgress();
  assert.equal(result.results[0].status, "pending");
  assert.equal(result.results[0].summary, pending);
  assert.equal(result.results[1].status, "failed");
  assert.equal(result.results[1].summary, failed);
  assert.deepEqual(f.deps.tokenStatus.value, { a: "pending", b: "failed" });
});

test("stopping during a run preserves its summary and marks unstarted accounts stopped", async () => {
  const stopped = { ...completeSummary(), stopped: true, incomplete: 1 };
  const f = await fixture({
    connect(id, onSlotChange) {
      onSlotChange(true);
    },
    run(id, callbacks, deps) {
      deps.shouldStop.value = true;
      assert.equal(callbacks.shouldStop(), true);
      return stopped;
    },
  });
  const result = await f.tasks.batchClaimWeeklyRewards();
  assert.equal(result.stopped, true);
  assert.equal(f.calls.runs.length, 1);
  assert.equal(f.calls.connections.length, 1);
  assert.equal(result.results[0].summary, stopped);
  assert.equal(result.results[1].status, "stopped");
  assert.ok(result.results[1].reason);
  assert.equal(f.deps.tokenStatus.value.b, "stopped");
  assert.deepEqual(f.calls.closed, ["a"]);
  assert.equal(f.calls.released, 1);
  assert.equal(f.deps.shouldStop.value, true);
});

test("stopping while connecting does not start the runner and still releases owned resources", async () => {
  const f = await fixture({
    connect(id, onSlotChange, deps) {
      onSlotChange(true);
      deps.shouldStop.value = true;
    },
  });
  const result = await f.tasks.batchClaimActivityRewards();
  assert.equal(f.calls.runs.length, 0);
  assert.equal(result.results.length, 2);
  assert.ok(result.results.every((row) => row.status === "stopped"));
  assert.deepEqual(f.calls.closed, ["a"]);
  assert.equal(f.calls.released, 1);
});

test("another invocation while running neither resets stop nor starts more work", async () => {
  let releaseRun;
  const blocked = new Promise((resolve) => {
    releaseRun = resolve;
  });
  let started;
  const ready = new Promise((resolve) => {
    started = resolve;
  });
  const f = await fixture({
    selected: ["a"],
    async run() {
      started();
      await blocked;
    },
  });
  const running = f.tasks.batchClaimWeeklyRewards();
  await ready;
  f.deps.shouldStop.value = true;
  const second = await f.tasks.batchClaimActivityRewards();
  assert.equal(second.busy, true);
  assert.equal(second.results.length, 0);
  assert.equal(f.deps.shouldStop.value, true);
  assert.equal(f.deps.isRunning.value, true);
  releaseRun();
  await running;
  assert.equal(f.calls.runs.length, 1);
});

test("empty selection returns a structured empty result without changing execution state", async () => {
  const f = await fixture({ selected: [] });
  f.deps.shouldStop.value = true;
  const result = await f.tasks.batchCheckMonthlyProgress();
  assert.equal(result.results.length, 0);
  assert.equal(f.calls.connections.length, 0);
  assert.equal(f.deps.isRunning.value, false);
  assert.equal(f.deps.shouldStop.value, true);
});
