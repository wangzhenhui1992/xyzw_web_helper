import { ApexAction, runApexAction } from "@/utils/apexRateLimit";
import {
  apexConstantConf,
  calibrateServerTime,
  checkSupportInTime,
  getCurrentSeason,
  getOpenApexRounds,
  getSupportGroupId,
  getSupportScheduleId,
} from "@/utils/apexRules";

const activeTokens = new Set();
const TIMEOUT_MS = 8000;

function count(value) {
  if (typeof value === "string" && /^\d+$/.test(value)) value = Number(value);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function votesForRound(role, round) {
  // 与盐山面板读取角色数据一致：服务器可以省略空的助威记录。
  const { voteMap = {} } = role;
  if (!isRecord(voteMap)) throw new Error("角色助威记录无效");
  const votes = Object.hasOwn(voteMap, round) ? voteMap[round] : {};
  if (
    !isRecord(votes) ||
    Object.values(votes).some((entry) => count(entry?.cnt) === null)
  ) {
    throw new Error(`第 ${round} 期助威记录不完整`);
  }
  return votes;
}

function supportGroup(role, round, season, time) {
  const schedule = getSupportScheduleId(round, season, time);
  const group = getSupportGroupId(role.group, schedule);
  if (schedule <= 0 || !Number.isSafeInteger(group) || group < 1) {
    throw new Error("无法确定助威榜分组");
  }
  return group;
}

async function readLeader(request, round, groupId) {
  const seen = new Set();
  let highest = 0;
  let leader = null;
  for (;;) {
    const page = await request(ApexAction.READ, "apex_getvotelist", {
      round,
      groupId,
      idx: seen.size,
    });
    const rows = page?.apexVoteList;
    if (
      seen.size === 0 &&
      page?.last === true &&
      !Object.hasOwn(page, "apexVoteList")
    )
      return null;
    if (
      !Array.isArray(rows) ||
      seen.size + rows.length > apexConstantConf.rankShowNum
    ) {
      throw new Error("助威榜数据不完整");
    }
    for (const team of rows) {
      const id = team?.teamId;
      if (!(typeof id === "string" && id.trim()) && count(id) === null)
        throw new Error("助威榜缺少队伍编号");
      if (seen.has(String(id)))
        throw new Error("助威榜分页出现重复队伍，请稍后重新读取");
      seen.add(String(id));
      if (team.isOut === true) continue;
      if (team.isOut !== undefined && team.isOut !== false)
        throw new Error("助威榜队伍状态无效");
      const support = count(team.cheerCnt);
      if (support === null) throw new Error("助威榜缺少队伍人气数据");
      if (support > highest) {
        highest = support;
        leader = team;
      } else if (support === highest) {
        leader = null;
      }
    }
    if (page.last === true) return leader;
    if (!rows.length) throw new Error("助威榜分页尚未结束，请稍后重新读取");
  }
}

/** 将当前全部鼓槌投给一个开放期的唯一人气领先队；该期已有助威即跳过。 */
export async function runApexAutoCheer({
  tokenId,
  send,
  round,
  ensureConnection,
  shouldStop = () => false,
  onLog = () => {},
}) {
  const result = {
    successCount: 0,
    skipCount: 0,
    failCount: 0,
    stopped: false,
  };
  const skip = (message) => {
    result.skipCount++;
    onLog(message, "info");
  };
  const cancelled = new Error("助威已停止");
  const request = (action, cmd, params, beforeSend) => {
    if (shouldStop()) throw cancelled;
    return runApexAction(
      action,
      (queuedMs) => {
        if (shouldStop()) throw cancelled;
        beforeSend?.();
        return send(cmd, params, TIMEOUT_MS + queuedMs);
      },
      { maxRetry: action === ApexAction.READ ? 1 : 0 },
    );
  };
  const readRole = async () => {
    const response = await request(ApexAction.READ, "apex_getroleinfo", {});
    if (!isRecord(response?.apexRoleInfo))
      throw new Error("未获取到盐山角色信息");
    return response.apexRoleInfo;
  };
  const account = String(tokenId);
  if (activeTokens.has(account)) {
    onLog("该账号正在执行盐山自动助威", "warning");
    return { ...result, stopped: true };
  }
  activeTokens.add(account);
  try {
    if (shouldStop()) throw cancelled;
    if (ensureConnection) await ensureConnection();
    const role = await readRole();
    const localTime = Date.now();
    const offset =
      calibrateServerTime(localTime, role.resetTime?.day) - localTime;
    const now = () => Date.now() + offset;
    const season = getCurrentSeason(now());
    const rounds = getOpenApexRounds("vote", season, now()).filter(
      (current) => round === undefined || round === current,
    );
    if (!rounds.length) skip("当前没有开放的助威期");
    for (const current of rounds) {
      if (shouldStop()) throw cancelled;
      const eligible = (snapshot) => {
        if (count(snapshot.resetTime?.season) !== season)
          throw new Error("角色赛季与助威赛程不一致");
        const stock = count(snapshot.voteItemCnt);
        if (stock === null) throw new Error("鼓槌库存不完整");
        if (!stock) {
          skip("当前没有可用鼓槌");
          return false;
        }
        if (
          Object.values(votesForRound(snapshot, current)).some(
            (entry) => count(entry.cnt) > 0,
          )
        ) {
          skip(`第 ${current} 期已经助威过`);
          return false;
        }
        return true;
      };
      if (!eligible(role)) {
        if (count(role.voteItemCnt) === 0) break;
        continue;
      }
      const groupId = supportGroup(role, current, season, now());
      const leader = await readLeader(request, current, groupId);
      if (!leader) {
        skip(`第 ${current} 期没有唯一的人气领先队伍`);
        continue;
      }
      // 分页期间玩家可能手动助威、切换分组，或已用尽鼓槌。
      const latest = await readRole();
      if (!eligible(latest)) {
        if (count(latest.voteItemCnt) === 0) break;
        continue;
      }
      const beforeSend = () => {
        if (!checkSupportInTime(current, season, now()))
          throw new Error("该期助威窗口已关闭");
        if (supportGroup(latest, current, season, now()) !== groupId)
          throw new Error("助威分组已变化，请重新读取榜单");
      };
      const voteCnt = count(latest.voteItemCnt);
      await request(
        ApexAction.VOTE,
        "apex_vote",
        { round: current, teamId: leader.teamId, voteCnt },
        beforeSend,
      );
      const after = await readRole();
      if (
        count(after.resetTime?.season) !== season ||
        !(count(votesForRound(after, current)[leader.teamId]?.cnt) >= voteCnt)
      ) {
        throw new Error("服务器尚未确认本期助威记录，请稍后核对");
      }
      result.successCount++;
      onLog(
        `第 ${current} 期已为 ${leader.name || leader.teamId} 助威，使用 ${voteCnt} 枚鼓槌`,
        "success",
      );
      break;
    }
    result.stopped = shouldStop();
  } catch (error) {
    result.stopped = true;
    if (error !== cancelled && !error.interrupted) {
      result.failCount++;
      onLog(`盐山自动助威中止：${error.message}`, "error");
    }
  } finally {
    activeTokens.delete(account);
  }
  return result;
}
