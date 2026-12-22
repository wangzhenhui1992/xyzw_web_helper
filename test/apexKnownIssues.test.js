import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as connect from "../src/utils/batch/connectTask.js";
import { loadAutoGuess } from "./helpers/apexAutoGuess.js";
import { loadModule } from "./helpers/loadModule.js";

const source = await readFile(
  new URL("../src/components/Apex/ApexChallenge.vue", import.meta.url),
  "utf8",
);
const script = source.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
const ast = ts.createSourceFile(
  "ApexChallenge.js",
  script,
  ts.ScriptTarget.ES2022,
  true,
);
const names = [
  "fetchPagedList",
  "fetchMatchesPage",
  "ensureBetRows",
  "fetchVoteBoard",
];
const declarations = ast.statements
  .filter(
    (node) =>
      ts.isVariableStatement(node) &&
      node.declarationList.declarations.some((d) =>
        names.includes(d.name.getText(ast)),
      ),
  )
  .map((node) => node.getText(ast))
  .join("\n");

function pageContext(responses) {
  const calls = [];
  const currentVoteBoard = { value: [{ teamId: "previous", rank: 1 }] };
  const context = vm.createContext({
    tokenStore: {
      selectedToken: { id: "test" },
      async sendMessageWithPromise(_id, _cmd, params) {
        calls.push(params.idx);
        const next = responses.shift();
        if (next instanceof Error) throw next;
        assert.ok(next, "Unexpected extra page request");
        return next;
      },
    },
    runApexAction: (_action, task) => task(0),
    ApexAction: { READ: "read" },
    isApexRateLimited: (error) => error.code === 200400,
    MAX_PAGES: 12,
    FIRST_PAGES: 1,
    VOTE_BOARD_MAX: 100,
    TIMEOUT_QUERY: 8000,
    TIMEOUT_READ: 8000,
    fetchingStages: new Set(),
    toMatchRow: (row) => row,
    selectedRound: { value: 1 },
    season: { value: 1 },
    roleInfo: { value: { group: {} } },
    voteScheduleId: { value: 10 },
    voteBoardRequest: 0,
    getSupportGroupId: () => 1,
    voteBoardComplete: { value: true },
    currentVoteBoard,
    getSupportLevel: () => 1,
    getMyVoteCnt: () => 0,
  });
  vm.runInContext(
    `${declarations}\nglobalThis.subject = { ${names.join(", ")} };`,
    context,
  );
  return { ...context.subject, calls, currentVoteBoard, context };
}
function limited() {
  return Object.assign(new Error("rate limited"), { code: 200400 });
}

test("rate-limited guessing pages remain retryable and resume at loaded row count", async () => {
  const page = pageContext([
    limited(),
    { apexGuessList: [{ id: 1 }], last: false },
    limited(),
    { apexGuessList: [{ id: 2 }], last: true },
  ]);
  const group = {
    scheduleId: 10,
    matches: [],
    exhausted: false,
    hasMore: true,
  };
  await page.ensureBetRows(group, 2);
  assert.equal(group.exhausted, false);
  assert.equal(group.hasMore, true);
  await page.ensureBetRows(group, 2);
  assert.equal(group.matches.length, 1);
  assert.equal(group.exhausted, false);
  await page.ensureBetRows(group, 2);
  assert.equal(group.matches.length, 2);
  assert.deepEqual(page.calls, [0, 0, 1, 1]);
});

test("confirmed empty guessing pages stop further pagination", async () => {
  const page = pageContext([{ apexGuessList: [], last: true }]);
  const group = {
    scheduleId: 10,
    matches: [],
    exhausted: false,
    hasMore: true,
  };
  await page.ensureBetRows(group, 2);
  assert.equal(group.exhausted, true);
  assert.equal(group.hasMore, false);
  assert.deepEqual(page.calls, [0]);
});

test("an in-flight guessing page does not mark the group exhausted", async () => {
  const page = pageContext([]);
  page.context.fetchingStages.add(10);
  const group = {
    scheduleId: 10,
    matches: [],
    exhausted: false,
    hasMore: true,
  };
  await page.ensureBetRows(group, 2);
  assert.equal(group.exhausted, false);
  assert.deepEqual(page.calls, []);
});

test("partial rate-limited vote boards retain the last complete board", async () => {
  const page = pageContext([
    { apexVoteList: [{ teamId: "partial" }], last: false },
    limited(),
  ]);
  const previous = page.currentVoteBoard.value;
  await page.fetchVoteBoard();
  assert.equal(page.currentVoteBoard.value, previous);
  assert.equal(page.context.voteBoardComplete.value, false);
});

test("a complete or confirmed empty vote board replaces the previous board", async () => {
  const page = pageContext([
    { apexVoteList: [{ teamId: "complete" }], last: true },
    { apexVoteList: [], last: true },
  ]);
  await page.fetchVoteBoard();
  assert.equal(page.currentVoteBoard.value[0].teamId, "complete");
  assert.equal(page.context.voteBoardComplete.value, true);
  await page.fetchVoteBoard();
  assert.equal(page.currentVoteBoard.value.length, 0);
  assert.equal(page.context.voteBoardComplete.value, true);
});

test("a late vote board cannot overwrite the latest refresh for the same round", async () => {
  const oldResponse = Promise.withResolvers();
  const page = pageContext([oldResponse.promise, limited()]);
  const previous = page.currentVoteBoard.value;
  const oldRequest = page.fetchVoteBoard();
  await page.fetchVoteBoard();
  assert.equal(page.context.voteBoardComplete.value, false);

  oldResponse.resolve({ apexVoteList: [{ teamId: "stale" }], last: true });
  await oldRequest;
  assert.equal(page.currentVoteBoard.value, previous);
  assert.equal(page.context.voteBoardComplete.value, false);
});

function batchApexDeps(ids, sendMessageWithPromise) {
  return {
    selectedTokens: { value: ids },
    tokens: { value: ids.map((id) => ({ id, name: id })) },
    tokenStatus: { value: {} },
    isRunning: { value: false },
    shouldStop: { value: false },
    ensureConnection: async () => {},
    releaseConnectionSlot() {},
    addLog() {},
    message: { success() {}, warning() {} },
    currentRunningTokenId: { value: null },
    tokenStore: {
      closeWebSocketConnection() {},
      async sendMessageWithPromise(id, cmd, ...args) {
        if (cmd === "role_getroleinfo")
          return { role: { levelId: 6001, level: 100 } };
        return sendMessageWithPromise(id, cmd, ...args);
      },
    },
  };
}

test("batch guessing processes every open round when schedule windows overlap", async () => {
  const requests = [];
  const picks = [];
  const autoGuess = await loadAutoGuess({
    scheduleState: (scheduleId) =>
      ({ 10: "Unlocked", 20: "Locked", 30: "Completed" })[scheduleId],
    advanceNum: 1,
  });
  const { createTasksApex } = await loadModule(
    new URL("../src/utils/batch/tasksApex.js", import.meta.url),
    {
      "./connectTask.js": connect,
      "@/utils/apexAutoGuess": autoGuess,
      "@/utils/apexAutoCheer": {
        runApexAutoCheer: () =>
          assert.fail("guessing must not spend drumsticks"),
      },
    },
  );
  const deps = batchApexDeps(["test"], async (id, cmd, params) => {
    assert.equal(id, "test");
    if (cmd === "apex_getroleinfo") return { apexRoleInfo: { guessMap: {} } };
    if (cmd === "apex_getguesslist") {
      requests.push(params.scheduleId);
      return {
        apexGuessList: [
          [
            { teamId: `a${params.scheduleId}`, cheerCnt: 2 },
            { teamId: `b${params.scheduleId}`, cheerCnt: 1 },
          ],
        ],
        last: true,
      };
    }
    assert.equal(cmd, "apex_guess");
    picks.push(params.teamId);
    return {};
  });
  await createTasksApex(deps).batchApexGuess();
  assert.deepEqual(requests, [10, 20]);
  assert.deepEqual(picks, ["a10", "a20"]);
  assert.equal(deps.tokenStatus.value.test, "completed");
  assert.equal(deps.isRunning.value, false);
});

test("batch cheering targets each selected account once and reports partial failure", async () => {
  const ids = ["first", "second", "third"];
  const reads = [];
  const runs = [];
  const deps = batchApexDeps(ids, async (id, cmd, params, timeout) => {
    reads.push([id, cmd, params, timeout]);
    return {};
  });
  const { createTasksApex } = await loadModule(
    new URL("../src/utils/batch/tasksApex.js", import.meta.url),
    {
      "./connectTask.js": connect,
      "@/utils/apexAutoGuess": {
        runApexAutoGuess: () => assert.fail("cheering must not submit guesses"),
      },
      "@/utils/apexAutoCheer": {
        async runApexAutoCheer({ tokenId, round, send }) {
          runs.push([tokenId, round]);
          await send("apex_getroleinfo", {}, 8000);
          return {
            successCount: Number(tokenId === "first"),
            skipCount: Number(tokenId === "second"),
            failCount: Number(tokenId === "third"),
            stopped: false,
          };
        },
      },
    },
  );
  await createTasksApex(deps).batchApexVote();
  assert.deepEqual(
    runs.toSorted(),
    ids.map((id) => [id, undefined]),
  );
  assert.deepEqual(
    reads.toSorted(),
    ids.map((id) => [id, "apex_getroleinfo", {}, 8000]),
  );
  assert.deepEqual(deps.tokenStatus.value, {
    first: "completed",
    second: "completed",
    third: "failed",
  });
  assert.equal(deps.isRunning.value, false);
});

test("pagination distinguishes a page-budget stop from a completed result", async () => {
  const page = pageContext([
    { apexVoteList: [{ teamId: "partial" }], last: false },
  ]);
  const result = await page.fetchPagedList({
    cmd: "apex_getvotelist",
    params: {},
    listKey: "apexVoteList",
    timeout: 8000,
    maxPages: 1,
  });
  assert.equal(result.rows.length, 1);
  assert.equal(result.complete, false);
  assert.equal(result.interrupted, false);
});

test("missing credentials do not turn guessing pages into confirmed empty results", async () => {
  const page = pageContext([]);
  page.context.tokenStore.selectedToken = null;
  const group = {
    scheduleId: 10,
    matches: [],
    exhausted: false,
    hasMore: true,
  };
  await page.ensureBetRows(group, 2);
  assert.equal(group.exhausted, false);
  assert.deepEqual(page.calls, []);
});

test("network failure retains the previous vote board", async () => {
  const page = pageContext([new Error("connection closed")]);
  const previous = page.currentVoteBoard.value;
  await page.fetchVoteBoard();
  assert.equal(page.currentVoteBoard.value, previous);
});

const team = (teamId, cheerCnt) => ({ teamId, cheerCnt });

function guessServer(rows, { alreadyGuessed = [], pageSize = 10 } = {}) {
  const guessed = [...alreadyGuessed];
  const picks = [];
  const pages = [];
  const send = async (cmd, params) => {
    if (cmd === "apex_getroleinfo")
      return { apexRoleInfo: { guessMap: { 10: [...guessed] } } };
    if (cmd === "apex_getguesslist") {
      assert.equal(params.scheduleId, 10, "only the selected round is read");
      pages.push(params.idx);
      return {
        apexGuessList: rows.slice(params.idx, params.idx + pageSize),
        last: params.idx + pageSize >= rows.length,
      };
    }
    assert.equal(cmd, "apex_guess");
    picks.push(params.teamId);
    guessed.push(params.teamId);
    return {};
  };
  return { send, pages, picks };
}

test("auto guessing selects only the numeric support leader from each fresh page", async () => {
  const rows = [
    [team("left", "10"), team("right", "9")],
    [team("a", 0), team(2, 1)],
    [team("c", 15), team("d", 15)],
    [team("e", 0), team("f", "0")],
    [team("g", null), team("h", 12)],
    [team("i", 8), team("j", undefined)],
    [team("k", 8), team("l", -1)],
    [team("m", ""), team("n", 1)],
    [team("p", 7)],
    [team("", 8), team("q", 7)],
    [team(101, 8), team("t", 11)],
    [team("u", 20), team("already-right", 7)],
  ];
  const server = guessServer(rows, {
    alreadyGuessed: ["101", "already-right"],
    pageSize: 5,
  });
  const { runApexAutoGuess } = await loadAutoGuess();
  const result = await runApexAutoGuess({ send: server.send, round: 1 });
  assert.equal(result.successCount, 2);
  assert.equal(result.failCount, 0);
  assert.equal(result.skipCount, rows.length - 2);
  assert.deepEqual(server.pages, [0, 5, 10]);
  assert.deepEqual(server.picks, ["left", 2]);

  // A changed leader in a previously guessed match must never receive a second guess.
  rows[0][1].cheerCnt = 30;
  rows[2][1].cheerCnt = 17;
  const retry = await runApexAutoGuess({ send: server.send, round: 1 });
  assert.equal(retry.successCount, 1);
  assert.deepEqual(server.picks, ["left", 2, "d"]);
});

test("stage quota includes existing guesses and stops further submissions", async () => {
  const server = guessServer(
    [
      [team("a", 2), team("b", 1)],
      [team("c", 1), team("d", 2)],
    ],
    { alreadyGuessed: ["old"] },
  );
  const { runApexAutoGuess } = await loadAutoGuess({ advanceNum: 2 });
  await runApexAutoGuess({ send: server.send, round: 1 });
  await runApexAutoGuess({ send: server.send, round: 1 });
  assert.deepEqual(server.pages, [0]);
  assert.deepEqual(server.picks, ["a"]);
});

test("a final with a known winner is skipped even while the stage is open", async () => {
  const server = guessServer([
    [team("leader", 25), { ...team("winner", 5), isWin: true }],
  ]);
  const { runApexAutoGuess } = await loadAutoGuess({
    stage: 10,
    advanceNum: 1,
  });
  const result = await runApexAutoGuess({ send: server.send, round: 1 });
  assert.equal(result.skipCount, 1);
  assert.deepEqual(server.picks, []);
});

test("switching role while a guess is queued cancels its submission", async () => {
  const server = guessServer([[team("a", 1), team("b", 2)]]);
  let switched = false;
  const { runApexAutoGuess } = await loadAutoGuess({
    runAction: (action, task) => {
      if (action === "guess") switched = true;
      return task(3000);
    },
  });
  const result = await runApexAutoGuess({
    send: server.send,
    round: 1,
    shouldStop: () => switched,
  });
  assert.equal(result.stopped, true);
  assert.equal(result.successCount, 0);
  assert.deepEqual(server.picks, []);
});

test("a stage closing during the queue wait prevents a late guess", async () => {
  const server = guessServer([[team("a", 1), team("b", 2)]]);
  let state = "Locked";
  const { runApexAutoGuess } = await loadAutoGuess({
    scheduleState: () => state,
    runAction: (action, task) => {
      if (action === "guess") state = "Completed";
      return task(3000);
    },
  });
  const result = await runApexAutoGuess({ send: server.send, round: 1 });
  assert.equal(result.successCount, 0);
  assert.deepEqual(server.picks, []);
});

test("an unconfirmed guess stops the run and a retry reads the server record", async () => {
  const server = guessServer([
    [team("a", 3), team("b", 1)],
    [team("c", 1), team("d", 3)],
  ]);
  const { runApexAutoGuess } = await loadAutoGuess();
  const first = await runApexAutoGuess({
    round: 1,
    send: async (cmd, params) => {
      const response = await server.send(cmd, params);
      if (cmd === "apex_guess") throw new Error("response timed out");
      return response;
    },
  });
  assert.equal(first.successCount, 0);
  assert.equal(first.failCount, 1);
  assert.equal(first.stopped, true);
  assert.deepEqual(server.picks, ["a"]);

  const retry = await runApexAutoGuess({ send: server.send, round: 1 });
  assert.equal(retry.successCount, 1);
  assert.deepEqual(server.picks, ["a", "d"]);
});

test("overlapping runs lock only the same account and release it after failure", async () => {
  const { runApexAutoGuess } = await loadAutoGuess();
  let failConnection;
  const first = runApexAutoGuess({
    tokenId: "101",
    ensureConnection: () =>
      new Promise((_resolve, reject) => {
        failConnection = reject;
      }),
    send: () => assert.fail("the failed connection must never send"),
  });
  const server = guessServer([[team("a", 2), team("b", 1)]]);
  const logs = [];
  let connectionAttempts = 0;
  const options = {
    tokenId: 101,
    round: 1,
    send: server.send,
    ensureConnection: async () => {
      connectionAttempts++;
    },
    onLog: (text) => logs.push(text),
  };
  const overlapping = await runApexAutoGuess(options);
  assert.equal(overlapping.stopped, true);
  assert.match(logs.join(" "), /该账号正在执行盐山自动竞猜/);
  assert.equal(connectionAttempts, 0);
  assert.deepEqual(server.picks, []);

  const other = guessServer([[team("c", 1), team("d", 8)]]);
  const parallel = await runApexAutoGuess({
    tokenId: "202",
    round: 1,
    send: other.send,
  });
  assert.equal(parallel.successCount, 1);
  failConnection(new Error("offline"));
  assert.equal((await first).failCount, 1);

  const retry = await runApexAutoGuess(options);
  assert.equal(retry.successCount, 1);
  assert.equal(connectionAttempts, 1);
  assert.deepEqual(server.picks, ["a"]);
});
