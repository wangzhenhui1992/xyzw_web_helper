<template>
  <div class="today-ui plan">
    <div
      v-if="conflict"
      ref="conflictBox"
      class="warning"
      role="alert"
      tabindex="-1"
    >
      <b>托管计划已在其他页面更改</b>
      <p>原草稿未提交。请先核对变化，再基于最新设置修改。</p>
      <p v-if="row.managed">最新状态 · {{ summary(copyPlan()) }}</p>
      <p v-else>此角色已撤销托管，草稿不能重新开启授权。</p>
      <p v-if="differences">变化项目 · {{ differences }}</p>
      <button class="btn" @click="resetDraft">放弃旧草稿，使用最新设置</button>
    </div>
    <template v-if="!row.managed || renew">
      <div class="consent">
        <NIcon :size="32" color="var(--teal)"><ShieldCheckmarkOutline /></NIcon>
        <h2>{{ renew ? "更新登录凭据" : "授权后台托管" }}</h2>
        <p>
          将「{{ row.name }}」的游戏 Token 单独授权给调度服务，核验角色 ID
          后加密保存。调度服务不读取个人数据库中的 BIN、其他角色或备份。
        </p>
        <p v-if="!loginAvailable">请从正式登录入口进入后再授权托管。</p>
        <button v-else-if="!session" class="btn primary" @click="connect">
          登录账号
        </button>
        <template v-else>
          <p>
            授权会断开此角色的本机连接。{{
              renew
                ? "更新后计划和常驻均暂停。"
                : "开启后全天在线，后台按玩法开放时间自动做免费任务并领奖。默认不消耗库存道具或金砖，不开启单独授权的项目。"
            }}
          </p>
          <label class="tools"
            ><input v-model="consent" type="checkbox" />同意托管此角色</label
          >
          <button
            v-if="!renew"
            class="btn primary"
            :disabled="
              saving || !consent || row.busy || row.held || conflict || dirty
            "
            @click="submit('quick')"
          >
            授权并开启免费托管
          </button>
          <button
            class="btn"
            :disabled="
              saving || !consent || row.busy || row.held || conflict || dirty
            "
            @click="submit('authorize')"
          >
            {{ saving ? "核验中…" : renew ? "确认更新" : "仅授权，暂不开启" }}
          </button>
          <button v-if="renew" class="btn" @click="renew = false">取消</button>
        </template>
      </div>
    </template>
    <template v-else>
      <div v-if="priorSwitches" class="summary" role="status">
        <b>登录凭据已更新，计划和常驻已暂停</b>
        <p>
          更新前{{
            priorSwitches.enabled ? "已开启自动执行" : "已暂停自动执行"
          }}，{{
            priorSwitches.keepOnline ? "保持全天在线" : "未保持全天在线"
          }}。可将原开关填入草稿，核对任务和消耗上限后点「保存计划」才会生效。
        </p>
        <div class="tools">
          <button class="btn" @click="recoverSwitches">恢复原开关到草稿</button>
          <button class="text-btn" @click="priorSwitches = null">
            保持暂停
          </button>
        </div>
      </div>
      <div class="summary">
        <strong>{{ summary(draft) }}</strong>
        <div class="tools">
          <button class="text-btn" @click="showCamp">挑战与竞猜</button>
          <button class="text-btn" @click="showSpending">核对消耗上限</button>
          <button class="text-btn" @click="compact = !compact">
            {{ compact ? "展开全部任务" : "只看已选任务" }}
          </button>
        </div>
        <p v-if="row.needsSync">交还后自动任务暂缓，同步完成后按计划执行。</p>
        <p
          v-if="
            row.renewal?.pending && !row.plan.enabled && !row.plan.keepOnline
          "
        >
          已授权续期。暂停时不会主动连接，等待重连限制解除后，点「同步进度」即可验证新凭据。计划和常驻仍保持暂停。
        </p>
        <p v-if="row.scheduleError" class="warn">{{ row.scheduleError }}</p>
      </div>
      <div class="between">
        <div>
          <b>自动执行</b>
          <div class="muted">角色 ID {{ row.gameId }} · 北京时间</div>
        </div>
        <NSwitch v-model:value="draft.enabled" aria-label="启用自动执行" />
      </div>
      <p class="muted">
        开启后按玩法分批执行已选项目。暂停后仍可手动补做，同样遵守下方的授权和限额。
      </p>
      <label class="extra-slot">
        <input type="checkbox" v-model="draft.keepOnline" />全天保持在线
      </label>
      <p class="muted">
        勾选后即使暂停执行也保持在线。断线重连 5 次，连续失败后等 1 小时再试。
      </p>
      <p v-if="draft.enabled" class="timing">
        下方显示未来 8 天内各项的下次检查时间。调整后保存即可重新排程。
      </p>
      <p v-if="Object.keys(row.locks).length" class="muted">
        未解锁的项目仍保留排程。到时先检查解锁条件，满足后才按授权执行。
      </p>
      <section v-for="group of taskGroups" :key="group.title">
        <h3>{{ group.title }}</h3>
        <div class="choices">
          <label
            v-for="t in group.items"
            :key="t.id"
            v-show="!compact || draft.tasks.includes(t.id)"
          >
            <input
              v-model="draft.tasks"
              type="checkbox"
              :value="t.id"
              :aria-label="t.name"
            />
            <span :title="t.note">
              {{ t.name
              }}{{
                t.id === "4"
                  ? "（优先免费）"
                  : t.id === "13"
                    ? "（最多 3 场）"
                    : ""
              }}
              <small v-if="t.id === '14'" class="scope-note">{{
                dailyBottleNotice
              }}</small>
              <small
                v-else-if="hostedFreeIds.includes(t.id)"
                class="scope-note"
                >{{ t.note }}</small
              >
              <small v-if="row.locks[t.id]" class="lock-note"
                >未解锁 · {{ row.locks[t.id] }}</small
              >
              <small
                v-if="draft.enabled && draft.tasks.includes(t.id)"
                class="next"
                >{{ nextTime(t.id) }}</small
              >
            </span>
          </label>
        </div>
        <p class="muted">{{ group.note }}</p>
        <div
          v-if="group.items === weekly && draft.weekdays.length < 7"
          class="weekdays"
        >
          <span
            >沿用原周任务限制，仅在{{
              selectedDays
            }}执行。手动补领不受影响。</span
          >
          <button
            class="text-btn"
            @click="draft.weekdays = defaults().weekdays"
          >
            恢复全周自动安排
          </button>
        </div>
      </section>
      <section
        ref="camp"
        tabindex="-1"
        v-show="
          !compact ||
          ['tower', 'evo-fight', 'camp-attack', 'apex-guess', 'salt-cup'].some(
            (id) => draft.tasks.includes(id),
          )
        "
      >
        <h3>挑战与竞猜 · 单独开启</h3>
        <template v-for="t in towerChallenges" :key="t.id">
          <label
            v-show="!compact || draft.tasks.includes(t.id)"
            class="extra-slot"
          >
            <input
              type="checkbox"
              v-model="draft.tasks"
              :value="t.id"
              :aria-label="t.name"
            />{{ t.name }}
            <small v-if="row.locks[t.id]" class="lock-note"
              >未解锁 · {{ row.locks[t.id] }}</small
            >
            <small
              v-if="draft.enabled && draft.tasks.includes(t.id)"
              class="next"
              >{{ nextTime(t.id) }}</small
            >
          </label>
          <p v-show="!compact || draft.tasks.includes(t.id)" class="muted">
            {{ t.id === "tower" ? towerRoundNotice : t.note }}
          </p>
        </template>
        <p
          v-show="
            !compact || towerChallenges.some((t) => draft.tasks.includes(t.id))
          "
          class="muted"
        >
          两塔的章节领奖与挑战分别授权，遇到未领章奖且未授权领奖时暂停挑战。
        </p>
        <label
          v-show="!compact || draft.tasks.includes('camp-attack')"
          class="extra-slot"
        >
          <input
            type="checkbox"
            v-model="draft.tasks"
            value="camp-attack"
            aria-label="篝火营地挑战"
          />篝火营地挑战
          <small v-if="row.locks['camp-attack']" class="lock-note"
            >未解锁 · {{ row.locks["camp-attack"] }}</small
          >
          <small
            v-if="draft.enabled && draft.tasks.includes('camp-attack')"
            class="next"
            >{{ nextTime("camp-attack") }}</small
          >
        </label>
        <p
          v-show="!compact || draft.tasks.includes('camp-attack')"
          class="muted"
        >
          赛期周二至周四 10:10、15:00、21:00 核对，挑战 10 次或胜 3
          场停止。默认出战阵容 1，不购买次数，不用道具。领奖开关独立。
        </p>
        <CampSettingsFields
          v-if="draft.tasks.includes('camp-attack')"
          v-model:settings="draft.campSettings"
          presets-only
          :disabled="row.busy"
        />
        <label
          v-show="!compact || draft.tasks.includes('apex-guess')"
          class="extra-slot"
        >
          <input
            type="checkbox"
            v-model="draft.tasks"
            value="apex-guess"
            aria-label="盐山竞猜"
          />盐山竞猜
          <small v-if="row.locks['apex-guess']" class="lock-note"
            >未解锁 · {{ row.locks["apex-guess"] }}</small
          >
          <small
            v-if="draft.enabled && draft.tasks.includes('apex-guess')"
            class="next"
            >{{ nextTime("apex-guess") }}</small
          >
        </label>
        <p
          v-show="!compact || draft.tasks.includes('apex-guess')"
          class="muted"
        >
          每场开赛前 60 分钟和 15
          分钟核对。支持率按双方助威数计算，直接比较助威数选领先队。跳过平票和已选对阵，不消耗鼓槌。
        </p>
        <label
          v-show="!compact || draft.tasks.includes('salt-cup')"
          class="extra-slot"
        >
          <input
            type="checkbox"
            v-model="draft.tasks"
            value="salt-cup"
            aria-label="盐杯竞猜"
          />盐杯竞猜
          <small v-if="row.locks['salt-cup']" class="lock-note"
            >未解锁 · {{ row.locks["salt-cup"] }}</small
          >
          <small
            v-if="draft.enabled && draft.tasks.includes('salt-cup')"
            class="next"
            >{{ nextTime("salt-cup") }}</small
          >
        </label>
        <p v-show="!compact || draft.tasks.includes('salt-cup')" class="muted">
          每场截止前 60 分钟和 15
          分钟检查，只投未选的免费对阵。平局仅限积分赛，淘汰赛只能选一方。提交后不能撤回。
        </p>
        <div
          v-if="draft.tasks.includes('salt-cup')"
          class="cup-options"
          role="radiogroup"
          aria-label="盐杯竞猜策略"
        >
          <label v-for="pick in cupChoices" :key="pick.value">
            <input
              type="radio"
              v-model="draft.cupPick"
              :value="pick.value"
              name="cup-pick"
            />{{ pick.label }}
          </label>
        </div>
        <p v-if="draft.cupPick === defaultCupPick" class="muted">
          {{ popularCupNotice }}
        </p>
      </section>
      <section
        v-show="!compact || optIns.some((t) => draft.tasks.includes(t.id))"
      >
        <h3>其他单独授权 · 仅后台</h3>
        <template v-for="t in optIns" :key="t.id">
          <label
            v-show="!compact || draft.tasks.includes(t.id)"
            class="extra-slot"
          >
            <input
              type="checkbox"
              v-model="draft.tasks"
              :value="t.id"
              :aria-label="t.name"
            />
            {{ t.name }}
            <small v-if="row.locks[t.id]" class="lock-note"
              >未解锁 · {{ row.locks[t.id] }}</small
            >
            <small
              v-if="draft.enabled && draft.tasks.includes(t.id)"
              class="next"
              >{{ nextTime(t.id) }}</small
            >
          </label>
          <p v-show="!compact || draft.tasks.includes(t.id)" class="muted">
            {{ t.note }}
          </p>
        </template>
      </section>
      <section ref="spending" tabindex="-1">
        <h3>道具和金砖 · 每日上限</h3>
        <p class="muted">
          开箱方式最多选一种，切换方式仍共用当天额度。黑市需单独勾选。日常目标已达标时跳过对应操作。
        </p>
        <div v-for="t of spendOptions" :key="t.id" class="between cost">
          <div>
            <b>{{ t.name }}</b>
            <div class="muted">{{ t.note }}</div>
            <small v-if="row.locks[spendTask[t.id]]" class="lock-note">
              未解锁 · {{ row.locks[spendTask[t.id]] }}
            </small>
            <small
              v-if="draft.enabled && draft.spend.includes(t.id)"
              class="next"
            >
              {{
                spendTask[t.id] === "7" && !row.locks["7"] ? "下次开箱 · " : ""
              }}{{ nextTime(spendTask[t.id]) }}
            </small>
          </div>
          <input
            :checked="draft.spend.includes(t.id)"
            type="checkbox"
            :aria-label="`授权消耗${t.name}`"
            :value="t.id"
            :disabled="t.id === 'recruit' && !draft.tasks.includes('4')"
            @change="toggleSpend(t.id, $event.target.checked)"
          />
        </div>
        <p class="server-warning warn">
          定时和手动补做共用限额。已发送但结果不明也计入额度。仅授权黑市后才会消费金砖。
        </p>
      </section>
      <div v-if="row.busy" class="muted">执行中，请停止后再修改计划。</div>
      <div
        v-if="draft.tasks.includes('salt-cup') && !draft.cupPick"
        class="muted"
      >
        请先选择盐杯竞猜策略。
      </div>
      <div v-else-if="!validPlan(draft)" class="muted">
        请至少选择一项任务。
      </div>
      <div class="actions">
        <div v-if="dirty" class="change-note" role="status">
          <span v-if="conflict" class="warn">计划已变化，请重新核对</span>
          <span v-else>未保存 · {{ summary(draft) }}</span>
          <button class="text-btn" @click="resetDraft" :disabled="saving">
            放弃修改
          </button>
        </div>
        <div class="between">
          <button
            class="btn primary"
            :disabled="saving || row.busy || conflict || !validPlan(draft)"
            @click="submit('plan')"
          >
            保存计划
          </button>
          <button
            v-if="row.local"
            class="text-btn"
            :disabled="saving || dirty || conflict"
            @click="renew = true"
          >
            更新凭据
          </button>
          <NPopconfirm
            positive-text="确认撤销"
            negative-text="取消"
            @positive-click="submit('revoke')"
          >
            <template #trigger
              ><button
                class="text-btn"
                style="color: var(--rose)"
                :disabled="saving || conflict || dirty"
              >
                撤销托管
              </button></template
            >
            停止此角色并删除后台凭据、计划和运行记录？已发请求无法撤回，当日消耗额度保留。
          </NPopconfirm>
        </div>
      </div>
    </template>
  </div>
</template>
<script setup>
import { ShieldCheckmarkOutline } from "@vicons/ionicons5";
import { useMessage } from "naive-ui";
import { computed, nextTick, ref, watch } from "vue";
import CampSettingsFields from "@/components/Club/CampSettingsFields.vue";
import { api, loginAvailable, roleProof, session } from "@/tasks/api";
import { towerRoundNotice } from "@/tasks/catalog";
import { spendTask } from "@/tasks/cycleProgress";
import {
  allowed,
  costs,
  cupChoices,
  dailyBottleNotice,
  defaultCupPick,
  defaults,
  eventIds,
  extraOptIns,
  hostedFreeIds,
  options,
  participation,
  popularCupNotice,
  validPlan,
  weeklyIds,
} from "@/tasks/plan";
const props = defineProps({
  row: { type: Object, required: true },
  connect: Function,
  authorize: Function,
  refresh: Function,
});
const emit = defineEmits(["saved", "dirty"]);
const spending = ref(null);
const camp = ref(null);
const conflictBox = ref(null);
const compact = ref(false);
async function jump(element) {
  compact.value = false;
  await nextTick();
  element.value?.focus({ preventScroll: true });
  element.value?.scrollIntoView({ block: "start" });
}
const showSpending = () => jump(spending);
const showCamp = () => jump(camp);
defineExpose({ showSpending, showCamp, save: () => submit("plan") });
const message = useMessage();
const activities = [...eventIds, "pass-daily", "merge-rewards", "free-events"];
const daily = options.filter(
  (t) =>
    !weeklyIds.includes(t.id) &&
    !activities.includes(t.id) &&
    !participation.includes(t.id),
);
const weekly = options.filter(
  (t) => weeklyIds.includes(t.id) && !participation.includes(t.id),
);
const events = options.filter(
  (t) => activities.includes(t.id) && !participation.includes(t.id),
);
const towerChallenges = options.filter((t) =>
  ["tower", "evo-fight"].includes(t.id),
);
const optIns = extraOptIns
  .filter((id) => id !== "evo-fight")
  .map((id) => options.find((t) => t.id === id));
const taskGroups = [
  {
    title: "免费任务与进度核对",
    items: daily,
    note: "登录随连接完成。挂机从 00:35 起每 2 小时检查，盐罐每小时第 35 分检查。免费特惠、每日卡和珍宝阁 21:40 补查。竞技场在 06:00–22:00 内补免费场次。开箱、黑市和额外招募需在下方单独授权。日周活跃奖励随任务领取，23:15 和 23:45 再核对。",
  },
  {
    title: "本周任务",
    items: weekly,
    note: "周一重置后每天核对深海灯神的免费次数，通行证按本周达标情况领奖。宝箱周、招募周只查当期消耗进度，十殿只查枕头，周奖请在游戏内确认。",
  },
  {
    title: "活动奖励",
    items: events,
    note: "怪异塔和寻宝按各自赛程核对，蟠桃大会赛后领奖。功法探索需先在游戏中开启，当季约每 6 小时收取残卷。领奖不会自动参赛。",
  },
];
const spendOptions = ["recruit", "box", "box-all", "market"].map((id) =>
  costs.find((t) => t.id === id),
);
const copyPlan = () => {
  const old = JSON.parse(JSON.stringify(props.row.plan));
  old.spend = (old.spend ?? []).map((key) =>
    key === "market-first" ? "market" : key,
  );
  if (
    !old.weekdays &&
    old.tasks.includes("points") &&
    !old.tasks.includes("weekly-points")
  )
    old.tasks.push("weekly-points");
  delete old.times;
  delete old.legacyExtra;
  return { ...defaults(), ...old };
};
const summary = (plan) => {
  const spending = spendOptions
    .filter((t) => plan.spend.includes(t.id))
    .map((t) => t.name)
    .join("、");
  return [
    plan.enabled ? "自动执行" : "已暂停",
    plan.keepOnline ? "全天在线" : "按需连接",
    `${plan.tasks.length} 项`,
    spending ? `授权消耗 ${spending}` : "未授权额外消耗",
  ].join(" · ");
};
const draft = ref(copyPlan());
const original = ref(copyPlan());
// Freeze the version from when the draft was opened. Never attach a later
// poll's revision to a form containing old permissions.
const proof = ref(roleProof(props.row));
const conflict = ref(false);
const priorSwitches = ref(null);
const dirty = computed(
  () => JSON.stringify(original.value) !== JSON.stringify(draft.value),
);
const differences = computed(() => {
  if (!props.row.managed) return "";
  const old = original.value;
  const next = copyPlan();
  const names = [];
  for (const [field, label] of [
    ["enabled", "自动执行"],
    ["keepOnline", "全天在线"],
    ["weekdays", "星期"],
    ["campSettings", "营地阵容"],
    ["cupPick", "盐杯策略"],
  ]) {
    if (JSON.stringify(old[field]) !== JSON.stringify(next[field]))
      names.push(label);
  }
  for (const [field, items] of [
    ["tasks", options],
    ["spend", spendOptions],
  ]) {
    for (const t of items) {
      const now = next[field].includes(t.id);
      if (old[field].includes(t.id) !== now)
        names.push((now ? "开启" : "关闭") + t.name);
    }
  }
  return names.join("、");
});
watch(
  dirty,
  (v) => {
    if (v) priorSwitches.value = null;
    emit("dirty", v);
  },
  { flush: "sync" },
);
const saving = ref(false);
const consent = ref(false);
const renew = ref(false);
function recoverSwitches() {
  if (!priorSwitches.value || conflict.value) return;
  Object.assign(draft.value, priorSwitches.value);
  priorSwitches.value = null;
}
function resetDraft() {
  priorSwitches.value = null;
  original.value = copyPlan();
  draft.value = copyPlan();
  proof.value = roleProof(props.row);
  renew.value = false;
  consent.value = false;
  conflict.value = false;
}
watch(
  () => [props.row.managed, props.row.revision, props.row.gameId].join("/"),
  () => {
    if (saving.value) return;
    if (!dirty.value && !renew.value) resetDraft();
    else {
      conflict.value = true;
      void jump(conflictBox);
    }
  },
);
watch(
  () => draft.value.tasks.includes("salt-cup"),
  (v) => {
    if (v) draft.value.cupPick ??= defaultCupPick;
    else delete draft.value.cupPick;
  },
  { immediate: true },
);
watch(
  () => draft.value.tasks.includes("4"),
  (v) => {
    if (!v)
      draft.value.spend = draft.value.spend.filter((id) => id !== "recruit");
  },
);
function toggleSpend(id, checked) {
  draft.value.spend = draft.value.spend.filter(
    (key) => key !== id && !(checked && spendTask[id] === spendTask[key]),
  );
  if (checked) draft.value.spend.push(id);
}
const selectedDays = computed(() =>
  draft.value.weekdays.map((d) => `周${"一二三四五六日"[d - 1]}`).join("、"),
);
function nextTime(id) {
  const { plan, schedule } = props.row;
  if (
    !plan.enabled ||
    !allowed(plan, id) ||
    (weeklyIds.includes(id) &&
      (plan.weekdays?.length ?? 7) !== draft.value.weekdays.length)
  )
    return "保存后排程";
  if (props.row.scheduleError) return "排程异常";
  if (props.row.needsSync) return "等待同步";
  const time = schedule?.byTask[id];
  if (!time) return "等待排程";
  return props.row.locks[id] ? `下次检查 · ${time}` : time;
}
async function submit(action) {
  if (saving.value || conflict.value) return false;
  if (
    action === "plan" &&
    (!props.row.managed || props.row.busy || !validPlan(draft.value))
  ) {
    message.warning("请先检查计划设置和角色执行状态");
    return false;
  }
  saving.value = true;
  try {
    if (action === "quick") {
      await props.authorize(props.row, true);
      emit("saved");
    } else if (action === "authorize") {
      const {
        managed,
        gameId,
        revision,
        plan: { enabled, keepOnline },
      } = props.row;
      await props.authorize(props.row);
      await nextTick();
      resetDraft();
      if (
        managed &&
        (enabled || keepOnline) &&
        gameId === props.row.gameId &&
        revision !== props.row.revision &&
        !draft.value.enabled &&
        !draft.value.keepOnline
      )
        priorSwitches.value = { enabled, keepOnline: !!keepOnline };
    } else {
      await api(action, {
        ...proof.value,
        ...(action === "plan" ? { plan: draft.value } : {}),
      });
      await props.refresh();
      await nextTick();
      resetDraft();
      message.success(action === "plan" ? "计划已保存" : "已撤销后台托管");
      emit("saved");
    }
    return true;
  } catch (e) {
    if (e.status === 409) {
      conflict.value = true;
      await props.refresh();
      await jump(conflictBox);
    }
    message.error(e.message);
    return false;
  } finally {
    saving.value = false;
  }
}
</script>
<style scoped>
.warning,
.summary {
  padding: 12px;
  font-size: 13px;
  margin: 12px 0;
  background: var(--pond);
  border-radius: 8px;
  overflow-wrap: anywhere;
}
.warning {
  border: 1px solid var(--rose);
}
.summary .tools {
  margin-top: 8px;
}
.actions {
  position: sticky;
  bottom: 0;
  z-index: 1;
  padding: 10px 0 max(10px, env(safe-area-inset-bottom));
  border-top: 1px solid var(--stroke);
  background: var(--sheet);
}
.change-note {
  font-size: 12px;
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}
.change-note .text-btn {
  flex-shrink: 0;
}
.plan input {
  scroll-margin-bottom: 132px;
}
.plan :deep(.n-switch),
.plan section {
  scroll-margin-block: 30px 132px;
}
.cup-options {
  display: grid;
  grid-template-columns: auto repeat(3, 1fr);
  gap: 8px;
  margin: 8px 0;
}
@media (max-width: 470px) {
  .cup-options {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .cup-options label:first-child {
    grid-column: 1 / -1;
  }
}
.cup-options label {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 5px;
  cursor: pointer;
  padding: 6px 10px;
  background: var(--pond);
  border-radius: 7px;
}
.extra-slot {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 14px 0 6px;
  font-weight: 600;
}
.plan section {
  border-top: 1px solid var(--stroke);
  padding-top: 18px;
  margin: 20px 0;
}
.timing,
.weekdays {
  font-size: 13px;
  margin: 12px 0;
  background: var(--pond);
  color: var(--teal);
  border-radius: 8px;
  padding: 8px 12px;
}
.weekdays button {
  display: block;
  margin-top: 4px;
}
.choices,
.cost {
  margin: 14px 0;
}
.between.cost {
  flex-wrap: nowrap;
}
.choices {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px 8px;
}
.choices label {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}
.scope-note,
.lock-note {
  display: block;
  color: var(--sub);
  font-size: 12px;
  font-weight: 400;
}
.extra-slot:has(.lock-note) {
  flex-wrap: wrap;
}
.next {
  display: block;
  color: var(--teal);
  font-size: 12px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
.choices input {
  flex-shrink: 0;
}
.consent {
  display: grid;
  justify-items: start;
  gap: 18px;
  line-height: 1.8;
  padding-top: 18px;
}
</style>
