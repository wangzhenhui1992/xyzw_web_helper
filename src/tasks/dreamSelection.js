import { dreamSelectionSkipReason } from "../utils/dailyTaskState.js";
import { receiptIssues } from "./battleReceipt.js";
import { rankedDreamHeroes } from "./dreamHeroes.js";
import { gameWeekday } from "./plan.js";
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
    members.push({
      slot: Number(slot),
      heroId,
      hp: entry?.hp,
      legacy: typeof entry === "number",
    });
  }
  return members;
}

// The opening day starts at midnight in Beijing. A Monday entry still ends on
// Tuesday at 00:00, not 48 hours after that character entered the dungeon.
function deadline(beginTime, config = schedule) {
  if (
    !Number.isSafeInteger(beginTime) ||
    beginTime <= 0 ||
    config?.dreamTime !== 172800 ||
    !Array.isArray(config.dreamUnlock)
  )
    return null;
  const weekday = gameWeekday(beginTime * 1000);
  const days = Math.min(
    ...config.dreamUnlock.map((day) => (weekday - day + 7) % 7),
  );
  if (days !== 0 && days !== 1) return null;
  const midnight = Math.floor((beginTime + 28800) / 86400) * 86400 - 28800;
  return (midnight + (2 - days) * 86400) * 1000;
}

export function dreamTerminal(role, nowMs, config = schedule) {
  const dungeon = role?.dungeon;
  const beginTime = dungeon?.beginTime;
  const until = deadline(beginTime, config);
  if (
    !until ||
    until <= nowMs ||
    dreamSelectionSkipReason(role, config, nowMs) !== "本期已选将"
  )
    return null;
  const cleared = dreamCleared(dungeon);
  const team = dreamMembers(dungeon);
  if (!cleared && (!team.length || !team.every((m) => m.hp === 0))) return null;
  return {
    beginTime,
    until,
    cleared,
    reason: cleared ? "梦境已通关" : "本期梦境咸将均已阵亡",
  };
}

export function dreamProof(role, members, fighter, config) {
  const dungeon = role.dungeon;
  return {
    roleId: String(role.roleId ?? role.id),
    beginTime: dungeon.beginTime,
    until: deadline(dungeon.beginTime, config),
    floor: dungeon.id ?? dungeon.levelId,
    ids: members.map((m) => m.heroId),
    slots: members.map((m) => m.slot),
    heroId: fighter.heroId,
    outcome: "pending",
    ...(fighter.legacy ? {} : { hp: fighter.hp }),
  };
}

const unresolved = (reason) => ({ status: "deferred", reason });
const confirmed = (reason) => ({ status: "checked", reason });

function matchesTeam(proof, members) {
  return (
    Array.isArray(proof.ids) &&
    proof.ids.includes(proof.heroId) &&
    members.length === proof.ids.length &&
    members.every(
      (m, i) =>
        m.heroId === proof.ids[i] &&
        (!proof.slots || m.slot === proof.slots[i]) &&
        (m.legacy
          ? !(m.heroId === proof.heroId && proof.hp !== undefined)
          : Number.isSafeInteger(m.hp) && m.hp >= 0),
    )
  );
}

// Re-read an unchanged floor (including a reported loss), or corroborate
// progress for a missing verdict. Never use the retry to erase a conflict.
export function canRecheckDream(proof, role) {
  const dungeon = role?.dungeon;
  if (
    Object.hasOwn(receiptIssues, proof.outcome) ||
    String(role?.roleId ?? role?.id) !== proof.roleId ||
    dungeon?.beginTime !== proof.beginTime ||
    !matchesTeam(proof, dreamMembers(dungeon))
  )
    return false;
  const floor = dungeon.id ?? dungeon.levelId;
  return (
    floor === proof.floor ||
    (proof.outcome === "missing" &&
      (dreamCleared(dungeon) ? proof.floor === 200 : floor === proof.floor + 1))
  );
}

// A read may settle the progress of an unacknowledged fight. It cannot
// attribute a win to that request or authorize another attack in the same run.
export function verifyDream(proof, role, nowMs) {
  const today = role?.dailyTask?.dailyTime;
  if (
    !proof ||
    !/^[1-9]\d{0,19}$/.test(proof.roleId) ||
    proof.roleId !== String(role?.roleId ?? role?.id)
  )
    return unresolved("梦境角色身份待核对");
  const until = proof.until ?? deadline(proof.beginTime);
  if (
    !Number.isSafeInteger(today) ||
    today <= 0 ||
    !Number.isFinite(nowMs) ||
    nowMs < today * 1000 ||
    nowMs >= (today + 86400) * 1000 ||
    !Number.isSafeInteger(proof.beginTime) ||
    proof.beginTime <= 0 ||
    !Number.isSafeInteger(until) ||
    until <= proof.beginTime * 1000 ||
    until > (proof.beginTime + 172800) * 1000 ||
    (until + 28800000) % 86400000 !== 0
  )
    return unresolved("梦境开放时间待核对");
  if (today * 1000 >= until)
    return { status: "expired", reason: "上期梦境已结束，不补发上期挑战" };
  const dungeon = role.dungeon;
  if (dungeon?.beginTime !== proof.beginTime || proof.beginTime * 1000 > nowMs)
    return unresolved("梦境期次与出战时不一致，已停止");
  if (Object.hasOwn(receiptIssues, proof.outcome))
    return unresolved(`梦境${receiptIssues[proof.outcome]}，已停止`);
  const members = dreamMembers(dungeon);
  if (!matchesTeam(proof, members))
    return unresolved("梦境阵容或血量与出战记录不符，已停止");
  const floor = dungeon.id ?? dungeon.levelId;
  const cleared = dreamCleared(dungeon);
  if (proof.outcome === "closed")
    return cleared ? confirmed("梦境已通关") : unresolved("梦境通关状态待核对");
  if (!Number.isInteger(proof.floor) || proof.floor < 1 || proof.floor > 200)
    return unresolved("梦境出战层数待核对");
  const progressed = cleared ? proof.floor === 200 : floor === proof.floor + 1;
  const missing = ["missing", "pending"].includes(proof.outcome);
  if (progressed && missing)
    return confirmed(
      cleared
        ? "已核实梦境通关，无法确认本场胜负"
        : `梦境已核实到第 ${floor} 层，无法确认本场胜负，本轮停止`,
    );
  if (progressed && proof.outcome === "won")
    return confirmed(
      cleared ? "梦境已通关" : `梦境进度已核实，第 ${proof.floor} 层已通过`,
    );
  if (floor !== proof.floor || proof.outcome === "won")
    return unresolved(`梦境第 ${proof.floor} 层战报与回读层数不符，已停止`);
  if (proof.outcome === "lost")
    return confirmed(`梦境第 ${floor} 层战败后停止`);
  if (
    missing &&
    proof.hp > 0 &&
    members.find((m) => m.heroId === proof.heroId)?.hp === 0
  )
    return confirmed(`梦境第 ${floor} 层出战咸将已阵亡，已停止`);
  return unresolved(`梦境第 ${floor} 层未能确认胜负，已停止，等待核实进度`);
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
