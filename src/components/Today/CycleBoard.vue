<template>
  <div class="cycles">
    <div class="between intro">
      <div>
        <div class="tools">
          <h2>{{ weekly ? period : "活动进度" }}</h2>
          <span class="tag good">{{
            weekly ? "周一 00:00 重置" : "按本服开放"
          }}</span>
        </div>
        <p class="muted" v-if="weekly">
          本周已同步 {{ synced }}/{{ rows.length }} 个角色 ·
          {{ pending }} 个角色有可领奖励 · 距重置 {{ remaining }}
        </p>
        <p class="muted" v-else>
          今天已核对 {{ synced }}/{{ rows.length }} 个角色 ·
          {{ pending }} 个角色有可领奖励 · 赛程与奖励见下方
        </p>
      </div>
      <div v-if="rows.length" class="tools">
        <button class="btn" @click="sync(targets)">
          <NIcon><RefreshOutline /></NIcon
          >{{ weekly ? "同步周任务" : "同步活动" }}
        </button>
        <button class="btn primary" @click="run(targets, scope)">
          <NIcon><GiftOutline /></NIcon
          >{{
            selected.length
              ? `补领所选 (${targets.length})`
              : weekly
                ? "补领本周奖励"
                : "补领活动奖励"
          }}
        </button>
      </div>
      <RouterLink v-else to="/tokens" class="btn primary">添加角色</RouterLink>
    </div>
    <div v-if="!weekly" class="activity-switch">
      <div class="switch-group" role="group" aria-label="活动视图">
        <button :aria-pressed="!contests" @click="contests = false">
          活动领奖
        </button>
        <button :aria-pressed="contests" @click="contests = true">
          功法探索 · 篝火营地 · 竞猜
        </button>
      </div>
      <div class="tools" v-if="contests && rows.length">
        <button class="btn" @click="run(targets, 'legacy-hangup')">
          收残卷
        </button>
        <button class="btn" @click="run(targets, 'camp-attack')">
          挑战营地
        </button>
        <button class="btn" @click="run(targets, 'apex-guess')">
          盐山竞猜
        </button>
      </div>
      <span v-else class="muted">补领只收奖励，挑战与竞猜需另行操作。</span>
    </div>
    <div v-if="contests" class="schedule">
      <div v-for="slot in agenda" :key="slot.code">
        <div class="tools">
          <b>{{ slot.name }}</b>
          <span
            class="tag"
            :class="slot.window.order === 0 ? 'good' : 'info'"
            >{{ slot.window.label }}</span
          >
        </div>
        <small>{{ slot.text }}</small>
        <small>{{ slot.note }}</small>
      </div>
    </div>
    <template v-if="rows.length">
      <div class="between bar">
        <div class="tools">
          <input
            class="field"
            v-model.trim="query"
            aria-label="搜索周期角色"
            placeholder="搜索角色或区服"
          />
          <select class="field" v-model="filter" aria-label="筛选周期角色">
            <option v-for="f in filters" :key="f">
              {{ f }}
            </option>
          </select>
          <button
            v-if="selected.length"
            class="text-btn"
            @click="selected = []"
          >
            清空选择
          </button>
        </div>
        <p class="muted">
          {{
            contests
              ? `已选 ${selected.length} 个角色 · 未勾选时操作当前筛选结果。点击任务格可单独执行。`
              : "点任务格可单项核对或补领，关闭的项目可在计划中开启。"
          }}
        </p>
      </div>
      <div class="scroll-x">
        <table
          class="cycle-table"
          :aria-label="
            weekly
              ? '本周任务进度'
              : contests
                ? '探索与赛事进度'
                : '活动奖励进度'
          "
        >
          <thead>
            <tr>
              <th class="who">
                <label class="tools"
                  ><input
                    type="checkbox"
                    :checked="
                      visible.length > 0 &&
                      targets.length === visible.length &&
                      !!selected.length
                    "
                    @change="toggleAll"
                    aria-label="全选当前角色"
                  />角色 / 区服</label
                >
              </th>
              <th v-if="weekly">周活跃与宝箱</th>
              <th v-for="column of columns" :key="column.id">
                {{ column.name }}
              </th>
              <th v-if="weekly">咸王梦境</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row of visible" :key="row.id">
              <td class="who">
                <label class="tools">
                  <input
                    type="checkbox"
                    v-model="selected"
                    :value="row.id"
                    :aria-label="`选择 ${row.name}`"
                  />
                  <span
                    ><b>{{ row.name }}</b
                    ><small>{{ row.server || "区服未知" }}</small></span
                  >
                </label>
                <button
                  class="manual-count text-btn"
                  @click="chooseManual(row.id)"
                >
                  手动核对 {{ markedCount(row.id) }}/{{ checklist.length }}
                </button>
              </td>
              <td v-if="weekly">
                <button
                  class="points"
                  :disabled="blocked(row)"
                  :aria-label="`${row.name} 周活跃`"
                  @click="single(row, 'weekly-points')"
                >
                  <template v-if="row.weekView?.weekly">
                    <b>{{ row.weekView.weekly.points }} 分</b>
                    <span class="tiers">
                      <span
                        v-for="tier in row.weekView.weekly.tiers"
                        :key="tier.id"
                        class="tag"
                        :class="
                          tier.claimed
                            ? 'good'
                            : row.weekView.weekly.unclaimed.includes(tier.id)
                              ? 'warn'
                              : ''
                        "
                        :title="weekLoot[tier.id]"
                        >{{
                          tier.claimed
                            ? "✓ "
                            : row.weekView.weekly.unclaimed.includes(tier.id)
                              ? "领 "
                              : ""
                        }}{{ tier.limit }}</span
                      >
                    </span>
                  </template>
                  <span v-else>未同步</span>
                  <small v-if="!allowed(row.plan, 'weekly-points')"
                    >未启用 · 设置</small
                  >
                </button>
              </td>
              <td v-for="c of columns" :key="c.id">
                <div v-if="c.id === 'salt-cup'">
                  <span class="tag">{{ cell(row, c.id).label }}</span>
                  <small>{{ cell(row, c.id).note || "只读核对" }}</small>
                </div>
                <button
                  v-else
                  class="entry"
                  :disabled="blocked(row)"
                  :aria-label="`${row.name} ${c.name}`"
                  @click="single(row, c.id)"
                >
                  <span class="tag" :class="cell(row, c.id).tone">{{
                    cell(row, c.id).label
                  }}</span>
                  <small v-if="cell(row, c.id).note">{{
                    cell(row, c.id).note
                  }}</small>
                  <small v-if="c.id === 'legacy-hangup' && fullTime(row)">{{
                    fullTime(row)
                  }}</small>
                  <small v-if="!canRun(row, c.id)" class="action-note"
                    >未启用 · 设置</small
                  >
                  <small
                    v-else-if="participation.includes(c.id)"
                    class="action-note"
                    >{{ row.managed ? "已启用" : "手动执行" }}</small
                  >
                </button>
                <details
                  v-if="c.id === 'pass-weekly' && missions(row).length"
                  class="missions"
                >
                  <summary>
                    {{ row.name }} · 周任务明细 ({{ missions(row).length }})
                  </summary>
                  <div v-for="m in missions(row)" :key="`${m.actId}-${m.id}`">
                    <b>{{ passNames[m.condition] || `任务 #${m.id}` }}</b>
                    <small
                      >{{ m.progress ?? "—" }}/{{ m.target }} · 经验
                      {{ m.exp ?? "—" }}</small
                    >
                    <span
                      class="tag"
                      :class="{
                        good: m.claimed,
                        warn: m.claimed === false && m.progress >= m.target,
                      }"
                      >{{ missionState(m) }}</span
                    >
                  </div>
                </details>
              </td>
              <td v-if="weekly">
                <span>{{
                  row.view?.dream === ""
                    ? "待选将"
                    : row.view?.dream || "待同步"
                }}</span>
                <small>周三、日开 · 48 小时</small>
              </td>
              <td class="actions">
                <div class="tools">
                  <button
                    v-if="row.busy"
                    class="text-btn"
                    @click="emit('stop', row)"
                  >
                    停止
                  </button>
                  <button
                    v-else
                    class="text-btn"
                    :disabled="blocked(row)"
                    @click="run([row], scope)"
                  >
                    补领
                  </button>
                  <button class="text-btn" @click="emit('plan', row)">
                    计划
                  </button>
                  <button
                    v-if="row.local"
                    class="text-btn"
                    :disabled="row.busy || row.blocked"
                    @click="emit('play', row)"
                  >
                    游戏
                  </button>
                </div>
                <small v-if="blocked(row)">{{ row.label }}</small>
                <small
                  v-else-if="row.last?.status === 'failed'"
                  class="error"
                  >{{ row.last.note }}</small
                >
                <small v-else-if="stamp(row)">{{ stamp(row) }} 核对</small>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="!visible.length" class="empty muted">没有匹配的角色</p>
      <section ref="manualSection" class="checklist" v-if="visible.length">
        <div class="tools">
          <h3>{{ weekly ? "周常手动核对" : "轮换活动核对" }}</h3>
          <select class="field" v-model="manualId" aria-label="手动核对角色">
            <option v-for="r in visible" :key="r.id" :value="r.id">
              {{ r.name }} · {{ r.server }}
            </option>
          </select>
          <span class="muted"
            >仅在本机记录本周已核对事项，周一清空。勾选不会执行游戏操作。</span
          >
        </div>
        <div class="tools checks">
          <label
            v-for="m in checklist"
            :key="m.code"
            :class="{ checked: marked(m.code) }"
          >
            <input
              type="checkbox"
              :checked="marked(m.code)"
              @change="mark(m.code, $event.target.checked)"
            />{{ manualNames[m.code] || m.title }}
          </label>
        </div>
      </section>
    </template>
    <div class="library-title">
      <h2>{{ weekly ? "周任务与奖励" : "活动日历与奖励" }}</h2>
      <p class="muted">
        {{
          weekly
            ? "周活跃按游戏返回的积分和领奖标记计算。赛季、梦境和活动有各自的起止时间。"
            : "优先显示当前赛程和最近将要开放的活动。轮换周需核对本服公告，比赛结束后仍可能有奖励可领。"
        }}
      </p>
    </div>
    <TaskCatalog :now="now" :scope="scope" />
  </div>
</template>
<script setup>
import { GiftOutline, RefreshOutline } from "@vicons/ionicons5";
import { useLocalStorage } from "@vueuse/core";
import { useMessage } from "naive-ui";
import { computed, ref, watch } from "vue";
import { catalog, cycleWindow } from "@/tasks/catalog";
import { shortTime } from "@/tasks/contestTimes";
import {
  allowed,
  eventIds,
  extras,
  gameTime,
  participation,
  trackingIds,
  weekStart,
} from "@/tasks/plan";
import TaskCatalog from "./TaskCatalog.vue";
const props = defineProps({
  rows: { type: Array, required: true },
  scope: String,
  now: Number,
});
const emit = defineEmits(["run", "sync", "plan", "play", "stop"]);
const message = useMessage();
const weekly = computed(() => props.scope === "weekly");
const contests = ref(false);
const filters = computed(() => [
  "全部角色",
  "待领取",
  ...(contests.value ? ["可挑战或竞猜"] : []),
  "未同步",
  "已托管",
]);
const agenda = computed(() =>
  [
    ["A14", "功法探索", "基础容量 6 小时 · 可定时加收"],
    ["C14", "篝火营地", "最多 10 次或 3 胜 · 不使用道具"],
    ["C17", "盐山竞猜", "助威数领先者优先 · 平票跳过"],
    ["C18", "盐杯竞猜", "逐场核对 · 仅查询"],
  ].map(([code, name, note]) => {
    const w = cycleWindow(code, props.now);
    const text = w.text
      ? (w.title ? `${w.title} · ` : "") +
        (w.order === 0
          ? `${shortTime(w.end * 1000)} 截止`
          : `${shortTime(w.start * 1000)} 开放`)
      : "等待本服公告";
    return { code, name, note, window: w, text };
  }),
);
const start = computed(() => weekStart(props.now));
const end = computed(() => start.value + 7 * 86400000);
const when = (ms) => gameTime(ms).slice(5, 10).replace("-", "/");
const period = computed(() => `${when(start.value)} – ${when(end.value - 1)}`);
const remaining = computed(() => {
  const h = Math.ceil((end.value - props.now) / 3600000);
  return h >= 24
    ? `${Math.floor(h / 24)} 天 ${h % 24} 小时`
    : h <= 1
      ? "不足 1 小时"
      : `${h} 小时`;
});
const weekLoot = Object.fromEntries(
  catalog.find((r) => r.code === "P03").tiers.map((r) => [r[5], r[3]]),
);
const columns = computed(() =>
  (weekly.value
    ? ["deep-sea", "pass-weekly"]
    : contests.value
      ? ["legacy-hangup", "camp-attack", "camp", "apex-guess", "salt-cup"]
      : eventIds
  ).map((id) =>
    id === "salt-cup"
      ? { id, name: "盐杯竞猜" }
      : extras.find((t) => t.id === id),
  ),
);
const stamps = (row) =>
  trackingIds.map((id) => row.view?.passes?.[id]?.at).filter(Number.isFinite);
function fullTime(row) {
  const item = row.view?.passes?.["legacy-hangup"];
  const p = item?.production;
  if (!p || props.now >= item.until) return "";
  if (p.fullAt >= item.until) return `本季 ${shortTime(item.until)} 截止`;
  return p.estimated >= p.capacity
    ? "基础容量已满"
    : props.now >= p.fullAt
      ? "预计已满 · 请同步"
      : `${shortTime(p.fullAt)} 预计存满`;
}
function stamp(row) {
  const at = weekly.value ? row.weekView?.updated : Math.max(0, ...stamps(row));
  return at ? `${when(at)} ${gameTime(at).slice(11, 16)}` : "";
}
function cell(row, id) {
  const view = weekly.value ? row.weekView : row.view;
  if (id === "deep-sea") {
    const d = view?.deepSea;
    if (!d) return { label: "待同步" };
    if (!d.unlocked) return { label: "未通关" };
    return d.claimed
      ? { label: "已扫荡", tone: "good" }
      : { label: "免费 1 次", tone: "warn" };
  }
  const item = view?.passes?.[id];
  if (
    id === "salt-cup" &&
    ((!item && cycleWindow("C18", props.now).order === 2) ||
      (item?.status === "skipped" && !item.until))
  )
    return { label: "无后续赛程", note: "等待本服公告" };
  if (!item) return { label: "待同步" };
  if (item.until && props.now >= item.until)
    return { label: "待同步", note: "时段已变化" };
  if (item.status === "available")
    return {
      label: id === "apex-guess" ? "可竞猜" : "可挑战",
      tone: "info",
      note: item.note,
      available: true,
    };
  const fields = {
    claimable: ["可领取", "warn"],
    completed: ["已核实", "good"],
    deferred: ["待核实", "bad"],
    skipped: ["已检查", ""],
    checked: ["已检查", "info"],
  };
  const [label, tone] = fields[item.status] ?? ["待核实", ""];
  return { label, tone, note: item.note };
}
// BattlePassMissionConf.completeCondition, checked against the weekly templates.
const passNames = {
  1: "登录游戏",
  25: "咸鱼大冲关",
  16: "使用火把",
  18: "征服咸臣",
  17: "挑战咸王考验",
  4: "招募",
  7: "开启宝箱",
  3: "赠送好友金币",
  12: "黑市购买",
  14: "收获盐罐",
  13: "竞技场战斗",
};
const missions = (row) => row.weekView?.passes?.["pass-weekly"]?.missions ?? [];
function missionState(m) {
  if (m.claimed) return "已领";
  if (m.claimed === null || m.progress === null) return "待核实";
  return m.progress >= m.target ? "可领取" : `还差 ${m.target - m.progress}`;
}
function hasRewards(row) {
  return (
    (weekly.value && row.weekView?.weekly?.unclaimed.length > 0) ||
    (weekly.value ? columns.value.map((c) => c.id) : eventIds).some(
      (id) => cell(row, id).tone === "warn",
    )
  );
}
const synced = computed(() => props.rows.filter((r) => stamp(r)).length);
const pending = computed(() => props.rows.filter(hasRewards).length);
const filter = ref("全部角色");
const query = ref("");
const selected = ref([]);
const visible = computed(() =>
  props.rows.filter(
    (row) =>
      [row.name, row.server, row.gameId]
        .join(" ")
        .toLowerCase()
        .includes(query.value.toLowerCase()) &&
      (filter.value === "全部角色" ||
        (filter.value === "可挑战或竞猜" &&
          participation.some((id) => cell(row, id).available)) ||
        (filter.value === "已托管" && row.managed) ||
        (filter.value === "未同步" && !stamp(row)) ||
        (filter.value === "待领取" && hasRewards(row))),
  ),
);
watch(contests, () => {
  filter.value = "全部角色";
});
watch([filter, query], () => {
  selected.value = [];
});
const targets = computed(() =>
  selected.value.length
    ? visible.value.filter((r) => selected.value.includes(r.id))
    : visible.value,
);
function toggleAll(e) {
  selected.value = e.target.checked ? visible.value.map((r) => r.id) : [];
}
const blocked = (r) => r.busy || r.held || r.blocked;
function sync(list) {
  emit("sync", list, `${props.scope}-sync`);
}
const canRun = (row, id) =>
  allowed(row.plan, id) ||
  (!row.managed && row.local && participation.includes(id));
function single(row, id) {
  if (!canRun(row, id)) return emit("plan", row);
  run([row], id);
}
function run(list, id) {
  const eligible = list.filter((row) => canRun(row, id));
  if (!eligible.length)
    return message.warning("请先选择角色并在计划中启用对应任务");
  if (eligible.length < list.length)
    message.info(
      `已跳过 ${list.length - eligible.length} 个未启用该组任务的角色`,
    );
  emit("run", eligible, id);
}
const manualNames = {
  B13: "竞技场周结算",
  B22: "深海挑战",
  C16: "逐鹿盐山周胜场",
};
const manualId = ref("");
watch(
  visible,
  (rows) => {
    if (!rows.some((r) => r.id === manualId.value))
      manualId.value = rows[0]?.id || "";
  },
  { immediate: true },
);
const marks = useLocalStorage("xyzw:week-checks:v1", { week: 0, items: [] });
const checklist = computed(() =>
  catalog.filter((r) =>
    (weekly.value
      ? ["B13", "B22", "B38", "B39", "B41", "C05", "C06", "C16"]
      : ["A01", "A02", "A03", "A04", "A05", "A12"]
    ).includes(r.code),
  ),
);
const manualSection = ref();
function chooseManual(id) {
  manualId.value = id;
  manualSection.value?.scrollIntoView({ block: "nearest", behavior: "smooth" });
}
const markKey = (code, id = manualId.value) => JSON.stringify([id, code]);
const markedCount = (id) =>
  marks.value.week === start.value
    ? checklist.value.filter((t) =>
        marks.value.items.includes(markKey(t.code, id)),
      ).length
    : 0;
const marked = (code) =>
  marks.value.week === start.value && marks.value.items.includes(markKey(code));
function mark(code, done) {
  const items = new Set(
    marks.value.week === start.value ? marks.value.items : [],
  );
  if (done) items.add(markKey(code));
  else items.delete(markKey(code));
  marks.value = { week: start.value, items: [...items] };
}
</script>
<style scoped>
.activity-switch {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  border-top: 1px solid var(--stroke);
  padding: 14px 23px;
}
.switch-group {
  display: flex;
  align-items: center;
  padding: 3px;
  gap: 4px;
  border-radius: 10px;
  background: var(--canvas);
  border: 1px solid var(--stroke);
}
.switch-group button {
  padding: 7px 12px;
  border-radius: 7px;
  color: var(--sub);
  font-weight: 500;
  font-size: 13px;
}
.switch-group button[aria-pressed="true"] {
  color: var(--teal);
  background: var(--sheet);
  box-shadow: 0 1px 4px #18292318;
  font-weight: 650;
}
.schedule {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  margin: 0 23px;
  padding: 16px 0;
  border-block: 1px solid var(--stroke);
  font-size: 14px;
}
.schedule > div {
  padding-inline: 18px;
  border-left: 1px solid var(--stroke);
}
.schedule > div:first-child {
  padding-left: 0;
  border: 0;
}
.schedule small:first-of-type {
  font-size: 13px;
  color: var(--ink);
  margin-top: 8px;
}
.action-note {
  color: var(--teal);
}
@media (max-width: 920px) {
  .schedule {
    grid-template-columns: 1fr 1fr;
    gap: 12px 10px;
    margin: 0 14px;
  }
  .schedule > div {
    padding: 0;
    border: 0;
  }
  .activity-switch {
    padding: 14px;
  }
  .switch-group button {
    padding: 7px 8px;
  }
}

.intro,
.bar,
.checklist,
.library-title {
  padding: 18px 23px;
}
.intro {
  background: linear-gradient(110deg, var(--pond), var(--sheet));
}
.intro p,
.library-title p {
  margin-top: 5px;
}
.bar {
  padding-block: 13px;
}
.cycle-table {
  border-collapse: separate;
  border-spacing: 0;
  width: 100%;
  min-width: 1010px;
  text-align: left;
  font-size: 13px;
  table-layout: fixed;
}
th,
td {
  border-top: 1px solid var(--stroke);
  padding: 14px 10px;
  vertical-align: middle;
}
th {
  color: var(--sub);
  font-weight: 500;
  background: var(--canvas);
}
.who {
  position: sticky;
  left: 0;
  z-index: 1;
  width: 174px;
  padding-left: 22px;
  border-right: 1px solid var(--stroke);
}
td.who {
  background: var(--sheet);
}
.who .manual-count {
  font-size: 11px;
  padding: 0;
  margin: 4px 0 0 23px;
}
.who span {
  max-width: 115px;
  overflow-wrap: anywhere;
}
.who b {
  font-size: 14px;
}
small {
  display: block;
  color: var(--sub);
  line-height: 1.45;
  margin-top: 4px;
  font-size: 12px;
  overflow-wrap: anywhere;
}
.actions .tools {
  gap: 8px;
}
.entry,
.points {
  text-align: left;
  width: 100%;
  padding: 3px;
  border-radius: 7px;
}
.entry:hover,
.points:hover {
  background: var(--canvas);
}
.points {
  color: var(--teal);
}
.missions {
  margin-top: 5px;
  overflow-wrap: anywhere;
}
.missions summary {
  cursor: pointer;
  color: var(--teal);
  font-size: 12px;
}
.missions[open] {
  max-height: 300px;
  overflow-y: auto;
}
.missions div {
  padding: 8px 3px;
  border-bottom: 1px solid var(--stroke);
}
.missions small {
  margin-bottom: 4px;
}
.tiers {
  display: flex;
  gap: 3px;
  flex-wrap: wrap;
  margin-top: 5px;
}
.tiers .tag {
  padding: 2px 3px;
  font-size: 11px;
}
.empty {
  padding: 28px;
  text-align: center;
}
.checklist,
.library-title {
  border-top: 1px solid var(--stroke);
}
.checks {
  margin-top: 12px;
}
.checks label {
  display: flex;
  gap: 6px;
  align-items: center;
  background: var(--canvas);
  border: 1px solid var(--stroke);
  padding: 6px 9px;
  border-radius: 8px;
  font-size: 13px;
}
.checks .checked {
  color: var(--teal);
  background: var(--pond);
}
.library-title {
  padding-bottom: 0;
}
.error {
  color: var(--rose);
}
@media (max-width: 760px) {
  .intro,
  .bar,
  .checklist,
  .library-title {
    padding: 14px;
  }
  .schedule small:last-child {
    display: none;
  }
  .schedule {
    padding: 10px 0;
  }
  .schedule small:first-of-type {
    margin-top: 3px;
    font-size: 12px;
  }
  .activity-switch {
    gap: 8px;
    padding-block: 10px;
  }
  .bar .tools {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    width: 100%;
  }
  .who {
    width: 125px;
    padding-left: 9px;
  }
  .who span {
    max-width: 80px;
  }
  .checks {
    gap: 6px;
  }
  .checklist .field {
    max-width: 100%;
  }
  .cycle-table {
    min-width: 950px;
  }
}
</style>
