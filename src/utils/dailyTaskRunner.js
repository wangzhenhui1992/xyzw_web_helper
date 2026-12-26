import { appStorage } from "@/persistence/store";
import { ensureDreamTeam } from "@/tasks/dreamSelection.js";
import { taskLocks } from "@/tasks/unlocks.js";
import { runApexAutoCheer } from "@/utils/apexAutoCheer";
import { runApexAutoGuess } from "@/utils/apexAutoGuess";
import { CAMP_DEFAULTS, runCampChallenge } from "@/utils/campChallenge.js";
import {
  clubSignInStatus,
  confirmedFreeUse,
  dailySignInStatus,
  dreamSelectionSkipReason,
  fillHangUpTime,
  freeGachaSkipReason,
  getClaimablePointRewards,
  getDailyArenaState,
  getDailyGenieState,
  getDailyTaskStates,
  isTaskBusinessError,
  loadDailyTaskConfig,
  runWithDailyTaskLock,
} from "@/utils/dailyTaskState";
import { dreamSession } from "@/utils/dreamConstants";

const taskLabels = {
  1: "登录游戏",
  2: "分享游戏",
  3: "赠送好友金币",
  4: "招募",
  5: "领取挂机奖励",
  6: "点金",
  7: "开启宝箱",
  12: "黑市购买",
  13: "竞技场积分任务",
  14: "收获盐罐",
};
const skipped = Symbol("skipped");
// 辅助函数
const pickArenaTargetId = (targets) => {
  if (!targets) return null;

  // Handle if targets is an array directly
  if (Array.isArray(targets)) {
    const candidate = targets[0];
    return candidate?.roleId || candidate?.id || candidate?.targetId;
  }

  const candidate =
    targets?.rankList?.[0] ||
    targets?.roleList?.[0] ||
    targets?.targets?.[0] ||
    targets?.targetList?.[0] ||
    targets?.list?.[0];

  if (candidate) {
    if (candidate.roleId) return candidate.roleId;
    if (candidate.id) return candidate.id;
    if (candidate.targetId) return candidate.targetId;
  }

  return targets?.roleId || targets?.id || targets?.targetId;
};

const getTodayBossId = (dailyTime) => {
  const DAY_BOSS_MAP = [9904, 9905, 9901, 9902, 9903, 9904, 9905]; // 周日~周六
  const dayOfWeek = new Date((dailyTime + 8 * 60 * 60) * 1000).getUTCDay();
  return DAY_BOSS_MAP[dayOfWeek];
};

export class DailyTaskRunner {
  constructor(tokenStore, delaySettings = null, options = {}) {
    this.loadConfig = options.loadConfig || loadDailyTaskConfig;
    this.sleep =
      options.sleep ||
      ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.tokenStore = tokenStore;
    this.delaySettings = delaySettings || {
      commandDelay: 500,
      taskDelay: 500,
    };
  }

  log(message, type = "info") {
    if (this.callbacks?.onLog) {
      this.callbacks.onLog({
        time: new Date().toLocaleTimeString(),
        message,
        type,
      });
    }
  }

  /**
   * Send once; uncertain results stop this run and require a fresh server snapshot.
   * @param {string} tokenId Account identity.
   * @param {Function} request Transport call without automatic retries.
   * @returns {Promise<*>} Server response.
   */
  async sendRequest(tokenId, request) {
    if (!this.restoringFormation) this.throwIfInterrupted(tokenId);
    const response = await request();
    if (!this.restoringFormation) this.throwIfInterrupted(tokenId);
    return response;
  }

  async executeGameCommand(
    tokenId,
    cmd,
    params = {},
    description = "",
    timeout = 8000,
  ) {
    try {
      if (description) this.log(`执行: ${description}`);
      this.roleStateDirty = true;
      const result = await this.sendRequest(tokenId, () =>
        this.tokenStore.sendMessageWithPromise(tokenId, cmd, params, timeout),
      );
      await this.sleep(this.delaySettings.commandDelay);
      if (description)
        this.log(
          `${description} - ${this.activeCondition !== undefined ? "请求成功，待服务器确认任务状态" : "成功"}`,
          this.activeCondition !== undefined ? "info" : "success",
        );
      return result;
    } catch (error) {
      if (description) {
        const token = this.tokenStore.gameTokens.find((t) => t.id === tokenId);
        const tokenName = token?.name || tokenId;
        this.log(
          `[${tokenName}] ${description} - 失败: ${error.message}`,
          "error",
        );
      }
      throw error;
    }
  }

  async switchToFormationIfNeeded(tokenId, targetFormation, formationName) {
    try {
      if (!Number.isInteger(targetFormation) || targetFormation <= 0)
        throw new Error("目标阵容无效，停止切换");
      this.log(`检查${formationName}配置...`);
      const teamInfo = await this.executeGameCommand(
        tokenId,
        "presetteam_getinfo",
        {},
        "获取阵容信息",
      );

      if (!teamInfo || !teamInfo.presetTeamInfo) {
        this.log(`阵容信息异常: ${JSON.stringify(teamInfo)}`, "warning");
      }

      const currentFormation = teamInfo?.presetTeamInfo?.useTeamId;
      if (!Number.isInteger(currentFormation))
        throw new Error("服务器未提供有效阵容，停止切换");
      if (this.originalFormation === undefined)
        this.originalFormation = currentFormation;
      this.log(`当前阵容: ${currentFormation}`);

      if (currentFormation === targetFormation) {
        this.log(
          `当前已是${formationName}${targetFormation}，无需切换`,
          "success",
        );
        return false;
      }

      this.log(
        `当前阵容: ${currentFormation}, 目标阵容: ${targetFormation}，开始切换...`,
      );
      // A lost acknowledgement can still follow a server-side switch.
      this.formationChanged = true;
      await this.executeGameCommand(
        tokenId,
        "presetteam_saveteam",
        { teamId: targetFormation },
        `切换到${formationName}${targetFormation}`,
      );

      this.log(`成功切换到${formationName}${targetFormation}`, "success");
      return true;
    } catch (error) {
      this.log(`阵容检查或切换失败: ${error.message}`, "error");
      throw error;
    }
  }

  loadSettings(roleId) {
    try {
      const raw = appStorage.getItem(`daily-settings:${roleId}`);
      const defaultSettings = {
        ...CAMP_DEFAULTS,
        arenaFormation: 1,
        bossFormation: 1,
        bossTimes: 2,
        claimBottle: true,
        payRecruit: false,
        openBox: false,
        arenaEnable: true,
        claimHangUp: true,
        claimEmail: true,
        blackMarketPurchase: false,
        freeGachaEnable: true,
        apexGuessEnable: false,
        apexVoteEnable: false,
        claimGenieTickets: true,
        genieSweepEnable: true,
      };
      const saved = raw ? JSON.parse(raw) : {};
      // Older clients wrote the historical defaults without explicit consent.
      return {
        ...defaultSettings,
        ...saved,
        payRecruit: saved?.costsReviewed === true && saved.payRecruit === true,
        openBox: saved?.costsReviewed === true && saved.openBox === true,
        blackMarketPurchase:
          saved?.costsReviewed === true && saved.blackMarketPurchase === true,
      };
    } catch (error) {
      console.error("Failed to load settings:", error);
      return null;
    }
  }

  /** Check cancellation and live connection before starting another operation. */
  throwIfInterrupted(tokenId) {
    const stopped = this.callbacks?.shouldStop?.();
    const status = this.tokenStore.getWebSocketStatus?.(tokenId);
    if (stopped || (status && status !== "connected")) {
      const error = new Error(
        stopped
          ? "任务已停止，再次执行将根据服务器任务列表补差"
          : "WebSocket 已断开，停止执行并等待重新查询服务器状态",
      );
      error.interrupted = true;
      throw error;
    }
  }

  /**
   * Read uncached server progress; a response after disconnect is not accepted.
   * @param {string} tokenId Account to query.
   * @returns {Promise<object>} Validated current role snapshot.
   * @throws {Error} On missing task data, a changed task day or disconnected transport.
   */
  async refreshServerRole(tokenId) {
    try {
      this.throwIfInterrupted(tokenId);
      const response = await this.sendRequest(tokenId, () =>
        this.tokenStore.sendGetRoleInfo(tokenId, {}, 2),
      );
      await this.sleep(this.delaySettings.commandDelay);
      this.throwIfInterrupted(tokenId);
      const role = response?.role;
      const states = getDailyTaskStates(role, this.taskConfig);
      if (
        this.taskDay !== undefined &&
        role.dailyTask.dailyTime !== this.taskDay
      ) {
        const error = new Error(
          "服务器每日任务已重置，请重新开始获取当日任务列表",
        );
        error.interrupted = true;
        throw error;
      }
      this.roleData = role;
      this.locks = taskLocks(role, this.taskConfig);
      this.roleStateDirty = false;
      const available = states.filter((state) => !this.locks[state.condition]);
      for (const state of available) {
        const signature = `${state.status}:${state.progress}/${state.required}`;
        if (this.loggedTaskStates?.get(state.condition) === signature) continue;
        this.loggedTaskStates?.set(state.condition, signature);
        const label = taskLabels[state.condition] || `任务${state.id}`;
        const status =
          state.status === "claimed"
            ? "已完成并领奖，跳过"
            : state.status === "claimable"
              ? "已完成，待领奖，跳过重复操作"
              : `未完成，剩余 ${state.remaining}`;
        this.log(
          `${label}: ${state.progress}/${state.required} · ${status}`,
          state.status === "pending" ? "info" : "success",
        );
      }
      const progress = Math.floor(
        (available.filter((state) => state.status === "claimed").length /
          Math.max(available.length, 1)) *
          100,
      );
      if (progress !== this.reportedProgress) {
        this.reportedProgress = progress;
        this.callbacks?.onProgress?.(progress);
      }
      return role;
    } catch (error) {
      if (error.interrupted) throw error;
      const failure = new Error(error.message || "读取服务器任务列表失败");
      failure.serverStateUnavailable = true;
      throw failure;
    }
  }

  getTaskState(condition) {
    const task = getDailyTaskStates(this.roleData, this.taskConfig).find(
      (task) => task.condition === condition,
    );
    if (!task) throw new Error(`官方任务配置中未找到完成条件 ${condition}`);
    return task;
  }

  /**
   * Fill remaining server task counters and claim only eligible unclaimed rewards.
   * @param {string} tokenId Account identity.
   * @param {object} callbacks Log, progress and cancellation hooks.
   * @param {object|null} customSettings Optional task settings.
   * @returns {Promise<object>} Execution counts without any local completion record.
   */
  async run(tokenId, callbacks = {}, customSettings = null) {
    return runWithDailyTaskLock(tokenId, () =>
      this.runTasks(tokenId, callbacks, customSettings),
    );
  }

  async runTasks(tokenId, callbacks = {}, customSettings = null) {
    this.callbacks = callbacks;
    this.taskDay = undefined;
    this.activeCondition = undefined;
    this.originalFormation = undefined;
    this.formationChanged = false;
    this.roleStateDirty = true;
    this.reportedProgress = undefined;
    this.loggedTaskStates = new Map();
    this.throwIfInterrupted(tokenId);
    const settings = customSettings || this.loadSettings(tokenId);
    if (!settings) throw new Error("每日任务设置无法读取");
    this.log("读取官方任务配置与当前服务器任务列表...");
    this.taskConfig = await this.loadConfig();
    const roleData = await this.refreshServerRole(tokenId);
    this.taskDay = roleData.dailyTask.dailyTime;

    this.log("开始执行每日任务补差");

    // A reached target is completed even when its points are not yet claimed.
    const isTaskCompleted = (condition) =>
      this.getTaskState(condition).remaining === 0;
    const statistics = roleData.statistics ?? {};
    const statisticsTime = roleData.statisticsTime ?? {};
    // Server dailyTime defines the reset boundary; browser dates are not completion evidence.
    const isTodayAvailable = (stamp) =>
      !Number.isFinite(stamp) || stamp < roleData.dailyTask.dailyTime;

    const taskList = [];

    // 1. 基础任务
    if (!isTaskCompleted(2)) {
      taskList.push({
        name: "分享一次游戏",
        condition: 2,
        execute: () =>
          this.executeGameCommand(
            tokenId,
            "system_mysharecallback",
            { isSkipShareCard: true, type: 3 },
            "分享游戏",
          ),
      });
    }

    if (!isTaskCompleted(3)) {
      taskList.push({
        name: "赠送好友金币",
        condition: 3,
        execute: () =>
          this.executeGameCommand(tokenId, "friend_batch", {}, "赠送好友金币"),
      });
    }

    if (!isTaskCompleted(4)) {
      const freeRecruit = isTodayAvailable(statistics["recruit:one:free"]);
      const paidRecruit = Math.min(
        2,
        this.getTaskState(4).remaining - (freeRecruit ? 1 : 0),
      );
      if (freeRecruit)
        taskList.push({
          name: "免费招募",
          condition: 4,
          execute: () =>
            this.executeGameCommand(
              tokenId,
              "hero_recruit",
              { recruitType: 3, recruitNumber: 1 },
              "免费招募",
            ),
        });

      if (settings.payRecruit && paidRecruit > 0) {
        taskList.push({
          name: "付费招募",
          condition: 4,
          execute: () =>
            this.executeGameCommand(
              tokenId,
              "hero_recruit",
              { recruitType: 1, recruitNumber: paidRecruit },
              "付费招募补足服务器任务进度",
            ),
        });
      }
    }

    if (!isTaskCompleted(6)) {
      const remaining = this.getTaskState(6).remaining;
      for (let i = 0; i < remaining; i++) {
        taskList.push({
          name: `免费点金 ${i + 1}/${remaining}`,
          condition: 6,
          execute: () =>
            this.executeGameCommand(
              tokenId,
              "system_buygold",
              { buyNum: 1 },
              `免费点金 ${i + 1}`,
            ),
        });
      }
    }

    if (!isTaskCompleted(5) && settings.claimHangUp) {
      const remaining = this.getTaskState(5).remaining;
      for (let i = 0; i < remaining; i++) {
        taskList.push({
          name: `领取挂机奖励 ${i + 1}/${remaining}`,
          condition: 5,
          execute: async () => {
            const interval = this.taskConfig.hangUpClaimInterval;
            if (interval) {
              const serverTime =
                this.tokenStore.wsConnections?.[tokenId]?.client?.serverTime;
              const lastTime = roleData.hangUp?.lastTime;
              const wait =
                i === 0 &&
                Number.isFinite(serverTime) &&
                Number.isFinite(lastTime)
                  ? Math.max(lastTime * 1000 + interval - serverTime, 0)
                  : interval;
              await this.sleep(wait);
            }
            return this.executeGameCommand(
              tokenId,
              "system_claimhangupreward",
              {},
              `领取挂机奖励 ${i + 1}/${remaining}`,
            );
          },
        });
      }
    }

    // Help slots can be empty even after the daily goal and its points were claimed.
    if (settings.claimHangUp) {
      taskList.push({
        name: "按服务器槽位补足挂机加钟",
        lockId: "5",
        execute: async () => {
          try {
            const result = await fillHangUpTime({
              tokenStore: this.tokenStore,
              tokenId,
              readRole: async () => ({
                role: await this.refreshServerRole(tokenId),
              }),
              sendCommand: () =>
                this.executeGameCommand(
                  tokenId,
                  "system_mysharecallback",
                  { isSkipShareCard: true, type: 2 },
                  "挂机加钟",
                ),
              check: () => this.throwIfInterrupted(tokenId),
              onLog: (message) => this.log(message),
              sleep: this.sleep,
              delay: 0,
            });
            return result.remaining === 0;
          } catch (error) {
            if (!error.hangUpStateUnavailable) throw error;
            this.log(`${error.message}，加钟保留待继续`, "warning");
            return false;
          }
        },
      });
    }

    if (!isTaskCompleted(7) && settings.openBox) {
      taskList.push({
        name: "开启木质宝箱",
        condition: 7,
        execute: () =>
          this.executeGameCommand(
            tokenId,
            "item_openbox",
            { itemId: 2001, number: 10 },
            "开启木质宝箱10个",
          ),
      });
    }

    if (!isTaskCompleted(14) && settings.claimBottle) {
      taskList.push({
        name: "停止盐罐计时",
        condition: 14,
        execute: () =>
          this.executeGameCommand(
            tokenId,
            "bottlehelper_stop",
            {},
            "停止盐罐计时",
          ),
      });
      taskList.push({
        name: "开始盐罐计时",
        condition: 14,
        execute: () =>
          this.executeGameCommand(
            tokenId,
            "bottlehelper_start",
            {},
            "开始盐罐计时",
          ),
      });

      taskList.push({
        name: "领取盐罐奖励",
        condition: 14,
        execute: () =>
          this.executeGameCommand(
            tokenId,
            "bottlehelper_claim",
            {},
            "领取盐罐奖励",
          ),
      });
    }

    // 2. 竞技场
    const arenaState = settings.arenaEnable
      ? getDailyArenaState(roleData)
      : null;
    if (settings.arenaEnable && arenaState?.remaining !== 0) {
      taskList.push({
        name: "每日竞技场战斗 3 次",
        lockId: "13",
        execute: async () => {
          const current = getDailyArenaState(
            await this.refreshServerRole(tokenId),
          );
          if (
            !arenaState ||
            !current ||
            current.progress < arenaState.progress
          ) {
            this.log("竞技场当日次数未知，刷新服务器状态后再补差", "warning");
            return false;
          }
          if (!current.remaining) return skipped;
          this.log("开始竞技场战斗流程");
          const hour = new Date(Date.now() + 8 * 3600000).getUTCHours();
          if (hour < 6) {
            this.log("当前时间未到6点，跳过竞技场战斗", "warning");
            return false;
          }
          if (hour >= 22) {
            this.log("当前时间已过22点，跳过竞技场战斗", "warning");
            return false;
          }

          const arenaClient = this.tokenStore.wsConnections?.[tokenId]?.client;
          const checkArenaConnection = () => {
            this.throwIfInterrupted(tokenId);
            if (
              arenaClient !== this.tokenStore.wsConnections?.[tokenId]?.client
            ) {
              const error = new Error(
                "竞技场连接会话已变化，请重新读取当日次数",
              );
              error.interrupted = true;
              throw error;
            }
          };
          await this.switchToFormationIfNeeded(
            tokenId,
            settings.arenaFormation,
            "竞技场阵容",
          );
          checkArenaConnection();
          await this.executeGameCommand(
            tokenId,
            "arena_startarea",
            {},
            "开始竞技场",
          );

          const arenaAttempts = current.remaining;
          let confirmed = current;
          for (let i = 1; i <= arenaAttempts; i++) {
            checkArenaConnection();
            this.log(
              `竞技场本轮补差 ${i}/${arenaAttempts}，当日已确认 ${confirmed.progress}/3`,
            );
            const targets = await this.executeGameCommand(
              tokenId,
              "arena_getareatarget",
              {},
              `获取竞技场目标${i}`,
            );

            const targetId = pickArenaTargetId(targets);
            if (targetId) {
              checkArenaConnection();
              await this.executeGameCommand(
                tokenId,
                "fight_startareaarena",
                { targetId },
                `竞技场战斗${i}`,
                10000,
              );
            } else {
              this.log(
                `竞技场战斗${i} - 未找到目标: ${JSON.stringify(targets)}`,
                "warning",
              );
              return false;
            }
            await this.sleep(1000);
            checkArenaConnection();
            const after = getDailyArenaState(
              await this.refreshServerRole(tokenId),
            );
            checkArenaConnection();
            if (
              !after ||
              !confirmedFreeUse(
                this.roleData,
                "area:arena:last",
                confirmed.progress,
              )
            ) {
              this.log(
                "服务器尚未确认竞技场次数增加，停止本轮并保留待确认",
                "warning",
              );
              return false;
            }
            this.log(`服务器确认当日竞技场 ${after.progress}/3`, "success");
            if (!after.remaining) return true;
            confirmed = after;
          }
          return false;
        },
      });
    } else if (settings.arenaEnable) {
      this.log("服务器确认当日竞技场 3/3，跳过重复战斗", "success");
    }

    // 3. BOSS
    if (settings.bossTimes > 0) {
      let alreadyLegionBoss = statistics["legion:boss"] ?? 0;
      if (isTodayAvailable(statisticsTime["legion:boss"])) {
        alreadyLegionBoss = 0;
      }
      const remainingLegionBoss = Math.max(
        settings.bossTimes - alreadyLegionBoss,
        0,
      );

      if (remainingLegionBoss > 0) {
        taskList.push({
          name: "军团BOSS阵容检查",
          lockId: "club",
          checkOnly: true,
          execute: () =>
            this.switchToFormationIfNeeded(
              tokenId,
              settings.bossFormation,
              "BOSS阵容",
            ),
        });
        for (let i = 0; i < remainingLegionBoss; i++) {
          taskList.push({
            name: `军团BOSS ${i + 1}/${remainingLegionBoss}`,
            lockId: "club",
            execute: () =>
              this.executeGameCommand(
                tokenId,
                "fight_startlegionboss",
                {},
                `军团BOSS ${i + 1}`,
                12000,
              ),
          });
        }
      }
    }

    const todayBossId = getTodayBossId(roleData.dailyTask.dailyTime);
    taskList.push({
      name: "每日BOSS阵容检查",
      lockId: "boss",
      checkOnly: true,
      execute: () =>
        this.switchToFormationIfNeeded(
          tokenId,
          settings.bossFormation,
          "BOSS阵容",
        ),
    });
    for (let i = 0; i < 3; i++) {
      taskList.push({
        name: `每日BOSS ${i + 1}/3`,
        lockId: "boss",
        execute: () =>
          this.executeGameCommand(
            tokenId,
            "fight_startboss",
            { bossId: todayBossId },
            `每日BOSS ${i + 1}`,
            12000,
          ),
      });
    }

    if (settings.campEnable) {
      taskList.push({
        name: "篝火营地挑战与领奖",
        lockId: "camp-attack",
        execute: () =>
          runCampChallenge({
            tokenId,
            settings,
            send: (cmd, params, timeout) =>
              this.executeGameCommand(tokenId, cmd, params, "", timeout),
            now: () =>
              this.tokenStore.wsConnections?.[tokenId]?.client?.serverTime ??
              Date.now(),
            shouldStop: () => this.callbacks?.shouldStop?.() ?? false,
            log: (message, type) => this.log(message, type),
          }),
      });
    }

    // 4. 固定奖励
    taskList.push({
      name: "俱乐部签到",
      lockId: "club",
      skipReason: (role) => {
        const status = clubSignInStatus(role);
        return status === "待签到" ? "" : status;
      },
      execute: async () => {
        await this.executeGameCommand(tokenId, "legion_signin");
        return (
          clubSignInStatus(await this.refreshServerRole(tokenId)) === "已签到"
        );
      },
    });
    const fixedRewards = [
      ...(roleData.signInReward &&
      dailySignInStatus(
        roleData,
        this.tokenStore.wsConnections?.[tokenId]?.client?.serverTime ??
          Date.now(),
      ) !== "待签到"
        ? []
        : [{ name: "福利签到", lockId: "signin", cmd: "system_signinreward" }]),
      { name: "领取每日礼包", lockId: "gift", cmd: "discount_claimreward" },
      ...(isTodayAvailable(roleData.cardTime?.[1]?.lastClaimTime)
        ? [{ name: "领取免费礼包", lockId: "cards", cmd: "card_claimreward" }]
        : []),
      ...(isTodayAvailable(roleData.cardTime?.[4003]?.lastClaimTime)
        ? [
            {
              name: "领取永久卡礼包",
              lockId: "cards",
              cmd: "card_claimreward",
              params: { cardId: 4003 },
            },
          ]
        : []),
    ];

    if (settings.claimEmail) {
      fixedRewards.push({
        name: "领取邮件奖励",
        lockId: "mail",
        cmd: "mail_claimallattachment",
      });
    }

    fixedRewards.forEach((reward) => {
      taskList.push({
        name: reward.name,
        lockId: reward.lockId,
        execute: () =>
          this.executeGameCommand(
            tokenId,
            reward.cmd,
            reward.params || {},
            reward.name,
          ),
      });
    });

    taskList.push({
      name: "开始领取珍宝阁礼包",
      lockId: "collection",
      execute: () =>
        this.executeGameCommand(
          tokenId,
          "collection_goodslist",
          {},
          "开始领取珍宝阁礼包",
        ),
    });
    taskList.push({
      name: "领取珍宝阁免费礼包",
      lockId: "collection",
      execute: () =>
        this.executeGameCommand(
          tokenId,
          "collection_claimfreereward",
          {},
          "领取珍宝阁免费礼包",
        ),
    });

    if (settings.freeGachaEnable !== false) {
      taskList.push({
        name: "免费扭蛋",
        lockId: "gacha",
        skipReason: (role) => freeGachaSkipReason(role, this.taskConfig),
        execute: () =>
          this.executeGameCommand(
            tokenId,
            "gacha_drawreward",
            { num: 1, isGroup: false },
            "免费扭蛋",
          ),
      });
    }

    // 5. 免费活动
    for (const [enabled, name, run] of [
      [settings.apexGuessEnable, "盐山自动竞猜", runApexAutoGuess],
      [settings.apexVoteEnable, "盐山自动助威", runApexAutoCheer],
    ]) {
      if (enabled !== true) continue;
      taskList.push({
        name,
        lockId: "apex-guess",
        execute: async () => {
          const { successCount, skipCount, failCount, stopped } = await run({
            tokenId,
            send: (cmd, params, timeout) =>
              this.sendRequest(tokenId, () =>
                this.tokenStore.sendMessageWithPromise(
                  tokenId,
                  cmd,
                  params,
                  timeout,
                ),
              ),
            shouldStop: () => !!this.callbacks?.shouldStop?.(),
            onLog: (text, type) => this.log(text, type),
          });
          this.throwIfInterrupted(tokenId);
          const incomplete = stopped || failCount > 0;
          this.log(
            `${name}：成功 ${successCount}，跳过 ${skipCount}，失败 ${failCount}`,
            incomplete ? "warning" : "info",
          );
          if (incomplete) return false;
          if (!successCount) return skipped;
        },
      });
    }

    if (isTodayAvailable(statistics["artifact:normal:lottery:time"])) {
      for (let i = 0; i < 3; i++) {
        taskList.push({
          name: `免费钓鱼 ${i + 1}/3`,
          lockId: "fish",
          execute: () =>
            this.executeGameCommand(
              tokenId,
              "artifact_lottery",
              { lotteryNumber: 1, newFree: true, type: 1 },
              `免费钓鱼 ${i + 1}`,
            ),
        });
      }
    }

    const genieState = getDailyGenieState(roleData, this.taskConfig);
    const kingdoms = ["魏国", "蜀国", "吴国", "群雄", "深海"];
    if (genieState?.unlocked) {
      if (settings.genieSweepEnable !== false && genieState.freeSweeps) {
        if (!genieState.freeSweeps.length)
          this.log("跳过灯神免费扫荡：当前阵营均未通关可扫荡层");
        for (const { genieId, completed } of genieState.freeSweeps) {
          if (completed) continue;
          taskList.push({
            name: `${kingdoms[genieId - 1]}灯神免费扫荡`,
            lockId: genieId === 5 ? "deep-sea" : "sweeps",
            skipReason: (role) => {
              const state = getDailyGenieState(role, this.taskConfig);
              if (state?.unlocked === false) return "角色尚未开启灯神";
              if (!state?.freeSweeps) return null;
              const sweep = state.freeSweeps.find(
                (entry) => entry.genieId === genieId,
              );
              if (!sweep) return "该阵营尚无可扫荡层";
              return sweep.completed ? "免费次数已使用" : "";
            },
            execute: () =>
              this.executeGameCommand(
                tokenId,
                "genie_sweep",
                { genieId, sweepCnt: 1 },
                `${kingdoms[genieId - 1]}灯神免费扫荡`,
              ),
          });
        }
      }
      if (settings.claimGenieTickets !== false) {
        if (genieState.claimedTickets < 3) {
          taskList.push({
            name: "每日灯神获取扫荡券",
            lockId: "tickets",
            execute: async () => {
              const readCount = async () =>
                getDailyGenieState(
                  await this.refreshServerRole(tokenId),
                  this.taskConfig,
                )?.claimedTickets;
              let n = await readCount();
              if (n === undefined || n < genieState.claimedTickets)
                return false;
              while (n < 3) {
                await this.executeGameCommand(
                  tokenId,
                  "genie_buysweep",
                  {},
                  `每日灯神获取扫荡券 ${n + 1}/3`,
                );
                const after = await readCount();
                if (
                  after === undefined ||
                  !confirmedFreeUse(this.roleData, "genie:sweep:buy", n)
                )
                  return false;
                n = after;
              }
              return true;
            },
          });
        }
      }
    }
    if (genieState?.unlocked === false) {
      if (
        settings.claimGenieTickets !== false ||
        settings.genieSweepEnable !== false
      )
        this.log(
          `跳过灯神任务：当前第 ${roleData.levelId} 关，第 ${this.taskConfig.genieUnlockLevel} 关开启`,
        );
    } else if (
      (!genieState && settings.claimGenieTickets !== false) ||
      (!genieState?.freeSweeps && settings.genieSweepEnable !== false)
    ) {
      taskList.push({
        name: "检查灯神每日任务状态",
        lockId: "tickets",
        execute: () => {
          this.log(
            "灯神服务器状态未知，暂缓无法确认的步骤，请刷新后重试",
            "warning",
          );
          return false;
        },
      });
    }

    // 6. 黑市
    if (!isTaskCompleted(12) && settings.blackMarketPurchase) {
      taskList.push({
        name: "黑市购买1次物品",
        condition: 12,
        execute: async () => {
          const level = this.roleData.levelId;
          const required = this.taskConfig.purchaseUnlockLevel;
          if (
            !Number.isSafeInteger(level) ||
            level < 0 ||
            !Number.isSafeInteger(required) ||
            required < 1
          ) {
            this.log("黑市采购暂缓：无法确认角色关卡或采购开放条件", "warning");
            return skipped;
          }
          if (level < required) {
            this.log(
              `跳过黑市采购：当前第 ${level} 关，第 ${required} 关开启清单采购`,
            );
            return skipped;
          }
          const purchase = await this.sendRequest(tokenId, () =>
            this.tokenStore.sendMessageWithPromise(
              tokenId,
              "store_getpurchase",
              {},
              5000,
            ),
          );
          const count = purchase?.purchaseCnt;
          if (!Number.isInteger(count) || count < 1 || count > 15) {
            this.log(
              "黑市采购暂缓：请在游戏黑市将采购次数设为 1～15 并保存",
              "warning",
            );
            return skipped;
          }
          const items = purchase.purchaseItemList;
          if (
            !Array.isArray(items) ||
            !items.length ||
            !items.every(
              (item) => Number.isSafeInteger(item?.itemId) && item.itemId > 0,
            )
          ) {
            this.log(
              "黑市采购暂缓：请在游戏中保存有效的采购清单，或从批量任务同步清单",
              "warning",
            );
            return skipped;
          }
          this.log(`按服务器清单采购（${items.length} 项，采购次数 ${count}）`);
          try {
            await this.executeGameCommand(tokenId, "store_purchase", {});
          } catch (error) {
            if (/^服务器错误:\s*1300050\b/.test(error.message))
              this.log(
                `服务器拒绝当前采购次数 ${count}，请在游戏黑市核对可用刷新次数并调整采购次数`,
                "warning",
              );
            throw error;
          }
        },
      });
    }

    // 咸王梦境
    taskList.push({
      name: "咸王梦境选将",
      lockId: "dream",
      skipReason: (role) =>
        dreamSelectionSkipReason(
          role,
          this.taskConfig,
          this.tokenStore.getWebSocketClient?.(tokenId)?.serverTime,
        ),
      execute: async () => {
        const { check, now } = dreamSession(
          this.tokenStore,
          tokenId,
          () => !this.callbacks?.shouldStop?.(),
        );
        const result = await ensureDreamTeam({
          role: this.roleData,
          config: this.taskConfig,
          now,
          write: (cmd, params) => {
            check();
            return this.executeGameCommand(tokenId, cmd, params);
          },
          readRole: async () => {
            await this.sleep(1000);
            check();
            return this.refreshServerRole(tokenId);
          },
        });
        check();
        this.log(
          result.reason,
          result.status === "deferred" ? "warning" : "info",
        );
        if (result.status === "deferred") return false;
        if (result.status !== "selected") return skipped;
      },
    });

    // Task IDs are mapped by the official config, not by completion-condition IDs.
    for (const definition of this.taskConfig.tasks) {
      taskList.push({
        name: `领取任务积分${definition.id}`,
        claimCondition: definition.completeCondition,
        execute: () =>
          this.executeGameCommand(
            tokenId,
            "task_claimdailypoint",
            { taskId: definition.id },
            `领取任务积分${definition.id}`,
            5000,
          ),
      });
    }

    let pointRewardsStarted = false;
    let requestedDailyRewards = [];
    for (const weekly of [false, true]) {
      taskList.push({
        name: weekly ? "领取周常任务奖励" : "领取日常任务奖励",
        lockId: weekly ? "weekly-points" : "points",
        dailyPointRewards: !weekly,
        execute: async () => {
          const definitions = weekly
            ? this.taskConfig.weeklyRewards
            : this.taskConfig.dailyRewards;
          const ids = getClaimablePointRewards(
            this.roleData.dailyTask,
            definitions,
            weekly,
          );
          if (!ids.length) {
            this.log(
              `跳过 ${weekly ? "周常" : "日常"}积分奖励：没有达标且未领取的档位`,
            );
            return skipped;
          }
          if (!weekly) {
            // The official daily reward button claims all eligible tiers with ID zero.
            requestedDailyRewards = ids;
            this.log(`一键领取日常积分奖励（档位 ${ids.join("、")}）`);
            try {
              await this.executeGameCommand(tokenId, "task_claimdailyreward", {
                rewardId: 0,
              });
            } catch (error) {
              if (!/^服务器错误:\s*200020\b/.test(error.message)) throw error;
              const role = await this.refreshServerRole(tokenId);
              if (!ids.every((id) => role.dailyTask.dailyReward?.[id] === true))
                throw error;
              this.log("跳过 日常积分奖励：服务器确认本次可领档位均已领取");
              return skipped;
            }
            return;
          }
          for (const rewardId of ids) {
            this.throwIfInterrupted(tokenId);
            await this.executeGameCommand(
              tokenId,
              "task_claimweekreward",
              { rewardId },
              `领取周常积分奖励${rewardId}`,
            );
          }
        },
      });
    }
    taskList.push({
      name: "领取通行证奖励",
      lockId: "pass-weekly",
      execute: () =>
        this.executeGameCommand(
          tokenId,
          "activity_recyclewarorderrewardclaim",
          { actId: 1 },
          "领取通行证奖励",
        ),
    });

    const summary = { completed: 0, skipped: 0, failed: 0, deferred: 0 };
    let supplementalIncomplete = 0;
    const attemptedConditions = new Set();
    const attemptedClaims = new Set();
    const totalTasks = taskList.length;
    this.log(`共有 ${totalTasks} 个步骤；每日任务按本轮服务器详情补差`);
    let claimsStarted = false;
    try {
      for (let i = 0; i < taskList.length; i++) {
        this.throwIfInterrupted(tokenId);
        const task = taskList[i];
        this.activeCondition = task.condition ?? task.claimCondition;
        try {
          if (task.claimCondition !== undefined && !claimsStarted) {
            if (this.roleStateDirty) await this.refreshServerRole(tokenId);
            claimsStarted = true;
          }
          if (task.dailyPointRewards !== undefined && !pointRewardsStarted) {
            if (this.roleStateDirty) await this.refreshServerRole(tokenId);
            pointRewardsStarted = true;
          }
          // A claim needs both the original goal and the points feature.
          const skipReason = () =>
            this.locks[task.lockId ?? this.activeCondition] ||
            (task.claimCondition !== undefined && this.locks.points) ||
            task.skipReason?.(this.roleData);
          let reason = skipReason();
          if (reason === "" && this.roleStateDirty) {
            await this.refreshServerRole(tokenId);
            reason = skipReason();
          }
          if (reason === null) {
            this.log(
              task.lockId === "gacha"
                ? "免费单抽资格未确认，本轮未抽取"
                : `${task.name}：配置或服务器状态不完整，暂缓执行`,
              "warning",
            );
            summary.deferred++;
            supplementalIncomplete++;
            continue;
          }
          if (reason) {
            this.log(`跳过 ${task.name}：${reason}`);
            summary.skipped++;
            continue;
          }
          if (this.activeCondition !== undefined) {
            const previous = this.getTaskState(this.activeCondition);
            if (
              task.claimCondition !== undefined
                ? previous.status !== "claimable"
                : previous.status !== "pending"
            ) {
              this.log(`跳过 ${task.name}: 服务器任务列表确认无需执行`);
              summary.skipped++;
              continue;
            }
          }
          if (task.condition !== undefined)
            attemptedConditions.add(task.condition);
          if (task.claimCondition !== undefined)
            attemptedClaims.add(task.claimCondition);
          this.log(`执行中: ${task.name}`);
          const result = await task.execute();
          if (result === skipped) {
            summary.skipped++;
            continue;
          }
          if (
            result === false &&
            this.activeCondition === undefined &&
            !task.checkOnly
          ) {
            summary.deferred++;
            supplementalIncomplete++;
          } else summary.completed++;
          this.log(
            `${task.name}: ${result === false && !task.checkOnly ? "待继续" : task.condition !== undefined || task.claimCondition !== undefined ? "已执行，等待集中核对服务器状态" : "已处理"}`,
            "info",
          );
          await this.sleep(this.delaySettings.taskDelay);
        } catch (error) {
          if (error.interrupted) throw error;
          summary.failed++;
          if (this.activeCondition === undefined && !task.dailyPointRewards)
            supplementalIncomplete++;
          this.log(`任务执行失败: ${task.name} - ${error.message}`, "error");
          // Match the original runner: a business rejection fails this step only.
          if (isTaskBusinessError(error)) {
            this.throwIfInterrupted(tokenId);
            continue;
          }
          throw error;
        } finally {
          this.activeCondition = undefined;
          this.log(
            `本轮步骤处理进度: ${i + 1}/${totalTasks}（${Math.floor(((i + 1) / totalTasks) * 100)}%），跳过 ${summary.skipped} 项，失败 ${summary.failed} 项`,
          );
        }
      }
    } finally {
      if (
        this.formationChanged &&
        this.originalFormation !== undefined &&
        (!this.tokenStore.getWebSocketStatus ||
          this.tokenStore.getWebSocketStatus(tokenId) === "connected")
      ) {
        this.restoringFormation = true;
        try {
          await this.switchToFormationIfNeeded(
            tokenId,
            this.originalFormation,
            "初始阵容",
          );
        } catch (error) {
          this.log(`阵容还原失败: ${error.message}`, "warning");
        } finally {
          this.restoringFormation = false;
        }
      }
    }
    await this.refreshServerRole(tokenId);
    const serverTasks = getDailyTaskStates(
      this.roleData,
      this.taskConfig,
    ).filter((task) => !this.locks[task.condition]);
    for (const state of serverTasks) {
      if (
        (attemptedConditions.has(state.condition) &&
          state.status === "pending") ||
        (attemptedClaims.has(state.condition) && state.status !== "claimed")
      )
        summary.deferred++;
    }
    summary.remainingTasks = serverTasks.filter(
      (task) => task.status === "pending",
    ).length;
    summary.unclaimedTasks = serverTasks.filter(
      (task) => !this.locks.points && task.status === "claimable",
    ).length;
    const daily = this.roleData.dailyTask;
    const pendingDailyRewards = new Set(
      this.locks.points
        ? []
        : getClaimablePointRewards(daily, this.taskConfig.dailyRewards),
    );
    // A changed point total alone does not confirm that a requested reward was claimed.
    for (const id of requestedDailyRewards)
      if (daily.dailyReward[id] !== true) pendingDailyRewards.add(id);
    summary.remainingRewards =
      pendingDailyRewards.size +
      (this.locks["weekly-points"]
        ? 0
        : getClaimablePointRewards(daily, this.taskConfig.weeklyRewards, true)
            .length);
    summary.incomplete =
      summary.remainingTasks +
      summary.unclaimedTasks +
      summary.remainingRewards +
      supplementalIncomplete;
    this.log(
      summary.incomplete
        ? `本轮结束，${summary.incomplete} 个步骤未确认完成；下次重新读取服务器任务列表`
        : "本轮服务器任务补差结束",
      summary.incomplete ? "warning" : "success",
    );
    return summary;
  }
}
