import assert from "node:assert/strict";
import { test } from "node:test";
import { createPinia, defineStore, setActivePinia } from "pinia";
import { computed, ref, shallowReactive } from "vue";
import { loadModule } from "./helpers/loadModule.js";

async function fixture() {
  setActivePinia(createPinia());
  const logger = new Proxy({}, { get: () => () => {} });
  class FakeClient {
    init() {
      this.onConnect();
    }
    send() {}
    setMessageListener(listener) {
      this.receive = listener;
    }
  }
  const module = await loadModule(
    new URL("../src/stores/tokenStore.ts", import.meta.url),
    {
      "@vueuse/core": { useLocalStorage: (key, value) => ref(value) },
      pinia: { defineStore },
      vue: { computed, ref, shallowReactive },
      "@/hooks/useIndexedDB": { default: () => ({}) },
      "@/router": {
        default: { currentRoute: ref({ path: "/admin/game-features" }) },
      },
      "@/utils/bonProtocol": { g_utils: {} },
      "@/utils/logger": {
        gameLogger: logger,
        tokenLogger: logger,
        wsLogger: logger,
      },
      "@/utils/randomSeed": {},
      "@/utils/token": {},
      "@/utils/wechatForceLogout": {},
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
      localStorage: { getItem: () => null, removeItem: () => {} },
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
  return { store, calls };
}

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
