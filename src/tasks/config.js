import { loadPeriodicTaskConfig } from "../utils/periodicTaskConfig.js";
import { readManifest } from "./marketConfig.js";
import { TaskError } from "./run.js";

export { marketConfig } from "./marketConfig.js";

// The public /data feed omits the cost tables. Only supplement the two
// audited Android versions. Black market quotes have their own freshness check.
let cached;
async function load() {
  const raw = { ...(await loadPeriodicTaskConfig()) };
  for (const key of [
    "blackMarketOrder",
    "GoodsConf",
    "genieConf",
    "BossLoopConfig",
    "LegionBossCostConf",
    "CoinGetConf",
    "genieSweepConf",
  ])
    delete raw[key];
  const { config, battleVersion } = await readManifest().catch(() => ({}));
  const extra =
    config === "71fa9" || config === "94cad"
      ? {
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
          genieSweepConf: {
            1: { paymentType: 0, price: 0 },
            2: { paymentType: 0, price: 0 },
            3: { paymentType: 0, price: 0 },
          },
        }
      : {};
  return { raw: Object.assign(raw, extra), battleVersion };
}
export function gameConfig() {
  if (!cached || Date.now() >= cached.expires) {
    // A transient manifest outage must not disable all battles for half an hour.
    const entry = { expires: Infinity };
    entry.promise = load().then(
      (data) => {
        const valid =
          Number.isSafeInteger(data.battleVersion) && data.battleVersion > 0;
        entry.expires = Date.now() + (valid ? 1800000 : 60000);
        return data;
      },
      () => {
        cached = null;
        throw new TaskError("官方配置暂时不可用，未执行游戏操作");
      },
    );
    cached = entry;
  }
  return cached.promise;
}
