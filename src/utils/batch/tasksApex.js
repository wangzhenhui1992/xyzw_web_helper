import { runApexAutoCheer } from "@/utils/apexAutoCheer";
import { runApexAutoGuess } from "@/utils/apexAutoGuess";

export function createTasksApex(deps) {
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
  } = deps;

  const runBatch = async (actionName, run) => {
    if (isRunning.value || selectedTokens.value.length === 0) return;
    isRunning.value = true;
    shouldStop.value = false;
    const tokenIds = [...selectedTokens.value];
    tokenIds.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    const runAccount = async (tokenId) => {
      const name = tokens.value.find((t) => t.id === tokenId)?.name || tokenId;
      const log = (text, type) =>
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${name} ${text}`,
          type,
        });
      tokenStatus.value[tokenId] = "running";
      let ownsSlot = false;
      try {
        log(`开始盐山自动${actionName}`, "info");
        const result = await run({
          tokenId,
          ensureConnection: () =>
            ensureConnection(
              tokenId,
              2,
              (owned) => {
                ownsSlot = owned;
              },
              false,
            ),
          send: (cmd, params, timeout) =>
            tokenStore.sendMessageWithPromise(tokenId, cmd, params, timeout),
          shouldStop: () => shouldStop.value,
          onLog: log,
        });
        tokenStatus.value[tokenId] = result.failCount
          ? "failed"
          : result.stopped
            ? "stopped"
            : "completed";
        log(
          `${actionName}结束，成功 ${result.successCount}，跳过 ${result.skipCount}，失败 ${result.failCount}`,
          result.stopped || result.failCount ? "warning" : "success",
        );
      } catch (error) {
        tokenStatus.value[tokenId] = error.interrupted ? "stopped" : "failed";
        log(
          `盐山自动${actionName}中止：${error.message}`,
          error.interrupted ? "warning" : "error",
        );
      } finally {
        if (ownsSlot) {
          try {
            tokenStore.closeWebSocketConnection(tokenId);
          } finally {
            releaseConnectionSlot();
          }
        }
      }
    };

    try {
      await Promise.all(tokenIds.map(runAccount));
      const failed = tokenIds.filter(
        (id) => tokenStatus.value[id] === "failed",
      ).length;
      if (failed)
        message.warning(
          `批量逐鹿盐山${actionName}结束，${failed} 个账号有失败记录`,
        );
      else if (tokenIds.some((id) => tokenStatus.value[id] === "stopped"))
        message.warning(
          `部分或全部账号的盐山自动${actionName}已停止，请查看任务日志`,
        );
      else message.success(`批量逐鹿盐山${actionName}结束`);
    } finally {
      isRunning.value = false;
      currentRunningTokenId.value = null;
    }
  };

  return {
    batchApexGuess: () => runBatch("竞猜", runApexAutoGuess),
    batchApexVote: () => runBatch("助威", runApexAutoCheer),
  };
}
