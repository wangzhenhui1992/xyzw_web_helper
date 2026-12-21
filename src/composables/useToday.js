import { useMessage } from "naive-ui";
import { computed, inject, onUnmounted, ref } from "vue";
import { useTokenStore } from "@/stores/tokenStore";
import { api, knownRole, session } from "@/tasks/api";
import { gameConfig } from "@/tasks/config.js";
import {
  defaults,
  gameDay,
  gameTime,
  goals,
  isSync,
  participation,
  weekStart,
} from "@/tasks/plan.js";
import { runPlan, TaskError } from "@/tasks/run.js";
import { runWithDailyTaskLock } from "@/utils/dailyTaskState.js";

const cacheKey = "xyzw:local-task-report:v1";
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const labels = {
  running: "执行中",
  queued: "排队中",
  failed: "异常",
  partial: "待确认",
  stopped: "已停止",
  done: "已核对",
};
const localCache = () => {
  try {
    return JSON.parse(localStorage.getItem(cacheKey)) || [];
  } catch {
    return [];
  }
};
function roleStatus(
  row,
  { waiting, busy, blocked, issue, last, unclaimed, done, view },
) {
  if (waiting)
    return row.connection.state === "cooldown" ? "重连冷却" : "等待重连";
  if (row.connection?.state === "connecting") return "连接中";
  if (busy) return last?.status === "running" ? "执行中" : "排队中";
  if (blocked) return "请连接后台";
  if (row.held) return "前台使用中";
  if (issue) return labels[last.status];
  if (unclaimed) return "待领取";
  if (done === 10) return "已达标";
  return view ? "未完成" : "未同步";
}
function connectionLabel(connection, now) {
  if (!connection) return "";
  if (connection.retryAt) {
    const retry = connection.retryAt;
    const time =
      (gameDay(retry) === gameDay(now) ? "" : "明天 ") +
      gameTime(retry).slice(11, 19);
    return connection.state === "cooldown"
      ? `5 次失败 · ${time} 再试`
      : `${time} 重连 · ${connection.failures + 1}/5`;
  }
  if (connection.state === "connecting")
    return connection.attempt
      ? `正在重连 · ${connection.attempt}/5`
      : "正在连接";
  return (
    { online: "托管在线", offline: "等待连接", paused: "今日未安排" }[
      connection.state
    ] ?? ""
  );
}
export const goalState = (row, goal) =>
  row.view?.states.find((t) => t.condition === goal.condition);
export function useToday() {
  const store = useTokenStore();
  const message = useMessage();
  const { state, refresh, unreachable, connect } = inject("automation");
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
  const runs = computed(() =>
    [...local.value, ...state.value.runs]
      .filter((r) => r.day === day.value)
      .sort((a, b) => b.start - a.start),
  );
  const rows = computed(() => {
    const list = new Map(
      store.gameTokens.map((t) => [
        t.id,
        { id: t.id, name: t.name, server: t.server, local: true },
      ]),
    );
    for (const remote of state.value.roles)
      list.set(remote.id, { ...list.get(remote.id), ...remote, managed: true });
    return [...list.values()].map((row) => {
      const id = row.id;
      const history = runs.value.filter((r) => r.id === id);
      const last = history[0];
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
      const done = goals.filter((goal) =>
        ["claimable", "claimed"].includes(goalState({ view }, goal)?.status),
      ).length;
      const unclaimed =
        (view?.states.filter((t) => t.status === "claimable").length ?? 0) +
        (view?.daily?.unclaimed.length ?? 0) +
        (view?.weekly?.unclaimed.length ?? 0);
      const busy = row.busy || pending.value.has(id);
      const issue = ["failed", "partial"].includes(last?.status);
      const waiting = Boolean(row.connection?.retryAt);
      const blocked = waiting || (!row.managed && knownRole(id));
      const label = roleStatus(row, {
        waiting,
        busy,
        blocked,
        issue,
        last,
        unclaimed,
        done,
        view,
      });
      return {
        ...row,
        view,
        connectionLabel:
          row.plan?.enabled || waiting
            ? connectionLabel(row.connection, now.value)
            : "",
        waiting,
        weekView: weekView?.updated >= weekStart(now.value) ? weekView : null,
        done,
        unclaimed,
        history,
        last,
        busy,
        blocked,
        issue,
        label,
        plan: row.plan ?? defaults(),
      };
    });
  });
  function save() {
    try {
      localStorage.setItem(cacheKey, JSON.stringify(local.value.slice(0, 250)));
    } catch {
      message.warning("本机记录保存失败");
    }
  }
  async function manual(row, mode) {
    const id = row.id;
    const token = store.gameTokens.find((t) => t.id === id);
    if (!token || knownRole(id)) throw new TaskError("请连接后台核对角色");
    const owned = store.getWebSocketStatus(id) !== "connected";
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
          plan: participation.includes(mode)
            ? { ...defaults(), tasks: [mode] }
            : defaults(),
          mode,
          config: raw,
          previous: row.weekView,
          check,
          session: {
            battleVersion: battleVersion || store.getBattleVersion(),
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
            save();
          },
        }),
      );
      log.status = Object.values(log.results).some((t) =>
        ["sent", "deferred"].includes(t.status),
      )
        ? "partial"
        : "done";
      log.note = isSync(mode) ? "进度已同步" : "本轮核对结束";
    } catch (e) {
      log.status = pending.value.has(id) ? "failed" : "stopped";
      log.note =
        e instanceof TaskError
          ? e.message
          : "操作中断，请检查游戏连接并重新同步";
      if (!disposed) message.error(`${row.name} · ${log.note}`);
    } finally {
      if (owned && client && store.getWebSocketClient(id) === client)
        await store.closeWebSocketConnectionAsync(id);
      save();
    }
  }
  async function run(list, mode) {
    const chosen = list.filter(
      (r) => !r.busy && !r.blocked && !r.held && !pending.value.has(r.id),
    );
    if (!chosen.length)
      return message.warning("没有可执行的角色，请检查前台占用和后台连接");
    for (const row of chosen) pending.value.add(row.id);
    let queued = 0;
    for (const row of chosen.toSorted(
      (a, b) => Number(!!b.managed) - Number(!!a.managed),
    )) {
      if (disposed || !pending.value.has(row.id)) continue;
      try {
        if (row.managed) {
          await api("run", { id: row.id, mode });
          queued++;
        } else await manual(row, mode);
      } catch (e) {
        message.error(`${row.name} · ${e.message}`);
      } finally {
        pending.value.delete(row.id);
      }
    }
    if (queued) {
      message.success(`后台已接收 ${queued} 个角色`);
      await refresh();
    }
  }
  async function stop(row) {
    if (row.managed) await api("stop", { id: row.id });
    pending.value.delete(row.id);
    await refresh();
  }
  async function authorize(row) {
    if (!session.value) return connect();
    const token = store.gameTokens.find((t) => t.id === row.id);
    if (!token) throw new Error("请先导入本机角色");
    if (token.wsUrl)
      throw new Error("托管仅支持官方游戏连接，请先核对自定义地址");
    const { id, name, server, roleId } = token;
    const parsed = store.parseBase64Token(token.token);
    const actual = parsed.success ? parsed.data.actualToken : token.token;
    if (store.getWebSocketStatus(id) !== "disconnected")
      await store.closeWebSocketConnectionAsync(id);
    await api("authorize", { id, name, server, roleId, token: actual });
    await refresh();
    message.success("已核验角色，请确认计划并开启定时执行");
  }
  return {
    rows,
    runs,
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
