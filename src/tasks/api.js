import { ref } from "vue";

const storageKey = "xyzw-admin-session";
const remembered = "xyzw-managed-ids";
export const session = ref(sessionStorage.getItem(storageKey) === "connected");
export const secure =
  window.isSecureContext &&
  (location.protocol === "https:" ||
    ["127.0.0.1", "localhost"].includes(location.hostname));
export function disconnect() {
  sessionStorage.removeItem(storageKey);
  session.value = false;
}
export async function api(action, data = {}) {
  if (!secure) throw new Error("请通过 HTTPS 或本机 SSH 隧道连接");
  const res = await fetch(`/api/automation/${action}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-XYZW": "1",
    },
    body: JSON.stringify(data),
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(40000),
  });
  if (!res.headers.get("content-type")?.includes("application/json"))
    throw new Error("未检测到托管服务，请使用托管服务提供的页面");
  const payload = await res.json();
  if (!res.ok) {
    if (res.status === 401) disconnect();
    throw new Error(payload.error || "服务请求失败");
  }
  if (action === "login") {
    sessionStorage.setItem(storageKey, "connected");
    session.value = true;
  }
  if (action === "status")
    localStorage.setItem(
      remembered,
      JSON.stringify(payload.roles.map((r) => r.id)),
    );
  return payload;
}
export function knownRole(id) {
  try {
    return JSON.parse(localStorage.getItem(remembered) || "[]").includes(id);
  } catch {
    return false;
  }
}
export async function foreground(id) {
  if (!session.value && !knownRole(id)) return;
  if (!session.value) throw new Error("该角色有托管记录，请先连接后台");
  await api("hold", { id });
}
