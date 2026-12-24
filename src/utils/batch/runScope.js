import { cupChoiceNotice } from "../../tasks/plan.js";
import {
  availableTasks,
  boxTypeOptions,
  fishTypeOptions,
} from "./constants.js";

// Settings from older clients enabled these three by default. They cannot
// establish that the player deliberately opted into spending resources.
export const costKeys = ["payRecruit", "openBox", "blackMarketPurchase"];
export function reviewedSettings(settings) {
  const copy = { ...settings };
  for (const key of costKeys)
    copy[key] = settings.costsReviewed === true && settings[key] === true;
  copy.apexVoteEnable = settings.apexVoteEnable === true;
  return copy;
}

export function freeSettings(settings) {
  return {
    ...settings,
    payRecruit: false,
    openBox: false,
    blackMarketPurchase: false,
    apexVoteEnable: false,
    bossTimes: Math.min(settings.bossTimes ?? 2, 2),
  };
}

export function dailyCosts(settings) {
  return [
    settings.payRecruit && "付费招募补足当日缺口（最多 2 次）",
    settings.openBox && "木质宝箱 10 个",
    settings.blackMarketPurchase &&
      "黑市按游戏清单采购 1 轮（1～15 次，可能消耗金砖）",
    settings.apexVoteEnable && "盐山助威用完可用鼓槌",
    settings.bossTimes > 2 &&
      `军团 BOSS 补至 ${settings.bossTimes} 次，超出免费次数可能消耗金砖`,
  ].filter(Boolean);
}

const extraLabels = {
  batchHeroUpgrade: "英雄升星",
  batchBookUpgrade: "图鉴升星",
  batchClaimStarRewards: "领取图鉴奖励",
  batchApexVote: "盐山助威",
  batchApexGuess: "盐山竞猜",
  batchFootballBet: "盐杯竞猜",
  batchWarGuessCheer: "月赛助威",
  legionStoreBuySkinCoins: "购买皮肤币",
};
export const taskLabel = (task) =>
  availableTasks.find(({ value }) => value === task)?.label ||
  extraLabels[task] ||
  "未识别任务";

export function actionCost(key, batch, helper, args) {
  if (key === "batchFootballBet") return cupChoiceNotice(args?.[0]);
  const box = helper?.boxType ?? batch.defaultBoxType;
  const fish = helper?.fishType ?? batch.defaultFishType;
  const costs = {
    batchOpenBox: `${boxTypeOptions.find((v) => v.value === box)?.label ?? "宝箱"} × ${helper?.count ?? batch.boxCount}`,
    batchOpenBoxByPoints: `按积分开箱至 ${helper?.targetPoints ?? batch.targetBoxPoints} 分，可能耗尽库存`,
    batchFish: `${fishTypeOptions.find((v) => v.value === fish)?.label ?? "鱼竿"} × ${helper?.count ?? batch.fishCount}`,
    batchRecruit: `消耗招募令，招募 ${helper?.count ?? batch.recruitCount} 次`,
    batchTopUpFish: "钓鱼补齐当月 320 次，可能耗尽鱼竿",
    batchTopUpArena: "竞技场补齐当月 240 场，可能耗尽门票",
    batcharenafight: "竞技场战斗 3 次，可能消耗门票",
    batchLegacyGiftSendEnhanced: `向 ${helper?.receiverId ?? batch.receiverId} 赠送功法残卷 ${helper?.quantity ?? "全部（最多 9999）"}`,
    store_purchase: "按游戏保存的完整清单采购 1 轮（1～15 次，可能消耗金砖）",
    store_syncpurchaseconfig: "替换游戏内的黑市采购清单",
    batchBuyDreamItems: `按清单购买梦境商品 ${batch.dreamPurchaseList?.length ?? 0} 项`,
    legion_storebuygoods: "用盐锭购买四圣碎片 1 次",
    legionStoreBuySkinCoins: "用盐锭购买皮肤币 5 次",
    batchApexVote: "用完当前可用鼓槌",
    batchWarGuessCheer: `助威俱乐部 ${args?.[0]}，投入 ${args?.[1]} 助威币`,
    batchGenieSweep: "使用全部现有扫荡券，扫荡已通关的最高灯神关卡",
    batchbaoku13: "最多挑战 2 次首领和 9 次宝箱，奖励需手动领取",
    batchbaoku45: "最多挑战 2 次首领",
    resetBottles: "停止并重新开始计时",
    batchUseItems: "使用怪异塔库存道具",
    batchMergeItems: "消耗怪异塔库存合成道具",
    batchXuanwuBlessing: "补至当日寻宝 10 次，消耗寻宝道具",
    batchHeroUpgrade: "消耗已有武将碎片升星",
    batchBookUpgrade: "消耗图鉴升星资源",
    batchApplyLegion: `向俱乐部 ${args?.[0]} 提交申请`,
    climbTower: "爬塔可能消耗鱼干",
    climbWeirdTower: "挑战怪异塔可能消耗体力",
  };
  return costs[key] ?? "";
}

export function selectedRoleIds(ids, roles) {
  const allowed = new Set(roles.map((r) => r.id));
  return [...new Set(Array.isArray(ids) ? ids : [ids])].filter((id) =>
    allowed.has(id),
  );
}

// Different roles can run concurrently. A role keeps its place for the full
// plan, not just for an individual step or connection attempt.
const queues = new Map();
export async function enqueueRole(id, execute) {
  const previous = queues.get(id);
  const job = (previous ?? Promise.resolve()).then(execute, execute);
  queues.set(id, job);
  try {
    return await job;
  } finally {
    if (queues.get(id) === job) queues.delete(id);
  }
}

// Validate imported and old plans as well as values typed into the form.
// An empty count must never turn into a no-op with a success receipt.
export function checkActionLimits(steps, batch, helper) {
  const counts = {
    batchOpenBox: batch.boxCount,
    batchFish: batch.fishCount,
    batchRecruit: batch.recruitCount,
  };
  for (const key of steps) {
    if (Object.hasOwn(counts, key)) {
      const count = helper ? helper.count : counts[key];
      if (!Number.isInteger(count) || count < 10 || count > 10000 || count % 10)
        throw new Error(
          `${taskLabel(key)}的数量必须为 10～10000 之间的 10 的倍数`,
        );
    }
    if (
      key === "batchOpenBox" &&
      !boxTypeOptions.some(
        ({ value }) =>
          value === (helper ? helper.boxType : batch.defaultBoxType),
      )
    )
      throw new Error("请重新选择宝箱类型");
    if (
      key === "batchFish" &&
      !fishTypeOptions.some(
        ({ value }) =>
          value === (helper ? helper.fishType : batch.defaultFishType),
      )
    )
      throw new Error("请重新选择鱼竿类型");
    if (key === "batchOpenBoxByPoints") {
      const target = helper ? helper.targetPoints : batch.targetBoxPoints;
      if (!Number.isInteger(target) || target < 1 || target > 1000000)
        throw new Error("开箱目标积分必须在 1～1000000 之间");
    }
  }
}
