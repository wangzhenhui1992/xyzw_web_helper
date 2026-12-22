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
        <p v-if="!secure">
          当前为 HTTP 本机页，无法上传托管凭据。请在 HTTPS 或 SSH
          隧道的托管页操作。
        </p>
        <button v-else-if="!session" class="btn primary" @click="connect">
          首次验证设备
        </button>
        <template v-else>
          <p>
            授权会断开此角色的本机连接。{{
              renew
                ? "更新后计划和常驻均暂停。"
                : "可立即开启全天在线，默认每天 08:00 和 20:30 执行免费任务及领奖。错过的时段会补做一次，不消耗库存、不参加营地挑战或竞猜。"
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
          <b>定时执行</b>
          <div class="muted">角色 ID {{ row.gameId }} · 北京时间</div>
        </div>
        <NSwitch v-model:value="draft.enabled" aria-label="启用定时执行" />
      </div>
      <p class="muted">
        启用后，后台在执行日保持游戏连接。断线最多重连 5 次，连续失败后等 1
        小时再试。前台接管时会释放连接。
      </p>
      <label class="extra-slot">
        <input type="checkbox" v-model="draft.keepOnline" />全天保持在线
      </label>
      <p class="muted">
        独立于定时执行。暂停任务后仍可在线，前台使用时让出连接。关闭两项可让后台下线。
      </p>
      <div class="tools times">
        <label v-for="(_, i) in draft.times" :key="i" class="tools"
          ><input
            v-model="draft.times[i]"
            class="field"
            type="time"
            :aria-label="`执行时间 ${i + 1}`"
          /><button
            v-if="draft.times.length > 1"
            class="icon-btn"
            :aria-label="`移除时间 ${i + 1}`"
            @click="draft.times.splice(i, 1)"
          >
            ×
          </button></label
        >
        <button
          v-if="draft.times.length < 6"
          class="text-btn"
          @click="draft.times.push('')"
        >
          ＋ 添加时间
        </button>
      </div>
      <p class="muted">
        每天最多 6
        个时间点。错过多轮只补一次，前台使用时顺延。暂停定时后仍可手动执行。
      </p>
      <section>
        <h3>每日免费任务与领奖</h3>
        <div class="choices">
          <label v-for="t in daily" :key="t.id"
            ><input v-model="draft.tasks" type="checkbox" :value="t.id" />{{
              t.name
            }}{{
              t.id === "4" ? "（免费）" : t.id === "13" ? "（最多 3 场）" : ""
            }}</label
          >
        </div>
        <p class="muted">
          按计划自动领取已达标积分和已勾选的奖励。登录随连接完成。黑市购买保留手动操作。竞技场按当前阵容在
          06:00–22:00 内补场。
        </p>
      </section>
      <section>
        <h3>本周任务</h3>
        <div class="choices">
          <label v-for="t in weekly" :key="t.id"
            ><input v-model="draft.tasks" type="checkbox" :value="t.id" />{{
              t.name
            }}</label
          >
        </div>
        <p class="muted">
          以下日期只限制定时领取周奖励、深海免费扫荡和通行证周任务，手动补领不受影响。
        </p>
        <div class="tools weekdays">
          <label
            v-for="(name, i) of ['一', '二', '三', '四', '五', '六', '日']"
            :key="name"
            ><input
              v-model="draft.weekdays"
              type="checkbox"
              :value="i + 1"
            />周{{ name }}</label
          >
        </div>
        <div v-if="!draft.weekdays.length" class="muted">请至少选一天。</div>
        <h3>活动奖励</h3>
        <div class="choices">
          <label v-for="t in events" :key="t.id"
            ><input v-model="draft.tasks" type="checkbox" :value="t.id" />{{
              t.name
            }}</label
          >
        </div>
        <p class="muted">
          按开放状态核对免费奖励。活动补领不参赛，不购买或消耗活动道具。
        </p>
        <label v-if="draft.tasks.includes('legacy-hangup')" class="extra-slot">
          <input type="checkbox" v-model="draft.legacyExtra" />每 6
          小时加收功法残卷
        </label>
        <p v-if="draft.legacyExtra" class="muted">
          00:05、06:05、12:05、18:05 单独加收。基础容量为 6
          小时，请先在游戏内开启探索。
        </p>
      </section>
      <section>
        <h3>挑战与竞猜 · 单独开启</h3>
        <label class="extra-slot">
          <input
            type="checkbox"
            v-model="draft.tasks"
            value="camp-attack"
          />篝火营地挑战
        </label>
        <p class="muted">
          赛期周二至周四 10:00–22:00，基础挑战 10 次或胜 3 场停止。默认出战阵容
          1，不购买次数，不用道具。领奖开关独立。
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
          />盐山竞猜
        </label>
        <p class="muted">
          开赛前选助威数领先的一方，跳过平票和已选对阵。不消耗鼓槌。两项沿用角色的每日时间点，建议覆盖早间和
          20:30 的晚场。
        </p>
      </section>
      <section>
        <h3>道具消耗 · 每日上限</h3>
        <div v-for="t of costs" :key="t.id" class="between cost">
          <div>
            <b>{{ t.name }}</b>
            <div class="muted">{{ t.note }}</div>
          </div>
          <input
            v-model="draft.spend"
            type="checkbox"
            :aria-label="`授权消耗${t.name}`"
            :value="t.id"
            :disabled="t.id === 'recruit' && !draft.tasks.includes('4')"
          />
        </div>
        <p class="server-warning warn">
          勾选后，定时和手动补做共用限额。结果不明也计入额度。不会自动消费金砖。
        </p>
      </section>
      <div v-if="row.busy" class="muted">执行中，请停止后再修改计划。</div>
      <div v-if="!validPlan(draft)" class="muted">
        请选择任务并填写不重复的时间。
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
import { ref, watch } from "vue";
import CampSettingsFields from "@/components/Club/CampSettingsFields.vue";
import { api, secure, session } from "@/tasks/api";
import {
  costs,
  defaults,
  eventIds,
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
const message = useMessage();
const daily = options.filter(
  (t) =>
    !weeklyIds.includes(t.id) &&
    !eventIds.includes(t.id) &&
    !participation.includes(t.id),
);
const weekly = options.filter((t) => weeklyIds.includes(t.id));
const events = options.filter((t) => eventIds.includes(t.id));
const copyPlan = () => {
  const old = JSON.parse(JSON.stringify(props.row.plan));
  if (
    !old.weekdays &&
    old.tasks.includes("points") &&
    !old.tasks.includes("weekly-points")
  )
    old.tasks.push("weekly-points");
  return { ...defaults(), ...old };
};
const draft = ref(copyPlan());
const saving = ref(false);
const consent = ref(false);
const renew = ref(false);
watch(
  () => draft.value.tasks.includes("4"),
  (v) => {
    if (!v)
      draft.value.spend = draft.value.spend.filter((id) => id !== "recruit");
  },
);
watch(
  () => draft.value.tasks.includes("legacy-hangup"),
  (enabled) => {
    if (!enabled) draft.value.legacyExtra = false;
  },
);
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
.weekdays,
.times,
.choices,
.cost {
  margin: 14px 0;
}
.choices {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px 8px;
}
.choices label {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}
.times label {
  gap: 2px;
}
.consent {
  display: grid;
  justify-items: start;
  gap: 18px;
  line-height: 1.8;
  padding-top: 18px;
}
</style>
