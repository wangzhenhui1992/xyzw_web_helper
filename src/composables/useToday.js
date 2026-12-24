import { useMessage } from "naive-ui";
import { computed, inject, onUnmounted, ref } from "vue";
import { useRoleOnline } from "@/composables/useRoleOnline";
import { appStorage } from "@/persistence/store";
import { useTokenStore } from "@/stores/tokenStore";
import { api, authorizeRole, knownRole, roleProof, session } from "@/tasks/api";
import { gameConfig } from "@/tasks/config.js";
import { canRunCycle, taskReview } from "@/tasks/cycleProgress";
import { cacheKey, localCache } from "@/tasks/foreground";
import {
  allowed,
  clock,
  defaults,
  eventIds,
  extras,
  gameDay,
  goals,
  isSync,
  participation,
  weekStart,
} from "@/tasks/plan.js";
import { reviewRun, runSummary } from "@/tasks/results.js";
import { currentStep, runPlan, TaskError, taskFailure } from "@/tasks/run.js";

import { readReceipts } from "@/utils/batch/receipts";
import { runWithDailyTaskLock } from "@/utils/dailyTaskState.js";
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// The server owns the schedule. Display its dates in the game timezone, even
// when the browser uses another zone or a role is waiting to reconnect.
const taskNames = new Map([...goals, ...extras].map((t) => [t.id, t.name]));
function roleSchedule(row, now) {
  if (!row.managed || !row.plan?.enabled) return null;
  if (row.scheduleError)
    return { label: "排程异常", title: row.scheduleError, byTask: {} };
  const entries = Object.entries(row.upcoming ?? {})
    .filter(
      ([id, at]) =>
        taskNames.has(id) &&
        allowed(row.plan, id) &&
        Number.isSafeInteger(at) &&
        at > 0 &&
        at <= now + 8 * 86400000,
    )
    .sort((a, b) => a[1] - b[1]);
  if (!entries.length)
    return {
      label: "等待排程",
      title: "未来 8 天暂无安排，等待官方赛程或后台排程",
      byTask: {},
    };
  const format = (at) => {
    const day = gameDay(at);
    if (at <= now) return `已到时 ${clock(at)}`;
    if (day === gameDay(now)) return clock(at);
    return `${day === gameDay(now + 86400000) ? "明天" : day.slice(5)} ${clock(at)}`;
  };
  const first = entries[0][1];
  const names = entries
    .filter(([, at]) => at === first)
    .map(([id]) =>
      row.locks[id]
        ? `${taskNames.get(id)}（未解锁 · ${row.locks[id]}）`
        : taskNames.get(id),
    );
  const label = format(first);
  return {
    label,
    title: `下次检查 · 北京时间 ${label} · ${names.join("、")}`,
    byTask: Object.fromEntries(entries.map(([id, at]) => [id, format(at)])),
  };
}
function roleStatus(
  row,
  { waiting, busy, blocked, issue, action, last, unclaimed, done, total, view },
) {
  if (waiting)
    return row.connection.state === "cooldown" ? "重连冷却" : "等待重连";
  if (row.connection?.state === "connecting") return "连接中";
  if (busy) return last?.status === "running" ? "执行中" : "排队中";
  if (blocked) return "请连接后台";
  if (row.held) return "前台使用中";
  if (row.needsSync) return "请先同步";
  if (row.scheduleError) return "排程异常";
  if (action) return "需处理";
  if (issue) return "待确认";
  if (unclaimed) return "待领取";
  if (view && !total) return "待解锁";
  if (total && done === total) return "日常达标";
  return view ? "未完成" : "未同步";
}
export const goalState = (row, goal) =>
  row.view?.states?.find((t) => t.condition === goal.condition);
export function useToday() {
  const store = useTokenStore();
  const online = useRoleOnline();
  const message = useMessage();
  const { state, refresh, unreachable, connect, todayContext, lastRefresh } =
    inject("automation");
  const now = ref(Date.now());
  const day = computed(() => gameDay(now.value));
  const timer = setInterval(() => {
    now.value = Date.now();
  }, 5000);
  const local = ref(
    localCache()
      .filter((r) => r.start >= weekStart(now.value))
      .map((r) =>
        r.status === "running"
          ? { ...r, status: "failed", note: "网页已关闭，请重新同步" }
          : r,
      ),
  );
  const pending = ref(new Set());
  let disposed = false;
  onUnmounted(() => {
    disposed = true;
    clearInterval(timer);
    pending.value.clear();
  });
  const receipts = readReceipts();
  const runs = computed(() =>
    [...local.value, ...receipts, ...state.value.runs]
      .filter((r) => r.day === day.value)
      .sort((a, b) => b.start - a.start),
  );
  const rows = computed(() => {
    const list = new Map(
      store.gameTokens.map((t) => [
        t.id,
        {
          id: t.id,
          name: t.name,
          server: t.server,
          gameId: t.roleId,
          local: true,
        },
      ]),
    );
    for (const remote of state.value.roles)
      list.set(remote.id, { ...list.get(remote.id), ...remote, managed: true });
    return [...list.values()].map((row) => {
      const id = row.id;
      const history = runs.value.filter((r) => r.id === id);
      const last = history.length ? reviewRun(history[0]) : null;
      const view = row.managed
        ? row.view?.day === day.value
          ? row.view
          : null
        : history.find((r) => r.view)?.view;
      const weekView =
        view ||
        (row.managed
          ? row.weekView
          : local.value.find((r) => r.id === id && r.view)?.view);
      const locks = view?.locks ?? row.locks ?? {};
      const openGoals = goals.filter((g) => !locks[g.id]);
      const total = openGoals.length;
      const states = openGoals.map((goal) => goalState({ view }, goal)?.status);
      const done = states.filter(
        (status) => status === "claimed" || status === "claimable",
      ).length;
      const freshWeek =
        weekView?.updated >= weekStart(now.value) ? weekView : null;
      const busy =
        row.busy ||
        pending.value.has(id) ||
        todayContext.value.submitting?.includes(id);
      const review = taskReview(
        { history, view, weekView: freshWeek, locks, busy },
        now.value,
      );
      const round = history.find(
        (r) =>
          r.mode === "camp-attack" &&
          r.kind === "local" &&
          r.results?.["camp-attack"]?.at,
      )?.results["camp-attack"];
      if (
        round &&
        !locks["camp-attack"] &&
        round.at > (review.passes["camp-attack"]?.at ?? 0) &&
        (!round.until || round.until > now.value)
      )
        review.passes["camp-attack"] = round;
      const action = Object.keys(review.actions).length > 0;
      const issue =
        !!row.needsSync ||
        !!row.scheduleError ||
        action ||
        Object.keys(review.issues).length > 0;
      const unclaimed =
        (locks.points
          ? 0
          : states.filter((status) => status === "claimable").length +
            (view?.daily?.unclaimed?.length ?? 0)) +
        (locks["weekly-points"]
          ? 0
          : (freshWeek?.weekly?.unclaimed?.length ?? 0)) +
        ["tower-rewards", "pass-weekly", ...eventIds].filter(
          (id) => review.passes[id]?.status === "claimable",
        ).length;
      const connection = online.connection(id);
      const waiting = Boolean(connection.retryAt);
      const blocked =
        waiting ||
        connection.state === "connecting" ||
        (session.value && (!lastRefresh.value || unreachable.value)) ||
        (!row.managed && knownRole(id));
      const label = roleStatus(
        { ...row, connection },
        {
          waiting,
          busy,
          blocked,
          issue,
          action,
          last,
          unclaimed,
          done,
          total,
          view,
        },
      );
      return {
        ...row,
        view,
        levelId: view?.levelId ?? row.levelId,
        level: view?.level ?? row.level,
        connection,
        connectionLabel: online.label(id, now.value),
        waiting,
        weekView: freshWeek,
        done,
        total,
        locks,
        unclaimed,
        ...review,
        last,
        busy,
        blocked,
        issue,
        label,
        plan: row.plan ?? defaults(),
        schedule: roleSchedule({ ...row, locks }, now.value),
      };
    });
  });
  function save() {
    try {
      appStorage.setItem(cacheKey, JSON.stringify(local.value.slice(0, 250)));
    } catch {
      message.warning("执行记录保存失败");
    }
  }
  async function manual(row, mode) {
    const id = row.id;
    const token = store.gameTokens.find((t) => t.id === id);
    if (
      !token ||
      token.roleId !== row.gameId ||
      knownRole(id) ||
      (session.value && (!lastRefresh.value || unreachable.value))
    )
      throw new TaskError("请连接后台核对角色");
    let owned = false;
    const check = () => {
      if (!pending.value.has(id) || disposed)
        throw new TaskError("手动执行已停止");
    };
    local.value.unshift({
      id,
      mode,
      day: day.value,
      kind: "local",
      start: Date.now(),
      status: "running",
      note: "正在连接游戏",
      results: {},
    });
    const log = local.value[0];
    let client;
    try {
      const { raw, battleVersion } = await gameConfig();
      check();
      if (store.reconnectState(id)) throw new TaskError("角色正在等待重连");
      owned = store.getWebSocketStatus(id) !== "connected";
      if (owned) {
        if (store.getWebSocketStatus(id) === "connecting")
          throw new TaskError("已有连接正在建立，请稍后重试");
        client = await store.createWebSocketConnection(
          id,
          token.token,
          token.wsUrl,
        );
        if (!client) throw new TaskError("连接不可用，请检查其他标签页");
        for (
          let i = 0;
          i < 75 && store.getWebSocketStatus(id) === "connecting";
          i++
        ) {
          await delay(200);
          check();
        }
      } else client = store.getWebSocketClient(id);
      await runWithDailyTaskLock(id, () =>
        runPlan({
          roleId: token.roleId,
          // An explicit, confirmed local action never changes scheduled permissions.
          plan: ["camp-attack", "apex-guess"].includes(mode)
            ? { ...defaults(), tasks: [mode] }
            : defaults(),
          mode,
          config: raw,
          previous: row.weekView,
          check,
          session: {
            lastRoleAt: client?.lastRoleAt,
            battleVersion: battleVersion || store.getBattleVersion(id),
            send: async (cmd, args) => {
              if (
                !client ||
                client !== store.getWebSocketClient(id) ||
                store.getWebSocketStatus(id) !== "connected"
              )
                throw new TaskError("游戏连接已断开，请重新同步");
              return store.sendMessageWithPromise(id, cmd, args, 15000);
            },
          },
          report: (view, results) => {
            log.view = view;
            log.results = { ...results };
            log.note = currentStep(results) || "已回读进度";
            save();
          },
        }),
      );
      Object.assign(log, runSummary(mode, log.results));
    } catch (e) {
      log.status = pending.value.has(id) ? "failed" : "stopped";
      log.note = taskFailure(e);
      if (!disposed) message.error(`${row.name} · ${log.note}`);
    } finally {
      if (
        owned &&
        client &&
        !store.isKeptOnline(id) &&
        store.getWebSocketClient(id) === client
      )
        await store.closeWebSocketConnectionAsync(id);
      log.end = Date.now();
      save();
    }
  }
  const localPending = ref(new Map());
  const manualPending = computed(() =>
    Array.from(localPending.value.values()).join("、"),
  );
  async function run(list, mode, once = false) {
    // A role may be refreshed or revoked while the confirmation is open.
    // Require a new confirmation if an action can spend or compete that could not before.
    const sameConsent = (old, row) =>
      isSync(mode) ||
      (JSON.stringify(old.plan) === JSON.stringify(row.plan) &&
        ![...participation, "4", "7", "12"].some(
          (id) =>
            (mode === "all" || mode === id) &&
            old.locks[id] &&
            canRunCycle(row, id),
        ));
    const chosen = list
      .map((old) =>
        rows.value.find(
          (r) =>
            r.id === old.id &&
            !!r.managed === !!old.managed &&
            r.gameId === old.gameId &&
            r.revision === old.revision &&
            sameConsent(old, r),
        ),
      )
      .filter(
        (r) =>
          r &&
          !r.busy &&
          !r.blocked &&
          !r.held &&
          !pending.value.has(r.id) &&
          (!r.needsSync || mode === "overview-sync") &&
          (canRunCycle(r, mode) ||
            (once &&
              r.managed &&
              mode === "camp-attack" &&
              !r.locks[mode] &&
              r.revision)),
      );
    if (!chosen.length)
      return message.warning("没有可执行的角色，请检查解锁条件、计划和连接");
    for (const row of chosen) pending.value.add(row.id);
    const remote = chosen.filter((r) => r.managed);
    const localRows = chosen.filter((r) => !r.managed);
    for (const row of localRows)
      localPending.value.set(
        row.id,
        [row.name, row.server].filter(Boolean).join(" · "),
      );
    const ctx = todayContext.value;
    if (chosen.length !== list.length)
      message.warning("部分角色状态已变化，已跳过。请重新核对范围和授权。");
    if (remote.length) {
      const ids = remote.map((r) => r.id);
      ctx.submitting = [...(ctx.submitting ?? []), ...ids];
      const flags = once ? { once: true } : {};
      try {
        // A single submission survives route changes. Older status endpoints
        // only support individual requests; dispatch all before yielding.
        let results;
        if (remote.length > 1 && remote.every((r) => r.revision != null)) {
          ({ results } = await api(
            "run-batch",
            { mode, roles: remote.map(roleProof), ...flags },
            true,
          ));
        } else {
          results = await Promise.all(
            remote.map(async (row) => {
              try {
                await api("run", { ...roleProof(row), mode, ...flags }, true);
                return { id: row.id, ok: true };
              } catch (e) {
                return {
                  id: row.id,
                  ok: false,
                  error: e.status ? e.message : "接收结果未知，请核实执行记录",
                };
              }
            }),
          );
        }
        const accepted = results.filter((item) => item.ok).length;
        if (accepted) message.success(`后台已接收 ${accepted} 个角色`);
        const failures = results.filter((item) => !item.ok);
        if (failures.length)
          message.warning(
            failures
              .map(
                (item) =>
                  `${remote.find((r) => r.id === item.id)?.name ?? "角色"} · ${
                    item.error
                  }`,
              )
              .join("，"),
          );
      } catch {
        message.warning("批次接收结果未知，请先查看执行记录，避免重复提交");
      } finally {
        await refresh();
        ctx.submitting = ctx.submitting.filter((id) => !ids.includes(id));
        for (const id of ids) pending.value.delete(id);
      }
    }
    for (const row of localRows) {
      try {
        if (disposed || !pending.value.has(row.id)) continue;
        await manual(row, mode);
      } catch (e) {
        message.error(`${row.name} · ${e.message}`);
      } finally {
        localPending.value.delete(row.id);
        pending.value.delete(row.id);
      }
    }
  }
  async function stop(row) {
    if (row.managed) await api("stop", { id: row.id });
    pending.value.delete(row.id);
    await refresh();
  }
  async function authorize(row, startFree = false) {
    if (!session.value) return connect();
    await authorizeRole(
      store,
      store.gameTokens.find((t) => t.id === row.id),
      startFree,
    );
    await refresh();
    message.success(
      startFree
        ? "已开启全天在线，后台将按玩法自动执行免费任务和领奖"
        : "角色已授权，自动执行已暂停",
    );
  }
  return {
    rows,
    runs: computed(() => runs.value.map(reviewRun)),
    batches: computed(() => state.value.batches ?? []),
    todayContext,
    lastRefresh,
    manualPending,
    now,
    day,
    unreachable,
    run,
    stop,
    authorize,
    refresh,
    connect,
  };
}
