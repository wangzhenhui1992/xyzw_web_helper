<template>
  <main class="today-ui today">
    <div class="between heading">
      <div class="tools title">
        <h1>今日进度</h1>
        <span
          ><NIcon :size="16"><CalendarOutline /></NIcon>{{ dateLabel }}</span
        >
      </div>
      <div class="tools">
        <template v-if="rows.length">
          <button class="btn" @click="run(targets, 'overview-sync')">
            <NIcon :size="16"><RefreshOutline /></NIcon>同步进度
          </button>
          <button class="btn" @click="confirmRun(targets, 'rewards')">
            <NIcon :size="16"><GiftOutline /></NIcon>只领奖
          </button>
          <button class="btn primary" @click="confirmRun(targets, 'all')">
            <NIcon :size="16"><Play /></NIcon
            >{{ selected.length ? `补做所选 (${targets.length})` : "一键补做" }}
          </button>
        </template>
        <RouterLink v-else to="/tokens" class="btn primary"
          ><NIcon :size="17"><Add /></NIcon>添加角色</RouterLink
        >
      </div>
    </div>
    <div v-if="unreachable" class="server-warning warn">
      托管服务连接异常，当前为上次同步结果。请检查服务后再试。
    </div>
    <div v-if="rows.length" class="stats">
      <section class="sheet metric">
        <div
          class="progress-ring"
          :style="{ '--score': `${(percent ?? 0) * 3.6}deg` }"
        >
          <b>{{ percent === null ? "—" : `${percent}%` }}</b>
        </div>
        <div>
          <span
            >日常达标{{
              synced !== rows.length ? ` · ${synced} 号已同步` : ""
            }}</span
          >
          <p>
            {{ synced ? totalDone : "—"
            }}<small v-if="synced"> / {{ synced * 10 }} 项</small>
          </p>
        </div>
      </section>
      <section v-for="item in metrics" :key="item.name" class="sheet metric">
        <span class="metric-icon" :class="item.tone"
          ><NIcon :size="23"><component :is="item.icon" /></NIcon
        ></span>
        <div>
          <span>{{ item.name }}</span>
          <p>
            {{ item.count }}<small> {{ item.unit }}</small>
          </p>
        </div>
      </section>
    </div>
    <section v-else class="welcome">
      <div>
        <span class="eyeline">多角色日常</span>
        <h2>把每天的任务放在一张表里</h2>
        <p>
          添加角色后可逐项核对进度、补做和领奖。开启后台托管，关掉网页也能按时执行。
        </p>
        <button class="text-btn" @click="showSection('catalog')">
          浏览任务和奖励 <NIcon><ArrowForwardOutline /></NIcon>
        </button>
      </div>
      <PondScene class="pond" />
    </section>
    <section class="sheet board">
      <div class="between board-head">
        <div class="tools tabs" role="group" aria-label="查看进度">
          <button
            v-for="item in tabs"
            :key="item"
            :aria-pressed="tab === item"
            @click="tab = item"
          >
            {{ item
            }}<span v-if="item === tabs[0] && rows.length">{{
              rows.length
            }}</span>
          </button>
        </div>
        <div v-if="tab === tabs[0] && rows.length" class="tools search">
          <label
            ><NIcon><SearchOutline /></NIcon
            ><input
              v-model.trim="query"
              aria-label="搜索角色"
              placeholder="搜索角色或区服"
          /></label>
          <select v-model="filter" class="field" aria-label="筛选角色">
            <option v-for="f in filters" :key="f">{{ f }}</option>
          </select>
        </div>
        <div v-else-if="tab === tabs[0]" class="muted">
          每日 10 项 · 共 110 积分
        </div>
      </div>
      <template v-if="tab === tabs[0]">
        <template v-if="rows.length">
          <OnlineControls class="presence" :ids="rows.map((r) => r.id)" />
          <div class="scroll-x">
            <table class="matrix">
              <thead>
                <tr>
                  <th class="fixed role">
                    <label class="tools"
                      ><input
                        type="checkbox"
                        aria-label="选择筛选结果"
                        :checked="
                          !!visible.length &&
                          visible.every((r) => selected.includes(r.id))
                        "
                        @change="selectVisible"
                      />角色 / 区服</label
                    >
                  </th>
                  <th>日活跃</th>
                  <th>周活跃</th>
                  <th>活动奖励</th>
                  <th v-for="goal in goals" :key="goal.id">{{ goal.name }}</th>
                  <th>状态</th>
                  <th>下次执行</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="(r, i) in visible"
                  :key="r.id"
                  :class="{ highlighted: selected.includes(r.id) }"
                >
                  <td class="fixed role">
                    <div class="tools">
                      <input
                        type="checkbox"
                        :aria-label="`选择 ${r.name}`"
                        v-model="selected"
                        :value="r.id"
                      />
                      <button
                        class="role-btn"
                        :title="r.name"
                        @click="inspect(r)"
                      >
                        <span
                          class="initial"
                          :class="['good', 'info', 'warn', 'bad'][i % 4]"
                          >{{ r.name?.slice(0, 1) }}</span
                        >
                        <span class="name"
                          ><b>{{ r.name }}</b
                          ><small>{{ r.server || "未标注区服" }}</small></span
                        >
                      </button>
                    </div>
                  </td>
                  <td>
                    <button
                      v-if="r.view?.daily"
                      class="points"
                      @click="inspect(r)"
                    >
                      <b>{{ r.view.daily.points }}</b
                      ><small> / 100</small
                      ><span
                        ><i
                          :style="{
                            width: `${Math.min(100, r.view.daily.points)}%`,
                          }"
                      /></span>
                    </button>
                    <span v-else class="unknown">—</span>
                  </td>
                  <td>
                    <button
                      class="cell"
                      :class="r.weekReady ? 'warn' : 'info'"
                      :aria-label="`${r.name} 查看本周进度`"
                      @click="showSection('weekly', r.id)"
                    >
                      {{
                        r.weekView?.weekly
                          ? `${r.weekView.weekly.points} / 500`
                          : "查看"
                      }}<small v-if="r.weekReady">
                        · {{ r.weekReady }} 待领</small
                      >
                    </button>
                  </td>
                  <td>
                    <button
                      class="cell"
                      :class="r.eventReady ? 'warn' : 'info'"
                      :aria-label="`${r.name} 查看活动进度`"
                      @click="showSection('events', r.id)"
                    >
                      {{
                        r.eventReady
                          ? `${r.eventReady} 待领`
                          : r.eventCount
                            ? `已查 ${r.eventCount}/${eventIds.length}`
                            : "查看"
                      }}
                    </button>
                  </td>
                  <td v-for="goal in goals" :key="goal.id">
                    <button
                      class="cell"
                      :class="tone(r, goal)"
                      :aria-label="`${r.name} ${goal.name} ${caption(r, goal)}`"
                      :title="`${goal.name} · ${caption(r, goal)}`"
                      @click="inspect(r, goal.id)"
                    >
                      <NIcon v-if="tone(r, goal) === 'good'" :size="16"
                        ><Checkmark
                      /></NIcon>
                      <NIcon v-else-if="tone(r, goal) === 'warn'" :size="15"
                        ><GiftOutline
                      /></NIcon>
                      <span v-else>{{ caption(r, goal) }}</span>
                    </button>
                  </td>
                  <td>
                    <span
                      class="tag"
                      :class="
                        r.issue || r.waiting
                          ? 'bad'
                          : r.busy
                            ? 'info'
                            : r.unclaimed
                              ? 'warn'
                              : r.done === 10
                                ? 'good'
                                : ''
                      "
                      >{{ r.label }}</span
                    >
                    <small
                      v-if="r.connectionLabel"
                      class="connection"
                      :class="{ online: r.connection.state === 'online' }"
                      >{{ r.connectionLabel }}</small
                    >
                  </td>
                  <td>
                    <button
                      class="text-btn schedule"
                      @click="inspect(r, 'plan')"
                    >
                      {{
                        r.plan.enabled
                          ? nextSlot(r.plan, now)
                          : r.managed
                            ? "已暂停"
                            : "设置托管"
                      }}
                    </button>
                  </td>
                  <td>
                    <div class="tools actions">
                      <button class="text-btn" @click="inspect(r)">详情</button>
                      <button v-if="r.busy" class="text-btn" @click="cancel(r)">
                        停止
                      </button>
                      <button
                        v-else
                        class="text-btn"
                        :disabled="r.held || r.blocked"
                        @click="confirmRun([r], 'all')"
                      >
                        补做
                      </button>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-if="!visible.length" class="blank">没有匹配的角色</div>
          <footer class="between">
            <div class="tools legend">
              <span class="good"
                ><NIcon><Checkmark /></NIcon></span
              >已领积分<span class="warn"
                ><NIcon><GiftOutline /></NIcon></span
              >待领取<span class="info">1/3</span>进行中<span>—</span>未同步
            </div>
            <span v-if="selected.length" class="muted"
              >已选 {{ selected.length }} 个
              <button class="text-btn" @click="selected = []">
                清空
              </button></span
            >
            <RouterLink v-else class="text-btn" to="/tokens"
              >＋ 添加角色</RouterLink
            >
          </footer>
        </template>
        <template v-else>
          <div class="starter">
            <div v-for="g of goals" :key="g.id" class="starter-row">
              <span class="tile" :class="g.points === 5 ? 'good' : 'info'"
                ><NIcon :size="19"><component :is="goalIcons[g.id]" /></NIcon
              ></span>
              <div>
                <b>{{ names[g.id] }}</b>
                <p class="muted">{{ tips[g.id] }}</p>
              </div>
              <small>+{{ g.points }} 分</small>
            </div>
          </div>
          <footer class="muted">
            每日活跃达到 100 分可领满五档奖励。托管默认不消耗库存道具。
          </footer>
        </template>
        <section
          v-for="section in sections"
          :id="`progress-${section.key}`"
          :key="section.key"
          class="progress-detail"
        >
          <button
            class="detail-heading"
            :aria-label="section.name"
            :aria-expanded="!!expanded[section.key]"
            :aria-controls="`content-${section.key}`"
            @click="expanded[section.key] = !expanded[section.key]"
          >
            <b>{{ section.name }}</b
            ><span class="muted">{{ section.hint }}</span>
            <NIcon :class="{ expanded: expanded[section.key] }"
              ><ChevronDownOutline
            /></NIcon>
          </button>
          <div v-show="expanded[section.key]" :id="`content-${section.key}`">
            <TaskCatalog v-if="section.key === 'catalog'" :now="now" />
            <CycleBoard
              v-else
              :scope="section.key"
              :rows="visible"
              v-model:selected="selected"
              :now="now"
              @sync="run"
              @run="confirmRun"
              @plan="inspect($event, 'plan')"
              @play="play"
              @stop="cancel"
            />
          </div>
        </section>
      </template>
      <template v-else>
        <div v-if="!runs.length" class="blank">
          今天还没有执行记录。同步进度或执行任务后，结果会出现在这里。
        </div>
        <details
          v-for="r of runs"
          :key="`${r.id}-${r.start}-${r.n}`"
          class="log"
        >
          <summary>
            <time>{{ clock(r.start) }}</time
            ><b>{{
              rows.find((row) => row.id === r.id)?.name || "已移除角色"
            }}</b>
            <span class="muted"
              >{{
                r.kind === "auto"
                  ? "定时"
                  : r.kind === "local"
                    ? "本机"
                    : "后台手动"
              }}
              · {{ taskName(r.mode) }}</span
            >
            <span
              class="tag"
              :class="{
                bad: r.status === 'failed',
                warn: r.status === 'partial',
                good: r.status === 'done',
              }"
              >{{ r.note }}</span
            >
          </summary>
          <div v-for="(v, k) in r.results" :key="k" class="log-entry">
            {{ taskName(k) }} ·
            {{
              v.status === "running" && r.status !== "running"
                ? "已中止 · 结果待确认"
                : v.note
            }}
          </div>
          <div v-if="!Object.keys(r.results).length" class="log-entry">
            本轮没有单项操作记录
          </div>
        </details>
      </template>
    </section>
    <NDrawer v-model:show="opened" width="min(530px,100vw)" placement="right">
      <NDrawerContent
        v-if="current"
        :title="`${current.name} · ${current.server || '角色详情'}`"
        closable
      >
        <div class="today-ui drawer">
          <div class="tools switcher">
            <button :aria-pressed="!planning" @click="planning = false">
              任务详情
            </button>
            <button :aria-pressed="planning" @click="planning = true">
              托管计划
            </button>
          </div>
          <RolePlan
            v-if="planning"
            :key="current.id"
            :row="current"
            :connect="connect"
            :authorize="authorize"
            :refresh="refresh"
            @saved="opened = false"
          />
          <template v-else>
            <div class="between">
              <div>
                <h2>
                  每日任务 ·
                  {{ current.view ? `${current.done}/10` : "未同步" }}
                </h2>
                <span class="muted">{{
                  current.view
                    ? `上次同步 ${clock(current.view.updated)}`
                    : "请先读取游戏进度"
                }}</span>
              </div>
              <button v-if="current.busy" class="btn" @click="cancel(current)">
                停止
              </button>
              <button
                v-else
                class="btn"
                :disabled="current.held || current.blocked"
                @click="run([current], 'sync')"
              >
                同步进度
              </button>
            </div>
            <p v-if="current.last" class="muted recent">
              {{ clock(current.last.start) }} · {{ current.last.note }}
            </p>
            <p v-if="current.held" class="server-warning info">
              前台接管中。断开游戏连接后，后台将在 90 秒内恢复。
              <button
                v-if="store.getWebSocketStatus(current.id) === 'connected'"
                class="text-btn"
                @click="store.closeWebSocketConnection(current.id)"
              >
                断开本机连接
              </button>
            </p>
            <p v-if="current.waiting" class="server-warning warn">
              {{ current.connectionLabel }}（北京时间）。{{
                current.connection.local ? "本机" : "后台"
              }}会自动重连。已发送但未确认的操作请在恢复后先同步进度。
            </p>
            <p v-else-if="current.blocked" class="server-warning warn">
              {{
                current.connection.state === "connecting"
                  ? "正在建立连接，请稍候。"
                  : "请先连接后台核对托管状态。"
              }}
            </p>
            <div
              v-for="g in goals"
              :key="g.id"
              class="detail"
              :class="{ focus: focus === g.id }"
            >
              <div>
                <b>{{ names[g.id] }}</b>
                <span class="muted">+{{ g.points }} 分</span>
                <p class="muted">{{ tips[g.id] }}</p>
                <small v-if="latest(g.id)">{{ latest(g.id) }}</small>
              </div>
              <span class="tag" :class="tone(current, g)">{{
                caption(current, g)
              }}</span>
              <button
                v-if="
                  tone(current, g) === 'warn' && allowed(current.plan, 'points')
                "
                class="text-btn"
                :disabled="locked"
                @click="confirmRun([current], 'points')"
              >
                领奖
              </button>
              <button
                v-else-if="allowed(current.plan, g.id)"
                class="text-btn"
                :disabled="locked"
                @click="confirmRun([current], g.id)"
              >
                重做
              </button>
              <button
                v-else-if="![1, 12].includes(g.condition)"
                class="text-btn"
                @click="planning = true"
              >
                设置
              </button>
              <span v-else class="muted">{{
                g.id === "1" ? "自动" : "手动"
              }}</span>
            </div>
            <div class="between">
              <h2>活跃奖励</h2>
              <button
                class="text-btn"
                :disabled="locked"
                @click="confirmRun([current], 'rewards')"
              >
                只领该角色奖励
              </button>
            </div>
            <div
              v-for="(kind, index) in ['daily', 'weekly']"
              :key="kind"
              class="reward-row"
            >
              <b
                >{{ index ? "周" : "日" }}活跃
                {{ current.view?.[kind]?.points ?? "—" }}</b
              >
              <span
                v-for="(tier, i) of current.view?.[kind]?.tiers"
                :key="tier.id"
                class="tag"
                :class="
                  tier.claimed
                    ? 'good'
                    : current.view[kind].unclaimed.includes(tier.id)
                      ? 'warn'
                      : ''
                "
                :title="bonus[index][i]"
                >{{ tier.claimed ? "✓ " : "" }}{{ tier.limit }}</span
              >
              <p class="muted">{{ bonus[index].join(" · ") }}</p>
            </div>
            <h2>额外任务与周期奖励</h2>
            <div v-for="g of extras" :key="g.id" class="detail">
              <div>
                <b>{{ g.name }}</b>
                <p class="muted">{{ g.note }}</p>
                <small v-if="latest(g.id)">{{ latest(g.id) }}</small>
              </div>
              <button
                v-if="
                  allowed(current.plan, g.id) ||
                  (!current.managed && participation.includes(g.id))
                "
                class="text-btn"
                :disabled="locked"
                @click="confirmRun([current], g.id)"
              >
                {{ g.id === "monthly-progress" ? "核对" : "重做" }}
              </button>
              <button v-else class="text-btn" @click="planning = true">
                设置
              </button>
            </div>
            <button
              v-if="current.local"
              class="btn"
              :disabled="current.busy"
              @click="play(current)"
            >
              进入游戏功能
            </button>
          </template>
        </div>
      </NDrawerContent>
    </NDrawer>
  </main>
</template>
<script setup>
import {
  Add,
  AlertCircleOutline,
  ArrowForwardOutline,
  CalendarOutline,
  CashOutline,
  Checkmark,
  ChevronDownOutline,
  CloudDoneOutline,
  CubeOutline,
  FlaskOutline,
  GiftOutline,
  LogInOutline,
  PeopleOutline,
  PersonAddOutline,
  Play,
  RefreshOutline,
  SearchOutline,
  ShareSocialOutline,
  StorefrontOutline,
  TimeOutline,
  TrophyOutline,
} from "@vicons/ionicons5";
import { useDialog, useMessage } from "naive-ui";
import { computed, nextTick, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import CycleBoard from "@/components/Today/CycleBoard.vue";
import OnlineControls from "@/components/Today/OnlineControls.vue";
import PondScene from "@/components/Today/PondScene.vue";
import RolePlan from "@/components/Today/RolePlan.vue";
import TaskCatalog from "@/components/Today/TaskCatalog.vue";
import { goalState, useToday } from "@/composables/useToday";
import { useTokenStore } from "@/stores/tokenStore";
import {
  allowed,
  clock,
  eventIds,
  extras,
  goals,
  nextSlot,
  participation,
} from "@/tasks/plan";
const { rows, runs, now, unreachable, run, stop, authorize, refresh, connect } =
  useToday();
const store = useTokenStore();
const dialog = useDialog();
const message = useMessage();
const route = useRoute();
const router = useRouter();
const names = {
  1: "登录游戏",
  2: "分享游戏",
  3: "赠送好友金币",
  4: "招募咸将",
  5: "领取挂机收益",
  6: "点金",
  7: "开启宝箱",
  13: "竞技场战斗",
  12: "黑市购物",
  14: "收获盐罐",
};
const tips = {
  1: "每日登录 1 次",
  2: "每日分享 1 次",
  3: "赠送 3 次",
  4: "共 2 次 · 优先免费招募",
  5: "领取 5 次 · 间隔 5 秒",
  6: "前 3 次免费",
  7: "开启 3 个 · 消耗需授权",
  13: "06:00–22:00 · 1 场达标，前 3 场免费",
  12: "购买 1 次 · 手动消费",
  14: "收获任意 1 个成熟盐罐",
};
const goalIcons = {
  1: LogInOutline,
  2: ShareSocialOutline,
  3: PeopleOutline,
  4: PersonAddOutline,
  5: TimeOutline,
  6: CashOutline,
  7: CubeOutline,
  13: TrophyOutline,
  12: StorefrontOutline,
  14: FlaskOutline,
};
const bonus = [
  ["精铁 ×100", "木材火把 ×5", "青铜宝箱 ×1", "咸神门票 ×5", "招募令 ×1"],
  [
    "精铁 ×500",
    "咸神火把 ×1",
    "万能橙将碎片 ×10",
    "万能红将碎片 ×10",
    "钻石宝箱 ×1",
  ],
];
const tabs = ["角色进度", "执行记录"];
const expanded = ref({});
const sections = computed(() => [
  {
    key: "weekly",
    name: "本周任务",
    hint: visible.value.some((r) => r.weekReady)
      ? `${visible.value.filter((r) => r.weekReady).length} 个角色待领 · 周一重置`
      : "周活跃、通行证、深海灯神",
  },
  {
    key: "events",
    name: "限时活动",
    hint: visible.value.some((r) => r.eventReady)
      ? `${visible.value.filter((r) => r.eventReady).length} 个角色待领 · 查看赛程`
      : "功法探索、篝火营地、竞猜与活动奖励",
  },
  {
    key: "catalog",
    name: "任务图鉴",
    hint: "查询开放时间、任务条件与奖励档位",
  },
]);
async function showSection(key, id) {
  tab.value = tabs[0];
  expanded.value[key] = true;
  await nextTick();
  const target = id && document.getElementById(`cycle-${key}-${id}`);
  (target || document.getElementById(`progress-${key}`))?.scrollIntoView({
    block: "center",
  });
  target?.focus({ preventScroll: true });
}
const tab = ref(tabs[0]);
const query = ref("");
const filters = ["全部状态", "未同步", "未达标", "待领取", "已托管", "需处理"];
const filter = ref(filters[0]);
const selected = ref([]);
const totalDone = computed(() => rows.value.reduce((n, r) => n + r.done, 0));
const synced = computed(() => rows.value.filter((r) => r.view).length);
const percent = computed(() =>
  synced.value ? Math.round((totalDone.value * 10) / synced.value) : null,
);
const metrics = computed(() => [
  {
    tone: "info",
    icon: CloudDoneOutline,
    name: "定时托管",
    count: rows.value.filter((r) => r.plan.enabled).length,
    unit: `/ ${rows.value.length} 个角色`,
  },
  {
    tone: "warn",
    icon: GiftOutline,
    name: "待领取",
    count: synced.value ? rows.value.reduce((n, r) => n + r.unclaimed, 0) : "—",
    unit: "项",
  },
  {
    tone: "bad",
    icon: AlertCircleOutline,
    name: "需处理",
    count: rows.value.filter((r) => r.issue || r.blocked).length,
    unit: "个角色",
  },
]);
const dateLabel = computed(
  () =>
    `${new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "long", day: "numeric", weekday: "short" }).format(now.value)} · 北京时间`,
);
const visible = computed(() =>
  rows.value.filter(
    (r) =>
      [
        true,
        !r.view,
        !!r.view && r.done < 10,
        r.unclaimed > 0,
        r.plan.enabled,
        r.issue || r.blocked,
      ][filters.indexOf(filter.value)] &&
      [r.name, r.server, r.gameId]
        .join(" ")
        .toLowerCase()
        .includes(query.value.toLowerCase()),
  ),
);
watch([filter, query], () => {
  selected.value = [];
});
const targets = computed(() =>
  selected.value.length
    ? visible.value.filter((r) => selected.value.includes(r.id))
    : visible.value,
);
function selectVisible(e) {
  const ids = visible.value.map((r) => r.id);
  selected.value = e.target.checked
    ? [...new Set([...selected.value, ...ids])]
    : selected.value.filter((id) => !ids.includes(id));
}
function tone(r, g) {
  const s = goalState(r, g);
  return s?.status === "claimed"
    ? "good"
    : s?.status === "claimable"
      ? "warn"
      : s?.progress
        ? "info"
        : "";
}
function caption(r, g) {
  const s = goalState(r, g);
  return !s
    ? "—"
    : s.status === "claimed"
      ? "已领取"
      : s.status === "claimable"
        ? "待领取"
        : `${s.progress}/${s.required}`;
}
function taskName(key) {
  const groups = {
    rewards: "只领奖",
    "overview-sync": "同步进度",
    weekly: "补领本周奖励",
    events: "补领活动奖励",
    "weekly-sync": "同步周任务",
    "events-sync": "同步活动",
    "weekly-points": "领取周活跃奖励",
  };
  if (Object.hasOwn(groups, key)) return groups[key];
  if (key === "all") return "按计划补做";
  if (key === "sync") return "同步进度";
  if (key.startsWith("claim-")) return `领取任务积分 #${key.slice(6)}`;
  return names[key] || extras.find((t) => t.id === key)?.name || key;
}
const opened = ref(false);
const currentId = ref("");
const focus = ref("");
const planning = ref(false);
const current = computed(() =>
  rows.value.find((r) => r.id === currentId.value),
);
const locked = computed(
  () => current.value?.busy || current.value?.held || current.value?.blocked,
);
function latest(id) {
  const h = current.value?.history.find((r) => r.results?.[id]);
  return h
    ? `${clock(h.start)} · ${h.results[id].status === "running" && !current.value.busy ? "结果待核对" : h.results[id].note}`
    : "";
}
function inspect(r, id = "") {
  currentId.value = r.id;
  focus.value = id;
  planning.value = id === "plan";
  opened.value = true;
}
watch(
  () => rows.value.map((r) => r.id),
  (ids) => {
    selected.value = selected.value.filter((id) => ids.includes(id));
    if (opened.value && !current.value) opened.value = false;
    if (route.query.plan && ids.includes(route.query.plan)) {
      inspect(
        rows.value.find((r) => r.id === route.query.plan),
        "plan",
      );
      router.replace({ path: route.path });
    }
  },
  { immediate: true },
);
function confirmRun(list, mode) {
  const chosen = list.filter(
    (r) =>
      !r.busy &&
      !r.held &&
      !r.blocked &&
      (mode !== "rewards" || allowed(r.plan, mode)),
  );
  if (!chosen.length)
    return message.warning("没有可执行的角色，请检查连接和计划中的领奖选项");
  const charges = chosen.filter((r) =>
    r.plan.spend.some(
      (k) => mode === "all" || mode === (k === "box" ? "7" : "4"),
    ),
  );
  const doing = (id) =>
    mode === id || (mode === "all" && chosen.some((r) => allowed(r.plan, id)));
  const notice =
    (mode === "rewards"
      ? "只领取已启用的积分、宝箱、礼包、邮件和活动奖励，跳过战斗、抽奖和竞猜。"
      : mode === "all"
        ? "自动领取已启用的达标奖励。"
        : "") +
    (doing("camp-attack")
      ? "将按角色设置进行篝火挑战，最多 10 次或 3 胜，本机角色用阵容 1。"
      : "") +
    (doing("apex-guess")
      ? "盐山竞猜会选助威数领先的一方，已提交的选择不能撤回。"
      : "");
  dialog.info({
    title: taskName(mode),
    content: `将核对 ${chosen.length} 个角色（${chosen.map((r) => r.name).join("、")}），仅补未完成的次数或奖励。${notice}${mode === "13" ? "竞技场按当天免费 3 场补差。" : ""}${charges.length ? `包含已授权的道具消耗：${charges.map((r) => r.name).join("、")}。` : "不使用库存道具。"}${list.length > chosen.length ? "已跳过占用、等待连接或未启用的角色。" : ""}${chosen.some((r) => !r.managed) ? "本机角色请保持此页打开。" : ""}`,
    positiveText: "确认执行",
    negativeText: "取消",
    onPositiveClick: () => {
      void run(chosen, mode);
    },
  });
}
async function cancel(r) {
  try {
    await stop(r);
  } catch (e) {
    message.error(e.message);
  }
}
function play(r) {
  store.selectToken(r.id);
  router.push("/admin/game-features");
}
</script>
<style scoped lang="scss">
.today {
  max-width: 1496px;
  padding: 30px 4% 60px;
  margin: auto;
}
.heading {
  margin-bottom: 22px;
}
.title {
  gap: 18px;
}
.title > span {
  color: var(--sub);
  display: flex;
  gap: 6px;
  align-items: center;
  font-size: 13px;
}
.welcome {
  position: relative;
  overflow: hidden;
  background: linear-gradient(110deg, #e4f6ef, #caeee5);
  border: 1px solid #c8e8db;
  border-radius: 17px;
  display: flex;
  align-items: center;
  padding: 24px 32px;
  color: #113f38;
}
.welcome > div {
  max-width: 58%;
  z-index: 1;
}
.welcome h2 {
  font-size: 24px;
  letter-spacing: 0.5px;
  margin: 3px 0;
}
.welcome p {
  font-size: 14px;
  color: #436760;
  line-height: 1.8;
  margin: 6px 0;
}
.welcome .text-btn,
.eyeline {
  color: #087765;
  font-size: 13px;
  font-weight: 600;
}
.eyeline {
  letter-spacing: 2px;
}
.pond {
  height: 100%;
  position: absolute;
  right: 0;
  top: 0;
}
.stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
}
.metric {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 21px 24px;
}
.metric .metric-icon,
.progress-ring {
  width: 50px;
  height: 50px;
  display: grid;
  place-items: center;
  border-radius: 15px;
  flex-shrink: 0;
}
.metric div span {
  color: var(--sub);
  font-size: 13px;
}
.metric p {
  font-size: 26px;
  font-weight: 650;
  line-height: 1.35;
}
.metric p small {
  font-size: 13px;
  color: var(--sub);
  font-weight: 400;
}
.progress-ring {
  background: conic-gradient(var(--teal) var(--score), var(--pond) 0);
  border-radius: 50%;
}
.progress-ring b {
  display: grid;
  place-items: center;
  background: var(--sheet);
  height: 40px;
  width: 40px;
  border-radius: 50%;
  font-size: 12px;
  color: var(--teal);
}
.board {
  margin-top: 22px;
  overflow: hidden;
}
.presence {
  margin: 12px 16px;
}
.progress-detail {
  border-top: 1px solid var(--stroke);
  scroll-margin-top: 80px;
}
.detail-heading {
  display: grid;
  width: 100%;
  grid-template-columns: auto 1fr auto;
  gap: 16px;
  align-items: center;
  padding: 18px 22px;
  text-align: left;
  font-size: 15px;
}
.detail-heading:hover {
  background: var(--pond);
}
.detail-heading span {
  font-size: 13px;
  line-height: 1.6;
}
.detail-heading .expanded {
  transform: rotate(180deg);
}
.board-head {
  padding: 0 22px;
  border-bottom: 1px solid var(--stroke);
  min-height: 66px;
}
.tabs {
  gap: 26px;
}
.tabs button {
  font-size: 15px;
  position: relative;
  font-weight: 600;
  color: var(--sub);
  height: 65px;
  white-space: nowrap;
}
.tabs button[aria-pressed="true"] {
  color: var(--teal);
}
.tabs button[aria-pressed="true"]::after {
  content: "";
  height: 3px;
  position: absolute;
  bottom: -1px;
  left: 0;
  right: 0;
  background: currentColor;
  border-radius: 4px;
}
.tabs span {
  display: inline-block;
  margin-left: 7px;
  background: var(--pond);
  color: var(--teal);
  font-size: 12px;
  padding: 0 7px;
  border-radius: 8px;
}
.search label {
  border: 1px solid var(--stroke);
  border-radius: 8px;
  display: flex;
  gap: 6px;
  align-items: center;
  padding: 6px 10px;
  color: var(--sub);
}
.search input {
  background: none;
  width: 142px;
  color: var(--ink);
  font-size: 13px;
}
.search .field {
  font-size: 13px;
  min-height: 34px;
  padding: 5px 10px;
}
.starter {
  display: grid;
  grid-template-columns: 1fr 1fr;
  column-gap: 36px;
  padding: 0 24px;
}
.starter-row {
  display: flex;
  align-items: center;
  gap: 13px;
  padding: 15px 0;
  border-bottom: 1px solid var(--stroke);
}
.starter-row:nth-last-child(-n + 2) {
  border: 0;
}
.starter-row small {
  color: var(--teal);
  font-size: 13px;
  white-space: nowrap;
  margin-left: auto;
  font-weight: 600;
}
.tile {
  height: 38px;
  width: 38px;
  border-radius: 12px;
  display: grid;
  place-items: center;
  flex-shrink: 0;
}
.matrix {
  width: 100%;
  border-spacing: 0;
  border-collapse: separate;
  font-size: 13px;
  white-space: nowrap;
  text-align: center;
}
.matrix :is(td, th) {
  padding: 17px 6px;
  border-bottom: 1px solid var(--stroke);
  background: var(--sheet);
}
.matrix th {
  font-weight: 500;
  color: var(--sub);
  background: var(--canvas);
  padding: 13px 6px;
}
.matrix tbody tr:is(:hover, .highlighted) td {
  background: color-mix(in srgb, var(--pond) 38%, var(--sheet));
}
.matrix tbody tr:last-child td {
  border: 0;
}
.matrix .fixed {
  position: sticky;
  left: 0;
  z-index: 2;
  text-align: left;
  box-shadow: 1px 0 var(--stroke);
  padding-left: 20px;
  padding-right: 16px;
}
.matrix :is(td, th):last-child {
  padding-right: 18px;
}
.matrix .role {
  min-width: 184px;
}
.initial {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  font-weight: 600;
}
.role-btn {
  display: flex;
  align-items: center;
  text-align: left;
  gap: 9px;
}
.name {
  max-width: 164px;
  display: grid;
}
.name > * {
  overflow: hidden;
  text-overflow: ellipsis;
}
.name b {
  font-size: 14px;
}
.name small,
.points small {
  font-size: 12px;
  color: var(--sub);
}
.points {
  min-width: 62px;
  text-align: left;
}
.points span {
  margin-top: 5px;
  display: block;
  background: var(--stroke);
  border-radius: 4px;
}
.points i {
  display: block;
  height: 4px;
  background: #1ca88b;
  border-radius: 4px;
}
.cell {
  height: 28px;
  min-width: 34px;
  border-radius: 7px;
  display: inline-flex;
  justify-content: center;
  align-items: center;
  font-size: 12px;
  font-weight: 500;
}
.cell:not(.warn, .info, .good),
.unknown {
  color: var(--faint);
}
.cell:hover {
  outline: 1px solid var(--teal);
}
.actions {
  justify-content: center;
  flex-wrap: nowrap;
}
.matrix .text-btn,
footer .text-btn {
  font-size: 13px;
}
.matrix .connection {
  display: block;
  font-size: 11px;
  margin-top: 4px;
  color: var(--sub);
  font-variant-numeric: tabular-nums;
}
.matrix .connection.online {
  color: var(--teal);
}
.matrix .schedule {
  font-size: 12px;
}
footer {
  padding: 16px 22px;
  border-top: 1px solid var(--stroke);
}
.legend {
  gap: 6px;
  color: var(--sub);
  font-size: 12px;
}
.legend span {
  border-radius: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 21px;
  height: 20px;
  font-size: 12px;
  margin-left: 9px;
}
.legend span:first-child {
  margin-left: 0;
}
.log {
  padding: 16px 22px;
  border-bottom: 1px solid var(--stroke);
}
.log summary {
  cursor: pointer;
}
.log summary > * {
  margin: 4px 12px 4px 0;
}
.log time,
.log-entry {
  font-size: 13px;
  color: var(--sub);
}
.log-entry {
  padding: 5px 0 0 18px;
}
.switcher {
  background: var(--canvas);
  padding: 4px;
  border-radius: 10px;
  margin-bottom: 20px;
}
.switcher button {
  flex: 1;
  border-radius: 8px;
  padding: 7px;
}
.switcher button[aria-pressed="true"] {
  background: var(--sheet);
  color: var(--teal);
  font-weight: 600;
}
.drawer h2 {
  margin: 16px 0 10px;
}
.detail {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 12px 2px;
  border-bottom: 1px solid var(--stroke);
}
.detail.focus {
  background: var(--pond);
  border-radius: 8px;
  padding: 12px 8px;
}
.detail > div {
  flex: 1;
}
.detail small {
  color: var(--teal);
}
.detail .text-btn {
  font-size: 13px;
}
.reward-row {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 12px 0;
  flex-wrap: wrap;
}
.reward-row p {
  width: 100%;
}
.drawer > .btn {
  margin: 20px 0;
  width: 100%;
}
.recent {
  margin-bottom: 8px;
}
@media (max-width: 1040px) {
  .stats {
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }
  .metric {
    padding: 14px 18px;
  }
  .pond {
    right: -10%;
  }
  .welcome > div {
    max-width: 55%;
  }
  .welcome h2 {
    font-size: 20px;
  }
}
@media (max-width: 800px) {
  .board-head {
    padding: 0 14px;
    gap: 0;
    min-height: 54px;
  }
  .board-head > .muted {
    display: none;
  }
  .tabs {
    width: 100%;
    flex-wrap: nowrap;
    justify-content: space-between;
    gap: 5px;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .tabs button {
    height: 54px;
    font-size: 14px;
  }
  .search {
    padding-bottom: 12px;
    width: 100%;
  }
  .search label {
    flex: 1;
    min-width: 0;
  }
  .search input {
    width: 100%;
  }
  .today {
    padding: 18px 3% 40px;
  }
  .heading {
    margin-bottom: 14px;
    gap: 12px;
  }
  .title {
    gap: 10px;
  }
  .title > span {
    font-size: 12px;
  }
  .metric {
    padding: 12px;
    gap: 9px;
  }
  .metric p {
    font-size: 20px;
  }
  .metric .metric-icon,
  .progress-ring {
    width: 36px;
    height: 36px;
    border-radius: 10px;
  }
  .progress-ring {
    border-radius: 50%;
  }
  .progress-ring b {
    width: 29px;
    height: 29px;
    font-size: 10px;
  }
  .metric p small,
  .metric div span {
    font-size: 12px;
  }
  .matrix .fixed {
    padding-left: 10px;
    padding-right: 8px;
    min-width: 118px;
  }
  .initial {
    display: none;
  }
  .name {
    max-width: 84px;
  }
  .welcome {
    padding: 18px 16px;
  }
  .welcome > div {
    max-width: 66%;
  }
  .welcome p {
    font-size: 13px;
  }
  .welcome h2 {
    font-size: 18px;
  }
  .pond {
    right: -105px;
    top: auto;
    bottom: 0;
    height: 60%;
  }
  .starter {
    grid-template-columns: 1fr;
    padding: 0 14px;
  }
  .starter-row {
    padding: 12px 0;
    gap: 9px;
  }
  .starter-row:nth-last-child(2) {
    border-bottom: 1px solid var(--stroke);
  }
  footer {
    padding: 12px 14px;
  }
  .board {
    margin-top: 14px;
  }
}
@media (max-width: 420px) {
  .pond {
    height: 44%;
    right: -77px;
  }
  .welcome > div {
    max-width: 75%;
  }
  .stats {
    gap: 6px;
  }
  .metric {
    padding: 10px 8px;
  }
  .tabs {
    gap: 4px;
  }
  .tabs button {
    font-size: 13px;
  }
  .tabs span {
    display: none;
  }
  .title {
    flex-wrap: wrap;
  }
}
</style>
