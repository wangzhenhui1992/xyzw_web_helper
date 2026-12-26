<template>
  <slot v-if="ready" />
  <div v-else class="window-message" role="status">
    <span>{{ error || "正在接管角色…" }}</span>
    <button v-if="error" type="button" @click="start">重新接管</button>
  </div>
</template>

<script setup>
import { nextTick, onMounted, onUnmounted, ref } from "vue";
import { useTokenStore } from "@/stores/tokenStore";
import { gameLease } from "@/tasks/api";
import { campUnverified, requireIdle } from "@/tasks/foreground";

const props = defineProps({ id: String });
const emit = defineEmits(["ready"]);
const store = useTokenStore();
const ready = ref(false);
const error = ref("");
let active;
let disposed = false;
let closing = Promise.resolve();

function stop(reason = "") {
  const entry = active;
  if (!entry) return;
  active = undefined;
  clearInterval(entry.timer);
  clearTimeout(entry.deadline);
  ready.value = false;
  error.value = reason;
  // Destroy the iframe before relinquishing the game connection. A pending
  // acquisition will perform its own release when its response arrives.
  if (entry.acquired)
    closing = nextTick()
      .then(() => entry.lease.release(campUnverified(entry.id)))
      .catch(() => {
        if (!disposed) error.value = "交还状态待核对，请稍后重试";
      });
}
async function start() {
  if (disposed || active) return;
  const id = props.id;
  const role = store.gameTokens.find((r) => r.id === id);
  if (!role) {
    error.value = "游戏资料已过期，请返回角色管理重新打开";
    return;
  }
  const entry = { id, lease: gameLease(role) };
  active = entry;
  error.value = "";
  try {
    await closing;
    if (active !== entry) return;
    requireIdle(store, id);
    if (
      store.getWebSocketStatus(id) !== "disconnected" ||
      store.isKeptOnline(id) ||
      store.reconnectState(id)
    ) {
      await store.closeWebSocketConnectionAsync(id);
      if (active !== entry) return;
      if (store.getWebSocketStatus(id) !== "disconnected")
        throw new Error("原连接尚未断开，请稍后再试");
    }
    if (!store.gameTokens.includes(role))
      throw new Error("角色资料已变化，请重新打开游戏");
    const began = Date.now();
    await entry.lease.hold(false);
    entry.acquired = true;
    if (active !== entry) {
      await entry.lease.release(campUnverified(id));
      return;
    }
    protect(entry, began);
    if (active !== entry) return;
    ready.value = true;
    emit("ready");
    entry.timer = setInterval(renew, 30000);
  } catch (e) {
    if (active === entry) stop(e.message || "无法接管角色，请稍后再试");
  }
}
// The server lease lasts 90 seconds. Remove the window before expiry even
// when a renewal is still pending or the tab wakes after a long suspension.
function protect(entry, began) {
  clearTimeout(entry.deadline);
  entry.end = began + 80000;
  const wait = entry.end - Date.now();
  if (wait <= 0) {
    stop("接管已过期，已关闭游戏窗口");
    return;
  }
  entry.deadline = setTimeout(() => {
    if (active === entry) stop("接管已过期，已关闭游戏窗口");
  }, wait);
}
async function renew() {
  const entry = active;
  if (!entry?.acquired) return;
  const began = Date.now();
  if (began >= entry.end) {
    stop("接管已过期，已关闭游戏窗口");
    return;
  }
  if (entry.renewing) return;
  entry.renewing = true;
  try {
    await entry.lease.hold(true);
    if (active === entry) protect(entry, began);
  } catch {
    if (active === entry) stop("未能续期接管，已关闭游戏窗口");
  } finally {
    entry.renewing = false;
  }
}
function leave() {
  stop("页面已离开，请重新接管");
}
onMounted(() => {
  window.addEventListener("workspace-lock", leave);
  window.addEventListener("pagehide", leave);
  document.addEventListener("visibilitychange", renew);
  void start();
});
onUnmounted(() => {
  disposed = true;
  window.removeEventListener("workspace-lock", leave);
  window.removeEventListener("pagehide", leave);
  document.removeEventListener("visibilitychange", renew);
  stop();
});
</script>
<style scoped>
.window-message {
  display: grid;
  place-content: center;
  gap: 16px;
  padding: 30px;
  color: #e5e7eb;
  text-align: center;
  height: 100%;
}
.window-message button {
  justify-self: center;
  color: inherit;
  background: #1e293b;
  border: 1px solid #475569;
  border-radius: 6px;
  padding: 7px 13px;
  cursor: pointer;
}
</style>
