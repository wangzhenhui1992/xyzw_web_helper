import assert from "node:assert/strict";
import { test } from "node:test";
import { createPinia, defineStore, setActivePinia } from "pinia";
import { computed, ref } from "vue";
import * as tokenImport from "../src/utils/tokenImport.js";
import { loadModule } from "./helpers/loadModule.js";

test("扫码登录编号可跨区服共用，区服角色身份取自选服列表", () => {
  const login = { roleToken: "synthetic-role-token", roleId: 71001 };
  for (const role of [
    { roleId: 201, serverId: 1027 },
    { roleId: "202", serverId: "1001027" },
  ]) {
    assert.equal(tokenImport.validQrCredentials(login, role), true);
    assert.equal(
      tokenImport.validQrCredentials(
        { ...login, serverId: Number(role.serverId) },
        role,
      ),
      true,
    );
  }
});

test("扫码导入拒绝不同区服、错误的直接凭据和畸形编号", () => {
  const role = { roleId: 201, serverId: 1001027 };
  const valid = (data) => tokenImport.validQrCredentials(data, role);
  const login = { roleToken: "synthetic-role-token", roleId: 71001 };
  assert.equal(valid({ ...login, serverId: 1027 }), false);
  for (const key of ["token", "gameToken"]) {
    const direct = { [key]: "synthetic-direct-token" };
    assert.equal(valid(direct), true);
    assert.equal(valid({ ...direct, roleId: "201" }), true);
    assert.equal(valid({ ...direct, roleId: 71001 }), false);
    assert.equal(valid({ ...direct, ...login }), false);
  }
  for (const id of [
    0,
    -1,
    "01",
    [201],
    true,
    1.1,
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    assert.equal(valid({ ...login, roleId: id }), false);
    assert.equal(tokenImport.validQrRole({ ...role, roleId: id }), false);
    assert.equal(tokenImport.validQrRole({ ...role, serverId: id }), false);
  }
  for (const roleToken of [" ", 1, null, [], {}])
    assert.equal(valid({ roleToken, roleId: 71001 }), false);
  assert.equal(valid({ ...login, serverId: [role.serverId] }), false);
});

test("微信扫码和抖音版的两种扫码都保留 BIN 刷新能力，手动升级只延长存储", () => {
  for (const method of ["wxQrcode", "dyWxQrcode", "dyQrcode"]) {
    assert.equal(tokenImport.isQrMethod(method), true);
    assert.equal(tokenImport.isDouyinMethod(method), method !== "wxQrcode");
    assert.equal(tokenImport.usesBinRefresh(method), true);
    assert.equal(tokenImport.canRefreshMethod(method), true);
    assert.equal(tokenImport.isPermanentToken({ importMethod: method }), true);
  }
  for (const method of ["bin", "mobile", "url", "wxForceLogout"]) {
    assert.equal(tokenImport.isQrMethod(method), false);
    assert.equal(
      tokenImport.usesBinRefresh(method),
      ["bin", "mobile"].includes(method),
    );
    assert.equal(tokenImport.canRefreshMethod(method), true);
    assert.equal(tokenImport.isPermanentToken({ importMethod: method }), true);
  }
  for (const method of ["manual", undefined, "unknown"]) {
    assert.equal(tokenImport.canRefreshMethod(method), false);
    assert.equal(tokenImport.isPermanentToken({ importMethod: method }), false);
    assert.equal(
      tokenImport.isPermanentToken({
        importMethod: method,
        upgradedToPermanent: true,
      }),
      true,
    );
  }
});

test("恢复备份时两种抖音扫码角色都不受 24 小时清理影响", async () => {
  setActivePinia(createPinia());
  const deleted = [];
  const records = Object.fromEntries(
    ["dyWxQrcode", "dyQrcode", "manual"].map((importMethod) => [
      importMethod,
      { importMethod, lastUsed: "2020-01-01T00:00:00Z" },
    ]),
  );
  const { useLocalTokenStore } = await loadModule(
    new URL("../src/stores/localTokenManager.js", import.meta.url),
    {
      pinia: { defineStore },
      vue: { computed, ref },
      "@/utils/tokenDb": {
        getUserToken: async () => null,
        getAllGameTokens: async () => records,
        deleteGameToken: async (id) => deleted.push(id),
      },
      "@/utils/tokenImport": tokenImport,
    },
  );
  const store = useLocalTokenStore();
  await store.initTokenManager();
  assert.deepEqual(Object.keys(store.gameTokens), ["dyWxQrcode", "dyQrcode"]);
  assert.deepEqual(deleted, ["manual"]);
});

test("普通导入只新增可识别角色，忽略重复凭据、跨角色计划和原有设置", () => {
  const original = {
    id: "a",
    name: "角色甲",
    token: "fixture-token-1",
    roleId: 1,
  };
  const added = {
    id: "b",
    name: "角色乙",
    token: "fixture-token-2",
    roleId: 2,
    importMethod: "wxQrcode",
  };
  for (const tokens of [
    [],
    [null],
    [{ ...added, token: " " }],
    [{ ...added, name: " " }],
    [{ ...added, id: "__proto__" }],
    [added, added],
  ])
    assert.throws(() => tokenImport.previewTokenImport({ tokens }, [original]));
  const task = {
    id: "test",
    name: "测试",
    enabled: true,
    selectedTokens: ["b"],
    selectedTasks: ["send"],
  };
  const {
    added: newRoles,
    skipped,
    missing,
    tasks,
    settings,
  } = tokenImport.previewTokenImport(
    {
      tokens: [
        original,
        { ...added, id: "c", token: original.token },
        { ...added, id: "d", roleId: 1 },
        added,
      ],
      scheduledTasks: [
        task,
        { ...task, id: "mixed", selectedTokens: ["a", "b"] },
      ],
      batchSettings: { actions: 4 },
      tokenSettings: ["a", "b"].map((tokenId) => ({
        tokenId,
        settings: { payRecruit: true, costsReviewed: true },
      })),
    },
    [original],
    new Map([["batchSettings", "{}"]]),
  );
  assert.deepEqual(newRoles, [added]);
  assert.equal(skipped.length, 3);
  assert.deepEqual(missing, [added]);
  assert.deepEqual(tasks, [{ ...task, enabled: false }]);
  assert.deepEqual([...settings.keys()], ["daily-settings:b"]);
  assert.equal(
    JSON.parse(settings.get("daily-settings:b")).costsReviewed,
    false,
  );
});

test("删除角色会清理选中项和分组并暂停范围发生变化的前台计划", () => {
  const records = new Map([
    ["selectedTokenId", "a"],
    ["selectedRoleInfo", "{}"],
    ["tokenGroups", JSON.stringify([{ id: "g", tokenIds: ["a", "b"] }])],
    [
      "scheduledTasks",
      JSON.stringify([
        { id: "x", enabled: true, selectedTokens: ["a", "b"] },
        { id: "y", enabled: true, selectedTokens: ["b"] },
      ]),
    ],
  ]);
  tokenImport.pruneRoleReferences(records, new Set(["b"]));
  assert.equal(records.has("selectedTokenId"), false);
  assert.equal(records.has("selectedRoleInfo"), false);
  assert.deepEqual(JSON.parse(records.get("tokenGroups"))[0].tokenIds, ["b"]);
  assert.deepEqual(
    JSON.parse(records.get("scheduledTasks")).map((t) => t.enabled),
    [false, true],
  );
});

test("游戏窗口按角色和渠道取 BIN，微信和手机可临时生成，抖音只查对应 ID", () => {
  const saved = {
    roleId: 21,
    serverId: "1027",
    id: "one",
    combUser: { synthetic: true },
  };
  const read = (id) => {
    assert.equal(id, "one");
    return "raw";
  };
  const make = (comb, server) => {
    assert.equal(comb, saved.combUser);
    assert.equal(server, "1027");
    return "generated";
  };
  for (const importMethod of ["wxQrcode", "mobile"])
    assert.equal(
      tokenImport.roleLoginBin({ ...saved, importMethod }, read, make),
      "generated",
    );
  assert.equal(
    tokenImport.roleLoginBin(
      { ...saved, importMethod: "dyQrcode" },
      read,
      make,
    ),
    "raw",
  );
  assert.throws(
    () => tokenImport.roleLoginBin({ ...saved, serverId: null }, read, make),
    /区服/,
  );
  assert.equal(tokenImport.roleLoginBin({ id: "one" }, read, make), "raw");
});
test("扫码托管回执丢失后按游戏角色对账，不能仅凭相同本地编号认定成功", () => {
  const role = { id: "one", roleId: 21 };
  const match = { id: "two", gameId: "21" };
  const mismatch = { id: "one", gameId: "23" };
  assert.equal(tokenImport.hostedMatch(role, [mismatch]), undefined);
  assert.equal(tokenImport.hostedMatch(role, [mismatch, match]), match);
});
