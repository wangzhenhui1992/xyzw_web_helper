import { HERO_DICT } from "../utils/HeroList.js";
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
  if (
    deep &&
    role.dailyTask?.weekTime !== undefined &&
    !inWeek(role.dailyTask.weekTime, now)
  )
    return null;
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
  const roleId = ctx.roleId ?? ctx.role.roleId ?? ctx.role.id;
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
    if (
      !roleId ||
      String(role?.roleId ?? role?.id) !== String(roleId) ||
      role?.dailyTask?.dailyTime !== day ||
      gameDay(day * 1000) !== gameDay(at) ||
      (deep && !inWeek(role.dailyTask.weekTime, at)) ||
      !count(role.levelId) ||
      !record(role.genie)
    )
      return null;
    const used = genieUses(role, deep, at);
    if (used === null) return null;
    const floors = {};
    for (const i of ids) {
      const index = Object.hasOwn(role.genie, i) ? role.genie[i] : -1;
      if (!Number.isInteger(index) || index < -1 || index >= max) return null;
      floors[i] = index + 1;
    }
    return { role, used, floors };
  }
  const previous = genieUses(ctx.role, deep, now());
  let state = await snapshot();
  if (!state || (previous !== null && state.used < previous))
    return finish("灯神挑战次数或层数待核对", true);
  while (state.used < limit) {
    if (fights === 5 && (await ctx.yieldTurn?.())) {
      const latest = await snapshot();
      if (
        !latest ||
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
    const attempt = await reservedAttempt(
      ctx.write,
      "fight_startgenie",
      team,
      () => ctx.reserve?.(`${id}:${used}`, 1, 1),
    );
    if (!attempt) return finish("该次挑战已提交，未确认新次数前不重试", true);
    const result = attempt.reply;
    const battle = result?.battleData;
    const won = battle?.result?.isWin ?? result?.isWin;
    last = team.genieId;
    state = await snapshot();
    if (
      !state ||
      state.used !== used + 1 ||
      typeof won !== "boolean" ||
      (result.isWin !== undefined && result.isWin !== won) ||
      (battle?.version !== undefined && battle.version !== battleVersion) ||
      ids.some((i) => state.floors[i] !== floors[i] + Number(i === last && won))
    )
      return finish("灯神战斗结果、挑战次数或通关层数不一致，已停止", true);
    fights++;
    wins += Number(won);
  }
  return finish(`${deep ? "本周" : "今日"}挑战次数已用完`);
}
