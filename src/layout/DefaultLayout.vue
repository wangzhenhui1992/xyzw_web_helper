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
          <button class="server-link" @click="show = true">
            <span class="lamp" :class="{ online: session && !unreachable }" />{{
              session ? (unreachable ? "连接异常" : "后台已连接") : "连接后台"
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
    <WorkspacePanel ref="panel" />
    <RouterView />
    <NModal
      v-model:show="show"
      preset="card"
      title="托管服务"
      style="width: min(440px, 92vw)"
      @after-leave="password = ''"
    >
      <div class="today-ui pairing">
        <template v-if="session">
          <p>
            已登录单用户后台。退出管理会话后，已开启的计划仍继续运行。要停止托管，请同时关闭定时执行和全天在线，或撤销授权。
          </p>
          <button class="btn" @click="logout">退出管理会话</button>
        </template>
        <template v-else>
          <p>
            首次使用托管需要验证这台设备。验证后可在扫码导入时逐个角色开启免费托管。
          </p>
          <form v-if="secure" @submit.prevent="login">
            <label
              >管理密钥<input
                v-model="password"
                class="field"
                type="password"
                required
                autocomplete="off"
                placeholder="输入 admin.key 中的密钥"
            /></label>
            <label class="tools"
              ><input type="checkbox" v-model="remember" />信任此设备 30
              天，重新打开自动连接</label
            >
            <small class="muted"
              >仅在私人设备上勾选。退出管理会话后需重新验证。</small
            >
            <button class="btn primary" :disabled="sending">
              连接托管服务
            </button>
          </form>
          <p v-else>
            当前 HTTP 入口仅支持本机操作。请从 HTTPS 或 SSH
            隧道进入托管版，勿在此输入管理密钥。
          </p>
          <details>
            <summary>如何连接</summary>
            使用已配置的 HTTPS 地址，或通过 SSH 隧道访问本机 3100
            端口。密钥在服务器 XYZW_KEYS 目录的 admin.key，默认目录为
            ~/.config/xyzw。
          </details>
        </template>
      </div>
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
import {
  databasePage,
  flushWorkspace,
  notifyLogout,
  persistence,
} from "@/persistence/store";
import WorkspacePanel from "@/persistence/WorkspacePanel.vue";
import { useTokenStore } from "@/stores/tokenStore";
import { api, disconnect, foreground, secure, session } from "@/tasks/api";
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
const password = ref("");
const sending = ref(false);
const remember = ref(false);
const unreachable = ref(false);
const state = ref({ roles: [], runs: [] });
let timer;
let lease;
let poll = 0;
async function refresh() {
  const id = ++poll;
  if (!session.value) {
    unreachable.value = false;
    state.value = { roles: [], runs: [] };
    return;
  }
  try {
    const payload = await api("status");
    if (id === poll) {
      state.value = payload;
      unreachable.value = false;
    }
  } catch {
    if (id === poll) unreachable.value = true;
  }
}
async function login() {
  sending.value = true;
  try {
    await api("login", {
      key: password.value.trim(),
      remember: remember.value,
    });
    remember.value = false;
    show.value = false;
    await renew();
  } catch (e) {
    message.error(e.message);
  } finally {
    sending.value = false;
    password.value = "";
  }
}
async function logout() {
  try {
    await flushWorkspace();
  } catch {
    return message.error("仍有未保存的数据，请导出或重试后退出");
  }
  try {
    await api("logout");
    show.value = false;
    if (databasePage) {
      notifyLogout();
      window.location.reload();
    } else disconnect();
  } catch {
    message.error("未能确认退出，请恢复连接后重试");
  }
}
async function renew() {
  if (!session.value) return;
  const online = store.gameTokens.filter((t) =>
    ["connected", "connecting"].includes(store.getWebSocketStatus(t.id)),
  );
  for (const t of online) {
    try {
      await foreground(t.id);
    } catch {
      message.warning(`${t.name} 前台接管失败，请检查托管服务`);
    }
  }
}
watch(session, refresh, { immediate: true });
onMounted(() => {
  timer = setInterval(refresh, 5000);
  lease = setInterval(renew, 30000);
});
onUnmounted(() => {
  clearInterval(timer);
  clearInterval(lease);
});
provide("automation", {
  state,
  refresh,
  unreachable,
  connect: () => {
    show.value = true;
  },
});
</script>
<style scoped lang="scss">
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
.pairing {
  background: none;
  line-height: 1.8;
}
.pairing .btn,
.pairing .field,
.pairing details {
  margin-top: 14px;
}
.pairing .field {
  width: 100%;
}
.pairing form {
  margin-top: 18px;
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
