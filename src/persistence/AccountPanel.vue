<template>
  <div class="today-ui account-panel">
    <div class="identity">
      <div>
        <strong>{{ account.username }}</strong>
        <span class="badge">{{ admin ? "管理员" : "普通用户" }}</span>
      </div>
      <button class="text-btn" @click="editing = !editing">
        {{ editing ? "取消修改" : "修改密码" }}
      </button>
      <button
        class="text-btn"
        :disabled="busy"
        @click="confirmAccess('sign-out-others')"
      >
        退出其他设备
      </button>
      <button class="btn" :disabled="busy" @click="logout">退出登录</button>
    </div>
    <PasswordForm v-if="editing" />
    <MfaPanel
      v-else-if="session && account.mfa && !httpSite"
      :key="account.id"
    />
    <template v-if="admin">
      <div class="tools">
        <h3>
          全部用户 <span>{{ users.length }}</span>
        </h3>
        <button class="text-btn" :disabled="busy" @click="load">刷新</button>
        <button class="btn primary" :disabled="busy" @click="toggleCreate">
          {{ creating ? "取消" : "新建用户" }}
        </button>
      </div>
      <form v-if="creating" @submit.prevent="createUser" class="create">
        <label
          >新用户名<input
            required
            minlength="2"
            maxlength="32"
            autocomplete="off"
            v-model.trim="name"
            placeholder="输入普通用户的登录名"
        /></label>
        <button class="btn primary" :disabled="busy">创建账号</button>
      </form>
      <div class="temporary" v-if="created">
        <strong>{{ created.username }} 的临时密码</strong>
        <code>{{ created.temporaryPassword }}</code>
        <p>仅显示这一次。请安全交给本人，首次登录需设置新密码。</p>
        <button class="text-btn" @click="created = null">
          已记录，隐藏密码
        </button>
      </div>
      <p v-if="error" role="alert">{{ error }}</p>
      <label v-if="users.length > 4"
        >搜索用户<input
          v-model.trim="search"
          type="search"
          placeholder="用户名或角色名"
      /></label>
      <div class="people" :aria-busy="busy">
        <details v-for="user in filtered" :key="user.id">
          <summary>
            <span class="person">
              <b>{{ user.username }}</b>
              <small
                >{{ user.role === "admin" ? "管理员" : "普通用户" }} ·
                {{
                  user.lastLogin
                    ? `最近登录 ${formatTime(user.lastLogin)}`
                    : "待首次登录"
                }}</small
              >
            </span>
            <span v-if="user.disabled" class="stats">已停用</span
            ><span v-else class="stats"
              >{{ user.roles.length }} 个角色 ·
              {{ user.roles.filter((r) => r.managed).length }} 个托管</span
            >
          </summary>
          <div v-if="user.role === 'user'" class="tools">
            <button
              v-if="!user.disabled"
              class="text-btn"
              :disabled="busy"
              @click="confirmAccess('reset-member', user)"
            >
              补发临时密码
            </button>
            <button
              class="btn"
              :disabled="busy"
              @click="confirmAccess('set-disabled', user)"
            >
              {{ user.disabled ? "恢复登录" : "停用账号" }}
            </button>
          </div>
          <p v-if="user.disabled">
            登录和后台计划均已暂停。恢复登录后仍需本人手动恢复计划。
          </p>
          <p v-else-if="!user.roles.length">尚未添加角色</p>
          <div v-for="(r, i) in user.roles" :key="i" class="role">
            <span
              >{{ r.name }} <small>{{ r.server }}</small></span
            >
            <small>{{
              r.managed
                ? (r.enabled ? "定时托管" : "已授权") +
                  (r.online ? " · 在线" : "")
                : "未托管"
            }}</small>
          </div>
        </details>
        <p v-if="!busy && search && !filtered.length">没有匹配的用户</p>
      </div>
    </template>
    <p class="hint">退出登录后，已开启的托管计划仍会继续运行。</p>
  </div>
</template>
<script setup>
import { useDialog, useMessage } from "naive-ui";
import { computed, onMounted, ref } from "vue";
import { account, api, httpSite, session } from "../tasks/api";
import MfaPanel from "./MfaPanel.vue";
import PasswordForm from "./PasswordForm.vue";
import { flushWorkspace, notifyLogout } from "./store";
const message = useMessage();
const dialog = useDialog();
const admin = computed(() => account.value?.role === "admin");
const users = ref([]);
const editing = ref(false);
const busy = ref(false);
const creating = ref(false);
const name = ref("");
const created = ref(null);
const error = ref("");
const search = ref("");
const filtered = computed(() =>
  users.value.filter(
    (user) =>
      user.username.includes(search.value.toLowerCase()) ||
      user.roles.some((r) => r.name.includes(search.value)),
  ),
);
function formatTime(time) {
  return new Date(time).toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}
function toggleCreate() {
  creating.value = !creating.value;
  created.value = null;
  name.value = "";
  error.value = "";
}
async function load() {
  busy.value = true;
  error.value = "";
  try {
    users.value = (await api("users")).users;
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
onMounted(() => {
  if (admin.value) void load();
});
async function createUser() {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    created.value = await api("create-user", { username: name.value });
    creating.value = false;
    search.value = "";
    await load();
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
function confirmAccess(action, user) {
  const other = action === "sign-out-others";
  const reset = action === "reset-member";
  const title = other
    ? "退出其他设备"
    : reset
      ? "补发临时密码"
      : user.disabled
        ? "恢复登录"
        : "停用账号";
  const content = other
    ? "仅保留本次会话。其他设备下次请求需重新登录，后台托管继续执行。"
    : reset
      ? "请先核实本人身份。将使旧密码和所有设备的登录失效，现有托管继续执行。临时密码只显示一次。"
      : user.disabled
        ? "本人可重新登录。托管计划和常驻仍保持暂停。"
        : "将退出全部设备、暂停托管和常驻并禁止登录，保留账号与数据。已经发出的操作无法撤回。";
  dialog.warning({
    title: other ? title : `${title} · ${user.username}`,
    content,
    positiveText: title,
    negativeText: "取消",
    async onPositiveClick() {
      if (busy.value) return false;
      busy.value = true;
      error.value = "";
      created.value = null;
      try {
        const result = await api(
          action,
          other
            ? {}
            : { id: user.id, version: user.version, disabled: !user.disabled },
        );
        if (reset) created.value = result;
        else
          message.success(
            other
              ? "其他设备已退出"
              : user.disabled
                ? "已恢复登录，托管仍保持暂停"
                : "账号已停用",
          );
        if (!other) await load();
      } catch (e) {
        message.error(e.message || "操作未确认，请刷新后检查账号状态");
        if (!other) await load();
      } finally {
        busy.value = false;
      }
    },
  });
}
async function logout() {
  try {
    await flushWorkspace();
    await api("logout");
    notifyLogout();
    window.location.reload();
  } catch (e) {
    message.error(e.message || "请先保存改动再退出");
  }
}
</script>
<style scoped>
.account-panel {
  display: grid;
  gap: 16px;
  overflow-wrap: anywhere;
}
.identity,
.tools,
.role,
.create {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.identity > div:first-child,
.tools h3,
.create label,
.person,
.role > span {
  flex: 1;
  min-width: 0;
}
.identity {
  border-bottom: 1px solid var(--stroke);
  padding-bottom: 16px;
}
.badge {
  background: var(--pond);
  color: var(--teal);
  border-radius: 6px;
  font-size: 12px;
  padding: 4px 8px;
  margin-left: 8px;
  white-space: nowrap;
}
h3 {
  font-size: 16px;
  margin: 0;
}
h3 span {
  color: var(--teal);
}
.create {
  align-items: flex-end;
}
input {
  width: 100%;
  display: block;
  margin-top: 6px;
  border: 1px solid var(--stroke);
  background: var(--canvas);
  color: var(--ink);
  border-radius: 8px;
  padding: 9px 10px;
  box-sizing: border-box;
}
.temporary {
  padding: 15px;
  border-radius: 10px;
  background: var(--pond);
}
code {
  display: block;
  font-size: 17px;
  user-select: all;
  padding: 6px 0;
}
.people {
  overflow: auto;
  max-height: 42vh;
}
details {
  border-bottom: 1px solid var(--stroke);
}
summary {
  list-style: none;
  display: flex;
  gap: 12px;
  align-items: center;
  padding: 12px 0;
  cursor: pointer;
}
summary:before {
  content: "›";
  color: var(--teal);
  font-size: 19px;
}
details[open] summary:before {
  transform: rotate(90deg);
}
.person {
  display: grid;
  gap: 3px;
}
.role,
details p {
  padding: 10px 14px 10px 23px;
  background: var(--canvas);
}
small,
.hint,
p {
  font-size: 13px;
  color: var(--sub);
  margin: 0;
}
.stats {
  font-size: 13px;
  color: var(--teal);
}
[role="alert"] {
  color: var(--rose);
}
@media (max-width: 500px) {
  .identity > div:first-child {
    flex-basis: 100%;
  }
  .stats {
    max-width: 115px;
  }
  .tools {
    gap: 8px;
  }
}
</style>
