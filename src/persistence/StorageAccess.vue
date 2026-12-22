<template>
  <main class="access">
    <section>
      <div class="logo">
        <img src="/icons/xiaoyugan.png" alt="" width="28" /> 咸鱼助手
      </div>
      <h1>{{ databasePage ? "连接个人数据库" : "页面加载失败" }}</h1>
      <p v-if="databasePage">
        验证后即可扫码添加角色，或查看已保存的进度和设置。登录资料加密保存，自动执行需逐个角色授权。
      </p>
      <form v-if="secure && databasePage" @submit.prevent="submit(true)">
        <label
          >管理密钥<input
            required
            autocomplete="off"
            type="password"
            v-model="key"
            placeholder="输入服务器 admin.key 中的密钥"
        /></label>
        <label class="choice"
          ><input type="checkbox" v-model="remember" />信任此设备 30
          天，重新打开自动连接</label
        >
        <button :disabled="pending">
          {{ pending ? "正在验证…" : "连接托管服务" }}
        </button>
      </form>
      <p v-else-if="databasePage">
        当前连接不安全，请从 HTTPS 或 SSH 隧道进入。
      </p>
      <p v-if="notice" role="alert">{{ notice }}</p>
      <button
        v-if="notice"
        type="button"
        class="retry"
        :disabled="pending"
        @click="submit(false)"
      >
        重新读取
      </button>
    </section>
  </main>
</template>
<script setup>
import { ref } from "vue";
import { secure } from "../tasks/api";
import { databasePage } from "./store";
const props = defineProps({ retry: Function, error: String });
const notice = ref(props.error);
const key = ref("");
const remember = ref(false);
const pending = ref(false);
async function submit(login) {
  if (pending.value) return;
  pending.value = true;
  try {
    if (!databasePage) return window.location.reload();
    await props.retry(
      login ? { key: key.value.trim(), remember: remember.value } : null,
    );
  } catch (e) {
    notice.value = e.message;
  } finally {
    key.value = "";
    pending.value = false;
  }
}
</script>
<style scoped>
.access {
  position: fixed;
  inset: 0;
  z-index: 2147483647;
  display: grid;
  place-items: center;
  background: #f2f7f6;
  color: #183337;
  font:
    14px/1.7 system-ui,
    sans-serif;
  overflow: auto;
  padding: 16px;
}
section {
  background: white;
  border-radius: 20px;
  box-shadow: 0 14px 60px #193f3914;
  border: 1px solid #d5e5e2;
  max-width: 408px;
  padding: 30px;
}
.logo,
.choice {
  display: flex;
  align-items: center;
  gap: 8px;
}
.logo {
  color: #087960;
  font-size: 16px;
  font-weight: 650;
}
h1 {
  margin: 18px 0 10px;
  font-size: 24px;
}
p {
  color: #5c6f74;
  margin: 0 0 20px;
}
input[type="password"],
button {
  display: block;
  box-sizing: border-box;
  width: 100%;
  padding: 12px;
  border-radius: 9px;
  font-size: 14px;
}
input[type="password"] {
  margin: 6px 0 15px;
  border: 1px solid #b7cbc7;
  background: white;
  color: #15312a;
}
.choice {
  font-size: 13px;
}
button {
  margin: 18px 0 0;
  border: none;
  color: #fff;
  background: #087960;
  cursor: pointer;
}
.retry {
  background: #e7f6ef;
  color: #116956;
}
[role="alert"] {
  margin: 12px 0;
  color: #b54438;
}
</style>

<style>
body.workspace-locked > :not(.access-host) {
  display: none !important;
}
</style>
