import { saltCupStatus } from "../../tasks/contests.js";
import { cupLabel } from "../../tasks/plan.js";
import { loadPeriodicTaskConfig } from "../periodicTaskConfig.js";
import { connectTask } from "./connectTask.js";

// Use the same open schedule, free eligibility and confirmed picks as hosting.
// The batch dispatcher owns the per-role execution lock and final summary.
export function createTasksFootball(deps) {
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
  } = deps;

  async function guess(tokenId, cupPick) {
    const findToken = () => tokens.value.find((t) => t.id === tokenId);
    const {
      name = tokenId,
      roleId: expected,
      server,
      token,
    } = findToken() || {};
    const connection = () => tokenStore.wsConnections?.[tokenId]?.client;
    const log = (text, type) =>
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `${name} · 盐杯${cupLabel(cupPick)} · ${text}`,
        type,
      });
    let ownsSlot = false;
    let client;
    try {
      tokenStatus.value[tokenId] = "running";
      const role = await connectTask(deps, tokenId, "salt-cup", {
        onSlotChange(owned) {
          ownsSlot = owned;
        },
      });
      if (!role) return;
      const roleId = String(role.roleId ?? role.id);
      client = connection();
      const socket = client?.socket;
      const check = () => {
        if (shouldStop.value) throw new Error("批量任务已停止");
        const current = findToken();
        if (
          !/^[1-9]\d{0,19}$/.test(roleId) ||
          !current ||
          current.server !== server ||
          current.token !== token ||
          (expected != null && String(expected) !== roleId) ||
          (current.roleId != null && String(current.roleId) !== roleId) ||
          connection() !== client ||
          client?.socket !== socket
        )
          throw new Error("角色或连接已变化，停止竞猜");
      };
      const send = async (cmd, params, guard) => {
        check();
        guard?.();
        const reply = await tokenStore.sendMessageWithPromise(
          tokenId,
          cmd,
          params,
          8000,
        );
        check();
        return reply?.body ?? reply;
      };
      check();
      const initial = Date.now();
      const offset = (client?.serverTime ?? initial) - initial;
      const config = await loadPeriodicTaskConfig();
      check();
      const { status, reason } = await saltCupStatus({
        read: send,
        write: send,
        now: () => Date.now() + offset,
        config,
        roleId,
        inspectOnly: false,
        cupPick,
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      });
      const done = status === "checked" || status === "completed";
      tokenStatus.value[tokenId] = done
        ? "completed"
        : status === "skipped" || status === "available"
          ? "skipped"
          : "pending";
      log(
        reason,
        done ? "success" : status === "deferred" ? "warning" : "info",
      );
    } catch (error) {
      const stopped = shouldStop.value || error.interrupted;
      tokenStatus.value[tokenId] = stopped ? "stopped" : "failed";
      log(error.message, stopped ? "warning" : "error");
    } finally {
      if (ownsSlot) {
        try {
          if (!client || client === connection())
            tokenStore.closeWebSocketConnection(tokenId);
        } finally {
          releaseConnectionSlot();
        }
      }
    }
  }

  async function batchFootballBet(cupPick) {
    if (!cupLabel(cupPick)) throw new Error("请先选择盐杯竞猜策略");
    if (isRunning.value || shouldStop.value) return;
    const ids = [...new Set(selectedTokens.value)];
    isRunning.value = true;
    try {
      await Promise.all(ids.map((id) => guess(id, cupPick)));
    } finally {
      isRunning.value = false;
      currentRunningTokenId.value = null;
    }
  }
  return { batchFootballBet };
}
