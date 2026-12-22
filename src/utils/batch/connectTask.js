import { taskLocks } from "../../tasks/unlocks.js";

// The batch page normally starts a main-stage fight while connecting. Wait
// until the specific role has been checked before initializing any battle.
export async function connectTask(
  { ensureConnection, tokenStore, shouldStop, tokenStatus, tokens, addLog },
  tokenId,
  task,
  { battle = false, onSlotChange } = {},
) {
  await ensureConnection(tokenId, 2, onSlotChange, false);
  const client = tokenStore.wsConnections?.[tokenId]?.client;
  const socket = client?.socket;
  const check = () => {
    if (shouldStop.value)
      throw Object.assign(new Error("批量任务已停止"), { interrupted: true });
    if (
      client !== tokenStore.wsConnections?.[tokenId]?.client ||
      socket !== client?.socket
    )
      throw new Error("角色连接会话已变化，请重新读取角色");
  };
  check();
  const response = await tokenStore.sendMessageWithPromise(
    tokenId,
    "role_getroleinfo",
    {},
    8000,
  );
  check();
  const role = response?.role ?? response?.body?.role ?? response?.data?.role;
  const reason = taskLocks(role)[task];
  if (!role || reason) {
    tokenStatus.value[tokenId] = "skipped";
    const name = tokens.value.find((t) => t.id === tokenId)?.name ?? tokenId;
    addLog({
      time: new Date().toLocaleTimeString(),
      type: "info",
      message: `${name} 已跳过 · ${reason || "未取得角色信息，无法确认解锁条件"}`,
    });
    return null;
  }
  if (battle) {
    const result = await tokenStore.sendMessageWithPromise(
      tokenId,
      "fight_startlevel",
      {},
      5000,
    );
    check();
    if (result?.battleData?.version)
      tokenStore.setBattleVersion(result.battleData.version, tokenId);
  }
  return role;
}
