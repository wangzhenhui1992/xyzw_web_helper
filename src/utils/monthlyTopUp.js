import { gameDay } from "../tasks/plan.js";
import { pickArenaTargetId } from "./batch/connectionManager.js";
import { ARENA_TARGET, FISH_TARGET } from "./batch/constants.js";
import { arenaOpen, monthInfo } from "./gameWindows.js";
import { checkRole } from "./roleOperation.js";

const count = (value) => Number.isSafeInteger(value) && value >= 0;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function monthlyProgress(activity, type, now, roleId) {
  const state =
    type === "fish" ? activity?.myMonthInfo?.[2] : activity?.myArenaInfo;
  const time = state?.openTime;
  if (
    !count(state?.num) ||
    !Number.isSafeInteger(time) ||
    time <= 0 ||
    time * 1000 > now ||
    gameDay(time * 1000).slice(0, 7) !== gameDay(now).slice(0, 7) ||
    [activity?.roleId, state?.roleId].some(
      (id) => id != null && String(id) !== String(roleId),
    )
  )
    return null;
  return { num: state.num, openTime: time };
}

function tickets(role, item) {
  const owned = role?.items?.[item];
  return count(owned?.quantity) &&
    (owned.count == null || owned.count === owned.quantity)
    ? owned.quantity
    : 0;
}

function availableFreeCasts(role, now) {
  const key = "artifact:normal:lottery:time";
  const stamps = [role.statisticsTime?.[key], role.statistics?.[key]].filter(
    (v) => v !== undefined,
  );
  return stamps.length &&
    stamps.every(
      (t) =>
        count(t) &&
        (t === 0 || t >= 1e9) &&
        t * 1000 <= now &&
        gameDay(t * 1000) < gameDay(now),
    )
    ? 3
    : 0;
}

export async function arenaBattle(operation, delay, sleep = wait) {
  const { send, now } = operation;
  if (!arenaOpen(now())) throw new Error("竞技场未在开放时间内");
  const targetId = pickArenaTargetId(
    await send("arena_getareatarget", { refresh: false }),
  );
  if (!Number.isSafeInteger(Number(targetId)) || Number(targetId) <= 0)
    throw new Error("没有可确认的竞技场目标，已停止本轮");
  if (!arenaOpen(now())) throw new Error("竞技场已关闭");
  await send("fight_startareaarena", { targetId }, 15000);
  await sleep(delay);
}

// Both entry points use a fresh, same-period baseline and verify each write.
// The budget can shrink on a read-back but a stale response can never enlarge it.
export async function topUpMonthly({
  operation,
  role,
  roleId,
  type,
  complete = false,
  formation,
  previous,
  onActivity,
  onProgress,
  delay,
  sleep = wait,
}) {
  const { send, now, withFormation } = operation;
  checkRole(role, roleId);
  const fish = type === "fish";
  const name = fish ? "钓鱼" : "竞技场";
  const end = fish ? FISH_TARGET : ARENA_TARGET;
  const { day, days } = monthInfo(now());
  const target = complete ? end : Math.ceil((end * day) / days);
  const read = async () => {
    const body = await send("activity_get");
    const activity = body?.activity ?? body;
    const value = monthlyProgress(
      activity,
      type,
      now(),
      role.roleId ?? role.id,
    );
    if (!value) throw new Error(`${name}月度进度或周期不明，已停止补齐`);
    onActivity?.(activity);
    return value;
  };
  let current = await read();
  if (
    previous &&
    (previous.openTime !== current.openTime || previous.num > current.num)
  )
    throw new Error("月度进度已变化，请刷新后再试");
  let remaining = target - current.num;
  const done = () => ({
    status: "completed",
    reason: `${name}已达标 ${current.num}/${target}`,
  });
  if (remaining <= 0) return done();
  let free = fish ? availableFreeCasts(role, now()) : 0;
  let stock = tickets(role, fish ? 1011 : 1007);
  const pending = () => ({
    status: "pending",
    reason: `${name}补齐暂停 ${current.num}/${target}，请核对库存及进度`,
  });
  if (!stock && !free) return pending();
  if (!fish && !arenaOpen(now())) throw new Error("竞技场未在开放时间内");
  if (!fish) await operation.prepareBattle();
  return withFormation(fish ? null : formation, async () => {
    if (!fish) await send("arena_startarea");
    let fights = 0;
    while (remaining > 0) {
      if ((!stock && !free) || fights >= 100) return pending();
      const amount = fish && !free ? Math.min(10, remaining, stock) : 1;
      if (fish) {
        await send(
          "artifact_lottery",
          { lotteryNumber: amount, newFree: true, type: 1 },
          12000,
        );
        if (free) free--;
        else stock -= amount;
        await sleep(delay ?? 800);
      } else {
        await arenaBattle(operation, delay ?? 1200, sleep);
        fights++;
        stock--;
      }
      const updated = await read();
      const gained = updated.num - current.num;
      if (
        updated.openTime !== current.openTime ||
        (fish ? gained !== amount : gained !== 1 && gained !== 2)
      )
        throw new Error(`${name}月度进度未按预期增加，已停止并保留待核实`);
      current = updated;
      remaining = target - current.num;
      onProgress?.(`${name}已核对 ${current.num}/${target}`);
      if (remaining > 0 && stock > 0) {
        const next = (await send("role_getroleinfo"))?.role;
        checkRole(next, role.roleId ?? role.id);
        stock = Math.min(stock, tickets(next, fish ? 1011 : 1007));
      }
    }
    return done();
  });
}
