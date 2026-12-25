import { validMarketItem } from "./dailySpend.js";

const root = "https://xxz-xyzw-res.hortorgames.com/remote/config";
const version = (v) => typeof v === "string" && /^[a-f0-9]{5}$/.test(v);
const productIds = Array.from({ length: 16 }, (_, i) => i + 1);

async function officialJson(url) {
  const response = await fetch(url, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok || response.redirected) throw new Error("官方配置无法读取");
  return response.json();
}

export async function readManifest() {
  const data = await officialJson(
    "https://xxz-xyzw.hortorgames.com/login/manifest?platform=hortor&version=0.36.0-android",
  );
  if (data?.cmd !== "Login_ManifestResp" || data.code)
    throw new Error("官方配置清单无效");
  const { bundleVers, battleVersion } = data.body;
  const { config } = JSON.parse(bundleVers);
  return { config: version(config) ? config : undefined, battleVersion };
}

// The asset index and version can change. Pin the public JSON asset's name,
// type and UUID and never follow a URL or path supplied by the index.
function assetVersion(index) {
  const entries = Object.entries(index?.paths ?? {}).filter(
    ([, entry]) => Array.isArray(entry) && entry[0] === "config_ap",
  );
  if (entries.length !== 1) return;
  const [[id, [, type]]] = entries;
  const pairs = index.versions?.import;
  if (
    index.name !== "config" ||
    index.importBase !== "import" ||
    !Array.isArray(index.types) ||
    !Array.isArray(index.uuids) ||
    !Number.isSafeInteger(type) ||
    index.types?.[type] !== "cc.JsonAsset" ||
    index.uuids?.[id] !== "18WuPN/WlMS7LJskr2jYL0" ||
    !Array.isArray(pairs) ||
    pairs.length % 2
  )
    return;
  let match;
  for (let i = 0; i < pairs.length; i += 2) {
    if (String(pairs[i]) !== id) continue;
    if (match || !Number.isSafeInteger(pairs[i]) || !version(pairs[i + 1]))
      return;
    match = pairs[i + 1];
  }
  return match;
}

async function loadMarket(config) {
  const index = await officialJson(`${root}/config.${config}.json`);
  const hash = assetVersion(index);
  if (!hash) throw new Error("未确认黑市配置版本");
  const asset = await officialJson(
    `${root}/import/18/185ae3cd-fd69-4c4b-b2c9-b24af68d82f4.${hash}.json`,
  );
  const record = asset?.[5]?.[0];
  if (
    !Array.isArray(asset) ||
    asset[3]?.[0]?.[0] !== "cc.JsonAsset" ||
    !Array.isArray(record) ||
    record[0] !== 0 ||
    record[1] !== "config_ap"
  )
    throw new Error("黑市配置类型不符");
  const { StoreConf, GoodsConf } = record[2] ?? {};
  // StoreConf.price is the refresh fee. The item's price is in GoodsConf.
  const store = StoreConf?.[1];
  const item = GoodsConf?.[1];
  if (
    store?.id !== 1 ||
    store.coin !== 3 ||
    Array.isArray(StoreConf) ||
    Array.isArray(GoodsConf) ||
    Object.keys(GoodsConf ?? {}).length !== productIds.length ||
    productIds.some((id) => {
      const row = GoodsConf[id];
      return (
        row?.id !== id || (row.position !== undefined && row.position !== id)
      );
    }) ||
    !validMarketItem(item) ||
    item.merchandise[0].weight !== 1
  )
    return null;
  return {
    blackMarketOrder: productIds,
    GoodsConf: {
      1: {
        id: 1,
        coin: 3,
        costItemID: 0,
        limit: 1,
        price: item.price,
        merchandise: [{ type: 3, itemId: 2002, value: 2 }],
      },
    },
  };
}

let cached;
export async function marketConfig() {
  let request;
  try {
    // Refresh the manifest before each quote. Only share the validated table
    // for this exact version, never the live discount or purchase count.
    const previous = cached;
    const { config } = await readManifest();
    if (!config) return {};
    if (previous !== cached && cached?.config !== config)
      return { blackMarketOrder: null };
    if (cached?.config !== config || Date.now() >= cached.expires) {
      cached = {
        config,
        expires: Date.now() + 300000,
        promise: loadMarket(config),
      };
    }
    request = cached;
    const catalog = await request.promise;
    // An explicit conflict (including a changed version during download)
    // must block buying even if the shelf itself has a complete offer.
    if (!catalog || request !== cached) {
      if (request === cached) cached = undefined;
      return { blackMarketOrder: null };
    }
    return structuredClone(catalog);
  } catch {
    if (request === cached) cached = undefined;
    return {};
  }
}
