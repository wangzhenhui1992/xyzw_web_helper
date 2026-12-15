import { getTreasureDrawMission } from "./treasureHuntMissions.js";

const activeAccounts = new Set();
const MAX_REWARD_ROUNDS = 10;
const SIGN_DAYS = 7;
const DAILY_DRAW_TARGET = 10;
const DAY_MS = 86400000;
const gameDay = (ms) => Math.floor((ms + 8 * 3600000) / DAY_MS);
const record = (map) => (map instanceof Map ? Object.fromEntries(map) : map);

// The battle pass resets daily missions at midnight in the game's UTC+8 clock.
// Within a complete progress map, an absent mission has zero progress.
function dailyProgress(info, missionId, day) {
  if (!Number.isSafeInteger(info?.dailyTime) || info.dailyTime < 0) return null;
  const recordedDay = gameDay(info.dailyTime * 1000);
  if (recordedDay > day) return null;
  if (recordedDay === day && info.taskClaimed?.[missionId] === true)
    return DAILY_DRAW_TARGET;
  const counts = info.complete;
  if (!counts || typeof counts !== "object" || Array.isArray(counts))
    return null;
  if (recordedDay < day || !Object.hasOwn(counts, missionId)) return 0;
  const count = counts[missionId];
  return Number.isSafeInteger(count) && count >= 0
    ? Math.min(count, DAILY_DRAW_TARGET)
    : null;
}

const formatReward = (reward = []) =>
  reward
    .map((r) => {
      if (r.type === 2) return `金砖x${r.value}`;
      if (r.type === 3) return `道具${r.itemId}x${r.value}`;
      return `类型${r.type}x${r.value}`;
    })
    .join(", ");

/** Run the current treasure hunt once for one account, including batch connection setup in the account lock. */
export async function runTreasureHunt({
  tokenId,
  tokenName,
  tokenStore,
  shouldStop = () => false,
  log = () => {},
  commandDelay = 300,
  prepareConnection,
}) {
  if (activeAccounts.has(tokenId)) throw new Error("该账号正在执行换皮寻宝");
  activeAccounts.add(tokenId);

  let client;
  const today = () => gameDay(client?.serverTime || Date.now());
  function checkStopped() {
    if (shouldStop()) {
      const error = new Error("换皮寻宝已停止");
      error.interrupted = true;
      throw error;
    }
  }
  function checkConnection() {
    checkStopped();
    const status = tokenStore.getWebSocketStatus?.(tokenId);
    if (
      (status && status !== "connected") ||
      client !== tokenStore.wsConnections?.[tokenId]?.client
    ) {
      const error = new Error("账号连接已中断，换皮寻宝已停止");
      error.interrupted = true;
      throw error;
    }
  }

  // Some optional rewards are already claimed or unavailable. Cancellation and
  // connection changes must still stop the sequence even on those responses.
  async function request(command, params) {
    checkConnection();
    let response;
    let error;
    try {
      response = await tokenStore.sendMessageWithPromise(
        tokenId,
        command,
        params,
        8000,
      );
    } catch (cause) {
      error = cause;
    }
    checkConnection();
    return { response, error };
  }
  const pause = () =>
    new Promise((resolve) => setTimeout(resolve, commandDelay));

  async function fetchWarOrder(actId) {
    const { response } = await request("activity_warorderget", { actId });
    const info = record(response?.activity?.warOrderActivityInfo)?.[actId];
    if (!info) return null;
    return {
      ...info,
      complete: record(info.complete),
      taskClaimed: record(info.taskClaimed),
    };
  }
  async function findWarOrder() {
    const day = today();
    for (let offset = 0; offset < 7; offset++) {
      const base = new Date((day - offset) * DAY_MS)
        .toISOString()
        .slice(2, 10)
        .replaceAll("-", "");
      const actId = Number(`${base}1`);
      const info = await fetchWarOrder(actId);
      if (info) return { actId, base, info };
    }
    throw new Error("未找到换皮寻宝通行证，请确认活动是否开启");
  }

  async function claimTasks(actId, info) {
    const claimedMap = { ...info.taskClaimed };
    let claimed = 0;
    let skipped = 0;
    for (const [id, progress] of Object.entries(info.complete || {})) {
      if (claimedMap[id] === true || !(progress > 0)) continue;
      const { response } = await request("activity_warordertaskclaim", {
        actId,
        missionId: Number(id),
      });
      Object.assign(
        claimedMap,
        record(
          record(response?.activity?.warOrderActivityInfo)?.[actId]
            ?.taskClaimed,
        ),
      );
      if (response?.reward?.length) {
        log(
          `${tokenName} 任务${id}领取: ${formatReward(response.reward)}`,
          "success",
        );
        claimed++;
      } else {
        skipped++;
      }
      await pause();
    }
    if (claimed || skipped) {
      log(
        `${tokenName} 通行证任务: 领取 ${claimed}, 跳过 ${skipped}`,
        claimed ? "success" : "info",
      );
    }
    return claimed;
  }

  async function claimPassRewards(actId) {
    let rounds = 0;
    while (rounds < MAX_REWARD_ROUNDS) {
      const { response } = await request("activity_warorderrewardclaim", {
        actId,
      });
      if (!response?.reward?.length) break;
      log(
        `${tokenName} 通行证奖励领取: ${formatReward(response.reward)}`,
        "success",
      );
      rounds++;
      await pause();
    }
    if (rounds) log(`${tokenName} 通行证奖励: 领取 ${rounds} 次`, "success");
    return rounds;
  }

  async function buyFreeGoods(goodsId) {
    const { response, error } = await request("activity_commonbuygoods", {
      goodsId,
    });
    if (error) {
      log(`${tokenName} 免费珍宝今日已购买或不可购买`);
    } else {
      log(
        `${tokenName} 免费珍宝购买成功${response?.reward?.length ? `: ${formatReward(response.reward)}` : ""}`,
        "success",
      );
    }
    await pause();
  }

  async function claimSign(activityId) {
    let claimed = 0;
    for (let patchDay = 0; patchDay < SIGN_DAYS; patchDay++) {
      const { response } = await request("activity_claimsignreward", {
        activityId,
        patchDay,
      });
      if (response?.reward?.length) {
        log(
          `${tokenName} 点卯第${patchDay + 1}天领取: ${formatReward(response.reward)}`,
          "success",
        );
        claimed++;
      }
      await pause();
    }
    log(
      `${tokenName} 活动点卯: 领取 ${claimed} 天, 跳过 ${SIGN_DAYS - claimed} 天`,
      claimed ? "success" : "info",
    );
    return claimed;
  }

  try {
    checkStopped();
    if (prepareConnection) await prepareConnection();
    client = tokenStore.wsConnections?.[tokenId]?.client;
    const { actId, base, info } = await findWarOrder();
    let taskRewards = 0;
    let passRewards = 0;
    async function collectRewards(state) {
      taskRewards += await claimTasks(actId, state);
      passRewards += await claimPassRewards(actId);
    }
    await collectRewards(info);
    await buyFreeGoods(Number(`${base}41`));
    const signDays = await claimSign(Number(`${base}5`));

    const missionId = await getTreasureDrawMission(actId).catch(() => null);
    let latest = await fetchWarOrder(actId);
    if (latest && signDays) {
      await collectRewards(latest);
      latest = await fetchWarOrder(actId);
    }
    const startDay = today();
    let dailyDraws = missionId
      ? dailyProgress(latest, missionId, startDay)
      : null;
    let draws = 0;
    let drawNote = "";
    if (dailyDraws == null) {
      drawNote = missionId
        ? "每日寻宝进度待确认，已暂停寻宝。"
        : "未找到当期每日十次寻宝任务，已跳过寻宝。";
    } else if (dailyDraws < DAILY_DRAW_TARGET) {
      await request("activity_getlotteryinfo", {});
    }
    while (dailyDraws != null && dailyDraws < DAILY_DRAW_TARGET && !drawNote) {
      if (today() !== startDay) {
        dailyDraws = null;
        drawNote = "游戏已跨日，请重新读取今日进度。";
        break;
      }
      const before = dailyDraws;
      const { error } = await request("activity_lottery", { times: 1 });
      await pause();
      latest = await fetchWarOrder(actId);
      dailyDraws =
        today() === startDay
          ? dailyProgress(latest, missionId, startDay)
          : null;
      if (dailyDraws != null && dailyDraws > before) {
        draws++;
        log(
          `${tokenName} 今日寻宝 ${dailyDraws}/10，本次已确认 ${draws} 次`,
          "success",
        );
      }
      if (error) {
        drawNote = `寻宝已停止（${error.message || "请求失败"}）。`;
      } else if (dailyDraws == null || dailyDraws <= before) {
        drawNote = "未能确认本次寻宝进度增加，已停止继续抽取。";
      } else if (
        dailyDraws < DAILY_DRAW_TARGET &&
        (before === 0 || (before < 5 && dailyDraws >= 5))
      ) {
        // The one- and five-draw rewards can supply tickets for the remaining draws.
        await collectRewards(latest);
      }
    }
    if (drawNote) log(`${tokenName} ${drawNote}`, "warning");
    if (draws || drawNote) {
      const rewardState = latest ?? (await fetchWarOrder(actId));
      if (rewardState) await collectRewards(rewardState);
    }
    checkConnection();
    return { taskRewards, passRewards, signDays, draws, dailyDraws, drawNote };
  } finally {
    activeAccounts.delete(tokenId);
  }
}
