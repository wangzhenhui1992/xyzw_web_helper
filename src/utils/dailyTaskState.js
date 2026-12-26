const configsByVersion = new Map();
const activeTokenRuns = new Set();
export const isDailyTaskActive = (tokenId) => activeTokenRuns.has(tokenId);

// The official HangUpInviteDialog exposes four help slots, independently of daily tasks.
const HANG_UP_HELP_SLOTS = 4;

/** A rejected game action can leave independent steps eligible to run. */
export function isTaskBusinessError(error) {
  if (error.interrupted || error.serverStateUnavailable) return false;
  return (
    error.taskBusinessError === true ||
    (/服务器错误:\s*\d+/.test(error.message) &&
      !/\b(?:200400|12400000)\b/.test(error.message))
  );
}

/**
 * Keep daily and hang-up operations for one account from overlapping.
 * @param {string} tokenId Account identity.
 * @param {Function} execute Operation to execute once.
 * @returns {Promise<*>} The operation result; the lock is always released.
 */
export async function runWithDailyTaskLock(tokenId, execute) {
  if (activeTokenRuns.has(tokenId))
    throw new Error("该账号的日常或挂机任务正在执行中");
  activeTokenRuns.add(tokenId);
  try {
    return await execute();
  } finally {
    activeTokenRuns.delete(tokenId);
  }
}

/**
 * Count unexpired help slots using the official client's checkFriendTimeout order.
 * @param {object} role Fresh role_getroleinfo data, including hangUp.helpFriend.
 * @param {number} serverTime Server response timestamp in milliseconds.
 * @returns {{active: number, remaining: number}} Occupied slots and slots to fill.
 * @throws {Error} When the server snapshot or server clock cannot be trusted.
 */
export function getHangUpState(role, serverTime) {
  const hangUp = role?.hangUp;
  const helpers = hangUp?.helpFriend;
  if (
    !Number.isFinite(serverTime) ||
    serverTime <= 0 ||
    !Number.isFinite(hangUp?.checkTime) ||
    hangUp.checkTime < 0 ||
    !Array.isArray(helpers) ||
    helpers.length > HANG_UP_HELP_SLOTS ||
    helpers.some(
      (helper) =>
        !Number.isInteger(helper?.helpTime) ||
        helper.helpTime <= 0 ||
        !Number.isInteger(helper.slot) ||
        helper.slot < 0 ||
        helper.slot >= HANG_UP_HELP_SLOTS,
    ) ||
    new Set(helpers.map((helper) => helper.slot)).size !== helpers.length
  ) {
    const error = new Error("服务器挂机槽位或时间不完整，不能判断加钟状态");
    error.hangUpStateUnavailable = true;
    throw error;
  }
  let elapsed = Math.max(serverTime / 1000 - hangUp.checkTime, 0);
  let active = 0;
  for (const helper of helpers) {
    if (elapsed >= helper.helpTime) elapsed -= helper.helpTime;
    else active++;
  }
  return { active, remaining: HANG_UP_HELP_SLOTS - active };
}

/**
 * Fill only the server's empty help slots, then verify with one fresh snapshot.
 * No local completion cache or automatic write retry is used.
 * @param {object} options Transport, account, cancellation, logging and read/send hooks.
 * @param {object} options.tokenStore Live account transport and connection state.
 * @param {string} options.tokenId Account to query and extend.
 * @param {Function} [options.readRole] Read a fresh role snapshot without retries.
 * @param {Function} [options.sendCommand] Send one hang-up share command.
 * @param {Function} [options.check] Check cancellation before another operation.
 * @param {Function} [options.onLog] Report execution and server verification.
 * @param {Function} [options.sleep] Await the requested delay.
 * @param {number} [options.delay] Delay after each share acknowledgement.
 * @returns {Promise<object>} Sent request count and server-confirmed remaining slots.
 * @throws {Error} On unavailable state, disconnect, cancellation or command failure.
 */
export async function fillHangUpTime({
  tokenStore,
  tokenId,
  readRole = () =>
    tokenStore.sendMessageWithPromise(tokenId, "role_getroleinfo", {}, 15000),
  sendCommand = () =>
    tokenStore.sendMessageWithPromise(
      tokenId,
      "system_mysharecallback",
      { isSkipShareCard: true, type: 2 },
      8000,
    ),
  check = () => {},
  onLog = () => {},
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  delay = 500,
}) {
  let snapshotClient;
  const assertConnected = () => {
    check();
    const status = tokenStore.getWebSocketStatus?.(tokenId);
    if (
      (status && status !== "connected") ||
      (snapshotClient &&
        snapshotClient !== tokenStore.wsConnections?.[tokenId]?.client)
    ) {
      const error = new Error(
        "WebSocket 已断开，停止加钟并等待重新读取服务器状态",
      );
      error.interrupted = true;
      throw error;
    }
  };
  const readState = async () => {
    assertConnected();
    // role_getroleinfo is limited independently of the share command.
    await sleep(1000);
    assertConnected();
    const client = tokenStore.wsConnections?.[tokenId]?.client;
    const response = await readRole();
    assertConnected();
    if (client !== tokenStore.wsConnections?.[tokenId]?.client) {
      const error = new Error("连接会话已变化，请重新读取服务器挂机状态");
      error.interrupted = true;
      throw error;
    }
    snapshotClient = client;
    return getHangUpState(response?.role, client?.serverTime);
  };
  const before = await readState();
  if (!before.remaining) {
    onLog("跳过挂机加钟：服务器确认助力槽位已满");
    return { sent: 0, ...before };
  }
  onLog(
    `服务器挂机槽位 ${before.active}/${HANG_UP_HELP_SLOTS}，补加钟 ${before.remaining} 次`,
  );
  for (let i = 0; i < before.remaining; i++) {
    assertConnected();
    onLog(`执行挂机加钟 ${i + 1}/${before.remaining}`);
    await sendCommand();
    assertConnected();
    await sleep(delay);
  }
  const after = await readState();
  onLog(
    after.remaining
      ? `加钟后服务器仍有 ${after.remaining} 个空槽位，保留待继续`
      : "服务器确认挂机加钟已补满",
  );
  return { sent: before.remaining, ...after };
}

/**
 * Load task targets from the official CDN's JSON data-version manifest.
 * The game's dataBundleVer identifies a Cocos bundle, not a JSON data directory.
 * Only immutable configuration is cached; role progress is never cached here.
 * @param {Function} [fetchConfig] Fetch implementation for the official CDN.
 * @returns {Promise<object>} Validated task definitions and point-reward thresholds.
 */
export async function loadDailyTaskConfig(fetchConfig = globalThis.fetch) {
  const response = await fetchConfig(
    "https://xxz-xyzw-res.hortorgames.com/data/version.json",
    { cache: "no-store", signal: AbortSignal.timeout(30000) },
  );
  if (!response.ok)
    throw new Error(`官方任务配置版本读取失败（HTTP ${response.status}）`);
  const version = (await response.json())?.version;
  if (typeof version !== "string" || !/^[\w-]+$/.test(version))
    throw new Error("官方任务配置索引未提供有效的版本");
  if (!configsByVersion.has(version)) {
    const loading = (async () => {
      const response = await fetchConfig(
        `https://xxz-xyzw-res.hortorgames.com/data/${version}/config.json`,
        { signal: AbortSignal.timeout(30000) },
      );
      if (!response.ok)
        throw new Error(
          `官方任务配置读取失败（HTTP ${response.status}，版本 ${version}）`,
        );
      const config = await response.json();
      return validateDailyTaskConfig(config);
    })();
    configsByVersion.set(version, loading);
    loading.catch(() => {
      if (configsByVersion.get(version) === loading)
        configsByVersion.delete(version);
    });
    for (const key of configsByVersion.keys()) {
      if (key !== version) configsByVersion.delete(key);
    }
  }
  return configsByVersion.get(version);
}

/**
 * Validate official task IDs separately from their completion-condition IDs.
 * @param {object} config Official configuration response.
 * @returns {object} Minimal task and reward configuration.
 * @throws {Error} When targets or reward thresholds cannot be trusted.
 */
export function validateDailyTaskConfig(config) {
  const tasks = Object.values(config?.DailyTaskConf ?? {});
  const dailyRewards = Object.values(config?.DayLimitConf ?? {});
  const weeklyRewards = Object.values(config?.WeekLimitConf ?? {});
  if (
    !tasks.length ||
    !dailyRewards.length ||
    !weeklyRewards.length ||
    tasks.some(
      (task) =>
        !Number.isInteger(task.id) ||
        task.id <= 0 ||
        !Number.isInteger(task.completeCondition) ||
        task.completeCondition <= 0 ||
        !Number.isInteger(task.completeValue) ||
        task.completeValue <= 0,
    ) ||
    new Set(tasks.map((task) => task.id)).size !== tasks.length ||
    new Set(tasks.map((task) => task.completeCondition)).size !==
      tasks.length ||
    [dailyRewards, weeklyRewards].some(
      (rewards) =>
        new Set(rewards.map((reward) => reward.id)).size !== rewards.length,
    ) ||
    [...dailyRewards, ...weeklyRewards].some(
      (reward) =>
        !Number.isInteger(reward.id) ||
        reward.id <= 0 ||
        !Number.isFinite(reward.limit) ||
        reward.limit < 0,
    )
  )
    throw new Error("官方每日任务配置无效，停止执行");
  const claimSeconds = config?.ConstantConf?.stayRewardTime;
  // Module 10034 is GENIE. Condition type 1 compares role.levelId.
  const genieConditions = config.ModuleConf?.[10034]?.condition;
  return {
    tasks,
    dailyRewards,
    weeklyRewards,
    ModuleConf: config.ModuleConf,
    ActivityConf: config.ActivityConf,
    genieUnlockLevel:
      genieConditions?.length === 1 && genieConditions[0]?.type === 1
        ? genieConditions[0].value
        : undefined,
    purchaseUnlockLevel: config.ConstantConf?.PurchaseOpenCondition,
    gacha: config.GachaConstant,
    dreamUnlock: config.ConstantConf?.dreamUnlock,
    dreamTime: config.ConstantConf?.dreamTime,
    ...(Number.isFinite(claimSeconds) && claimSeconds > 0
      ? { hangUpClaimInterval: claimSeconds * 1000 }
      : {}),
  };
}

const validWeekdays = (days) =>
  Array.isArray(days) &&
  days.every((day) => Number.isInteger(day) && day >= 1 && day <= 7);

const serverWeekday = (seconds) =>
  new Date((seconds + 8 * 3600) * 1000).getUTCDay() || 7;

// Both checks return "" when eligible, a reason to skip, or null for unknown state.
// Both frontends and the scheduler must see an explicit safe timestamp.
// A missing field is not proof of a free attempt. A second, newer server
// marker can veto a draw even if the first record has not caught up.
export function freeGachaUsed(role) {
  const day = role?.dailyTask?.dailyTime;
  if (!Number.isSafeInteger(day) || day <= 0) return false;
  return [role.statistics, role.statisticsTime].some((table) => {
    const stamp = table?.["gacha:free"];
    return Number.isSafeInteger(stamp) && stamp >= day && stamp < day + 86400;
  });
}

export function freeGachaSkipReason(role, config) {
  const gacha = config.gacha;
  const day = role?.dailyTask?.dailyTime;
  if (
    !Number.isSafeInteger(day) ||
    day <= 0 ||
    ![0, 1].includes(gacha?.gachaFreeNum) ||
    !validWeekdays(gacha.gachaFreeDay)
  )
    return null;
  if (!gacha.gachaFreeNum || !gacha.gachaFreeDay.includes(serverWeekday(day)))
    return "今天没有免费次数";
  if (freeGachaUsed(role)) return "今天的免费次数已使用";
  const stats = role.statistics;
  const times = role.statisticsTime;
  const valid = (table) =>
    table && typeof table === "object" && !Array.isArray(table);
  const previous = (stamp) =>
    Number.isSafeInteger(stamp) &&
    (stamp === 0 || (stamp >= 1e9 && stamp < day));
  if (!valid(stats) || !previous(stats["gacha:free"])) return null;
  if (
    times !== undefined &&
    (!valid(times) ||
      (Object.hasOwn(times, "gacha:free") && !previous(times["gacha:free"])))
  )
    return null;
  return "";
}

export function clubSignInStatus(role) {
  const id = role?.legionId;
  if (id === 0 || id === "0") return "未加入俱乐部";
  if (
    !(typeof id === "number" && Number.isInteger(id) && id > 0) &&
    !(typeof id === "string" && /^[1-9]\d*$/.test(id))
  )
    return null;

  const day = role.dailyTask?.dailyTime;
  const times = role.statisticsTime;
  if (
    !Number.isSafeInteger(day) ||
    day <= 0 ||
    !times ||
    typeof times !== "object" ||
    Array.isArray(times)
  )
    return null;
  const stamp = Object.hasOwn(times, "legion:sign:in")
    ? times["legion:sign:in"]
    : 0;
  if (!Number.isSafeInteger(stamp) || stamp < 0 || stamp >= day + 86400)
    return null;
  return stamp >= day ? "已签到" : "待签到";
}

export function dreamSelectionSkipReason(role, config, serverTime) {
  const day = role?.dailyTask?.dailyTime;
  const days = config.dreamTime / 86400;
  if (
    !Number.isSafeInteger(day) ||
    day <= 0 ||
    !validWeekdays(config.dreamUnlock) ||
    !config.dreamUnlock.length ||
    !Number.isSafeInteger(config.dreamTime) ||
    !Number.isInteger(days) ||
    days < 1 ||
    days > 7
  )
    return null;
  const weekday = serverWeekday(day);
  const offset = Math.min(
    ...config.dreamUnlock.map((start) => (weekday - start + 7) % 7),
  );
  if (offset >= days) return "今天未开放";
  const begin = role.dungeon?.beginTime;
  if (
    !Number.isFinite(serverTime) ||
    serverTime < day * 1000 ||
    serverTime >= (day + 86400) * 1000 ||
    !Number.isSafeInteger(begin) ||
    begin < 0 ||
    begin * 1000 > serverTime
  )
    return null;
  // An entry late on Monday belongs to Sunday's period, even on Wednesday morning.
  return begin >= day - offset * 86400 ? "本期已选将" : "";
}

/**
 * Decode a freshly fetched role's daily progress, including unclaimed completion.
 * Missing counters in an otherwise valid server map represent zero progress.
 * @param {object} role Role returned by the live role_getroleinfo response.
 * @param {object} config Validated official definitions.
 * @returns {Array<object>} Pending, claimable or claimed tasks with remaining counts.
 * @throws {Error} When the server snapshot is incomplete or malformed.
 */
export function getDailyTaskStates(role, config) {
  const daily = role?.dailyTask;
  if (
    !Number.isFinite(daily?.dailyTime) ||
    daily.dailyTime <= 0 ||
    !daily.complete ||
    typeof daily.complete !== "object" ||
    Array.isArray(daily.complete)
  )
    throw new Error("服务器任务列表不完整，不能判断完成状态");
  return config.tasks.map((task) => {
    const value = Object.hasOwn(daily.complete, task.completeCondition)
      ? daily.complete[task.completeCondition]
      : 0;
    if (!Number.isInteger(value) || value < -1)
      throw new Error("服务器任务进度无效，停止执行");
    const claimed = value === -1;
    const progress = claimed ? task.completeValue : value;
    return {
      id: task.id,
      condition: task.completeCondition,
      required: task.completeValue,
      progress,
      remaining: Math.max(task.completeValue - progress, 0),
      status: claimed
        ? "claimed"
        : progress >= task.completeValue
          ? "claimable"
          : "pending",
    };
  });
}

// The server may omit an unused counter from both maps. A lone count or
// timestamp cannot establish either the game day or the remaining free uses.
function dailyCounter(role, key) {
  const day = role?.dailyTask?.dailyTime;
  const counts = role?.statistics;
  const times = role?.statisticsTime;
  if (
    !Number.isSafeInteger(day) ||
    day <= 0 ||
    [counts, times].some(
      (map) => !map || typeof map !== "object" || Array.isArray(map),
    )
  )
    return null;
  if (!Object.hasOwn(counts, key) && !Object.hasOwn(times, key)) return 0;
  const count = counts[key];
  const stamp = times[key];
  if (
    !Number.isSafeInteger(count) ||
    count < 0 ||
    !Number.isSafeInteger(stamp) ||
    stamp < 0 ||
    stamp >= day + 86400 ||
    (stamp === 0 && count !== 0)
  )
    return null;
  return stamp >= day ? count : 0;
}

// Compare the uncapped count after a write. Display progress alone would
// turn a jump from 2 to 4 into a successful third free use.
export function confirmedFreeUse(role, key, before) {
  return (
    Number.isInteger(before) &&
    before >= 0 &&
    before < 3 &&
    dailyCounter(role, key) === before + 1
  );
}

export function dailySignInStatus(role, now) {
  const reward = role?.signInReward;
  const day = role?.dailyTask?.dailyTime;
  if (
    !reward ||
    typeof reward !== "object" ||
    Array.isArray(reward) ||
    !Number.isSafeInteger(day) ||
    day <= 0
  )
    return null;
  const stamp = reward.lastClaimTime;
  if (
    !Number.isSafeInteger(stamp) ||
    stamp < 0 ||
    stamp * 1000 > now ||
    stamp >= day + 86400
  )
    return null;
  return stamp >= day ? "已签到" : "待签到";
}

export function getDailyArenaState(role) {
  const count = dailyCounter(role, "area:arena:last");
  if (count === null) return null;
  const progress = Math.min(count, 3);
  return {
    progress,
    required: 3,
    remaining: 3 - progress,
    status: progress === 3 ? "completed" : "pending",
  };
}

/** Read daily genie claims and free sweeps without treating saved tickets as a quota. */
export function getDailyGenieState(role, config) {
  const required = config?.genieUnlockLevel;
  if (
    !Number.isSafeInteger(required) ||
    required < 1 ||
    !Number.isSafeInteger(role?.levelId) ||
    role.levelId < 0
  )
    return null;
  if (role.levelId < required) return { unlocked: false };
  const dailyTime = role?.dailyTask?.dailyTime;
  const timestamps = role?.statisticsTime;
  const count = dailyCounter(role, "genie:sweep:buy");
  if (count === null) return null;

  const genieIds = [1, 2, 3, 4];
  const dayOfWeek = new Date((dailyTime + 8 * 60 * 60) * 1000).getUTCDay();
  if (dayOfWeek === 1) genieIds.push(5);
  const keys = genieIds.map((id) => `genie:daily:free:${id}`);
  if (
    keys.some(
      (key) =>
        Object.hasOwn(timestamps, key) &&
        (!Number.isFinite(timestamps[key]) || timestamps[key] < 0),
    )
  )
    return null;
  return {
    unlocked: true,
    claimedTickets: Math.min(count, 3),
    freeSweeps:
      role.genie &&
      typeof role.genie === "object" &&
      !Array.isArray(role.genie) &&
      genieIds.every(
        (id) =>
          role.genie[id] == null ||
          (Number.isSafeInteger(role.genie[id]) && role.genie[id] >= -1),
      )
        ? genieIds
            .filter((id) => role.genie[id] != null && role.genie[id] >= 0)
            .map((genieId) => ({
              genieId,
              completed: timestamps[`genie:daily:free:${genieId}`] >= dailyTime,
            }))
        : null,
  };
}

/**
 * Determine point rewards from the server's point total and claimed-reward map.
 * @param {object} daily Server dailyTask data.
 * @param {Array<object>} definitions Official reward IDs and thresholds.
 * @param {boolean} [weekly] Select weekPoint/weekReward instead of daily fields.
 * @returns {Array<number>} Only eligible, unclaimed server reward IDs.
 */
export function getClaimablePointRewards(daily, definitions, weekly = false) {
  const points = daily?.[weekly ? "weekPoint" : "dailyPoint"];
  const claimed = daily?.[weekly ? "weekReward" : "dailyReward"];
  if (
    !Number.isFinite(points) ||
    !claimed ||
    typeof claimed !== "object" ||
    Array.isArray(claimed) ||
    Object.values(claimed).some((value) => typeof value !== "boolean")
  )
    throw new Error("服务器积分奖励状态不完整");
  return definitions
    .filter((reward) => points >= reward.limit && claimed[reward.id] !== true)
    .map((reward) => reward.id);
}
