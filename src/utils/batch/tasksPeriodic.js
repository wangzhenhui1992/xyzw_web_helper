import { PeriodicTaskRunner } from "@/utils/periodicTaskRunner";

/** Adapt explicit-account periodic tasks to the existing batch page dependencies. */
export function createTasksPeriodic(deps) {
  const {
    selectedTokens,
    tokens,
    tokenStatus,
    isRunning,
    shouldStop,
    currentRunningTokenId,
    ensureConnection,
    releaseConnectionSlot,
    tokenStore,
    addLog,
    message,
    batchSettings,
  } = deps;

  const runBatch = async (group, label) => {
    const batch = { group, stopped: false, results: [] };
    if (isRunning.value) {
      message.warning("已有批量任务正在执行");
      return { ...batch, busy: true };
    }

    const targets = [...new Set(selectedTokens.value)].map((tokenId) => ({
      tokenId,
      tokenName:
        tokens.value.find((token) => token.id === tokenId)?.name || tokenId,
    }));
    if (!targets.length) return batch;

    const commandDelay = batchSettings.commandDelay;
    isRunning.value = true;
    shouldStop.value = false;
    for (const { tokenId } of targets) tokenStatus.value[tokenId] = "waiting";

    try {
      for (const target of targets) {
        const { tokenId, tokenName } = target;
        const row = { ...target, status: "stopped" };
        batch.results.push(row);
        if (batch.stopped || shouldStop.value) {
          batch.stopped = true;
          row.reason = "批量任务已停止，未开始执行";
          tokenStatus.value[tokenId] = "stopped";
          continue;
        }

        let ownsSlot = false;
        currentRunningTokenId.value = tokenId;
        tokenStatus.value[tokenId] = "running";
        const log = (entry) =>
          addLog({
            time: new Date().toLocaleTimeString(),
            ...entry,
            tokenId,
            tokenName,
            message: `${tokenName}: ${entry.message}`,
          });
        try {
          log({ message: `开始${label}`, type: "info" });
          await ensureConnection(
            tokenId,
            2,
            (owned) => {
              ownsSlot = owned;
            },
            false,
          );
          if (shouldStop.value) {
            batch.stopped = true;
            row.reason = "批量任务已停止，未开始执行";
          } else {
            const runner = new PeriodicTaskRunner(tokenStore, { commandDelay });
            row.summary = await runner.run(
              tokenId,
              {
                onLog: log,
                onProgress: (progress) =>
                  log({ message: `${label}进度: ${progress}%`, type: "info" }),
                onTaskResult: (task) => {
                  if (task.id !== "monthly-progress") return;
                  for (const item of task.details?.progress || []) {
                    const pending = item.reached === null;
                    const rounds =
                      item.rounds == null ? "" : `，轮数 ${item.rounds}`;
                    log({
                      message: `月度${item.name}：进度 ${item.num ?? "未知"} / ${item.target ?? "未知"}，剩余 ${item.remaining ?? "未知"}${rounds}${pending ? `；待确认：${task.reason}` : ""}`,
                      type: pending ? "warning" : "info",
                    });
                  }
                },
                shouldStop: () => shouldStop.value,
              },
              { group },
            );
            const summary = row.summary;
            if (summary.stopped) {
              batch.stopped = true;
            } else if (summary.failed > 0) {
              row.status = "failed";
            } else if (summary.deferred > 0 || summary.incomplete > 0) {
              row.status = "pending";
            } else {
              row.status = "completed";
            }
          }
        } catch (error) {
          row.error = error.message;
          if (error.interrupted || shouldStop.value) {
            batch.stopped = true;
          } else {
            row.status = "failed";
          }
          log({
            message: `${label}${row.status === "stopped" ? "停止" : "失败"}: ${row.error}`,
            type: row.status === "stopped" ? "warning" : "error",
          });
        } finally {
          tokenStatus.value[tokenId] = row.status;
          if (ownsSlot) {
            try {
              tokenStore.closeWebSocketConnection(tokenId);
            } finally {
              releaseConnectionSlot();
            }
          }
        }
      }
      batch.stopped = batch.stopped || shouldStop.value;
    } finally {
      isRunning.value = false;
      currentRunningTokenId.value = null;
    }

    if (batch.stopped) message.info(`${label}已停止`);
    else if (batch.results.some((row) => row.status !== "completed"))
      message.warning(`${label}结束，部分账号失败或待确认`);
    else message.success(`${label}完成`);
    return batch;
  };

  return {
    batchClaimWeeklyRewards: () => runBatch("weekly", "领取周奖励"),
    batchClaimActivityRewards: () => runBatch("rewards", "领取挂机与活动奖励"),
    batchCheckMonthlyProgress: () => runBatch("monthly", "核验月度进度"),
  };
}
