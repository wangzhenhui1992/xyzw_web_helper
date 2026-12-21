<template>
  <div class="library">
    <div class="between filters">
      <div class="tools">
        <button
          v-for="group in groups"
          :key="group"
          :aria-pressed="filter === group"
          class="filter"
          @click="filter = group"
        >
          {{ group }}
        </button>
      </div>
      <input
        v-model.trim="query"
        class="field"
        placeholder="搜索任务、奖励或道具"
        aria-label="搜索图鉴"
      />
    </div>
    <p class="muted source">
      收录 {{ source.length }} 组动作、{{ tierCount }} 档奖励 · 赛程 71fa9 ·
      北京时间 · 展开查看条件和档位，活动以本服为准。
    </p>
    <div class="catalog-row heading">
      <span>玩法与动作</span><span>开放时间 / 触发</span><span>产出与奖励</span
      ><span>后台支持</span>
    </div>
    <details v-for="row of filtered" :key="row.code">
      <summary class="catalog-row">
        <div>
          <b>{{ row.title }}</b>
          <div class="muted">{{ row.action }}</div>
        </div>
        <span>
          <template v-if="scope === 'events'">
            <span
              class="tag"
              :class="{
                good: row.window.order === 0,
                info: row.window.order === 1,
              }"
              >{{ row.window.label }}</span
            >
            <span v-if="row.window.text" class="slot-time">{{
              row.window.text
            }}</span>
          </template>
          <span>{{ row.timing }}</span>
        </span>
        <span class="muted">{{ row.reward }}</span>
        <span
          ><span
            class="tag"
            :class="{
              good: row.kind === '可托管',
              info: row.kind === '只读核对' || row.kind === '部分托管',
              warn: row.kind === '单独授权',
            }"
            >{{ row.kind }}</span
          ></span
        >
        <NIcon :size="17"><ChevronDownOutline /></NIcon>
      </summary>
      <div class="expanded">
        <div v-if="windowFor(row.code, now)" class="window">
          {{ windowFor(row.code, now) }}
        </div>
        <p><b>前置条件</b>{{ row.cost }}</p>
        <p><b>完成依据</b>{{ row.proof }}</p>
        <p><b>资料来源</b>{{ row.source }}</p>
        <p v-if="row.limit"><b>托管范围</b>{{ row.limit }}</p>
        <p v-else-if="row.kind === '只读核对'" class="muted">
          自动核对进度，达标奖励由游戏发放。
        </p>
        <div v-if="row.tiers.length" class="scroll-x">
          <table>
            <thead>
              <tr>
                <th>任务 / 档位</th>
                <th>奖励</th>
                <th>配置记录</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(tier, i) of row.tiers" :key="i">
                <td>{{ tier[2] }}</td>
                <td>{{ tier[3] }}</td>
                <td>{{ tier[4] }} #{{ tier[5] }} {{ tier[7] }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </details>
    <p v-if="!filtered.length" class="blank">
      没有匹配项，试试其他关键词或周期。
    </p>
  </div>
</template>
<script setup>
import { ChevronDownOutline } from "@vicons/ionicons5";
import { computed, ref } from "vue";
import { catalog, cycleWindow, windowFor } from "@/tasks/catalog";
const props = defineProps({ now: Number, scope: String });
const filter = ref("全部");
const groups = computed(() =>
  props.scope === "weekly"
    ? ["全部", "可托管", "仅查阅"]
    : props.scope === "events"
      ? ["全部", "当期", "下期", "轮换周", "待本服确认", "可托管"]
      : ["全部", "每日", "每周", "月度", "其他", "可托管"],
);
const query = ref("");
const source = computed(() =>
  props.scope === "weekly"
    ? catalog.filter((r) => r.weekly)
    : props.scope === "events"
      ? catalog
          .filter((r) => r.event)
          .map((r) => ({ ...r, window: cycleWindow(r.code, props.now) }))
          .sort(
            (a, b) =>
              a.window.order - b.window.order ||
              (a.window.order === 0
                ? a.window.end - b.window.end
                : a.window.start - b.window.start),
          )
      : catalog,
);
const tierCount = computed(() =>
  source.value.reduce((n, r) => n + r.tiers.length, 0),
);
const filtered = computed(() =>
  source.value.filter(
    (r) =>
      (filter.value === "全部" ||
        r.group === filter.value ||
        r.window?.label === filter.value ||
        (filter.value === "轮换周" && r.period === "轮换周") ||
        (filter.value === "仅查阅" && r.kind === "仅查阅") ||
        (filter.value === "可托管" && r.kind !== "仅查阅")) &&
      Object.values(r)
        .join(" ")
        .toLowerCase()
        .includes(query.value.toLowerCase()),
  ),
);
</script>
<style scoped>
.slot-time {
  display: block;
  margin: 4px 0;
  color: var(--teal);
  font-variant-numeric: tabular-nums;
}
.catalog-row .tag + span:not(.slot-time) {
  margin-left: 6px;
}
.filters {
  padding: 18px 22px 10px;
}
.filter {
  padding: 5px 10px;
  border-radius: 7px;
  font-size: 13px;
}
.filter[aria-pressed="true"] {
  color: var(--teal);
  background: var(--pond);
  font-weight: 600;
}
.source {
  padding: 6px 24px 18px;
}
.catalog-row {
  display: grid;
  grid-template-columns: 1.15fr 0.95fr 1.45fr 86px 20px;
  align-items: center;
  gap: 20px;
  padding: 15px 24px;
  border-top: 1px solid var(--stroke);
  font-size: 13px;
}
.catalog-row b {
  font-size: 14px;
}
.heading,
summary:hover,
.expanded {
  background: var(--canvas);
}
summary {
  cursor: pointer;
  list-style: none;
}
summary::-webkit-details-marker {
  display: none;
}
.expanded {
  padding: 16px 24px;
  font-size: 13px;
  line-height: 2;
  overflow-wrap: anywhere;
}
.expanded b {
  margin-right: 16px;
}
.window {
  color: var(--teal);
  font-weight: 600;
}
details[open] .n-icon {
  transform: rotate(180deg);
}
table {
  width: 100%;
  text-align: left;
  margin-top: 10px;
  min-width: 500px;
  background: var(--sheet);
  border-collapse: collapse;
}
td,
th {
  padding: 6px 12px;
  border: 1px solid var(--stroke);
}
@media (max-width: 760px) {
  .catalog-row {
    grid-template-columns: 1fr auto;
    gap: 8px;
    padding: 14px 16px;
  }
  .catalog-row > span:nth-child(2),
  .catalog-row > span:nth-child(3) {
    grid-column: 1/-1;
  }
  .catalog-row > span:nth-child(4) {
    grid-area: 1/2;
  }
  .heading,
  .catalog-row > .n-icon {
    display: none;
  }
  .filters {
    padding: 12px;
  }
  .filters .field {
    width: 100%;
  }
  .tools {
    gap: 0;
  }
  .source {
    padding: 0 16px 14px;
  }
}
</style>
