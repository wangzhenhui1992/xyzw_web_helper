import { inject } from "vue";
import { useTokenStore } from "@/stores/tokenStore";
import { knownRole } from "@/tasks/api";
import { gameDay, gameTime } from "@/tasks/plan";

export function useRoleOnline() {
  const store = useTokenStore();
  const backend = inject("automation", null);
  const managed = (id) => backend?.state.value.roles.find((r) => r.id === id);
  function connection(id) {
    const status = store.getWebSocketStatus(id);
    if (status === "connected" || status === "connecting")
      return {
        local: true,
        state:
          status === "connected" &&
          (!store.isKeptOnline(id) || store.wsConnections[id]?.verified)
            ? "online"
            : "connecting",
      };
    const retry = store.reconnectState(id);
    if (retry)
      return {
        local: true,
        state: retry.cooldown ? "cooldown" : "waiting",
        failures: retry.attempt - 1,
        retryAt: retry.retryAt,
      };
    const role = managed(id);
    if (role && backend.unreachable.value) return { state: "unknown" };
    if (role) return role.connection || { state: "paused" };
    if (knownRole(id)) return { state: "locked" };
    return { local: true, state: "offline" };
  }
  function label(id, now = Date.now()) {
    const c = connection(id);
    if (c.renewing) return "正在自动续期";
    if (c.retryAt) {
      const time =
        (gameDay(c.retryAt) === gameDay(now) ? "" : "明天 ") +
        gameTime(c.retryAt).slice(11, 19);
      return c.state === "cooldown"
        ? `5 次失败 · ${time} 再试`
        : `${time} 重连 · ${c.failures + 1}/5`;
    }
    if (c.state === "connecting")
      return c.attempt ? `正在重连 · ${c.attempt}/5` : "正在连接";
    if (c.local)
      return c.state === "online"
        ? store.isKeptOnline(id)
          ? "本机常驻"
          : "本机在线"
        : "本机离线";
    return (
      {
        online: "托管在线",
        offline: "等待连接",
        held: "前台占用",
        paused: "托管暂停",
        unknown: "托管状态未知",
        locked: "请连接后台",
      }[c.state] || ""
    );
  }
  return { backend, managed, connection, label };
}
