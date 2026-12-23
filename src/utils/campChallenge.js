import { claimCampLevelRewards } from "./campRewards.js";
import { isTaskBusinessError } from "./dailyTaskState.js";
import { getLineupType } from "./HeroList.js";

export const CAMP_DEFAULTS = Object.freeze({
  campEnable: false,
  campGroup: 0,
  campSlotType: 0,
  campLevel: 0,
  campEnemyLineup: "",
  campFormation: 0,
});

// Client data 159b7a5224: ClubWarSlotConf (three theaters), ClubWarDifficultConf
// (HP 3/1/1), ClubWarConstantConf (schedule and caps), and ClubWarTaskConf.
const slotTypes = [3, 2, 1, 2, 3, 3, 3, 2, 3, 3];
const rewardChains = [[1], [5, 6, 7], [8, 9, 10], [11, 12, 13]];
const serverDay = (ms) => new Date(ms + 8 * 3600000);
const dayKey = (day) => day.toISOString().slice(2, 10).replaceAll("-", "");

function getTargetCandidates(defenders, settings, shuffle, attempts) {
  const candidates = Object.entries(defenders).filter(([key, defender]) => {
    const node = Number(key);
    if (
      !Number.isInteger(node) ||
      node < 1 ||
      node > 30 ||
      !defender?.roleId ||
      defender.defeated
    )
      return false;
    const hits = (defender.challengeCnt ?? 0) - (defender.failCnt ?? 0);
    if (!Number.isInteger(hits) || hits < 0 || hits >= 5) return false;
    const difficulty = hits < 3 ? 1 : hits - 1;
    return (
      (!settings.campGroup ||
        Number(settings.campGroup) === Math.ceil(node / 10)) &&
      (!settings.campSlotType ||
        Number(settings.campSlotType) === slotTypes[(node - 1) % 10]) &&
      (!settings.campLevel || Number(settings.campLevel) === difficulty)
    );
  });
  if (shuffle) {
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    }
  }
  // Rotate among matching nodes before repeating a fight against the same defender.
  return candidates.sort(
    ([a], [b]) => (attempts.get(a) || 0) - (attempts.get(b) || 0),
  );
}

async function findTarget(candidates, lineup, request) {
  for (const [key, defender] of candidates) {
    const team = await request("club_gettargetteam", {
      targetId: defender.roleId,
    });
    if (lineup) {
      const slots = Object.values(
        team?.roleBattleTeam?.battleTeam || team?.teamInfo?.team || {},
      );
      const heroes = slots
        .map((hero) => ({ heroId: hero?.heroId ?? hero?.id }))
        .filter((hero) => hero.heroId);
      if (!heroes.length || getLineupType(heroes) !== lineup) continue;
    }
    return { nodeId: Number(key), defender };
  }
}

export class CampFormationError extends Error {
  taskBusinessError = true;
}

export async function readCampFormation(request, formation, role) {
  role ??= (await request("role_getroleinfo", {}, 15000))?.role;
  if (!role) throw new Error("未获取到出战角色信息");
  const data = await request("presetteam_getinfo");
  const root = data?.presetTeamInfo ?? data;
  const presets = root?.presetTeamInfo ?? root;
  const preset = presets?.[formation];
  const battleTeam = {};
  // A live slot may have no saved copy. Conversely, an empty live map
  // must not hide a saved copy of the same requested formation.
  // On roles without saved presets, the server returns only their roleId.
  // Match TeamFormation's default slot 1 only for this exact same-role reply.
  const defaultTeam =
    data?.presetTeamInfo &&
    Object.keys(root).length === 1 &&
    root.roleId != null &&
    String(root.roleId) === String(role.roleId ?? role.id);
  const active =
    root?.useTeamId ??
    presets?.useTeamId ??
    data?.useTeamId ??
    (defaultTeam ? 1 : undefined);
  const useLiveTeam =
    Number(active) === Number(formation) &&
    Object.keys(role.battleTeam ?? {}).length > 0;
  const slots = useLiveTeam ? role.battleTeam : (preset?.teamInfo ?? preset);
  for (const [position, hero] of Object.entries(slots || {})) {
    if (!/^\d+$/.test(position)) continue;
    const id = Number(hero?.heroId ?? hero?.id);
    if (Number.isSafeInteger(id) && id > 0) battleTeam[position] = id;
  }
  if (!Object.keys(battleTeam).length) {
    throw new CampFormationError(`出战阵容 ${formation} 为空或未解锁`);
  }
  return {
    battleTeam,
    lordWeaponId: useLiveTeam
      ? (role.lordWeaponId ?? 0)
      : (preset?.weapon?.weaponId ?? 0),
    // PetRoleDataView identifies the equipped pet by slot -1.
    petUId: useLiveTeam
      ? (role.petData?.pets?.[-1]?.uId ?? "")
      : (preset?.petUId ?? ""),
  };
}

export function readyCampTasks(siege) {
  if (!siege?.taskProgress || !siege?.taskClaimedMap) return null;
  let ready = 0;
  for (const chain of rewardChains) {
    for (const id of chain) {
      if (Object.hasOwn(siege.taskClaimedMap, id)) continue;
      if (!campGoalReached(siege.taskProgress, id)) break;
      ready++;
    }
  }
  return ready;
}
function campGoalReached(progress, id) {
  return progress[id === 1 ? 4 : id] >= (id === 1 ? 3 : 1);
}

async function claimRewards(siege, today, request, log, result) {
  if (
    !siege?.taskResetTime ||
    dayKey(serverDay(siege.taskResetTime * 1000)) !== today
  ) {
    log("今日没有可领取的篝火任务奖励", "info");
    return;
  }
  const progress = { ...siege.taskProgress };
  const claimed = { ...siege.taskClaimedMap };
  let firstError;
  // ClubWarTaskConf groups sequential rewards by taskTeam. IDs 2–4 are retired.
  for (const chain of rewardChains) {
    for (const confId of chain) {
      if (Object.hasOwn(claimed, confId)) continue;
      if (!campGoalReached(progress, confId)) break;
      let updated;
      try {
        updated = await request("club_taskclaim", { confId });
      } catch (error) {
        if (!isTaskBusinessError(error)) throw error;
        firstError ??= error;
        log(`领取篝火任务 ${confId} 失败：${error.message}`, "error");
        break;
      }
      // Some claim replies only contain loot. Re-read progress before the next tier.
      let snapshot = updated?.siege;
      if (!Object.hasOwn(snapshot?.taskClaimedMap ?? {}, confId)) {
        snapshot = (await request("club_getinfo"))?.siege;
        if (!Object.hasOwn(snapshot?.taskClaimedMap ?? {}, confId))
          throw new Error(`服务器未确认篝火任务 ${confId} 的领奖记录`);
      }
      Object.assign(progress, snapshot.taskProgress);
      Object.assign(claimed, snapshot.taskClaimedMap);
      result.claimed++;
      log(`已领取篝火任务 ${confId} 的奖励`, "success");
    }
  }
  if (firstError) throw firstError;
  if (!result.claimed) log("今日没有可领取的篝火任务奖励", "info");
}

export function getBattleDay(ms) {
  const day = serverDay(ms);
  const weekday = day.getUTCDay();
  const monday = new Date(day);
  monday.setUTCDate(day.getUTCDate() - ((weekday + 6) % 7));
  return {
    weekday,
    key: dayKey(day),
    phase: dayKey(monday),
    open:
      weekday >= 2 &&
      weekday <= 4 &&
      day.getUTCHours() >= 10 &&
      day.getUTCHours() < 22,
  };
}

/** Run one account's camp operation using its existing connection. */
export async function runCampChallenge({
  send,
  settings = {},
  log = () => {},
  shouldStop = () => false,
  now = Date.now,
  rewardsOnly = false,
  challengeOnly = false,
  maxAttacks = Infinity,
  shuffleTargets = false,
}) {
  const options = { ...CAMP_DEFAULTS, ...settings };
  const result = { attacks: 0, claimed: 0 };
  async function request(command, params = {}, timeout = 8000) {
    if (shouldStop()) {
      const error = new Error("篝火任务已停止");
      error.interrupted = true;
      throw error;
    }
    return send(command, params, timeout);
  }
  const readCamp = async () => {
    const info = await request("club_getinfo");
    if (!info || (!info.club && !info.siege))
      throw new Error("未获取到篝火营地状态");
    return info;
  };
  let info;
  try {
    info = await readCamp();
  } catch (error) {
    if (!/\b2300070\b/.test(error.message)) throw error;
    log("当前角色未加入俱乐部，跳过篝火营地", "info");
    return result;
  }
  let attackError;
  if (!rewardsOnly) {
    try {
      let team;
      let role;
      let previousCount = -1;
      let targetRefreshes = 0;
      const attempts = new Map();
      while (result.attacks < maxAttacks) {
        const today = getBattleDay(now());
        const club = info.club;
        const defenders = club?.oppoMap?.[today.weekday]?.defenders;
        if (!today.open || !defenders || String(club?.phase) !== today.phase) {
          log("当前没有开放的篝火对战", "info");
          break;
        }
        if (!info.siege) throw new Error("未获取到个人篝火挑战次数");
        if (!role) {
          const data = await request("role_getroleinfo", {}, 15000);
          role = data?.role;
          if (!role) throw new Error("未获取到出战角色信息");
          const roleId = role.roleId ?? info.siege.roleId;
          if (
            !roleId ||
            !Object.values(club.members || {}).some(
              (member) => String(member?.roleId) === String(roleId),
            )
          ) {
            log("当前角色未参加本期篝火对战", "info");
            break;
          }
        }
        const record = info.siege.attackMap?.[today.key];
        const count = Number(record?.attackCnt ?? 0);
        const wins = Number(record?.aSuccessCnt ?? 0);
        const hasPass =
          Number(role.statisticsTime?.["paid:car:s"] ?? 0) * 1000 > now();
        if (count >= (hasPass ? 15 : 10) || wins >= (hasPass ? 5 : 3)) {
          log("今日篝火挑战次数或胜场已达上限", "info");
          break;
        }
        if (
          !Number.isInteger(count) ||
          !Number.isInteger(wins) ||
          count <= previousCount ||
          wins < 0 ||
          wins > count
        ) {
          throw new Error("服务器未确认最新挑战次数，已停止出战");
        }
        const candidates = getTargetCandidates(
          defenders,
          options,
          shuffleTargets,
          attempts,
        );
        const target = await findTarget(
          candidates,
          options.campEnemyLineup,
          request,
        );
        if (!target) {
          log("当前没有符合设置的篝火对手", "info");
          break;
        }
        team ??= await readCampFormation(
          request,
          options.campFormation || settings.arenaFormation || 1,
          role,
        );
        const { nodeId, defender } = target;
        let response;
        try {
          response = await request("club_attack", {
            nodeId,
            targetId: defender.roleId,
            targetIsMirror: !!defender.mirror,
            challengeCnt: defender.challengeCnt ?? 0,
            failCnt: defender.failCnt ?? 0,
            useItem: false,
            teamSetParams: team,
          });
        } catch (error) {
          // Another player changed this defender. Re-read before choosing a target.
          const changed =
            error.gameCode == null
              ? /\b13000070\b/.test(error.message)
              : error.gameCode === 13000070;
          if (!changed || targetRefreshes >= 1) throw error;
          targetRefreshes++;
          info = await readCamp();
          continue;
        }
        previousCount = count;
        result.attacks++;
        attempts.set(String(nodeId), (attempts.get(String(nodeId)) || 0) + 1);
        const battle = response?.battleData?.result;
        const hp = battle?.accept?.ext?.curHP;
        const won =
          battle?.isWin ?? (typeof hp === "number" ? hp === 0 : undefined);
        const outcome =
          won === undefined ? "已挑战" : won ? "挑战胜利" : "挑战失败";
        log(
          `第 ${Math.ceil(nodeId / 10)} 组 · ${defender.name || defender.roleId}（据点 ${nodeId}）：${outcome}`,
          won === undefined ? "info" : won ? "success" : "warning",
        );
        info = await readCamp();
      }
    } catch (error) {
      if (challengeOnly || !isTaskBusinessError(error) || shouldStop())
        throw error;
      attackError = error;
      log(`篝火挑战中断：${error.message}`, "error");
      info = await readCamp();
    }
  }
  if (challengeOnly) return result;
  let rewardError;
  try {
    await claimRewards(
      info.siege,
      getBattleDay(now()).key,
      request,
      log,
      result,
    );
  } catch (error) {
    if (!isTaskBusinessError(error) || shouldStop()) throw error;
    rewardError = error;
    log(`领取篝火任务奖励失败：${error.message}`, "error");
  }
  const claimedLevels = await claimCampLevelRewards(request, info.siege);
  if (claimedLevels > 0) {
    result.claimed += claimedLevels;
    log(`已领取 ${claimedLevels} 档篝火声望等级奖励`, "success");
  }
  if (rewardError) throw rewardError;
  if (attackError) throw attackError;
  return result;
}
