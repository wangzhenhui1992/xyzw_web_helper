import assert from "node:assert/strict";
import { test } from "node:test";
import { createPinia, defineStore, setActivePinia } from "pinia";
import { computed, ref } from "vue";
import * as tokenImport from "../src/utils/tokenImport.js";
import { loadModule } from "./helpers/loadModule.js";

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
