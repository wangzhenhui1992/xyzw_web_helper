<template>
  <section class="today-ui login-notice" aria-label="登录安全提醒">
    <div class="between server-warning notice">
      <div class="details" role="status">
        <p>
          <strong
            >登录安全提醒<span v-if="notice.count > 1"
              >（{{ notice.count }} 条未读）</span
            ></strong
          >
          密码连续输错 3 次，系统{{ active ? "已" : "曾" }}暂停新登录 3
          小时。已登录设备和托管不受影响。
        </p>
        <p>
          最近触发 {{ time(notice.lockedAt) }} ·
          {{ active ? "预计恢复" : "已恢复" }}
          {{ time(notice.lockedUntil) }}（北京时间）
        </p>
        <p v-if="failed" role="alert">未能标为已读，请重试。</p>
      </div>
      <button class="btn" type="button" :disabled="saving" @click="acknowledge">
        {{ saving ? "正在保存…" : "我知道了" }}
      </button>
    </div>
  </section>
</template>

<script setup>
import { onUnmounted, ref } from "vue";
import { acknowledgeLoginNotice } from "@/tasks/api";
import { gameTime } from "@/tasks/plan";

const props = defineProps({ notice: { type: Object, required: true } });
const time = (at) => gameTime(at).slice(0, 19).replace("T", " ");
const remaining = Number.isFinite(props.notice.retryAfter)
  ? props.notice.retryAfter * 1000
  : props.notice.lockedUntil - Date.now();
const active = ref(remaining > 0);
if (active.value) {
  const timer = setTimeout(() => (active.value = false), remaining);
  onUnmounted(() => clearTimeout(timer));
}
const saving = ref(false);
const failed = ref(false);
async function acknowledge() {
  if (saving.value) return;
  saving.value = true;
  failed.value = false;
  try {
    await acknowledgeLoginNotice(props.notice.lockedAt);
  } catch {
    failed.value = true;
  } finally {
    saving.value = false;
  }
}
</script>

<style scoped>
.login-notice {
  max-width: 1920px;
  margin: auto;
  padding: 12px 2% 0;
}
.notice {
  background: var(--sand);
  border-inline-start: 3px solid var(--amber);
}
.details {
  flex: 1 1 460px;
}
strong {
  font-size: 15px;
  margin-inline-end: 8px;
}
.btn {
  margin-inline-start: auto;
}
</style>
