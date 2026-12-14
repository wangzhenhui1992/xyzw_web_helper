import assert from "node:assert/strict";
import test from "node:test";
import { loadModule } from "./helpers/loadModule.js";

function team(teamId, cheerCnt, isOut = false) {
  return { teamId, cheerCnt, isOut };
}

async function fixture({
  rounds = [3],
  board = [team(8, 1), team(9, 12)],
  pageSize = 2,
} = {}) {
  const role = {
    voteMap: {},
    voteItemCnt: 5,
    resetTime: { season: 1 },
    group: { 30: 2, 40: 3 },
  };
  const calls = [];
  const hooks = {};
  const logs = [];
  let roleReads = 0;
  const { runApexAutoCheer } = await loadModule(
    new URL("../src/utils/apexAutoCheer.js", import.meta.url),
    {
      "@/utils/apexRateLimit": {
        ApexAction: { READ: "read", VOTE: "vote" },
        runApexAction: (action, task, options) => {
          if (action === "vote") {
            assert.equal(options.maxRetry, 0);
            hooks.queuedVote?.();
          }
          return task(10);
        },
      },
      "@/utils/apexRules": {
        apexConstantConf: { rankShowNum: 200 },
        calibrateServerTime: (t) => t,
        getCurrentSeason: () => 1,
        getOpenApexRounds: (action) => {
          assert.equal(action, "vote");
          return rounds;
        },
        checkSupportInTime: () => hooks.open?.() ?? true,
        getSupportScheduleId: (round) => round * 10,
        getSupportGroupId: (groups, id) => groups[id] || 1,
      },
    },
  );
  const send = async (cmd, params, timeout) => {
    assert.ok(timeout >= 8000);
    calls.push({ cmd, ...params });
    if (cmd === "apex_getroleinfo") {
      roleReads++;
      hooks.role?.(roleReads);
      return { apexRoleInfo: structuredClone(role) };
    }
    if (cmd === "apex_getvotelist") {
      if (hooks.page) return hooks.page(params);
      return {
        apexVoteList: board.slice(params.idx, params.idx + pageSize),
        last: params.idx + pageSize >= board.length,
      };
    }
    assert.equal(cmd, "apex_vote");
    assert.equal(params.voteCnt, Number(role.voteItemCnt));
    if (hooks.vote) return hooks.vote(params);
    role.voteItemCnt -= params.voteCnt;
    role.voteMap ??= {};
    role.voteMap[params.round] = { [params.teamId]: { cnt: params.voteCnt } };
    return {};
  };
  const run = (options = {}) =>
    runApexAutoCheer({
      tokenId: "account",
      send,
      onLog: (msg) => logs.push(msg),
      ...options,
    });
  const writes = () => calls.filter((entry) => entry.cmd === "apex_vote");
  return { role, run, calls, hooks, writes, logs };
}

test("spends the latest inventory on the unique eligible leader across all pages, then verifies the record", async () => {
  const f = await fixture({
    board: [
      team("out", 2000, true),
      team("a", "11"),
      team(0, "105"),
      team("b", 99),
    ],
  });
  delete f.role.voteMap;
  f.hooks.role = (n) => {
    if (n === 2) f.role.voteItemCnt = "8";
  };
  assert.equal((await f.run()).successCount, 1);
  assert.deepEqual(
    f.calls
      .filter((entry) => entry.cmd === "apex_getvotelist")
      .map(({ round, groupId, idx }) => [round, groupId, idx]),
    [
      [3, 2, 0],
      [3, 2, 2],
    ],
  );
  assert.deepEqual(f.writes(), [
    { cmd: "apex_vote", round: 3, teamId: 0, voteCnt: 8 },
  ]);
  assert.equal(f.calls.at(-1).cmd, "apex_getroleinfo");
  f.role.voteItemCnt = 3;
  assert.equal((await f.run()).skipCount, 1);
  assert.equal(f.writes().length, 1);
});

test("respects the selected round and spends on just one open round per run", async () => {
  const f = await fixture({ rounds: [3, 4] });
  assert.equal((await f.run({ round: 2 })).successCount, 0);
  assert.equal((await f.run()).successCount, 1);
  assert.deepEqual(
    f.writes().map((vote) => vote.round),
    [3],
  );
  f.role.voteItemCnt = 5;
  assert.equal((await f.run({ round: 4 })).successCount, 1);
  assert.deepEqual(
    f.writes().map((vote) => vote.round),
    [3, 4],
  );
  assert.equal((await f.run()).successCount, 0);
});

test("does not spend on ties, zero support, missing data, incomplete pages or ineligible teams", async () => {
  for (const [board, failed] of [
    [[team("a", 100), team("b", 100)], false],
    [[team("a", 0)], false],
    [[], false],
    [[team("a", 10, true)], false],
    [[team("", 15)], true],
    [[team("a", 10), team("b", undefined)], true],
    [[team("a", 2), team("a", 20)], true],
  ]) {
    const f = await fixture({ board, pageSize: 1 });
    const outcome = await f.run();
    assert.equal(outcome.failCount > 0, failed);
    assert.equal(f.writes().length, 0);
  }
  const f = await fixture();
  f.hooks.page = () => ({ last: true });
  assert.equal((await f.run()).skipCount, 1);
  f.hooks.page = ({ idx }) =>
    idx === 0 ? { apexVoteList: [team("a", 100)], last: false } : {};
  assert.equal((await f.run()).failCount, 1);
  assert.equal(f.writes().length, 0);
});

test("uses fresh inventory and vote history, preserving manual votes on other teams", async () => {
  for (const update of [
    (role) => {
      role.voteItemCnt = 0;
    },
    (role) => {
      role.voteMap[3] = { other: { cnt: 1 } };
    },
    (role) => {
      role.voteMap = null;
    },
    (role) => {
      role.voteMap[3] = { other: {} };
    },
    (role) => {
      role.resetTime.season = 2;
    },
    (role) => {
      role.group[30] = 3;
    },
  ]) {
    const f = await fixture();
    f.hooks.role = (n) => {
      if (n === 2) update(f.role);
    };
    const outcome = await f.run();
    assert.equal(outcome.successCount, 0);
    assert.equal(f.writes().length, 0);
  }
});

test("rechecks the window and cancellation after waiting to submit", async () => {
  for (const closeWindow of [true, false]) {
    const f = await fixture();
    let stopped = false;
    f.hooks.queuedVote = () => {
      if (closeWindow) f.hooks.open = () => false;
      else stopped = true;
    };
    assert.equal((await f.run({ shouldStop: () => stopped })).successCount, 0);
    assert.equal(f.writes().length, 0);
  }
});

test("unconfirmed writes are not repeated, and reruns consult the server vote record", async () => {
  const f = await fixture();
  f.hooks.vote = () => {
    f.role.voteMap[3] = { 9: { cnt: 1 } };
    throw new Error("timeout");
  };
  assert.equal((await f.run()).failCount, 1);
  assert.equal((await f.run()).skipCount, 1);
  assert.equal(f.writes().length, 1);
  const unconfirmed = await fixture();
  unconfirmed.hooks.vote = () => {
    unconfirmed.role.voteMap[3] = { 9: { cnt: 1 } };
    return {};
  };
  assert.equal((await unconfirmed.run()).failCount, 1);
  assert.equal(unconfirmed.writes().length, 1);
});

test("two callers cannot spend for one account concurrently", async () => {
  const f = await fixture();
  let ready;
  const first = f.run({
    ensureConnection: () =>
      new Promise((resolve) => {
        ready = resolve;
      }),
  });
  assert.equal((await f.run()).stopped, true);
  ready();
  assert.equal((await first).successCount, 1);
  assert.equal(f.writes().length, 1);
});
