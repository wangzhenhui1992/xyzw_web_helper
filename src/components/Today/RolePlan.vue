<template>
  <div class="today-ui plan">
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
            :disabled="saving || !consent || row.busy || row.held"
            @click="submit('quick')"
          >
            授权并开启免费托管
          </button>
          <button
            class="btn"
            :disabled="saving || !consent || row.busy || row.held"
            @click="submit('authorize')"
          >
            {{ saving ? "核验中…" : renew ? "确认更新" : "仅授权，暂不开启" }}
          </button>
          <button v-if="renew" class="btn" @click="renew = false">取消</button>
        </template>
      </div>
    </template>
    <template v-else>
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
          <label v-for="t in group.items" :key="t.id">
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
      <section>
        <h3>挑战与竞猜 · 单独开启</h3>
        <label class="extra-slot">
          <input
            type="checkbox"
            v-model="draft.tasks"
            value="tower"
            aria-label="咸将塔挑战"
          />咸将塔挑战
          <small v-if="row.locks.tower" class="lock-note"
            >未解锁 · {{ row.locks.tower }}</small
          >
          <small
            v-if="draft.enabled && draft.tasks.includes('tower')"
            class="next"
            >{{ nextTime("tower") }}</small
          >
        </label>
        <p class="muted">{{ towerRoundNotice }}</p>
        <p class="muted">
          两塔的章节领奖与挑战分别授权，遇到未领章奖且未授权领奖时暂停挑战。
        </p>
        <label class="extra-slot">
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
        <p class="muted">
          赛期周二至周四 10:10、15:00、21:00 核对，挑战 10 次或胜 3
          场停止。默认出战阵容 1，不购买次数，不用道具。领奖开关独立。
        </p>
        <CampSettingsFields
          v-if="draft.tasks.includes('camp-attack')"
          v-model:settings="draft.campSettings"
          presets-only
          :disabled="row.busy"
        />
        <label class="extra-slot">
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
        <p class="muted">
          每场开赛前 60 分钟和 15
          分钟核对，选择助威数领先的一方。跳过平票和已选对阵，不消耗鼓槌。
        </p>
        <label class="extra-slot">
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
        <p class="muted">
          每场竞猜截止前 60 分钟和 15
          分钟检查，按下方选择填写所有未选的免费场次。已提交的选择不能撤回。无赛程时等待官方开放。
        </p>
        <div
          v-if="draft.tasks.includes('salt-cup')"
          class="tools cup-options"
          role="radiogroup"
          aria-label="盐杯竞猜结果"
        >
          <label v-for="(pick, i) of cupPicks" :key="pick">
            <input
              type="radio"
              v-model="draft.cupPick"
              :value="i + 1"
              name="cup-pick"
            />{{ pick }}
          </label>
        </div>
      </section>
      <section>
        <h3>其他单独授权 · 仅后台</h3>
        <template v-for="t in optIns" :key="t.id">
          <label class="extra-slot">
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
          <p class="muted">{{ t.note }}</p>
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
        请先选择盐杯竞猜结果。
      </div>
      <div v-else-if="!validPlan(draft)" class="muted">
        请至少选择一项任务。
      </div>
      <div class="between">
        <button
          class="btn primary"
          :disabled="saving || row.busy || !validPlan(draft)"
          @click="submit('plan')"
        >
          保存计划
        </button>
        <button v-if="row.local" class="text-btn" @click="renew = true">
          更新凭据
        </button>
        <NPopconfirm
          positive-text="确认撤销"
          negative-text="取消"
          @positive-click="submit('revoke')"
        >
          <template #trigger
            ><button class="text-btn" style="color: var(--rose)">
              撤销托管
            </button></template
          >
          停止此角色并删除后台凭据、计划和运行记录？已发请求无法撤回，当日消耗额度保留。
        </NPopconfirm>
      </div>
    </template>
  </div>
</template>
<script setup>
import { ShieldCheckmarkOutline } from "@vicons/ionicons5";
import { useMessage } from "naive-ui";
import { computed, ref, watch } from "vue";
import CampSettingsFields from "@/components/Club/CampSettingsFields.vue";
import { api, loginAvailable, session } from "@/tasks/api";
import { towerRoundNotice } from "@/tasks/catalog";
import { spendTask } from "@/tasks/cycleProgress";
import {
  allowed,
  costs,
  cupPicks,
  dailyBottleNotice,
  defaults,
  eventIds,
  extraOptIns,
  hostedFreeIds,
  options,
  participation,
  validPlan,
  weeklyIds,
} from "@/tasks/plan";
const props = defineProps({
  row: { type: Object, required: true },
  connect: Function,
  authorize: Function,
  refresh: Function,
});
const emit = defineEmits(["saved"]);
const spending = ref(null);
defineExpose({
  showSpending() {
    spending.value?.focus({ preventScroll: true });
    spending.value?.scrollIntoView({ block: "start" });
  },
});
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
const optIns = extraOptIns.map((id) => options.find((t) => t.id === id));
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
const draft = ref(copyPlan());
const saving = ref(false);
const consent = ref(false);
const renew = ref(false);
watch(
  () => draft.value.tasks.includes("salt-cup"),
  (v) => {
    if (!v) delete draft.value.cupPick;
  },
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
  const time = schedule?.byTask[id];
  if (!time) return "等待排程";
  return props.row.locks[id] ? `下次检查 · ${time}` : time;
}
async function submit(action) {
  saving.value = true;
  try {
    if (action === "quick") {
      await props.authorize(props.row, true);
      emit("saved");
    } else if (action === "authorize") {
      await props.authorize(props.row);
      draft.value = copyPlan();
      draft.value.enabled = false;
      draft.value.keepOnline = false;
      renew.value = false;
      consent.value = false;
    } else {
      await api(action, {
        id: props.row.id,
        ...(action === "plan" ? { plan: draft.value } : {}),
      });
      await props.refresh();
      message.success(action === "plan" ? "计划已保存" : "已撤销后台托管");
      emit("saved");
    }
  } catch (e) {
    message.error(e.message);
  } finally {
    saving.value = false;
  }
}
</script>
<style scoped>
.cup-options label {
  display: flex;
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
