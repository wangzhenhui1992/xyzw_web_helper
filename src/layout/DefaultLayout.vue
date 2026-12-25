<template>
  <div class="default-layout">
    <header class="topbar today-ui">
      <div class="bar-inner">
        <RouterLink class="wordmark" to="/admin/dashboard">
          <svg width="38" height="38" viewBox="0 0 44 44" aria-hidden="true">
            <rect width="44" height="44" rx="14" fill="#117967" />
            <path
              d="M5 16Q11 16 14 20Q27 6 39 22Q27 37 14 25Q10 29 5 29Q9 22 5 16Z"
              fill="#fff7df"
            />
            <path
              d="M15 21Q23 12 31 16Q18 18 24 29Q17 28 15 21"
              fill="#ffac61"
            />
            <circle cx="32" cy="21" r="2" fill="#163a34" />
            <circle cx="34" cy="10" r="2" fill="#9de1c8" />
          </svg>
          咸鱼助手
        </RouterLink>
        <nav aria-label="主导航">
          <RouterLink
            v-for="(item, i) in menus"
            :key="item.path"
            :to="item.path"
            :class="{ chosen: active === i }"
            :aria-current="active === i ? 'page' : undefined"
          >
            <NIcon :size="19"><component :is="item.icon" /></NIcon
            >{{ item.title }}
          </RouterLink>
        </nav>
        <div class="bar-end">
          <button
            v-if="databasePage"
            class="server-link database-link"
            @click="panel.open()"
            aria-label="个人数据库"
            :title="persistence.error || '个人数据库'"
          >
            {{
              persistence.error
                ? "未保存"
                : persistence.pending
                  ? "保存中…"
                  : "个人数据库"
            }}
          </button>
          <button
            v-if="account"
            class="server-link"
            @click="show = true"
            :title="unreachable ? '后台连接异常' : account.username"
          >
            <span class="lamp" :class="{ online: session && !unreachable }" />{{
              account.role === "admin" ? "用户管理" : "我的账号"
            }}
          </button>
          <button class="icon-btn" aria-label="切换主题" @click="toggleTheme">
            <NIcon :size="20"
              ><SunnyOutline v-if="isDark" /><MoonOutline v-else
            /></NIcon>
          </button>
        </div>
      </div>
    </header>
    <LoginNotice
      v-if="session && loginNotice"
      :key="loginNotice.lockedAt"
      :notice="loginNotice"
    />
    <div
      v-if="session && account?.mfa?.canRebind"
      class="today-ui recovery-hint"
    >
      <div class="between server-warning">
        <span role="status"
          >已使用恢复码，剩余
          {{ account.mfa.remaining }} 个。若原设备丢失，请在使用恢复码后 5
          分钟内凭密码更换验证器。</span
        >
        <button type="button" class="btn" @click="show = true">
          管理验证器
        </button>
      </div>
    </div>
    <WorkspacePanel ref="panel" />
    <RouterView />
    <NModal
      v-if="account"
      v-model:show="show"
      preset="card"
      :title="account.role === 'admin' ? '用户管理' : '我的账号'"
      style="width: min(600px, 94vw); max-height: 92vh; overflow: auto"
    >
      <AccountPanel v-if="show" />
    </NModal>
  </div>
</template>
<script setup>
import {
  GameControllerOutline,
  GridOutline,
  MoonOutline,
  PeopleOutline,
  SunnyOutline,
} from "@vicons/ionicons5";
import { useMessage } from "naive-ui";
import { computed, onMounted, onUnmounted, provide, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { useTheme } from "@/composables/useTheme";
import AccountPanel from "@/persistence/AccountPanel.vue";
import LoginNotice from "@/persistence/LoginNotice.vue";
import { databasePage, persistence } from "@/persistence/store";
import WorkspacePanel from "@/persistence/WorkspacePanel.vue";
import { useTokenStore } from "@/stores/tokenStore";
import { account, api, foreground, loginNotice, session } from "@/tasks/api";
import "@/assets/styles/today.scss";
const panel = ref();
const route = useRoute();
const store = useTokenStore();
const message = useMessage();
const { isDark, toggleTheme } = useTheme();
const menus = [
  { title: "今日进度", icon: GridOutline, path: "/admin/dashboard" },
  {
    title: "游戏功能",
    icon: GameControllerOutline,
    path: "/admin/game-features",
  },
  {
    title: "角色管理",
    icon: PeopleOutline,
    path: "/admin/game-features?manage=true",
  },
];
const active = computed(() =>
  route.query.manage === "true" ||
  ["BackupRestore", "Profile"].includes(route.name)
    ? 2
    : route.name === "Dashboard"
      ? 0
      : 1,
);
const show = ref(false);
const unreachable = ref(false);
const state = ref({ roles: [], runs: [] });
let timer;
let lease;
const lastRefresh = ref(0);
const todayContext = ref({});
const sectionByRole = new Map();
let poll = 0;
let requesting = false;
async function refresh() {
  const id = ++poll;
  if (!session.value) {
    unreachable.value = false;
    requesting = false;
    lastRefresh.value = 0;
    todayContext.value = {};
    sectionByRole.clear();
    state.value = { roles: [], runs: [] };
    return;
  }
  requesting = true;
  try {
    const payload = await api("status");
    if (id === poll) {
      state.value = payload;
      lastRefresh.value = Date.now();
      unreachable.value = false;
    }
  } catch {
    if (id === poll) unreachable.value = true;
  } finally {
    if (id === poll) requesting = false;
  }
}
const renewing = new Set();
async function renew() {
  if (!session.value) return;
  const online = store.gameTokens.filter((t) =>
    ["connected", "connecting"].includes(store.getWebSocketStatus(t.id)),
  );
  await Promise.all(
    online.map(async (t) => {
      if (renewing.has(t.id)) return;
      renewing.add(t.id);
      const client = store.getWebSocketClient(t.id);
      try {
        await foreground(t.id, true);
      } catch (err) {
        if (client !== store.getWebSocketClient(t.id) || !session.value) return;
        if (
          err.status === 409 &&
          store.getWebSocketStatus(t.id) === "connected"
        )
          await store.closeWebSocketConnectionAsync(t.id);
        message.warning(`${t.name} 前台接管失败，请检查托管服务`);
      } finally {
        renewing.delete(t.id);
      }
    }),
  );
}
watch(session, refresh, { immediate: true });
onMounted(() => {
  // Polling must not supersede a slow request every five seconds.
  // Explicit refreshes after a write may still supersede an older read.
  timer = setInterval(() => {
    if (!requesting && session.value) void refresh();
  }, 5000);
  lease = setInterval(renew, 30000);
});
onUnmounted(() => {
  clearInterval(timer);
  clearInterval(lease);
});
provide("automation", {
  state,
  lastRefresh,
  todayContext,
  sectionByRole,
  refresh,
  unreachable,
  connect: () => {
    if (account.value) show.value = true;
    else message.info("请先进入账号登录页");
  },
});
</script>
<style scoped lang="scss">
.recovery-hint {
  max-width: 1920px;
  margin: auto;
  padding: 12px 2% 0;
  span {
    flex: 1 1 28rem;
  }
}
.default-layout {
  background: var(--canvas);
  min-height: 100vh;
}
.topbar {
  background: var(--sheet);
  border-bottom: 1px solid var(--stroke);
  position: sticky;
  top: 0;
  z-index: 101;
}
.bar-inner,
.bar-end,
.wordmark,
nav,
nav a,
.server-link {
  display: flex;
  align-items: center;
}
.bar-inner {
  max-width: 1496px;
  padding: 0 4%;
  margin: auto;
  height: 70px;
  gap: 6%;
}
.wordmark {
  gap: 10px;
  white-space: nowrap;
  color: var(--ink);
  font-size: 20px;
  letter-spacing: 1px;
  font-weight: 800;
}
nav {
  align-self: stretch;
  gap: 34px;
}
nav a {
  gap: 8px;
  font-size: 15px;
  font-weight: 550;
  position: relative;
  padding: 0 4px;
  height: 100%;
  color: var(--sub);
  white-space: nowrap;
}
nav a.chosen,
nav a:hover {
  color: var(--teal);
}
.chosen::after {
  content: "";
  position: absolute;
  bottom: -1px;
  left: 0;
  right: 0;
  height: 3px;
  background: var(--teal);
  border-radius: 4px;
}
.bar-end {
  gap: 16px;
  margin-left: auto;
}
.server-link {
  color: var(--sub);
  gap: 8px;
  font-size: 13px;
  border-right: 1px solid var(--stroke);
  padding: 2px 16px 2px 0;
}
.lamp {
  height: 8px;
  width: 8px;
  border-radius: 50%;
  background: #9ba8b5;
  box-shadow: 0 0 0 4px var(--canvas);
}
.lamp.online {
  background: #18b788;
  box-shadow: 0 0 0 4px #1bbc880f;
}
@media (max-width: 840px) {
  .bar-inner {
    height: auto;
    flex-wrap: wrap;
    gap: 0;
    padding-top: 12px;
  }
  .wordmark {
    font-size: 17px;
  }
  .wordmark svg {
    width: 31px;
    height: 31px;
  }
  nav {
    order: 3;
    justify-content: space-around;
    gap: 8px;
    width: 100%;
    height: 48px;
  }
  nav a {
    font-size: 14px;
    gap: 5px;
    padding: 0;
  }
}
@media (max-width: 550px) {
  .bar-end .database-link {
    font-size: 12px;
    padding-inline: 3px;
  }
  .bar-end {
    gap: 4px;
  }
}
</style>
