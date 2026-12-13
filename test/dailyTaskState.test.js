import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getClaimablePointRewards,
  getDailyArenaState,
  getDailyGenieState,
  getDailyTaskStates,
  loadDailyTaskConfig,
  validateDailyTaskConfig,
} from "../src/utils/dailyTaskState.js";

function officialConfig() {
  return {
    ModuleConf: { 10034: { condition: [{ type: 1, value: 3001 }] } },
    ConstantConf: { PurchaseOpenCondition: 4000 },
    DailyTaskConf: {
      1: { id: 1, completeCondition: 6, completeValue: 3 },
      8: { id: 8, completeCondition: 13, completeValue: 1 },
      9: { id: 9, completeCondition: 12, completeValue: 1 },
    },
    DayLimitConf: { 1: { id: 1, limit: 20 }, 2: { id: 2, limit: 40 } },
    WeekLimitConf: { 1: { id: 1, limit: 100 }, 2: { id: 2, limit: 200 } },
  };
}
function role(complete = {}) {
  return { dailyTask: { dailyTime: 1700000000, complete } };
}

test("arena counts zero through three independently of the claimed daily point", () => {
  for (const count of [0, 1, 2, 3, 9]) {
    const state = getDailyArenaState({
      ...role({ 13: -1 }),
      statistics: { "area:arena:last": count },
      statisticsTime: { "area:arena:last": 1700000000 },
    });
    assert.deepEqual(state, {
      progress: Math.min(count, 3),
      required: 3,
      remaining: Math.max(3 - count, 0),
      status: count >= 3 ? "completed" : "pending",
    });
  }
});

test("arena absent keys and previous-day timestamps mean no fights today", () => {
  for (const counters of [
    { statistics: {}, statisticsTime: {} },
    {
      statistics: { "area:arena:last": 3 },
      statisticsTime: { "area:arena:last": 1699999999 },
    },
  ]) {
    const snapshot = { ...role(), ...counters };
    assert.equal(getDailyArenaState(snapshot).remaining, 3);
  }
  const previousDay = {
    ...role(),
    statistics: { "area:arena:last": 3 },
    statisticsTime: { "area:arena:last": 1700000010 },
  };
  assert.equal(getDailyArenaState(previousDay).remaining, 0);
  previousDay.dailyTask.dailyTime += 86400;
  assert.equal(getDailyArenaState(previousDay).remaining, 3);
});

test("arena missing maps, invalid counters and future timestamps stay unknown", () => {
  const valid = {
    ...role(),
    statistics: { "area:arena:last": 1 },
    statisticsTime: { "area:arena:last": 1700000010 },
  };
  for (const snapshot of [
    {},
    role(),
    { ...valid, statistics: [] },
    { ...valid, statisticsTime: null },
    ...[-1, 1.5, "1", null].map((count) => ({
      ...valid,
      statistics: { "area:arena:last": count },
    })),
    ...[-1, "1700000010", null, 1700086400].map((stamp) => ({
      ...valid,
      statisticsTime: { "area:arena:last": stamp },
    })),
  ])
    assert.equal(getDailyArenaState(snapshot), null);
});

test("arena progress is derived separately for each account snapshot", () => {
  const complete = {
    ...role(),
    statistics: { "area:arena:last": 3 },
    statisticsTime: { "area:arena:last": 1700000010 },
  };
  const unused = { ...role(), statistics: {}, statisticsTime: {} };
  assert.equal(getDailyArenaState(complete).remaining, 0);
  assert.equal(getDailyArenaState(unused).remaining, 3);
  assert.equal(getDailyArenaState(complete).remaining, 0);
});

function genieState(snapshot) {
  return getDailyGenieState(
    { levelId: 6001, genie: { 1: 0, 2: 1, 3: 0, 4: 2, 5: 0 }, ...snapshot },
    validateDailyTaskConfig(officialConfig()),
  );
}

test("genie progress uses today's ticket count and each free sweep timestamp", () => {
  const state = genieState({
    ...role(),
    statistics: { "genie:sweep:buy": 1 },
    statisticsTime: {
      "genie:sweep:buy": 1700000010,
      "genie:daily:free:1": 1700000000,
      "genie:daily:free:2": 1699999999,
      "genie:daily:free:4": 1700000010,
    },
  });
  assert.equal(state.claimedTickets, 1);
  assert.deepEqual(state.freeSweeps, [
    { genieId: 1, completed: true },
    { genieId: 2, completed: false },
    { genieId: 3, completed: false },
    { genieId: 4, completed: true },
  ]);
});

test("yesterday's genie claims reset at the server daily boundary", () => {
  const state = genieState({
    ...role(),
    statistics: { "genie:sweep:buy": 3 },
    statisticsTime: {
      "genie:sweep:buy": 1699999999,
      "genie:daily:free:1": 1699999999,
    },
  });
  assert.equal(state.claimedTickets, 0);
  assert.ok(state.freeSweeps.every((sweep) => !sweep.completed));
});

test("Monday genie progress includes the existing deep-sea free sweep", () => {
  const state = genieState({
    dailyTask: { dailyTime: Date.parse("2026-12-07T00:00:00+08:00") / 1000 },
    statistics: {},
    statisticsTime: {},
  });
  assert.deepEqual(
    state.freeSweeps.map((sweep) => sweep.genieId),
    [1, 2, 3, 4, 5],
  );
});

test("missing or invalid genie statistics stay unknown instead of allowing paid sweeps", () => {
  for (const snapshot of [
    {},
    role(),
    { ...role(), statistics: {}, statisticsTime: [] },
    {
      ...role(),
      statistics: { "genie:sweep:buy": -1 },
      statisticsTime: { "genie:sweep:buy": 1700000000 },
    },
    {
      ...role(),
      statistics: {},
      statisticsTime: { "genie:daily:free:1": "unknown" },
    },
  ])
    assert.equal(genieState(snapshot), null);
});

test("genie distinguishes unknown progress from a locked module and no cleared factions", () => {
  const snapshot = { ...role(), statistics: {}, statisticsTime: {} };
  assert.equal(genieState({ ...snapshot, levelId: undefined }), null);
  assert.deepEqual(genieState({ levelId: 3000 }), { unlocked: false });
  assert.deepEqual(genieState({ ...snapshot, genie: {} }).freeSweeps, []);
  for (const genie of [undefined, [], { 2: "0" }]) {
    const state = genieState({ ...snapshot, genie });
    assert.equal(state.freeSweeps, null);
    assert.equal(state.claimedTickets, 0);
  }
});

test("server counters distinguish unfinished, completed-unclaimed and claimed", () => {
  const config = validateDailyTaskConfig(officialConfig());
  const states = getDailyTaskStates(role({ 6: 2, 13: 1, 12: -1 }), config);
  assert.equal(states[0].status, "pending");
  assert.equal(states[0].remaining, 1);
  assert.equal(states[1].status, "claimable");
  assert.equal(states[1].id, 8);
  assert.equal(states[2].status, "claimed");
  assert.equal(states[2].id, 9);
});

test("progress above target requires claiming, not repeating the action", () => {
  const states = getDailyTaskStates(
    role({ 6: 20 }),
    validateDailyTaskConfig(officialConfig()),
  );
  assert.equal(states[0].status, "claimable");
  assert.equal(states[0].remaining, 0);
});

test("an absent counter in a valid server map means zero; null does not", () => {
  const config = validateDailyTaskConfig(officialConfig());
  assert.equal(getDailyTaskStates(role(), config)[0].remaining, 3);
  assert.throws(
    () => getDailyTaskStates(role({ 6: null }), config),
    /进度无效/,
  );
});

test("missing or malformed server task data cannot be treated as completed", () => {
  const config = validateDailyTaskConfig(officialConfig());
  for (const input of [
    {},
    { dailyTask: {} },
    { dailyTask: { dailyTime: 1, complete: [] } },
  ]) {
    assert.throws(() => getDailyTaskStates(input, config), /列表不完整/);
  }
  for (const count of [-2, "3", 1.5])
    assert.throws(
      () => getDailyTaskStates(role({ 6: count }), config),
      /进度无效/,
    );
});

test("official targets are used instead of client hardcoded thresholds", () => {
  const raw = officialConfig();
  raw.DailyTaskConf[1].completeValue = 5;
  assert.equal(
    getDailyTaskStates(role({ 6: 3 }), validateDailyTaskConfig(raw))[0]
      .remaining,
    2,
  );
});

test("invalid or duplicate configuration stops execution", () => {
  const raw = officialConfig();
  raw.DailyTaskConf[8].completeCondition = 6;
  assert.throws(() => validateDailyTaskConfig(raw), /配置无效/);
  assert.throws(() => validateDailyTaskConfig({}), /配置无效/);
});

test("point reward selection uses server points and claimed map for daily and weekly rewards", () => {
  const config = validateDailyTaskConfig(officialConfig());
  const daily = {
    dailyPoint: 40,
    dailyReward: { 1: true },
    weekPoint: 150,
    weekReward: {},
  };
  assert.deepEqual(getClaimablePointRewards(daily, config.dailyRewards), [2]);
  assert.deepEqual(
    getClaimablePointRewards(daily, config.weeklyRewards, true),
    [1],
  );
  assert.throws(
    () => getClaimablePointRewards({ dailyPoint: 40 }, config.dailyRewards),
    /不完整/,
  );
  assert.throws(
    () =>
      getClaimablePointRewards(
        { dailyPoint: 40, dailyReward: { 1: "true" } },
        config.dailyRewards,
      ),
    /不完整/,
  );
});

test("config version is verified each run while immutable configuration requests are merged", async () => {
  let reads = 0;
  let versions = 0;
  const fetchConfig = async (url) => {
    if (url.endsWith("/version.json")) {
      versions++;
      return { ok: true, json: async () => ({ version: "test-config-merge" }) };
    }
    reads++;
    return { ok: true, json: async () => officialConfig() };
  };
  const [a, b] = await Promise.all([
    loadDailyTaskConfig(fetchConfig),
    loadDailyTaskConfig(fetchConfig),
  ]);
  assert.equal(a, b);
  assert.equal(reads, 1);
  assert.equal(versions, 2);
});

test("JSON configuration uses the CDN manifest version, not the Cocos bundle version", async () => {
  const baseUrl = "https://xxz-xyzw-res.hortorgames.com/data";
  const requests = [];
  const fetchConfig = async (url, options) => {
    requests.push(url);
    if (url === `${baseUrl}/version.json`) {
      assert.equal(options.cache, "no-store");
      return { ok: true, json: async () => ({ version: "json-data-version" }) };
    }
    if (url === `${baseUrl}/json-data-version/config.json`)
      return { ok: true, json: async () => officialConfig() };
    return { ok: false, status: 404 };
  };
  const config = await loadDailyTaskConfig(fetchConfig);
  assert.deepEqual(config, validateDailyTaskConfig(officialConfig()));
  assert.deepEqual(requests, [
    `${baseUrl}/version.json`,
    `${baseUrl}/json-data-version/config.json`,
  ]);
});

test("failed config reads report HTTP status and version and can be retried", async () => {
  let attempt = 0;
  const fetchConfig = async (url) => {
    if (url.endsWith("/version.json"))
      return { ok: true, json: async () => ({ version: "test-config-retry" }) };
    return {
      ok: ++attempt > 1,
      status: 404,
      json: async () => officialConfig(),
    };
  };
  await assert.rejects(
    loadDailyTaskConfig(fetchConfig),
    /读取失败.*HTTP 404.*test-config-retry/,
  );
  await loadDailyTaskConfig(fetchConfig);
  assert.equal(attempt, 2);
});

test("failed manifest reads stop before downloading configuration", async () => {
  const requests = [];
  await assert.rejects(
    loadDailyTaskConfig(async (url) => {
      requests.push(url);
      return { ok: false, status: 503 };
    }),
    /版本读取失败.*HTTP 503/,
  );
  assert.deepEqual(requests, [
    "https://xxz-xyzw-res.hortorgames.com/data/version.json",
  ]);
});

test("missing or unsafe manifest versions are rejected before downloading configuration", async () => {
  for (const version of [undefined, null, "", "../invalid", "v1/path"]) {
    let reads = 0;
    await assert.rejects(
      loadDailyTaskConfig(async () => {
        reads++;
        return { ok: true, json: async () => ({ version }) };
      }),
      /有效的版本/,
    );
    assert.equal(reads, 1);
  }
});

test("a new manifest version reloads targets instead of reusing the cached configuration", async () => {
  let revision = 1;
  const fetchConfig = async (url) => {
    if (url.endsWith("/version.json"))
      return {
        ok: true,
        json: async () => ({ version: `test-config-update-${revision}` }),
      };
    assert.ok(url.endsWith(`/test-config-update-${revision}/config.json`));
    const raw = officialConfig();
    raw.DailyTaskConf[1].completeValue = revision + 2;
    return { ok: true, json: async () => raw };
  };
  const first = await loadDailyTaskConfig(fetchConfig);
  revision++;
  const second = await loadDailyTaskConfig(fetchConfig);
  assert.equal(first.tasks[0].completeValue, 3);
  assert.equal(second.tasks[0].completeValue, 4);
});

test("duplicate point-reward IDs are rejected before duplicate claims can be scheduled", () => {
  for (const name of ["DayLimitConf", "WeekLimitConf"]) {
    const config = officialConfig();
    config[name][2].id = config[name][1].id;
    assert.throws(() => validateDailyTaskConfig(config), /无效/);
  }
});

test("an evicted failed config request cannot remove a newer cached request for the same version", async () => {
  let rejectFirst;
  let entered;
  const started = new Promise((resolve) => {
    entered = resolve;
  });
  let readsA = 0;
  let version = "cache-race-a";
  const fetchConfig = async (url) => {
    if (url.endsWith("/version.json"))
      return { ok: true, json: async () => ({ version }) };
    if (url.includes("cache-race-a") && ++readsA === 1) {
      entered();
      return new Promise((resolve, reject) => {
        rejectFirst = reject;
      });
    }
    return { ok: true, json: async () => officialConfig() };
  };
  const first = loadDailyTaskConfig(fetchConfig);
  const rejected = assert.rejects(first, /first request failed/);
  await started;
  version = "cache-race-b";
  await loadDailyTaskConfig(fetchConfig);
  version = "cache-race-a";
  await loadDailyTaskConfig(fetchConfig);
  rejectFirst(new Error("first request failed"));
  await rejected;
  await loadDailyTaskConfig(fetchConfig);
  assert.equal(readsA, 2);
});
