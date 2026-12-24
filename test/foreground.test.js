import assert from "node:assert/strict";
import { test } from "node:test";
import { loadModule } from "./helpers/loadModule.js";

async function setup() {
  let stored = "[]";
  let active = false;
  const released = [];
  const scoped = await loadModule(
    new URL("../src/tasks/foreground.js", import.meta.url),
    {
      "@/persistence/store": {
        appStorage: {
          getItem: () => stored,
          setItem: (key, value) => {
            stored = value;
          },
        },
      },
      "@/utils/dailyTaskState": { isDailyTaskActive: () => active },
      "./api": {
        releaseForeground: (id, uncertain) => released.push({ id, uncertain }),
      },
      "./plan": { gameDay: () => "today" },
    },
  );
  const client = { promises: {}, sendQueue: [] };
  let connected = true;
  const store = {
    getWebSocketClient: () => client,
    getWebSocketStatus: () => (connected ? "connected" : "disconnected"),
    closeWebSocketConnectionAsync: async () => {
      connected = false;
    },
  };
  return {
    ...scoped,
    store,
    client,
    released,
    setActive: (v) => {
      active = v;
    },
    setStored: (v) => {
      stored = v;
    },
  };
}

test("交还前等待本机任务、未发送队列和游戏写回执，断开后才释放", async () => {
  const { store, client, handBack, setActive, released } = await setup();
  const release = () => handBack(store, "a", () => {});
  setActive(true);
  await assert.rejects(release, /执行任务/);
  setActive(false);
  client.sendQueue.push("club_attack");
  await assert.rejects(release, /等待游戏回执/);
  client.sendQueue.pop();
  client.promises[1] = { originalCmd: "club_attack" };
  await assert.rejects(release, /等待游戏回执/);
  assert.equal(store.getWebSocketStatus(), "connected");
  assert.deepEqual(released, []);
  client.promises[1] = { originalCmd: "club_getinfo" };
  client.promises[2] = { originalCmd: "fight_startlevel" };
  await release();
  assert.equal(store.getWebSocketStatus(), "disconnected");
  assert.deepEqual(released, [{ id: "a", uncertain: false }]);
});
test("缺失营地回执不能靠领奖和其他号消除，本角色游戏日内的新核实可以解除", async () => {
  const { campUnverified, recordCamp, setStored, localCache } = await setup();
  setStored('{"broken":1}');
  assert.equal(localCache().length, 0);
  recordCamp("a", { status: "deferred", reason: "没有回执" }, Date.now());
  recordCamp(
    "a",
    { status: "checked", reason: "仅领取奖励" },
    Date.now(),
    "camp",
  );
  const fresh = {
    id: "a",
    day: "today",
    results: { "camp-attack": { status: "available" } },
    start: Date.now() + 20,
  };
  assert.ok(
    campUnverified("a", [
      { ...fresh, id: "b" },
      { ...fresh, day: "yesterday" },
    ]),
  );
  assert.equal(campUnverified("a", [fresh]), false);
  const interrupted = {
    ...fresh,
    start: fresh.start + 10,
    results: { "camp-attack": { status: "running" } },
  };
  assert.ok(campUnverified("a", [fresh], [interrupted]));
});
