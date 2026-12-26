<template>
  <MyCard class="monthly-tasks" :status-class="monthActivity ? 'active' : ''">
    <template #icon>
      <img src="/icons/1736425783912140.png" alt="月度任务" />
    </template>
    <template #title>
      <h3>月度任务</h3>
      <p>进度与一键补齐</p>
    </template>
    <template #badge>
      <span v-if="remainingDays > 0">剩余 {{ remainingDays }} 天</span>
      <span v-else>本月最后一天</span>
    </template>
    <template #default>
      <div class="monthly-row">
        <div class="row-title">钓鱼进度</div>
        <div class="row-value">
          <span v-if="locks.fish">{{ locks.fish }}</span>
          <span v-else-if="fishNum === null">待核实</span>
          <template v-else
            >{{ fishNum }} / {{ FISH_TARGET }}（{{ fishPercent }}%）</template
          >
        </div>
      </div>
      <div class="monthly-row">
        <div class="row-title">竞技场进度</div>
        <div class="row-value">
          <span v-if="locks.arena">{{ locks.arena }}</span>
          <span v-else-if="arenaNum === null">待核实</span>
          <template v-else
            >{{ arenaNum }} / {{ ARENA_TARGET }}（{{
              arenaPercent
            }}%）</template
          >
          <span
            v-if="!locks.arena && !isArenaActivityOpen"
            class="status-indicator closed"
            >(当前未在开放时间)</span
          >
        </div>
      </div>
      <div class="action-row">
        <button
          class="action-button secondary"
          :disabled="busy"
          @click="fetchMonthlyActivity"
        >
          {{ monthLoading ? "刷新中..." : "刷新进度" }}
        </button>

        <n-button-group v-if="!locks.fish">
          <n-button
            class="action-button"
            :disabled="busy || fishNum === null"
            @click="topUpMonthly('fish')"
          >
            {{ fishToppingUp ? "补齐中..." : "钓鱼补齐" }}
          </n-button>
          <n-dropdown
            :options="fishMoreOptions"
            trigger="click"
            @select="onFishMoreSelect"
          >
            <n-button :disabled="busy || fishNum === null">▾</n-button>
          </n-dropdown>
        </n-button-group>

        <n-button-group v-if="!locks.arena">
          <n-button
            class="action-button"
            :disabled="busy || arenaNum === null || !isArenaActivityOpen"
            @click="topUpMonthly('arena')"
          >
            {{ arenaToppingUp ? "补齐中..." : "竞技场补齐" }}
          </n-button>
          <n-dropdown
            :options="arenaMoreOptions"
            trigger="click"
            @select="onArenaMoreSelect"
          >
            <n-button
              :disabled="busy || arenaNum === null || !isArenaActivityOpen"
              >▾</n-button
            >
          </n-dropdown>
        </n-button-group>
      </div>
      <p class="description muted">
        补齐规则：让“当前天数比例”和“完成比例”一致；若无剩余天数则按满额（{{
          FISH_TARGET
        }}/{{ ARENA_TARGET }}）计算。
      </p>
    </template>
  </MyCard>
</template>

<script setup>
import { useMessage } from "naive-ui";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useGameClock } from "@/composables/useGameClock.js";
import { useTokenStore } from "@/stores/tokenStore";
import { taskLocks } from "@/tasks/unlocks.js";
import { ARENA_TARGET, FISH_TARGET } from "@/utils/batch/constants.js";
import { runWithDailyTaskLock } from "@/utils/dailyTaskState.js";
import { arenaOpen, monthInfo } from "@/utils/gameWindows.js";
import {
  monthlyProgress,
  topUpMonthly as runMonthly,
} from "@/utils/monthlyTopUp.js";
import { roleOperation } from "@/utils/roleOperation.js";
import MyCard from "../Common/MyCard.vue";

const tokenStore = useTokenStore();
const message = useMessage();
const locks = computed(() => taskLocks(tokenStore.gameData?.roleInfo?.role));

const monthLoading = ref(false);
const fishToppingUp = ref(false);
const arenaToppingUp = ref(false);
const monthActivity = ref(null);
const busy = computed(
  () => monthLoading.value || fishToppingUp.value || arenaToppingUp.value,
);
const time = useGameClock();
const remainingDays = computed(() => {
  const { day, days } = monthInfo(time.value);
  return days - day;
});
const progress = (type, at) =>
  monthlyProgress(
    monthActivity.value,
    type,
    at,
    tokenStore.selectedToken?.roleId ??
      tokenStore.gameData?.roleInfo?.role?.roleId,
  );
const fishNum = computed(() => progress("fish", time.value)?.num ?? null);
const arenaNum = computed(() => progress("arena", time.value)?.num ?? null);
const fishPercent = computed(() =>
  Math.min(100, Math.round((fishNum.value / FISH_TARGET) * 100)),
);
const arenaPercent = computed(() =>
  Math.min(100, Math.round((arenaNum.value / ARENA_TARGET) * 100)),
);
const isArenaActivityOpen = computed(() => arenaOpen(time.value));
const fishMoreOptions = [{ label: "一键完成", key: "complete-fish" }];
const arenaMoreOptions = [{ label: "一键完成", key: "complete-arena" }];
const onFishMoreSelect = (key) => {
  if (key === "complete-fish") return topUpMonthly("fish", true);
};
const onArenaMoreSelect = (key) => {
  if (key === "complete-arena") return topUpMonthly("arena", true);
};
const isConnected = computed(
  () =>
    !!tokenStore.selectedToken &&
    tokenStore.getWebSocketStatus(tokenStore.selectedToken.id) === "connected",
);
let disposed = false;
onBeforeUnmount(() => {
  disposed = true;
});
function operationFor(tokenId) {
  return roleOperation({
    tokenStore,
    tokenId,
    stopped: () =>
      disposed ||
      tokenStore.selectedToken?.id !== tokenId ||
      !isConnected.value,
  });
}
async function fetchMonthlyActivity() {
  if (!isConnected.value || busy.value) return;
  monthLoading.value = true;
  try {
    const result = await operationFor(tokenStore.selectedToken.id).send(
      "activity_get",
    );
    monthActivity.value = result?.activity ?? result;
  } catch (e) {
    monthActivity.value = null;
    if (!disposed) message.error(e.message);
  } finally {
    monthLoading.value = false;
  }
}
async function topUpMonthly(type, complete = false) {
  if (busy.value || !isConnected.value || locks.value[type]) return;
  const previous = progress(type, Date.now());
  if (!previous) return message.warning("请先刷新月度进度");
  const running = type === "fish" ? fishToppingUp : arenaToppingUp;
  running.value = true;
  try {
    const { id, roleId } = tokenStore.selectedToken;
    const operation = operationFor(id);
    const role = (await operation.send("role_getroleinfo"))?.role;
    if (taskLocks(role)[type]) throw new Error(taskLocks(role)[type]);
    const result = await runWithDailyTaskLock(id, () =>
      runMonthly({
        operation,
        role,
        roleId,
        type,
        complete,
        previous,
        onActivity: (activity) => {
          monthActivity.value = activity;
        },
      }),
    );
    if (!disposed)
      message[result.status === "completed" ? "success" : "warning"](
        result.reason,
      );
  } catch (e) {
    monthActivity.value = null;
    if (!disposed) message.warning(`${e.message}，请刷新进度后核实`);
  } finally {
    running.value = false;
  }
}
watch(
  isConnected,
  (connected) => {
    if (connected) fetchMonthlyActivity();
    else monthActivity.value = null;
  },
  { immediate: true },
);

defineExpose({ fetchMonthlyActivity });
</script>

<style scoped lang="scss">
.monthly-row {
  display: flex;
  justify-content: space-between;
  margin-bottom: var(--spacing-xs);
  font-size: var(--font-size-sm);
}
.description.muted {
  color: var(--text-tertiary);
  margin-top: var(--spacing-sm);
}
.action-row {
  display: flex;
  gap: var(--spacing-sm);
  .action-button {
    flex: 1;
  }
}

.action-button {
  width: 100%;
  padding: var(--spacing-sm) var(--spacing-md);
  border: none;
  border-radius: var(--border-radius-medium);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  cursor: pointer;
  transition: all var(--transition-fast);
  background: var(--primary-color);
  color: #fff;
  &:hover:not(:disabled) {
    background: var(--primary-color-hover);
    transform: translateY(-1px);
  }
  &:disabled {
    background: var(--bg-tertiary);
    color: var(--text-tertiary);
    cursor: not-allowed;
  }
  &.secondary {
    background: var(--secondary-color);
    &:hover:not(:disabled) {
      background: var(--secondary-color-hover);
    }
  }
}

.status-indicator {
  font-size: var(--font-size-xs);
  margin-left: var(--spacing-xs);
  &.open {
    color: var(--success-color, #059669);
  }
  &.closed {
    color: var(--error-color, #dc2626);
  }
}
</style>
