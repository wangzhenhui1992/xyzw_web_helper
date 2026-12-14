import {
  ApexAction,
  isApexRateLimited,
  runApexAction,
} from "@/utils/apexRateLimit";
import {
  calibrateServerTime,
  canGuessNow,
  canGuessRow,
  getAdvanceNum,
  getCurrentRounds,
  getCurrentSeason,
  getGuessTabs,
  getScheduleStatus,
} from "@/utils/apexRules";

const TIMEOUT_MS = 8000;
const MAX_PAGES = 64;
const activeTokens = new Set();

function teamKey(id) {
  if (typeof id === "string" && id.trim()) return id.trim();
  if (Number.isSafeInteger(id) && id >= 0) return String(id);
  return null;
}

function cheerCount(value) {
  if (typeof value === "string" && /^\d+$/.test(value)) value = Number(value);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

// 两队的分母相同，直接比较助威数可避免四舍五入改变选择。
function pickSupportedTeam(pair, guessed, tab) {
  if (!Array.isArray(pair) || pair.length !== 2) return null;
  const [left, right] = pair;
  const leftId = teamKey(left?.teamId);
  const rightId = teamKey(right?.teamId);
  if (!leftId || !rightId || leftId === rightId) return null;
  if (guessed.has(leftId) || guessed.has(rightId)) return null;
  if (
    !canGuessRow(tab.state, tab.stage, {
      team1Win: left.isWin,
      team2Win: right.isWin,
    })
  )
    return null;

  const leftCount = cheerCount(left.cheerCnt);
  const rightCount = cheerCount(right.cheerCnt);
  if (leftCount === null || rightCount === null || leftCount === rightCount)
    return null;
  return {
    team: leftCount > rightCount ? left : right,
    percent: (100 * Math.max(leftCount, rightCount)) / (leftCount + rightCount),
  };
}

/** 按当前对阵的助威数自动竞猜。指定 round 时仅处理该期，否则遍历所有开放期。 */
export async function runApexAutoGuess({
  tokenId,
  send,
  round,
  ensureConnection,
  shouldStop = () => false,
  onLog = () => {},
  onPage,
}) {
  const result = {
    successCount: 0,
    skipCount: 0,
    failCount: 0,
    stopped: false,
  };
  const cancelled = new Error("自动竞猜已停止");
  const stageClosed = new Error("竞猜阶段已截止");

  // 实际发送在队列和退避之后，每次重试都要复查账号/期次和开赛时间。
  const request = (action, cmd, params, stageOpen) => {
    if (shouldStop()) throw cancelled;
    return runApexAction(
      action,
      (queuedMs) => {
        if (shouldStop()) throw cancelled;
        if (stageOpen && !stageOpen()) throw stageClosed;
        return send(cmd, params, TIMEOUT_MS + queuedMs);
      },
      action === ApexAction.READ
        ? { maxRetry: 1 }
        : {
            onWait: (ms) =>
              onLog(`等待竞猜冷却 ${Math.ceil(ms / 1000)} 秒`, "info"),
          },
    );
  };

  const runStage = async (tab, limit, guessMap, now) => {
    const prior = Object.hasOwn(guessMap, tab.scheduleId)
      ? guessMap[tab.scheduleId]
      : [];
    if (!Array.isArray(prior) || prior.some((id) => teamKey(id) === null)) {
      throw new Error(`${tab.title}已竞猜记录无效`);
    }
    const guessed = new Set(prior.map(teamKey));
    if (guessed.size >= limit) {
      result.skipCount++;
      onLog(`${tab.title}无剩余竞猜名额`, "info");
      return;
    }
    const stageOpen = () =>
      canGuessNow(getScheduleStatus(tab.scheduleId, now()));
    let idx = 0;
    for (let page = 0; page < MAX_PAGES; page++) {
      const response = await request(
        ApexAction.READ,
        "apex_getguesslist",
        {
          scheduleId: tab.scheduleId,
          idx,
        },
        stageOpen,
      );
      if (shouldStop()) throw cancelled;
      const pairs = response?.apexGuessList;
      if (!Array.isArray(pairs)) throw new Error(`${tab.title}对阵数据无效`);
      onPage?.(tab.scheduleId, pairs, idx);
      for (const pair of pairs) {
        if (shouldStop()) throw cancelled;
        const pick = pickSupportedTeam(pair, guessed, tab);
        if (!pick) {
          result.skipCount++;
          continue;
        }
        // 只有服务端确认成功才记入已押记录。超时等未知结果交给下一次运行重新查询。
        try {
          await request(
            ApexAction.GUESS,
            "apex_guess",
            { teamId: pick.team.teamId },
            stageOpen,
          );
        } catch (error) {
          // 明确的业务拒绝可以继续下一场。超时等未知结果、取消、限流均须上报。
          if (
            isApexRateLimited(error) ||
            !/^服务器错误:\s*\d+/.test(error.message)
          )
            throw error;
          result.failCount++;
          onLog(
            `${tab.title} 竞猜 ${pick.team.name || pick.team.teamId} 失败：${error.message}`,
            "error",
          );
          continue;
        }
        guessed.add(teamKey(pick.team.teamId));
        result.successCount++;
        onLog(
          `${tab.title} 已竞猜 ${pick.team.name || pick.team.teamId}（支持率 ${pick.percent.toFixed(1)}%）`,
          "success",
        );
        if (guessed.size >= limit) return;
      }
      if (response.last === true || pairs.length === 0) return;
      idx += pairs.length;
    }
    throw new Error(`${tab.title}对阵分页超过上限，请稍后重试`);
  };

  const accountKey = tokenId == null ? null : String(tokenId);
  if (activeTokens.has(accountKey)) {
    onLog("该账号正在执行盐山自动竞猜，请等待本次竞猜结束", "warning");
    return { ...result, stopped: true };
  }
  if (accountKey !== null) activeTokens.add(accountKey);
  try {
    if (shouldStop()) throw cancelled;
    if (ensureConnection) await ensureConnection();
    const response = await request(ApexAction.READ, "apex_getroleinfo", {});
    const role = response?.apexRoleInfo;
    if (!role || typeof role !== "object" || Array.isArray(role)) {
      throw new Error("未获取到盐山角色信息");
    }
    const { guessMap = {} } = role;
    if (!guessMap || typeof guessMap !== "object" || Array.isArray(guessMap)) {
      throw new Error("盐山竞猜记录无效");
    }
    const localNow = Date.now();
    const offset =
      calibrateServerTime(localNow, role.resetTime?.day) - localNow;
    const now = () => Date.now() + offset;
    const season = getCurrentSeason(now());
    const rounds = season > 0 ? getCurrentRounds(season, now()) : [];
    let open = false;
    for (const current of rounds) {
      if (round !== undefined && current !== round) continue;
      for (const tab of getGuessTabs(current, season, now())) {
        if (!canGuessNow(tab.state)) continue;
        open = true;
        const limit = getAdvanceNum(current, season, tab.stage);
        try {
          await runStage(tab, limit, guessMap, now);
        } catch (error) {
          if (error !== stageClosed) throw error;
          onLog(`第${current}期 ${tab.title}已截止`, "info");
        }
      }
    }
    if (!open) onLog("当前无开放的竞猜阶段", "info");
    result.stopped = shouldStop();
  } catch (error) {
    result.stopped = true;
    if (error !== cancelled && !error.interrupted) {
      result.failCount++;
      onLog(`自动竞猜中止：${error.message}`, "error");
    }
  } finally {
    if (accountKey !== null) activeTokens.delete(accountKey);
  }
  return result;
}
