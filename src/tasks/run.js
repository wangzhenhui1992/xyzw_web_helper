import { runCampChallenge } from "../utils/campChallenge.js";
import {
  clubSignInStatus,
  confirmedFreeUse,
  dailySignInStatus,
  dreamSelectionSkipReason,
  freeGachaSkipReason,
  freeGachaUsed,
  getClaimablePointRewards,
  getDailyArenaState,
  getDailyGenieState,
  getDailyTaskStates,
  validateDailyTaskConfig,
} from "../utils/dailyTaskState.js";
import { createPeriodicActivityTasks } from "../utils/periodicActivityTasks.js";
import {
  createPeriodicResourceTasks,
  getDeepSeaState,
} from "../utils/periodicResourceTasks.js";
import {
  apexGuess,
  campAttacks,
  campProgress,
  saltCupStatus,
} from "./contests.js";
import { peachRewards, summarizeCamp, weeklyPass } from "./cycles.js";
import { boxBatch, catalogOffer, chestName, chestStock } from "./dailySpend.js";
import {
  dreamCleared,
  dreamMembers,
  dreamTerminal,
  verifyDream,
} from "./dreamSelection.js";
import { runEvoTower } from "./evoTower.js";
import { clubBossProgress, collectBottles, runFreeDaily } from "./freeDaily.js";
import { genieReview, verifyGenie } from "./genieChallenge.js";
import { marketConfig } from "./marketConfig.js";
import { runMoreEvents } from "./moreEvents.js";
import {
  allowed,
  clock,
  costs,
  extras,
  freeDailyIds,
  gameDay,
  gameWeekday,
  goals,
  groups,
  hostedIds,
  inWeek,
  isSync,
  trackingIds,
  validPlan,
  weeklyIds,
  weekStart,
} from "./plan.js";
import { mailProcessed } from "./results.js";
import { runTower } from "./tower.js";
import { roleLevels, taskLocks } from "./unlocks.js";

const periodic = [
  ...createPeriodicActivityTasks(),
  ...createPeriodicResourceTasks(),
];
// Keep a challenge and its chapter check together, after the shorter jobs.
// One winning streak with chapter refills can run for most of the hour.
const towerSteps = new Set([
  "tower",
  "tower-rewards",
  "evo-fight",
  "evo-tower-rewards",
]);
const scheduledExtras = [
  ...extras.filter((t) => !towerSteps.has(t.id)),
  ...extras.filter((t) => towerSteps.has(t.id)),
];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const quantity = (role, id) =>
  role.items?.[id]?.quantity ?? role.items?.[id]?.count;
const positiveId = (id) =>
  /^[1-9]\d{0,19}$/.test(String(id)) &&
  (typeof id === "string" || Number.isSafeInteger(id));

export class TaskError extends Error {}
class StepDeferred extends TaskError {}
class StepSkipped extends TaskError {}

// Never persist raw WebSocket errors, server hints or connection URLs in role history.
export function taskFailure(error) {
  const code = error?.gameCode;
  if (Number.isSafeInteger(code) && code > 0) {
    const reason =
      {
        200160: "玩法尚未开放，请核对本服资格和开放时间",
        2300070: "未加入俱乐部",
        200400: "操作过快，稍后再试",
        1500010: "咸将塔已全部通关",
        1500020: "小鱼干不足，请等待恢复",
        1500040: "请先领取咸将塔章节奖",
        200760: "登录状态已变化，请重新登录",
        12400000: "挂机领取过于频繁，稍后再试",
      }[code] ||
      error.gameReason ||
      "游戏拒绝请求";
    return `${reason}（${code}）`;
  }
  if (error instanceof TaskError) return error.message;
  if (/超时|timeout/i.test(error?.message)) return "游戏回执超时，请先同步进度";
  if (/WebSocket.*(?:关闭|未连接|断开)|连接已断开/i.test(error?.message))
    return "游戏连接已断开，请先同步进度";
  if (error?.message === "该账号的日常或挂机任务正在执行中")
    return error.message;
  return "任务未能完成，请同步进度后查看执行记录";
}
export function currentStep(results) {
  const id = Object.keys(results).find(
    (id) => results[id].status === "running",
  );
  if (!id) return "";
  if (id.startsWith("claim-")) return "领取任务积分";
  return [...goals, ...extras].find((t) => t.id === id)?.name || "核对进度";
}
export function getIdentity(role) {
  const id = role?.roleId ?? role?.id;
  if (!positiveId(id)) throw new TaskError("无法确认游戏角色 ID，已停止");
  return String(id);
}

function snapshot(role, config, raw, now) {
  const daily = role.dailyTask;
  const locks = taskLocks(role, raw);
  const dream = locks.dream
    ? null
    : dreamSelectionSkipReason(role, config, now);
  const terminal = dream === "本期已选将" && dreamTerminal(role, now, config);
  const states = locks.points ? [] : getDailyTaskStates(role, config);
  // Only expose facts observed in this read. They can settle progress,
  // never a price paid, inventory delta or the outcome of an old battle.
  const confirmedTasks = [];
  if (freeGachaUsed(role)) confirmedTasks.push("gacha");
  if (clubSignInStatus(role) === "已签到") confirmedTasks.push("club");
  if (dailySignInStatus(role, now) === "已签到") confirmedTasks.push("signin");
  const genie = getDailyGenieState(role, config);
  if (genie?.claimedTickets === 3) confirmedTasks.push("tickets");
  const sweeps = genie?.freeSweeps?.filter((t) => t.genieId !== 5);
  if (sweeps?.length && sweeps.every((t) => t.completed))
    confirmedTasks.push("sweeps");
  const rewards = (weekly) => {
    const tiers = weekly ? config.weeklyRewards : config.dailyRewards;
    const map = weekly ? daily.weekReward : daily.dailyReward;
    if (weekly && !inWeek(daily.weekTime, now)) return null;
    try {
      const unclaimed = getClaimablePointRewards(daily, tiers, weekly);
      return {
        points: weekly ? daily.weekPoint : daily.dailyPoint,
        unclaimed,
        tiers: tiers.map(({ id, limit }) => ({
          id,
          limit,
          claimed: map[id] === true,
        })),
      };
    } catch {
      return null;
    }
  };
  return {
    day: gameDay(now),
    updated: now,
    ...(confirmedTasks.length && { confirmedTasks }),
    roleId: getIdentity(role),
    ...roleLevels(role),
    locks,
    states,
    clubBoss: locks["club-boss"] ? null : clubBossProgress(role, now),
    arena: locks["13"] ? null : (getDailyArenaState(role)?.progress ?? null),
    daily: locks.points ? null : rewards(false),
    weekly: locks["weekly-points"] ? null : rewards(true),
    deepSea: locks["deep-sea"] ? null : getDeepSeaState(role, now),
    dream,
    ...(dream === "本期已选将" && {
      dreamTeam: {
        beginTime: role.dungeon.beginTime,
        ids: dreamMembers(role.dungeon).map((m) => m.heroId),
        floor: role.dungeon.id ?? role.dungeon.levelId,
        ...(dreamCleared(role.dungeon) && { cleared: true }),
        ...(terminal && { terminal }),
      },
    }),
    passes: {},
  };
}

/** Execute an explicit role's plan. Every write is bounded and checked against the same session/day. */
export async function runPlan({
  session,
  plan,
  mode = "all",
  scheduled = false,
  hosted = scheduled,
  slots,
  onStart = () => {},
  yieldTurn,
  previous,
  roleId,
  config: raw,
  loadMarket = marketConfig,
  pacing = {},
  random = Math.random,
  check = () => {},
  report = () => {},
  reserve = () => false,
  confirmedGift = () => false,
  pendingChecks = {},
  reviewTasks,
  recordCheck = () => {},
  sleep = wait,
  now = Date.now,
}) {
  if (!validPlan(plan) || !allowed(plan, mode))
    throw new TaskError("请先在该角色计划中启用此项");
  const config = validateDailyTaskConfig(raw);
  const started = gameDay(now());
  let identity = roleId ? String(roleId) : null;
  let role;
  let view;
  let currentTask;
  let opening;
  let serverDay;
  let lastRead = session.lastRoleAt ?? -Infinity;
  const interval = (min, max) => min + Math.floor(random() * (max - min + 1));
  let lastTowerStart = -Infinity;
  let towerStarts = 0;
  const results = {};
  const inspectOnly = isSync(mode);
  const weekAllowed =
    !scheduled || !plan.weekdays || plan.weekdays.includes(gameWeekday(now()));
  const selected = slots && new Map(slots.map((s) => [s.id, s.until]));
  // A timed batch may claim the points earned by its own daily goals. The
  // participant flags and item budgets still come from the original plan.
  const hasDaily = () =>
    goals.some(
      (t) =>
        slots.some((slot) => slot.id === t.id && slot.until > now()) &&
        allowed(plan, t.id),
    );
  function active(id) {
    if (view.locks[id] || (!hosted && hostedIds.includes(id))) return false;
    if (id === "salt-cup" && !inspectOnly && !hosted) return false;
    if (mode === "overview-sync") {
      if (!trackingIds.includes(id) && id !== "pass-weekly") return false;
      if (!reviewTasks || reviewTasks.includes("overview-sync")) return true;
      return (
        reviewTasks.includes(id) ||
        (reviewTasks.includes("events-sync") &&
          id !== "tower-rewards" &&
          id !== "pass-weekly") ||
        (id === "pass-weekly" && reviewTasks.includes("weekly-sync")) ||
        (id === "tower-rewards" && reviewTasks.includes("tower")) ||
        (id === "evo-tower-rewards" && reviewTasks.includes("evo-fight"))
      );
    }
    if (mode === "events-sync")
      return id !== "tower-rewards" && trackingIds.includes(id);
    if (!selected && mode === "camp-attack" && id === "camp")
      return allowed(plan, "camp");
    if (mode === "weekly-sync") return id === "pass-weekly";
    if (weeklyIds.includes(id) && !weekAllowed) return false;
    if (selected) {
      if (!allowed(plan, id)) return false;
      if ((id === "points" || id === "weekly-points") && hasDaily())
        return true;
      if (id === "camp" && selected.get("camp-attack") > now()) return true;
      return selected.get(id) > now();
    }
    return (
      allowed(plan, id) &&
      (mode === "all" ||
        mode === id ||
        (Object.hasOwn(groups, mode) && groups[mode].includes(id)))
    );
  }
  const assertLive = () => {
    check();
    if (
      gameDay(now()) !== started ||
      (serverDay &&
        (now() < serverDay * 1000 || now() >= (serverDay + 86400) * 1000))
    )
      throw new TaskError("游戏日已切换，请重新同步");
  };
  async function send(cmd, params = {}, guard) {
    const towerStart = cmd === "fight_starttower";
    // The serial scheduler shares the most recent send across roles and
    // batches. Allow time already spent waiting for replies to count.
    let earliest =
      pacing.lastSent == null
        ? -Infinity
        : pacing.lastSent +
          (hosted ? interval(1800, 3200) : interval(1200, 2200));
    if (cmd === "role_getroleinfo" && Number.isFinite(lastRead))
      earliest = Math.max(
        earliest,
        lastRead + (hosted ? interval(2500, 4500) : interval(1800, 3000)),
      );
    if (towerStart && towerStarts)
      earliest = Math.max(
        earliest,
        lastTowerStart +
          (towerStarts % 10 === 0
            ? interval(10000, 15000)
            : interval(5000, 8000)),
      );
    const delay = earliest - now();
    if (delay > 0) await sleep(delay);
    assertLive();
    if (pacing.cooldownUntil > now())
      throw new TaskError("游戏限流，已暂停后续请求");
    if (cmd !== "role_getroleinfo" && view?.locks[currentTask])
      throw new StepDeferred(view.locks[currentTask]);
    if (cmd !== "role_getroleinfo" && selected?.get(currentTask) <= now())
      throw new StepDeferred("本轮任务时段已结束");
    guard?.();
    const lastSent = now();
    pacing.lastSent = lastSent;
    if (towerStart) {
      lastTowerStart = lastSent;
      towerStarts++;
    }
    if (cmd === "role_getroleinfo") lastRead = lastSent;
    const body = await session.send(cmd, params);
    assertLive();
    return body?.body ?? body;
  }
  async function read() {
    const response = await send("role_getroleinfo");
    role = response?.role;
    const actual = getIdentity(role);
    if (identity && identity !== actual)
      throw new TaskError("角色身份不匹配，已停止");
    identity = actual;
    const day = role?.dailyTask?.dailyTime;
    if (
      !Number.isSafeInteger(day) ||
      day <= 0 ||
      (serverDay && serverDay !== day) ||
      gameDay(day * 1000) !== started
    )
      throw new TaskError("游戏日未同步，已停止");
    serverDay = day;
    assertLive();
    const prior = view ?? previous;
    view = snapshot(role, config, raw, now());
    if (mode === "overview-sync") {
      // Preserve what this read actually established. It is not evidence of
      // which historical challenge caused a change in the game counters.
      view.genieReview = genieReview(role, view.updated);
      if (view.dreamTeam?.ids.length) view.dreamTeam.reviewedAt = view.updated;
    } else if (prior?.roleId === actual && prior.day === started) {
      if (prior.genieReview) view.genieReview = prior.genieReview;
      if (
        prior.dreamTeam?.reviewedAt &&
        prior.dreamTeam.beginTime === view.dreamTeam?.beginTime
      )
        view.dreamTeam.reviewedAt = prior.dreamTeam.reviewedAt;
    }
    if (prior?.roleId === actual) {
      for (const [id, entry] of Object.entries(prior.passes ?? {})) {
        if (
          !view.locks[id] &&
          entry?.at &&
          (!entry.until || entry.until > now()) &&
          (id === "pass-weekly"
            ? inWeek(Math.floor(entry.at / 1000), now())
            : gameDay(entry.at) === started)
        )
          view.passes[id] = entry;
      }
    }
    report(view, results);
    return role;
  }
  const state = (id) => view.states.find((t) => t.condition === id);
  function result(id, status, note, details = {}) {
    const priorBattles = results[id]?.battles;
    results[id] = { status, note };
    if (Number.isSafeInteger(details.code)) results[id].code = details.code;
    if (details.verifySpend) results[id].verifySpend = true;
    const battles =
      id === "club-boss" ? view.clubBoss : (details.battles ?? priorBattles);
    if (Number.isSafeInteger(battles)) results[id].battles = battles;
    // Both ordinary tower actions update the same column.
    const column =
      id === "tower"
        ? "tower-rewards"
        : id === "evo-fight"
          ? "evo-tower-rewards"
          : id;
    if (trackingIds.includes(column) || id === "pass-weekly") {
      if (status === "running" && !details.tower) delete view.passes[column];
      else
        view.passes[column] = {
          status:
            details.tower?.pending &&
            status !== "deferred" &&
            status !== "running"
              ? "claimable"
              : status,
          ...(details.tower ? { tower: details.tower } : {}),
          note,
          at: now(),
          ...(details.missions?.length ? { missions: details.missions } : {}),
          ...(details.until ? { until: details.until } : {}),
          ...(details.production ? { production: details.production } : {}),
        };
    }
    report(view, results);
  }
  async function step(id, execute) {
    const parent = currentTask;
    currentTask = id;
    onStart(id);
    result(id, "running", "执行中");
    try {
      await execute();
    } catch (error) {
      if (error instanceof StepSkipped)
        return result(id, "skipped", error.message);
      const latest =
        id === "tower"
          ? view.passes["tower-rewards"]?.tower
          : id === "evo-fight"
            ? view.passes["evo-tower-rewards"]?.tower
            : undefined;
      const note = latest
        ? `${results[id].note} · ${taskFailure(error)}`
        : taskFailure(error);
      // A live server can still reject an otherwise eligible role (for
      // example during a staged rollout). This is not a transport failure.
      const skipped =
        error?.gameCode === 200160 ||
        (error?.gameCode === 2300070 &&
          ["club", "peach", "camp", "camp-attack"].includes(id));
      result(id, skipped ? "skipped" : "deferred", note, {
        tower: latest,
        code: error?.gameCode,
      });
      if (error instanceof StepDeferred) return;
      if (
        !Number.isSafeInteger(error?.gameCode) ||
        error.gameCode <= 0 ||
        [200400, 200760, 12400000].includes(error.gameCode)
      )
        throw error;
      // A business rejection can be isolated only after a fresh same-role, same-day read.
      await read();
      if (id === "7" && error.gameCode === 400122 && opening) {
        const { itemId, number, stock, progress } = opening;
        const same =
          Number.isSafeInteger(stock) &&
          Number.isSafeInteger(progress) &&
          chestStock(role.items, itemId) === stock &&
          state(7)?.progress === progress;
        return result(
          id,
          same ? "blocked" : "deferred",
          `${chestName(itemId)} ×${number} · ${note} · ${same ? "库存和任务计数未变" : "库存或计数变化，请在游戏中核对"}，已保留额度，今日不再开箱`,
          { verifySpend: !same },
        );
      }
      if (error.gameCode === 200020 && id === "gacha")
        return freeGachaUsed(role)
          ? result(id, "completed", "游戏回读确认今日已完成")
          : result(
              id,
              "deferred",
              "未确认免费单抽（游戏返回 200020），本轮不再尝试",
            );
    } finally {
      currentTask = parent;
    }
  }
  await read();
  // A scheduled check and the inbox action both reconcile the original
  // proof without entering any executor, consuming slots or sending a write.
  if (mode === "sync" || mode === "overview-sync") {
    for (const [id, proof] of Object.entries(pendingChecks)) {
      const answer =
        id === "dream-team"
          ? verifyDream(proof, role, now())
          : verifyGenie(proof, role, now());
      if (answer.status !== "deferred") recordCheck(id, null);
      result(
        id,
        answer.status === "expired" ? "skipped" : answer.status,
        answer.reason,
      );
    }
  }
  if (
    mode === "sync" ||
    (mode === "overview-sync" &&
      reviewTasks &&
      ![...trackingIds, "pass-weekly"].some(active))
  )
    return { view, results };
  if (selected) {
    // One verified read covers every due slot for this role. Record locked
    // slots now so a later failure cannot replay them during this window.
    for (const [id, until] of selected) {
      if (!view.locks[id] || until <= now() || !allowed(plan, id)) continue;
      onStart(id);
      results[id] = { status: "skipped", note: `本轮跳过 · ${view.locks[id]}` };
      selected.delete(id);
    }
    if (Object.keys(results).length) report(view, results);
    if (!selected.size && !active("points") && !active("weekly-points"))
      return { view, results };
  } else if (view.locks[mode]) {
    results[mode] = { status: "skipped", note: view.locks[mode] };
    report(view, results);
    return { view, results };
  }
  // A configuration change must never raise the limits of an existing authorization.
  for (const goal of goals)
    if (active(goal.id) && state(goal.condition)?.required !== goal.count)
      throw new TaskError("官方任务目标已变更，请先复核计划");
  async function spend(key, amount, cmd, params) {
    const rule = costs.find((c) => c.id === key);
    const inventory = quantity(role, rule.item);
    if (
      !plan.spend.includes(key) ||
      !Number.isSafeInteger(inventory) ||
      inventory < amount ||
      amount < 1 ||
      amount > rule.max
    )
      return false;
    await send(cmd, params, () => {
      if (!reserve(started, key, amount, rule.max))
        throw new StepDeferred("今日授权额度已用完或上次结果待核对");
    });
    return true;
  }
  async function runGoal(goal) {
    const { id, condition } = goal;
    const before = state(condition);
    if (before.status !== "pending" && condition !== 13)
      return result(id, "skipped", "已达标");
    if (condition === 2)
      await send("system_mysharecallback", { isSkipShareCard: true, type: 3 });
    if (condition === 3) await send("friend_batch");
    if (condition === 4) {
      const stamp = role.statistics?.["recruit:one:free"] ?? 0;
      if (
        !role.statistics ||
        !Number.isSafeInteger(stamp) ||
        stamp < 0 ||
        stamp > now() / 1000
      )
        return result(id, "deferred", "免费次数未知");
      if (stamp < serverDay) {
        await send("hero_recruit", { recruitType: 3, recruitNumber: 1 });
        await read();
        if (state(4).progress <= before.progress)
          return result(id, "deferred", "免费招募未确认");
      }
      if (
        state(4).remaining &&
        !(await spend("recruit", 1, "hero_recruit", {
          recruitType: 1,
          recruitNumber: 1,
        }))
      )
        return result(id, "skipped", "等待手动招募或授权招募令");
    }
    if (condition === 5 || condition === 6) {
      // On time, collect naturally during the day. Only compress missed
      // collections late in the day, respecting the configured claim delay.
      const attempts =
        condition === 5 && selected && clock(now()) < "20:35"
          ? 1
          : before.remaining;
      for (let i = 0; i < attempts; i++) {
        const current = state(condition);
        if (!current.remaining) break;
        if (condition === 5) {
          if (!config.hangUpClaimInterval || config.hangUpClaimInterval > 60000)
            return result(id, "deferred", "挂机冷却时间待核对");
          await sleep(config.hangUpClaimInterval + 100);
          await send("system_claimhangupreward");
        } else {
          if (raw.CoinGetConf?.[current.progress + 1]?.diamondSpend !== 0)
            return result(id, "skipped", "无法确认下一次点金免费");
          await send("system_buygold", { buyNum: 1 });
        }
        await read();
        if (state(condition).progress <= current.progress) break;
      }
    }
    if (condition === 7) {
      const woodOnly = plan.spend.includes("box");
      const batch = boxBatch(role.items, woodOnly);
      if (batch === null)
        return result(id, "blocked", "宝箱库存数据异常，未开箱");
      if (!batch)
        return result(
          id,
          "skipped",
          woodOnly
            ? "木质宝箱不足 3 个，未开箱"
            : "各档宝箱均不足 3 个，未开箱",
        );
      const { itemId, number, stock } = batch;
      const label = `${chestName(itemId)} ×${number}`;
      await send("item_openbox", { itemId, number }, () => {
        // Reserve the full batch as its own cap. Any existing debit blocks
        // another batch, even if the second type or quantity is different.
        if (!reserve(started, "box", number, number))
          throw new StepSkipped("今日开箱额度已登记，不重复开箱");
        opening = { ...batch, progress: before.progress };
      });
      await read();
      const left = chestStock(role.items, itemId);
      const goal = state(7);
      if (left !== stock - number || goal?.remaining !== 0)
        return result(
          id,
          "deferred",
          `${label} · 库存扣减或日常进度未确认，今日不再开箱`,
          { verifySpend: true },
        );
      return result(
        id,
        "completed",
        `${label} · 库存 ${stock} → ${left}，开箱日常已达标`,
      );
    }
    if (condition === 12) {
      // The per-role shelf normally has only discounts and purchase counts.
      // The calendar cache is not a source of current prices.
      const catalog = await loadMarket();
      assertLive();
      const quotedAt = now();
      const shelf = await send("store_goodslist", { storeId: 1 });
      const offer = catalogOffer(shelf, catalog, role);
      if (offer.reason) return result(id, "blocked", offer.reason);
      const balance = role.diamond;
      await send("store_buy", { goodsId: offer.id }, () => {
        if (now() < quotedAt || now() - quotedAt > 30000)
          throw new StepSkipped("黑市报价已过期，未购买");
        if (!reserve(started, "market", 1, 1))
          throw new StepSkipped("今日黑市购买已尝试，不重复购买");
      });
      await read();
      const confirmed =
        state(12)?.remaining === 0 &&
        Number.isSafeInteger(role.diamond) &&
        balance - role.diamond === offer.price;
      return confirmed
        ? result(
            id,
            "completed",
            `黑市首格 · 青铜宝箱 ×2，已核实扣减 ${offer.price} 金砖`,
          )
        : result(
            id,
            "deferred",
            "购买回读与预期不符，请核对金砖与购物记录，今日不再购买",
            { verifySpend: true },
          );
    }
    if (condition === 14) {
      const outcome = await collectBottles({
        role,
        now,
        config: raw,
        write: send,
        read: send,
        readRole: read,
        dailyOnly: true,
      });
      return result(id, outcome.status, outcome.reason);
    }
    if (condition === 13) {
      const inWindow = () => clock(now()) >= "06:00" && clock(now()) < "22:00";
      if (!inWindow()) return result(id, "skipped", "开放时间 06:00–22:00");
      const arena = raw.ConstantConf;
      if (
        view.arena === null ||
        arena?.arenaMaxFreeNum !== 3 ||
        arena.arenaStarTime !== 21600 ||
        arena.arenaOverTime !== 79200
      )
        return result(id, "deferred", "无法确认免费场次或赛程");
      if (view.arena === 3) return result(id, "skipped", "已用完免费场次");
      if (
        !Number.isSafeInteger(session.battleVersion) ||
        session.battleVersion <= 0
      )
        return result(id, "deferred", "战斗版本待同步");
      await send("arena_startarea");
      for (let i = 0; i < 3 && view.arena !== null && view.arena < 3; i++) {
        const previous = view.arena;
        const targets = await send("arena_getareatarget", { refresh: false });
        const target =
          (targets?.rankList ??
            targets?.roleList ??
            targets?.targets ??
            targets?.targetList ??
            targets?.list ??
            targets)?.[0] ?? targets;
        const targetId = target?.roleId ?? target?.targetId ?? target?.id;
        if (!positiveId(targetId)) break;
        await send(
          "fight_startareaarena",
          { targetId, battleVersion: session.battleVersion },
          () => {
            if (!inWindow()) throw new TaskError("竞技场已关闭");
          },
        );
        await read();
        if (!confirmedFreeUse(role, "area:arena:last", previous))
          return result(
            id,
            "deferred",
            "竞技场次数变动异常，已停止，请核对门票",
            { verifySpend: true },
          );
        await collectProgress();
      }
      return result(
        id,
        view.arena === 3 ? "completed" : "deferred",
        `免费战斗 ${view.arena ?? "未知"}/3`,
      );
    }
    if (condition !== 5 && condition !== 6) await read();
    const done = !state(condition).remaining;
    if (
      condition === 5 &&
      selected &&
      !done &&
      state(condition).progress > before.progress
    )
      return result(
        id,
        "checked",
        `已收取 ${state(condition).progress}/${before.required} 次，稍后继续`,
      );
    result(
      id,
      done ? "completed" : "deferred",
      done ? "游戏已确认达标" : "尚有缺口，等待下次核对",
    );
  }
  // Claim confirmed progress before starting another task. Never replay an
  // unconfirmed claim in the same run, even if a later snapshot still shows it.
  const attempted = new Set();
  let dailyClaimed = 0;
  let weeklyClaimed = 0;
  // A reward can be implicit in a daily task and have no slot of its own.
  // Re-evaluate the same eligibility after pacing, before sending the claim.
  function claimWindow(reward, goal) {
    if (!active(reward) && !(goal && active(goal)))
      throw new StepSkipped("领取时段已结束，未提交");
  }
  async function collectProgress() {
    for (const task of view.states) {
      const id = String(task.condition);
      if (
        view.locks[id] ||
        state(task.condition)?.status !== "claimable" ||
        !(active("points") || active(id))
      )
        continue;
      const key = `claim-${task.id}`;
      if (attempted.has(key)) continue;
      attempted.add(key);
      await step(key, async () => {
        if (active("points")) onStart("points");
        await send("task_claimdailypoint", { taskId: task.id }, () =>
          claimWindow("points", id),
        );
        await read();
        const ok = state(task.condition).status === "claimed";
        result(
          key,
          ok ? "completed" : "deferred",
          ok ? "积分已领取" : "积分待核验",
        );
      });
    }
    if (active("points") && results.points?.status !== "deferred") {
      const ids = view.daily?.unclaimed;
      if (ids?.length) {
        await step("points", async () => {
          if (ids.some((id) => attempted.has(`day-${id}`)))
            return result("points", "deferred", "日奖励标记变化，请重新同步");
          for (const id of ids) attempted.add(`day-${id}`);
          await send("task_claimdailyreward", { rewardId: 0 }, () =>
            claimWindow("points"),
          );
          await read();
          if (
            !ids.every((id) =>
              view.daily?.tiers.some((t) => t.id === id && t.claimed),
            )
          )
            return result("points", "deferred", "日活跃宝箱待核验");
          dailyClaimed += ids.length;
          result("points", "completed", `已核实领取 ${dailyClaimed} 档日奖励`);
        });
      } else if (!results.points && ids)
        result("points", "completed", "暂无可领日奖励");
    }
    if (
      active("weekly-points") &&
      results["weekly-points"]?.status !== "deferred"
    ) {
      const ids = view.weekly?.unclaimed;
      if (ids?.length) {
        await step("weekly-points", async () => {
          const stamp = role.dailyTask.weekTime;
          for (const rewardId of ids) {
            if (!view.weekly?.unclaimed.includes(rewardId)) continue;
            const key = `week-${rewardId}`;
            if (attempted.has(key))
              return result(
                "weekly-points",
                "deferred",
                "周奖励标记变化，请重新同步",
              );
            attempted.add(key);
            await send("task_claimweekreward", { rewardId }, () =>
              claimWindow("weekly-points"),
            );
            await read();
            if (
              stamp !== role.dailyTask.weekTime ||
              !view.weekly?.tiers.some((t) => t.id === rewardId && t.claimed)
            )
              return result(
                "weekly-points",
                "deferred",
                "周积分领奖未确认，请重新同步",
              );
            weeklyClaimed++;
          }
          result(
            "weekly-points",
            "completed",
            `已核实领取 ${weeklyClaimed} 档周奖励`,
          );
        });
      } else if (!results["weekly-points"] && ids)
        result("weekly-points", "completed", "本周暂无可领档位");
    }
  }

  await collectProgress();
  for (const goal of goals) {
    if (!active(goal.id)) continue;
    if (goal.id === "14" && active("bottle-auto")) continue;
    await step(goal.id, () => runGoal(goal));
    await collectProgress();
  }
  const write = inspectOnly
    ? () => {
        throw new TaskError("只读核对期间不能领奖");
      }
    : send;
  let campInfo;
  const contest = {
    read: send,
    write,
    now,
    config: raw,
    sleep,
    inspectOnly,
    roleId: identity,
  };
  const evoRound = scheduled && active("evo-fight");
  const longBatch = scheduled && (active("tower") || evoRound);
  // Same-slot task rewards depend on today's newly settled fights.
  const order = evoRound
    ? scheduledExtras
        .filter(({ id }) => id !== "weird-tower-tasks")
        .concat(scheduledExtras.filter(({ id }) => id === "weird-tower-tasks"))
    : longBatch
      ? scheduledExtras
      : extras;
  for (const { id } of order) {
    // An authorized challenge checks chapter rewards before and after the
    // battle. A second pass could repeat a write with an uncertain receipt.
    if (id === "tower-rewards" && results.tower) continue;
    if (id === "evo-tower-rewards" && results["evo-fight"]) continue;
    if (!active(id) || id === "points" || id === "weekly-points") continue;
    await step(id, async () => {
      if (hostedIds.includes(id)) {
        if (
          id === "hangup-income" &&
          results["5"] &&
          results["5"].status !== "skipped"
        )
          return result(id, "skipped", "本轮已检查挂机收取，避免重复领取");
        // Startup catch-up can combine the normally staggered help and
        // income slots. Keep the same delay as the daily claim path.
        if (
          id === "hangup-income" &&
          results["hangup-help"]?.status === "completed"
        ) {
          if (!config.hangUpClaimInterval || config.hangUpClaimInterval > 60000)
            return result(id, "deferred", "挂机冷却时间待核对");
          await sleep(config.hangUpClaimInterval + 100);
          assertLive();
        }
        if (id === "bottle-auto" && active("14")) onStart("14");
        if (
          id === "evo-fight" &&
          selected?.has("evo-tower-rewards") &&
          allowed(plan, "evo-tower-rewards")
        )
          onStart("evo-tower-rewards");
        const run = freeDailyIds.includes(id) ? runFreeDaily : runMoreEvents;
        const outcome = await run(id, {
          ...contest,
          role,
          plan,
          pending: pendingChecks[id],
          markPending: (proof) => {
            assertLive();
            recordCheck(id, proof);
          },
          yieldTurn,
          readRole: read,
          battleVersion: session.battleVersion,
          reserve: (key, amount, max) => {
            assertLive();
            // The ledger prunes past dates. Keep each deep-sea attempt through Sunday.
            const through =
              id === "deep-auto"
                ? gameDay(weekStart(now()) + 6 * 86400000)
                : started;
            return reserve(through, key, amount, max);
          },
          onBossProgress: (battles) =>
            result(id, "running", `本轮已核实咸王挑战 ${battles} 场`, {
              battles,
            }),
          onProgress: (tower, note) => result(id, "running", note, { tower }),
        });
        return result(id, outcome.status, outcome.reason, outcome);
      }
      if (id === "tower" || id === "tower-rewards") {
        const challenge = id === "tower" && !inspectOnly;
        const claim = !inspectOnly && allowed(plan, "tower-rewards");
        // As in the batch tool, refresh passive recovery before trusting a
        // sub-cap balance. Only the verified role read can authorize a fight.
        const energy = role.tower?.energy;
        if (
          challenge &&
          Number.isSafeInteger(energy) &&
          energy >= 0 &&
          energy < 10 &&
          raw.ConstantConf?.towerEnergyMax === 10 &&
          raw.ConstantConf.towerEnergyUp === 1800
        ) {
          await send("tower_getinfo");
          await read();
        }
        if (challenge && claim && selected?.has("tower-rewards"))
          onStart("tower-rewards");
        const outcome = await runTower({
          role,
          now,
          readRole: read,
          config: raw,
          battleVersion: session.battleVersion,
          challenge,
          claim,
          yieldTurn,
          onProgress: (tower, note) => result(id, "running", note, { tower }),
          write: (cmd, args) =>
            write(cmd, args, () => {
              if (challenge && selected && !(selected.get("tower") > now()))
                throw new StepDeferred("咸将塔本轮挑战时段已结束");
            }),
        });
        return result(id, outcome.status, outcome.reason, outcome);
      }
      if (id === "evo-tower-rewards") {
        const outcome = await runEvoTower({
          ...contest,
          role,
          claim: !inspectOnly,
        });
        return result(id, outcome.status, outcome.reason, outcome);
      }
      if (id === "salt-cup") {
        const outcome = await saltCupStatus({
          ...contest,
          cupPick: plan.cupPick,
        });
        return result(id, outcome.status, outcome.reason, outcome);
      }
      if (id === "apex-guess") {
        const outcome = await apexGuess(contest);
        return result(id, outcome.status, outcome.reason, outcome);
      }
      if (id === "camp-attack") {
        if (!positiveId(role.legionId))
          return result(id, "skipped", "未确认俱乐部资格");
        if (inspectOnly) campInfo = await send("club_getinfo");
        const outcome = inspectOnly
          ? campProgress(campInfo, role, raw, now())
          : await campAttacks({
              ...contest,
              role,
              settings: plan.campSettings,
            });
        return result(id, outcome.status, outcome.reason, outcome);
      }
      if (id === "peach" || id === "pass-weekly") {
        if (id === "peach" && !positiveId(role.legionId))
          return result(id, "skipped", "未确认俱乐部资格");
        const action = id === "peach" ? peachRewards : weeklyPass;
        const outcome = await action({
          read: send,
          write,
          now,
          config: raw,
          role,
          inspectOnly,
        });
        return result(id, outcome.status, outcome.reason, outcome);
      }
      const task = periodic.find((t) => t.id === id);
      if (task) {
        const outcome = await task.run({
          read: send,
          roleId: identity,
          write,
          inspectOnly,
          now,
          readRole: read,
          loadConfig: () => raw,
        });
        const notes = outcome.details?.progress
          ?.map(
            (t) => `${t.name} ${t.target ? `${t.num}/${t.target}` : "待核对"}`,
          )
          .join(" · ");
        return result(id, outcome.status, notes || outcome.reason, outcome);
      }
      if (id === "club" || id === "signin") {
        const signed = () =>
          id === "club"
            ? clubSignInStatus(role)
            : dailySignInStatus(role, now());
        const before = signed();
        if (before !== "待签到")
          return result(
            id,
            "skipped",
            before || "无法确认签到资格或签到记录，本轮未发起签到",
          );
        await send(id === "club" ? "legion_signin" : "system_signinreward");
        await read();
        return result(
          id,
          signed() === "已签到" ? "completed" : "deferred",
          signed() === "已签到" ? "已签到" : "签到待核对",
        );
      }
      if (id === "camp") {
        if (!role.legionId || role.legionId === "0")
          return result(id, "skipped", "未确认俱乐部资格");
        if (inspectOnly) {
          const outcome = summarizeCamp(
            (campInfo ?? (await send("club_getinfo")))?.siege,
            now(),
          );
          return result(id, outcome.status, outcome.reason);
        }
        const { claimed } = await runCampChallenge({
          now,
          rewardsOnly: true,
          send: (cmd, args) => send(cmd, args),
        });
        return result(
          id,
          claimed ? "completed" : "skipped",
          claimed ? `已确认领取 ${claimed} 项` : "暂无可领任务或声望奖励",
        );
      }
      if (id === "cards") {
        const claimed = [];
        for (const cardId of [1, 4003]) {
          const card = raw.CardConf?.[cardId];
          if (!card || (cardId === 1 && card.cardSpend !== 0)) continue;
          const lastClaim = () => role.cardTime?.[cardId]?.lastClaimTime;
          // Paid cards must already exist on this role. This command only collects, never buys.
          if (cardId === 4003 && !role.cardTime?.[cardId]) continue;
          const stamp = lastClaim() ?? 0;
          if (!Number.isSafeInteger(stamp) || stamp < 0 || stamp >= serverDay)
            continue;
          await send("card_claimreward", { cardId });
          await read();
          if (!(lastClaim() >= serverDay))
            return result(id, "deferred", "每日卡礼包到账待核对");
          claimed.push(cardId === 1 ? "免费卡" : "永久卡");
        }
        return result(
          id,
          claimed.length ? "completed" : "skipped",
          claimed.length ? `已领取${claimed.join("、")}` : "暂无可确认的卡礼包",
        );
      }
      if (id === "gacha") {
        await read();
        const reason = freeGachaSkipReason(role, config);
        if (reason === null)
          return result(id, "skipped", "免费单抽资格未确认，本轮未抽取");
        if (reason) return result(id, "skipped", reason);
        await send("gacha_drawreward", { num: 1, isGroup: false });
        await read();
        const confirmed = freeGachaUsed(role);
        return result(
          id,
          confirmed ? "completed" : "deferred",
          confirmed ? "已确认免费单抽" : "免费次数待核对",
        );
      }
      if (id === "sweeps") {
        const available = () => getDailyGenieState(role, config);
        await read();
        if (available()?.unlocked === false)
          return result(id, "skipped", "灯神尚未解锁");
        if (!available()?.freeSweeps)
          return result(id, "deferred", "免费扫荡次数未知");
        let done = 0;
        for (const genieId of [1, 2, 3, 4]) {
          const sweep = () =>
            available()?.freeSweeps?.find((t) => t.genieId === genieId);
          if (sweep()?.completed !== false) continue;
          await send("genie_sweep", { genieId, sweepCnt: 1 });
          await read();
          if (!sweep()?.completed)
            return result(id, "deferred", "免费扫荡次数待确认");
          done++;
        }
        return result(
          id,
          done ? "completed" : "skipped",
          done ? `已核实 ${done} 个阵营的免费扫荡` : "暂无可免费扫荡的阵营",
        );
      }
      if (id === "tickets") {
        const count = () => getDailyGenieState(role, config)?.claimedTickets;
        if (getDailyGenieState(role, config)?.unlocked === false)
          return result(id, "skipped", "灯神尚未解锁");
        if (count() === undefined)
          return result(id, "deferred", "免费领券次数待核对");
        if (count() === 3 && role.statistics["genie:sweep:buy"] > 3)
          return result(id, "skipped", "已超过免费领券上限，未再领取");
        for (let i = 0; i < 3 && count() < 3; i++) {
          const n = count();
          const ticket = raw.genieSweepConf?.[n + 1];
          if (
            ticket?.price !== 0 ||
            (ticket.paymentType !== undefined && ticket.paymentType !== 0)
          )
            break;
          await send("genie_buysweep");
          await read();
          if (!confirmedFreeUse(role, "genie:sweep:buy", n))
            return result(
              id,
              "deferred",
              "领券次数变动异常，已停止，请核对消耗",
              { verifySpend: true },
            );
        }
        return result(
          id,
          count() === 3 ? "completed" : "deferred",
          `已领 ${count() ?? "未知"}/3`,
        );
      }
      // For single daily freebies the game has no separate claim-state
      // field. Reuse only confirmed same-role, same-day receipts on rechecks.
      if (
        selected &&
        (id === "gift" || id === "collection") &&
        confirmedGift(id)
      )
        return result(id, "checked", "今日已有领取确认，未重复请求");
      const deal = raw.DailyDealConf?.[1];
      if (
        id === "gift" &&
        (deal?.price !== 0 || deal.costItemID !== 0 || deal.paymentType !== 0)
      )
        return result(id, "skipped", "免费档待核对");
      const claim = {
        gift: "discount_claimreward",
        mail: "mail_claimallattachment",
        collection: "collection_claimfreereward",
      }[id];
      if (!claim) throw new TaskError("未知任务，已停止");
      if (id === "collection") await send("collection_goodslist");
      let receipt;
      try {
        receipt = await send(claim);
      } catch (error) {
        // A list/preflight or an unrelated command can use the same code.
        const code = error?.gameCode;
        const claimed =
          (id === "gift" && code === 1000020) ||
          (id === "collection" && code === 12000116);
        if (!claimed && !(id === "mail" && code === 900030)) throw error;
        await read();
        return claimed
          ? result(id, "checked", `今日免费奖励已领（${code}）`, { code })
          : result(
              id,
              "skipped",
              "附件已领取或邮件已删除（900030），本轮跳过",
              { code },
            );
      }
      if (Array.isArray(receipt?.reward) && receipt.reward.length > 0)
        return result(id, "completed", "收到奖励回执");
      if (id === "mail") return result(id, "checked", mailProcessed);
      result(id, "sent", "请求已返回，到账待核对");
    });
  }
  await read();
  await collectProgress();
  if (active("points") && !view.daily)
    result("points", "deferred", "日活跃档位待核对");
  if (active("weekly-points") && !view.weekly)
    result("weekly-points", "deferred", "周积分状态待核对");
  return { view, results };
}
