<template>
  <NDrawer
    :show="true"
    width="min(540px,100vw)"
    :mask-closable="!saving"
    :close-on-esc="!saving"
    @update:show="close"
  >
    <NDrawerContent title="批量设置托管" :closable="!saving">
      <div class="today-ui batch-hosting">
        <p>
          <b>{{ scope }} {{ roles.length }} 个角色</b> · 已托管
          {{ roles.length - localCount }} 个
        </p>
        <p class="muted">
          只修改指定项。每个角色保留自己的阵容、周期、其他任务和当日已用额度。自动续期需另行授权。
        </p>
        <template v-if="!review && roles.length > 1 && sources.length">
          <NButton @click="switchMode">{{
            copying ? "返回批量设置" : "复制单项策略"
          }}</NButton>
          <template v-if="copying">
            <label class="field-row">
              <span>来源角色</span>
              <select v-model="sourceId" aria-label="来源角色">
                <option v-for="r in sources" :key="r.id" :value="r.id">
                  {{ r.name }} · {{ r.server }}
                </option>
              </select>
            </label>
            <label class="field-row">
              <span>复制的任务</span>
              <select v-model="taskId" aria-label="复制的任务">
                <option value="">请选择一项</option>
                <option v-for="task in options" :key="task.id" :value="task.id">
                  {{ task.name }}
                </option>
              </select>
            </label>
          </template>
        </template>
        <template v-if="copying">
          <p v-if="taskId">
            <b
              >{{ source.name }} · {{ copyField.name }} ·
              {{ choiceLabel(copyValue) }}</b
            >
          </p>
          <p class="muted">
            仅复制这一项的开关或盐杯选项。不会授权新角色或更改自动执行、消耗额度、常驻和续期。保存后各角色独立，不跟随来源变化。
          </p>
          <p v-if="copyField?.note">{{ copyField.note }}</p>
        </template>
        <section class="list">
          <div v-for="r in activeRoles" :key="r.id">
            <span
              >{{ r.name }} · {{ r.server }}
              <small v-if="copying && taskId && !skipped(r)" class="muted">{{
                copyPreview(r)
              }}</small>
              <small v-else-if="!copying && review && !done" class="muted">{{
                preview(r)
              }}</small>
            </span>
            <small :class="{ problem: results[r.id]?.kind === 'failed' }">{{
              results[r.id]?.text ??
              skipped(r) ??
              (!r.managed ? "未托管" : r.enabled ? "自动执行" : "已暂停")
            }}</small>
          </div>
        </section>
        <template v-if="!review && !copying">
          <label v-if="localCount" class="consent">
            <input type="checkbox" v-model="consent" />
            同意将其中 {{ localCount }} 个未托管角色的游戏 Token
            单独授权给后台。会断开这些角色的本机连接，并以免费预设为基础应用下方设置。未指定的自动执行和常驻默认关闭。
          </label>
          <p v-if="localCount && !consent" class="muted">
            未同意授权的角色会跳过。
          </p>
          <section v-for="group in groups" :key="group.name">
            <h3>{{ group.name }}</h3>
            <label
              v-for="item in group.items"
              :key="item.id"
              class="field-row"
              :class="{ 'cup-field': item.id === 'salt-cup' }"
            >
              <span
                >{{ item.name
                }}<small v-if="item.note" class="muted">{{
                  item.note
                }}</small></span
              >
              <select
                :aria-label="`批量${item.name}`"
                v-model="draft[item.id]"
                :class="{ changed: draft[item.id] !== '' }"
              >
                <option value="">保持原样</option>
                <option
                  v-for="[value, label] in item.choices || toggles"
                  :key="String(value)"
                  :value="value"
                >
                  {{ label }}
                </option>
              </select>
            </label>
          </section>
        </template>
        <template v-else-if="review">
          <h3>本次变更</h3>
          <p>
            确认提交 {{ eligible }} 个角色，跳过
            {{ roles.length - eligible }} 个。请保持此页打开到全部返回。
          </p>
          <p v-if="consent && !copying">
            未托管且可执行的角色将新增授权，以免费预设为基础。
          </p>
          <p v-for="item in edited" :key="item.id">
            <b
              >{{ item.name }} ·
              {{
                (item.choices || toggles).find(([v]) => v === draft[item.id])[1]
              }}</b
            >
            <small class="muted">{{ item.note }}</small>
          </p>
          <p v-if="!copying" class="muted">
            开启自动执行后，原已授权的消耗和参赛项目也会按计划恢复。保存不会重置当日限额。
          </p>
          <p v-if="done" role="status">
            成功 {{ count("ok") }} · 跳过 {{ count("skip") }} · 失败
            {{ count("failed") }}
          </p>
        </template>
      </div>
      <template #footer>
        <div class="footer">
          <NButton
            v-if="!done"
            :disabled="saving"
            @click="review ? (review = false) : reset()"
            >{{ review ? "返回修改" : "重置选择" }}</NButton
          >
          <NButton
            v-if="!review"
            type="primary"
            :disabled="!eligible || (!copying && !edited.length)"
            @click="review = true"
            >核对设置 ({{ eligible }})</NButton
          >
          <NButton
            v-else-if="!done"
            type="primary"
            :loading="saving"
            @click="save"
            >确认应用 ({{ eligible }})</NButton
          >
          <NButton v-else type="primary" @click="close">完成</NButton>
        </div>
      </template>
    </NDrawerContent>
  </NDrawer>
</template>
<script setup>
import { computed, ref } from "vue";
import { useTokenStore } from "@/stores/tokenStore";
import { account, api, authorizeRole, session } from "@/tasks/api";
import {
  allowed,
  costs,
  cupChoices,
  dailyBottleNotice,
  options,
  participation,
  validPlan,
  weeklyIds,
} from "@/tasks/plan";

const props = defineProps({
  roles: { type: Array, required: true },
  scope: String,
  refresh: Function,
});
const emit = defineEmits(["close"]);
const store = useTokenStore();
const owner = account.value?.id;
// A newly authorized local entry must still be the exact role shown in
// the consent list. Credentials remain inside the store and this closure.
const originals = new Map(
  props.roles
    .filter((r) => !r.managed)
    .map(({ id }) => {
      const t = store.gameTokens.find((item) => item.id === id);
      return [
        id,
        t && {
          name: t.name,
          server: t.server,
          roleId: t.roleId,
          token: t.token,
          wsUrl: t.wsUrl,
        },
      ];
    }),
);
const saving = ref(false);
const review = ref(false);
const done = ref(false);
const consent = ref(false);
const results = ref({});
const localCount = props.roles.filter((r) => !r.managed).length;
function skipped(role) {
  if (copying.value) return copySkip(role);
  if (!role.managed && !consent.value) return "跳过 · 未授权";
  if (role.busy || role.held) return "跳过 · 运行中或前台占用";
  return null;
}
function preview(role) {
  if (skipped(role)) return "";
  const locked = edited.value
    .filter((t) => role.locks?.[t.id] && draft.value[t.id] !== false)
    .map((t) => t.name);
  const spend = costs
    .filter((c) => role.plan?.spend?.includes(c.id))
    .map((c) => c.name);
  const info = [];
  if (spend.length) info.push(`现有消耗授权 ${spend.join("、")}`);
  if (draft.value["camp-attack"] === true)
    info.push(`营地出战阵容 ${role.plan?.campSettings?.campFormation ?? 1}`);
  if (locked.length) info.push(`等待解锁 ${locked.join("、")}`);
  return info.join(" · ");
}
const eligible = computed(
  () => activeRoles.value.filter((role) => !skipped(role)).length,
);
const toggles = [
  [true, "开启"],
  [false, "关闭"],
];
const free = options.filter((t) => !participation.includes(t.id));
const groups = [
  {
    name: "运行方式",
    items: [
      { id: "enabled", name: "自动执行" },
      { id: "keepOnline", name: "全天保持在线" },
    ],
  },
  {
    name: "日常与活动",
    items: free
      .filter((t) => !weeklyIds.includes(t.id))
      .map((t) => ({ ...t, note: t.id === "14" ? dailyBottleNotice : "" })),
  },
  { name: "本周任务", items: free.filter((t) => weeklyIds.includes(t.id)) },
  {
    name: "挑战与竞猜 · 单独授权",
    items: options
      .filter((t) => participation.includes(t.id))
      .map((t) =>
        t.id === "salt-cup"
          ? {
              ...t,
              choices: [
                [0, "关闭"],
                ...cupChoices.map(({ label, value }) => [value, label]),
              ],
            }
          : t,
      ),
  },
  {
    name: "道具和金砖 · 每日上限",
    items: [
      ...costs.filter((t) => ["recruit", "market"].includes(t.id)),
      {
        id: "boxes",
        name: "开箱",
        note: costs
          .filter((t) => ["box", "box-all"].includes(t.id))
          .map((t) => `${t.name} · ${t.note}`)
          .join("。"),
        choices: [
          ["off", "关闭"],
          ["box", "木质宝箱"],
          ["box-all", "顺序开箱"],
        ],
      },
    ],
  },
];
const fields = groups.flatMap((g) => g.items);
// The drawer owns one point-in-time snapshot. A status poll or later change
// to the source plan cannot expand this confirmation.
const snapshot = JSON.parse(JSON.stringify(props.roles));
const sources = snapshot.filter(
  (r) => r.managed && r.gameId && r.revision && validPlan(r.plan),
);
const copying = ref(false);
const activeRoles = computed(() => (copying.value ? snapshot : props.roles));
const sourceId = ref(sources[0]?.id);
const source = computed(() => sources.find((r) => r.id === sourceId.value));
const taskId = ref("");
const copyField = computed(() => fields.find((t) => t.id === taskId.value));
function valueOfTask(role) {
  const active = allowed(role.plan, taskId.value);
  return taskId.value === "salt-cup"
    ? active
      ? role.plan.cupPick
      : 0
    : active;
}
const copyValue = computed(() => valueOfTask(source.value));
const choiceLabel = (value) =>
  (copyField.value.choices || toggles).find(([v]) => v === value)?.[1];
function switchMode() {
  copying.value = !copying.value;
}
function copySkip(role) {
  const id = taskId.value;
  if (role.id === sourceId.value) return "来源 · 保持原样";
  if (!role.managed) return "跳过 · 未托管，需单独授权";
  if (!id) return "待选择任务";
  if (role.busy || role.held) return "跳过 · 运行中或前台占用";
  if (role.locks?.[id]) return `跳过 · 未解锁，${role.locks[id]}`;
  if (role.blocked || !role.gameId || !role.revision)
    return "跳过 · 连接或授权不可用，保留原计划";
  const issue = role.actions?.[id] ?? role.issues?.[id];
  if (issue) return `跳过 · ${issue.note || "上次任务尚无结果，保留原计划"}`;
  if (
    id === "camp-attack" &&
    ![1, 2, 3, 4, 5, 6].includes(role.plan?.campSettings?.campFormation)
  )
    return "跳过 · 营地阵容无效，请先核对";
  if (!validPlan(role.plan)) return "跳过 · 计划无效，请先核对";
  if (role.needsSync || !role.view) return "跳过 · 进度未知，保留原计划";
  const goal = role.view.states?.find((s) => String(s.condition) === id);
  const pass = role.passes?.[id];
  if (
    copyField.value.condition &&
    !["pending", "claimable", "claimed"].includes(goal?.status)
  )
    return "跳过 · 该任务进度未知，保留原计划";
  if (
    ["claimed", "claimable"].includes(goal?.status) ||
    pass?.status === "completed"
  )
    return "跳过 · 本期已完成";
  if (
    ["blocked", "deferred", "failed", "running", "sent", "skipped"].includes(
      pass?.status,
    )
  )
    return `跳过 · ${pass.note || "暂不可执行"}`;
  if (valueOfTask(role) === copyValue.value) return "跳过 · 设置相同";
  if (!copyValue.value) {
    if (id === "4" && role.plan.spend.includes("recruit"))
      return "跳过 · 请单独核对招募令授权";
    if (id === "legacy-hangup" && role.plan.legacyExtra)
      return "跳过 · 请单独核对额外领取设置";
    if (role.plan.tasks.length === 1 && !role.plan.spend.length)
      return "跳过 · 至少保留一项任务";
  }
  return null;
}
function copyPreview(role) {
  const id = taskId.value;
  return [
    `${choiceLabel(valueOfTask(role))} → ${choiceLabel(copyValue.value)}`,
    id === "camp-attack" && `保留阵容 ${role.plan.campSettings.campFormation}`,
    !copyField.value.condition &&
      !role.passes?.[id] &&
      "暂无该项回执，运行时核实",
  ]
    .filter(Boolean)
    .join(" · ");
}

const draft = ref({});
function reset() {
  if (copying.value) {
    sourceId.value = sources[0]?.id;
    taskId.value = "";
    return;
  }
  draft.value = Object.fromEntries(fields.map((t) => [t.id, ""]));
  consent.value = false;
}
reset();
const edited = computed(() =>
  copying.value ? [] : fields.filter((t) => draft.value[t.id] !== ""),
);
const count = (kind) =>
  Object.values(results.value).filter((r) => r.kind === kind).length;
const close = () => {
  if (!saving.value) emit("close");
};
async function save() {
  if (saving.value || done.value) return;
  saving.value = true;
  const changes = copying.value
    ? { [taskId.value]: copyValue.value }
    : Object.fromEntries(edited.value.map((t) => [t.id, draft.value[t.id]]));
  try {
    for (const role of activeRoles.value) {
      const { id } = role;
      const reason = skipped(role);
      if (reason) {
        results.value[id] = { kind: "skip", text: reason };
        continue;
      }
      let created = false;
      try {
        if (!session.value || account.value?.id !== owner)
          throw new Error("登录已变化");
        let { gameId, revision } = role;
        if (!role.managed) {
          const token = store.gameTokens.find((t) => t.id === id);
          const initial = originals.get(id);
          if (
            !token ||
            !initial ||
            Object.keys(initial).some((key) => initial[key] !== token[key])
          )
            throw new Error("本机角色已变化，请重新选取角色");
          ({ gameId, revision } = await authorizeRole(
            store,
            token,
            false,
            true,
            true,
          ));
          created = true;
        }
        if (!gameId || !session.value || account.value?.id !== owner)
          throw new Error("请重新核对账号");
        await api("batch-plan", { id, gameId, revision, changes });
        results.value[id] = { kind: "ok", text: "已保存" };
      } catch (e) {
        results.value[id] = {
          kind: "failed",
          text: (created ? "已授权但计划未保存 · " : "未保存 · ") + e.message,
        };
      }
    }
    done.value = true;
    await props.refresh();
  } finally {
    saving.value = false;
  }
}
</script>
<style scoped>
.batch-hosting {
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.batch-hosting h3 {
  font-size: 15px;
  margin: 22px 0 6px;
}
.list {
  max-height: 180px;
  overflow: auto;
  background: var(--pond);
  border-radius: 9px;
  padding: 9px 13px;
}
.list > div,
.field-row,
.footer {
  display: flex;
  gap: 12px;
  justify-content: space-between;
  align-items: center;
  padding: 6px 0;
}
.list small {
  text-align: right;
  flex: 0 0 42%;
}
.problem {
  color: var(--rose, #c12b40);
}
.consent {
  display: block;
  margin-top: 14px;
}
.field-row {
  border-bottom: 1px solid var(--stroke, #94a3b83b);
  padding: 10px 0;
}
small {
  display: block;
  font-size: 12px;
}
select {
  border: 1px solid var(--stroke, #94a3b8);
  background: var(--sheet);
  color: inherit;
  border-radius: 6px;
  padding: 6px;
  font: inherit;
  max-width: 42%;
}
.cup-field {
  flex-wrap: wrap;
}
.cup-field select {
  max-width: 100%;
}
select.changed {
  border-color: var(--teal, #087862);
  color: var(--teal, #087862);
}
</style>
