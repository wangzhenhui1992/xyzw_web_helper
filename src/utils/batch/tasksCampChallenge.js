import { readCampFormation, runCampChallenge } from "../campChallenge.js";
import {
  isTaskBusinessError,
  runWithDailyTaskLock,
} from "../dailyTaskState.js";
import { connectTask } from "./connectTask.js";

/** 批量入口和定时任务共用账号设置和篝火执行器。 */
export function createTasksCampChallenge(deps) {
  const {
    selectedTokens,
    tokens,
    tokenStatus,
    isRunning,
    shouldStop,
    releaseConnectionSlot,
    tokenStore,
    addLog,
    message,
    currentRunningTokenId,
    loadSettings,
  } = deps;
  async function runForAccount(tokenId, mode) {
    const token = tokens.value.find((item) => item.id === tokenId);
    const log = (text, type = "info") =>
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `${token?.name || tokenId}：${text}`,
        type,
      });
    const checkStop = () => {
      if (shouldStop.value)
        throw Object.assign(new Error("篝火任务已停止"), { interrupted: true });
    };

    let ownsSlot = false;
    try {
      checkStop();
      tokenStatus.value[tokenId] = "running";
      await runWithDailyTaskLock(tokenId, async () => {
        const role = await connectTask(
          deps,
          tokenId,
          mode === "rewards" ? "camp" : "camp-attack",
          {
            battle: mode !== "rewards",
            onSlotChange(owned) {
              ownsSlot = owned;
            },
          },
        );
        if (!role) return;
        checkStop();
        const settings = loadSettings(tokenId);
        if (!settings) throw new Error("账号设置读取失败");

        const send = async (cmd, params = {}, timeout = 8000) => {
          checkStop();
          return tokenStore.sendMessageWithPromise(
            tokenId,
            cmd,
            params,
            timeout,
          );
        };
        const options = {
          tokenId,
          settings,
          send,
          log,
          now: () =>
            tokenStore.wsConnections?.[tokenId]?.client?.serverTime ??
            Date.now(),
          shouldStop: () => shouldStop.value,
        };
        let petError;
        if (mode === "pet") {
          try {
            const formation =
              settings.campFormation || settings.arenaFormation || 1;
            const teamSetParams = await readCampFormation(send, formation);
            for (let round = 1; round <= 3; round++) {
              const response = await send("club_attackmonster", {
                useItem: false,
                teamSetParams,
              });
              const battle = response?.battleData?.result;
              const won = battle?.isWin ?? battle?.accept?.ext?.curHP === 0;
              log(`营地宠物第 ${round} 次挑战${won ? "胜利" : "结束"}`);
            }
          } catch (error) {
            checkStop();
            if (!isTaskBusinessError(error)) throw error;
            petError = error;
            log(`宠物挑战中断：${error.message}`, "error");
          }
        }
        checkStop();
        const result = await runCampChallenge({
          ...options,
          rewardsOnly: mode !== "defenders",
          maxAttacks: 3,
          shuffleTargets: true,
        });
        checkStop();
        log(`本次领取篝火奖励 ${result.claimed} 项`);
        if (petError) throw petError;
      });
      if (tokenStatus.value[tokenId] !== "skipped")
        tokenStatus.value[tokenId] = "completed";
    } catch (error) {
      tokenStatus.value[tokenId] = error.interrupted ? "stopped" : "failed";
      log(
        error.message || "篝火任务执行失败",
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
  }

  async function runBatch(mode) {
    const ids = [...selectedTokens.value];
    if (isRunning.value || !ids.length) return;
    isRunning.value = true;
    shouldStop.value = false;
    ids.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });
    try {
      await Promise.all(ids.map((id) => runForAccount(id, mode)));
      if (shouldStop.value) message.info("批量篝火任务已停止");
      else if (ids.some((id) => tokenStatus.value[id] !== "completed"))
        message.warning("部分账号的篝火任务未完成，请查看日志");
      else message.success("批量篝火任务完成");
    } finally {
      isRunning.value = false;
      currentRunningTokenId.value = null;
    }
  }

  return {
    batchCampChallenge: () => runBatch("defenders"),
    batchCampChallengePet: () => runBatch("pet"),
    batchCampClaimTasks: () => runBatch("rewards"),
  };
}
