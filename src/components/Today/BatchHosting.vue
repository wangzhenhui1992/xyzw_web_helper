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
        <section class="list">
          <div v-for="r in roles" :key="r.id">
            <span>{{ r.name }} · {{ r.server }}</span>
            <small :class="{ problem: results[r.id]?.kind === 'failed' }">{{
              results[r.id]?.text ??
              (!r.managed ? "未托管" : r.enabled ? "自动执行" : "已暂停")
            }}</small>
          </div>
        </section>
        <template v-if="!review">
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
            <label v-for="item in group.items" :key="item.id" class="field-row">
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
        <template v-else>
          <h3>本次变更</h3>
          <p v-if="consent">
            为 {{ localCount }} 个未托管角色新增授权，以免费预设为基础。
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
          <p class="muted">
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
            :disabled="!edited.length || !eligible"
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
  costs,
  cupPicks,
  dailyBottleNotice,
  options,
  participation,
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
const saving = ref(false);
const review = ref(false);
const done = ref(false);
const consent = ref(false);
const results = ref({});
const localCount = props.roles.filter((r) => !r.managed).length;
const eligible = computed(
  () => props.roles.length - (consent.value ? 0 : localCount),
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
                ...cupPicks.map((label, i) => [i + 1, label]),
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
const draft = ref({});
function reset() {
  draft.value = Object.fromEntries(fields.map((t) => [t.id, ""]));
  consent.value = false;
}
reset();
const edited = computed(() => fields.filter((t) => draft.value[t.id] !== ""));
const count = (kind) =>
  Object.values(results.value).filter((r) => r.kind === kind).length;
const close = () => {
  if (!saving.value) emit("close");
};
async function save() {
  if (saving.value || done.value) return;
  saving.value = true;
  const changes = Object.fromEntries(
    edited.value.map((t) => [t.id, draft.value[t.id]]),
  );
  try {
    for (const role of props.roles) {
      const { id } = role;
      if (!role.managed && !consent.value) {
        results.value[id] = { kind: "skip", text: "跳过 · 未授权" };
        continue;
      }
      if (role.busy || role.held) {
        results.value[id] = { kind: "skip", text: "跳过 · 运行中或前台占用" };
        continue;
      }
      let created = false;
      try {
        if (!session.value || account.value?.id !== owner)
          throw new Error("登录已变化");
        let gameId = role.gameId;
        if (!role.managed) {
          gameId = await authorizeRole(
            store,
            store.gameTokens.find((t) => t.id === id),
            false,
            true,
          );
          created = true;
        }
        if (!gameId || !session.value || account.value?.id !== owner)
          throw new Error("请重新核对账号");
        await api("batch-plan", { id, gameId, changes });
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
select.changed {
  border-color: var(--teal, #087862);
  color: var(--teal, #087862);
}
</style>
