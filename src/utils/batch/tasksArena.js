import { arenaOpen } from "../gameWindows.js";
import { arenaBattle, topUpMonthly } from "../monthlyTopUp.js";
import { checkRole, roleOperation } from "../roleOperation.js";
import { connectTask } from "./connectTask.js";

export function createTasksArena(deps) {
  const {
    selectedTokens,
    tokens,
    tokenStatus,
    isRunning,
    shouldStop,
    releaseConnectionSlot,
    tokenStore,
    addLog,
    currentRunningTokenId,
    currentSettings,
    delayConfig,
    loadSettings,
  } = deps;

  async function run(type) {
    if (!selectedTokens.value.length || isRunning.value) return;
    isRunning.value = true;
    const runOne = async (tokenId) => {
      if (shouldStop.value) return;
      tokenStatus.value[tokenId] = "running";
      const token = tokens.value.find((t) => t.id === tokenId);
      const log = (text, type = "info") =>
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} · ${text}`,
          type,
        });
      try {
        const arena = type !== "fish";
        const role = await connectTask(deps, tokenId, arena ? "arena" : "fish");
        if (!role) return;
        checkRole(role, token.roleId);
        const operation = roleOperation({
          tokenStore,
          tokenId,
          stopped: () => shouldStop.value,
        });
        const formation = (loadSettings?.(tokenId) ?? currentSettings)
          ?.arenaFormation;
        const delay = arena ? delayConfig.battle : delayConfig.action;
        let result;
        if (type === "fight") {
          const count = role.items?.[1007]?.quantity;
          if (
            !Number.isSafeInteger(count) ||
            count < 1 ||
            !arenaOpen(operation.now())
          ) {
            result = { status: "skipped", reason: "门票不足或竞技场未开放" };
          } else {
            await operation.prepareBattle();
            result = await operation.withFormation(formation, async () => {
              const fights = Math.min(3, count);
              for (let i = 0; i < fights; i++) {
                await operation.send("arena_startarea");
                await arenaBattle(operation, delay ?? 1200);
                log(`竞技场已对战 ${i + 1}/3`);
              }
              return {
                status: fights === 3 ? "completed" : "pending",
                reason: `竞技场已对战 ${fights}/3`,
              };
            });
          }
        } else {
          result = await topUpMonthly({
            operation,
            role,
            roleId: token.roleId,
            type,
            formation,
            delay,
            onProgress: log,
          });
        }
        tokenStatus.value[tokenId] = result.status;
        log(
          result.reason,
          result.status === "completed" ? "success" : "warning",
        );
      } catch (error) {
        tokenStatus.value[tokenId] = shouldStop.value ? "stopped" : "pending";
        log(error.message || "执行未确认，已停止", "warning");
      } finally {
        tokenStore.closeWebSocketConnection(tokenId);
        releaseConnectionSlot();
      }
    };
    try {
      await Promise.all(selectedTokens.value.map(runOne));
    } finally {
      isRunning.value = false;
      currentRunningTokenId.value = null;
    }
  }
  return {
    batcharenafight: () => run("fight"),
    batchTopUpFish: () => run("fish"),
    batchTopUpArena: () => run("arena"),
  };
}
