import { dreamSelectionSkipReason } from "../utils/dailyTaskState.js";
import { rankedDreamHeroes } from "./dreamHeroes.js";
import { taskLocks } from "./unlocks.js";

const schedule = { dreamUnlock: [3, 7], dreamTime: 172800 };
const deferred = (reason) => ({ status: "deferred", reason, ids: [] });

// The game returns 2600050 at this terminal state. maxId alone is a historical best.
export function dreamCleared(dungeon) {
  const floor = dungeon?.id ?? dungeon?.levelId;
  return floor === 201 || (floor === -1 && dungeon?.maxId === 200);
}

// SelectHero accepts IDs. The role read returns a combat snapshot in each occupied slot.
export function dreamMembers(dungeon) {
  const slots = dungeon?.battleTeam;
  if (!slots || typeof slots !== "object" || Array.isArray(slots)) return [];
  const members = [];
  for (const [slot, entry] of Object.entries(slots)) {
    if (entry === 0) continue;
    const heroId = entry?.heroId ?? entry;
    if (
      !/^[0-4]$/.test(slot) ||
      !Number.isSafeInteger(heroId) ||
      heroId <= 0 ||
      members.some((m) => m.heroId === heroId)
    )
      return [];
    // Older snapshots contain bare IDs without health data.
    members.push({ heroId, hp: entry?.hp, legacy: typeof entry === "number" });
  }
  return members;
}

export function dreamPreview(role, now, config = schedule) {
  const lock = taskLocks(role).dream;
  if (lock) return { status: "skipped", reason: lock, ids: [] };
  const reason = dreamSelectionSkipReason(role, config, now);
  if (reason === null) return deferred("本期梦境进度待核对");
  if (reason === "本期已选将") {
    const ids = dreamMembers(role.dungeon).map((m) => m.heroId);
    return ids.length
      ? { status: "existing", reason, ids }
      : deferred("本期已选将，阵容待核对");
  }
  if (reason) return { status: "skipped", reason, ids: [] };
  const ids = rankedDreamHeroes(role);
  if (ids.length < 5)
    return deferred("可确认的梦境咸将不足 5 名，本期暂不锁定阵容");
  return { status: "ready", reason: "按等级、红淬数选出前 5 名", ids };
}

export async function ensureDreamTeam({ role, now, config, write, readRole }) {
  const preview = dreamPreview(role, now(), config);
  if (preview.status !== "ready") return { ...preview, role };
  const battleTeam = Object.fromEntries(preview.ids.entries());
  const day = role.dailyTask.dailyTime;
  const identity = role.roleId ?? role.id;
  if (!identity)
    return { ...deferred("未确认当前角色，暂不锁定梦境阵容"), role };
  let race = false;
  try {
    await write("dungeon_selecthero", { battleTeam });
  } catch (error) {
    if (
      error?.gameCode !== 2600040 &&
      !/^服务器错误:\s*2600040\b/.test(error?.message)
    )
      throw error;
    race = true;
  }
  const after = await readRole();
  const check = dreamPreview(after, now(), config);
  if (
    (after?.roleId ?? after?.id) !== identity ||
    after?.dailyTask?.dailyTime !== day ||
    check.status !== "existing"
  )
    return { ...deferred("梦境选将回读未确认，本轮停止"), role: after };
  if (race)
    return {
      ...check,
      status: "skipped",
      reason: "游戏确认本期已选将，已保留现有阵容",
      role: after,
    };
  if (!preview.ids.every((id, i) => id === check.ids[i]))
    return { ...deferred("梦境回读阵容与提交不符，本轮停止"), role: after };
  return {
    ...check,
    status: "selected",
    reason: "已核实本期 5 名梦境咸将",
    role: after,
  };
}
