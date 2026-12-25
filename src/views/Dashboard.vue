<template>
  <main
    class="today-ui today"
    :class="{ compact: tableOnly && rows.length && tab === tabs[0] }"
  >
    <div class="between heading">
      <div class="tools title">
        <h1>今日进度</h1>
        <span
          ><NIcon :size="16"><CalendarOutline /></NIcon>{{ dateLabel }}</span
        >
      </div>
      <div class="tools">
        <template v-if="rows.length">
          <button
            class="btn"
            :disabled="!canTarget('overview-sync')"
            @click="run(targets, 'overview-sync')"
          >
            <NIcon :size="16"><RefreshOutline /></NIcon>同步进度
          </button>
          <button
            class="btn"
            :disabled="!canTarget('rewards')"
            @click="confirmRun(targets, 'rewards')"
          >
            <NIcon :size="16"><GiftOutline /></NIcon>只领奖
          </button>
          <button
            class="btn primary"
            :disabled="!canTarget('all')"
            @click="confirmRun(targets, 'all')"
          >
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
    <p
      v-else-if="cooldownUntil > now"
      class="server-warning info"
      role="status"
    >
      游戏请求过快，后台已暂停任务。预计
      {{ gameDay(cooldownUntil) === day ? "" : "明天 "
      }}{{ gameTime(cooldownUntil).slice(11, 19) }} 后自动恢复，无需重复提交。
    </p>
    <p v-if="manualPending" class="server-warning info" role="status">
      正在本页执行，请保持页面打开。离开会中断尚未完成的本机任务。
    </p>
    <div v-if="rows.length" class="stats">
      <section
        class="sheet metric"
        title="仅统计游戏每日积分目标，不含额外任务、周常和活动"
      >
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
            {{ totalGoals ? totalDone : "—"
            }}<small v-if="totalGoals"> / {{ totalGoals }} 项</small>
          </p>
        </div>
      </section>
      <button
        v-for="item in metrics"
        :key="item.name"
        class="sheet metric"
        :aria-pressed="filter === item.filter && tab === tabs[0]"
        @click="applyFilter(item.filter)"
      >
        <span class="metric-icon" :class="item.tone"
          ><NIcon :size="23"><component :is="item.icon" /></NIcon
        ></span>
        <div>
          <span>{{ item.name }}</span>
          <p>
            {{ item.count }}<small> {{ item.unit }}</small>
          </p>
        </div>
      </button>
    </div>
    <section v-else class="welcome">
      <div>
        <span class="eyeline">多角色日常</span>
        <h2>把每天的任务放在一张表里</h2>
        <p>
          添加角色后可查看进度、补做和领奖。开启后台托管，关掉网页也能按时执行。
        </p>
        <button class="text-btn" @click="showCatalog()">
          浏览任务和奖励 <NIcon><ArrowForwardOutline /></NIcon>
        </button>
      </div>
      <PondScene class="pond" />
    </section>
    <div class="overview" v-if="rows.length && tab === tabs[0] && !tableOnly">
      <div class="scope-line between">
        <span
          >共 {{ rows.length }} 个 · {{ selected.length ? "已选" : "当前范围" }}
          {{ targets.length }} 个 · 未同步 {{ rows.length - synced }} 个</span
        >
        <span v-if="lastRefresh"
          >后台状态 {{ clock(lastRefresh) }}
          <button class="text-btn" @click="refresh">刷新状态</button></span
        >
      </div>
      <TaskInbox
        v-model:expanded="inboxExpanded"
        :rows="visible"
        :task-name="taskName"
        @act="act"
      />
    </div>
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
          <div
            v-if="overflows"
            class="jumps"
            role="group"
            aria-label="横向定位"
          >
            <button v-for="g in jumps" :key="g.key" @click="jump(g.key)">
              {{ g.name }}
            </button>
          </div>
          <button
            class="text-btn"
            :aria-pressed="tableOnly"
            @click="tableOnly = !tableOnly"
          >
            {{ tableOnly ? "展开概览" : "只看表格" }}
          </button>
          <button class="text-btn" @click="showCatalog()">任务图鉴</button>
          <button
            class="text-btn"
            :disabled="
              unreachable || !targets.length || targets.every((r) => r.blocked)
            "
            @click="openHosting"
          >
            批量设置托管
          </button>
          <button class="text-btn" @click="batchOpen = true">
            分组操作<NIcon><ChevronDownOutline /></NIcon>
          </button>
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
          <p class="server-warning warn" v-if="missingSelection && lastRefresh">
            所选角色中有
            {{ missingSelection }}
            个已不在列表中。请核对剩余角色，未重新选择前不会扩大范围。
            <button class="text-btn" @click="selected = []">重新选择</button>
          </p>
          <OnlineControls
            class="presence"
            :ids="targets.map((r) => r.id)"
            :scoped="!!selected.length || visible.length !== rows.length"
          />
          <div class="scroll-x" ref="scroller">
            <table class="matrix" ref="matrix" aria-label="角色任务进度">
              <thead>
                <tr>
                  <th class="fixed role" rowspan="2" scope="col">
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
                  <th
                    data-group="daily"
                    scope="colgroup"
                    class="group daily"
                    :colspan="1 + goals.length + dailyColumns.length"
                  >
                    日常任务
                  </th>
                  <th
                    data-group="week"
                    scope="colgroup"
                    class="group weekly"
                    :colspan="weekColumns.length"
                  >
                    本周任务
                  </th>
                  <th
                    data-group="events"
                    scope="colgroup"
                    class="group events"
                    :colspan="eventColumns.length"
                  >
                    限时活动
                  </th>
                  <th
                    data-group="actions"
                    rowspan="2"
                    scope="col"
                    class="boundary"
                  >
                    状态
                  </th>
                  <th rowspan="2" scope="col">下次检查</th>
                  <th rowspan="2" scope="col">操作</th>
                </tr>
                <tr>
                  <th scope="col">
                    <button
                      @click="showCatalog('P02')"
                      title="日活跃宝箱 · 查看图鉴"
                    >
                      日活跃
                    </button>
                  </th>
                  <th scope="col" v-for="goal in goals" :key="goal.id">
                    <button
                      @click="showCatalog(goal.code)"
                      :title="`${names[goal.id]} · 查看图鉴`"
                    >
                      {{ goal.name }}
                    </button>
                  </th>
                  <th
                    scope="col"
                    v-for="c in cycleColumns"
                    :key="c.id"
                    :class="{ boundary: firstOfGroup(c.id) }"
                  >
                    <button
                      @click="showCatalog(c.code)"
                      :title="`${c.name} · 查看图鉴`"
                    >
                      {{ c.short }}
                    </button>
                  </th>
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
                          ><small
                            >{{ r.server || "未标注区服"
                            }}<template v-if="r.levelId != null">
                              · {{ r.levelId }} 关</template
                            ></small
                          ></span
                        >
                      </button>
                    </div>
                  </td>
                  <td>
                    <button
                      v-if="r.locks.points"
                      class="cell locked"
                      :aria-label="`${r.name} 日活跃 未解锁`"
                      :title="r.locks.points"
                      @click="inspect(r, 'points')"
                    >
                      未解锁
                    </button>
                    <button
                      v-else-if="r.view?.daily"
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
                  <td v-for="goal in goals" :key="goal.id">
                    <button
                      class="cell"
                      :class="tone(r, goal)"
                      :aria-label="`${r.name} ${goal.name} ${caption(r, goal)}`"
                      :title="
                        r.locks[goal.id] ||
                        r.actions[goal.id]?.note ||
                        `${goal.name} · ${caption(r, goal)}`
                      "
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
                  <td
                    v-for="item in cycles[r.id]"
                    :key="item.id"
                    :class="{ boundary: firstOfGroup(item.id) }"
                  >
                    <button
                      class="cell cycle-cell"
                      :class="item.tone"
                      :aria-label="`${r.name} ${item.name}`"
                      :title="item.tip"
                      @click="inspect(r, item.id)"
                    >
                      <span>{{ item.short }}</span>
                    </button>
                  </td>
                  <td class="boundary">
                    <span
                      class="tag"
                      :title="
                        [...Object.keys(r.actions), ...Object.keys(r.issues)]
                          .map(taskName)
                          .join('、')
                      "
                      :class="
                        r.issue
                          ? 'bad'
                          : r.busy || !!r.syncHint
                            ? 'info'
                            : r.unclaimed
                              ? 'warn'
                              : r.total && r.done === r.total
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
                    <small
                      v-if="r.waiting && r.connection.reason"
                      class="connection"
                    >
                      {{ r.connection.reason }}
                    </small>
                  </td>
                  <td>
                    <button
                      class="text-btn schedule"
                      :title="r.schedule?.title"
                      @click="inspect(r, 'plan')"
                    >
                      {{
                        r.schedule?.label ?? (r.managed ? "已暂停" : "设置托管")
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
                        :disabled="!eligible(r, 'all')"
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
              >已领或已完成<span class="warn"
                ><NIcon><GiftOutline /></NIcon></span
              >可领取或免费<span class="info">1/3</span>进度<span>—</span>未同步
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
      </template>
      <template v-else>
        <div class="log-tools tools" v-if="runs.length || batches.length">
          <b>{{ day }} · 北京时间</b>
          <select class="field" aria-label="记录角色" v-model="logRole">
            <option value="">所有角色</option>
            <option v-for="id in loggedRoles" :key="id" :value="id">
              {{ roleLabel(id) }}
            </option>
          </select>
          <select class="field" aria-label="记录任务" v-model="logTask">
            <option value="">所有任务</option>
            <option v-for="id in loggedTasks" :key="id" :value="id">
              {{ taskName(id) }}
            </option>
          </select>
          <button
            v-if="logRole || logTask"
            class="text-btn"
            @click="logRole = logTask = ''"
          >
            清除记录筛选
          </button>
          <small class="muted"
            >只列已回读的消耗。游戏仅返回总进度时，无法区分操作来源。</small
          >
        </div>
        <details
          v-for="batchItem in filteredBatches"
          :key="batchItem.batchId"
          class="log"
        >
          <summary>
            <time>{{ clock(batchItem.start) }}</time
            ><b>{{ taskName(batchItem.mode) }}</b>
            <span
              >批次 {{ batchItem.batchId }} · 已接收
              {{ batchItem.results.filter((i) => i.ok).length }} /
              {{ batchItem.results.length }}</span
            >
          </summary>
          <div
            v-for="entry in batchItem.results"
            :key="entry.id"
            class="log-entry"
          >
            <span
              >{{ roleLabel(entry.id) }} ·
              {{
                entry.ok
                  ? runs.find((r) => r.id === entry.id && r.n === entry.n)
                      ?.note || "已接收，等待结果"
                  : entry.error
              }}</span
            >
            <button
              v-if="rows.some((r) => r.id === entry.id)"
              class="text-btn"
              @click="inspectLog(entry.id, batchItem.mode)"
            >
              查看角色
            </button>
          </div>
        </details>
        <div
          v-if="
            (runs.length || batches.length) &&
            !filteredRuns.length &&
            !filteredBatches.length
          "
          class="blank"
        >
          今天没有符合筛选条件的记录。
        </div>
        <div v-if="!runs.length && !batches.length" class="blank">
          今天还没有执行记录。同步进度或执行任务后，结果会出现在这里。
        </div>
        <details
          v-for="r of filteredRuns"
          :key="`${r.id}-${r.start}-${r.n}`"
          class="log"
        >
          <summary>
            <time>{{ clock(r.start) }}</time
            ><b>{{ roleLabel(r.id) }}</b>
            <span class="muted"
              >{{
                r.kind === "auto"
                  ? "自动"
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
          <div v-if="rows.some((row) => row.id === r.id)" class="log-entry">
            <span v-if="r.end" class="muted">结束于 {{ clock(r.end) }}</span>
            <button class="text-btn" @click="inspectLog(r.id, r.mode)">
              查看该角色和任务
            </button>
            <button class="text-btn" @click="copyReceipt(r)">
              复制脱敏记录
            </button>
          </div>
          <div v-for="(v, k) in visibleResults(r)" :key="k" class="log-entry">
            <time v-if="v.at">{{ clock(v.at) }}</time>
            <span
              v-if="resultLabels[v.status]"
              class="tag"
              :class="{
                warn: v.status === 'blocked',
                info: ['deferred', 'sent'].includes(v.status),
              }"
              >{{ resultLabels[v.status] }}</span
            >
            <button
              v-if="rows.some((row) => row.id === r.id)"
              class="text-btn"
              @click="inspectLog(r.id, k)"
            >
              {{ taskName(k) }}
            </button>
            <template v-else>{{ taskName(k) }}</template> ·
            {{
              v.status === "running" && r.status !== "running"
                ? "已中止 · 暂无结果"
                : v.note
            }}
          </div>
          <div v-if="!Object.keys(r.results).length" class="log-entry">
            本轮没有单项操作记录
          </div>
        </details>
      </template>
    </section>
    <NDrawer v-model:show="catalogOpen" width="min(1060px,100vw)">
      <NDrawerContent title="任务图鉴" closable>
        <div class="today-ui">
          <TaskCatalog :now="now" :code="catalogCode" :key="catalogCode" />
        </div>
      </NDrawerContent>
    </NDrawer>
    <BatchHosting
      v-if="hosting"
      :roles="hosting.roles"
      :scope="hosting.scope"
      :refresh="refresh"
      @close="hosting = null"
    />
    <NDrawer v-model:show="batchOpen" width="min(400px,100vw)">
      <NDrawerContent title="分组操作" closable>
        <div class="today-ui batch">
          <p class="muted">
            {{ selected.length ? "已选择" : "当前筛选" }}
            {{ targets.length }}
            个角色。未解锁或未启用的项目会跳过，补领不包含挑战和竞猜。
          </p>
          <section v-for="group in batchGroups" :key="group.name">
            <h3>{{ group.name }}</h3>
            <div class="tools">
              <button
                class="btn"
                v-for="[mode, label] of group.actions"
                :key="mode"
                :disabled="!canTarget(mode)"
                @click="batch(mode)"
              >
                {{ label }}
              </button>
            </div>
          </section>
        </div>
      </NDrawerContent>
    </NDrawer>
    <NDrawer
      :show="opened"
      @update:show="changeDrawer"
      width="min(530px,100vw)"
      placement="right"
    >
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
            v-if="planMounted"
            v-show="planning"
            @dirty="dirty = $event"
            ref="rolePlan"
            :key="current.id"
            :row="current"
            :connect="connect"
            :authorize="authorize"
            :refresh="refresh"
            @saved="finishPlan"
          />
          <section
            v-if="!planning && focusedStep"
            class="review-actions server-warning info"
            ref="stepSummary"
            aria-label="当前任务"
          >
            <b>{{ taskName(focusedStep.task) }} · {{ focusedStep.label }}</b>
            <p>{{ focusedStep.reason }}</p>
            <button
              v-if="loggedTasks.includes(focusedStep.task)"
              class="text-btn"
              @click="showRecords(current, focusedStep.task)"
            >
              查看记录
            </button>
          </section>
          <CycleBoard
            v-if="!planning && focusColumn"
            :row="current"
            :column="focusColumn"
            :now="now"
            @sync="syncColumn"
            @run="confirmRun"
            @plan="openTaskPlan"
            @play="play"
            @single-run="confirmRun([current], 'camp-attack', true)"
            @stop="cancel"
            @catalog="showCatalog"
          />
          <template v-else-if="!planning">
            <div class="between">
              <div>
                <h2>
                  每日任务 ·
                  {{
                    !current.view
                      ? "未同步"
                      : current.total
                        ? `${current.done}/${current.total}`
                        : "待解锁"
                  }}
                </h2>
                <p
                  v-if="current.levelId != null || current.level != null"
                  class="muted"
                >
                  <span v-if="current.levelId != null"
                    >主线第 {{ current.levelId }} 关
                  </span>
                  <span v-if="current.level != null"
                    >主公 {{ current.level }} 级</span
                  >
                </p>
                <span class="muted">{{
                  current.view
                    ? `上次同步 ${clock(current.view.updated)}`
                    : "尚未读取游戏进度"
                }}</span>
              </div>
              <button v-if="current.busy" class="btn" @click="cancel(current)">
                停止
              </button>
              <button
                v-else
                class="btn"
                :disabled="current.held || current.blocked"
                @click="run([current], 'overview-sync')"
              >
                同步进度
              </button>
            </div>
            <div class="role-summary">
              <b>{{
                current.held
                  ? "前台接管中"
                  : current.plan.enabled
                    ? "按计划托管"
                    : current.managed
                      ? "托管已暂停"
                      : "自己操作"
              }}</b>
              <span>{{
                current.schedule?.title ||
                (current.plan.keepOnline ? "只保持在线" : "没有自动执行安排")
              }}</span>
              <button
                v-if="
                  current.local &&
                  !battlePaused(current, focus) &&
                  !current.locks[focus] &&
                  (!current.held || current.connection.local)
                "
                class="text-btn"
                :disabled="current.busy || current.blocked"
                @click="play(current)"
              >
                我来做{{ names[focus] ? ` · ${names[focus]}` : "" }}
              </button>
              <button
                v-if="!current.locks['camp-attack']"
                class="text-btn"
                @click="focus = 'camp-attack'"
              >
                去篝火营地
              </button>
            </div>
            <p v-if="current.syncHint" class="muted" role="status">
              {{ current.syncHint }}
            </p>
            <p v-if="current.locks[focus]" class="muted">
              {{ taskName(focus) }}未解锁 · {{ current.locks[focus] }}
            </p>
            <p
              v-if="current.last && current.last.status === 'done'"
              class="muted recent"
            >
              {{ clock(current.last.start) }} · {{ current.last.note }}
            </p>
            <section
              v-if="actionSteps.length"
              class="review-actions server-warning info"
            >
              <b>需处理 · {{ actionSteps.length }} 项</b>
              <p v-for="step in actionSteps" :key="step.task">
                <strong>{{ taskName(step.task) }}</strong> ·
                {{ clock(current.actions[step.task].at) }}
                <button
                  v-if="step.task === '12'"
                  class="text-btn"
                  @click="openSpending"
                >
                  查看黑市设置
                </button>
                <button v-else class="text-btn" @click="focusTask(step.task)">
                  查看详情
                </button>
                <br />{{ step.reason }}
              </p>
            </section>
            <details
              v-if="statusSteps.length"
              class="task-activity"
              aria-label="任务动态"
            >
              <summary>任务动态 · {{ statusSteps.length }} 项</summary>
              <p v-for="step in statusSteps" :key="step.label + step.task">
                <strong>{{ taskName(step.task) }}</strong> · {{ step.label }}
                <button class="text-btn" @click="focusTask(step.task)">
                  查看说明
                </button>
                <button
                  v-if="loggedTasks.includes(step.task)"
                  class="text-btn"
                  @click="showRecords(current, step.task)"
                >
                  查看记录
                </button>
                <br />{{ step.reason }}
              </p>
            </details>
            <p v-if="current.held" class="server-warning info">
              该角色由前台操作。请主动交还，意外退出后最后一次接管最长保留 90
              秒。
              <button
                v-if="current.connection.local"
                class="text-btn"
                @click="release(current)"
              >
                交还托管
              </button>
            </p>
            <div
              v-if="
                !current.renewal?.pending &&
                !current.connection.renewing &&
                (current.connection.reason?.includes('过期') ||
                  current.last?.note?.includes('凭据已过期'))
              "
              class="server-warning warn"
            >
              <p>
                登录过期。请为
                {{ current.name }} 重新验证，再核对托管凭据、计划和常驻设置。
              </p>
              <RouterLink
                :to="{
                  path: '/admin/game-features',
                  query: { manage: 'true', renew: current.id },
                }"
                class="text-btn"
                >重新验证角色</RouterLink
              >
              <button class="text-btn" @click="planning = true">
                核对凭据及计划
              </button>
            </div>
            <p
              v-if="
                current.renewal?.pending &&
                !current.plan.enabled &&
                !current.plan.keepOnline
              "
              class="server-warning info"
            >
              托管已暂停。主动同步时会尝试续期，不会改变常驻和自动执行设置。
            </p>
            <p v-if="current.waiting" class="server-warning warn">
              <template v-if="current.connection.reason">
                最近一次失败 · {{ current.connection.reason }}。<br />
              </template>
              {{ current.connectionLabel }}（北京时间）。{{
                current.connection.local
                  ? "本机会自动重连。"
                  : current.plan.enabled || current.plan.keepOnline
                    ? "后台会自动重连。"
                    : "暂停期间到时可手动同步。"
              }}
              <template v-if="current.renewal?.pending">
                已授权自动续期，后台会在下次连接时换取新凭据并核验角色。如续期资料失效，请重新扫码导入后再次授权。
              </template>
              <template
                v-else-if="current.connection.reason === '登录凭据已过期'"
              >
                可在「自动续期」授权该角色，或在「角色管理」刷新
                Token，再到「托管计划」更新凭据。手动更新后请重新开启原计划和常驻。
              </template>
            </p>
            <p v-else-if="current.blocked" class="server-warning warn">
              {{
                current.connection.state === "connecting"
                  ? "正在建立连接，请稍候。"
                  : "请先登录账号核对托管状态。"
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
                <p class="muted">{{ current.locks[g.id] || tips[g.id] }}</p>
                <small
                  v-if="current.locks[g.id] && current.schedule?.byTask[g.id]"
                  >下次检查 · 北京时间
                  {{ current.schedule.byTask[g.id] }}</small
                >
                <small v-else-if="!current.locks[g.id] && latest(g.id)">{{
                  latest(g.id)
                }}</small>
              </div>
              <span class="tag" :class="tone(current, g)">{{
                caption(current, g)
              }}</span>
              <button
                v-if="
                  tone(current, g) === 'warn' && canRunCycle(current, 'points')
                "
                class="text-btn"
                :disabled="locked"
                @click="confirmRun([current], 'points')"
              >
                领奖
              </button>
              <button
                v-else-if="current.issues[g.id] || current.actions[g.id]"
                class="text-btn"
                @click="focusTask(g.id)"
              >
                查看结果
              </button>
              <button
                v-else-if="canRunCycle(current, g.id)"
                class="text-btn"
                :disabled="locked"
                @click="confirmRun([current], g.id)"
              >
                重做
              </button>
              <button
                v-else-if="!current.locks[g.id] && g.condition !== 1"
                class="text-btn"
                @click="planning = true"
              >
                设置
              </button>
              <span v-else-if="!current.locks[g.id]" class="muted">自动</span>
            </div>
            <div class="between">
              <h2>活跃奖励</h2>
              <button
                class="text-btn"
                :disabled="!eligible(current, 'rewards')"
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
              <p
                v-if="current.locks[index ? 'weekly-points' : 'points']"
                class="muted"
              >
                {{ index ? "周" : "日" }}活跃未解锁 ·
                {{ current.locks[index ? "weekly-points" : "points"] }}
              </p>
              <template v-else>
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
              </template>
            </div>
            <h2>额外任务与周期奖励</h2>
            <div v-for="g of extras" :key="g.id" class="detail">
              <div>
                <b>{{ g.name }}</b>
                <p class="muted">{{ current.locks[g.id] || g.note }}</p>
                <small
                  v-if="current.locks[g.id] && current.schedule?.byTask[g.id]"
                  >下次检查 · 北京时间
                  {{ current.schedule.byTask[g.id] }}</small
                >
                <small v-else-if="!current.locks[g.id] && latest(g.id)">{{
                  latest(g.id)
                }}</small>
              </div>
              <button
                v-if="
                  battlePaused(current, g.id) ||
                  current.issues[g.id] ||
                  current.actions[g.id] ||
                  current.notices?.[g.id]
                "
                class="text-btn"
                @click="focusTask(g.id)"
              >
                {{
                  g.id === "dream-team" && current.dreamEnded
                    ? "本期已结束"
                    : current.notices?.[g.id]
                      ? "查看说明"
                      : "查看结果"
                }}
              </button>
              <button
                v-else-if="canRunCycle(current, g.id)"
                class="text-btn"
                :disabled="locked"
                @click="confirmRun([current], g.id)"
              >
                {{
                  [
                    "monthly-progress",
                    "genie-fight",
                    "deep-fight",
                    "weekly-rewards",
                    "nightmare-rewards",
                  ].includes(g.id)
                    ? "核对"
                    : "重做"
                }}
              </button>
              <span v-else-if="current.locks[g.id]" class="tag locked"
                >未解锁</span
              >
              <button v-else class="text-btn" @click="planning = true">
                {{ !current.managed ? "授权托管" : "设置" }}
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
import { useElementSize } from "@vueuse/core";
import { useDialog, useMessage } from "naive-ui";
import {
  computed,
  h,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from "vue";
import { onBeforeRouteLeave, useRoute, useRouter } from "vue-router";
import BatchHosting from "@/components/Today/BatchHosting.vue";
import CycleBoard from "@/components/Today/CycleBoard.vue";
import OnlineControls from "@/components/Today/OnlineControls.vue";
import PondScene from "@/components/Today/PondScene.vue";
import RolePlan from "@/components/Today/RolePlan.vue";
import TaskCatalog from "@/components/Today/TaskCatalog.vue";
import TaskInbox from "@/components/Today/TaskInbox.vue";
import { goalState, useToday } from "@/composables/useToday";
import { useTokenStore } from "@/stores/tokenStore";
import { towerRoundNotice } from "@/tasks/catalog";
import {
  canRunCycle,
  cycleCell,
  cycleColumns,
  dailyColumns,
  eventColumns,
  spendTask,
  weekColumns,
} from "@/tasks/cycleProgress";
import { handBack } from "@/tasks/foreground";
import {
  clock,
  costs,
  cupChoiceNotice,
  cupChoices,
  dailyBottleNotice,
  extraOptIns,
  extras,
  gameDay,
  gameTime,
  goals,
} from "@/tasks/plan";
const {
  rows,
  runs,
  batches,
  cooldownUntil,
  day,
  now,
  unreachable,
  run,
  stop,
  authorize,
  refresh,
  connect,
  todayContext,
  lastRefresh,
  manualPending,
} = useToday();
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
  7: "日常目标 3 个 · 每天只开一批，按库存开 3–10 个，顺序开箱会跳过不足 3 个的箱种",
  13: "06:00–22:00 · 1 场达标，前 3 场免费",
  12: "每天只买一次黑市首格的青铜宝箱 ×2，按折扣最高 400 金砖",
  14: `收获任意 1 个成熟盐罐。${dailyBottleNotice}`,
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
const memory = todayContext.value;
const tableOnly = ref(memory.tableOnly ?? false);
const inboxExpanded = ref(memory.inboxExpanded ?? false);
const catalogOpen = ref(false);
const catalogCode = ref("");
function showCatalog(code = "") {
  catalogCode.value = code;
  catalogOpen.value = true;
}
const matrix = ref(null);
const scroller = ref(null);
const { width: tableWidth } = useElementSize(matrix);
const { width: availableWidth } = useElementSize(scroller);
const overflows = computed(() => tableWidth.value > availableWidth.value + 1);
const jumps = [
  { key: "daily", name: "日常" },
  { key: "week", name: "本周任务" },
  { key: "events", name: "限时活动" },
  { key: "actions", name: "操作" },
];
function jump(key) {
  const box = scroller.value;
  const header = matrix.value.querySelector(`[data-group="${key}"]`);
  const fixed = matrix.value.querySelector("th.fixed");
  box.scrollLeft +=
    header.getBoundingClientRect().left -
    box.getBoundingClientRect().left -
    fixed.offsetWidth;
}
const firstOfGroup = (id) => id === weekColumns[0] || id === eventColumns[0];
const cycles = computed(() =>
  Object.fromEntries(
    rows.value.map((row) => [
      row.id,
      cycleColumns.map((c) => ({
        id: c.id,
        name: c.name,
        ...cycleCell(row, c, now.value),
      })),
    ]),
  ),
);
const batchOpen = ref(false);
const hosting = ref(null);
function openHosting() {
  hosting.value = {
    scope: selected.value.length ? "已选择" : "当前筛选",
    roles: targets.value.map(
      ({
        id,
        name,
        server,
        gameId,
        managed,
        plan,
        busy,
        held,
        locks,
        revision,
        blocked,
        needsSync,
        view,
        passes,
        issues,
        actions,
      }) => ({
        revision,
        blocked,
        needsSync,
        view,
        passes,
        issues,
        actions,
        locks,
        plan,
        id,
        name,
        server,
        gameId,
        managed,
        enabled: plan.enabled,
        busy,
        held,
      }),
    ),
  };
}
const batchGroups = [
  {
    name: "本周任务",
    actions: [
      ["weekly-sync", "同步周任务"],
      ["weekly", "补领本周奖励"],
    ],
  },
  {
    name: "限时活动",
    actions: [
      ["events-sync", "同步活动"],
      ["events", "补领活动奖励"],
      ["legacy-hangup", "收残卷"],
    ],
  },
  {
    name: "单独确认",
    actions: [
      ["tower", "挑战咸将塔"],
      ["camp-attack", "挑战营地"],
      ["apex-guess", "盐山竞猜"],
      ["salt-cup", "盐杯竞猜"],
      ...extraOptIns.map((id) => [id, taskName(id)]),
    ],
  },
];
function battlePaused(row, task) {
  return (
    (task === "dream-team" && row.dreamEnded) ||
    (["dream-team", "genie-auto", "deep-auto"].includes(task) &&
      row.issues[task] &&
      !row.issues[task].historyOnly)
  );
}
function eligible(r, mode) {
  return (
    !battlePaused(r, mode) &&
    !r.busy &&
    !r.held &&
    !r.blocked &&
    (!r.needsSync || mode === "overview-sync") &&
    canRunCycle(r, mode)
  );
}
const canTarget = (mode) => targets.value.some((r) => eligible(r, mode));
function batch(mode) {
  batchOpen.value = false;
  if (mode.endsWith("-sync")) void run(targets.value, mode);
  else confirmRun(targets.value, mode);
}
const tab = ref(memory.tab ?? tabs[0]);
const query = ref(memory.query ?? "");
const filters = [
  "全部状态",
  "未同步",
  "未达标",
  "待领取",
  "已托管",
  "需处理",
  "可挑战或竞猜",
];
const filter = ref(memory.filter ?? filters[0]);
const selected = ref(memory.selected ?? []);
function applyFilter(value) {
  tab.value = tabs[0];
  query.value = "";
  filter.value = filter.value === value ? filters[0] : value;
}
const totalDone = computed(() => rows.value.reduce((n, r) => n + r.done, 0));
const synced = computed(() => rows.value.filter((r) => r.view).length);
const totalGoals = computed(() =>
  rows.value.reduce((n, r) => (r.view ? n + r.total : n), 0),
);
const percent = computed(() =>
  totalGoals.value
    ? Math.round((totalDone.value * 100) / totalGoals.value)
    : null,
);
const metrics = computed(() => [
  {
    tone: "info",
    icon: CloudDoneOutline,
    name: "自动托管",
    filter: "已托管",
    count: rows.value.filter((r) => r.plan.enabled).length,
    unit: `/ ${rows.value.length} 个角色`,
  },
  {
    tone: "warn",
    icon: GiftOutline,
    name: "待领取",
    filter: "待领取",
    count: synced.value ? rows.value.reduce((n, r) => n + r.unclaimed, 0) : "—",
    unit: "项",
  },
  {
    tone: "bad",
    icon: AlertCircleOutline,
    name: "需处理",
    filter: "需处理",
    count: rows.value.filter((r) => r.issue).length,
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
        !!r.view && r.done < r.total,
        r.unclaimed > 0,
        r.plan.enabled,
        r.issue,
        cycles.value[r.id].some((item) => item.available),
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
const missingSelection = computed(
  () =>
    selected.value.filter((id) => !rows.value.some((r) => r.id === id)).length,
);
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
  if (r.locks[g.id]) return "locked";
  if (r.steps.some((step) => step.task === g.id)) return "info";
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
  if (r.locks[g.id]) return "未解锁";
  if (r.steps.some((step) => step.task === g.id)) return "受阻";
  const s = goalState(r, g);
  return !s
    ? "—"
    : s.status === "claimed"
      ? "已领取"
      : s.status === "claimable"
        ? "待领取"
        : `${s.progress}/${s.required}`;
}
const logRole = ref(memory.logRole ?? "");
const logTask = ref(memory.logTask ?? "");
const loggedRoles = computed(() => [
  ...new Set([
    ...runs.value.map((r) => r.id),
    ...batches.value.flatMap((b) => b.results.map((r) => r.id)),
  ]),
]);
const loggedTasks = computed(() => [
  ...new Set(
    [
      ...runs.value.flatMap((r) => [r.mode, ...Object.keys(r.results)]),
      ...batches.value.map((b) => b.mode),
    ].filter(Boolean),
  ),
]);
function visibleResults(run) {
  if (!logTask.value || run.mode === logTask.value) return run.results;
  return { [logTask.value]: run.results[logTask.value] };
}
const filteredRuns = computed(() =>
  runs.value.filter(
    (r) =>
      (!logRole.value || logRole.value === r.id) &&
      (!logTask.value ||
        r.mode === logTask.value ||
        Object.hasOwn(r.results, logTask.value)),
  ),
);
const filteredBatches = computed(() =>
  batches.value.filter(
    (b) =>
      (!logRole.value || b.results.some((r) => r.id === logRole.value)) &&
      (!logTask.value || b.mode === logTask.value),
  ),
);
const resultLabels = {
  blocked: "需处理",
  checked: "已核对",
  skipped: "跳过",
  sent: "已发送",
  deferred: "暂无结果",
};
function taskName(key) {
  const groups = {
    batch: "批量任务",
    "daily-fix": "每日补差",
    rewards: "只领奖",
    "overview-sync": "同步进度",
    weekly: "补领本周奖励",
    events: "补领活动奖励",
    "weekly-sync": "同步周任务",
    "events-sync": "同步活动",
    "weekly-points": "领取周活跃奖励",
  };
  if (!key) return "任务记录";
  if (Object.hasOwn(groups, key)) return groups[key];
  if (key === "all") return "按计划补做";
  if (key === "sync") return "同步进度";
  if (key.startsWith("claim-")) return `领取任务积分 #${key.slice(6)}`;
  return names[key] || extras.find((t) => t.id === key)?.name || key;
}
const opened = ref(false);
const currentId = ref("");
const focus = ref("");
const focusColumn = computed(() =>
  cycleColumns.find(
    (c) =>
      c.id === focus.value ||
      c.actionId === focus.value ||
      c.tower?.challenge === focus.value,
  ),
);
const stepSummary = ref(null);
async function focusTask(task) {
  focus.value = task;
  await nextTick();
  stepSummary.value?.scrollIntoView({ block: "nearest" });
}
const focusedStep = computed(() => {
  const task = focus.value === "dream" ? "dream-team" : focus.value;
  if (!task || !current.value) return null;
  return (
    current.value.steps.find((step) => step.task === task) ??
    current.value.activity.find((step) => step.task === task)
  );
});
const planning = ref(false);
const rolePlan = ref(null);
const planMounted = ref(false);
const dirty = ref(false);
watch(
  planning,
  (v) => {
    if (v) planMounted.value = true;
  },
  { flush: "sync" },
);
function finishPlan() {
  dirty.value = false;
  opened.value = false;
}
function mayLeave(editing = dirty.value) {
  if (!editing && !manualPending.value) return true;
  return new Promise((resolve) => {
    dialog.warning({
      title: editing ? "托管计划还没保存" : "本机任务正在执行",
      content: editing
        ? "保存后离开，或放弃这次修改。关闭提示可继续编辑。"
        : `离开将中断以下角色的本机任务：${manualPending.value}。已经发出的请求无法撤回。`,
      positiveText: editing ? "保存并离开" : "留在本页",
      negativeText: editing ? "放弃修改" : "停止并离开",
      maskClosable: false,
      onPositiveClick: async () => {
        if (!editing) {
          resolve(false);
          return;
        }
        planning.value = true;
        const saved = await rolePlan.value?.save();
        resolve(!!saved);
      },
      onNegativeClick: () => resolve(true),
      onClose: () => resolve(false),
      onEsc: () => resolve(false),
    });
  });
}
async function changeDrawer(show) {
  if (!show && dirty.value && !(await mayLeave())) return;
  opened.value = show;
  if (!show) dirty.value = false;
}
async function release(r) {
  try {
    const response = await handBack(store, r.id, refresh, runs.value);
    if (response.synced)
      message.success("已交还，后台正在同步进度，原有计划不变");
    else if (rows.value.find((row) => row.id === r.id)?.reviewAt)
      message.info("已交还，后台将自动重试同步");
    else message.warning(response.error || "前台已断开，尚未获取最新进度");
  } catch (e) {
    message.warning(e.message);
  }
}
async function showRecords(row, task) {
  if (opened.value) {
    await changeDrawer(false);
    if (opened.value) return;
  }
  logRole.value = row.id;
  logTask.value = loggedTasks.value.includes(task) ? task : "";
  tab.value = tabs[1];
  await nextTick();
  document
    .querySelector(".today .log-tools")
    ?.scrollIntoView({ block: "nearest" });
}
function syncColumn(list, mode) {
  return run(
    list,
    mode,
    false,
    focusedStep.value ? taskName(focusedStep.value.task) : "",
  );
}
function act({ action, row, task }) {
  if (action === "查看记录") return showRecords(row, task);
  if (action === "交还托管") return release(row);
  if (action === "查看设置") {
    inspect(row, task);
    return task === "12" ? openSpending() : openTaskPlan();
  }
  if (action === "领取奖励" && eligible(row, "rewards"))
    return confirmRun([row], "rewards");
  inspect(row, task);
}
function roleLabel(id) {
  const r = rows.value.find((row) => row.id === id);
  return r ? [r.name, r.server].filter(Boolean).join(" · ") : "已移除角色";
}
function inspectLog(id, mode) {
  const r = rows.value.find((r) => r.id === id);
  if (r) inspect(r, mode);
}
async function copyReceipt(r) {
  const receipt = [
    r.day,
    clock(r.start),
    r.kind,
    taskName(r.mode),
    r.status,
    r.n ? `#${r.n}` : "",
    ...Object.entries(r.results).map(
      ([k, v]) => `${taskName(k)} · ${v.status}`,
    ),
  ]
    .filter(Boolean)
    .join(" / ");
  try {
    await navigator.clipboard.writeText(receipt);
    message.success("已复制执行摘要，不含登录资料和角色名");
  } catch {
    dialog.info({ title: "执行摘要", content: receipt });
  }
}
onBeforeRouteLeave(async () => {
  if (dirty.value && !(await mayLeave(true))) return false;
  if (!(await mayLeave(false))) return false;
  Object.assign(memory, {
    tab: tab.value,
    filter: filter.value,
    query: query.value,
    selected: [...selected.value],
    logRole: logRole.value,
    logTask: logTask.value,
    tableOnly: tableOnly.value,
    inboxExpanded: inboxExpanded.value,
    left: scroller.value?.scrollLeft,
    top: window.scrollY,
  });
  return true;
});
function beforeUnload(e) {
  if (!dirty.value && !manualPending.value) return;
  e.preventDefault();
  e.returnValue = "";
}
onBeforeUnmount(() => window.removeEventListener("beforeunload", beforeUnload));
onMounted(async () => {
  window.addEventListener("beforeunload", beforeUnload);
  if (route.query.syncIds) {
    const ids = [route.query.syncIds].flat();
    await router.replace({ path: route.path });
    await refresh();
    const list = rows.value.filter((r) => ids.includes(r.id));
    if (!list.length)
      return message.warning("没有匹配到刚保存的角色，请重新核对");
    tab.value = tabs[0];
    query.value = "";
    filter.value = filters[0];
    await nextTick();
    selected.value = list.map((r) => r.id);
    return run(list, "overview-sync");
  }
  if (route.query.plan) return;
  await nextTick();
  requestAnimationFrame(() => {
    if (scroller.value) scroller.value.scrollLeft = memory.left ?? 0;
    if (memory.top) window.scrollTo({ top: memory.top });
    const saved = memory.returning;
    if (saved) {
      delete memory.returning;
      inspectLog(saved.id, saved.task);
    }
  });
});
async function openTaskPlan() {
  planning.value = true;
  await nextTick();
  if (focus.value === "camp-attack") rolePlan.value?.showCamp();
}
async function openSpending() {
  planning.value = true;
  await nextTick();
  rolePlan.value?.showSpending();
}
const current = computed(() =>
  rows.value.find((r) => r.id === currentId.value),
);
const locked = computed(
  () =>
    current.value?.busy ||
    current.value?.held ||
    current.value?.blocked ||
    current.value?.needsSync,
);
const actionSteps = computed(() =>
  current.value.steps.filter((step) => step.task),
);
const statusSteps = computed(() =>
  current.value.activity.filter((step) => step !== focusedStep.value),
);
function latest(id) {
  if (id === "dream-team" && current.value?.dreamEnded)
    return current.value.dreamEnded.reason;
  if (current.value?.activity.some((step) => step.task === id)) return "";
  const item = current.value?.latest[id];
  return item?.note ? `${clock(item.at)} · ${item.note}` : "";
}
function inspect(r, id = "") {
  planMounted.value = id === "plan";
  dirty.value = false;
  currentId.value = r.id;
  focus.value = id;
  planning.value = id === "plan";
  opened.value = true;
}
watch(
  () => rows.value.map((r) => r.id),
  (ids) => {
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
function confirmRun(list, mode, once = false) {
  const chosen = list.filter(
    (r) =>
      eligible(r, mode) ||
      (once &&
        mode === "camp-attack" &&
        r.revision &&
        !r.busy &&
        !r.held &&
        !r.needsSync &&
        !r.blocked &&
        !r.locks[mode]),
  );
  if (!chosen.length)
    return message.warning("没有可执行的角色，请检查解锁条件、计划和连接");
  const roleNames = (rows) => rows.map((r) => roleLabel(r.id)).join("、");
  const participants = (id) =>
    chosen.filter(
      (r) =>
        (mode === id || (mode === "all" && r.managed)) && canRunCycle(r, id),
    );
  const notice = [`将核对 ${chosen.length} 个角色（${roleNames(chosen)}）。`];
  if (once)
    notice.push(
      "仅本次按当前营地阵容补足基础挑战，最多 10 场或 3 胜即停。不使用道具，不开启排程。",
    );
  if (mode === "rewards")
    notice.push(
      "只领取已启用的积分、宝箱、礼包、邮件、塔章节和活动奖励，跳过战斗、抽奖和竞猜。不消耗金砖或库存道具。",
    );
  if (mode === "all")
    notice.push("按各角色的计划补做和领奖，仅核对的项目不会代为完成。");
  if (mode === "13") notice.push("竞技场按当天免费 3 场补差。");
  if (
    mode === "14" ||
    (mode === "all" && chosen.some((r) => canRunCycle(r, "14")))
  )
    notice.push(dailyBottleNotice);
  const challenges = {
    tower: towerRoundNotice,
    "camp-attack":
      "将按角色设置进行篝火挑战，最多 10 次或 3 胜，本机角色用阵容 1。",
    "apex-guess":
      "盐山竞猜按双方助威数选支持率较高的队伍，平票跳过。已提交的选择不能撤回。",
  };
  for (const t of extras.filter(
    (t) => Object.hasOwn(challenges, t.id) || extraOptIns.includes(t.id),
  )) {
    const rows = participants(t.id);
    if (rows.length)
      notice.push(
        `${t.name}（${roleNames(rows)}）· ${challenges[t.id] ?? t.note}`,
      );
  }
  for (const { value } of cupChoices) {
    const rows = participants("salt-cup").filter(
      (r) => r.plan.cupPick === value,
    );
    if (rows.length)
      notice.push(`盐杯竞猜（${roleNames(rows)}）· ${cupChoiceNotice(value)}`);
  }
  for (const cost of costs) {
    // Both legacy market permissions now cover the same first-slot product.
    if (cost.id === "market-first") continue;
    const rows = participants(spendTask[cost.id]).filter(
      (r) =>
        r.plan.spend.includes(cost.id) ||
        (cost.id === "market" && r.plan.spend.includes("market-first")),
    );
    if (rows.length)
      notice.push(`已授权 · ${cost.name}（${roleNames(rows)}）· ${cost.note}`);
  }
  if (list.length > chosen.length)
    notice.push(
      `已跳过占用、等待连接、未解锁或未启用的角色。${roleNames(
        list.filter((r) => !chosen.includes(r)),
      )}`,
    );
  if (chosen.some((r) => !r.managed)) notice.push("本机角色请保持此页打开。");
  dialog.info({
    title: taskName(mode),
    content: () =>
      h(
        "div",
        { style: { maxHeight: "55vh", overflowY: "auto" } },
        notice.map((text) => h("p", { style: { margin: "0 0 8px" } }, text)),
      ),
    positiveText: "确认执行",
    negativeText: "取消",
    onPositiveClick: () => {
      void run(chosen, mode, once);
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
  if (r.busy || r.blocked || !r.local) return;
  const task = focus.value;
  memory.entering = { id: r.id, task: task || "daily" };
  router
    .push({
      path: "/admin/game-features",
      query: { role: r.id, task: task || "daily" },
    })
    .then(() => {
      delete memory.entering;
    });
}
</script>
<style scoped lang="scss">
.today {
  max-width: 1920px;
  padding: 18px 2% 22px;
  margin: auto;
}
.heading {
  margin-bottom: 14px;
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
  padding: 10px 18px;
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
  margin-top: 14px;
  overflow: hidden;
}
.presence {
  margin: 7px 10px;
}

.jumps {
  display: flex;
  align-items: center;
  background: var(--canvas);
  border-radius: 8px;
  padding: 3px;
}
.jumps button {
  padding: 4px 9px;
  font-size: 13px;
  color: var(--sub);
  border-radius: 6px;
}
.jumps button:hover,
.jumps button:focus-visible {
  background: var(--sheet);
  color: var(--teal);
}
.batch h3 {
  margin: 20px 0 12px;
  font-size: 15px;
}
.search .text-btn {
  font-size: 13px;
  white-space: nowrap;
}
.matrix th.group {
  font-weight: 600;
  padding: 5px;
  letter-spacing: 1px;
}
.matrix .group.daily {
  background: var(--pond);
  color: var(--teal);
}
.matrix .group.weekly {
  background: color-mix(in srgb, #6298ed 12%, var(--sheet));
  color: var(--blue);
}
.matrix .group.events {
  background: color-mix(in srgb, #ab81dc 13%, var(--sheet));
  color: color-mix(in srgb, #9563cf 66%, var(--ink));
}
.matrix th button:hover {
  color: var(--teal);
  text-decoration: underline;
}
.matrix .boundary {
  border-left: 1px solid var(--stroke);
}
.matrix .cycle-cell {
  padding-inline: 3px;
}
.cycle-cell span {
  max-width: 59px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.matrix .cell.bad {
  color: var(--rose);
}
.board-head {
  padding: 0 22px;
  border-bottom: 1px solid var(--stroke);
  min-height: 50px;
}
.tabs {
  gap: 26px;
}
.tabs button {
  font-size: 15px;
  position: relative;
  font-weight: 600;
  color: var(--sub);
  height: 49px;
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
  padding: 5px 3px;
  border-bottom: 1px solid var(--stroke);
  background: var(--sheet);
}
.matrix th {
  font-weight: 500;
  color: var(--sub);
  background: var(--canvas);
  padding: 6px 3px;
}
.matrix tbody tr:is(:hover, .highlighted) td {
  background: color-mix(in srgb, var(--pond) 38%, var(--sheet));
}
.matrix tbody tr:last-child td {
  border-bottom: 0;
}
.matrix .fixed {
  position: sticky;
  left: 0;
  z-index: 2;
  text-align: left;
  box-shadow: 1px 0 var(--stroke);
  padding-left: 11px;
  padding-right: 8px;
}
.matrix tbody td:last-child {
  padding-right: 10px;
}
.matrix .role .tools {
  flex-wrap: nowrap;
  gap: 7px;
}
.matrix .role-btn,
.matrix .name {
  min-width: 0;
}
.matrix .initial {
  flex-shrink: 0;
}
.matrix .role {
  min-width: 168px;
}
.initial {
  width: 28px;
  height: 28px;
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
  max-width: clamp(104px, 8vw, 158px);
  display: grid;
}
.name > * {
  overflow: hidden;
  text-overflow: ellipsis;
}
.name b {
  font-size: 13px;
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
  min-width: 31px;
  border-radius: 7px;
  display: inline-flex;
  justify-content: center;
  align-items: center;
  font-size: 12px;
  font-weight: 500;
}
.cell:not(.warn, .info, .good, .bad),
.unknown {
  color: var(--faint);
}
.matrix .cell.locked,
.detail .locked {
  color: var(--sub);
  background: color-mix(in srgb, var(--stroke) 45%, var(--sheet));
  font-size: 11px;
  white-space: nowrap;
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
  margin-top: 1px;
  color: var(--sub);
  font-variant-numeric: tabular-nums;
}
.matrix .connection.online {
  color: var(--teal);
}
.matrix .schedule {
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  font-size: 12px;
}
footer {
  padding: 9px 16px;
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
.task-activity {
  border: 1px solid var(--stroke);
  border-radius: 8px;
  padding: 8px 12px;
  color: var(--sub);
}
.task-activity summary {
  cursor: pointer;
}
.task-activity,
.review-actions {
  margin-bottom: 10px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}
.task-activity p,
.review-actions p {
  margin: 8px 0 0;
}
.task-activity .text-btn,
.review-actions .text-btn {
  margin-left: 6px;
}
.log-entry .tag {
  margin-right: 6px;
}
.recent {
  margin-bottom: 8px;
}
@media (max-width: 1200px) {
  .search {
    gap: 8px;
  }
  .search input {
    width: 100px;
  }
  .board-head {
    padding: 0 12px;
    gap: 8px;
  }
  .tabs {
    gap: 14px;
  }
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
    padding: 0 10px;
    gap: 2px;
    min-height: 54px;
  }
  .board-head > .muted {
    display: none;
  }
  .tabs {
    width: 100%;
    flex-wrap: nowrap;
    justify-content: flex-start;
    gap: 20px;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .tabs button {
    height: 40px;
    font-size: 14px;
  }
  .jumps {
    width: 100%;
    justify-content: space-around;
    order: 2;
  }
  .search .text-btn {
    order: 3;
    margin-right: 8px;
  }
  .search {
    padding-bottom: 9px;
    gap: 5px;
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
    padding: 10px 3%;
  }
  .heading {
    margin-bottom: 10px;
    gap: 7px;
  }
  .title {
    gap: 10px;
  }
  .title > span {
    font-size: 12px;
  }
  .stats {
    gap: 6px;
  }
  .metric {
    padding: 6px 8px;
    gap: 6px;
  }
  .metric p {
    font-size: 17px;
  }
  .metric .metric-icon,
  .progress-ring {
    width: 31px;
    height: 31px;
    border-radius: 10px;
  }
  .progress-ring {
    border-radius: 50%;
  }
  .progress-ring b {
    width: 25px;
    height: 25px;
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
    max-width: 76px;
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
    margin-top: 9px;
  }
  .presence {
    padding: 7px 9px;
    margin: 5px;
    gap: 5px;
  }
  .presence :deep(.buttons) {
    gap: 5px;
  }
  .presence :deep(button) {
    padding: 5px 7px;
  }
  .presence :deep(.hint) {
    line-height: 1.4;
  }
  .matrix .group {
    text-align: left;
    padding-left: 12px;
  }
  .matrix td {
    line-height: 1.35;
  }
  .matrix .cell {
    height: 32px;
    min-width: 34px;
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

.compact :is(.heading, .stats, .presence) {
  display: none;
}
.compact .board {
  margin-top: 0;
}
.compact .matrix td {
  padding-block: 3px;
  line-height: 1.25;
}
.compact .matrix .tag {
  padding-block: 1px;
}
.compact footer {
  padding-block: 4px;
}
@media (max-width: 800px) {
  .compact .matrix .role .tools {
    gap: 5px;
  }
  .compact .matrix .fixed {
    min-width: 108px;
  }
  .compact .matrix .name {
    max-width: 71px;
  }
  .compact .legend {
    display: none;
  }
}
/* Keep nine rows in view on common laptop displays. */
@media (min-width: 1041px) and (max-height: 950px) {
  .today {
    padding-block: 10px;
  }
  .heading {
    margin-bottom: 8px;
  }
  .title h1 {
    font-size: 23px;
  }
  .stats {
    gap: 10px;
  }
  .metric {
    padding: 7px 14px;
    gap: 10px;
  }
  .metric > div:last-child {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .metric p {
    font-size: 20px;
  }
  .metric .metric-icon,
  .progress-ring {
    width: 36px;
    height: 36px;
  }
  .progress-ring b {
    height: 29px;
    width: 29px;
    font-size: 10px;
  }
  .board {
    margin-top: 9px;
  }
  .board-head {
    min-height: 44px;
  }
  .tabs button {
    height: 43px;
  }
  .presence {
    margin: 5px 8px;
    padding: 5px 10px;
  }
  .matrix :is(td, th) {
    padding-block: 3px;
  }
  .matrix td {
    line-height: 1.26;
  }
  .matrix .tag {
    padding-block: 1px;
  }
  .matrix .connection {
    margin-top: 2px;
  }
  footer {
    padding-block: 5px;
  }
}
button.metric {
  color: var(--ink);
  text-align: left;
  cursor: pointer;
}
button.metric:hover,
button.metric[aria-pressed="true"] {
  border-color: var(--teal);
  background: var(--pond);
}
.log-tools {
  padding: 10px 16px;
  flex-wrap: wrap;
  gap: 10px;
}
.log-tools .field {
  max-width: 100%;
}
.scope-line {
  font-size: 13px;
  gap: 5px;
  flex-wrap: wrap;
  margin: 8px 0;
  color: var(--sub);
}
@media (min-width: 1041px) and (max-height: 840px) {
  .overview {
    display: flex;
    gap: 14px;
    align-items: center;
    margin-top: 6px;
  }
  .overview .scope-line {
    flex-direction: column;
    align-items: flex-start;
    gap: 0;
    margin: 0;
  }
  .overview .inbox {
    flex: 1;
    margin: 0;
  }
  .board {
    margin-top: 6px;
  }
}
.role-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  background: var(--pond);
  padding: 12px;
  border-radius: 10px;
  margin: 12px 0;
}
.role-summary span {
  font-size: 13px;
}
@media (max-width: 800px) {
  .stats .metric {
    min-height: 52px;
    padding: 6px 10px;
  }
  .scope-line {
    font-size: 12px;
  }
  .scope-line .text-btn {
    font-size: 12px;
  }
  .log-entry {
    flex-wrap: wrap;
  }
}
</style>
