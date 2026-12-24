<template>
  <section v-if="items.length" class="inbox sheet" aria-label="我的待办">
    <div class="between">
      <b>{{ urgent ? "等你处理" : "接下来" }} · {{ items.length }} 个角色</b>
      <button
        v-if="items.length > 2"
        class="text-btn"
        @click="expanded = !expanded"
      >
        {{ expanded ? "收起" : "查看全部待办" }}
      </button>
    </div>
    <div
      v-for="item in expanded ? items : items.slice(0, 2)"
      :key="item.row.id"
      class="item"
    >
      <div>
        <strong
          >{{ item.row.name }} · {{ item.row.server || "未标注区服" }}</strong
        >
        <p :class="{ problem: item.rank < 2 }">{{ item.reason }}</p>
      </div>
      <button
        class="btn"
        :disabled="item.row.busy && item.action !== '查看执行情况'"
        @click="emit('act', item)"
      >
        {{ item.action }}
      </button>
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
import { computed, ref } from "vue";
const props = defineProps({ rows: { type: Array, required: true } });
const emit = defineEmits(["act"]);
const expanded = ref(false);
function next(row) {
  const first = Object.entries({ ...row.issues, ...row.actions })[0];
  if (
    row.held ||
    (row.managed && row.connection.local && row.connection.state === "online")
  )
    return row.connection.local
      ? [0, "前台正在使用该角色，后台任务等你交还", "交还托管"]
      : [3, "其他页面正在操作，结束后后台会继续", "查看详情"];
  if (row.busy) return [4, "正在执行，稍后查看结果", "查看执行情况"];
  if (row.needsSync)
    return [0, "上次交还尚未核实，自动任务正在等待", "核实进度"];
  const reason = row.connection.reason;
  if (row.renewal?.pending && !row.plan.enabled && !row.plan.keepOnline)
    return [
      0,
      "自动任务已暂停，手动同步可核验新凭据",
      row.waiting ? "查看详情" : "核实进度",
    ];
  if (reason?.includes("过期"))
    return [0, `${reason} · 请核对授权`, "恢复登录"];
  if (row.waiting || row.connection.state === "connecting")
    return [
      3,
      [
        reason,
        row.connectionLabel,
        row.connection.local || row.plan.enabled || row.plan.keepOnline
          ? "系统将自动重试"
          : "到时可手动同步",
      ]
        .filter(Boolean)
        .join(" · "),
      "查看详情",
    ];
  if (row.blocked || row.scheduleError)
    return [1, row.scheduleError || "服务不可达，暂时无法确认进度", "查看详情"];
  if (first)
    return [
      1,
      first[1].note || "上次操作待核对",
      row.actions[first[0]] ? "处理任务" : "核实进度",
      first[0],
    ];
  if (row.unclaimed)
    return [2, `${row.unclaimed} 项可领，达标后仍需领取`, "核对领奖"];
  if (!row.view) return [5, "尚未同步今天的进度", "只读同步"];
  if (row.done < row.total)
    return row.plan.enabled
      ? [
          4,
          `日常 ${row.done}/${row.total} · ${row.schedule?.title ?? "等待排程"}`,
          "查看详情",
        ]
      : [5, `日常 ${row.done}/${row.total} · 还有任务未达标`, "查看详情"];
  return null;
}
const items = computed(() =>
  props.rows
    .flatMap((row) => {
      const step = next(row);
      if (!step) return [];
      const [rank, reason, action, task] = step;
      return [{ rank, row, reason, action, task }];
    })
    .sort((a, b) => a.rank - b.rank),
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
const urgent = computed(() => items.value[0]?.rank < 2);
</script>
<style scoped>
.inbox {
  margin: 12px 0;
  padding: 10px 16px;
}
.item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 0;
  border-top: 1px solid var(--stroke);
  margin-top: 7px;
}
.item > div {
  overflow-wrap: anywhere;
}
.item p {
  margin: 3px 0 0;
  color: var(--sub);
  font-size: 13px;
}
.item .problem {
  color: var(--amber);
}
.item button {
  min-height: 36px;
  padding: 6px 10px;
}
@media (min-width: 1041px) {
  .inbox {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 6px 12px;
    flex-wrap: wrap;
  }
  .inbox .between {
    gap: 12px;
    flex-direction: column;
  }
  .item {
    border-top: 0;
    border-left: 1px solid var(--stroke);
    flex: 1 1 360px;
    padding: 1px 0 1px 14px;
    margin: 0;
  }
}
@media (min-width: 1041px) and (max-height: 840px) {
  .inbox .between {
    flex-direction: row;
  }
  .inbox {
    padding-block: 2px;
  }
  .item {
    flex-basis: 270px;
  }
}
</style>
