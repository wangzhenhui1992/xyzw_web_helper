import { ref } from "vue";

import { databasePage, persistence } from "../persistence/store.js";
const remembered = new Set();
export const secure =
  window.isSecureContext &&
  (location.protocol === "https:" ||
    ["127.0.0.1", "localhost"].includes(location.hostname));
// The database service checks its HttpOnly cookie on every page load.
export const session = ref(false);
export function disconnect() {
  session.value = false;
  if (databasePage && persistence.connected)
    window.dispatchEvent(new Event("workspace-lock"));
}
export async function api(action, data = {}, closing = false) {
  if (!secure) throw new Error("请通过 HTTPS 或本机 SSH 隧道连接");
  const body = JSON.stringify(data);
  const res = await fetch(`/api/automation/${action}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-XYZW": "1",
    },
    body,
    keepalive: closing && new Blob([body]).size <= 60000,
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(40000),
  });
  if (!res.headers.get("content-type")?.includes("application/json"))
    throw new Error("未检测到托管服务，请使用托管服务提供的页面");
  const payload = await res.json();
  if (!res.ok) {
    if (res.status === 401) disconnect();
    throw Object.assign(new Error(payload.error || "服务请求失败"), {
      status: res.status,
    });
  }
  if (action === "login" || action === "workspace") session.value = true;
  if (action === "status") {
    remembered.clear();
    for (const row of payload.roles) remembered.add(row.id);
  }
  return payload;
}
export function knownRole(id) {
  return remembered.has(id);
}
export async function foreground(id) {
  if (!session.value && !knownRole(id)) return;
  if (!session.value) throw new Error("该角色有托管记录，请先连接后台");
  await api("hold", { id });
}

// Use an explicit allowlist. QR records include credentials the scheduler does not need.
export async function authorizeRole(store, token, startFree = false) {
  if (!secure || !session.value) throw new Error("请先在安全入口验证设备");
  if (!token) throw new Error("请先导入本机角色");
  if (token.wsUrl)
    throw new Error("托管仅支持官方游戏连接，请先核对自定义地址");
  const { id, name, server, roleId } = token;
  const parsed = store.parseBase64Token(token.token);
  const actual = parsed.success ? parsed.data.actualToken : token.token;
  if (
    store.isKeptOnline(id) ||
    store.reconnectState(id) ||
    store.getWebSocketStatus(id) !== "disconnected"
  )
    await store.closeWebSocketConnectionAsync(id);
  const result = await api("authorize", {
    id,
    name,
    server,
    roleId,
    token: actual,
    ...(startFree ? { startFree: true } : {}),
  });
  if (startFree && !result.freeEnabled)
    throw new Error("请在托管计划中核对是否开启定时执行");
}
