import { loadPeriodicTaskConfig } from "../utils/periodicTaskConfig.js";
import { TaskError } from "./run.js";

// The /data feed omits costs. Trust the checked supplementary tables only for
// the audited Android bundle, and keep using the server's real-time progress.
let cached;
async function load() {
  const raw = await loadPeriodicTaskConfig();
  let versions, battleVersion;
  try {
    const res = await fetch(
      "https://xxz-xyzw.hortorgames.com/login/manifest?platform=hortor&version=0.36.0-android",
      { signal: AbortSignal.timeout(10000) },
    );
    if (res.ok) {
      const { body } = await res.json();
      versions = JSON.parse(body.bundleVers);
      battleVersion = body.battleVersion;
    }
  } catch {
    /* An unavailable manifest disables cost-sensitive actions. */
  }
  const extra =
    versions?.config === "71fa9"
      ? {
          // Audited StoreConf 1, single-item prices in gold bricks. Refresh
          // costs are separate and never authorize a purchase.
          blackMarketOrder: Array.from({ length: 16 }, (_, i) => i + 1),
          GoodsConf: Object.fromEntries(
            [
              400, 375, 625, 300, 200, 2500, 400, 300, 200, 1000, 1000, 2500,
              300, 1600, 500, 800,
            ].map((price, i) => [
              i + 1,
              {
                id: i + 1,
                price,
                coin: 3,
                costItemID: 0,
                limit: 1,
                ...(i === 0 && {
                  merchandise: [{ type: 3, itemId: 2002, value: 2 }],
                }),
              },
            ]),
          ),
          genieConf: Object.fromEntries(
            [1, 2, 3, 4, 5].map((id) => [
              id,
              { id, maxLevel: id === 5 ? 10 : 17 },
            ]),
          ),
          BossLoopConfig: Object.fromEntries(
            [9905, 9901, 9902, 9903, 9904, 9905, 9904].map((id, i) => [
              i + 1,
              { id: i + 1, monsters: [id] },
            ]),
          ),
          LegionBossCostConf: {
            1: { fightId: 1, fightCost: 0 },
            2: { fightId: 2, fightCost: 0 },
          },
          CoinGetConf: {
            1: { diamondSpend: 0 },
            2: { diamondSpend: 0 },
            3: { diamondSpend: 0 },
          },
          genieSweepConf: { 1: { price: 0 }, 2: { price: 0 }, 3: { price: 0 } },
        }
      : {};
  return { raw: { ...raw, ...extra }, battleVersion };
}
export function gameConfig() {
  if (!cached || Date.now() > cached.expires) {
    const promise = load().catch(() => {
      cached = null;
      throw new TaskError("官方配置暂时不可用，未执行游戏操作");
    });
    cached = { promise, expires: Date.now() + 1800000 };
  }
  return cached.promise;
}
