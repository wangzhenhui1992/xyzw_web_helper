import { taskLocks } from "@/tasks/unlocks.js";
import {
  getClaimablePointRewards,
  runWithDailyTaskLock,
} from "@/utils/dailyTaskState";
import { createPeriodicActivityTasks } from "@/utils/periodicActivityTasks";
import { createPeriodicResourceTasks } from "@/utils/periodicResourceTasks";
import { loadPeriodicTaskConfig } from "@/utils/periodicTaskConfig";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const weekKey = (now) =>
  Math.floor((now + 8 * 3600000 + 3 * 86400000) / 604800000);

async function claimWeeklyPoints(ctx) {
  const config = await ctx.loadConfig();
  const definitions = Object.values(config?.WeekLimitConf || {});
  if (
    !definitions.length ||
    definitions.some(
      (row) =>
        !Number.isSafeInteger(row?.id) ||
        row.id <= 0 ||
        !Number.isFinite(row.limit) ||
        row.limit < 0,
    ) ||
    new Set(definitions.map((row) => row.id)).size !== definitions.length
  )
    return { status: "deferred", reason: "周积分奖励配置不完整", claimed: 0 };
  let daily = (await ctx.readRole()).dailyTask;
  if (!Number.isFinite(daily?.weekTime) || daily.weekTime <= 0)
    return { status: "deferred", reason: "周积分周期状态不完整", claimed: 0 };
  const weekTime = daily.weekTime;
  const startWeek = weekKey(ctx.now());
  const ids = getClaimablePointRewards(daily, definitions, true);
  let claimed = 0;
  for (const rewardId of ids) {
    if (weekKey(ctx.now()) !== startWeek)
      return {
        status: "deferred",
        reason: "周周期已切换，请重新检查",
        claimed,
      };
    try {
      if (
        !getClaimablePointRewards(daily, definitions, true).includes(rewardId)
      )
        continue;
      await ctx.write("task_claimweekreward", { rewardId });
      daily = (await ctx.readRole()).dailyTask;
    } catch (error) {
      if (error.interrupted) {
        error.claimed = claimed;
        throw error;
      }
      return { status: "deferred", reason: error.message, claimed };
    }
    if (
      weekKey(ctx.now()) !== startWeek ||
      daily?.weekTime !== weekTime ||
      daily?.weekReward?.[rewardId] !== true
    )
      return {
        status: "deferred",
        reason: "周积分奖励领取后状态未确认",
        claimed,
      };
    claimed += 1;
  }
  return {
    status: claimed ? "completed" : "skipped",
    reason: claimed
      ? `已回读确认 ${claimed} 档周积分奖励`
      : "暂无可领取周积分奖励",
    claimed,
  };
}

const taskDefinitions = [
  {
    id: "weekly-points",
    name: "周积分奖励",
    group: "weekly",
    run: claimWeeklyPoints,
  },
  ...createPeriodicResourceTasks(),
  ...createPeriodicActivityTasks(),
];

export const periodicTasks = Object.freeze(
  taskDefinitions.map(({ id, name, group }) =>
    Object.freeze({ id, name, group }),
  ),
);

/** Explicit-account execution; callers own connections and scheduling. */
export class PeriodicTaskRunner {
  constructor(tokenStore, options = {}) {
    this.tokenStore = tokenStore;
    this.commandDelay = options.commandDelay ?? 500;
    this.loadConfig = options.loadConfig ?? loadPeriodicTaskConfig;
    this.now = options.now;
    this.sleep = options.sleep ?? sleep;
  }

  async run(tokenId, callbacks = {}, options = {}) {
    if (!tokenId) throw new Error("周期任务需要明确的账号 ID");
    if (options.group !== undefined && options.taskIds !== undefined)
      throw new Error("请指定任务分组或任务列表其中一种");
    if (
      options.group !== undefined &&
      !periodicTasks.some((task) => task.group === options.group)
    )
      throw new Error("未知周期任务分组");
    if (
      options.taskIds !== undefined &&
      (!Array.isArray(options.taskIds) ||
        options.taskIds.some(
          (id) => !periodicTasks.some((task) => task.id === id),
        ))
    )
      throw new Error("未知周期任务 ID");
    const selected = taskDefinitions.filter(
      (task) =>
        (!options.group || task.group === options.group) &&
        (!options.taskIds || options.taskIds.includes(task.id)),
    );
    return runWithDailyTaskLock(tokenId, async () => {
      const summary = {
        tokenId,
        completed: 0,
        skipped: 0,
        deferred: 0,
        failed: 0,
        stopped: false,
        incomplete: 0,
        results: [],
      };
      const log = (message, type = "info") =>
        callbacks.onLog?.({
          time: new Date().toLocaleTimeString(),
          message,
          type,
        });
      const shouldStop = () => Boolean(callbacks.shouldStop?.());
      let configPromise;
      let lastCommand = null;
      let lastRoleRead = null;
      const client = this.tokenStore.wsConnections?.[tokenId]?.client;
      const socket = client?.socket;
      let serverClock;
      let clockReadAt;
      const assertSession = () => {
        if (this.tokenStore.getWebSocketStatus(tokenId) !== "connected")
          throw new Error("账号连接已断开，等待重新连接后确认");
        if (
          client !== this.tokenStore.wsConnections?.[tokenId]?.client ||
          socket !== client?.socket
        )
          throw new Error("账号连接会话已变化，请重新读取状态后执行");
      };
      let initialRole;
      const send = async (cmd, params, write, guard) => {
        const delay = Math.max(
          0,
          lastCommand === null
            ? 0
            : this.commandDelay - (Date.now() - lastCommand),
          cmd === "role_getroleinfo" && lastRoleRead !== null
            ? 1000 - (Date.now() - lastRoleRead)
            : 0,
        );
        if (delay > 0) await this.sleep(delay);
        if (write && shouldStop()) {
          const error = new Error("周期任务已停止，未发送后续领取请求");
          error.interrupted = true;
          throw error;
        }
        assertSession();
        guard?.();
        initialRole = null;
        const previousServerTime = client?.serverTime;
        lastCommand = Date.now();
        if (cmd === "role_getroleinfo") lastRoleRead = lastCommand;
        const response = await this.tokenStore.sendMessageWithPromise(
          tokenId,
          cmd,
          params,
          8000,
        );
        assertSession();
        if (
          Number.isFinite(client?.serverTime) &&
          client.serverTime > 0 &&
          client.serverTime !== previousServerTime
        ) {
          serverClock = client.serverTime;
          clockReadAt = Date.now();
        }
        return response?.body ?? response;
      };
      const ctx = {
        tokenId,
        read: (cmd, params = {}) => send(cmd, params, false),
        write: (cmd, params = {}, guard) => send(cmd, params, true, guard),
        readRole: async () => {
          if (initialRole) {
            const role = initialRole;
            initialRole = null;
            return role;
          }
          const body = await send("role_getroleinfo", {}, false);
          if (!body?.role || typeof body.role !== "object")
            throw new Error("服务器未返回角色状态");
          return body.role;
        },
        loadConfig: () =>
          (configPromise ??= Promise.resolve().then(() => this.loadConfig())),
        now: () => {
          if (this.now) return this.now();
          if (!serverClock) throw new Error("服务器时间未同步，周期状态待确认");
          return serverClock + Date.now() - clockReadAt;
        },
        log,
      };
      let initialError;
      let locks;
      if (selected.length && !shouldStop()) {
        try {
          initialRole = await ctx.readRole();
          ctx.now();
          locks = taskLocks(initialRole, await ctx.loadConfig());
          assertSession();
        } catch (error) {
          initialError = error;
        }
      }
      callbacks.onProgress?.(0);
      for (const task of selected) {
        let result;
        if (shouldStop()) {
          summary.stopped = true;
          result = {
            status: "deferred",
            reason: "已停止，任务未执行",
            claimed: 0,
          };
        } else {
          log(`开始${task.name}`);
          try {
            if (initialError) throw initialError;
            const reason = locks[task.id];
            result = reason
              ? { status: "skipped", locked: true, reason, claimed: 0 }
              : await task.run(ctx);
            if (
              !result ||
              !["completed", "skipped", "deferred", "failed"].includes(
                result.status,
              )
            )
              throw new Error("任务未返回有效执行结果");
          } catch (error) {
            if (error.interrupted) summary.stopped = true;
            result = {
              status: "deferred",
              reason: error.message,
              claimed: error.claimed ?? 0,
            };
          }
        }
        const row = {
          id: task.id,
          name: task.name,
          group: task.group,
          ...result,
        };
        summary.results.push(row);
        summary[row.status] += 1;
        log(
          `${row.name}: ${row.reason}`,
          ["failed", "deferred"].includes(row.status) ? "warning" : "info",
        );
        callbacks.onTaskResult?.(row);
        callbacks.onProgress?.(
          Math.round((summary.results.length / selected.length) * 100),
        );
      }
      summary.stopped ||= shouldStop();
      summary.incomplete = summary.failed + summary.deferred;
      if (!selected.length) callbacks.onProgress?.(100);
      return summary;
    });
  }
}
