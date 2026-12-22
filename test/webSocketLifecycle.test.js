import assert from "node:assert/strict";
import test from "node:test";
import { loadModule } from "./helpers/loadModule.js";

/** Load either real client with deterministic timers and no network access. */
async function createClient(file, exportName) {
  let nextId = 0;
  const timers = new Map();
  const intervals = new Map();
  const errors = [];
  const logger = {
    info() {},
    verbose() {},
    wsMessage() {},
    warn() {},
    error(...args) {
      errors.push(args);
    },
  };
  const utils = {
    bon: {
      encode(value) {
        return value;
      },
    },
  };
  const dependencies = {
    "./commandRegistry.js": await import("../src/utils/commandRegistry.js"),
    "@/stores/cache": {
      $CacheManager: {
        getCache() {
          return {};
        },
      },
    },
    "./bonProtocol.js": { g_utils: utils },
    "./logger.js": { gameLogger: logger, wsLogger: logger },
    "./helperTaskRunner.js": { sleep: async () => {} },
  };
  const globals = {
    WebSocket: { OPEN: 1 },
    setTimeout(callback) {
      const id = ++nextId;
      timers.set(id, callback);
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    setInterval(callback) {
      const id = ++nextId;
      intervals.set(id, callback);
      return id;
    },
    clearInterval(id) {
      intervals.delete(id);
    },
  };
  const exports = await loadModule(
    new URL(`../src/utils/${file}`, import.meta.url),
    dependencies,
    globals,
  );
  const client = new exports[exportName]({
    url: "ws://example.invalid",
    utils,
  });
  client.connected = true;
  client.socket = { readyState: 1, send() {} };
  return { client, timers, intervals, errors };
}

test("black market list purchase encodes an empty body without a default goods ID", async () => {
  const { client } = await createClient(
    "xyzwWebSocket.js",
    "XyzwWebSocketClient",
  );
  assert.deepEqual(
    { ...client.registry.build("store_purchase", 0, 1, {}).body },
    {},
  );
});

test("weird tower legion reward sends its own command and resolves its response", async () => {
  const { client, timers } = await createClient(
    "xyzwWebSocket.js",
    "XyzwWebSocketClient",
  );
  const pending = client.sendWithPromise("evotower_claimlegiontask", {
    taskId: 4,
  });
  client._handlePromiseResponse({
    cmd: "evotower_claimlegiontaskresp",
    code: 0,
    body: { evoTower: { legionTaskClaimMap: { 4: true } } },
  });
  assert.equal((await pending).evoTower.legionTaskClaimMap[4], true);
  assert.equal(timers.size, 0);
});

test("营地声望奖励指令可以发出并能按命令名匹配响应", async () => {
  const { client, timers } = await createClient(
    "xyzwWebSocket.js",
    "XyzwWebSocketClient",
  );
  assert.ok(client.registry.commands.has("club_claimlevelreward"));
  const pending = client.sendWithPromise("club_claimlevelreward");
  const result = { reward: [{ itemId: 1, value: 2 }] };
  client._handlePromiseResponse({
    cmd: "Club_ClaimLevelRewardResp",
    code: 0,
    body: result,
  });
  assert.deepEqual(await pending, result);
  assert.equal(timers.size, 0);
});

for (const [file, name] of [
  ["xyzwWebSocket.js", "XyzwWebSocketClient"],
  ["xyzwLegionWarWebSocket.js", "XyzwLegionWarWebSocketClient"],
]) {
  test(`${name} clears request timers for sequence and legacy command responses`, async () => {
    const { client, timers } = await createClient(file, name);
    const first = client.sendWithPromise("role_getroleinfo");
    assert.equal(timers.size, 1);
    client._handlePromiseResponse({ resp: client.seq, code: 0, body: "first" });
    assert.equal(await first, "first");
    assert.equal(timers.size, 0);
    const second = client.sendWithPromise("role_getroleinfo");
    client._handlePromiseResponse({
      cmd: "role_getroleinforesp",
      code: 0,
      body: "second",
    });
    assert.equal(await second, "second");
    assert.equal(timers.size, 0);
  });

  test(`${name} rejects outstanding requests and clears timers on connection cleanup`, async () => {
    const { client, timers } = await createClient(file, name);
    const pending = client.sendWithPromise("role_getroleinfo");
    const rejected = assert.rejects(pending, /连接已关闭/);
    client._clearTimers();
    await rejected;
    assert.equal(timers.size, 0);
    assert.equal(Object.keys(client.promises).length, 0);
  });

  test(`${name} processes a delayed queue entry without an undefined sleep`, async () => {
    const { client, intervals, errors } = await createClient(file, name);
    client.send("heart_beat", {}, { sleep: 1 });
    client._processQueueLoop();
    await intervals.get(client.sendQueueTimer)();
    assert.equal(client.sendQueue.length, 0);
    assert.deepEqual(errors, []);
  });
}

test("本机竞技场的序号和命令名回执均保留业务错误码", async () => {
  const { client, timers } = await createClient(
    "xyzwWebSocket.js",
    "XyzwWebSocketClient",
  );
  for (const reply of [{ resp: 1 }, { cmd: "arena_startarearesp" }]) {
    const pending = client.sendWithPromise("arena_startarea");
    client._handlePromiseResponse({ ...reply, code: 200160 });
    await assert.rejects(
      pending,
      (error) => error.gameCode === 200160 && /模块未开启/.test(error.message),
    );
  }
  assert.equal(timers.size, 0);
});

test("本机常驻心跳只读探测无回执的连接，清掉旧连接且仅报一次断线", async () => {
  const { client, timers } = await createClient(
    "xyzwWebSocket.js",
    "XyzwWebSocketClient",
  );
  client.socket.close = () => {};
  const socket = client.socket;
  const closed = [];
  client.onDisconnect = (event) => closed.push(event.code);
  client.maintain = () => true;
  client.lastReceived = Date.now() - 120001;
  client.sendHeartbeat();
  client.sendHeartbeat();
  assert.equal(Object.keys(client.promises).length, 1);
  assert.equal(
    Object.values(client.promises)[0].originalCmd,
    "role_getroleinfo",
  );
  for (const callback of [...timers.values()]) callback();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(client.socket, null);
  client.dropUnresponsiveSocket(socket);
  assert.deepEqual(closed, [1006]);
});
