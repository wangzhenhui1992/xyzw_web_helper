import { getXuanwuActBase } from "./towerActId.js";

const activeAccounts = new Set();
const MAX_REWARD_ROUNDS = 10;
const SIGN_DAYS = 7;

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
    return response?.activity?.warOrderActivityInfo?.[actId];
  }
  async function findWarOrder() {
    const now = new Date();
    for (let offset = 0; offset < 7; offset++) {
      const date = new Date(now);
      date.setDate(date.getDate() - offset);
      const base = getXuanwuActBase(date);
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
        response?.activity?.warOrderActivityInfo?.[actId]?.taskClaimed,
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

  async function drawOnce() {
    const info = await request("activity_getlotteryinfo", {});
    if (!info.error) {
      log(
        `${tokenName} 抽奖信息: ${JSON.stringify(info.response?.lotteryInfo || {})}`,
      );
    }
    const { response, error } = await request("activity_lottery", { times: 1 });
    if (error) {
      log(`${tokenName} 抽奖失败: ${error.message || "未知错误"}`, "warning");
      return 0;
    }
    log(
      `${tokenName} 抽奖第1次: ${formatReward(response?.reward || []) || "无奖励"}`,
      "success",
    );
    await pause();
    return 1;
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
    let taskRewards = await claimTasks(actId, info);
    let passRewards = await claimPassRewards(actId);
    await buyFreeGoods(Number(`${base}41`));
    const draws = await drawOnce();
    const signDays = await claimSign(Number(`${base}5`));

    // 寻宝与点卯可能完成新的战令任务，再查一次领奖进度。
    if (draws || signDays) {
      const latest = await fetchWarOrder(actId);
      if (latest) {
        const extra = await claimTasks(actId, latest);
        taskRewards += extra;
        if (extra) passRewards += await claimPassRewards(actId);
      }
    }
    checkConnection();
    return { taskRewards, passRewards, signDays, draws };
  } finally {
    activeAccounts.delete(tokenId);
  }
}
