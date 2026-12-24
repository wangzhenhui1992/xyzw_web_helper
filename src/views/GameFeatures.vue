<template>
  <div class="game-features-page">
    <!-- 页面头部 -->
    <div class="page-header">
      <div class="container">
        <div class="header-content">
          <div class="header-left">
            <h1 class="page-title">
              {{ showTokenManager ? "角色管理" : "游戏功能" }}
            </h1>
            <p class="page-subtitle">
              {{
                showTokenManager
                  ? "Token 导入、角色切换与备份"
                  : tokenStore.selectedToken?.name ||
                    "选择角色，开始使用游戏功能"
              }}
            </p>
          </div>

          <div class="header-actions">
            <div class="today-ui tools" v-if="showTokenManager">
              <RouterLink to="/admin/dashboard" class="btn"
                >查看托管进度</RouterLink
              >
              <RouterLink
                v-if="tokenStore.hasTokens"
                to="/admin/backup"
                class="btn"
                >备份恢复</RouterLink
              >
              <RouterLink
                v-if="tokenStore.hasTokens"
                to="/admin/profile"
                class="btn"
                >个人设置</RouterLink
              >
            </div>
            <div class="today-ui tools" v-else-if="tokenStore.hasTokens">
              <RouterLink to="/admin/batch-daily-tasks" class="btn"
                >批量操作</RouterLink
              >
              <RouterLink to="/admin/PushingLevels" class="btn"
                >主线推关</RouterLink
              >
              <RouterLink
                v-if="isNowInLegionWarTime()"
                to="/admin/legion-war"
                class="btn"
                >实时盐场</RouterLink
              >
              <RouterLink to="/admin/message-test" class="btn"
                >消息测试</RouterLink
              >
            </div>
            <div
              v-if="!showTokenManager"
              class="connection-status"
              :class="connectionStatus"
            >
              <n-icon>
                <CloudDone />
              </n-icon>
              <span>{{ connectionStatusText }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div
      class="workspace-layout container"
      :class="{ managing: showTokenManager }"
    >
      <aside class="role-sidebar" aria-label="角色列表">
        <div class="role-sidebar-heading">
          <h2>角色列表</h2>
          <span class="role-count">{{ tokenStore.gameTokens.length }}</span>
        </div>
        <p v-if="!showTokenManager" class="role-sidebar-hint">
          选择角色开始操作，托管任务会等待交还。
        </p>
        <ul v-if="!showTokenManager && tokenStore.hasTokens" class="role-list">
          <li v-for="token in tokenStore.gameTokens" :key="token.id">
            <button
              type="button"
              class="role-button"
              :class="{ active: tokenStore.selectedToken?.id === token.id }"
              :aria-label="`切换到 ${token.name}`"
              :aria-pressed="tokenStore.selectedToken?.id === token.id"
              @click="selectRole(token)"
            >
              <n-avatar
                round
                :size="36"
                :src="token.avatar || '/icons/xiaoyugan.png'"
                fallback-src="/icons/xiaoyugan.png"
              />
              <span class="role-details">
                <span class="role-name">{{ token.name }}</span>
                <span class="role-server">{{
                  token.server || "未标注服务器"
                }}</span>
                <span
                  class="role-connection"
                  :class="tokenStore.getWebSocketStatus(token.id)"
                >
                  <span class="role-status-dot" aria-hidden="true" />
                  {{ getRoleStatusText(token.id) }}
                </span>
              </span>
              <span
                v-if="tokenStore.selectedToken?.id === token.id"
                class="role-current"
              >
                当前
              </span>
            </button>
          </li>
        </ul>
        <p v-else-if="!tokenStore.hasTokens" class="role-empty">
          暂无角色，添加后即可在这里切换。
        </p>
        <div class="role-sidebar-actions">
          <n-button type="primary" @click="openImport">添加角色</n-button>
          <n-button v-if="!showTokenManager" @click="showTokenManager = true">
            角色管理
          </n-button>
        </div>
      </aside>

      <div class="workspace-content">
        <section
          v-show="showTokenManager"
          class="token-management"
          aria-label="角色管理"
        >
          <div class="status-header">
            <h2>本机角色</h2>
            <n-button @click="showTokenManager = false">返回游戏功能</n-button>
          </div>
          <p class="plan-copy">
            在角色列表中选择「托管计划」可逐个授权。移除本机 Token
            不会撤销后台授权。登录账号后即可扫码或用手机号导入。
          </p>
          <TokenImport
            ref="tokenManager"
            embedded
            :token="route.query.token"
            :name="route.query.name"
            :server="route.query.server"
            :ws-url="route.query.wsUrl"
            :api="route.query.api"
            :auto="route.query.auto === 'true'"
            @select="showTokenManager = false"
          />
        </section>

        <div v-if="!showTokenManager">
          <div v-if="tokenStore.selectedToken" class="today-ui handoff">
            <div>
              <strong
                >{{ tokenStore.selectedToken.name }} ·
                {{ tokenStore.selectedToken.server || "未标注区服" }}</strong
              >
              <p v-if="managed && localSession">
                你正在操作，后台等待交还。{{
                  managed.plan.enabled
                    ? "交还后先同步进度，再按原计划继续。"
                    : "自动执行仍暂停。"
                }}
              </p>
              <p v-else-if="managed">
                {{
                  managed.held
                    ? "当前有前台接管，请检查连接。"
                    : "选择角色后接手。查看计划不会占用连接。"
                }}
              </p>
              <p v-else>本机操作不会开启后台托管。</p>
            </div>
            <div class="tools">
              <button
                v-if="managed && localSession"
                class="btn primary"
                :disabled="returning"
                @click="finish(true)"
              >
                交还托管并返回
              </button>
              <button
                v-else-if="managed && !managed.held"
                class="btn primary"
                :disabled="managed.busy"
                @click="selectRole(tokenStore.selectedToken)"
              >
                我来接手
              </button>
              <button class="btn" :disabled="returning" @click="finish(false)">
                {{
                  managed && localSession
                    ? "保持接管，返回进度"
                    : "返回今日进度"
                }}
              </button>
            </div>
          </div>
          <div class="features-grid-section">
            <GameStatus v-if="tokenStore.selectedToken" />
            <div v-else class="workspace-empty">
              <img src="/icons/xiaoyugan.png" alt="" width="64" height="64" />
              <h2>
                {{
                  tokenStore.hasTokens ? "请选择一个角色" : "添加你的第一个角色"
                }}
              </h2>
              <p>
                {{
                  tokenStore.hasTokens
                    ? "点击左侧角色，查看状态并使用游戏功能。"
                    : "导入 Token 后，就可以在这里管理角色和执行任务。"
                }}
              </p>
              <n-button
                v-if="!tokenStore.hasTokens"
                type="primary"
                @click="openImport"
              >
                添加角色
              </n-button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { CloudDone } from "@vicons/ionicons5";
import { useMessage } from "naive-ui";
import { computed, ref, watch } from "vue";
import { onBeforeRouteLeave, useRoute, useRouter } from "vue-router";
import { useRoleOnline } from "@/composables/useRoleOnline";
import { useTokenStore } from "@/stores/tokenStore";
import { handBack } from "@/tasks/foreground";
import { isNowInLegionWarTime } from "@/utils/clubBattleUtils";
import { isDailyTaskActive } from "@/utils/dailyTaskState";
import { canRefreshMethod } from "@/utils/tokenImport";
import TokenImport from "@/views/TokenImport/TokenImport.vue";

const route = useRoute();
const message = useMessage();
const tokenStore = useTokenStore();

// 响应式数据
const tokenManager = ref(null);
const router = useRouter();
const showTokenManager = computed({
  get: () => route.query.manage === "true",
  set: (manage) => {
    if (manage !== showTokenManager.value)
      router.push({
        path: "/admin/game-features",
        query: manage ? { manage: "true" } : {},
      });
  },
});
const openImport = () => tokenManager.value?.openImport();
const selectRole = (token) => {
  if (returning.value) return;
  // Switching roles cancels the previous panel's work through its selection
  // watcher. Preventing the switch here would let pending reads start writes.
  const previous = tokenStore.selectedToken?.id;
  const pending = isDailyTaskActive(previous);
  if (pending && previous === token.id) return;
  if (tokenStore.selectToken(token.id)) {
    if (pending)
      message.info(
        "已切换角色，原角色未发出的操作已停止，已提交的请求不会撤回。",
      );
    showTokenManager.value = false;
  }
};
const connectionLabels = {
  connected: "已连接",
  connecting: "连接中",
  disconnecting: "断开中",
  disconnected: "未连接",
  error: "连接失败",
};
const online = useRoleOnline();
const getRoleStatusText = (id) => {
  const state = online.connection(id);
  if (!state.local) return online.label(id);
  if (state.retryAt)
    return state.state === "cooldown" ? "重连冷却" : "等待重连";
  if (state.state === "connecting") return "连接中";
  return connectionLabels[tokenStore.getWebSocketStatus(id)] || "未连接";
};

// 计算属性
const connectionStatus = computed(() => {
  if (!tokenStore.selectedToken) return "disconnected";
  return tokenStore.getWebSocketStatus(tokenStore.selectedToken.id);
});

const connectionStatusText = computed(() => {
  if (!tokenStore.selectedToken) return "未选择角色";
  return getRoleStatusText(tokenStore.selectedToken.id);
});

const memory = online.backend.todayContext.value;
const returning = ref(false);
const currentId = computed(() => tokenStore.selectedToken?.id);
const managed = computed(() => online.managed(currentId.value));
const localSession = computed(
  () =>
    ["connecting", "connected"].includes(connectionStatus.value) ||
    tokenStore.reconnectState(currentId.value),
);
function busy() {
  if (!isDailyTaskActive(currentId.value)) return false;
  message.warning("该角色正在执行任务，请等本次结果返回");
  return true;
}
// Selecting a role explicitly starts a connection. Simply viewing this page
// (including an old bookmarked URL) must not claim a hosted role.
if (
  !showTokenManager.value &&
  memory.entering?.id === route.query.role &&
  route.query.role
) {
  if (!tokenStore.selectToken(route.query.role))
    message.warning("角色已移除，请重新选择");
}
async function finish(release) {
  const id = currentId.value;
  if (!id || returning.value || busy()) return;
  returning.value = true;
  try {
    if (release) {
      const result = await handBack(
        tokenStore,
        id,
        online.backend.refresh,
        online.backend.state.value.runs,
      );
      if (result.synced) message.success("已交还，后台正在同步进度");
      else if (online.managed(id)?.reviewAt)
        message.info("已交还，后台将自动重试同步");
      else message.warning(result.error || "前台已断开，尚未获取最新进度");
    }
    memory.returning = {
      id,
      task: route.query.role === id ? route.query.task : "",
    };
    await router.push("/admin/dashboard");
  } catch (e) {
    message.warning(e.message);
  } finally {
    returning.value = false;
  }
}
onBeforeRouteLeave(() => {
  if (busy()) return false;
  if (managed.value && localSession.value)
    message.info("仍由本页接管，需在今日进度交还托管");
  return true;
});

// 监听当前选中 Token 的连接错误（如 token 过期）并给出明确提示
watch(
  () => {
    if (!tokenStore.selectedToken)
      return { status: "disconnected", lastError: null };
    const conn = tokenStore.wsConnections[tokenStore.selectedToken.id];
    return { status: conn?.status, lastError: conn?.lastError };
  },
  (cur) => {
    if (!cur) return;
    if (cur.status === "error" && cur.lastError) {
      const err = String(cur.lastError.error || "").toLowerCase();
      if (err.includes("token") && err.includes("expired")) {
        if (canRefreshMethod(tokenStore.selectedToken?.importMethod)) {
          message.warning("Token已过期，正在尝试自动刷新...");
          return;
        }
        message.error("当前 Token 已过期，请重新导入后再试");
        showTokenManager.value = true;
        openImport();
      }
    }
  },
  { deep: true },
);

// 初始化游戏数据
const initializeGameData = async (tokenId) => {
  try {
    // 获取初始化数据（静默）
    // The connection already requests the role as soon as the socket opens.
    const lastRoleAt = tokenStore.getWebSocketClient(tokenId)?.lastRoleAt;
    if (!lastRoleAt || Date.now() - lastRoleAt >= 1100)
      tokenStore.sendMessage(tokenId, "role_getroleinfo");
    const res = await tokenStore.sendMessageWithPromise(
      tokenId,
      "fight_startlevel",
    );
    tokenStore.setBattleVersion(res?.battleData?.version, tokenId);
  } catch (error) {
    // 静默处理初始化异常
  }
};

watch(
  () => [
    tokenStore.selectedToken?.id,
    connectionStatus.value,
    showTokenManager.value,
  ],
  ([tokenId, status]) => {
    if (!showTokenManager.value && tokenId && status === "connected")
      initializeGameData(tokenId);
  },
  { immediate: true },
);
</script>

<style scoped lang="scss">
.game-features-page {
  min-height: 100dvh;
  background: linear-gradient(135deg, #f5f7fa 0%, #c3cfe2 100%);
  padding-bottom: calc(var(--spacing-md) + env(safe-area-inset-bottom));
}

/* 深色主题下背景 */
[data-theme="dark"] .game-features-page {
  background: linear-gradient(135deg, #0f172a 0%, #1f2937 100%);
}

// 页面头部
.page-header {
  background: var(--bg-primary);
  border-bottom: 1px solid var(--border-light);
  padding: var(--spacing-lg) 0;
}

.container {
  max-width: 1400px;
  margin: 0 auto;
  padding: 0 var(--spacing-lg);
}

.workspace-layout {
  display: grid;
  grid-template-columns: 240px minmax(0, 1fr);
  align-items: start;
  gap: var(--spacing-lg);
  padding-top: var(--spacing-lg);
}

.workspace-content {
  min-width: 0;
}

.workspace-content :deep(.game-status-container) {
  padding: 0;
}

.workspace-content
  :deep(.game-status-container:not(.full-grid):not(.full-page-mode)) {
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 400px), 1fr));
}

.role-sidebar {
  position: sticky;
  top: 88px;
  display: flex;
  flex-direction: column;
  max-height: calc(100dvh - 112px);
  padding: 16px 12px 12px;
  border: 1px solid var(--border-light);
  border-radius: var(--border-radius-large);
  background: var(--bg-primary);
}

.role-sidebar-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 4px;

  h2 {
    margin: 0;
    font-size: 16px;
    color: var(--text-primary);
  }
}

.role-count {
  padding: 2px 8px;
  border-radius: 12px;
  background: var(--bg-secondary);
  color: var(--text-secondary);
  font-size: 12px;
}

.role-sidebar-hint,
.role-empty {
  margin: 8px 4px 16px;
  color: var(--text-secondary);
  font-size: 12px;
}

.role-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-height: 0;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.role-button {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 12px 8px;
  border: 1px solid transparent;
  border-radius: var(--border-radius-medium);
  background: transparent;
  color: var(--text-primary);
  font: inherit;
  text-align: left;
  cursor: pointer;

  &:hover {
    background: var(--bg-secondary);
  }

  &.active {
    border-color: var(--primary-color);
    background: var(--primary-color-light);
  }

  &:focus-visible {
    outline: 2px solid var(--primary-color);
    outline-offset: -2px;
  }
}

.role-details {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.role-name,
.role-server {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.role-name {
  font-weight: 600;
}

.role-server,
.role-connection {
  color: var(--text-secondary);
  font-size: 12px;
}

.role-connection {
  display: flex;
  align-items: center;
  gap: 5px;

  &.connected {
    color: var(--success-color);
  }
  &.connecting {
    color: var(--warning-color);
  }
  &.error {
    color: var(--error-color);
  }
}

.role-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

.role-current {
  flex-shrink: 0;
  color: var(--primary-color);
  font-size: 11px;
}

.role-sidebar-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--border-light);
}

.token-management,
.workspace-empty {
  padding: var(--spacing-lg);
  border-radius: var(--border-radius-large);
  background: var(--bg-primary);
}

.workspace-empty {
  padding-block: 64px;
  text-align: center;
  color: var(--text-primary);

  p {
    color: var(--text-secondary);
  }
}

@media (max-width: 900px) {
  .workspace-layout {
    grid-template-columns: minmax(0, 1fr);
  }

  .role-sidebar {
    position: static;
    max-height: 360px;
  }
}

@media (max-width: 768px) {
  .container {
    padding: 0 var(--spacing-md);
  }

  .page-header {
    padding: var(--spacing-md) 0;
    margin-bottom: var(--spacing-md);

    .header-content {
      flex-direction: column;
      gap: var(--spacing-sm);
      text-align: center;
    }

    .page-title {
      font-size: var(--font-size-xl);
    }
  }

  .features-grid-section {
    padding: var(--spacing-md) 0;
  }
}

.header-content {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.header-left {
  flex: 1;
}

.page-title {
  font-size: var(--font-size-2xl);
  font-weight: var(--font-weight-bold);
  color: var(--text-primary);
  margin: 0 0 var(--spacing-xs) 0;
}

.page-subtitle {
  color: var(--text-secondary);
  font-size: var(--font-size-md);
  margin: 0;
}

.connection-status {
  display: flex;
  align-items: center;
  gap: var(--spacing-xs);
  padding: var(--spacing-sm) var(--spacing-md);
  border-radius: var(--border-radius-medium);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);

  &.connected {
    background: rgba(24, 160, 88, 0.1);
    color: var(--success-color);
  }

  &.disconnected {
    background: rgba(208, 48, 80, 0.1);
    color: var(--error-color);
  }
}

// 功能模块网格
.features-grid-section {
  padding: 0 0 var(--spacing-xl);
}

.features-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: var(--spacing-lg);
}

.feature-card {
  background: var(--bg-primary);
  border-radius: var(--border-radius-xl);
  padding: var(--spacing-lg);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1);
  transition: all var(--transition-normal);
  border-left: 4px solid var(--primary-color);

  &:hover {
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.15);
    transform: translateY(-2px);
  }

  // 不同功能的主题色
  &.team-challenge {
    border-left-color: #2080f0;
  }

  &.daily-tasks {
    border-left-color: #f0a020;
  }

  &.salt-robot {
    border-left-color: #18a058;
  }

  &.idle-time {
    border-left-color: #d03050;
  }

  &.power-switch {
    border-left-color: #7c3aed;
  }

  &.club-ranking {
    border-left-color: #f59e0b;
  }

  &.club-checkin {
    border-left-color: #10b981;
  }

  &.tower-challenge {
    border-left-color: #6366f1;
  }
}

.card-header {
  display: flex;
  align-items: center;
  gap: var(--spacing-md);
  margin-bottom: var(--spacing-lg);
}

.feature-icon {
  width: 48px;
  height: 48px;
  border-radius: var(--border-radius-medium);
  background: var(--primary-color-light);
  color: var(--primary-color);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;

  :deep(svg) {
    width: 24px;
    height: 24px;
  }
}

.feature-title {
  flex: 1;

  h3 {
    font-size: var(--font-size-lg);
    font-weight: var(--font-weight-semibold);
    color: var(--text-primary);
    margin: 0 0 var(--spacing-xs) 0;
  }
}

.feature-subtitle {
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
}

.feature-badge,
.feature-status {
  flex-shrink: 0;
  padding: var(--spacing-xs) var(--spacing-sm);
  border-radius: var(--border-radius-small);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
}

.feature-status {
  &.in-progress {
    background: rgba(240, 160, 32, 0.1);
    color: var(--warning-color);
  }

  &.completed {
    background: rgba(24, 160, 88, 0.1);
    color: var(--success-color);
  }

  &.waiting {
    background: rgba(32, 128, 240, 0.1);
    color: var(--info-color);
  }
}

.card-content {
  margin-bottom: var(--spacing-lg);
}

.progress-info {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: var(--spacing-sm);

  .stage-text {
    font-weight: var(--font-weight-medium);
    color: var(--text-primary);
  }

  .progress-text {
    font-weight: var(--font-weight-medium);
    color: var(--text-secondary);
  }
}

.time-display {
  font-size: var(--font-size-xl);
  font-weight: var(--font-weight-bold);
  color: var(--text-primary);
  text-align: center;
  margin-bottom: var(--spacing-sm);
  font-family: "SF Mono", "Monaco", "Inconsolata", "Roboto Mono", monospace;
}

.task-description {
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: 1.5;
}

.card-actions {
  margin-top: var(--spacing-lg);
}

.status-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: var(--spacing-md);
}

// 响应式设计
@media (max-width: 1024px) {
  .features-grid {
    grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  }
}

@media (max-width: 768px) {
  .container {
    padding: 0 var(--spacing-md);
  }

  .header-content {
    flex-direction: column;
    gap: var(--spacing-md);
    text-align: center;
  }

  .features-grid {
    grid-template-columns: 1fr;
  }

  .feature-card {
    padding: var(--spacing-md);
  }

  .card-header {
    flex-direction: column;
    text-align: center;
    gap: var(--spacing-sm);
  }
}
.game-features-page,
[data-theme="dark"] .game-features-page {
  background: var(--canvas);
}
.game-features-page .page-header {
  background: transparent;
  border: none;
  padding-bottom: 0;
}
.game-features-page .container {
  max-width: 1496px;
  padding-inline: 4%;
}
.game-features-page .page-title {
  font-size: 26px;
  color: var(--ink);
  background: none;
  -webkit-text-fill-color: currentColor;
}
.header-content,
.header-actions {
  flex-wrap: wrap;
}
.role-sidebar,
.token-management {
  border-radius: 15px;
  border: 1px solid var(--stroke);
}
.role-button.active {
  border-color: var(--teal);
  background: var(--pond);
}
.plan-link {
  display: block;
  text-align: right;
  font-size: 12px;
  padding: 4px 8px;
  color: var(--teal);
}
.plan-copy {
  font-size: 13px;
  color: var(--sub);
  margin-bottom: 14px;
}
@media (max-width: 840px) {
  .role-sidebar {
    top: 100px;
  }
  .header-actions {
    max-width: 100%;
  }
}
.workspace-layout.managing {
  display: block;
}
.managing .role-sidebar {
  position: static;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 10px 14px;
  margin-bottom: 12px;
}
.managing .role-sidebar-actions {
  margin: 0;
  padding: 0;
  border: none;
  display: flex;
}
.managing .role-sidebar-heading {
  gap: 8px;
}
.handoff {
  display: flex;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  border: 1px solid var(--stroke);
  background: var(--pond);
  padding: 12px 16px;
  border-radius: 12px;
  margin-bottom: 12px;
  overflow-wrap: anywhere;
}
.handoff p {
  color: var(--sub);
  margin: 4px 0 0;
  font-size: 13px;
}
.handoff .tools {
  flex-wrap: wrap;
}
</style>
