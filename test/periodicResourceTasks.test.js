import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createPeriodicResourceTasks,
  getDeepSeaState,
} from "../src/utils/periodicResourceTasks.js";

const NOW = Date.parse("2026-12-02T12:00:00+08:00");
const KEY = "genie:daily:free:5";
const TASKS = createPeriodicResourceTasks();

function config() {
  const start = NOW / 1000 - 86400;
  const end = NOW / 1000 + 86400;
  return {
    EvoTowerScheduleConf: {
      1: { id: 1, evoGachaStart: start, evoGachaEnd: end },
    },
    LegacyScheduleConf: { 1: { id: 1, legacyStart: start, legacyEnd: end } },
    LegacyConstant: { minDreamDustCollect: 60, dreamDustItemId: 37007 },
    LegacyDreamDustConf: {
      1: { levelId: 1, produceSpeed: 257142, produceTimeMax: 21600 },
    },
  };
}

function role(time = 0, uses = 0) {
  return {
    genie: { 5: 0 },
    statistics: { [KEY]: uses },
    statisticsTime: { [KEY]: time },
  };
}

function legacy(values = {}) {
  return {
    roleLegacy: {
      scheduleId: 1,
      hangUpBeginTime: NOW - 600000,
      produceLevelId: 1,
      produceItemCnt: 12,
      ...values,
    },
  };
}

function fixture(id, snapshots, settings = {}) {
  const calls = [];
  const data = structuredClone(snapshots);
  const ctx = {
    tokenId: "synthetic-account",
    now: () => NOW,
    loadConfig: async () => config(),
    read: async (cmd, params = {}) => {
      calls.push({ cmd, params });
      assert.ok(data.length > 0, "unexpected extra read");
      return data.shift();
    },
    readRole: async () => ctx.read("role_getroleinfo"),
    write: async (cmd, params = {}) => {
      calls.push({ cmd, params, write: true });
      return settings.response ?? {};
    },
    log: () => {},
    ...settings,
  };
  return {
    calls,
    ctx,
    run: () => TASKS.find((task) => task.id === id).run(ctx),
    writes: () => calls.filter((call) => call.write),
  };
}

test("deep sea can be collected on Wednesday and is not repeated within the week", async () => {
  const f = fixture("deep-sea", [
    role(),
    role(NOW / 1000, 1),
    role(NOW / 1000, 1),
  ]);
  assert.equal((await f.run()).status, "completed");
  assert.deepEqual(f.writes(), [
    { cmd: "genie_sweep", params: { genieId: 5, sweepCnt: 1 }, write: true },
  ]);
  assert.equal((await f.run()).status, "skipped");
  assert.equal(f.writes().length, 1);
});

test("deep sea requires both the current GMT+8 week and a consumed free counter", () => {
  const monday = Date.parse("2026-11-30T00:00:00+08:00");
  assert.equal(
    getDeepSeaState(role(monday / 1000 - 1, 1), monday).claimed,
    false,
  );
  assert.equal(getDeepSeaState(role(monday / 1000, 1), monday).claimed, true);
  assert.equal(getDeepSeaState(role(monday / 1000, 0), NOW).claimed, false);
  assert.equal(getDeepSeaState(role(monday / 1000, 1), NOW).claimed, true);
  assert.equal(
    getDeepSeaState(role(monday / 1000, 1), monday + 7 * 86400000).claimed,
    false,
  );
});

test("deep sea never spends tickets when state is missing, invalid or locked", async () => {
  for (const snapshot of [
    {},
    { ...role(), statistics: null },
    { ...role(), genie: { 5: -1 } },
    role(NOW / 1000 + 1),
    role(0, "0"),
  ]) {
    const f = fixture("deep-sea", [snapshot]);
    assert.equal((await f.run()).status, "deferred");
    assert.equal(f.writes().length, 0);
  }
  const f = fixture("deep-sea", [{ ...role(), genie: {} }]);
  assert.equal((await f.run()).status, "skipped");
  assert.equal(f.writes().length, 0);
});

test("deep sea acknowledgment alone and crossing a week do not prove collection", async () => {
  for (const after of [role(), role(NOW / 1000, 0), {}]) {
    const f = fixture("deep-sea", [role(), after]);
    assert.equal((await f.run()).status, "deferred");
  }
  let time = NOW;
  const f = fixture(
    "deep-sea",
    [role(), role((NOW + 7 * 86400000) / 1000, 1)],
    {
      now: () => time,
    },
  );
  f.ctx.write = async () => {
    time += 7 * 86400000;
  };
  assert.equal((await f.run()).status, "deferred");
});

test("weird tower claims only accumulated free energy and verifies the same board", async () => {
  const before = { mergeBox: { actType: 1, actId: 251212, freeEnergy: 4 } };
  const after = { mergeBox: { actType: 1, actId: 251212, freeEnergy: 0 } };
  const f = fixture("weird-tower-free", [before, after, after]);
  assert.equal((await f.run()).claimed, 1);
  assert.deepEqual(f.writes(), [
    { cmd: "mergebox_claimfreeenergy", params: { actType: 1 }, write: true },
  ]);
  assert.equal((await f.run()).status, "skipped");
  assert.equal(f.writes().length, 1);
  for (const next of [
    before,
    {},
    { mergeBox: { ...after.mergeBox, actId: 999 } },
  ]) {
    const unconfirmed = fixture("weird-tower-free", [before, next]);
    assert.equal((await unconfirmed.run()).status, "deferred");
  }
});

test("weird tower defers malformed state and skips closed activities", async () => {
  for (const snapshot of [
    {},
    { mergeBox: { actType: 1, actId: 251212 } },
    { mergeBox: { actType: 1, actId: 251212, freeEnergy: "2" } },
  ]) {
    const f = fixture("weird-tower-free", [snapshot]);
    assert.equal((await f.run()).status, "deferred");
    assert.equal(f.writes().length, 0);
  }
  const closed = fixture("weird-tower-free", [], { now: () => NOW + 86400000 });
  assert.equal((await closed.run()).status, "skipped");
  assert.equal(closed.calls.length, 0);
});

test("legacy can collect partial production without waiting for the six-hour cap", async () => {
  const f = fixture("legacy-hangup", [
    legacy(),
    legacy({ produceItemCnt: 14 }),
  ]);
  assert.equal((await f.run()).status, "completed");
  assert.deepEqual(f.writes(), [
    { cmd: "legacy_claimhangup", params: {}, write: true },
  ]);
});

test("legacy respects milliseconds, cooldown and zero production", async () => {
  for (const elapsed of [0, 59999, 60000, 257141]) {
    const f = fixture("legacy-hangup", [
      legacy({ hangUpBeginTime: NOW - elapsed }),
    ]);
    assert.equal((await f.run()).status, "skipped");
    assert.equal(f.writes().length, 0);
  }
  const f = fixture("legacy-hangup", [legacy({ hangUpBeginTime: 0 })]);
  assert.equal((await f.run()).status, "skipped");
  assert.equal(f.writes().length, 0);
});

test("legacy requires a readback transition even when the claim response has rewards", async () => {
  const response = { reward: [{ itemId: 37007, value: 2 }] };
  for (const after of [
    legacy(),
    {},
    legacy({ scheduleId: 2, produceItemCnt: 99 }),
  ]) {
    const f = fixture("legacy-hangup", [legacy(), after], { response });
    assert.equal((await f.run()).status, "deferred");
  }
  for (const begin of [0, NOW]) {
    const f = fixture(
      "legacy-hangup",
      [legacy(), legacy({ hangUpBeginTime: begin })],
      {
        response,
      },
    );
    assert.equal((await f.run()).status, "completed");
  }
});

test("legacy defers stale seasons, unknown fields, clock skew and missing configuration", async () => {
  for (const snapshot of [
    {},
    legacy({ scheduleId: 0 }),
    legacy({ produceItemCnt: null }),
    legacy({ hangUpBeginTime: NOW + 1 }),
  ]) {
    const f = fixture("legacy-hangup", [snapshot]);
    assert.equal((await f.run()).status, "deferred");
    assert.equal(f.writes().length, 0);
  }
  const f = fixture("legacy-hangup", [], { loadConfig: async () => ({}) });
  assert.equal((await f.run()).status, "deferred");
  assert.equal(f.calls.length, 0);
});

test("resource tasks defer incomplete official configuration tables without writes", async () => {
  for (const id of ["weird-tower-free", "legacy-hangup"]) {
    const table =
      id === "legacy-hangup" ? "LegacyScheduleConf" : "EvoTowerScheduleConf";
    for (const value of [{}, [], { 1: null }, { 1: { id: 1 } }]) {
      const f = fixture(id, [], {
        loadConfig: async () => ({ ...config(), [table]: value }),
      });
      assert.equal((await f.run()).status, "deferred");
      assert.equal(f.calls.length, 0);
    }
  }
  const f = fixture(
    "legacy-hangup",
    [legacy(), legacy({ hangUpBeginTime: NOW })],
    {
      response: { reward: [null] },
    },
  );
  assert.equal((await f.run()).status, "deferred");
});

test("resource tasks propagate transport failures instead of retrying writes", async () => {
  const f = fixture("deep-sea", [role()]);
  let writes = 0;
  f.ctx.write = async () => {
    writes++;
    throw new Error("network timeout");
  };
  await assert.rejects(f.run(), /network timeout/);
  assert.equal(writes, 1);
});
