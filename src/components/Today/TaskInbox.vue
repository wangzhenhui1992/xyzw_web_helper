<template>
  <section v-if="items.length" class="inbox sheet" aria-label="我的待办">
    <div class="between">
      <b v-if="urgent">等你处理 · {{ urgent }} 个角色</b>
      <b v-else
        >{{ items[0].steps[0].rank === 5 ? "今日记录" : "接下来" }} ·
        {{ items.length }} 个角色</b
      >
      <button
        v-if="hasMore"
        class="text-btn"
        :aria-expanded="expanded"
        @click="expanded = !expanded"
      >
        {{ expanded ? "收起" : "查看全部待办" }}
      </button>
    </div>
    <div class="entries" :class="{ expanded }">
      <article v-for="row in visible" :key="row.id" class="item">
        <strong>{{ row.name }} · {{ row.server || "未标注区服" }}</strong>
        <small v-if="!expanded && row.steps.length > 1" class="muted">
          另有 {{ row.steps.length - 1 }} 项
        </small>
        <div
          v-for="step in expanded ? row.steps : row.steps.slice(0, 1)"
          :key="`${step.label}:${step.task ?? ''}`"
          class="step"
        >
          <div>
            <span v-if="step.task" :class="step.rank < 2 ? 'problem' : 'muted'">
              {{ step.label }} ·
              <button
                class="text-btn subject"
                :aria-label="`查看${row.name}的${taskName(step.task)}详情`"
                @click="
                  emit('act', { row, task: step.task, action: '查看详情' })
                "
              >
                {{ taskName(step.task) }}
              </button>
            </span>
            <p :class="{ problem: step.rank < 2 }">{{ step.reason }}</p>
          </div>
          <div class="controls">
            <button class="btn" @click="emit('act', { row, ...step })">
              {{ step.action }}
            </button>
            <button
              v-if="
                expanded &&
                step.task &&
                step.action !== '查看记录' &&
                row.latest[step.task]
              "
              class="text-btn"
              @click="emit('act', { row, task: step.task, action: '查看记录' })"
            >
              查看记录
            </button>
          </div>
        </div>
      </article>
    </div>
  </section>
  <section v-else-if="rows.length" class="inbox sheet" aria-label="下一步">
    <span>{{
      nextCheck || "目前没有需要确认的操作，可以手动处理各项任务。"
    }}</span>
    <RouterLink class="text-btn" to="/admin/game-features"
      >打开游戏工具</RouterLink
    >
  </section>
</template>
<script setup>
import { computed } from "vue";
const props = defineProps({
  rows: { type: Array, required: true },
  taskName: { type: Function, required: true },
});
const emit = defineEmits(["act"]);
const expanded = defineModel("expanded", { type: Boolean, required: true });
const items = computed(() =>
  props.rows
    .filter((row) => row.steps.length)
    .sort((a, b) => a.steps[0].rank - b.steps[0].rank),
);
const urgent = computed(() => items.value.filter((row) => row.issue).length);
const hasMore = computed(
  () =>
    items.value.length > 2 || items.value.some((row) => row.steps.length > 1),
);
const visible = computed(() =>
  expanded.value ? items.value : items.value.slice(0, 2),
);
const nextCheck = computed(() => {
  const upcoming = props.rows
    .filter((r) => r.schedule?.title && r.upcoming)
    .map((row) => ({
      row,
      at: Math.min(
        ...Object.values(row.upcoming).filter(
          (t) => Number.isFinite(t) && t > 0,
        ),
      ),
    }))
    .filter((x) => Number.isFinite(x.at))
    .sort((a, b) => a.at - b.at)[0]?.row;
  return upcoming ? `${upcoming.name} · ${upcoming.schedule.title}` : "";
});
</script>
<style scoped>
.inbox {
  margin: 12px 0;
  padding: 10px 16px;
}
.item {
  padding: 8px 0;
  border-top: 1px solid var(--stroke);
  margin-top: 7px;
  min-width: 0;
  overflow-wrap: anywhere;
}
.item small {
  margin-left: 6px;
}
.step {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 13px;
}
.step + .step {
  border-top: 1px dashed var(--stroke);
  margin-top: 8px;
  padding-top: 8px;
}
.step > div:first-child {
  min-width: 0;
}
.step p {
  margin: 0;
  color: var(--sub);
}
.step .problem {
  color: var(--amber);
}
.step .subject {
  padding: 0;
  white-space: normal;
  text-align: left;
  font-size: inherit;
}
.controls {
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
}
.controls .btn {
  min-height: 36px;
  padding: 6px 10px;
}
@media (min-width: 1041px) {
  .inbox {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 6px 12px;
  }
  .inbox .between {
    gap: 6px;
    flex-direction: column;
  }
  .entries {
    flex: 1;
    min-width: 0;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px;
  }
  .item {
    border-top: 0;
    border-left: 1px solid var(--stroke);
    padding: 1px 0 1px 14px;
    margin: 0;
  }
  .item:only-child {
    grid-column: 1 / -1;
  }
  .entries:not(.expanded) .item {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    column-gap: 12px;
    align-content: center;
  }
  .entries:not(.expanded) .step {
    display: contents;
  }
  .entries:not(.expanded) .controls {
    grid-column: 2;
    grid-row: 1/3;
    align-self: center;
  }
  .entries:not(.expanded) .item small {
    grid-column: 1;
  }
  .entries:not(.expanded) .step > div:first-child {
    grid-column: 1;
  }
}
@media (min-width: 1041px) and (max-height: 840px) {
  .inbox .between {
    flex-direction: row;
  }
  .inbox {
    padding-block: 2px;
  }
}
</style>
