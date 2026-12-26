import { gameDay } from "../tasks/plan.js";

// Keep the same socket and game day across reads and writes. Restoration may
// outlive a Stop click but must never reach a replacement connection.
export function roleOperation({
  tokenStore,
  tokenId,
  stopped = () => false,
  now = Date.now,
}) {
  const client = tokenStore.wsConnections?.[tokenId]?.client;
  const socket = client?.socket;
  const day = gameDay(now());
  function check(restoring = false) {
    if (
      client !== tokenStore.wsConnections?.[tokenId]?.client ||
      socket !== client?.socket
    )
      throw new Error("角色连接已变化，操作已停止");
    if (!restoring && (stopped() || gameDay(now()) !== day))
      throw Object.assign(new Error("操作已停止或游戏日已变化"), {
        interrupted: true,
      });
  }
  async function send(cmd, params = {}, timeout = 10000, restoring = false) {
    check(restoring);
    const reply = await tokenStore.sendMessageWithPromise(
      tokenId,
      cmd,
      params,
      timeout,
    );
    check(restoring);
    return reply?.body ?? reply?.data ?? reply;
  }
  async function team(restoring = false) {
    const current = (await send("presetteam_getinfo", {}, 5000, restoring))
      ?.presetTeamInfo?.useTeamId;
    if (!Number.isSafeInteger(current) || current < 1 || current > 6)
      throw new Error("未确认正在使用的阵容，已停止");
    return current;
  }
  async function restore(original, target) {
    // A lost switch acknowledgement can still mean the game changed formation.
    if ((await team(true)) !== target) return;
    await send("presetteam_saveteam", { teamId: original }, 5000, true);
    if ((await team(true)) !== original)
      throw new Error("阵容恢复待核实，请在游戏内确认");
  }
  async function withFormation(target, run) {
    if (target == null) return run();
    if (!Number.isSafeInteger(target) || target < 1 || target > 6)
      throw new Error("请选择有效阵容");
    const original = await team();
    if (original === target) return run();
    check();
    try {
      await send("presetteam_saveteam", { teamId: target }, 5000);
      if ((await team()) !== target) throw new Error("切换阵容未确认");
      return await run();
    } finally {
      await restore(original, target);
    }
  }
  async function prepareBattle() {
    const version = (await send("fight_startlevel", {}, 5000))?.battleData
      ?.version;
    if (!Number.isSafeInteger(version) || version <= 0)
      throw new Error("本次连接的战斗版本待核实");
    tokenStore.setBattleVersion(version, tokenId);
    return version;
  }
  return { check, send, withFormation, prepareBattle, now };
}

export function checkRole(role, expected) {
  if (
    !role ||
    (expected != null && String(role.roleId ?? role.id) !== String(expected))
  )
    throw new Error("角色资料不匹配或缺失，未继续执行");
}
