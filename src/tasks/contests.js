import { pickSupportedTeam, teamKey } from "../utils/apexPicks.js";
import {
  CampFormationError,
  getBattleDay,
  runCampChallenge,
} from "../utils/campChallenge.js";
import {
  campSeasons,
  campWindow,
  cupWindows,
  guessWindows,
  shortTime,
} from "./contestTimes.js";

const record = (v) => v && typeof v === "object" && !Array.isArray(v);
const valid = (v) => Number.isSafeInteger(v) && v >= 0;
const outcome = (status, reason, until) => ({ status, reason, until });
const pending = (reason) => outcome("deferred", reason);
const skipped = (reason) => outcome("skipped", reason);
const later = (slot, fallback) =>
  slot
    ? outcome("skipped", `${shortTime(slot.start)} 开放`, slot.start)
    : skipped(fallback);
class Closed extends Error {}

export function campProgress(info, role, config, now) {
  const today = getBattleDay(now);
  const slot = campWindow(campSeasons(config.ClubWarScheduleConf), now);
  const constants = config.ClubWarConstantConf;
  if (!slot || !today.open || slot.start > now)
    return later(slot, "没有已确认的营地赛程");
  if (
    constants?.challengeNum !== 10 ||
    constants.SuccessfulChallengeNum !== 3 ||
    constants.matchDayBattleTime?.[0] !== 36000 ||
    constants.matchDayBattleTime?.[1] !== 79200
  )
    return pending("营地时间或基础额度待核对");
  const { club, siege } = info ?? {};
  const id = String(role.roleId ?? role.id);
  if (
    !club ||
    !siege ||
    !record(siege.attackMap) ||
    !record(club.members) ||
    (siege.roleId != null && String(siege.roleId) !== id)
  )
    return pending("未确认本场个人挑战记录");
  if (
    String(club.phase) !== today.phase ||
    !record(club.oppoMap?.[today.weekday]?.defenders) ||
    !Object.values(club.members).some((member) => String(member?.roleId) === id)
  )
    return skipped("本期未参赛或尚无对手");
  const stats = siege.attackMap[today.key];
  if (stats !== undefined && !record(stats)) return pending("挑战记录格式异常");
  const count = stats === undefined ? 0 : stats.attackCnt;
  const wins = stats === undefined ? 0 : stats.aSuccessCnt;
  if (!valid(count) || !valid(wins) || wins > count)
    return pending("未确认今日次数和胜场");
  const available = count < 10 && wins < 3;
  return {
    ...outcome(
      available ? "available" : "checked",
      `挑战 ${count}/10 · 胜 ${wins}/3${available ? "" : " · 基础额度已满"}`,
      slot.end,
    ),
    count,
    wins,
  };
}

// The shared game runner selects opponents and presets. Hosted challenges use
// only the base allowance and verify every attack, including the final one.
export async function campAttacks({
  read,
  write,
  now,
  config,
  role,
  settings,
}) {
  let state;
  let pendingAttack = false;
  let confirmed = 0;
  const slot = campWindow(campSeasons(config.ClubWarScheduleConf), now());
  if (!slot || now() < slot.start) return later(slot, "没有已确认的营地赛程");
  const guard = () => {
    if (now() < slot.start || now() >= slot.end) throw new Closed();
  };
  try {
    await runCampChallenge({
      settings,
      now,
      challengeOnly: true,
      maxAttacks: 10,
      send: async (cmd, args) => {
        if (cmd === "club_attack") {
          if (
            state?.status !== "available" ||
            pendingAttack ||
            args.useItem !== false
          )
            throw new Closed();
          const result = await write(cmd, args, guard);
          pendingAttack = true;
          return result;
        }
        if (cmd === "role_getroleinfo") return { role };
        const data = await read(cmd, args);
        if (cmd === "club_getinfo") {
          const next = campProgress(data, role, config, now());
          if (pendingAttack) {
            if (
              next.count !== state.count + 1 ||
              next.wins < state.wins ||
              next.wins > state.wins + 1
            )
              throw new Closed();
            pendingAttack = false;
            confirmed++;
          }
          state = next;
          if (state.status !== "available") throw new Closed();
        }
        return data;
      },
    });
  } catch (error) {
    if (error instanceof CampFormationError)
      return outcome(
        "blocked",
        `${state.reason} · ${error.message}，请检查游戏阵容或修改托管计划`,
        slot.end,
      );
    if (!(error instanceof Closed)) throw error;
    if (pendingAttack || !state || now() >= slot.end)
      return pending("营地场次变化或挑战次数未确认");
  }
  if (confirmed)
    return outcome(
      "completed",
      `已核实 ${confirmed} 次 · ${state.reason}`,
      slot.end,
    );
  if (state?.status === "available")
    return outcome("checked", `${state.reason} · 无匹配目标`, slot.end);
  return state ?? pending("尚未取得营地状态");
}

export async function saltCupStatus({ read, config, now }) {
  const slot = cupWindows(config.FootballMatchScheduleConf).find(
    (t) => now() < t.end,
  );
  if (!slot || now() < slot.start) return later(slot, "暂无后续赛程");
  const bets = (await read("saltcup26_getbetinfo"))?.roleData?.betRecord?.[
    slot.id
  ];
  if (!record(bets) || now() >= slot.end) return pending("未确认本场盐杯记录");
  const matches = Object.values(bets);
  if (!matches.length || matches.some((t) => ![0, 1, 2, 3].includes(t?.pick)))
    return pending("本场对阵待核对");
  const done = matches.filter((t) => t.pick !== 0).length;
  return outcome(
    "checked",
    `已选 ${done}/${matches.length} 场 · 仅查询`,
    slot.end,
  );
}

function guessedTeams(info, slot, now, roleId) {
  if (info?.roleId != null && String(info.roleId) !== String(roleId))
    return null;
  const guesses = info?.guessMap;
  const day = info?.resetTime?.day;
  if (
    !record(guesses) ||
    (day != null && String(day) !== getBattleDay(now).key)
  )
    return null;
  const ids = Object.hasOwn(guesses, slot.id) ? guesses[slot.id] : [];
  if (!Array.isArray(ids) || ids.some((id) => teamKey(id) === null))
    return null;
  const set = new Set(ids.map(teamKey));
  return set.size === ids.length ? set : null;
}

// Only the current knockout schedule is eligible. A successful transport
// reply is insufficient: the new team must appear in this role's guessMap.
export async function apexGuess({
  read,
  write,
  config,
  now,
  sleep,
  inspectOnly,
  roleId,
}) {
  const slots = guessWindows(config.ApexScheduleConf).filter(
    (t) => t.end > now(),
  );
  const slot = slots[0];
  if (!slot || slot.start > now()) return later(slot, "暂无后续竞猜赛程");
  if (slots[1]?.start <= now())
    return pending("多个竞猜赛程重叠，请在游戏核对");
  const stage = config.ApexStageConf?.[slot.stage];
  const title = `第${slot.round}期 ${stage?.simpleName ?? "淘汰赛"}`;
  const guard = () => {
    if (now() < slot.start || now() >= slot.end) throw new Closed();
  };
  const lookup = async () =>
    guessedTeams(
      (await read("apex_getroleinfo"))?.apexRoleInfo,
      slot,
      now(),
      roleId,
    );
  let known = await lookup();
  if (!known) return pending("未确认本场竞猜记录");
  const summary = () => `${title} · 已猜 ${known.size}/${slot.limit}`;
  if (known.size >= slot.limit) return outcome("checked", summary(), slot.end);
  let index = 0;
  let submitted = 0;
  const seen = new Set();
  try {
    for (let page = 0; page < 64; page++) {
      guard();
      const response = await read(
        "apex_getguesslist",
        { scheduleId: slot.id, idx: index },
        guard,
      );
      guard();
      const pairs = response?.apexGuessList;
      if (!Array.isArray(pairs)) return pending("本场对阵数据不完整");
      for (const pair of pairs) {
        const pick = pickSupportedTeam(pair, known);
        if (!pick || pair.some((t) => t.isWin || seen.has(teamKey(t.teamId))))
          continue;
        for (const t of pair) seen.add(teamKey(t.teamId));
        if (inspectOnly)
          return outcome("available", `${summary()} · 有明确领先方`, slot.end);
        if (submitted) await sleep(3200);
        guard();
        await write("apex_guess", { teamId: pick.team.teamId }, guard);
        const after = await lookup();
        if (
          !after?.has(teamKey(pick.team.teamId)) ||
          after.size !== known.size + 1 ||
          [...known].some((id) => !after.has(id))
        )
          return pending(`${title} · 选队回读未确认`);
        known = after;
        submitted++;
        if (known.size >= slot.limit) break;
      }
      if (response.last === true || !pairs.length || known.size >= slot.limit)
        return outcome(
          submitted ? "completed" : "checked",
          summary() + (submitted ? "" : " · 暂无可选对阵"),
          slot.end,
        );
      index += pairs.length;
    }
    return pending("竞猜对阵分页待核对");
  } catch (error) {
    if (error instanceof Closed) return skipped("本场竞猜已截止，请重新同步");
    throw error;
  }
}
