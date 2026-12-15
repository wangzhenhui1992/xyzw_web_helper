import { runTreasureHunt } from "../treasureHunt.js";

/** 批量与定时任务共用的换皮寻宝入口。 */
export function createTasksXuanwuBlessing(deps) {
  const {
    selectedTokens,
    tokens,
    tokenStatus,
    isRunning,
    shouldStop,
    ensureConnection,
    releaseConnectionSlot,
    tokenStore,
    addLog,
    message,
    currentRunningTokenId,
    delayConfig,
  } = deps;

  const log = (msg, type = "info") =>
    addLog({ time: new Date().toLocaleTimeString(), message: msg, type });

  async function runForAccount(tokenId) {
    const token = tokens.value.find((t) => t.id === tokenId);
    if (!token) {
      tokenStatus.value[tokenId] = "failed";
      log("账号已移除，跳过执行", "error");
      return;
    }

    tokenStatus.value[tokenId] = "running";
    let ownsSlot = false;
    try {
      log(`=== 开始换皮寻宝: ${token.name} ===`);
      const result = await runTreasureHunt({
        tokenId,
        tokenName: token.name,
        tokenStore,
        shouldStop: () => shouldStop.value,
        commandDelay: delayConfig?.command ?? delayConfig?.action ?? 300,
        log,
        prepareConnection: () =>
          ensureConnection(tokenId, 2, (owned) => {
            ownsSlot = owned;
          }),
      });
      const reachedTarget = result.dailyDraws === 10;
      tokenStatus.value[tokenId] = reachedTarget ? "completed" : "pending";
      log(
        `${token.name} 今日寻宝 ${result.dailyDraws ?? "待确认"}/10，本次确认 ${result.draws} 次，任务奖励 ${result.taskRewards} 次，通行证奖励 ${result.passRewards} 次，点卯 ${result.signDays} 天`,
        reachedTarget ? "success" : "warning",
      );
    } catch (error) {
      tokenStatus.value[tokenId] = error.interrupted ? "stopped" : "failed";
      log(
        `${token.name} 换皮寻宝: ${error.message || "未知错误"}`,
        error.interrupted ? "warning" : "error",
      );
    } finally {
      if (ownsSlot) {
        try {
          tokenStore.closeWebSocketConnection(tokenId);
        } finally {
          releaseConnectionSlot();
        }
        log(`${token.name} 连接已关闭`);
      }
    }
  }

  // 已保存的定时任务使用这个任务标识。
  const batchXuanwuBlessing = async () => {
    if (isRunning.value || selectedTokens.value.length === 0) return;
    isRunning.value = true;
    shouldStop.value = false;
    const accountIds = [...new Set(selectedTokens.value)];
    for (const id of accountIds) tokenStatus.value[id] = "waiting";

    try {
      await Promise.all(accountIds.map(runForAccount));
    } finally {
      isRunning.value = false;
      currentRunningTokenId.value = null;
    }
    if (shouldStop.value) message.info("批量换皮寻宝已停止");
    else message.success("批量换皮寻宝结束");
  };

  return { batchXuanwuBlessing };
}
