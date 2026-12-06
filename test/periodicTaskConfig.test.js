import assert from "node:assert/strict";
import test from "node:test";
import { loadModule } from "./helpers/loadModule.js";

async function fixture(fetch) {
  return loadModule(
    new URL("../src/utils/periodicTaskConfig.js", import.meta.url),
    {},
    { fetch, AbortSignal },
  );
}

test("periodic config refreshes the manifest but shares version downloads and retains full tables", async () => {
  let version = "v1";
  const urls = [];
  const { loadPeriodicTaskConfig } = await fixture(async (url, options) => {
    urls.push(url);
    if (url.endsWith("version.json")) {
      assert.equal(options.cache, "no-store");
      return { ok: true, json: async () => ({ version }) };
    }
    return {
      ok: true,
      json: async () => ({ LegacyConstant: { minDreamDustCollect: 60 } }),
    };
  });
  const [a, b] = await Promise.all([
    loadPeriodicTaskConfig(),
    loadPeriodicTaskConfig(),
  ]);
  assert.equal(a, b);
  assert.equal(a.LegacyConstant.minDreamDustCollect, 60);
  assert.equal(urls.filter((url) => url.endsWith("config.json")).length, 1);
  version = "v2";
  await loadPeriodicTaskConfig();
  assert.ok(urls.at(-1).includes("/v2/"));
});

test("failed config downloads are evicted and malformed manifest paths never fetch a config", async () => {
  let fail = true;
  let badVersion = false;
  let downloads = 0;
  const { loadPeriodicTaskConfig } = await fixture(async (url) => {
    if (url.endsWith("version.json"))
      return {
        ok: true,
        json: async () => ({ version: badVersion ? "../bad" : "v1" }),
      };
    downloads++;
    return { ok: !fail, json: async () => ({}) };
  });
  await assert.rejects(loadPeriodicTaskConfig(), /下载/);
  fail = false;
  await loadPeriodicTaskConfig();
  assert.equal(downloads, 2);
  badVersion = true;
  await assert.rejects(loadPeriodicTaskConfig(), /版本无效/);
  assert.equal(downloads, 2);
});
