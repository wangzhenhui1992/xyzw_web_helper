<template>
  <n-card title="篝火营地" size="small" class="camp-automation">
    <CampSettingsFields
      :settings="settings"
      :disabled="!tokenId || Boolean(running)"
      @update:settings="saveSettings"
    />
    <div class="actions">
      <n-button
        type="primary"
        :loading="running === 'challenge'"
        :disabled="!connected || Boolean(running)"
        @click="run(false)"
      >
        自动挑战并领奖
      </n-button>
      <n-button
        :loading="running === 'claim'"
        :disabled="!connected || Boolean(running)"
        @click="run(true)"
      >
        仅领取奖励
      </n-button>
      <n-text depth="3">
        {{
          connected
            ? "每日任务启用篝火后会沿用这些设置。"
            : "连接账号后可挑战和领奖。"
        }}
      </n-text>
    </div>
    <div
      v-if="logs.length"
      class="camp-log"
      role="log"
      aria-label="篝火执行记录"
    >
      <div v-for="(line, i) in logs" :key="i">
        <n-text :type="line.type">{{ line.message }}</n-text>
      </div>
    </div>
  </n-card>
</template>

<script setup>
import { useMessage } from "naive-ui";
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { appStorage } from "@/persistence/store";
import { useTokenStore } from "@/stores/tokenStore";
import { CAMP_DEFAULTS, runCampChallenge } from "@/utils/campChallenge.js";
import { runWithDailyTaskLock } from "@/utils/dailyTaskState";
import CampSettingsFields from "./CampSettingsFields.vue";

const props = defineProps({ tokenId: String });
const tokenStore = useTokenStore();
const message = useMessage();
const settings = ref({ ...CAMP_DEFAULTS });
const running = ref("");
const logs = ref([]);
const connected = computed(
  () =>
    props.tokenId &&
    tokenStore.getWebSocketStatus(props.tokenId) === "connected",
);
let active = true;

function readSettings() {
  return JSON.parse(
    appStorage.getItem(`daily-settings:${props.tokenId}`) || "{}",
  );
}

function loadSettings() {
  if (!props.tokenId) return;
  try {
    settings.value = { ...CAMP_DEFAULTS, ...readSettings() };
  } catch {
    message.error("读取篝火设置失败");
  }
}

function saveSettings(next) {
  if (!props.tokenId) return;
  try {
    const saved = readSettings();
    for (const key of Object.keys(CAMP_DEFAULTS)) {
      if (next[key] !== settings.value[key]) saved[key] = next[key];
    }
    appStorage.setItem(
      `daily-settings:${props.tokenId}`,
      JSON.stringify(saved),
    );
    settings.value = { ...CAMP_DEFAULTS, ...saved };
  } catch {
    message.error("保存篝火设置失败");
  }
}

function onStorage(event) {
  if (!event.key || event.key === `daily-settings:${props.tokenId}`)
    loadSettings();
}

function log(message, type) {
  if (active) logs.value.push({ message, type });
}

async function run(rewardsOnly) {
  if (!connected.value || running.value) return;
  const tokenId = props.tokenId;
  running.value = rewardsOnly ? "claim" : "challenge";
  logs.value = [];
  try {
    const result = await runWithDailyTaskLock(tokenId, () =>
      runCampChallenge({
        tokenId,
        settings: { ...CAMP_DEFAULTS, ...readSettings() },
        send: (cmd, params, timeout) =>
          tokenStore.sendMessageWithPromise(tokenId, cmd, params, timeout),
        now: () =>
          tokenStore.wsConnections?.[tokenId]?.client?.serverTime ?? Date.now(),
        shouldStop: () =>
          !active ||
          tokenStore.selectedToken?.id !== tokenId ||
          !connected.value,
        rewardsOnly,
        log,
      }),
    );
    log(
      `本次挑战 ${result.attacks} 次，领取奖励 ${result.claimed} 项。`,
      "info",
    );
  } catch (error) {
    log(error.message || "篝火任务执行失败", "error");
  } finally {
    running.value = "";
  }
}

onMounted(() => {
  loadSettings();
  window.addEventListener("storage", onStorage);
});

onBeforeUnmount(() => {
  active = false;
  window.removeEventListener("storage", onStorage);
});
</script>

<style scoped>
.camp-automation {
  margin-bottom: 16px;
}

.actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
  margin-top: 14px;
}

.camp-log {
  margin-top: 12px;
  max-height: 11em;
  overflow: auto;
  font-size: 13px;
}
</style>
