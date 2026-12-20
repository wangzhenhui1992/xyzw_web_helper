<template>
  <div class="game-features-page">
    <!-- 页面头部 -->
    <div class="page-header">
      <div class="container">
        <div class="header-content">
          <div class="header-left">
            <h1 class="page-title">游戏功能</h1>
            <p class="page-subtitle">
              {{
                tokenStore.selectedToken?.name || "选择角色，开始使用游戏功能"
              }}
            </p>
          </div>

          <div class="header-actions">
            <div class="connection-status" :class="connectionStatus">
              <n-icon>
                <CloudDone />
              </n-icon>
              <span>{{ connectionStatusText }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="workspace-layout container">
      <aside class="role-sidebar" aria-label="角色列表">
        <div class="role-sidebar-heading">
          <h2>角色列表</h2>
          <span class="role-count">{{ tokenStore.gameTokens.length }}</span>
        </div>
        <p class="role-sidebar-hint">点击角色即可切换</p>
        <ul v-if="tokenStore.hasTokens" class="role-list">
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
        <p v-else class="role-empty">暂无角色，添加后即可在这里切换。</p>
        <div class="role-sidebar-actions">
          <n-button type="primary" @click="openImport">添加角色</n-button>
          <n-button
            :type="showTokenManager ? 'primary' : 'default'"
            @click="showTokenManager = true"
          >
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
            <h2>角色管理</h2>
            <n-button @click="showTokenManager = false">返回游戏功能</n-button>
          </div>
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

        <div v-show="!showTokenManager">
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
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { useTokenStore } from "@/stores/tokenStore";
import TokenImport from "@/views/TokenImport/TokenImport.vue";

const route = useRoute();
const message = useMessage();
const tokenStore = useTokenStore();

// 响应式数据
const tokenManager = ref(null);
const showTokenManager = ref(route.query.manage === "true");

watch(
  () => route.query.manage,
  (manage) => {
    showTokenManager.value = manage === "true";
  },
);

const openImport = () => tokenManager.value?.openImport();
const selectRole = (token) => {
  if (tokenStore.selectToken(token.id)) showTokenManager.value = false;
};
const connectionLabels = {
  connected: "已连接",
  connecting: "连接中",
  disconnecting: "断开中",
  disconnected: "未连接",
  error: "连接失败",
};
const getRoleStatusText = (tokenId) =>
  tokenStore.reconnectingTokenId === tokenId
    ? "等待重连"
    : connectionLabels[tokenStore.getWebSocketStatus(tokenId)] || "未连接";

// 计算属性
const connectionStatus = computed(() => {
  if (!tokenStore.selectedToken) return "disconnected";
  return tokenStore.getWebSocketStatus(tokenStore.selectedToken.id);
});

const connectionStatusText = computed(() => {
  if (!tokenStore.selectedToken) return "未选择角色";
  return getRoleStatusText(tokenStore.selectedToken.id);
});

// 方法

// 已移除 sendWebSocketMessage，使用 tokenStore.sendMessage 代替

const connectWebSocket = () => {
  if (!tokenStore.selectedToken) {
    message.warning("请先选择一个Token");
    showTokenManager.value = true;
    return;
  }

  try {
    const tokenId = tokenStore.selectedToken.id;
    tokenStore.selectToken(tokenId);
    message.info("正在建立 WebSocket 连接...");
  } catch (error) {
    console.error("WebSocket连接失败:", error);
    message.error("WebSocket连接失败");
  }
};

// handleWebSocketMessage 已移除，消息处理由 tokenStore 负责

// 生命周期
onMounted(() => {
  // 检查是否需要连接 WebSocket
  if (tokenStore.selectedToken) {
    const status = tokenStore.getWebSocketStatus(tokenStore.selectedToken.id);
    if (
      status !== "connected" &&
      status !== "connecting" &&
      tokenStore.reconnectingTokenId !== tokenStore.selectedToken.id
    ) {
      connectWebSocket();
    }
  }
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
        const importMethod = tokenStore.selectedToken?.importMethod;
        if (
          importMethod === "url" ||
          importMethod === "bin" ||
          importMethod === "wxQrcode" ||
          importMethod === "mobile" ||
          importMethod === "wxForceLogout"
        ) {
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
    tokenStore.sendMessage(tokenId, "role_getroleinfo");
    tokenStore.sendMessage(tokenId, "tower_getinfo");
    tokenStore.sendMessage(tokenId, "evotower_getinfo");
    tokenStore.sendMessage(tokenId, "presetteam_getinfo");
    tokenStore.sendMessage(tokenId, "legion_getinfo");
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
  () => [tokenStore.selectedToken?.id, connectionStatus.value],
  ([tokenId, status]) => {
    if (tokenId && status === "connected") initializeGameData(tokenId);
  },
  { immediate: true },
);

onUnmounted(() => {
  // WebSocket 连接由 tokenStore 管理，不需要手动清理
});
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
</style>
