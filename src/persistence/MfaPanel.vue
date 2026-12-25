<template>
  <section aria-label="多因素认证" class="mfa">
    <div class="between">
      <h3>
        多因素认证
        <span class="tag" :class="{ good: mfa.enabled }">{{
          mfa.enabled ? "已开启" : "未开启"
        }}</span>
      </h3>
      <button v-if="!mfa.enabled" class="btn" @click="action = 'start'">
        开启 MFA
      </button>
      <span v-else class="tag" :class="{ warn: mfa.remaining <= 2 }"
        >剩余 {{ mfa.remaining }} 个恢复码</span
      >
    </div>
    <p v-if="!mfa.enabled" class="muted">
      开启后，每次新登录都需输入密码和验证器动态码。
    </p>
    <template v-else>
      <p v-if="mfa.canRebind" class="muted">
        你已使用恢复码。若已丢失原设备，请尽快更换验证器。
      </p>
      <div class="tools">
        <button class="btn" @click="action = 'start'">更换验证器</button>
        <button class="text-btn" @click="action = 'regenerate'">
          重新生成恢复码
        </button>
        <button class="text-btn danger" @click="action = 'disable'">
          关闭 MFA
        </button>
      </div>
    </template>
  </section>
  <NModal
    :show="!!action"
    preset="card"
    :title="title"
    style="width: min(460px, 94vw); max-height: 92vh; overflow: auto"
    :mask-closable="false"
    :closable="!busy && !codes.length"
    :close-on-esc="!busy && !codes.length"
    @update:show="close"
  >
    <div v-if="codes.length" class="today-ui recovery">
      <p role="status">
        {{
          action === "regenerate"
            ? "已生成新恢复码，旧码已失效。"
            : "验证器已绑定。"
        }}其他设备已退出登录。
      </p>
      <p class="muted">
        无法使用验证器时，可用密码和一个恢复码登录。每个码只能使用一次。这组码仅显示一次，请保存在安全的地方。
      </p>
      <div class="recovery-codes">
        <code v-for="(item, index) in codes" :key="index">{{ item }}</code>
      </div>
      <div class="tools">
        <button type="button" class="btn" @click="copy(codes.join('\n'))">
          复制恢复码
        </button>
        <button type="button" class="btn" @click="download">下载恢复码</button>
      </div>
      <button type="button" class="btn primary" @click="close">我已保存</button>
    </div>
    <form
      v-else-if="action"
      class="today-ui verification"
      @submit.prevent="submit"
    >
      <template v-if="setup">
        <p>
          用验证器 App 扫描下方二维码，添加「{{ account.username }}」后输入 6
          位动态码。
        </p>
        <NQrCode
          class="qr"
          :value="setup.uri"
          :size="184"
          :padding="16"
          role="img"
          aria-label="绑定验证器二维码"
        />
        <details>
          <summary>手动输入密钥</summary>
          <p class="muted">
            在验证器中选择基于时间的动态码。请勿分享二维码或密钥。
          </p>
          <code class="secret">{{ setup.secret }}</code>
          <button type="button" class="text-btn" @click="copy(setup.secret)">
            复制密钥
          </button>
        </details>
        <label
          >新验证器动态码
          <input
            v-model.trim="code"
            type="text"
            inputmode="numeric"
            autocomplete="one-time-code"
            pattern="[0-9]{6}"
            maxlength="6"
            required
            :disabled="busy"
            placeholder="6 位数字"
          />
        </label>
        <p class="muted">
          请在 {{ Math.ceil(setup.expiresIn / 60) }} 分钟内完成绑定。{{
            mfa.enabled ? "成功后原验证器和旧恢复码将失效。" : ""
          }}
        </p>
      </template>
      <template v-else>
        <p v-if="action === 'disable'" class="server-warning warn">
          关闭后只需密码即可登录，当前验证器和所有恢复码将失效。
        </p>
        <p v-else-if="action === 'regenerate'">
          生成新恢复码后，所有旧恢复码将立即失效。请准备好保存新码。
        </p>
        <p v-else-if="mfa.enabled">
          请先验证身份。新验证器绑定成功前，原验证器仍可使用。
        </p>
        <p v-else>
          准备好支持动态码的验证器 App（如 Google 或 Microsoft
          Authenticator）。请先确认当前账号密码。
        </p>
        <label
          >当前密码
          <input
            v-model="password"
            type="password"
            autocomplete="current-password"
            maxlength="256"
            required
            :disabled="busy"
          />
        </label>
        <template v-if="mfa.enabled">
          <label
            >动态码或恢复码
            <input
              v-model.trim="code"
              type="text"
              autocomplete="one-time-code"
              autocapitalize="off"
              :spellcheck="false"
              maxlength="24"
              :required="!optionalCode"
              :disabled="busy"
              :placeholder="
                optionalCode ? '选填' : '6 位动态码或一个未用的恢复码'
              "
            />
          </label>
          <p v-if="optionalCode" class="muted">
            使用恢复码后 5 分钟内可留空，超时后请用新的动态码或另一个恢复码。
          </p>
          <p v-else class="muted">
            已使用过的动态码不可重复使用，请等验证器显示新码。
          </p>
        </template>
        <p class="muted">设置成功后，其他设备会退出登录。托管任务继续运行。</p>
      </template>
      <p v-if="error" role="alert">{{ error }}</p>
      <div class="tools">
        <button
          type="submit"
          class="btn"
          :class="action === 'disable' ? 'danger' : 'primary'"
          :disabled="busy"
        >
          {{ busy ? "正在验证…" : submitText }}
        </button>
        <button type="button" class="text-btn" :disabled="busy" @click="close">
          取消
        </button>
      </div>
    </form>
  </NModal>
</template>
<script setup>
import { NQrCode, useMessage } from "naive-ui";
import { computed, onUnmounted, ref, shallowRef } from "vue";
import { account, api, session, updateMfa } from "../tasks/api";

const message = useMessage();
const owner = account.value.id;
const mfa = computed(() => account.value.mfa);
const action = ref("");
const setup = shallowRef(null);
const password = ref("");
const code = ref("");
const codes = ref([]);
const error = ref("");
const busy = ref(false);
const optionalCode = computed(
  () => action.value === "start" && mfa.value.canRebind,
);
const title = computed(() => {
  if (codes.value.length) return "保存一次性恢复码";
  if (action.value === "disable") return "关闭 MFA";
  if (action.value === "regenerate") return "重新生成恢复码";
  return mfa.value.enabled ? "更换验证器" : "开启 MFA";
});
const submitText = computed(() => {
  if (action.value === "disable") return "确认关闭";
  if (action.value === "regenerate") return "确认重新生成";
  return setup.value ? "确认绑定" : "下一步";
});
let timer;
function clearStep() {
  clearTimeout(timer);
  setup.value = null;
  password.value = code.value = error.value = "";
}
function close() {
  if (setup.value && session.value && account.value?.id === owner) {
    // Unconfirmed enrollment also expires on the server if the request fails.
    void api("mfa-cancel", { setupId: setup.value.setupId }).catch(() => {});
  }
  clearStep();
  codes.value = [];
  action.value = "";
}
onUnmounted(close);

async function submit() {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    const result = setup.value
      ? await api("mfa-confirm", {
          setupId: setup.value.setupId,
          code: code.value,
        })
      : await api(`mfa-${action.value}`, {
          password: password.value,
          code: code.value || undefined,
        });
    if (!action.value || account.value?.id !== owner || !session.value) return;
    clearStep();
    updateMfa(result.mfa);
    if (result.setupId) {
      setup.value = result;
      timer = setTimeout(() => {
        clearStep();
        error.value = "绑定已过期，请重新验证身份。";
      }, result.expiresIn * 1000);
      return;
    }
    if (action.value === "disable") {
      message.success("MFA 已关闭，其他设备已退出登录");
      close();
    } else codes.value = result.recoveryCodes;
  } catch (e) {
    code.value = "";
    if (e.status === 410) clearStep();
    error.value = e.status
      ? e.message
      : "未能确认操作结果，请刷新页面检查 MFA 状态。";
  } finally {
    busy.value = false;
  }
}
async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    message.success("已复制，请妥善保管并及时清除剪贴板");
  } catch {
    message.error("复制失败，请选中文本手动复制");
  }
}
function download() {
  const file = new Blob([codes.value.join("\n")], {
    type: "text/plain;charset=utf-8",
  });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = "xyzw-recovery-codes.txt";
  link.click();
  URL.revokeObjectURL(link.href);
}
</script>
<style scoped>
.mfa,
.recovery,
.verification,
label {
  display: grid;
  gap: 12px;
  min-width: 0;
}
.mfa {
  gap: 8px;
}
.mfa .danger,
.verification .danger,
[role="alert"] {
  color: var(--rose);
}
.verification {
  overflow-wrap: anywhere;
}
.verification label {
  gap: 6px;
}
.verification input {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  font-size: 16px;
  background: var(--canvas);
  color: var(--ink);
  border: 1px solid var(--stroke);
  border-radius: 8px;
  padding: 10px;
}
.qr {
  /* Preserve a white margin on all four sides, including in dark mode. */
  box-sizing: content-box;
  justify-self: center;
}
summary {
  cursor: pointer;
  color: var(--teal);
}
.secret {
  display: block;
  overflow-wrap: anywhere;
  user-select: all;
}
.recovery-codes {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 166px), 1fr));
  gap: 6px;
  text-align: center;
  background: var(--canvas);
  border-radius: 10px;
  padding: 12px;
  user-select: all;
}
</style>
