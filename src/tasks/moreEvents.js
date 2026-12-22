import { runEvoFight } from "./evoFight.js";
import { gameDay } from "./plan.js";
import { taskLocks } from "./unlocks.js";

const count = (value) => Number.isSafeInteger(value) && value >= 0;
const positive = (value) => count(value) && value > 0;
const record = (value) =>
  value && typeof value === "object" && !Array.isArray(value);
const rows = (table) => Object.values(table ?? {});
const pending = (reason) => ({ status: "deferred", reason });
const skipped = (reason) => ({ status: "skipped", reason });
const result = (inspectOnly, reason, until) => ({
  status: inspectOnly ? "claimable" : "completed",
  reason,
  until,
});
const amount = (role, item) =>
  role.items?.[item]?.quantity ?? role.items?.[item]?.count;
class PeriodChanged extends Error {}

// The send hook also invokes the guard after any queue delay.
function period(ctx, start, end) {
  const day = gameDay(ctx.now());
  const until = end * 1000;
  const guard = () => {
    const at = ctx.now();
    if (at < start * 1000 || at >= until || gameDay(at) !== day)
      throw new PeriodChanged();
  };
  return { guard, until };
}

function festivals({ config, now }, type) {
  const at = now() / 1000;
  return rows(config.ActFestivalConf).filter(
    (row) =>
      positive(row?.id) &&
      config.ActFestivalConf[row.id] === row &&
      row.actType === type &&
      positive(row.start) &&
      positive(row.end) &&
      row.start <= at &&
      at < row.end,
  );
}

async function mergeRewards(ctx) {
  const { config, read, write, inspectOnly } = ctx;
  const schedules = rows(config.EvoTowerScheduleConf);
  const at = ctx.now() / 1000;
  const open = schedules.filter(
    (s) =>
      positive(s?.id) &&
      positive(s.evoGachaStart) &&
      positive(s.evoGachaEnd) &&
      s.evoGachaStart <= at &&
      at < s.evoGachaEnd,
  );
  if (!schedules.length || open.length > 1)
    return pending("怪异寻宝赛程待核对");
  if (!open.length) return skipped("怪异寻宝未开放");
  const [event] = open;
  const { guard, until } = period(ctx, event.evoGachaStart, event.evoGachaEnd);
  const lookup = async () => {
    const board = (await read("mergebox_getinfo", { actType: 1 }, guard))
      ?.mergeBox;
    guard();
    if (
      board?.actType === 1 &&
      (board.scheduleId === undefined || board.scheduleId === event.id) &&
      (board.roleId === undefined ||
        String(board.roleId) === String(ctx.role.roleId ?? ctx.role.id)) &&
      positive(board.actId) &&
      config.ActMergeBoardConf?.[board.actId]?.actId === board.actId &&
      config.ActMergeBoardConf[board.actId].actMergeFestivalType ===
        board.actType &&
      record(board.taskMap) &&
      record(board.taskClaimMap)
    )
      return board;
  };
  let board = await lookup();
  if (!board) return pending("寻宝棋盘或合成领奖记录待核对");
  const actId = board.actId;
  const tasks = rows(config.ActMergeProgressConf).filter(
    (row) =>
      row?.actId === actId &&
      positive(row.id) &&
      config.ActMergeProgressConf[row.id] === row &&
      positive(row.mergeItemId),
  );
  if (!tasks.length) return pending("当期合成奖励配置待核对");
  let n = 0;
  // Use the actual server task key and the matching config record. A grid
  // item ID or a suffix of the progress ID cannot establish eligibility.
  for (const { id: taskId } of tasks) {
    const progress = board.taskMap[taskId];
    const claimed = board.taskClaimMap[taskId];
    if (
      progress === undefined ||
      progress === 0 ||
      progress === false ||
      claimed === true ||
      positive(claimed)
    )
      continue;
    if (
      !(positive(progress) || progress === true) ||
      ![undefined, 0, false].includes(claimed)
    )
      return pending("合成奖励状态异常，已停止");
    if (!inspectOnly) {
      await write("mergebox_claimmergeprogress", { actType: 1, taskId }, guard);
      board = await lookup();
      const flag = board?.taskClaimMap[taskId];
      if (board?.actId !== actId || !(flag === true || positive(flag)))
        return pending("合成奖励领取待确认");
    }
    n++;
  }
  if (!n) return skipped("暂无可核实的合成奖励");
  return result(
    inspectOnly,
    `${inspectOnly ? "可领" : "已领"} ${n} 项合成奖励`,
    until,
  );
}

async function eventPass(ctx) {
  const { config, read, write, inspectOnly } = ctx;
  const open = festivals(ctx, 9).filter((act) => act.battlePassType === 1);
  if (!open.length) return skipped("暂无开放的活动通行证");
  const active = (await read("activity_get", {}))?.activity
    ?.warOrderActivityInfo;
  if (!record(active)) return pending("角色通行证列表待核对");
  let until = Infinity;
  let missions = 0;
  let tiers = 0;
  for (const event of open) {
    const actId = event.id;
    if (!record(active[actId])) continue;
    const window = period(ctx, event.start, event.end);
    const { guard } = window;
    const definitions = rows(config.BattlePassMissionConf).filter(
      (t) =>
        t?.actId === actId &&
        [0, 1].includes(t.periodType) &&
        positive(t.id) &&
        config.BattlePassMissionConf[t.id] === t &&
        positive(t.completeValue) &&
        positive(t.expPoints),
    );
    if (!definitions.length) continue;
    const lookup = async () => {
      const pass = (await read("activity_warorderget", { actId }, guard))
        ?.activity?.warOrderActivityInfo?.[actId];
      guard();
      if (
        record(pass?.complete) &&
        record(pass.taskClaimed) &&
        positive(pass.dailyTime) &&
        pass.dailyTime * 1000 <= ctx.now() &&
        gameDay(pass.dailyTime * 1000) === gameDay(ctx.now())
      )
        return pass;
    };
    let pass = await lookup();
    if (!pass) return pending("通行证当天状态待核实");
    const stamp = pass.dailyTime;
    let earned = 0;
    for (const t of definitions) {
      if (pass.taskClaimed[t.id] === true) continue;
      const complete = pass.complete[t.id] ?? 0;
      if (
        !count(complete) ||
        ![undefined, false].includes(pass.taskClaimed[t.id])
      )
        return pending("通行证任务进度待核对");
      if (complete < t.completeValue) continue;
      if (!inspectOnly) {
        await write(
          "activity_warordertaskclaim",
          { actId, missionId: t.id },
          guard,
        );
        pass = await lookup();
        if (pass?.dailyTime !== stamp || pass.taskClaimed[t.id] !== true)
          return pending("通行证任务经验待确认");
      }
      earned += t.expPoints;
      missions++;
      until = Math.min(until, window.until);
    }
    // There is no reliable level-claim map in older snapshots. A verified
    // batch of enough new XP guarantees a threshold; reconcile an actual
    // free reward with the character's inventory, never loop until rejection.
    if (inspectOnly || !earned) continue;
    const eligible = rows(config.BattlePassConf).filter(
      (t) =>
        t?.actId === actId &&
        positive(t.exp) &&
        t.exp <= earned &&
        Array.isArray(t.freeReward) &&
        t.freeReward.length,
    );
    if (!eligible.length) continue;
    const before = await ctx.readRole();
    guard();
    const reply = await write("activity_warorderrewardclaim", { actId }, guard);
    const after = await ctx.readRole();
    guard();
    if (
      !eligible.some((t) => itemsConfirmed(t.freeReward, reply, before, after))
    )
      return pending(`已领 ${missions} 项经验，等级奖励待核实`);
    tiers++;
  }
  if (!missions) return skipped("暂无可领的每日或本期通行证任务");
  return result(
    inspectOnly,
    `${inspectOnly ? "可领" : "已领"} ${missions} 项任务经验${tiers ? ` · 已核实 ${tiers} 次等级奖励` : ""}`,
    until,
  );
}

// A generic reward reply alone is insufficient to confirm a grant. Verify
// configured, non-random items against both that receipt and a fresh read.
function itemsConfirmed(expected, reply, before, after) {
  if (!Array.isArray(reply?.reward) || !expected.length) return false;
  return expected.every((row) => {
    if (row?.type !== 3 || !positive(row.itemId) || !positive(row.value))
      return false;
    const previous = amount(before, row.itemId);
    const current = amount(after, row.itemId);
    return (
      count(previous) &&
      count(current) &&
      current - previous >= row.value &&
      reply.reward.some(
        (r) =>
          r?.type === 3 &&
          r.itemId === row.itemId &&
          positive(r.value) &&
          r.value >= row.value,
      )
    );
  });
}

function zeroPrice(item, event) {
  return (
    item?.activityID === event.id &&
    positive(item.id) &&
    item.limit === 1 &&
    item.price === 0 &&
    item.paymentType === 0 &&
    item.costItemID === 0 &&
    item.relation === 0 &&
    Array.isArray(item.merchandise) &&
    item.merchandise.length > 0 &&
    item.merchandise.every(
      (r) => r?.type === 3 && positive(r.itemId) && positive(r.value),
    )
  );
}

async function freeEvents(ctx) {
  const { config, read, write, now, inspectOnly } = ctx;
  let role = ctx.role;
  let until = Infinity;
  let n = 0;
  let unknownCard = false;
  // Only time-limited benefits already owned by this character. The permanent
  // and free cards have a separate authorization in the daily plan.
  for (const [cardId, days] of [
    [4001, 7],
    [4002, 30],
  ]) {
    const card = config.CardConf?.[cardId];
    const owned = role.cardTime?.[cardId];
    if (
      !owned ||
      card?.id !== cardId ||
      card.activityID !== 11 ||
      card.cardDay !== days ||
      !card.cardRewardDaily?.length ||
      taskLocks(role, config).cards
    )
      continue;
    if (
      !positive(owned.endTime) ||
      owned.endTime >= 1e10 ||
      !count(owned.lastClaimTime) ||
      owned.lastClaimTime * 1000 > now()
    ) {
      unknownCard = true;
      continue;
    }
    if (
      owned.endTime * 1000 <= now() ||
      gameDay(owned.lastClaimTime * 1000) === gameDay(now())
    )
      continue;
    const window = period(ctx, 0, owned.endTime);
    until = Math.min(until, window.until);
    if (!inspectOnly) {
      await write("card_claimreward", { cardId }, window.guard);
      role = await ctx.readRole();
      window.guard();
      const stamp = role.cardTime?.[cardId]?.lastClaimTime;
      if (
        !positive(stamp) ||
        stamp * 1000 > now() ||
        gameDay(stamp * 1000) !== gameDay(now())
      )
        return pending("周卡或月卡领取待核实");
    }
    n++;
  }
  const shops = festivals(ctx, 4);
  if (shops.length) {
    const active = (await read("activity_get", {}))?.activity
      ?.commonActivityInfo;
    if (!record(active)) return pending("活动商店资格待核实");
    for (const event of shops) {
      if (!record(active[event.id])) continue;
      const window = period(ctx, event.start, event.end);
      for (const item of rows(config.ActMerchandiseConf)) {
        if (
          !zeroPrice(item, event) ||
          config.ActMerchandiseConf[item.id] !== item
        )
          continue;
        // No general server claim flag has been established for this store.
        // Never label a price-zero offer as a pending claim on a status read.
        if (inspectOnly) continue;
        const key = `free-${item.id}`;
        window.guard();
        if (!ctx.reserve?.(key, 1, 1)) continue;
        const reply = await write(
          "activity_commonbuygoods",
          { goodsId: item.id },
          window.guard,
        );
        const after = await ctx.readRole();
        window.guard();
        if (!itemsConfirmed(item.merchandise, reply, role, after))
          return pending("活动免费商品到账待核实");
        role = after;
        n++;
        until = Math.min(until, window.until);
      }
    }
  }
  // Festival patchDay can charge gold. Do not try every day or infer the
  // current patch index merely from an activity ID.
  const note = unknownCard ? "周卡或月卡的有效期与领取记录待确认" : "";
  if (!n && unknownCard) return pending(note);
  if (!n)
    return skipped(
      festivals(ctx, 33).length
        ? "活动点卯请在游戏内确认，不自动补签"
        : "暂无可核实的免费活动礼包",
    );
  return result(
    inspectOnly,
    [`${inspectOnly ? "可领" : "已核实领取"} ${n} 项活动或卡礼包`, note]
      .filter(Boolean)
      .join(" · "),
    until,
  );
}

async function rotation(ctx) {
  const { config } = ctx;
  const events = festivals(ctx, 5);
  if (!events.length)
    return skipped("暂无当期消耗活动，宝箱周和招募周轮次奖请在游戏内核对");
  const current = (await ctx.read("activity_get", {}))?.activity
    ?.commonActivityInfo;
  const notes = [];
  for (const event of events) {
    const tasks = current?.[event.id]?.task;
    if (!record(tasks)) continue;
    period(ctx, event.start, event.end).guard();
    for (const [type, name] of [
      [1, "招募"],
      [2, "宝箱"],
    ]) {
      const num = tasks[type];
      if (!count(num)) continue;
      const stages = rows(config.MissionConf).filter(
        (t) =>
          t?.actId === event.id &&
          t.missionType === type &&
          positive(t.missionNum),
      );
      if (!stages.length) continue;
      notes.push(
        `${name} ${num}（达标 ${stages.filter((t) => t.missionNum <= num).length}/${stages.length} 档）`,
      );
    }
  }
  // Consumption missions are separate from weekly round rewards. No round
  // selection or claim protocol is registered for the latter.
  return notes.length
    ? {
        status: "checked",
        reason: `活动${notes.join(" · ")}，周轮次奖请在游戏内核对`,
      }
    : pending("当期消耗进度或周轮次奖待核对");
}

function nightmare({ config, role }) {
  const notes = [];
  // Only report the configured season gate. It is not evidence that this
  // character killed a boss, cleared it this week or received a reward.
  const bosses = rows(config.NightMareMonster).filter(
    (b) =>
      b?.hidden === 0 &&
      positive(b.bossId) &&
      config.NightMareMonster[b.bossId] === b &&
      positive(b.unlockSeason) &&
      b.unlockSeason <= role.season &&
      Array.isArray(b.weekReward) &&
      b.weekReward.length,
  );
  if (bosses.length) notes.push(`已满足 ${bosses.length} 个首领的赛季要求`);
  for (const [id, expected, name] of [
    [1, 5054, "美梦枕头"],
    [9, 37009, "酣梦枕头"],
  ]) {
    const item = config.NightMare?.[id]?.useItem;
    const qty = amount(role, item);
    if (item === expected && count(qty)) notes.push(`${name} ${qty}`);
  }
  return notes.length
    ? {
        status: "checked",
        reason: `${notes.join(" · ")}，组队试炼与周奖请在游戏内确认`,
      }
    : pending("十殿枕头或每周奖励状态待确认");
}

export async function runMoreEvents(id, ctx) {
  const { role, config, roleId } = ctx;
  if (
    !role ||
    (roleId !== undefined && String(role.roleId ?? role.id) !== String(roleId))
  )
    return pending("角色身份待核实");
  const locks = taskLocks(role, config);
  if (locks[id]) return skipped(locks[id]);
  try {
    switch (id) {
      case "evo-fight":
        return await runEvoFight(ctx);
      case "merge-rewards":
        return await mergeRewards(ctx);
      case "pass-daily":
        return await eventPass(ctx);
      case "weekly-rewards":
        return await rotation(ctx);
      case "free-events":
        return await freeEvents(ctx);
      case "nightmare-rewards":
        return nightmare(ctx);
      default:
        return pending("活动类型待核实");
    }
  } catch (error) {
    if (!(error instanceof PeriodChanged)) throw error;
    return pending("活动时段或游戏日已变化，已停止");
  }
}
