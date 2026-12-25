<template>
  <div class="cycles">
    <div class="between">
      <h2>{{ column.name }}</h2>
      <span class="tag" :class="cell.tone">{{ cell.label }}</span>
    </div>
    <div v-if="cell.tower" class="tower-info">
      <b>已过 {{ cell.tower.cleared }} / {{ cell.tower.total }} 层</b>
      <span>{{ column.tower.energy }} {{ cell.tower.energy }}</span>
      <span>待领 {{ cell.tower.pending }} 章</span>
    </div>
    <p v-if="cell.note">{{ cell.note }}</p>
    <p v-if="!cell.locked && column.id === 'legacy-hangup' && fullTime(row)">
      {{ fullTime(row) }}
    </p>
    <p
      v-if="
        row.schedule &&
        !column.readOnly &&
        !dreamStopped &&
        allowed(row.plan, column.actionId)
      "
      class="muted"
    >
      {{ column.tower ? "领奖 · 下次检查" : "下次检查" }} · 北京时间
      {{ row.schedule.byTask[column.actionId] || "待官方赛程或后台排程" }}
    </p>
    <p
      v-if="
        row.schedule &&
        column.tower?.challenge &&
        allowed(row.plan, column.tower.challenge)
      "
      class="muted"
    >
      {{ challengeLock || cell.locked ? "挑战 · 下次检查" : "下次挑战" }} ·
      北京时间
      {{ row.schedule.byTask[column.tower.challenge] || "等待排程" }}
    </p>
    <template v-if="column.tower && !cell.locked">
      <p v-if="challengeLock" class="muted">挑战未解锁 · {{ challengeLock }}</p>
      <p v-else-if="!row.managed" class="muted">
        挑战仅限后台托管角色。本机可同步进度和领取章节奖励。
      </p>
      <p v-else-if="!allowed(row.plan, column.tower.challenge)" class="muted">
        未开启自动挑战。请在「托管计划 → 挑战与竞猜」单独勾选{{
          column.tower.name
        }}挑战。仅勾选章节奖不会爬塔。
      </p>
      <p v-else-if="!row.plan.enabled" class="muted">
        托管计划已暂停，恢复后才会自动挑战。
      </p>
      <p v-else-if="column.tower.challenge === 'evo-fight'" class="muted">
        {{ evoNotice }} 章节领奖与挑战分别授权，个人和军团任务奖励见「塔任务」。
      </p>
      <p v-else-if="challengeEnabled" class="muted">{{ towerRoundNotice }}</p>
    </template>
    <p v-else-if="!cell.locked" class="muted">{{ column.note }}</p>
    <p v-if="column.id === 'salt-cup' && cell.enabled">
      已选策略 · {{ cupLabel(row.plan.cupPick) }}
    </p>
    <p v-if="!cell.locked && stamp" class="muted">上次核对 {{ stamp }}</p>
    <p v-if="column.id === 'camp-attack' && !cell.locked" class="muted">
      自己操作可选阵容、单打 1 场。仅本次补做会按基础额度执行，不改变以后安排。
      <template v-if="row.managed">接手后该角色的后台任务会等待交还。</template>
    </p>
    <p v-if="row.syncHint" class="muted" role="status">{{ row.syncHint }}</p>
    <div class="tools">
      <button v-if="row.busy" class="btn" @click="emit('stop', row)">
        停止
      </button>
      <template v-else>
        <button
          class="btn"
          :disabled="blocked"
          @click="
            emit(
              'sync',
              [row],
              row.needsSync || dreamCheck ? 'overview-sync' : syncMode,
            )
          "
        >
          {{
            dreamCheck || row.needsSync || column.boss || column.tower
              ? "同步进度"
              : weekly
                ? "同步周任务"
                : "同步活动"
          }}
        </button>
        <template v-if="!column.readOnly && !cell.locked">
          <button
            v-if="
              cell.enabled &&
              !dreamStopped &&
              !cell.full &&
              !(
                column.id === 'dream' &&
                (row.view?.dream === '今天未开放' ||
                  row.view?.dreamTeam?.cleared)
              )
            "
            class="btn primary"
            :disabled="blocked || row.needsSync"
            @click="emit('run', [row], column.actionId)"
          >
            {{ action }}
          </button>
          <button
            v-else-if="!cell.enabled && !dreamStopped"
            class="btn primary"
            @click="emit('plan')"
          >
            {{ column.tower ? "设置领奖" : "未启用 · 设置" }}
          </button>
          <button
            v-if="column.id === 'camp-attack' && !cell.enabled && row.revision"
            class="btn"
            :disabled="blocked || row.needsSync"
            @click="emit('singleRun')"
          >
            仅本次补做
          </button>
          <button
            v-if="
              column.id === 'camp-attack' &&
              cell.blocked &&
              cell.enabled &&
              row.managed
            "
            class="btn"
            @click="emit('plan')"
          >
            设置营地阵容
          </button>
          <template
            v-if="column.tower?.challenge && !challengeLock && row.managed"
          >
            <button
              v-if="challengeEnabled"
              class="btn"
              :disabled="blocked || row.needsSync"
              @click="emit('run', [row], column.tower.challenge)"
            >
              挑战一轮
            </button>
            <button v-else class="text-btn" @click="emit('plan')">
              设置挑战
            </button>
          </template>
        </template>
        <button
          v-if="row.local && !dreamStopped"
          class="text-btn"
          :disabled="
            row.blocked || cell.locked || (row.held && !row.connection.local)
          "
          @click="emit('play', row)"
        >
          {{
            column.id === "camp-attack"
              ? "我来做 · 营地挑战"
              : "我来做 · 游戏工具"
          }}
        </button>
      </template>
      <button class="text-btn" @click="emit('catalog', column.code)">
        查看开放条件和奖励
      </button>
    </div>
    <p v-if="blocked" class="muted">{{ row.label }}</p>
    <section v-if="!cell.locked && weekly">
      <h3>本周活跃 · {{ period }}</h3>
      <p class="muted">周一 00:00 重置 · 距重置 {{ remaining }}</p>
      <div
        v-if="!row.locks['weekly-points'] && row.weekView?.weekly"
        class="tiers"
      >
        <div
          v-for="tier in row.weekView.weekly.tiers"
          :key="tier.id"
          class="tools"
        >
          <span
            class="tag"
            :class="
              tier.claimed
                ? 'good'
                : row.weekView.weekly.unclaimed.includes(tier.id)
                  ? 'warn'
                  : ''
            "
            >{{
              tier.claimed
                ? "✓ "
                : row.weekView.weekly.unclaimed.includes(tier.id)
                  ? "领 "
                  : ""
            }}{{ tier.limit }}</span
          >
          {{ weekLoot[tier.id] }}
        </div>
      </div>
      <div v-if="!row.locks['pass-weekly'] && missions.length" class="missions">
        <h3>通行证周任务明细 ({{ missions.length }})</h3>
        <div v-for="m in missions" :key="`${m.actId}-${m.id}`">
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
      </div>
    </section>
    <section v-else-if="!cell.locked && !column.tower && !column.boss">
      <h3>活动赛程</h3>
      <div class="schedule">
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
    </section>
    <section v-if="!cell.locked && !column.tower && !column.boss">
      <h3>
        {{ weekly ? "周常手动核对" : "轮换活动核对" }} ·
        {{ markedCount(row.id) }}/{{ checklist.length }}
      </h3>
      <p class="muted">
        按角色记录本周已核对事项，周一清空。勾选不会执行游戏操作。
      </p>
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
  </div>
</template>
<script setup>
import { computed } from "vue";
import { useWorkspaceRef } from "@/persistence/store";
import { catalog, cycleWindow, towerRoundNotice } from "@/tasks/catalog";
import { shortTime } from "@/tasks/contestTimes";
import { canRunCycle, cycleCell } from "@/tasks/cycleProgress";
import { allowed, cupLabel, extras, gameTime, weekStart } from "@/tasks/plan";
const props = defineProps({
  row: { type: Object, required: true },
  column: { type: Object, required: true },
  now: Number,
});
const emit = defineEmits([
  "singleRun",
  "run",
  "sync",
  "plan",
  "play",
  "stop",
  "catalog",
]);
const evoNotice = extras.find((t) => t.id === "evo-fight")?.note;
const weekly = computed(() => props.column.weekly);
const syncMode = computed(() => {
  if (props.column.boss) return "sync";
  if (props.column.tower) return "overview-sync";
  return weekly.value ? "weekly-sync" : "events-sync";
});
const cell = computed(() => cycleCell(props.row, props.column, props.now));
const challengeLock = computed(
  () => props.row.locks[props.column.tower?.challenge],
);
const challengeEnabled = computed(
  () =>
    props.column.tower?.challenge &&
    canRunCycle(props.row, props.column.tower.challenge),
);
const dreamCheck = computed(
  () =>
    props.column.id === "dream" &&
    props.row.issues["dream-team"]?.historyOnly !== true &&
    props.row.issues["dream-team"],
);
const dreamStopped = computed(
  () =>
    dreamCheck.value || (props.column.id === "dream" && props.row.dreamEnded),
);
const blocked = computed(
  () => props.row.busy || props.row.held || props.row.blocked,
);
const action = computed(
  () =>
    ({
      "daily-boss": "挑战咸王",
      "club-boss": "挑战俱乐部BOSS",
      "tower-rewards": "领取章节奖励",
      "evo-tower-rewards": "领取章节奖励",
      "legacy-hangup": "收残卷",
      "camp-attack": "挑战营地",
      "apex-guess": "盐山竞猜",
      "salt-cup": "盐杯竞猜",
      "deep-sea": "免费扫荡",
      dream: props.row.view?.dream === "本期已选将" ? "推进一轮" : "选将并推进",
    })[props.column.id] ?? "核对并补领",
);
const stamp = computed(() => {
  const { id } = props.column;
  const { view, weekView, passes } = props.row;
  if (props.column.boss) {
    const at =
      props.row.issues[id]?.at ??
      (id === "club-boss" && view?.clubBoss != null
        ? view.updated
        : props.row.latest[id]?.at);
    return at ? shortTime(at) : "";
  }
  if (id === "dream") return view?.dream != null ? shortTime(view.updated) : "";
  if (id === "weekly-points")
    return weekView?.weekly ? shortTime(weekView.updated) : "";
  if (id === "deep-sea")
    return weekView?.deepSea ? shortTime(weekView.updated) : "";
  return passes[id]?.at ? shortTime(passes[id].at) : "";
});
const agenda = computed(() =>
  [
    ["A14", "功法探索", "当季已开启探索后，托管约每 6 小时收取"],
    ["C14", "篝火营地", "最多 10 次或 3 胜 · 不使用道具"],
    ["C17", "盐山竞猜", "按双方助威数计算支持率 · 平票跳过"],
    ["C18", "盐杯竞猜", "截止前 60 和 15 分钟核对 · 平局仅限积分赛"],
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
function fullTime(row) {
  const item = row.passes["legacy-hangup"];
  const p = item?.production;
  if (!p || props.now >= item.until) return "";
  if (p.fullAt >= item.until) return `本季 ${shortTime(item.until)} 截止`;
  return p.estimated >= p.capacity
    ? "基础容量已满"
    : props.now >= p.fullAt
      ? "预计已满"
      : `${shortTime(p.fullAt)} 预计存满`;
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
const missions = computed(
  () => props.row.passes["pass-weekly"]?.missions ?? [],
);
function missionState(m) {
  if (m.claimed) return "已领";
  if (m.claimed === null || m.progress === null) return "暂无结果";
  return m.progress >= m.target ? "可领取" : `还差 ${m.target - m.progress}`;
}
const manualNames = {
  B13: "竞技场周结算",
  B22: "深海挑战",
  C16: "逐鹿盐山周胜场",
};
const manualId = computed(() => props.row.id);
const marks = useWorkspaceRef("xyzw:week-checks:v1", { week: 0, items: [] });
const checklist = computed(() =>
  catalog.filter((r) =>
    (weekly.value
      ? ["B13", "B22", "B38", "B39", "B41", "C05", "C06", "C16"]
      : ["A01", "A02", "A03", "A04", "A05", "A12"]
    ).includes(r.code),
  ),
);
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
.cycles {
  font-size: 14px;
}
.tower-info {
  display: flex;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
  padding: 10px 12px;
  border-radius: 8px;
  margin: 12px 0;
  color: var(--teal);
  background: var(--pond);
  font-size: 13px;
}
.cycles p,
.cycles h3 {
  margin: 10px 0;
  line-height: 1.6;
}
.cycles h3 {
  font-size: 15px;
}
section {
  margin-top: 18px;
  border-top: 1px solid var(--stroke);
  padding-top: 6px;
}
.schedule,
.checks {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px 10px;
}
.schedule small {
  display: block;
  margin-top: 5px;
  color: var(--sub);
  font-size: 12px;
}
.missions > div {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
}
.missions > div,
.tiers > div {
  padding: 7px 0;
  border-bottom: 1px solid var(--stroke);
}
.checks label {
  display: flex;
  align-items: center;
  gap: 6px;
}
.checked {
  color: var(--teal);
}
</style>
