<template>
  <main class="access">
    <section>
      <div class="brand">
        <svg width="40" height="40" viewBox="0 0 44 44" aria-hidden="true">
          <rect width="44" height="44" rx="14" fill="#117967" />
          <path
            d="M5 16Q11 16 14 20Q27 6 39 22Q27 37 14 25Q10 29 5 29Q9 22 5 16Z"
            fill="#fff7df"
          />
          <path d="M15 21Q23 12 31 16Q18 18 24 29Q17 30 15 21" fill="#ffac61" />
          <circle cx="32" cy="21" r="2" fill="#163a34" />
          <circle cx="34" cy="10" r="2" fill="#9de1c8" />
        </svg>
        咸鱼助手
      </div>
      <h1 v-if="challenge">二次验证</h1>
      <h1 v-else>
        {{ !databasePage ? "页面加载失败" : setup ? "设置新密码" : "账号登录" }}
      </h1>
      <p v-if="challenge">
        账号 <strong>{{ username }}</strong> ·
        {{
          recovery
            ? "请输入一组尚未使用的恢复码。"
            : "请输入验证器 App 中的 6 位动态码。"
        }}
      </p>
      <p v-else-if="databasePage">
        {{
          setup
            ? `首次登录，请为 ${username} 设置独立密码。临时密码将立即失效。`
            : initialLock?.sessionExpired
              ? "登录已失效，请重新登录以继续访问当前页面。"
              : "登录后可扫码添加角色、查看进度和管理托管计划。"
        }}
      </p>
      <form v-if="loginAvailable" @submit.prevent="submit(true)">
        <p v-if="account && error" class="warning">{{ error }}</p>
        <p v-if="resumeAt" role="alert" class="warning">
          密码连续输错 3 次，全站暂停新登录 3 小时。预计
          {{ resumeAt }}（北京时间）恢复。
        </p>
        <template v-if="challenge">
          <label>
            {{ recovery ? "恢复码" : "动态码" }}
            <input
              ref="codeInput"
              v-model="code"
              type="text"
              :inputmode="recovery ? 'text' : 'numeric'"
              :autocomplete="recovery ? 'off' : 'one-time-code'"
              :placeholder="recovery ? 'XXXX-XXXX-XXXX-XXXX' : '6 位数字'"
              autocapitalize="off"
              :spellcheck="false"
              aria-describedby="code-help"
              maxlength="32"
              required
              :readonly="pending"
            />
          </label>
          <p id="code-help">
            {{
              recovery
                ? "每组恢复码仅可使用一次，可直接粘贴。"
                : "动态码每 30 秒更新。若当前码已用过，请等下一个。"
            }}
          </p>
        </template>
        <template v-else-if="!setup">
          <label
            >用户名<input
              type="text"
              v-model.trim="username"
              autocomplete="username"
              required
              maxlength="32"
              :readonly="!!account || pending"
              :disabled="!!resumeAt"
          /></label>
          <label
            >密码<input
              v-model="password"
              type="password"
              placeholder="首次登录请输入临时密码"
              maxlength="256"
              required
              autocomplete="current-password"
              :disabled="!!resumeAt"
              :readonly="pending"
          /></label>
        </template>
        <template v-else>
          <label
            >新密码<input
              v-model="next"
              type="password"
              placeholder="10 至 128 个字符"
              autocomplete="new-password"
              required
              minlength="10"
              maxlength="128"
          /></label>
          <label
            >确认新密码<input
              v-model="repeat"
              type="password"
              placeholder="再次输入新密码"
              autocomplete="new-password"
              required
              maxlength="128"
          /></label>
        </template>
        <p v-if="httpSite" class="warning">
          当前使用 HTTP，传输未加密。请在可信网络使用专用密码。
        </p>
        <label v-else-if="!challenge" class="choice"
          ><input
            type="checkbox"
            v-model="remember"
            :disabled="pending || !!resumeAt"
          />信任此设备 30 天</label
        >
        <p v-if="notice" role="alert">{{ notice }}</p>
        <button :disabled="pending || !!resumeAt">
          {{
            resumeAt
              ? "登录已暂停"
              : pending
                ? "正在验证…"
                : challenge
                  ? "验证并登录"
                  : setup
                    ? "保存并登录"
                    : "登录"
          }}
        </button>
        <div v-if="setup || challenge" class="actions">
          <button
            v-if="challenge"
            class="link"
            type="button"
            :disabled="pending"
            @click="switchCode"
          >
            {{ recovery ? "使用动态码" : "使用恢复码" }}
          </button>
          <button type="button" class="link" @click="reset" :disabled="pending">
            返回登录
          </button>
        </div>
      </form>
      <p v-else role="alert">
        {{ notice || "当前地址未启用账号登录，请使用正式服务入口。" }}
      </p>
      <p v-if="loginAvailable && !setup && !challenge">
        普通账号忘记密码或已停用，请联系管理员核实身份，补发临时密码或恢复登录。
      </p>
      <button
        v-if="canRetry"
        class="link"
        type="button"
        :disabled="pending"
        @click="submit(false)"
      >
        重新读取
      </button>
    </section>
  </main>
</template>
<script setup>
import { nextTick, onUnmounted, ref } from "vue";
import { account, httpSite, loginAvailable } from "../tasks/api";
import { databasePage } from "./store";
const props = defineProps({
  retry: Function,
  error: String,
  initialLock: Object,
});
const username = ref(account.value?.username ?? "");
const password = ref("");
const next = ref("");
const repeat = ref("");
const setup = ref(false);
const challenge = ref("");
const recovery = ref(false);
const code = ref("");
const codeInput = ref();
const notice = ref(account.value ? "" : props.error);
const canRetry = ref(!!props.error);
const pending = ref(false);
const remember = ref(false);
const resumeAt = ref("");
let unlockTimer;
let expiryTimer;
function showLock(lock) {
  if (
    !Number.isSafeInteger(lock?.lockedUntil) ||
    !Number.isSafeInteger(lock.retryAfter) ||
    lock.retryAfter <= 0
  )
    return false;
  reset();
  canRetry.value = false;
  resumeAt.value = new Date(lock.lockedUntil).toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    dateStyle: "short",
    timeStyle: "medium",
    hour12: false,
  });
  // Rely on the server's remaining time even if the device clock is off.
  unlockTimer = setTimeout(() => (resumeAt.value = ""), lock.retryAfter * 1000);
  return true;
}
showLock(props.initialLock);
onUnmounted(() => {
  clearTimeout(unlockTimer);
  clearTimeout(expiryTimer);
});
function reset() {
  clearTimeout(expiryTimer);
  challenge.value = code.value = "";
  recovery.value = false;
  setup.value = false;
  password.value = next.value = repeat.value = notice.value = "";
}
function switchCode() {
  code.value = notice.value = "";
  recovery.value = !recovery.value;
  nextTick(() => codeInput.value?.focus());
}
function promptMfa(result) {
  reset();
  canRetry.value = false;
  challenge.value = result.challenge;
  nextTick(() => codeInput.value?.focus());
  expiryTimer = setTimeout(() => {
    if (pending.value) return;
    reset();
    notice.value = "二次验证已过期，请重新输入密码。";
  }, result.expiresIn * 1000);
}
async function submit(login) {
  if (pending.value || resumeAt.value) return;
  if (!databasePage) return window.location.reload();
  if (setup.value && next.value !== repeat.value) {
    notice.value = "两次输入的密码不一致";
    return;
  }
  let credentials = null;
  if (login && challenge.value) {
    const value = recovery.value
      ? code.value.replace(/[\s-]/g, "").toUpperCase()
      : code.value.replace(/\s/g, "");
    if (
      recovery.value ? !/^[0-9A-F]{16}$/.test(value) : !/^\d{6}$/.test(value)
    ) {
      notice.value = recovery.value ? "请检查 16 位恢复码" : "请输入 6 位数字";
      codeInput.value?.select();
      return;
    }
    credentials = { challenge: challenge.value, code: value };
  } else if (login) {
    credentials = {
      username: username.value,
      password: password.value,
      remember: remember.value,
      ...(setup.value ? { newPassword: next.value } : {}),
    };
  }
  pending.value = true;
  notice.value = "";
  try {
    const result = await props.retry(credentials);
    if (result?.requireMfa) {
      promptMfa(result);
      return;
    }
    if (result?.requireChange) {
      setup.value = true;
      canRetry.value = false;
      return;
    }
    reset();
  } catch (e) {
    if (e.status === 404 && credentials) {
      reset();
      notice.value =
        "入口已失效，请在同一浏览器的新标签页打开原专用地址，再回到这里登录。";
      return;
    }
    if ((e.status === 429 || e.status === 401) && showLock(e)) return;
    if (
      e.status === 401 ||
      e.status === 410 ||
      (e.status === 429 && e.retryAfter)
    )
      reset();
    else if (challenge.value) {
      code.value = "";
      nextTick(() => codeInput.value?.focus());
    }
    canRetry.value = !e.status || e.status >= 500;
    notice.value = e.message;
  } finally {
    pending.value = false;
  }
}
</script>
<style scoped>
.access {
  position: fixed;
  inset: 0;
  display: grid;
  place-items: center;
  z-index: 2147483647;
  overflow: auto;
  background:
    radial-gradient(circle at 25% 0, #e1f3ec, transparent 55%), #f2f7f6;
  color: #17313b;
  font:
    14px/1.65 system-ui,
    sans-serif;
  padding: 20px;
}
section {
  box-sizing: border-box;
  width: min(100%, 420px);
  padding: clamp(24px, 6vw, 38px);
  border: 1px solid #d9e7e5;
  background: #fff;
  border-radius: 20px;
  box-shadow: 0 14px 50px #16342c0d;
}
.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  font-weight: 700;
  font-size: 19px;
}
h1 {
  font-size: 25px;
  line-height: 1.4;
  margin: 26px 0 7px;
}
p {
  margin: 0;
  color: #5e7279;
  overflow-wrap: anywhere;
}
form {
  display: grid;
  gap: 16px;
  margin-top: 22px;
}
label {
  display: grid;
  gap: 6px;
  color: #2c454a;
  font-weight: 550;
}
input:not([type="checkbox"]),
button {
  display: block;
  width: 100%;
  box-sizing: border-box;
  border-radius: 9px;
  font: inherit;
  min-height: 44px;
  padding: 10px 13px;
}
input:not([type="checkbox"]) {
  border: 1px solid #cddbd8;
  background: white;
  color: #163330;
  font-weight: 400;
  font-size: 16px;
}
input:focus-visible {
  outline: 2px solid #178976;
  outline-offset: 1px;
}
input::placeholder {
  font-size: 14px;
  color: #829390;
}
.choice {
  display: flex;
  align-items: center;
  font-weight: 400;
  color: #4b605e;
}
.actions {
  display: flex;
}
.actions button {
  padding-inline: 4px;
}
#code-help {
  font-size: 13px;
  margin-top: -8px;
}
input[type="checkbox"] {
  accent-color: #087960;
}
button {
  background: #087960;
  color: white;
  font-weight: 650;
  border: none;
  cursor: pointer;
  font-size: 15px;
}
button:hover {
  background: #086b57;
}
button:disabled {
  cursor: not-allowed;
  opacity: 0.7;
}
.link,
.link:hover {
  color: #087960;
  background: transparent;
}
.warning {
  border-radius: 8px;
  padding: 10px 12px;
  background: #fff6e7;
  color: #88581c;
  font-size: 13px;
}
[role="alert"] {
  color: #b33241;
}
</style>
<style>
body.workspace-locked > :not(.access-host) {
  display: none !important;
}
</style>
