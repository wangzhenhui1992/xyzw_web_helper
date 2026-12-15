<template>
  <MyCard status-class="weekly">
    <template #icon>
      <img src="/icons/bronze.png" alt="" />
    </template>
    <template #title>
      <h3>换皮寻宝</h3>
      <p v-if="tokenStore.selectedToken">{{ tokenStore.selectedToken.name }}</p>
    </template>
    <template #badge>
      {{ statusText }}
    </template>
    <template #default>
      <p class="description">
        领取活动奖励和免费珍宝，按每日任务进度将今日寻宝补到 10 次。
        寻宝券不足或进度待确认时停止寻宝。
      </p>
      <div class="outcome" role="status">
        <p v-if="result?.dailyDraws != null">
          今日已完成 {{ result.dailyDraws }}/10 次寻宝
        </p>
        <p v-else>今日寻宝进度待确认</p>
        <template v-if="result">
          <p>本次确认寻宝 {{ result.draws }} 次</p>
          <p v-if="result.drawNote">{{ result.drawNote }}</p>
          <p>
            任务奖励 {{ result.taskRewards }} 次，通行证奖励
            {{ result.passRewards }} 次，签到 {{ result.signDays }} 天。
          </p>
        </template>
      </div>
      <p v-if="errorText" class="outcome error" role="alert">{{ errorText }}</p>
      <details v-if="logs.length" class="run-log">
        <summary>执行记录（{{ logs.length }}）</summary>
        <ul>
          <li v-for="(entry, index) in logs" :key="index" :class="entry.type">
            {{ entry.message }}
          </li>
        </ul>
      </details>
    </template>
    <template #action>
      <a-button
        type="primary"
        size="small"
        :disabled="!connected || running"
        @click="startHunt"
      >
        {{ running ? "寻宝执行中…" : "一键换皮寻宝" }}
      </a-button>
    </template>
  </MyCard>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useTokenStore } from "@/stores/tokenStore";
import { runTreasureHunt } from "@/utils/treasureHunt";
import MyCard from "../Common/MyCard.vue";

const tokenStore = useTokenStore();
const tokenId = computed(() => tokenStore.selectedToken?.id);
const connected = computed(
  () =>
    !!tokenId.value &&
    tokenStore.getWebSocketStatus(tokenId.value) === "connected",
);
const running = ref(false);
const result = ref(null);
const errorText = ref("");
const logs = ref([]);
let runId = 0;

const statusText = computed(() => {
  if (!tokenId.value) return "请先选择账号";
  if (!connected.value) return "账号未连接";
  if (running.value) return "执行中";
  if (errorText.value) return "已停止";
  return result.value ? "本轮结束" : "待执行";
});

function stopRun() {
  runId++;
  running.value = false;
}

watch(
  tokenId,
  () => {
    stopRun();
    result.value = null;
    errorText.value = "";
    logs.value = [];
  },
  { flush: "sync" },
);

watch(
  connected,
  (ready) => {
    if (!ready && running.value) {
      stopRun();
      errorText.value = "账号连接已断开，寻宝已停止。";
    }
  },
  { flush: "sync" },
);

onBeforeUnmount(stopRun);

async function startHunt() {
  if (running.value || !connected.value) return;
  const id = ++runId;
  const shouldStop = () => id !== runId;
  running.value = true;
  logs.value = [];
  result.value = null;
  errorText.value = "";

  try {
    const summary = await runTreasureHunt({
      tokenId: tokenId.value,
      tokenName: tokenStore.selectedToken.name,
      tokenStore,
      shouldStop,
      log(message, type) {
        if (!shouldStop()) logs.value.push({ message, type });
      },
    });
    if (!shouldStop()) result.value = summary;
  } catch (error) {
    if (!shouldStop()) errorText.value = error?.message || "寻宝执行失败";
  } finally {
    if (!shouldStop()) running.value = false;
  }
}
</script>

<style scoped>
.outcome,
.run-log {
  margin-top: var(--spacing-sm);
}

.run-log summary {
  cursor: pointer;
}

.run-log ul {
  max-height: 10rem;
  overflow: auto;
  padding-inline-start: 1.4rem;
  overflow-wrap: anywhere;
}

.error {
  color: var(--error-color);
}

.warning {
  color: var(--warning-color);
}
</style>
