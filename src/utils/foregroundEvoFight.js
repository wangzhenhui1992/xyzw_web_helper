import { runEvoFight } from "../tasks/evoFight.js";
import { activityOpen } from "./gameWindows.js";
import { claimWeirdTowerTasks } from "./periodicActivityTasks.js";
import { loadPeriodicTaskConfig } from "./periodicTaskConfig.js";
import { checkRole, roleOperation } from "./roleOperation.js";

export async function climbEvoTower({
  tokenStore,
  tokenId,
  roleId,
  role,
  formation,
  maxFights,
  stopped,
  now = Date.now,
  log = () => {},
  config,
  claimFreeEnergy = false,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  if (!Number.isSafeInteger(maxFights) || maxFights < 1)
    throw new Error("请确认怪异塔挑战上限");
  const operation = roleOperation({ tokenStore, tokenId, stopped, now });
  const { send, check } = operation;
  config ??= await loadPeriodicTaskConfig();
  check();
  if (!activityOpen("climbWeirdTower", now(), config))
    return { status: "skipped", reason: "怪异塔不在爬塔期内" };
  role ??= (await send("role_getroleinfo"))?.role;
  checkRole(role, roleId);
  const battleVersion = await operation.prepareBattle();
  const request = async (cmd, params, guard) => {
    guard?.();
    const reply = await send(cmd, params);
    guard?.();
    if (cmd === "evotower_fight") await sleep(400);
    return reply;
  };
  const ctx = {
    role,
    roleId: role.roleId ?? role.id,
    now,
    config,
    loadConfig: async () => config,
    battleVersion,
    maxFights,
    read: request,
    write: request,
    plan: { tasks: ["evo-fight", "evo-tower-rewards"] },
    onProgress: (_, message) => log(message),
  };
  let fights = 0;
  const result = await operation.withFormation(formation, () =>
    runEvoFight({
      ...ctx,
      afterFight: (n) => {
        fights = n;
      },
    }),
  );
  check();
  if (result.status !== "completed" || !fights) return result;
  // Keep foreground rewards limited to the three daily tasks. Never start
  // another battle merely to retry an inconclusive reward receipt.
  const tasks = await claimWeirdTowerTasks({ ...ctx, dailyOnly: true });
  if (tasks.claimed || tasks.status === "deferred") log(tasks.reason);
  if (claimFreeEnergy && activityOpen("batchClaimFreeEnergy", now(), config)) {
    const free = (await send("mergebox_getinfo", { actType: 1 }))?.mergeBox
      ?.freeEnergy;
    if (free > 0 && activityOpen("batchClaimFreeEnergy", now(), config))
      await send("mergebox_claimfreeenergy", { actType: 1 });
  }
  return tasks.status === "deferred"
    ? {
        ...result,
        status: "deferred",
        reason: `${result.reason} · ${tasks.reason}`,
      }
    : result;
}
