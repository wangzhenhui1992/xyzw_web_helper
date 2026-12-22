import assert from "node:assert/strict";
import test from "node:test";
import * as unlocks from "../src/tasks/unlocks.js";
import { loadModule } from "./helpers/loadModule.js";

const state = await loadModule(
  new URL("../src/utils/dailyTaskState.js", import.meta.url),
);
const now = Date.parse("2026-12-06T12:00:00+08:00");

async function fixture({ tasks = [], send, loadConfig } = {}) {
  const calls = [];
  const module = await loadModule(
    new URL("../src/utils/periodicTaskRunner.js", import.meta.url),
    {
      "@/tasks/unlocks.js": unlocks,
      "@/utils/dailyTaskState": state,
      "@/utils/periodicTaskConfig": {
        loadPeriodicTaskConfig: async () => ({}),
      },
      "@/utils/periodicResourceTasks": {
        createPeriodicResourceTasks: () => tasks,
      },
      "@/utils/periodicActivityTasks": {
        createPeriodicActivityTasks: () => [],
      },
    },
  );
  const store = {
    selectedToken: { id: "other" },
    getWebSocketStatus: () => "connected",
    sendMessageWithPromise: async (...args) => {
      calls.push(args);
      const value = await send?.(...args);
      if (args[1] !== "role_getroleinfo") return value;
      const body = value?.body ?? value ?? {};
      return { ...body, role: { levelId: 9001, level: 6000, ...body.role } };
    },
  };
  const runner = new module.PeriodicTaskRunner(store, {
    commandDelay: 0,
    now: () => now,
    sleep: async () => {},
    loadConfig:
      loadConfig ??
      (async () => ({
        WeekLimitConf: { 1: { id: 1, limit: 100 }, 2: { id: 2, limit: 200 } },
      })),
  });
  return { runner, store, calls };
}

test("weekly rewards use current points, explicit account and independent readback; rerun skips claimed rewards", async () => {
  const dailyTask = { weekPoint: 150, weekTime: 1795968000, weekReward: {} };
  const f = await fixture({
    send: async (id, cmd, body) => {
      if (cmd === "task_claimweekreward")
        dailyTask.weekReward[body.rewardId] = true;
      return { body: { role: { dailyTask: structuredClone(dailyTask) } } };
    },
  });
  const result = await f.runner.run(
    "account",
    {},
    { taskIds: ["weekly-points"] },
  );
  assert.equal(result.completed, 1);
  assert.equal(result.results[0].claimed, 1);
  assert.ok(f.calls.every(([id]) => id === "account"));
  assert.deepEqual(
    f.calls.map(([, cmd]) => cmd),
    ["role_getroleinfo", "task_claimweekreward", "role_getroleinfo"],
  );
  assert.equal(
    (await f.runner.run("account", {}, { taskIds: ["weekly-points"] })).skipped,
    1,
  );
  assert.equal(
    f.calls.filter(([, cmd]) => cmd === "task_claimweekreward").length,
    1,
  );
});

test("missing or inconsistent state never becomes a successful claim and is not retried", async () => {
  for (const role of [
    {},
    { dailyTask: { weekPoint: 150, weekReward: {} } },
    { dailyTask: { weekPoint: 150, weekTime: 100, weekReward: {} } },
  ]) {
    const f = await fixture({ send: async () => ({ role }) });
    const result = await f.runner.run(
      "account",
      {},
      { taskIds: ["weekly-points"] },
    );
    assert.equal(result.deferred, 1);
    assert.equal(result.completed, 0);
    assert.ok(
      f.calls.filter(([, cmd]) => cmd === "task_claimweekreward").length <= 1,
    );
  }
});

test("unknown selection rejects before network calls", async () => {
  const f = await fixture();
  await assert.rejects(
    f.runner.run("account", {}, { taskIds: ["bad"] }),
    /未知/,
  );
  await assert.rejects(f.runner.run("account", {}, { group: "bad" }), /未知/);
  await assert.rejects(
    f.runner.run("account", {}, { group: "weekly", taskIds: [] }),
    /其中一种/,
  );
  assert.equal(f.calls.length, 0);
});

test("stopping between initial read and write prevents mutation and marks remaining work deferred", async () => {
  let stopped = false;
  const f = await fixture({
    send: async () => {
      stopped = true;
      return {
        role: {
          dailyTask: { weekPoint: 200, weekTime: 1795968000, weekReward: {} },
        },
      };
    },
  });
  const result = await f.runner.run(
    "account",
    { shouldStop: () => stopped },
    { group: "weekly" },
  );
  assert.equal(result.stopped, true);
  assert.equal(result.incomplete, 1);
  assert.deepEqual(
    f.calls.map(([, cmd]) => cmd),
    ["role_getroleinfo"],
  );
});

test("stop after a sent claim still permits readback confirmation", async () => {
  let stopped = false;
  const dailyTask = { weekPoint: 100, weekTime: 1795968000, weekReward: {} };
  const f = await fixture({
    send: async (id, cmd) => {
      if (cmd === "task_claimweekreward") {
        stopped = true;
        dailyTask.weekReward[1] = true;
      }
      return { role: { dailyTask: structuredClone(dailyTask) } };
    },
  });
  const result = await f.runner.run(
    "account",
    { shouldStop: () => stopped },
    { group: "weekly" },
  );
  assert.equal(result.stopped, true);
  assert.equal(result.completed, 1);
  assert.equal(f.calls.at(-1)[1], "role_getroleinfo");
});

test("uncertain write results never retry and subsequent tasks still execute", async () => {
  const f = await fixture({
    tasks: [
      {
        id: "read-only",
        group: "weekly",
        name: "只读",
        run: async () => ({
          status: "completed",
          reason: "checked",
          claimed: 0,
        }),
      },
    ],
    send: async (id, cmd) => {
      if (cmd === "task_claimweekreward") throw new Error("timeout");
      return {
        role: {
          dailyTask: { weekPoint: 100, weekTime: 1795968000, weekReward: {} },
        },
      };
    },
  });
  const result = await f.runner.run("account", {}, { group: "weekly" });
  assert.equal(result.deferred, 1);
  assert.equal(result.completed, 1);
  assert.equal(
    f.calls.filter(([, cmd]) => cmd === "task_claimweekreward").length,
    1,
  );
});

test("periodic execution shares the daily lock and releases it after failure", async () => {
  const f = await fixture();
  await state.runWithDailyTaskLock("account", async () => {
    await assert.rejects(f.runner.run("account"), /正在执行/);
    assert.equal(
      (await f.runner.run("another", {}, { taskIds: [] })).incomplete,
      0,
    );
  });
  assert.equal(
    (await f.runner.run("account", {}, { taskIds: [] })).incomplete,
    0,
  );
});

test("group selection and configuration are frozen per run with progress and result callbacks", async () => {
  let loads = 0;
  const options = { taskIds: ["one", "two"] };
  const tasks = ["one", "two", "three"].map((id) => ({
    id,
    name: id,
    group: "rewards",
    run: async (ctx) => {
      options.taskIds.length = 0;
      await ctx.loadConfig();
      return { status: "skipped", reason: "empty", claimed: 0 };
    },
  }));
  const f = await fixture({
    tasks,
    loadConfig: async () => {
      loads++;
      return {};
    },
  });
  const progress = [];
  const rows = [];
  const result = await f.runner.run(
    "account",
    { onProgress: (p) => progress.push(p), onTaskResult: (r) => rows.push(r) },
    options,
  );
  assert.deepEqual(
    Array.from(result.results, (row) => row.id),
    ["one", "two"],
  );
  assert.equal(loads, 1);
  assert.equal(rows.length, 2);
  assert.deepEqual(progress, [0, 50, 100]);
});

test("a disconnected account sends no request and yields an incomplete result", async () => {
  const f = await fixture();
  f.store.getWebSocketStatus = () => "disconnected";
  assert.equal(
    (await f.runner.run("account", {}, { group: "weekly" })).incomplete,
    1,
  );
  assert.equal(f.calls.length, 0);
});

test("a changed server week never confirms the prior claim", async () => {
  let reads = 0;
  const f = await fixture({
    send: async (id, cmd) => {
      if (cmd === "role_getroleinfo") reads++;
      return {
        role: {
          dailyTask: {
            weekPoint: 100,
            weekTime: reads === 1 ? 100 : 200,
            weekReward: reads === 1 ? {} : { 1: true },
          },
        },
      };
    },
  });
  const result = await f.runner.run("account", {}, { group: "weekly" });
  assert.equal(result.deferred, 1);
  assert.equal(result.completed, 0);
});

test("a later failed weekly claim preserves earlier confirmed rewards", async () => {
  const dailyTask = { weekPoint: 200, weekTime: 100, weekReward: {} };
  const f = await fixture({
    send: async (id, cmd, params) => {
      if (cmd === "task_claimweekreward") {
        if (params.rewardId === 2) throw new Error("timeout");
        dailyTask.weekReward[1] = true;
      }
      return { role: { dailyTask: structuredClone(dailyTask) } };
    },
  });
  const result = await f.runner.run("account", {}, { group: "weekly" });
  assert.equal(result.deferred, 1);
  assert.equal(result.results[0].claimed, 1);
});

test("reconnection between read and write prevents use of the old account snapshot", async () => {
  const client = { socket: {} };
  const f = await fixture({
    send: async () => {
      client.socket = {};
      return {
        role: { dailyTask: { weekPoint: 100, weekTime: 100, weekReward: {} } },
      };
    },
  });
  f.store.wsConnections = { account: { client } };
  const result = await f.runner.run("account", {}, { group: "weekly" });
  assert.equal(result.deferred, 1);
  assert.match(result.results[0].reason, /会话/);
  assert.equal(f.calls.length, 1);
});

test("default game clock requires a new correlated server timestamp, not an old cached clock", async () => {
  const client = { socket: {}, serverTime: now - 86400000 };
  let fresh = false;
  let observed;
  const f = await fixture({
    tasks: [
      {
        id: "clock",
        name: "clock",
        group: "rewards",
        run: async (ctx) => {
          observed = ctx.now();
          return { status: "completed", reason: "checked", claimed: 0 };
        },
      },
    ],
    send: async () => {
      if (fresh) client.serverTime = now;
      return { role: {} };
    },
  });
  f.runner.now = undefined;
  f.store.wsConnections = { account: { client } };
  assert.equal(
    (await f.runner.run("account", {}, { group: "rewards" })).deferred,
    1,
  );
  assert.equal(observed, undefined);
  fresh = true;
  assert.equal(
    (await f.runner.run("account", {}, { group: "rewards" })).completed,
    1,
  );
  assert.ok(observed >= now && observed < now + 1000);
});

test("低级角色只执行已解锁的周常，跳过怪异塔、寻宝、功法和深海", async () => {
  const tasks = [
    "weird-tower-tasks",
    "weird-tower-free",
    "legacy-hangup",
    "deep-sea",
  ].map((id) => ({
    id,
    name: id,
    group: "rewards",
    run: async (ctx) => {
      await ctx.write("forbidden");
      return { status: "completed" };
    },
  }));
  const dailyTask = { weekPoint: 100, weekTime: 1795968000, weekReward: {} };
  const f = await fixture({
    tasks,
    send: async (id, cmd) => {
      if (cmd === "task_claimweekreward") dailyTask.weekReward[1] = true;
      return {
        role: { levelId: 51, level: 12, dailyTask: structuredClone(dailyTask) },
      };
    },
  });
  const summary = await f.runner.run("account");
  assert.equal(summary.completed, 1);
  assert.equal(summary.skipped, 4);
  assert.ok(summary.results.slice(1).every((row) => row.reason));
  assert.deepEqual(
    f.calls.map(([, cmd]) => cmd),
    ["role_getroleinfo", "task_claimweekreward", "role_getroleinfo"],
  );
});
