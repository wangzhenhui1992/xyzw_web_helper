import assert from "node:assert/strict";
import { test } from "node:test";
import { createPinia, defineStore, setActivePinia } from "pinia";
import {
  computed,
  markRaw,
  onScopeDispose,
  ref,
  shallowReactive,
  watch,
} from "vue";
import * as tokenImport from "../src/utils/tokenImport.js";
import { loadModule } from "./helpers/loadModule.js";

async function fixture({
  autoOpen = true,
  refreshToken,
  getArrayBuffer,
  transformToken,
} = {}) {
  setActivePinia(createPinia());
  const logger = new Proxy({}, { get: () => () => {} });
  const clients = [];
  const storage = new Map();
  class FakeClient {
    init() {
      clients.push(this);
      if (autoOpen) this.onConnect();
    }
    disconnect() {}
    send() {}
    async sendWithPromise() {
      await this.receive({
        cmd: "role_getroleinforesp",
        getData: () => ({ role: { roleId: 123 } }),
      });
    }
    setMessageListener(listener) {
      this.receive = listener;
    }
  }
  const module = await loadModule(
    new URL("../src/stores/tokenStore.ts", import.meta.url),
    {
      "@/persistence/store": {
        useWorkspaceRef: (key, value) => ref(value),
        persistence: { locked: false },
        commitRoleEdit: async (update) => update(new Map()),
      },
      "@/persistence/temporary": {
        coordinateTabs: () => () => {},
        connectionStorage: {
          getItem: (k) => storage.get(k),
          setItem: (k, v) => storage.set(k, v),
          removeItem: (k) => storage.delete(k),
          clear: () => storage.clear(),
        },
      },
      pinia: { defineStore },
      vue: { computed, markRaw, onScopeDispose, ref, shallowReactive, watch },
      "@/hooks/useIndexedDB": {
        default: () => ({ getArrayBuffer, deleteArrayBuffer: async () => {} }),
      },
      "@/router": {
        default: { currentRoute: ref({ path: "/admin/game-features" }) },
      },
      "@/tasks/api": { foreground: async () => {} },
      "@/utils/bonProtocol": { g_utils: {} },
      "@/utils/logger": {
        gameLogger: logger,
        tokenLogger: logger,
        wsLogger: logger,
      },
      "@/utils/randomSeed": {},
      "@/utils/token": { transformToken },
      "@/utils/tokenImport": tokenImport,
      "@/utils/wechatForceLogout": {
        refreshTokenFromCombUser: refreshToken,
        roleIndexFromServerId: () => 0,
      },
      "@/utils/xyzwWebSocket": { XyzwWebSocketClient: FakeClient },
      "./events/index.js": {
        $emit: {},
        emitPlus: (cmd, data) => {
          data.gameData.value.roleInfo = data.body;
        },
      },
    },
    {
      window: { location: { href: "http://localhost/admin/game-features" } },
      localStorage: {
        getItem: (key) => storage.get(key),
        removeItem: (key) => storage.delete(key),
      },
    },
  );
  const store = module.useTokenStore();
  const calls = [];
  for (const id of ["role-a", "role-b"]) {
    store.addToken({ id, name: id, token: `synthetic-token-${id}` });
    store.wsConnections[id] = {
      status: "connected",
      client: {
        sendWithPromise: async (cmd, params) => {
          calls.push({ id, cmd, params });
          return { role: { name: id } };
        },
      },
    };
  }
  return { store, calls, clients, storage };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

async function connectedRole(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { store, clients, storage } = await fixture({ autoOpen: false });
  delete store.wsConnections["role-a"];
  store.selectToken("role-a");
  await flush();
  clients[0].onConnect();
  return { store, clients, storage };
}

test("当前角色意外掉线后按 2、5、10、30 秒重试，连续握手失败后停止", async (t) => {
  const { store, clients } = await connectedRole(t);
  for (const [index, delay] of [2000, 5000, 10000, 30000].entries()) {
    clients[index].onError(new Error("network"));
    await clients[index].onDisconnect({ code: 1006 });
    t.mock.timers.tick(delay - 1);
    await flush();
    assert.equal(clients.length, index + 1);
    t.mock.timers.tick(1);
    await flush();
    assert.equal(clients.length, index + 2);
    assert.equal(store.getWebSocketStatus("role-a"), "connecting");
  }
  await clients.at(-1).onDisconnect({ code: 1006 });
  t.mock.timers.tick(60000);
  await flush();
  assert.equal(clients.length, 5);
  assert.equal(store.getWebSocketStatus("role-a"), "disconnected");
  assert.equal(store.reconnectingTokenId, null);
});

test("重连成功后下次掉线从 2 秒开始，旧连接事件不影响新连接", async (t) => {
  const { store, clients } = await connectedRole(t);
  await clients[0].onDisconnect({ code: 1012 });
  t.mock.timers.tick(2000);
  await flush();
  clients[1].onConnect();
  await clients[0].onDisconnect({ code: 1006 });
  assert.equal(store.getWebSocketStatus("role-a"), "connected");
  await clients[1].onDisconnect({ code: 1006 });
  t.mock.timers.tick(2000);
  await flush();
  assert.equal(clients.length, 3);
});

for (const action of [
  "切换角色",
  "手动断开",
  "移除角色",
  "手动重连",
  "销毁 store",
]) {
  test(`等待重连时${action}会取消定时重试`, async (t) => {
    const { store, clients } = await connectedRole(t);
    await clients[0].onDisconnect({ code: 1006 });
    assert.equal(store.reconnectingTokenId, "role-a");
    if (action === "切换角色") store.selectToken("role-b");
    if (action === "手动断开") store.closeWebSocketConnection("role-a");
    if (action === "移除角色") await store.removeToken("role-a");
    if (action === "手动重连") store.selectToken("role-a");
    if (action === "销毁 store") store.$dispose();
    await flush();
    assert.equal(store.reconnectingTokenId, null);
    t.mock.timers.tick(60000);
    await flush();
    assert.equal(clients.length, action === "手动重连" ? 2 : 1);
    if (action === "切换角色") assert.equal(store.selectedToken.id, "role-b");
  });
}

test("正常关闭、策略拒绝、异地登录或后台角色断开时不抢连", async (t) => {
  const { store, clients } = await connectedRole(t);
  for (const event of [
    { code: 1000 },
    { code: 1008 },
    { code: 4001 },
    { code: 1001, reason: "账号已在其他设备登录" },
  ]) {
    await clients[0].onDisconnect(event);
    t.mock.timers.tick(60000);
    await flush();
    assert.equal(clients.length, 1);
    clients[0].onConnect();
  }
  store.selectToken("role-b");
  await clients[0].onDisconnect({ code: 1006 });
  t.mock.timers.tick(60000);
  await flush();
  assert.equal(clients.length, 1);
  assert.equal(store.selectedToken.id, "role-b");
});

test("已收到异地登录提示，随后的无原因异常关闭不会抢连", async (t) => {
  const { store, clients } = await connectedRole(t);
  await clients[0].receive({ error: "账号异地登录" });
  await clients[0].onDisconnect({ code: 1006 });
  assert.equal(store.reconnectingTokenId, null);
});

test("等待期间另一标签页接管角色，不再新建连接", async (t) => {
  const { store, clients, storage } = await connectedRole(t);
  await clients[0].onDisconnect({ code: 1006 });
  storage.set(
    "ws_connection_role-a",
    JSON.stringify({
      sessionId: "other",
      timestamp: Date.now(),
      action: "connected",
    }),
  );
  t.mock.timers.tick(2000);
  await flush();
  assert.equal(store.reconnectingTokenId, null);
  assert.equal(clients.length, 1);
});

test("抖音版两种扫码角色长期保留，断线只按角色 ID 取 BIN，不使用旧微信凭据或同名角色", async () => {
  for (const importMethod of ["dyWxQrcode", "dyQrcode"]) {
    for (const available of [true, false]) {
      const reads = [];
      const bin = new ArrayBuffer(8);
      const { store, clients } = await fixture({
        autoOpen: false,
        getArrayBuffer: async (id) => {
          reads.push(id);
          return available ? bin : null;
        },
        transformToken: async (data) =>
          data === bin ? "synthetic-refreshed" : "wrong",
        refreshToken: async () => ({ token: "wrong", role: { serverId: 1 } }),
      });
      delete store.wsConnections["role-a"];
      store.updateToken("role-a", {
        name: "同名角色",
        importMethod,
        lastUsed: "2020-01-01T00:00:00Z",
        combUser: { id: "legacy" },
      });
      assert.equal(await store.cleanExpiredTokens(), 0);
      assert.equal(store.upgradeTokenToPermanent("role-a"), false);
      store.selectToken("role-a");
      await flush();
      const closed = clients[0].onDisconnect({ code: 1006 });
      store.selectToken("role-b");
      await closed;
      await flush();
      assert.deepEqual(reads, ["role-a"]);
      assert.equal(
        store.gameTokens[0].token,
        available ? "synthetic-refreshed" : "synthetic-token-role-a",
      );
      assert.equal(store.selectedToken.id, "role-b");
    }
  }
});

test("首次握手失败仍会刷新凭据，刷新期间切换角色不会切回原角色", async () => {
  let finishRefresh;
  const { store, clients } = await fixture({
    autoOpen: false,
    refreshToken: () =>
      new Promise((resolve) => {
        finishRefresh = resolve;
      }),
  });
  delete store.wsConnections["role-a"];
  store.updateToken("role-a", { combUser: { id: "synthetic" } });
  store.selectToken("role-a");
  await flush();
  const closed = clients[0].onDisconnect({ code: 1006 });
  store.selectToken("role-b");
  finishRefresh({ token: "refreshed-role-a", role: { serverId: 1 } });
  await closed;
  await flush();
  assert.equal(store.selectedToken.id, "role-b");
  assert.equal(store.gameTokens[0].token, "refreshed-role-a");
  assert.equal(clients.length, 1);
});

test("switching roles immediately selects only that role's game data", async () => {
  const { store } = await fixture();
  store.selectToken("role-a");
  await store.sendGetRoleInfo("role-a");
  store.gameData.presetTeam = { presetTeamInfo: { useTeamId: 3 } };
  store.selectToken("role-b");
  assert.equal(store.selectedToken.id, "role-b");
  assert.equal(store.selectedTokenRoleInfo, null);
  assert.equal(store.gameData.presetTeam, null);
  await store.sendGetRoleInfo("role-b");
  assert.equal(store.selectedTokenRoleInfo.role.name, "role-b");
  store.selectToken("role-a");
  assert.equal(store.selectedTokenRoleInfo.role.name, "role-a");
  assert.equal(store.gameData.presetTeam.presetTeamInfo.useTeamId, 3);
});

test("a late role response cannot replace the newly selected role's data", async () => {
  const { store } = await fixture();
  let resolveRoleA;
  store.wsConnections["role-a"].client.sendWithPromise = () =>
    new Promise((resolve) => {
      resolveRoleA = resolve;
    });
  store.selectToken("role-a");
  const pending = store.sendGetRoleInfo("role-a");
  store.selectToken("role-b");
  await store.sendGetRoleInfo("role-b");
  resolveRoleA({ role: { name: "late-role-a" } });
  await pending;
  assert.equal(store.selectedTokenRoleInfo.role.name, "role-b");
  store.selectToken("role-a");
  assert.equal(store.selectedTokenRoleInfo.role.name, "late-role-a");
});

test("battle versions follow the command's role even after selection changes", async () => {
  const { store, calls } = await fixture();
  store.selectToken("role-a");
  store.setBattleVersion(11, "role-a");
  store.selectToken("role-b");
  store.setBattleVersion(22, "role-b");
  store.setBattleVersion(12, "role-a");
  assert.equal(store.getBattleVersion(), 22);
  await store.sendMessageWithPromise("role-a", "fight_starttower");
  await store.sendMessageWithPromise("role-b", "fight_starttower");
  assert.deepEqual(
    calls.map(({ params }) => params.battleVersion),
    [12, 22],
  );
});

test("selecting a connected role twice preserves its connection", async () => {
  const { store } = await fixture();
  const connection = store.wsConnections["role-a"];
  store.selectToken("role-a");
  store.selectToken("role-a");
  assert.equal(store.wsConnections["role-a"], connection);
  assert.equal(store.getWebSocketStatus("role-a"), "connected");
});

test("late formation updates remain attached to the requested role", async () => {
  const { store } = await fixture();
  store.selectToken("role-b");
  store.setPresetTeam("role-a", { presetTeamInfo: { useTeamId: 5 } });
  assert.equal(store.gameData.presetTeam, null);
  store.selectToken("role-a");
  assert.equal(store.gameData.presetTeam.presetTeamInfo.useTeamId, 5);
});

test("background socket events update their own role without replacing the active role", async () => {
  const { store } = await fixture();
  delete store.wsConnections["role-a"];
  const client = await store.createWebSocketConnection(
    "role-a",
    "synthetic-token-role-a",
    "wss://game-test.invalid/ws",
  );
  assert.ok(client);
  assert.equal(store.getWebSocketClient("role-a"), client);
  store.selectToken("role-b");
  await store.sendGetRoleInfo("role-b");
  await client.receive({
    cmd: "role_getroleinforesp",
    getData: () => ({ role: { name: "background-role-a" } }),
  });
  assert.equal(store.selectedTokenRoleInfo.role.name, "role-b");
  store.selectToken("role-a");
  assert.equal(store.selectedTokenRoleInfo.role.name, "background-role-a");
});

test("九个角色常驻，切号不抢连接，掉线各自重试五次后等一小时", async (t) => {
  const { store, clients } = await connectedRole(t);
  delete store.wsConnections["role-b"];
  for (let i = 2; i < 9; i++)
    store.addToken({
      id: `role-${i}`,
      name: `role-${i}`,
      token: `synthetic-token-${i}`,
    });
  for (const role of store.gameTokens) await store.keepRoleOnline(role.id);
  assert.equal(clients.length, 9);
  for (const client of clients.slice(1)) client.onConnect();
  store.selectToken("role-b");
  for (const client of clients.slice(0, 2))
    await client.onDisconnect({ code: 1006 });
  store.selectToken("role-a");
  await store.keepRoleOnline("role-a");
  store.selectToken("role-8");
  assert.equal(clients.length, 9);
  for (let attempt = 1; attempt <= 5; attempt++) {
    assert.equal(store.reconnectState("role-a").attempt, attempt);
    t.mock.timers.tick(15000);
    await flush();
    if (attempt === 1) {
      assert.equal(clients.length, 11);
      store.getWebSocketClient("role-b").onConnect();
    }
    await store.wsConnections["role-a"].client.onDisconnect({ code: 1006 });
  }
  assert.equal(store.reconnectState("role-a").cooldown, true);
  assert.equal(store.getWebSocketStatus("role-b"), "connected");
  t.mock.timers.tick(3599999);
  await flush();
  assert.equal(clients.length, 15);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(clients.length, 16);
  clients.at(-1).onConnect();
  await clients.at(-1).receive({
    cmd: "role_getroleinforesp",
    getData: () => ({ role: { name: "role-a" } }),
  });
  await clients.at(-1).onDisconnect({ code: 1006 });

  assert.equal(store.reconnectState("role-a").attempt, 1);
  await store.closeWebSocketConnectionAsync("role-a");
  await store
    .getWebSocketClient("role-b")
    .onDisconnect({ code: 1000, reason: "异地登录" });
  assert.equal(store.isKeptOnline("role-b"), false);
  t.mock.timers.tick(3600000);
  await flush();
  assert.equal(clients.length, 16);
});
