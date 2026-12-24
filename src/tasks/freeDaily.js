import { getHangUpState } from "../utils/dailyTaskState.js";
import { getDeepSeaState } from "../utils/periodicResourceTasks.js";
import { outcomeOf } from "./battleReceipt.js";
import {
  canRecheckDream,
  dreamCleared,
  dreamMembers,
  dreamProof,
  ensureDreamTeam,
  verifyDream,
} from "./dreamSelection.js";
import { genieUses, runGenieChallenge } from "./genieChallenge.js";
import { clock, gameDay, gameWeekday, weekStart } from "./plan.js";

const completed = (reason) => ({ status: "completed", reason });
const checked = (reason) => ({ status: "checked", reason });
const skipped = (reason) => ({ status: "skipped", reason });
const deferred = (reason) => ({ status: "deferred", reason });
const count = (n) => Number.isSafeInteger(n) && n >= 0;
const positive = (n) => count(n) && n > 0;
const record = (value) =>
  value && typeof value === "object" && !Array.isArray(value);
const reward = (body) => Array.isArray(body?.reward) && body.reward.length > 0;

function slots(role, now) {
  try {
    return getHangUpState(role, now).remaining;
  } catch (error) {
    if (!error.hangUpStateUnavailable) throw error;
    return null;
  }
}

async function help({ role, now, write, readRole }) {
  let remaining = slots(role, now());
  if (remaining === null) return deferred("挂机助力槽位待核对");
  if (!remaining) return skipped("挂机加钟已满");
  const missing = remaining;
  for (let i = 0; i < missing; i++) {
    await write("system_mysharecallback", { isSkipShareCard: true, type: 2 });
    const after = slots(await readRole(), now());
    if (after === null || after >= remaining)
      return deferred("服务器未确认新增助力，停止加钟");
    if (!after) return completed("挂机加钟已补满");
    remaining = after;
  }
  return deferred("挂机助力槽位发生变化");
}

async function income({ role, now, config, write, readRole }) {
  const last = role.hangUp?.lastTime;
  const interval = config.ConstantConf?.stayRewardTime;
  if (!positive(last) || last * 1000 > now() || !positive(interval))
    return deferred("挂机收益时间或冷却配置待核对");
  if ((last + interval) * 1000 > now()) return skipped("挂机收益仍在冷却");
  await write("system_claimhangupreward", {});
  const stamp = (await readRole()).hangUp?.lastTime;
  return positive(stamp) && stamp > last && stamp * 1000 <= now()
    ? completed("挂机收益领取时间已更新")
    : deferred("未确认挂机收益领取时间更新");
}

function newBottleCredit(before, role) {
  const after = role.dailyTask?.complete?.[14];
  return before === 0 && (after === -1 || positive(after));
}

// BottleRobotDialog only enables the receive button for a positive total.
function bottleReady(role) {
  const warehouse = role.bottleHelpers?.bottleHelper;
  if (!record(warehouse)) return null;
  const entries = Object.values(warehouse);
  // GDBottleHelper defaults an omitted count to zero on a full role read.
  if (
    !entries.every(
      (entry) =>
        record(entry) &&
        (entry.obtainCnt === undefined || count(entry.obtainCnt)),
    )
  )
    return null;
  return entries.some((entry) => entry.obtainCnt > 0);
}

export async function collectBottles({
  role,
  now,
  config,
  write,
  read,
  readRole,
  dailyOnly = false,
}) {
  const stop = role.bottleHelpers?.helperStopTime;
  if (!count(stop)) return deferred("盐罐机器人停机时间待核对");
  // 2000150 has no published meaning. Verify the specific operation without
  // assuming an empty warehouse or treating an old daily credit as a harvest.
  async function rejected(error, operation, before) {
    if (![2000150, 200020].includes(error?.gameCode)) throw error;
    const latest = await readRole();
    const until = latest.bottleHelpers?.helperStopTime;
    const state = !count(until)
      ? "机器人状态未知"
      : until * 1000 > now()
        ? "机器人运行中"
        : "机器人已停机";
    const note = `${operation}被拒（${error.gameCode}）· ${state}`;
    if (newBottleCredit(before, latest))
      return checked(`${note}，回读确认今日收罐日常已达标`);
    if (
      dailyOnly &&
      started &&
      operation === "收罐" &&
      count(until) &&
      until * 1000 > now()
    )
      return checked(`已启动机器人，${note}，下轮再查日常`);
    return deferred(`${note}，本轮不再尝试`);
  }
  const started = stop * 1000 <= now();
  if (started) {
    if (config.ConstantConf?.bottlehelper_worktime !== 8)
      return deferred("盐罐机器人工作时长待核对");
    try {
      await write("bottlehelper_start", { bottleType: -1 });
    } catch (error) {
      return rejected(error, "启动");
    }
    role = await readRole();
    const until = role.bottleHelpers?.helperStopTime;
    if (!positive(until) || until * 1000 <= now())
      return deferred("未确认盐罐机器人已启动");
  }
  // Passive gains may not be reflected until the helper info refreshes.
  if (!bottleReady(role)) {
    await read("bottlehelper_getinfo", {});
    role = await readRole();
    const ready = bottleReady(role);
    if (ready === null) return deferred("盐罐仓库数量待核对，本轮未收取");
    if (!ready) {
      const until = role.bottleHelpers?.helperStopTime;
      if (!positive(until) || until * 1000 <= now())
        return deferred("未确认盐罐机器人仍在运行");
      return checked(
        `${started ? "已启动盐罐机器人" : "盐罐机器人运行中"}，当前空仓，下轮再查`,
      );
    }
  }
  // The helper warehouse can refill even after the first daily harvest.
  if (dailyOnly && newBottleCredit(0, role))
    return checked("回读确认今日收罐日常已达标");
  const before = role.dailyTask?.complete?.[14] ?? 0;
  let response;
  try {
    response = await write("bottlehelper_claim", {});
  } catch (error) {
    return rejected(error, "收罐", before);
  }
  const latest = await readRole();
  if (dailyOnly && !newBottleCredit(before, latest)) {
    const until = latest.bottleHelpers?.helperStopTime;
    if (
      count(until) &&
      until * 1000 > now() &&
      (started || Array.isArray(response?.reward))
    )
      return checked(
        `${started ? "已启动盐罐机器人" : "盐罐机器人运行中"}，日常未达标，下轮再查`,
      );
    return deferred("未确认盐罐日常进度，请检查机器人状态");
  }
  if (reward(response) || newBottleCredit(before, latest))
    return completed(started ? "已启动机器人并收取盐罐" : "已收取盐罐");
  if (Array.isArray(response?.reward))
    return started
      ? completed("已启动盐罐机器人，暂未收获")
      : skipped("盐罐机器人运行中，暂未收获");
  return deferred(
    started ? "已启动机器人，盐罐收获待核对" : "机器人运行中，盐罐收获待核对",
  );
}

function bossReceiptIssue(result, bossId, battleVersion) {
  const battle = result?.battleData;
  const target = battle?.options?.bossId;
  if (target !== undefined && target !== bossId) return "咸王目标不符";
  if (battle?.version !== undefined && battle.version !== battleVersion)
    return "咸王战斗版本不符";
  // We are counting battles, not inferring a win or a damage reward.
  const report = battle?.result;
  if (typeof (result?.isWin ?? report?.isWin) === "boolean" || reward(result))
    return;
  const hp = [report?.sponsor?.ext?.curHP, report?.accept?.ext?.curHP];
  if (!hp.some((value) => Number.isFinite(value) && value >= 0))
    return "咸王缺少战斗结果";
}

// The send guard runs after queue delays, cancellation and game-day checks.
// An empty reply is still a sent attempt, distinct from a denied reservation.
async function reservedAttempt(write, command, args, reserve) {
  const denied = new Error("挑战额度不足");
  try {
    const reply = await write(command, args, () => {
      if (!reserve()) throw denied;
    });
    return { reply };
  } catch (error) {
    if (error !== denied) throw error;
    return null;
  }
}

// The game allows unlimited daily boss challenges. Limit this assistant to
// the legacy daily target and reserve each attempt before a possible lost ack.
async function boss({
  config,
  now,
  battleVersion,
  reserve,
  write,
  readRole,
  onBossProgress,
}) {
  const weekday = gameWeekday(now());
  const entry = config.BossLoopConfig?.[weekday];
  const bossId = entry?.monsters?.[0];
  if (
    entry?.id !== weekday ||
    entry.monsters?.length !== 1 ||
    !positive(bossId) ||
    !positive(battleVersion)
  )
    return deferred("当日咸王或战斗版本待核对");
  let battles = 0;
  while (battles < 3) {
    const attempt = await reservedAttempt(
      write,
      "fight_startboss",
      { bossId, battleVersion },
      () => reserve?.("daily-boss", 1, 3),
    );
    if (!attempt) break;
    await readRole();
    const reason = bossReceiptIssue(attempt.reply, bossId, battleVersion);
    if (reason)
      return {
        ...deferred(`本轮已核实 ${battles} 场 · ${reason}，停止追加挑战`),
        battles,
      };
    battles++;
    onBossProgress?.(battles);
  }
  return battles
    ? { ...completed(`已核实本轮咸王挑战 ${battles} 场`), battles }
    : skipped("今日咸王挑战额度已用完或未获授权");
}

// Only this local signal is handled here. Server rejections, timeouts and
// cancellation always propagate to the scheduler.
class WindowClosed extends Error {}

function clubUses(role, now) {
  if (!record(role.statistics) || !record(role.statisticsTime)) return null;
  const stamp = role.statisticsTime["legion:boss"];
  const uses = role.statistics["legion:boss"];
  if (stamp === undefined && uses === undefined) return 0;
  if (!count(stamp) || !count(uses) || stamp * 1000 > now || (!stamp && uses))
    return null;
  return stamp < role.dailyTask.dailyTime ? 0 : uses;
}

export function clubBossProgress(role, now) {
  if (!/^[1-9]\d*$/.test(String(role.legionId))) return null;
  const used = clubUses(role, now);
  return used === null ? null : Math.min(used, 2);
}

async function clubBoss(ctx) {
  const { config, now, battleVersion, write, readRole, reserve } = ctx;
  const previous = clubUses(ctx.role, now());
  let role = await readRole();
  if (!/^[1-9]\d*$/.test(String(role.legionId)))
    return skipped("未确认俱乐部资格");
  if (
    !positive(battleVersion) ||
    config.ConstantConf?.LegionBossEndTime !== 84600
  )
    return deferred("军团首领战斗版本或截止时间待核对");
  let used = clubUses(role, now());
  if (used === null) return deferred("军团首领的当日次数待核对");
  if (previous !== null && used < previous)
    return deferred("军团首领的当日次数回退，停止本轮");
  if (used >= 2) return skipped("军团首领免费次数已用完");
  const guard = () => {
    if (clock(now()) >= "23:30") throw new WindowClosed();
  };
  while (used < 2) {
    const cost = config.LegionBossCostConf?.[used + 1];
    if (cost?.fightId !== used + 1 || cost.fightCost !== 0)
      return deferred("下一次军团首领挑战无法确认免费");
    if (String(role.legionId) !== String(ctx.role.legionId))
      return deferred("俱乐部已变化，停止挑战");
    guard();
    const attempt = await reservedAttempt(
      write,
      "fight_startlegionboss",
      { battleVersion },
      () => {
        guard();
        return reserve?.("club-boss-ordinal", 1, used + 1);
      },
    );
    if (!attempt) return deferred("军团首领本场已尝试，等待游戏确认次数");
    role = await readRole();
    if (String(role.legionId) !== String(ctx.role.legionId))
      return deferred("俱乐部已变化，停止挑战");
    const after = clubUses(role, now());
    if (after !== used + 1)
      return deferred("军团首领计数未按预期增加，停止本轮");
    used = after;
  }
  return completed("军团首领免费次数已确认 2/2");
}

function fishStamp(role, now) {
  const key = "artifact:normal:lottery:time";
  const stamps = [role.statisticsTime?.[key], role.statistics?.[key]].filter(
    (stamp) => stamp !== undefined,
  );
  if (
    !stamps.length ||
    stamps.some(
      (stamp) =>
        !count(stamp) || (stamp > 0 && stamp < 1e9) || stamp * 1000 > now,
    )
  )
    return null;
  return Math.max(...stamps);
}

// Even paid casts send newFree:true. Only start with explicitly empty stock,
// then verify a single increment in the same monthly activity after each cast.
function rodStock(role) {
  const rods = role.items?.[1011];
  if (
    !count(rods?.quantity) ||
    (rods.count !== undefined && rods.count !== rods.quantity) ||
    [rods.id, rods.itemId].some((id) => id != null && id !== 1011)
  )
    return null;
  return rods.quantity;
}

async function freeFish({ config, now, write, read, readRole, reserve }) {
  const constants = config.ConstantConf;
  if (
    constants?.DailyFreeFishing !== 3 ||
    constants.fishingCommonTicketId !== 1011
  )
    return deferred("免费捕获配置待核对");
  let role = await readRole();
  const stamp = fishStamp(role, now());
  if (stamp === null) return deferred("普通捕获时间待核对");
  if (stamp >= role.dailyTask.dailyTime)
    return skipped("今日已有捕获记录，剩余免费次数不明，不追加捕获");
  const stock = rodStock(role);
  if (stock !== 0)
    return skipped(
      stock === null
        ? "未确认普通鱼竿库存为零，为避免耗竿已跳过"
        : `持有普通鱼竿 ${stock} 根，为避免耗竿已跳过`,
    );
  const monthly = async () =>
    (await read("activity_get", {}))?.activity?.myMonthInfo?.[2];
  const { num, openTime } = (await monthly()) ?? {};
  if (!count(num) || !positive(openTime) || openTime * 1000 > now())
    return deferred("普通捕获月度进度待核对");
  for (let i = 1; i <= 3; i++) {
    if (!reserve?.("free-fish", 1, 3))
      return deferred("普通捕获今日尝试额度已用完，待核对");
    await write("artifact_lottery", {
      lotteryNumber: 1,
      newFree: true,
      type: 1,
    });
    role = await readRole();
    if (rodStock(role) !== 0) return deferred("普通竿库存变化，暂停捕获");
    const after = await monthly();
    const latest = fishStamp(role, now());
    if (
      latest === null ||
      latest < role.dailyTask.dailyTime ||
      after?.openTime !== openTime ||
      after.num !== num + i
    )
      return deferred("普通捕获时间或月度进度未确认，停止本轮");
  }
  return completed("已核实普通捕获 3/3");
}

// The official StudyConf supplies two Chinese wordings for some true/false
// questions (e.g. 231 and 238). Neither the ID nor a substring alone suffices.
function questionMismatch(q, entry) {
  if (!positive(q?.id) || entry?.id !== q.id) return "题号缺失或不符";
  const text = typeof q.question === "string" && q.question.trim();
  if (
    !text ||
    ![entry.question, entry.chinese].some(
      (value) => typeof value === "string" && value.trim() === text,
    )
  )
    return "题文不符";
  for (const item of [q, entry]) {
    if (item.questionType !== undefined && item.questionType !== 1)
      return "题型不符";
    if (
      (item.optionA !== undefined && item.optionA !== "") ||
      (item.optionB !== undefined && item.optionB !== "")
    )
      return "选项不符";
  }
  if (
    ![1, 2].includes(entry.correctOption) ||
    (q.correctOption !== undefined && q.correctOption !== entry.correctOption)
  )
    return "答案标记不符";
  return null;
}

async function study({ now, config, write, readRole, reserve }) {
  const game = config.StudyActConf?.[1];
  const rules = config.ConstantConf;
  if (
    game?.id !== 1 ||
    game.actType !== 1 ||
    !positive(game.startTime) ||
    !positive(game.endTime) ||
    rules?.studyDailyChance !== 3 ||
    rules.studyQuestionNum !== 10 ||
    !record(config.StudyConf)
  )
    return deferred("大冲关活动或题库待核对");
  const open = () =>
    now() >= game.startTime * 1000 && now() < game.endTime * 1000;
  if (!open()) return skipped("大冲关未开放");
  const role = await readRole();
  const { beginTime, maxCorrectNum } = role.study ?? {};
  if (
    !count(beginTime) ||
    beginTime * 1000 > now() ||
    !count(maxCorrectNum) ||
    maxCorrectNum > 10
  )
    return deferred("大冲关首场资格待核对");
  const best = beginTime * 1000 >= weekStart(now()) ? maxCorrectNum : 0;
  if (best === 10) return skipped("本周大冲关已满分");
  if (beginTime >= role.dailyTask.dailyTime)
    return skipped("今天已开始过答题，不消耗能量");
  const tiers = Array.from(
    { length: 10 },
    (_, i) => config.StudyRewardConf?.[i + 1],
  );
  if (
    tiers.some(
      (t, i) =>
        t?.id !== i + 1 ||
        t.actId !== 1 ||
        t.correctNum !== i + 1 ||
        t.periodType !== 2,
    )
  )
    return deferred("大冲关周奖励规则待核对");
  if (!reserve?.("study", 1, 1))
    return deferred("今日免费答题已尝试，等待核对");
  const guard = () => {
    if (!open()) throw new WindowClosed();
  };
  const started = await write("study_startgame", {}, guard);
  const { id, beginTime: sessionTime } = started?.role?.study ?? {};
  const list = started?.questionList;
  if (
    !(positive(id) || (typeof id === "string" && /^[1-9]\d{0,19}$/.test(id))) ||
    (sessionTime !== undefined &&
      (!count(sessionTime) ||
        sessionTime < role.dailyTask.dailyTime ||
        sessionTime * 1000 > now())) ||
    !Array.isArray(list) ||
    list.length !== 10 ||
    new Set(list.map((q) => q?.id)).size !== 10
  )
    return deferred("大冲关题目或场次不完整");
  const answers = [];
  for (const [index, q] of list.entries()) {
    const entry = config.StudyConf[q?.id];
    const mismatch = questionMismatch(q, entry);
    if (mismatch) {
      const version = config.periodicConfigVersion;
      const revision =
        typeof version === "string" && /^[\w-]{1,64}$/.test(version)
          ? version
          : "未知";
      return {
        status: "blocked",
        reason: `第 ${index + 1} 题${positive(q?.id) ? `（题号 ${q.id}）` : ""}与官方题库不符，${mismatch}（配置 ${revision}），未提交答案，今日不重开`,
      };
    }
    answers.push({ id, questionId: [q.id], option: [entry.correctOption] });
  }
  for (const answer of answers) await write("study_answer", answer, guard);
  const after = (await readRole()).study;
  if (
    !count(after?.beginTime) ||
    (after.id !== undefined && String(after.id) !== String(id)) ||
    after.beginTime < role.dailyTask.dailyTime ||
    after.beginTime * 1000 > now() ||
    !count(after.maxCorrectNum) ||
    after.maxCorrectNum <= best ||
    after.maxCorrectNum > 10
  )
    return deferred("未确认本周大冲关新增进度");
  for (const { id: rewardId } of tiers.slice(best, after.maxCorrectNum)) {
    const receipt = await write("study_claimreward", { rewardId }, guard);
    if (!reward(receipt))
      return deferred(`已答题，第 ${rewardId} 档奖励回执待核对`);
  }
  return completed(`本周已答对 ${after.maxCorrectNum} 题，新增奖励已确认`);
}

async function dream(ctx) {
  const { config, now, battleVersion, write, readRole, pending, markPending } =
    ctx;
  let role = ctx.role;
  const identity = role.roleId ?? role.id;
  if (
    !/^[1-9]\d{0,19}$/.test(String(identity)) ||
    (ctx.roleId !== undefined && String(identity) !== String(ctx.roleId))
  )
    return deferred("梦境角色身份待核对");
  if (pending) {
    const prior = verifyDream(pending, role, now());
    if (prior.status === "deferred") return prior;
    markPending?.(null);
    if (prior.status === "checked") return prior;
  }
  const c = config.ConstantConf;
  if (
    c?.dreamTime !== 172800 ||
    !Array.isArray(c.dreamUnlock) ||
    !c.dreamUnlock.length ||
    !c.dreamUnlock.every((d) => positive(d) && d <= 7) ||
    !positive(battleVersion)
  )
    return deferred("梦境时段或战斗版本待核对");
  const team = await ensureDreamTeam({ role, config: c, now, write, readRole });
  if (team.status === "skipped") return skipped(team.reason);
  if (team.status === "deferred") return deferred(team.reason);
  role = team.role;
  const prefix = team.status === "selected" ? "已核实选将 5 名 · " : "";
  if (dreamCleared(role.dungeon))
    return prefix ? completed(`${prefix}梦境已通关`) : checked("梦境已通关");
  let won = 0;
  while (won < 8) {
    const levelId = role.dungeon.id ?? role.dungeon.levelId;
    if (!positive(levelId) || levelId > 200)
      return deferred(`${prefix}本期梦境层数待核对`);
    const members = dreamMembers(role.dungeon);
    if (
      members.length !== team.ids.length ||
      members.some(
        ({ heroId, hp, legacy }, i) =>
          heroId !== team.ids[i] || (!legacy && !count(hp)),
      )
    )
      return deferred(`${prefix}本期梦境阵容或剩余血量待核对`);
    const fighter = members.find((m) => m.legacy || m.hp > 0);
    if (!fighter) return skipped("本期梦境咸将均已阵亡");
    const proof = dreamProof(role, members, fighter, c);
    if (!proof.until) return deferred("梦境开放时间待核对");
    let receipt;
    try {
      const battle = await write(
        "fight_startdungeon",
        { heroId: fighter.heroId, battleVersion },
        () => {
          if (now() >= proof.until) throw new WindowClosed();
          markPending?.(proof);
        },
      );
      receipt = { ...proof, outcome: outcomeOf(battle, battleVersion) };
    } catch (error) {
      if (error?.gameCode !== 2600050) throw error;
      receipt = { ...proof, outcome: "closed" };
    }
    markPending?.(receipt);
    role = await readRole();
    let verdict = verifyDream(receipt, role, now());
    // A role snapshot can lag behind the fight response. Retry only the
    // read, never the attack, and never move past a conflicting receipt.
    if (canRecheckDream(receipt, role) && now() < proof.until) {
      await ctx.sleep?.(650);
      role = await readRole();
      verdict = verifyDream(receipt, role, now());
    }
    if (verdict.status === "deferred") return deferred(prefix + verdict.reason);
    markPending?.(null);
    if (
      verdict.status === "expired" ||
      receipt.outcome === "missing" ||
      receipt.outcome === "closed"
    )
      return checked(prefix + verdict.reason);
    if (receipt.outcome === "lost")
      return completed(`${prefix}梦境已推进 ${won} 层，战败后停止`);
    if (levelId === 200 && dreamCleared(role.dungeon))
      return completed(`${prefix}本轮推进 ${won + 1} 层，梦境已通关`);
    won++;
    if (levelId === 200 || levelId % 10 === 0) break;
  }
  return completed(`${prefix}本轮梦境已推进 ${won} 层`);
}

function genie({ role, config, now, plan }, deep) {
  // GENIE_INFO and GENIE_INFO_Pearl describe the limits. role.genie holds
  // cleared indices, and genie:daily:free:* tracks sweeps, not challenges.
  const ids = deep ? [5] : [1, 2, 3, 4];
  const limit = deep
    ? config.ConstantConf?.PearlGenieWeekLimit
    : config.ConstantConf?.genieDailyChance;
  if (limit !== 10 || !record(role.genie))
    return deferred("灯神挑战层数或次数规则待核对");
  const names = ["魏", "蜀", "吴", "群", "深海"];
  const floors = [];
  let eligible = 0;
  let swept = 0;
  let allCleared = true;
  let verified = true;
  for (const id of ids) {
    const entry = config.genieConf?.[id];
    const max = entry?.maxLevel;
    const index = role.genie[id] ?? -1;
    if (
      entry?.id !== id ||
      !positive(max) ||
      !Number.isInteger(index) ||
      index < -1 ||
      index >= max
    )
      return deferred("灯神通关层索引或满层配置待核对");
    floors.push(`${names[id - 1]} ${index + 1}/${max}`);
    if (index + 1 < max) allCleared = false;
    if (index < 0) continue;
    eligible++;
    if (deep) {
      const state = getDeepSeaState(role, now());
      if (!state) verified = false;
      else if (state.claimed) swept++;
    } else {
      const key = `genie:daily:free:${id}`;
      const stamp = Object.hasOwn(role.statisticsTime ?? {}, key)
        ? role.statisticsTime[key]
        : 0;
      if (!record(role.statisticsTime) || !count(stamp) || stamp * 1000 > now())
        verified = false;
      else if (stamp >= role.dailyTask.dailyTime) swept++;
    }
  }
  const sweep = eligible
    ? `${deep ? "本周" : "今日"}免费扫荡 ${verified ? `${swept}/${eligible}` : "待核对"}`
    : "暂无可扫荡层";
  const progress = `${floors.join("、")} · ${sweep}`;
  if (!verified) return deferred(progress);
  if (allCleared) return checked(`${progress} · 已通关`);
  const used = genieUses(role, deep, now());
  const auto = plan?.tasks?.includes(deep ? "deep-auto" : "genie-auto");
  const period = deep ? "本周" : "今日";
  const summary =
    used === null ? "剩余挑战次数待核实" : `${period}挑战 ${used}/${limit}`;
  return checked(
    `${progress} · ${summary}${auto || used === limit ? "" : " · 仅核对，免费挑战需单独开启"}`,
  );
}

export async function runFreeDaily(id, ctx) {
  const day = ctx.role?.dailyTask?.dailyTime;
  if (
    !positive(day) ||
    day * 1000 > ctx.now() ||
    gameDay(day * 1000) !== gameDay(ctx.now())
  )
    return deferred("角色当日进度待同步");
  try {
    if (ctx.inspectOnly && id !== "genie-fight" && id !== "deep-fight")
      return skipped("仅同步进度，本次不执行");
    switch (id) {
      case "hangup-help":
        return await help(ctx);
      case "hangup-income":
        return await income(ctx);
      case "bottle-auto":
        return await collectBottles(ctx);
      case "daily-boss":
        return await boss(ctx);
      case "club-boss":
        return await clubBoss(ctx);
      case "free-fish":
        return await freeFish(ctx);
      case "study":
        return await study(ctx);
      case "dream-team":
        return await dream(ctx);
      case "genie-auto":
      case "deep-auto":
        return await runGenieChallenge(id, ctx, reservedAttempt);
      case "genie-fight":
        return genie(ctx, false);
      case "deep-fight":
        return genie(ctx, true);
      default:
        return deferred("未识别的免费任务");
    }
  } catch (error) {
    if (error instanceof WindowClosed) return skipped("当前开放时段已结束");
    throw error;
  }
}
