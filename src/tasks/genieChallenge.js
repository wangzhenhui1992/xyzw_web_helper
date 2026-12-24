import { HERO_DICT } from "../utils/HeroList.js";
import { outcomeOf, receiptIssues } from "./battleReceipt.js";
import { gameDay, inWeek, weekStart } from "./plan.js";

const factions = ["魏国", "蜀国", "吴国", "群雄"];
const count = (n) => Number.isSafeInteger(n) && n >= 0;
const record = (v) => v && typeof v === "object" && !Array.isArray(v);

// Android game 0e890 RoleDataView and TEST_REMOTE_MODULE fcdb6 Statistics.
// The daily free sweep and ticket counters are unrelated to these two keys.
export function genieUses(role, deep, now) {
  const key = deep ? "pearl:genie:battle" : "genie:battle";
  const { statistics, statisticsTime } = role;
  if (!record(statistics) || !record(statisticsTime)) return null;
  if (deep && !inWeek(role.dailyTask?.weekTime, now)) return null;
  if (!Object.hasOwn(statistics, key) && !Object.hasOwn(statisticsTime, key))
    return Object.keys(statistics).length && Object.keys(statisticsTime).length
      ? 0
      : null;
  const stamp = statisticsTime[key];
  const used = statistics[key];
  if (
    !count(stamp) ||
    (stamp !== 0 && stamp < 1e9) ||
    stamp * 1000 > now ||
    !count(used) ||
    used > 10 ||
    (!stamp && used)
  )
    return null;
  return stamp * 1000 <
    (deep ? weekStart(now) : role.dailyTask.dailyTime * 1000)
    ? 0
    : used;
}

// GenieDeployDataAdapter loads these maps for the selected faction. Do not
// substitute the current main team, recruit heroes or move equipment.
function formation(role, id) {
  const saved = role.genieBattleTeam?.[id];
  if (!record(saved)) return null;
  const members = Object.entries(saved);
  if (!members.length || new Set(Object.values(saved)).size !== members.length)
    return null;
  for (const [slot, heroId] of members) {
    const hero = role.heroes?.[heroId];
    if (
      !/^[0-4]$/.test(slot) ||
      !count(heroId) ||
      !heroId ||
      !record(hero) ||
      (hero.heroId !== undefined && hero.heroId !== heroId) ||
      (id !== 5 && HERO_DICT[heroId]?.type !== factions[id - 1])
    )
      return null;
  }
  const lordWeaponId = role.genieLordWeapon?.[id] ?? 0;
  const petUId = role.geniePet?.[id] ?? "";
  if (!count(lordWeaponId) || typeof petUId !== "string") return null;
  return { battleTeam: { ...saved }, genieId: id, lordWeaponId, petUId };
}

// Config 71fa9 genieLevelConf: S1 through floor 15; S7 for floors 16/17
// and all deep floors. If season is absent, require proof of an equivalent
// threshold in the role's own cleared floors.
function openFloor(role, id, cleared) {
  const required = id === 5 || cleared >= 15 ? 7 : 1;
  if (role.season !== undefined)
    return count(role.season) && role.season >= required;
  return [1, 2, 3, 4, 5].some((i) => {
    const index = role.genie[i];
    return (
      count(index) &&
      index < (i === 5 ? 10 : 17) &&
      (required === 1 || i === 5 || index >= 15)
    );
  });
}

const genieName = (id) => (id === 5 ? "深海灯神" : `${factions[id - 1]}灯神`);
const deferred = (reason) => ({ status: "deferred", reason });

function periodIssue(role, roleId, deep, now) {
  const day = role?.dailyTask?.dailyTime;
  const actual = role?.roleId ?? role?.id;
  if (
    (typeof actual !== "string" && !Number.isSafeInteger(actual)) ||
    !/^[1-9]\d{0,19}$/.test(roleId) ||
    String(actual) !== roleId
  )
    return "灯神角色身份不符";
  if (
    !count(day) ||
    !day ||
    day * 1000 > now ||
    gameDay(day * 1000) !== gameDay(now)
  )
    return "灯神当日进度尚未同步";
  if (deep && !inWeek(role.dailyTask.weekTime, now))
    return "深海灯神本周进度尚未同步";
  if (!count(role.levelId)) return "灯神解锁条件待核对";
}

function readProgress(role, deep, now) {
  const used = genieUses(role, deep, now);
  if (used === null) return { reason: "灯神挑战次数或统计时间异常" };
  if (!record(role.genie)) return { reason: "灯神通关记录缺失" };
  const floors = {};
  for (const i of deep ? [5] : [1, 2, 3, 4]) {
    const index = Object.hasOwn(role.genie, i) ? role.genie[i] : -1;
    if (!Number.isInteger(index) || index < -1 || index >= (deep ? 10 : 17))
      return { reason: `${genieName(i)}通关层数异常` };
    floors[i] = index + 1;
  }
  return { role, used, floors };
}

// Only expose progress that passed the same validation as a battle read.
export function genieReview(role, now) {
  const review = { at: now, floors: {} };
  for (const id of ["genie-auto", "deep-auto"]) {
    const state = readProgress(role, id === "deep-auto", now);
    if (state.reason) continue;
    review[id] = state.used;
    review.floors[id] = Object.values(state.floors);
  }
  return review;
}

// A later read may verify the count and floor after a lost reply. It cannot
// authorise another fight in that run or override an inconsistent battle report.
function compare(proof, state, immediate = false) {
  const { genieId, used, floors, outcome } = proof;
  const name = genieName(genieId);
  const stop = (why, retry = false) => ({
    ...deferred(`${name}${why}，已停止`),
    retry,
  });
  if (Object.hasOwn(receiptIssues, outcome))
    return stop(receiptIssues[outcome]);
  if (immediate && outcome === "missing")
    return stop("战报缺少胜负，请核实进度");
  if (state.reason) return deferred(state.reason);
  const delta = state.used - used;
  if (delta < 0 || delta > 1)
    return stop(`挑战次数应为 ${used + 1}/10，实际 ${state.used}/10`);
  for (const i of Object.keys(state.floors)) {
    if (Number(i) !== genieId && floors[i] !== state.floors[i])
      return stop(`挑战期间${genieName(Number(i))}层数也发生了变化`);
  }
  const gained = state.floors[genieId] - floors[genieId];
  if (gained < 0 || gained > 1) return stop("通关层数变化异常");
  if (outcome === "lost" && gained) return stop("战报为战败，通关层数却增加");
  if (!delta) return stop(`挑战次数仍为 ${used}/10`, true);
  if (outcome === "won" && !gained)
    return stop(`战报为胜利，通关记录仍为 ${floors[genieId]} 层`, true);
  const unconfirmed = outcome === "missing" || outcome === "pending";
  return {
    status: "checked",
    reason: `${name}已核实挑战 ${state.used}/10，已通关 ${state.floors[genieId]} 层${unconfirmed ? "，无法确认该场胜负" : ""}`,
  };
}

export function verifyGenie(proof, role, now) {
  const deep = proof?.task === "deep-auto";
  const ids = deep ? [5] : [1, 2, 3, 4];
  const max = deep ? 10 : 17;
  if (
    !count(now) ||
    typeof proof?.roleId !== "string" ||
    (!deep && proof?.task !== "genie-auto") ||
    !count(proof.day) ||
    proof.day < 1e9 ||
    proof.day * 1000 > now ||
    !count(proof.used) ||
    proof.used >= 10 ||
    !ids.includes(proof.genieId) ||
    !record(proof.floors) ||
    ids.some((i) => !count(proof.floors[i]) || proof.floors[i] > max) ||
    proof.floors[proof.genieId] >= max ||
    typeof proof.outcome !== "string" ||
    (!["pending", "missing", "won", "lost"].includes(proof.outcome) &&
      !Object.hasOwn(receiptIssues, proof.outcome))
  )
    return deferred("灯神战前记录不完整，无法核实");
  const issue = periodIssue(role, proof.roleId, deep, now);
  if (issue) return deferred(issue);
  if (role.levelId < (deep ? 6001 : 3001)) return deferred("灯神挑战尚未解锁");
  const period = deep ? weekStart : gameDay;
  if (period(proof.day * 1000) !== period(now))
    return {
      status: "expired",
      reason: deep
        ? "深海灯神已进入新一周，上周结果未确认"
        : "灯神已进入新一天，昨日结果未确认",
    };
  if (
    role.dailyTask.dailyTime < proof.day ||
    (!deep && role.dailyTask.dailyTime !== proof.day)
  )
    return deferred("灯神战前日期与本次记录不符");
  const { status, reason } = compare(proof, readProgress(role, deep, now));
  return { status, reason };
}

export async function runGenieChallenge(id, ctx, reservedAttempt) {
  if (ctx.inspectOnly || !ctx.plan?.tasks?.includes(id))
    return { status: "skipped", reason: "未授权自动挑战" };
  const deep = id === "deep-auto";
  const ids = deep ? [5] : [1, 2, 3, 4];
  const { config, now, readRole, battleVersion } = ctx;
  const limit = deep
    ? config.ConstantConf?.PearlGenieWeekLimit
    : config.ConstantConf?.genieDailyChance;
  const max = deep ? 10 : 17;
  const day = ctx.role.dailyTask.dailyTime;
  const roleId = String(ctx.roleId ?? ctx.role.roleId ?? ctx.role.id);
  if (String(ctx.role.roleId ?? ctx.role.id) !== roleId)
    return deferred("灯神角色身份不符");
  let fights = 0;
  let wins = 0;
  let last = 0;
  function finish(reason, uncertain = false) {
    return {
      status: uncertain ? "deferred" : fights ? "completed" : "skipped",
      reason:
        (fights ? `本轮已核实 ${fights} 场，通过 ${wins} 层 · ` : "") + reason,
    };
  }
  if (ctx.pending != null) {
    if (ctx.pending.task !== id || ctx.pending.roleId !== roleId)
      return deferred("灯神待核对记录与当前角色或任务不符");
    const verified = verifyGenie(ctx.pending, await readRole(), now());
    if (verified.status !== "deferred") ctx.markPending?.(null);
    if (verified.status !== "expired") return verified;
  }
  if (
    limit !== 10 ||
    !count(battleVersion) ||
    !battleVersion ||
    ids.some(
      (i) =>
        config.genieConf?.[i]?.id !== i || config.genieConf[i].maxLevel !== max,
    )
  )
    return finish("灯神挑战配置或战斗版本待核对", true);

  async function snapshot() {
    const role = await readRole();
    const at = now();
    const reason = periodIssue(role, roleId, deep, at);
    if (reason) return { reason };
    if (role.levelId < (deep ? 6001 : 3001) && last)
      return { reason: "灯神解锁条件发生变化，已停止" };
    if (role.dailyTask.dailyTime !== day)
      return { reason: "灯神挑战期间游戏日发生变化" };
    return readProgress(role, deep, at);
  }
  const previous = genieUses(ctx.role, deep, now());
  let state = await snapshot();
  if (state.reason) return finish(state.reason, true);
  if (previous !== null && state.used < previous)
    return finish("灯神挑战次数回退，已停止", true);
  while (state.used < limit) {
    if (fights === 5 && (await ctx.yieldTurn?.())) {
      const latest = await snapshot();
      if (
        latest.reason ||
        latest.used !== state.used ||
        ids.some((i) => latest.floors[i] !== state.floors[i])
      )
        return finish("轮转期间灯神进度变化，已停止", true);
      state = latest;
    }
    const { role, used, floors } = state;
    if (role.levelId < (deep ? 6001 : 3001)) return finish("尚未解锁灯神挑战");
    const pending = ids.filter((i) => floors[i] < max);
    if (!pending.length) return finish("已全部通关");
    const ready = pending.filter((i) => openFloor(role, i, floors[i]));
    if (!ready.length) return finish("下一层赛季条件未满足或未确认");
    const teams = ready.map((i) => formation(role, i)).filter(Boolean);
    const team = teams.find((t) => t.genieId > last) ?? teams[0];
    if (!team) return finish("请先在游戏保存对应的灯神阵容");
    // Reserve this particular attempt before sending. Re-entering after an
    // ambiguous result must never replay the same count, even after restart.
    const proof = {
      task: id,
      roleId,
      day,
      genieId: team.genieId,
      used,
      floors,
      outcome: "pending",
    };
    const attempt = await reservedAttempt(
      ctx.write,
      "fight_startgenie",
      team,
      () => {
        if (!ctx.reserve?.(`${id}:${used}`, 1, 1)) return false;
        ctx.markPending?.(proof);
        return true;
      },
    );
    if (!attempt) return finish("该次挑战已提交，未确认新次数前不重试", true);
    const receipt = {
      ...proof,
      outcome: outcomeOf(attempt.reply, battleVersion),
    };
    ctx.markPending?.(receipt);
    last = team.genieId;
    state = await snapshot();
    let check = compare(receipt, state, true);
    // A result can arrive before the role counters. Retry only the read,
    // once, and only if there is no contradictory evidence.
    if (check.retry) {
      await ctx.sleep?.(1200);
      state = await snapshot();
      check = compare(receipt, state, true);
    }
    if (check.status !== "checked") return finish(check.reason, true);
    ctx.markPending?.(null);
    fights++;
    wins += Number(receipt.outcome === "won");
  }
  return finish(`${deep ? "本周" : "今日"}挑战次数已用完`);
}
