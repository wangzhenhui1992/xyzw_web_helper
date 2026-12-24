<template>
  <n-card title="篝火营地" size="small" class="camp-automation">
    <p class="round-hint">
      自己打 1 场只使用基础次数，不用道具、不领奖。达到 10 场或 3
      胜就停止。阵容仅用于本机操作，不会更改托管计划。
    </p>
    <CampSettingsFields
      :settings="settings"
      :disabled="!tokenId || Boolean(running)"
      @update:settings="saveSettings"
    />
    <div class="actions">
      <n-button
        type="primary"
        :disabled="!connected || Boolean(running) || unknown"
        :loading="running === 'one'"
        @click="round(false)"
        >自己打 1 场</n-button
      >
      <n-button :disabled="!connected || Boolean(running)" @click="round(true)"
        >核实营地进度</n-button
      >
      <n-text v-if="unknown" type="warning"
        >上次回执不完整，请先核实进度。</n-text
      >
    </div>
    <p class="round-hint">
      自动挑战并领奖会连续执行，通常最多 10 场或 3 胜，有对应特权时最多 15 场或
      5 胜。只想打一次请使用上方按钮。
    </p>
    <div class="actions">
      <n-button
        :loading="running === 'challenge'"
        :disabled="!connected || Boolean(running) || unknown"
        @click="run(false)"
      >
        自动挑战并领奖
      </n-button>
      <n-button
        :loading="running === 'claim'"
        :disabled="!connected || Boolean(running) || unknown"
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
import { computed, inject, onBeforeUnmount, onMounted, ref } from "vue";
import { appStorage } from "@/persistence/store";
import { useTokenStore } from "@/stores/tokenStore";
import { gameConfig } from "@/tasks/config.js";
import { campAttacks, campProgress } from "@/tasks/contests.js";
import { campUnverified, recordCamp } from "@/tasks/foreground";
import { CAMP_DEFAULTS, runCampChallenge } from "@/utils/campChallenge.js";
import { runWithDailyTaskLock } from "@/utils/dailyTaskState";
import CampSettingsFields from "./CampSettingsFields.vue";

const props = defineProps({ tokenId: String });
const emit = defineEmits(["snapshot"]);
const tokenStore = useTokenStore();
const backend = inject("automation", null);
const unknown = ref(campUnverified(props.tokenId, backend?.state.value.runs));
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

function campSession(id) {
  const client = tokenStore.getWebSocketClient(id);
  const now = () => client.serverTime || Date.now();
  const expected =
    backend?.state.value.roles.find((r) => r.id === id)?.gameId ??
    tokenStore.selectedToken?.roleId;
  const read = async (cmd, args = {}, timeout = 15000) => {
    if (
      !active ||
      !connected.value ||
      tokenStore.selectedToken?.id !== id ||
      client !== tokenStore.getWebSocketClient(id)
    )
      throw new Error("当前角色已切换");
    const response = await tokenStore.sendMessageWithPromise(
      id,
      cmd,
      args,
      timeout,
    );
    if (
      cmd === "club_getinfo" &&
      active &&
      tokenStore.selectedToken?.id === id &&
      client === tokenStore.getWebSocketClient(id) &&
      response?.siege?.attackMap &&
      (!expected ||
        response.siege.roleId == null ||
        String(response.siege.roleId) === String(expected))
    )
      emit("snapshot", id, response);
    return response;
  };
  async function verify() {
    const { role } = await read("role_getroleinfo");
    if (
      !role ||
      (expected && String(role.roleId ?? role.id) !== String(expected))
    )
      throw new Error("角色身份不一致，请重新验证登录");
    return role;
  }
  return { read, verify, now };
}
async function round(readOnly) {
  if (running.value || !connected.value || (unknown.value && !readOnly)) return;
  const id = props.tokenId;
  const { read, verify, now } = campSession(id);
  const start = Date.now();
  const saved = { ...settings.value };
  logs.value = [];
  running.value = readOnly ? "read" : "one";
  let sent = false;
  try {
    const result = await runWithDailyTaskLock(id, async () => {
      const { raw } = await gameConfig();
      const role = await verify();
      if (readOnly)
        return campProgress(await read("club_getinfo"), role, raw, now());
      return campAttacks({
        role,
        settings: saved,
        config: raw,
        now,
        read,
        singleRound: true,
        write: (cmd, args, guard) => {
          guard();
          sent = true;
          return read(cmd, args);
        },
      });
    });
    unknown.value =
      result.status === "deferred" ||
      (unknown.value &&
        !["available", "checked", "completed"].includes(result.status));
    log(result.reason, unknown.value ? "warning" : "info");
    recordCamp(
      id,
      unknown.value
        ? { status: "deferred", reason: "挑战回执尚未核实，请先读取营地进度" }
        : result,
      start,
    );
  } catch (error) {
    log(error.message || "未能核实营地进度", "error");
    if (sent) {
      unknown.value = true;
      recordCamp(
        id,
        { status: "deferred", reason: "挑战回执尚未核实，请先读取营地进度" },
        start,
      );
    }
  } finally {
    running.value = "";
  }
}

async function run(rewardsOnly) {
  if (!connected.value || running.value || unknown.value) return;
  const tokenId = props.tokenId;
  running.value = rewardsOnly ? "claim" : "challenge";
  logs.value = [];
  try {
    const { read, verify, now } = campSession(tokenId);
    const saved = { ...CAMP_DEFAULTS, ...readSettings() };
    const result = await runWithDailyTaskLock(tokenId, async () => {
      await verify();
      return runCampChallenge({
        tokenId,
        settings: saved,
        send: read,
        now,
        shouldStop: () =>
          !active ||
          tokenStore.selectedToken?.id !== tokenId ||
          !connected.value,
        rewardsOnly,
        log,
      });
    });
    log(
      `本次挑战 ${result.attacks} 次，领取奖励 ${result.claimed} 项。`,
      "info",
    );
    recordCamp(
      tokenId,
      {
        status: "checked",
        reason: `本机挑战 ${result.attacks} 次，领取 ${
          result.claimed
        } 项，请同步最新进度`,
      },
      Date.now(),
      rewardsOnly ? "camp" : "camp-attack",
    );
  } catch (error) {
    if (!rewardsOnly) {
      unknown.value = true;
      recordCamp(
        tokenId,
        { status: "deferred", reason: "本机营地执行中断，请先核实进度" },
        Date.now(),
      );
    }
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
.round-hint {
  font-size: 13px;
  margin: 0 0 12px;
  line-height: 1.6;
  color: var(--sub);
}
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
