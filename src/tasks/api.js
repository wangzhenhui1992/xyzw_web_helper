import { ref } from "vue";

import { databasePage, persistence } from "../persistence/store.js";
const remembered = new Set();
let statusRequest = 0;
let rebindTimer;
let mfaVersion = 0;
export const httpSite =
  databasePage &&
  location.protocol === "http:" &&
  !!document.querySelector('meta[name="xyzw-http"][content="allowlist"]');
export const loginAvailable =
  databasePage && (httpSite || window.isSecureContext);
export const account = ref(null);
export const loginNotice = ref(null);
let noticeVersion = 0;
export async function acknowledgeLoginNotice(lockedAt) {
  const result = await api("login-notice-read", { lockedAt });
  // A poll that began before this acknowledgement can still return unread.
  if (loginNotice.value?.lockedAt === lockedAt) {
    noticeVersion++;
    loginNotice.value = result.loginNotice;
  }
}
export function accountHeaders() {
  return {
    "X-XYZW": "1",
    ...(account.value ? { "X-XYZW-Account": String(account.value.id) } : {}),
  };
}
// The database service checks its HttpOnly cookie on every page load.
export const session = ref(false);
export function updateMfa(state) {
  mfaVersion++;
  clearTimeout(rebindTimer);
  account.value.mfa = state;
  const mfa = account.value.mfa;
  if (mfa?.canRebind)
    rebindTimer = setTimeout(
      () => (mfa.canRebind = false),
      mfa.rebindSeconds * 1000,
    );
}
export function disconnect() {
  clearTimeout(rebindTimer);
  noticeVersion++;
  loginNotice.value = null;
  session.value = false;
  if (databasePage && persistence.connected)
    window.dispatchEvent(new Event("workspace-lock"));
}
export async function api(action, data = {}, closing = false) {
  if (!loginAvailable) throw new Error("请打开已配置的登录入口");
  const version = noticeVersion;
  const mfaAtStart = mfaVersion;
  const request = action === "status" ? ++statusRequest : null;
  const body = JSON.stringify(data);
  const res = await fetch(`/api/automation/${action}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...accountHeaders(),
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
    if (res.status === 401 && action !== "login") disconnect();
    throw Object.assign(new Error(payload.error || "服务请求失败"), {
      status: res.status,
      sessionExpired: payload.sessionExpired,
      lockedUntil: payload.lockedUntil,
      retryAfter: payload.retryAfter,
    });
  }
  if (action === "workspace") {
    if (!payload.user?.id || !Array.isArray(payload.records))
      throw new Error("未能获取当前用户资料");
    if (account.value && payload.user.id !== account.value.id)
      throw new Error("账号已切换，请刷新页面");
    noticeVersion++;
    loginNotice.value = payload.loginNotice ?? null;
    account.value = payload.user;
    updateMfa(payload.user.mfa);
    session.value = true;
  }
  if (request === statusRequest) {
    if (version === noticeVersion && session.value && "loginNotice" in payload)
      loginNotice.value = payload.loginNotice;
    if (
      session.value &&
      account.value &&
      payload.mfa &&
      mfaAtStart === mfaVersion &&
      account.value.mfa?.enabled !== payload.mfa.enabled
    )
      updateMfa(payload.mfa);
    remembered.clear();
    for (const row of payload.roles) remembered.add(row.id);
  }
  return payload;
}
export function knownRole(id) {
  return remembered.has(id);
}
// A page owns its foreground sessions. A duplicated tab must never be able
// to release this page's lease (sessionStorage can be cloned by window.open).
const makeOwner = () =>
  Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
const owner = makeOwner();

// A frame owns a separate lease. Late releases cannot unlock its successor.
export function gameLease(role) {
  const frame = makeOwner();
  const id = role.id;
  const game = { from: owner, gameId: role.roleId };
  return {
    async hold(renew) {
      if (!databasePage) return;
      if (!session.value) throw new Error("请先登录账号");
      const reply = await api("hold", { id, owner: frame, game, renew });
      if (!reply.window) throw new Error("托管服务需更新，游戏窗口未启动");
    },
    async release(uncertain) {
      if (databasePage && session.value)
        await api("release", { id, owner: frame, uncertain }, true);
    },
  };
}
export function roleProof(row) {
  return row.revision == null
    ? { id: row.id }
    : { id: row.id, gameId: row.gameId, revision: row.revision };
}
export async function releaseForeground(id, uncertain = false) {
  return api("release", { id, owner, uncertain });
}
export async function foreground(id, renew = false) {
  if (!session.value && !knownRole(id)) return;
  if (!session.value) throw new Error("该角色有托管记录，请先登录账号");
  await api("hold", { id, owner, renew });
}

// Use an explicit allowlist. QR records include credentials the scheduler does not need.
export async function authorizeRole(
  store,
  token,
  startFree = false,
  newOnly = false,
  full = false,
) {
  if (!loginAvailable || !session.value) throw new Error("请先登录账号");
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
    ...(newOnly ? { newOnly: true } : {}),
  });
  if (startFree && !result.freeEnabled)
    throw new Error("请在托管计划中核对是否开启定时执行");
  return full ? result : result.gameId;
}
