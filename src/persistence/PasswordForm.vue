<template>
  <form class="today-ui password-form" @submit.prevent="save">
    <label
      >当前密码<input
        type="password"
        required
        v-model="password"
        autocomplete="current-password"
        maxlength="256"
    /></label>
    <label
      >新密码<input
        type="password"
        required
        v-model="next"
        autocomplete="new-password"
        placeholder="10 至 128 个字符"
        minlength="10"
        maxlength="128"
    /></label>
    <label
      >确认新密码<input
        type="password"
        required
        v-model="repeat"
        autocomplete="new-password"
        maxlength="128"
    /></label>
    <label v-if="account?.mfa?.enabled"
      >动态码或恢复码
      <input
        v-model.trim="code"
        required
        autocomplete="one-time-code"
        autocapitalize="off"
        :spellcheck="false"
        maxlength="24"
        placeholder="请输入未使用的动态码或恢复码"
      />
    </label>
    <p v-if="error" role="alert">{{ error }}</p>
    <button type="submit" class="btn primary" :disabled="busy">
      保存密码并退出所有设备
    </button>
  </form>
</template>
<script setup>
import { onMounted, ref, watch } from "vue";
import { account, api } from "../tasks/api";
import { flushWorkspace, notifyLogout } from "./store";
const password = ref("");
const next = ref("");
const repeat = ref("");
const busy = ref(false);
const code = ref("");
const error = ref("");
// Another tab can enable or disable MFA without revoking this browser.
onMounted(() => api("status").catch(() => {}));
watch(
  () => account.value?.mfa?.enabled,
  () => {
    code.value = "";
  },
);
async function save() {
  if (busy.value) return;
  if (next.value !== repeat.value) {
    error.value = "两次输入的密码不一致";
    return;
  }
  busy.value = true;
  try {
    await flushWorkspace();
    await api("status");
    if (account.value?.mfa?.enabled && !code.value) {
      error.value = "请补充动态码或恢复码";
      return;
    }
    await api("change-password", {
      password: password.value,
      newPassword: next.value,
      code: code.value || undefined,
    });
    notifyLogout();
    window.location.reload();
  } catch (e) {
    code.value = "";
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
</script>
<style scoped>
.password-form {
  display: grid;
  gap: 12px;
}
label {
  display: grid;
  gap: 6px;
  font-size: 14px;
}
input {
  background: var(--canvas);
  color: var(--ink);
  border: 1px solid var(--stroke);
  padding: 10px;
  border-radius: 8px;
}
[role="alert"] {
  color: var(--rose);
}
</style>
