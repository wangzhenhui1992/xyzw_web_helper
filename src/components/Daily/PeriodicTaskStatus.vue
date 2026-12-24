<template>
  <section
    class="status-card periodic-task"
    :class="{ 'periodic-dark': isDark }"
    aria-label="周期奖励"
  >
    <div class="card-header">
      <img src="/icons/174023274867420.png" alt="" class="status-icon" />
      <div class="status-info">
        <h3>周期奖励</h3>
        <p>{{ tokenStore.selectedToken?.name || "请先选择角色" }}</p>
      </div>
    </div>

    <div class="periodic-groups" aria-label="周期任务分组">
      <button
        v-for="group in groups"
        :key="group.id"
        type="button"
        :aria-pressed="selectedGroup === group.id"
        :disabled="busy"
        @click="selectedGroup = group.id"
      >
        {{ group.name }}
      </button>
    </div>
    <p class="periodic-description">{{ groupDefinition.description }}</p>
    <p v-if="!isConnected" class="periodic-notice">
      当前角色未连接，请先连接后执行。
    </p>
    <p
      v-if="busy && activeRun.tokenId !== selectedTokenId"
      class="periodic-notice"
    >
      正在停止「{{ activeRun.tokenName }}」的任务，请稍候。
    </p>

    <n-progress
      type="line"
      :percentage="currentRun?.progress || 0"
      :show-indicator="false"
      :height="8"
    />
    <p class="periodic-summary" role="status">{{ summaryText }}</p>

    <ul class="periodic-results">
      <li v-for="task in displayedTasks" :key="task.id" class="periodic-result">
        <div class="periodic-result-heading">
          <strong>{{ task.name }}</strong>
          <span class="periodic-state" :data-status="task.status">{{
            statusLabels[task.status]
          }}</span>
        </div>
        <p>{{ task.reason }}</p>
        <ul v-if="task.details?.progress" class="periodic-monthly">
          <li v-for="item in task.details.progress" :key="item.type">
            {{ item.name }}：{{ item.num ?? "未知" }} /
            {{ item.target ?? "未知" }}，剩余 {{ item.remaining ?? "未知" }}
            <span v-if="item.reached === null">（暂无数据）</span>
          </li>
        </ul>
      </li>
    </ul>

    <div class="periodic-actions">
      <n-button
        type="primary"
        :disabled="busy || !isConnected || allLocked"
        @click="runGroup"
      >
        {{ groupDefinition.action }}
      </n-button>
      <n-button
        v-if="busy"
        :disabled="activeRun.stopRequested"
        @click="requestStop"
      >
        {{ activeRun.stopRequested ? "正在停止" : "停止" }}
      </n-button>
    </div>
    <details class="periodic-logs">
      <summary>执行日志（{{ currentRun?.logs.length || 0 }}）</summary>
      <ol v-if="currentRun?.logs.length">
        <li
          v-for="(entry, index) in currentRun.logs"
          :key="index"
          :data-type="entry.type"
        >
          <time>{{ entry.time }}</time> {{ entry.message }}
        </li>
      </ol>
      <p v-else>本角色尚无本组执行日志。</p>
    </details>
  </section>
</template>

<script setup>
import { computed, onUnmounted, reactive, ref, shallowRef, watch } from "vue";
import { useTheme } from "@/composables/useTheme";
import { useTokenStore } from "@/stores/tokenStore";
import { taskLocks } from "@/tasks/unlocks.js";
import { PeriodicTaskRunner, periodicTasks } from "@/utils/periodicTaskRunner";

const tokenStore = useTokenStore();
const { isDark } = useTheme();
const groups = [
  {
    id: "weekly",
    name: "每周任务",
    action: "领取周常奖励",
    description: "检查周积分和深海灯神本周免费奖励。",
  },
  {
    id: "rewards",
    name: "活动奖励",
    action: "领取活动奖励",
    description: "领取怪异塔免费积累、已达标任务与功法挂机收益。",
  },
  {
    id: "monthly",
    name: "月度进度",
    action: "检查月度进度",
    description: "检查三类月度进度；达标奖励由游戏自动发放。",
  },
];
const statusLabels = {
  unknown: "尚未检查",
  completed: "已确认",
  skipped: "无需领取",
  locked: "未解锁",
  deferred: "暂无结果",
  failed: "失败",
};
const selectedGroup = ref("weekly");
const runs = reactive({});
const activeRun = shallowRef(null);
const selectedTokenId = computed(() => tokenStore.selectedToken?.id);
const isConnected = computed(
  () =>
    selectedTokenId.value &&
    tokenStore.getWebSocketStatus(selectedTokenId.value) === "connected",
);
const busy = computed(() => activeRun.value !== null);
const groupDefinition = computed(() =>
  groups.find((group) => group.id === selectedGroup.value),
);
const currentRun = computed(
  () => runs[selectedTokenId.value]?.[selectedGroup.value],
);
const locks = computed(() => {
  const role = tokenStore.gameData?.roleInfo?.role;
  return role ? taskLocks(role) : {};
});
const displayedTasks = computed(() =>
  periodicTasks
    .filter((task) => task.group === selectedGroup.value)
    .map((task) => {
      const item = currentRun.value?.results[task.id];
      const reason = locks.value[task.id] || (item?.locked && item.reason);
      if (reason) return { ...task, status: "locked", reason };
      return (
        item ?? {
          ...task,
          status: "unknown",
          reason: "执行后显示服务器确认的结果。",
        }
      );
    }),
);
const allLocked = computed(() =>
  displayedTasks.value.every((t) => locks.value[t.id]),
);
const summaryText = computed(() => {
  const run = currentRun.value;
  if (!run) return "尚未检查，进度以本次服务器查询为准。";
  if (run.running)
    return run.stopRequested
      ? "正在停止，等待已发出请求确认。"
      : `执行中 ${run.progress}%`;
  if (run.error) return `执行未完成：${run.error}`;
  if (run.summary?.stopped) return "已停止，可查看已确认结果后重新执行。";
  if (run.summary?.incomplete)
    return `本次检查结束，${run.summary.incomplete} 项暂无结果。`;
  return "本次检查完成，详情见下方结果。";
});

const requestStop = () => {
  if (activeRun.value) activeRun.value.stopRequested = true;
};

const runGroup = async () => {
  if (busy.value || !isConnected.value || allLocked.value) return;
  const tokenId = selectedTokenId.value;
  const group = groupDefinition.value;
  const run = reactive({
    tokenId,
    tokenName: tokenStore.selectedToken.name,
    group: group.id,
    results: {},
    logs: [],
    progress: 0,
    running: true,
    stopRequested: false,
    summary: null,
    error: null,
  });
  runs[tokenId] ??= {};
  runs[tokenId][group.id] = run;
  activeRun.value = run;
  const log = (entry) => {
    run.logs.push(entry);
    if (run.logs.length > 200) run.logs.shift();
  };
  try {
    const runner = new PeriodicTaskRunner(tokenStore);
    run.summary = await runner.run(
      tokenId,
      {
        onLog: log,
        onProgress: (progress) => {
          run.progress = progress;
        },
        onTaskResult: (result) => {
          run.results[result.id] = result;
        },
        shouldStop: () =>
          run.stopRequested || selectedTokenId.value !== tokenId,
      },
      { group: group.id },
    );
  } catch (error) {
    run.error = error.message;
    log({
      time: new Date().toLocaleTimeString(),
      type: "error",
      message: error.message,
    });
  } finally {
    run.running = false;
    activeRun.value = null;
  }
};

watch(selectedTokenId, requestStop, { flush: "sync" });
onUnmounted(requestStop);
</script>

<style scoped lang="scss">
.periodic-task {
  min-width: 0;
  padding: 20px;
  border: 1px solid var(--border-light);
  border-radius: var(--border-radius-large);
  background: var(--bg-primary);
  color: var(--text-primary);
}
.card-header {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 16px;
}
.status-icon {
  width: 40px;
  height: 40px;
  object-fit: contain;
}
.status-info {
  min-width: 0;
  h3 {
    margin: 0 0 4px;
    font-size: 18px;
  }
  p {
    margin: 0;
    color: var(--text-secondary);
    overflow-wrap: anywhere;
  }
}
.periodic-groups,
.periodic-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.periodic-groups button {
  flex: 1;
  padding: 8px;
  border: 1px solid var(--border-light);
  border-radius: 6px;
  background: var(--bg-secondary);
  color: var(--text-primary);
  cursor: pointer;
  white-space: nowrap;
  &[aria-pressed="true"] {
    border-color: #1677ff;
    color: #1677ff;
  }
  &:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }
}
.periodic-description,
.periodic-notice,
.periodic-summary {
  font-size: 13px;
  line-height: 1.6;
  color: var(--text-secondary);
}
.periodic-results {
  padding: 0;
  list-style: none;
}
.periodic-result {
  padding: 10px 0;
  border-top: 1px solid var(--border-light);
  p {
    margin: 6px 0 0;
    font-size: 13px;
    color: var(--text-secondary);
    overflow-wrap: anywhere;
  }
}
.periodic-result-heading {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 14px;
}
.periodic-state {
  flex-shrink: 0;
  color: var(--text-secondary);
  &[data-status="completed"] {
    color: #16803c;
  }
  &[data-status="deferred"],
  &[data-status="failed"] {
    color: #b45309;
  }
}
.periodic-monthly {
  margin-top: 8px;
  padding-left: 20px;
  font-size: 13px;
  line-height: 1.8;
}
.periodic-actions {
  margin-top: 16px;
}
.periodic-logs {
  margin-top: 16px;
  font-size: 13px;
  summary {
    cursor: pointer;
    color: var(--text-secondary);
  }
  ol {
    max-height: 200px;
    padding-left: 20px;
    overflow: auto;
  }
  li {
    padding: 4px 0;
    overflow-wrap: anywhere;
  }
  time {
    color: var(--text-secondary);
  }
}
.periodic-dark .periodic-state {
  &[data-status="completed"] {
    color: #86efac;
  }
  &[data-status="deferred"],
  &[data-status="failed"] {
    color: #fbbf24;
  }
}
@media (max-width: 480px) {
  .periodic-task {
    padding: 16px;
  }
  .periodic-groups {
    gap: 4px;
  }
  .periodic-groups button {
    padding: 8px 4px;
    font-size: 13px;
  }
}
</style>
