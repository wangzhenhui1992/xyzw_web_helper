<template>
  <div class="batch-daily-tasks">
    <div class="main-layout">
      <!-- Left Column -->
      <div class="left-column">
        <header class="page-header">
          <div>
            <h2>批量日常任务</h2>
            <p>
              本页任务需保持页面打开，离开后定时任务会暂停。关闭网页后也要执行，请在今日进度设置托管。
            </p>
          </div>
          <div class="batch-tools">
            <n-button size="small" @click="openBatchSettings">
              <template #icon
                ><n-icon><Settings /></n-icon></template
              >设置
            </n-button>
            <n-button size="small" @click="openTemplateManagerModal"
              >任务模板</n-button
            >
            <n-button size="small" @click="openBlackMarketPurchaseModal"
              >黑市采购清单配置</n-button
            >
            <n-button
              size="small"
              @click="confirmCredentialExport(dialog, exportConfig)"
              >导出配置</n-button
            >
            <n-upload
              :show-file-list="false"
              accept=".json"
              :custom-request="importConfig"
            >
              <n-button size="small">导入配置</n-button>
            </n-upload>
          </div>
          <div class="batch-tools">
            <span>本页定时任务 {{ scheduledTasks.length }} 个</span>
            <span v-if="shortestCountdownTask"
              >下次执行 · {{ shortestCountdownTask.task.name }} ({{
                shortestCountdownTask.countdown.formatted
              }})</span
            >
            <n-button size="small" @click="openTaskModal"
              >新增定时任务</n-button
            >
            <n-button size="small" @click="showTasksModal = true"
              >查看定时任务</n-button
            >
          </div>
        </header>

        <div v-if="isRunning" class="batch-tools batch-progress" role="status">
          <span>本页正在执行 · {{ activeRoleNames.join("、") }}</span>
          <n-button @click="stopBatch" type="error" :disabled="shouldStop">{{
            shouldStop ? "正在停止" : "停止"
          }}</n-button>
        </div>

        <n-card v-if="refreshReminderDue" size="small">
          <n-space align="center">
            <span role="status">
              已到页面刷新提醒时间。{{
                refreshBlocked ? "任务执行中，结束后可刷新。" : ""
              }}
            </span>
            <n-button
              size="small"
              :disabled="refreshBlocked"
              @click="confirmPageRefresh"
            >
              刷新页面
            </n-button>
            <n-button size="small" @click="postponeRefreshReminder">
              {{ batchSettings.refreshInterval }} 分钟后提醒
            </n-button>
          </n-space>
        </n-card>

        <!-- Token Selection -->
        <n-card title="1 · 选择角色" class="token-list-card">
          <p v-if="route.query.roles" class="batch-hint">
            已带入角色管理的选择，请核对后再开始执行。
          </p>
          <div style="margin-bottom: 16px">
            <!-- 分组管理和选择 -->
            <n-space vertical style="width: 100%">
              <!-- 分组选择部分 -->
              <div
                v-if="tokenGroups.length > 0"
                class="group-selection-section"
              >
                <div
                  style="
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    margin-bottom: 12px;
                  "
                >
                  <label style="font-weight: 500; color: #333">分组选择</label>
                  <n-button
                    size="small"
                    type="error"
                    text
                    @click="clearAllGroupSelection"
                  >
                    一键清除所有分组选择
                  </n-button>
                </div>
                <div style="display: flex; gap: 8px; flex-wrap: wrap">
                  <div
                    v-for="group in tokenGroups"
                    :key="group.id"
                    @click="toggleGroupSelection(group.id)"
                    :style="{
                      padding: '8px 12px',
                      borderRadius: '6px',
                      cursor: 'pointer',
                      backgroundColor: isGroupSelected(group.id)
                        ? group.color
                        : 'transparent',
                      border: `2px solid ${group.color}`,
                      color: isGroupSelected(group.id) ? 'white' : group.color,
                      fontWeight: isGroupSelected(group.id) ? '600' : '400',
                      transition: 'all 0.3s ease',
                      userSelect: 'none',
                    }"
                  >
                    {{ group.name }} ({{
                      getValidGroupTokenIds(group.id).length
                    }})
                  </div>
                </div>
              </div>

              <!-- 分组管理按钮 -->
              <div
                style="
                  display: flex;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <n-button
                  type="info"
                  size="small"
                  @click="showGroupManageModal = true"
                >
                  管理分组
                </n-button>
                <span
                  v-if="selectedGroups.length > 0"
                  style="font-size: 12px; color: #86909c"
                >
                  已选择 {{ selectedGroups.length }} 个分组，包含
                  {{ selectedTokens.length }} 个账号
                </span>
              </div>
            </n-space>
          </div>

          <!-- 排序按钮组 -->
          <div class="sort-buttons" style="margin-bottom: 12px">
            <n-space align="center">
              <n-button-group size="small">
                <n-button
                  @click="toggleSort('name')"
                  :type="sortConfig.field === 'name' ? 'primary' : 'default'"
                >
                  名称 {{ getSortIcon("name") }}
                </n-button>
                <n-button
                  @click="toggleSort('server')"
                  :type="sortConfig.field === 'server' ? 'primary' : 'default'"
                >
                  服务器 {{ getSortIcon("server") }}
                </n-button>
                <n-button
                  @click="toggleSort('createdAt')"
                  :type="
                    sortConfig.field === 'createdAt' ? 'primary' : 'default'
                  "
                >
                  创建时间 {{ getSortIcon("createdAt") }}
                </n-button>
                <n-button
                  @click="toggleSort('lastUsed')"
                  :type="
                    sortConfig.field === 'lastUsed' ? 'primary' : 'default'
                  "
                >
                  最后使用 {{ getSortIcon("lastUsed") }}
                </n-button>
              </n-button-group>
            </n-space>
          </div>

          <n-space vertical>
            <n-checkbox
              :checked="isAllSelected"
              :indeterminate="isIndeterminate"
              @update:checked="handleSelectAll"
            >
              全选
            </n-checkbox>
            <n-checkbox-group v-model:value="selectedTokens">
              <n-grid
                :x-gap="12"
                :y-gap="8"
                :cols="`1 640:${batchSettings.tokenListColumns}`"
              >
                <n-grid-item
                  v-for="gameToken in sortedTokens"
                  :key="gameToken.id"
                >
                  <div class="token-row">
                    <n-checkbox :value="gameToken.id" style="flex: 1">
                      <div class="token-item">
                        <span>{{ roleLabel(gameToken) }}</span>
                        <n-tag
                          size="small"
                          :type="getStatusType(gameToken.id)"
                          style="margin-left: 8px"
                        >
                          {{ getStatusText(gameToken.id) }}
                        </n-tag>
                        <!-- 显示token所属的分组 -->
                        <div
                          v-if="
                            tokenStore.getTokenGroups(gameToken.id).length > 0
                          "
                          style="
                            margin-left: 8px;
                            display: inline-flex;
                            gap: 4px;
                            flex-wrap: wrap;
                          "
                        >
                          <n-tag
                            v-for="group in tokenStore.getTokenGroups(
                              gameToken.id,
                            )"
                            :key="group.id"
                            size="small"
                            :color="{ color: group.color, textColor: 'white' }"
                            style="font-size: 11px"
                          >
                            {{ group.name }}
                          </n-tag>
                        </div>
                      </div>
                    </n-checkbox>
                    <n-button
                      size="tiny"
                      circle
                      :aria-label="`${roleLabel(gameToken)} 日常任务设置`"
                      @click.stop="openSettings(gameToken)"
                    >
                      <template #icon>
                        <n-icon>
                          <Settings />
                        </n-icon>
                      </template>
                    </n-button>
                  </div>
                </n-grid-item>
              </n-grid>
            </n-checkbox-group>
          </n-space>
        </n-card>

        <details v-if="recentResults.length" class="batch-receipts">
          <summary>本页执行记录 · {{ recentResults.length }} 条</summary>
          <p>有中断或未确认结果时，请先去今日进度同步，避免重复消耗。</p>
          <router-link to="/">前往今日进度核实</router-link>
          <p v-for="row in recentResults" :key="row.receiptId">
            {{ new Date(row.start).toLocaleString() }} ·
            {{ receiptName(row.id) }} · {{ row.note }}
          </p>
        </details>
        <!-- Batch Functions -->
        <n-card title="2 · 选择本次任务" style="margin-top: 16px">
          <div class="batch-tools">
            <strong
              >已选 {{ selectedRoles.length }} /
              {{ tokens.length }} 个角色</strong
            >
            <span>{{ selectedRoles.join("、") || "请先勾选角色" }}</span>
          </div>
          <div class="batch-tools batch-hint">
            <n-button
              type="primary"
              @click="runImmediate('startBatch')"
              :disabled="isRunning || !selectedRoles.length"
              >开始执行</n-button
            >
            <span>日常补差 · 执行前核对名单与消耗，也可单独选择下方功能。</span>
          </div>
          <n-tabs type="line" animated>
            <n-tab-pane name="daily" tab="日常">
              <n-space>
                <n-button
                  size="small"
                  @click="runImmediate('claimHangUpRewards')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  领取挂机
                </n-button>
                <n-button
                  size="small"
                  @click="runImmediate('batchAddHangUpTime')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键加钟
                </n-button>
                <n-button
                  size="small"
                  @click="runImmediate('resetBottles')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  重置罐子
                </n-button>
                <n-button
                  size="small"
                  @click="runImmediate('batchlingguanzi')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键领取罐子
                </n-button>
                <n-button
                  size="small"
                  @click="runImmediate('batchclubsign')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键俱乐部签到
                </n-button>
                <n-button
                  size="small"
                  @click="openApplyLegionModal"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  批量申请俱乐部
                </n-button>
                <n-button
                  size="small"
                  @click="runImmediate('batchStudy')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键答题
                </n-button>
                <n-button
                  size="small"
                  @click="runImmediate('batcharenafight')"
                  :disabled="
                    isRunning ||
                    selectedTokens.length === 0 ||
                    !isarenaActivityOpen
                  "
                >
                  一键竞技场战斗3次
                </n-button>
                <n-button
                  size="small"
                  @click="runImmediate('store_syncpurchaseconfig')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键配置黑市清单
                </n-button>
                <n-button
                  size="small"
                  @click="runImmediate('store_purchase')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键黑市采购
                </n-button>
                <n-button
                  size="small"
                  @click="runImmediate('collection_claimfreereward')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键领取珍宝阁
                </n-button>
                <n-button
                  size="small"
                  @click="runImmediate('batchGenieSweep')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键灯神扫荡
                </n-button>
                <n-popselect
                  :value="campChallengeMode"
                  :options="campChallengeModeOptions"
                  trigger="click"
                  @update:value="onCampChallengeModeChange"
                >
                  <n-button
                    size="small"
                    :disabled="isRunning || selectedTokens.length === 0"
                  >
                    营地挑战({{ campChallengeModeLabel }})
                  </n-button>
                </n-popselect>
                <n-button
                  size="small"
                  title="逐号领取活动奖励和免费珍宝，将今日寻宝补到 10 次。券不足或进度待确认时停止寻宝，继续领取已达标奖励。"
                  @click="runImmediate('batchXuanwuBlessing')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键换皮寻宝
                </n-button>
              </n-space>
            </n-tab-pane>
            <n-tab-pane name="dungeon" tab="副本">
              <n-space>
                <n-button
                  size="small"
                  @click="runImmediate('climbTower')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键爬塔
                </n-button>
                <n-button
                  size="small"
                  @click="runImmediate('batchmengjing')"
                  :disabled="
                    isRunning ||
                    selectedTokens.length === 0 ||
                    !ismengjingActivityOpen
                  "
                >
                  一键梦境
                </n-button>
                <n-button
                  size="small"
                  @click="runImmediate('skinChallenge')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键换皮闯关
                </n-button>
                <n-button
                  size="small"
                  @click="runImmediate('batchClaimPeachTasks')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键领取蟠桃园任务
                </n-button>
                <n-button
                  size="small"
                  @click="runImmediate('batchBuyDreamItems')"
                  :disabled="
                    isRunning ||
                    selectedTokens.length === 0 ||
                    !ismengjingActivityOpen
                  "
                >
                  一键购买梦境商品
                </n-button>
                <n-popselect
                  :value="footballPick"
                  :options="footballPickOptions"
                  trigger="click"
                  @update:value="onFootballPickChange"
                >
                  <n-button
                    size="small"
                    :disabled="isRunning || selectedTokens.length === 0"
                  >
                    一键竞猜({{ footballPickLabel }})
                  </n-button>
                </n-popselect>
                <n-button
                  size="small"
                  :disabled="isRunning || selectedTokens.length === 0"
                  @click="runImmediate('batchApexGuess')"
                >
                  逐鹿盐山竞猜
                </n-button>
                <n-button
                  size="small"
                  :disabled="isRunning || selectedTokens.length === 0"
                  @click="runImmediate('batchApexVote')"
                >
                  逐鹿盐山助威（每号用完鼓槌）
                </n-button>
              </n-space>
            </n-tab-pane>
            <n-tab-pane name="baoku" tab="宝库">
              <n-space>
                <n-button
                  size="small"
                  @click="runImmediate('batchbaoku13')"
                  :disabled="
                    isRunning ||
                    selectedTokens.length === 0 ||
                    !isbaokuActivityOpen
                  "
                >
                  一键宝库前3层
                </n-button>
                <n-button
                  size="small"
                  @click="runImmediate('batchbaoku45')"
                  :disabled="
                    isRunning ||
                    selectedTokens.length === 0 ||
                    !isbaokuActivityOpen
                  "
                >
                  一键宝库4,5层
                </n-button>
              </n-space>
            </n-tab-pane>
            <n-tab-pane name="weirdTower" tab="怪异塔">
              <n-space>
                <n-input-number
                  v-model:value="weirdTowerMaxClimb"
                  class="weird-tower-count-input"
                  size="small"
                  :min="1"
                  :precision="0"
                  :show-button="false"
                  placeholder="次数"
                  :disabled="isRunning"
                />
                <span class="weird-tower-count-unit">次</span>
                <n-button
                  size="small"
                  @click="runImmediate('climbWeirdTower')"
                  :disabled="
                    isRunning ||
                    selectedTokens.length === 0 ||
                    !isWeirdTowerActivityOpen
                  "
                >
                  一键爬怪异塔
                </n-button>
                <n-button
                  size="small"
                  @click="runImmediate('batchUseItems')"
                  :disabled="
                    isRunning ||
                    selectedTokens.length === 0 ||
                    !isWeirdTowerActivityOpen
                  "
                >
                  一键使用怪异塔道具
                </n-button>
                <n-button
                  size="small"
                  @click="runImmediate('batchMergeItems')"
                  :disabled="
                    isRunning ||
                    selectedTokens.length === 0 ||
                    !isWeirdTowerActivityOpen
                  "
                >
                  一键怪异塔合成
                </n-button>
                <n-button
                  size="small"
                  @click="runImmediate('batchClaimFreeEnergy')"
                  :disabled="
                    isRunning ||
                    selectedTokens.length === 0 ||
                    !isWeirdTowerActivityOpen
                  "
                >
                  一键领取怪异塔免费道具
                </n-button>
              </n-space>
            </n-tab-pane>
            <n-tab-pane name="resource" tab="资源">
              <n-space>
                <n-button
                  size="small"
                  @click="openHelperModal('box')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  批量开箱
                </n-button>
                <n-button
                  size="small"
                  @click="openHelperModal('pointsBox')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  按积分开箱
                </n-button>
                <n-button
                  size="small"
                  @click="runImmediate('batchClaimBoxPointReward')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  领取宝箱积分
                </n-button>
                <n-button
                  size="small"
                  @click="openHelperModal('fish')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  批量钓鱼
                </n-button>
                <n-button
                  size="small"
                  @click="openHelperModal('recruit')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  批量招募
                </n-button>
                <n-button
                  size="small"
                  @click="openRedeemCodeModal"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键使用兑换码
                </n-button>
                <n-button
                  size="small"
                  @click="runImmediate('batchHeroUpgrade')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键英雄升星
                </n-button>
                <n-button
                  size="small"
                  @click="runImmediate('batchBookUpgrade')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键图鉴升星
                </n-button>
                <n-button
                  size="small"
                  @click="runImmediate('batchClaimStarRewards')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键领取图鉴奖励
                </n-button>
                <n-button
                  size="small"
                  @click="runImmediate('legion_storebuygoods')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键购买四圣碎片
                </n-button>
                <n-button
                  size="small"
                  @click="runImmediate('legionStoreBuySkinCoins')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键购买俱乐部5皮肤币
                </n-button>
              </n-space>
            </n-tab-pane>
            <n-tab-pane name="legacy" tab="功法">
              <n-space>
                <n-button
                  size="small"
                  @click="runImmediate('batchLegacyClaim')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  批量功法残卷领取
                </n-button>
                <n-button
                  size="small"
                  @click="showLegacyGiftModal = true"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  批量功法残卷赠送
                </n-button>
              </n-space>
            </n-tab-pane>
            <n-tab-pane name="periodic" tab="周期奖励">
              <n-space>
                <n-button
                  size="small"
                  @click="runImmediate('batchClaimWeeklyRewards')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  领取周常奖励
                </n-button>
                <n-button
                  size="small"
                  @click="runImmediate('batchClaimActivityRewards')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  领取活动奖励
                </n-button>
                <n-button
                  size="small"
                  @click="runImmediate('batchCheckMonthlyProgress')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  检查月度进度
                </n-button>
              </n-space>
            </n-tab-pane>
            <n-tab-pane name="monthly" tab="月度">
              <n-space>
                <n-button
                  size="small"
                  @click="runImmediate('batchTopUpFish')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键钓鱼补齐
                </n-button>
                <n-button
                  size="small"
                  @click="runImmediate('batchTopUpArena')"
                  :disabled="
                    isRunning ||
                    selectedTokens.length === 0 ||
                    !isarenaActivityOpen
                  "
                >
                  一键竞技场补齐
                </n-button>
                <n-button
                  size="small"
                  @click="openWarGuessModal"
                  :disabled="
                    isRunning ||
                    selectedTokens.length === 0 ||
                    !isWarGuessActivityOpen
                  "
                  :title="isWarGuessActivityOpen ? '' : warGuessActivityTip"
                >
                  月赛助威
                </n-button>
              </n-space>
            </n-tab-pane>
          </n-tabs>
        </n-card>
      </div>

      <!-- Right Column - Execution Log -->
      <div class="right-column">
        <n-card class="log-card">
          <template #header>
            <div class="custom-card-header">
              <div class="card-title">
                {{
                  currentRunningTokenName
                    ? `正在执行: ${currentRunningTokenName}`
                    : "执行日志"
                }}
                <span
                  style="margin-left: 12px; font-size: 12px; color: #86909c"
                >
                  {{ logs.length }}/{{ batchSettings.maxLogEntries || 1000 }}
                </span>
              </div>
              <div class="log-header-controls">
                <n-checkbox v-model:checked="autoScrollLog" size="small">
                  自动滚动
                </n-checkbox>
                <n-checkbox v-model:checked="filterErrorsOnly" size="small">
                  只看错误
                </n-checkbox>
                <n-tag v-if="errorCount > 0" type="error" size="small">
                  {{ errorCount }} 个错误
                </n-tag>
                <n-button size="small" @click="clearLogs"> 清空日志 </n-button>
                <n-button size="small" @click="copyLogs"> 复制日志 </n-button>
              </div>
            </div>
          </template>
          <n-progress
            type="line"
            :percentage="currentProgress"
            indicator-placement="inside"
            processing
          />
          <div class="log-container" ref="logContainer">
            <div
              v-for="(log, logIndex) in filteredLogs"
              :key="logIndex"
              class="log-item"
              :class="log.type"
            >
              <span class="time">{{ log.time }}</span>
              <span class="message">{{ log.message }}</span>
            </div>
          </div>
        </n-card>
      </div>
    </div>

    <!-- Settings Modal -->
    <n-modal
      v-model:show="showSettingsModal"
      preset="card"
      :title="`任务设置 - ${currentSettingsTokenName}`"
      style="width: 90%; max-width: 400px"
    >
      <div class="settings-content">
        <div class="settings-grid">
          <div class="setting-item">
            <label class="setting-label">竞技场阵容</label>
            <n-select
              v-model:value="currentSettings.arenaFormation"
              :options="formationOptions"
              size="small"
            />
          </div>
          <div class="setting-item">
            <label class="setting-label">爬塔阵容</label>
            <n-select
              v-model:value="currentSettings.towerFormation"
              :options="formationOptions"
              size="small"
            />
          </div>
          <div class="setting-item">
            <label class="setting-label">BOSS阵容</label>
            <n-select
              v-model:value="currentSettings.bossFormation"
              :options="formationOptions"
              size="small"
            />
          </div>
          <div class="setting-item">
            <label class="setting-label">BOSS次数</label>
            <n-select
              v-model:value="currentSettings.bossTimes"
              :options="bossTimesOptions"
              size="small"
            />
          </div>
          <div class="setting-switches">
            <div class="switch-row">
              <span class="switch-label">领罐子</span
              ><n-switch v-model:value="currentSettings.claimBottle" />
            </div>
            <div class="switch-row">
              <span class="switch-label">领挂机</span
              ><n-switch v-model:value="currentSettings.claimHangUp" />
            </div>
            <div class="switch-row">
              <span class="switch-label">竞技场</span
              ><n-switch v-model:value="currentSettings.arenaEnable" />
            </div>
            <div class="switch-row">
              <span class="switch-label">盐山自动竞猜</span>
              <n-switch
                v-model:value="currentSettings.apexGuessEnable"
                aria-label="盐山自动竞猜"
              />
            </div>
            <div class="switch-row">
              <span class="switch-label">盐山自动助威（用完鼓槌）</span>
              <n-switch
                v-model:value="currentSettings.apexVoteEnable"
                aria-label="盐山自动助威"
              />
            </div>
            <div class="switch-row">
              <span class="switch-label">开宝箱</span
              ><n-switch v-model:value="currentSettings.openBox" />
            </div>
            <div class="switch-row">
              <span class="switch-label">领取邮件奖励</span
              ><n-switch v-model:value="currentSettings.claimEmail" />
            </div>
            <div class="switch-row">
              <span class="switch-label">黑市购买物品</span
              ><n-switch v-model:value="currentSettings.blackMarketPurchase" />
            </div>
            <div class="switch-row">
              <span class="switch-label">付费招募</span
              ><n-switch v-model:value="currentSettings.payRecruit" />
            </div>
            <div class="switch-row">
              <span class="switch-label">篝火营地挑战与领奖</span>
              <n-switch v-model:value="currentSettings.campEnable" />
            </div>
            <CampSettingsFields
              v-if="currentSettings.campEnable"
              :settings="currentSettings"
              @update:settings="Object.assign(currentSettings, $event)"
            />
          </div>
        </div>
        <div class="modal-actions" style="margin-top: 20px; text-align: right">
          <n-button type="primary" @click="saveSettings">保存设置</n-button>
        </div>
      </div>
    </n-modal>

    <!-- Task Template Modal -->
    <n-modal
      v-model:show="showTaskTemplateModal"
      preset="card"
      :title="currentTemplateId ? '编辑任务模板' : '任务模板设置'"
      style="width: 90%; max-width: 400px"
    >
      <div class="settings-content">
        <div class="settings-grid">
          <div class="setting-item">
            <label class="setting-label">模板名称</label>
            <n-input
              v-model:value="currentTemplateName"
              placeholder="请输入模板名称"
              size="small"
            />
          </div>
          <div class="setting-item">
            <label class="setting-label">竞技场阵容</label>
            <n-select
              v-model:value="currentTemplate.arenaFormation"
              :options="formationOptions"
              size="small"
            />
          </div>
          <div class="setting-item">
            <label class="setting-label">爬塔阵容</label>
            <n-select
              v-model:value="currentTemplate.towerFormation"
              :options="formationOptions"
              size="small"
            />
          </div>
          <div class="setting-item">
            <label class="setting-label">BOSS阵容</label>
            <n-select
              v-model:value="currentTemplate.bossFormation"
              :options="formationOptions"
              size="small"
            />
          </div>
          <div class="setting-item">
            <label class="setting-label">BOSS次数</label>
            <n-select
              v-model:value="currentTemplate.bossTimes"
              :options="bossTimesOptions"
              size="small"
            />
          </div>
          <div class="setting-switches">
            <div class="switch-row">
              <span class="switch-label">领罐子</span
              ><n-switch v-model:value="currentTemplate.claimBottle" />
            </div>
            <div class="switch-row">
              <span class="switch-label">领挂机</span
              ><n-switch v-model:value="currentTemplate.claimHangUp" />
            </div>
            <div class="switch-row">
              <span class="switch-label">竞技场</span
              ><n-switch v-model:value="currentTemplate.arenaEnable" />
            </div>
            <div class="switch-row">
              <span class="switch-label">盐山自动竞猜</span>
              <n-switch
                v-model:value="currentTemplate.apexGuessEnable"
                aria-label="盐山自动竞猜"
              />
            </div>
            <div class="switch-row">
              <span class="switch-label">盐山自动助威（用完鼓槌）</span>
              <n-switch
                v-model:value="currentTemplate.apexVoteEnable"
                aria-label="盐山自动助威"
              />
            </div>
            <div class="switch-row">
              <span class="switch-label">开宝箱</span
              ><n-switch v-model:value="currentTemplate.openBox" />
            </div>
            <div class="switch-row">
              <span class="switch-label">领取邮件奖励</span
              ><n-switch v-model:value="currentTemplate.claimEmail" />
            </div>
            <div class="switch-row">
              <span class="switch-label">黑市购买物品</span
              ><n-switch v-model:value="currentTemplate.blackMarketPurchase" />
            </div>
            <div class="switch-row">
              <span class="switch-label">付费招募</span
              ><n-switch v-model:value="currentTemplate.payRecruit" />
            </div>
            <div class="switch-row">
              <span class="switch-label">篝火营地挑战与领奖</span>
              <n-switch v-model:value="currentTemplate.campEnable" />
            </div>
            <CampSettingsFields
              v-if="currentTemplate.campEnable"
              :settings="currentTemplate"
              @update:settings="Object.assign(currentTemplate, $event)"
            />
          </div>
        </div>
        <div class="modal-actions" style="margin-top: 20px; text-align: right">
          <n-button
            @click="showTaskTemplateModal = false"
            style="margin-right: 12px"
            >取消</n-button
          >
          <n-button @click="saveTaskTemplate" type="primary">保存模板</n-button>
        </div>
      </div>
    </n-modal>

    <!-- Apply Template Modal -->
    <n-modal
      v-model:show="showApplyTemplateModal"
      preset="card"
      title="应用任务模板"
      style="width: 90%; max-width: 600px"
    >
      <div class="settings-content">
        <div class="settings-grid">
          <div class="setting-item">
            <label class="setting-label">选择模板</label>
            <n-select
              v-model:value="selectedTemplateId"
              :options="taskTemplates"
              label-field="name"
              value-field="id"
              placeholder="请选择要应用的模板"
              size="small"
              style="width: 100%"
            />
          </div>
          <div class="setting-item">
            <label class="setting-label">选择账号</label>

            <!-- 分组快速选择 -->
            <div
              style="
                margin-bottom: 12px;
                border-bottom: 1px solid #eee;
                padding-bottom: 8px;
              "
            >
              <div style="font-size: 12px; color: #86909c; margin-bottom: 8px">
                快速选择分组：
              </div>
              <div style="display: flex; gap: 6px; flex-wrap: wrap">
                <n-button
                  v-for="group in tokenGroups"
                  :key="group.id"
                  size="small"
                  @click="
                    () => {
                      const groupTokenIds = getValidGroupTokenIds(group.id);
                      groupTokenIds.forEach((id) => {
                        if (!selectedTokensForApply.includes(id)) {
                          selectedTokensForApply.push(id);
                        }
                      });
                    }
                  "
                  :style="{
                    borderColor: group.color,
                    color: group.color,
                  }"
                  ghost
                >
                  {{ group.name }}
                </n-button>
                <div
                  v-if="tokenGroups.length === 0"
                  style="font-size: 12px; color: #ccc"
                >
                  暂无分组
                </div>
              </div>
            </div>

            <n-checkbox
              :checked="isAllSelectedForApply"
              :indeterminate="isIndeterminateForApply"
              @update:checked="handleSelectAllForApply"
            >
              全选
            </n-checkbox>
            <n-checkbox-group
              v-model:value="selectedTokensForApply"
              style="margin-top: 8px"
            >
              <n-grid cols="1 530:2" :x-gap="12" :y-gap="8">
                <n-grid-item
                  v-for="gameToken in sortedTokens"
                  :key="gameToken.id"
                >
                  <n-checkbox :value="gameToken.id">{{
                    roleLabel(gameToken)
                  }}</n-checkbox>
                </n-grid-item>
              </n-grid>
            </n-checkbox-group>
          </div>
        </div>
        <div class="modal-actions" style="margin-top: 20px; text-align: right">
          <n-button @click="showApplyTemplateModal = false">取消</n-button>
          <n-button
            @click="reviewTemplate"
            type="success"
            :disabled="
              !selectedTemplateId || selectedTokensForApply.length === 0
            "
            >应用模板</n-button
          >
        </div>
      </div>
    </n-modal>

    <!-- Template Manager Modal -->
    <n-modal
      v-model:show="showTemplateManagerModal"
      preset="card"
      title="任务模板管理"
      style="width: 90%; max-width: 800px"
    >
      <div class="settings-content">
        <div
          class="modal-header-actions"
          style="
            margin-bottom: 16px;
            display: flex;
            justify-content: space-between;
            align-items: center;
          "
        >
          <div>
            <n-button type="primary" @click="openNewTemplateModal"
              >新增模板</n-button
            >
            <n-button
              @click="openApplyTemplateModal"
              type="success"
              style="margin-left: 8px"
              >应用模板</n-button
            >
            <n-button
              @click="openAccountTemplateModal"
              type="info"
              style="margin-left: 8px"
              >查看账号模板引用</n-button
            >
          </div>
          <n-input placeholder="搜索模板" size="small" style="width: 200px" />
        </div>

        <!-- Template List -->
        <div
          class="template-list"
          style="max-height: 400px; overflow-y: auto; margin-bottom: 16px"
        >
          <n-card
            v-for="template in filteredTaskTemplates"
            :key="template.id"
            size="small"
            style="margin-bottom: 12px"
          >
            <div
              style="
                display: flex;
                justify-content: space-between;
                align-items: center;
              "
            >
              <div>
                <h4 style="margin: 0; margin-bottom: 8px">
                  {{ template.name }}
                </h4>
                <div style="font-size: 12px; color: #86909c">
                  创建时间: {{ new Date(template.createdAt).toLocaleString() }}
                  <span v-if="template.updatedAt"
                    >, 更新时间:
                    {{ new Date(template.updatedAt).toLocaleString() }}</span
                  >
                </div>
              </div>
              <div style="display: flex; gap: 8px">
                <n-button size="small" @click="openEditTemplateModal(template)"
                  >编辑</n-button
                >
                <n-button
                  size="small"
                  type="error"
                  @click="deleteTaskTemplate(template.id)"
                  >删除</n-button
                >
              </div>
            </div>
          </n-card>
          <div
            v-if="filteredTaskTemplates.length === 0"
            style="text-align: center; padding: 24px; color: #86909c"
          >
            暂无模板
          </div>
        </div>

        <!-- Actions -->
        <div class="modal-actions" style="margin-top: 20px; text-align: right">
          <n-button @click="showTemplateManagerModal = false">关闭</n-button>
        </div>
      </div>
    </n-modal>

    <!-- Account Template References Modal -->
    <n-modal
      v-model:show="showAccountTemplateModal"
      preset="card"
      title="账号模板引用查看"
      style="width: 90%; max-width: 800px"
    >
      <div class="settings-content">
        <div
          class="modal-header-actions"
          style="
            margin-bottom: 16px;
            display: flex;
            justify-content: space-between;
            align-items: center;
          "
        >
          <div>
            <span>共 {{ filteredAccountTemplates.length }} 个账号</span>
          </div>
          <div style="display: flex; gap: 8px; align-items: center">
            <label style="font-size: 12px; color: #86909c">按模板筛选:</label>
            <n-select
              v-model:value="selectedTemplateForFilter"
              :options="taskTemplates"
              label-field="name"
              value-field="id"
              placeholder="全部模板"
              size="small"
              @update:value="filterAccountTemplates"
              style="width: 180px"
            />
          </div>
        </div>

        <!-- Account Template List -->
        <div
          class="account-template-list"
          style="max-height: 400px; overflow-y: auto; margin-bottom: 16px"
        >
          <n-card
            v-for="item in filteredAccountTemplates"
            :key="item.tokenId"
            size="small"
            style="margin-bottom: 12px"
          >
            <div
              style="
                display: flex;
                justify-content: space-between;
                align-items: center;
              "
            >
              <div>
                <h4 style="margin: 0; margin-bottom: 4px">
                  {{ item.tokenName }}
                </h4>
              </div>
              <div>
                <n-tag
                  :type="item.templateId ? 'success' : 'default'"
                  size="small"
                >
                  {{ item.templateName }}
                </n-tag>
              </div>
            </div>
          </n-card>
          <div
            v-if="filteredAccountTemplates.length === 0"
            style="text-align: center; padding: 24px; color: #86909c"
          >
            暂无账号数据
          </div>
        </div>

        <!-- Actions -->
        <div class="modal-actions" style="margin-top: 20px; text-align: right">
          <n-button @click="showAccountTemplateModal = false">关闭</n-button>
        </div>
      </div>
    </n-modal>

    <!-- Legacy Gift Modal -->
    <n-modal
      v-model:show="showLegacyGiftModal"
      preset="card"
      title="批量功法残卷赠送"
      style="width: 90%; max-width: 600px"
    >
      <div class="settings-content">
        <div class="settings-grid">
          <!-- 接收者ID输入 -->
          <div class="setting-item">
            <label class="setting-label">接收者ID</label>
            <n-space>
              <n-input-number
                v-model:value="recipientIdInput"
                placeholder="ID"
                :show-button="false"
                @update:value="clearRecipientError"
                style="width: 180px"
              />
              <n-input
                v-model:value="securityPassword"
                placeholder="请输入安全密码"
                type="password"
                @input="clearRecipientError"
                style="width: 180px"
              />
              <n-button
                type="primary"
                @click="queryRecipientInfo"
                :disabled="
                  !recipientIdInput || isQueryingRecipient || !securityPassword
                "
              >
                查询
              </n-button>
            </n-space>
            <n-text
              v-if="recipientIdError"
              type="error"
              style="margin-top: 5px; display: block"
            >
              {{ recipientIdError }}
            </n-text>
          </div>

          <!-- 接收者信息展示 -->
          <div class="setting-item" v-if="recipientInfo">
            <label class="setting-label">接收者信息</label>
            <div
              class="recipient-info"
              style="
                background: #f7f8fa;
                padding: 16px;
                border-radius: 8px;
                border: 1px solid #e5e7eb;
                display: flex;
                align-items: flex-start;
                gap: 16px;
                transition: all 0.3s ease;
              "
            >
              <!-- 头像部分 -->
              <div
                class="avatar-container"
                style="
                  position: relative;
                  width: 80px;
                  height: 80px;
                  border-radius: 50%;
                  overflow: hidden;
                  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
                  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
                  display: flex;
                  align-items: center;
                  justify-content: center;
                  transition: all 0.3s ease;
                "
              >
                <img
                  v-if="recipientInfo.avatarUrl && !avatarLoadError"
                  :src="recipientInfo.avatarUrl"
                  alt="角色头像"
                  style="
                    width: 100%;
                    height: 100%;
                    object-fit: cover;
                    transition: all 0.3s ease;
                  "
                  @error="handleAvatarError"
                  @load="handleAvatarLoad"
                />
                <!-- 头像加载失败或未设置时的 fallback -->
                <div
                  v-else
                  class="avatar-fallback"
                  style="
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    width: 100%;
                    height: 100%;
                    color: white;
                    font-size: 24px;
                    font-weight: bold;
                    text-shadow: 0 2px 4px rgba(0, 0, 0, 0.3);
                  "
                >
                  {{ (recipientInfo.name || "未知角色")[0] || "?" }}
                </div>
                <!-- 加载指示器 -->
                <div
                  v-if="isAvatarLoading"
                  class="avatar-loading"
                  style="
                    position: absolute;
                    top: 0;
                    left: 0;
                    width: 100%;
                    height: 100%;
                    background: rgba(0, 0, 0, 0.5);
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    border-radius: 50%;
                  "
                >
                  <div
                    class="loading-spinner"
                    style="
                      width: 30px;
                      height: 30px;
                      border: 3px solid rgba(255, 255, 255, 0.3);
                      border-top: 3px solid white;
                      border-radius: 50%;
                      animation: spin 1s linear infinite;
                    "
                  ></div>
                </div>
              </div>

              <!-- 角色信息部分 -->
              <div class="role-info" style="flex: 1; min-width: 0">
                <div
                  style="
                    margin-bottom: 12px;
                    font-size: 18px;
                    font-weight: bold;
                    color: #1d2129;
                    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.1);
                  "
                >
                  {{ recipientInfo.name || "未知角色" }}
                </div>
                <div
                  class="role-info-grid"
                  style="
                    display: grid;
                    grid-template-columns: 1fr 1fr;
                    gap: 12px;
                  "
                >
                  <div class="info-item">
                    <div
                      class="info-label"
                      style="
                        font-size: 12px;
                        color: #86909c;
                        margin-bottom: 2px;
                      "
                    >
                      角色ID
                    </div>
                    <div
                      class="info-value"
                      style="font-size: 14px; font-weight: 500; color: #1d2129"
                    >
                      {{ recipientInfo.roleId }}
                    </div>
                  </div>
                  <div class="info-item">
                    <div
                      class="info-label"
                      style="
                        font-size: 12px;
                        color: #86909c;
                        margin-bottom: 2px;
                      "
                    >
                      服务器
                    </div>
                    <div
                      class="info-value"
                      style="font-size: 14px; font-weight: 500; color: #1d2129"
                    >
                      {{ recipientInfo.serverName }}
                    </div>
                  </div>
                  <div class="info-item">
                    <div
                      class="info-label"
                      style="
                        font-size: 12px;
                        color: #86909c;
                        margin-bottom: 2px;
                      "
                    >
                      战力
                    </div>
                    <div
                      class="info-value"
                      style="font-size: 16px; font-weight: 600; color: #667eea"
                    >
                      {{ recipientInfo.power }} {{ recipientInfo.powerUnit }}
                    </div>
                  </div>
                  <div class="info-item">
                    <div
                      class="info-label"
                      style="
                        font-size: 12px;
                        color: #86909c;
                        margin-bottom: 2px;
                      "
                    >
                      军团
                    </div>
                    <div
                      class="info-value"
                      style="font-size: 14px; font-weight: 500; color: #1d2129"
                    >
                      {{ recipientInfo.legionName || "无" }}
                    </div>
                  </div>
                  <div class="info-item" style="grid-column: 1 / -1">
                    <div
                      class="info-label"
                      style="
                        font-size: 12px;
                        color: #86909c;
                        margin-bottom: 2px;
                      "
                    >
                      军团ID
                    </div>
                    <div
                      class="info-value"
                      style="font-size: 14px; font-weight: 500; color: #1d2129"
                    >
                      {{ recipientInfo.legionId || "无" }}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- 赠送数量 -->
          <div class="setting-item">
            <label class="setting-label">赠送数量</label>
            <n-input-number
              v-model:value="giftQuantity"
              :min="1"
              :max="1000"
              :step="1"
              placeholder="请输入赠送数量"
            />
          </div>
        </div>

        <!-- 操作按钮 -->
        <div class="modal-actions" style="margin-top: 20px; text-align: right">
          <n-button
            @click="showLegacyGiftModal = false"
            style="margin-right: 12px"
            >取消</n-button
          >
          <n-button
            type="primary"
            @click="confirmLegacyGift"
            :disabled="!recipientIdInput || !recipientInfo"
          >
            开始赠送
          </n-button>
        </div>
      </div>
    </n-modal>

    <!-- Helper Modal (开箱/钓鱼/招募/按积分开箱) -->
    <n-modal
      v-model:show="showHelperModal"
      preset="card"
      :title="helperModalTitle"
      style="width: 90%; max-width: 400px"
    >
      <div class="settings-content">
        <div class="settings-grid">
          <div class="setting-item" v-if="helperType === 'box'">
            <label class="setting-label">宝箱类型</label>
            <n-select
              v-model:value="helperSettings.boxType"
              :options="boxTypeOptions"
              size="small"
            />
          </div>
          <div class="setting-item" v-if="helperType === 'fish'">
            <label class="setting-label">鱼竿类型</label>
            <n-select
              v-model:value="helperSettings.fishType"
              :options="fishTypeOptions"
              size="small"
            />
          </div>
          <div class="setting-item" v-if="helperType === 'pointsBox'">
            <label class="setting-label">目标积分</label>
            <n-input-number
              v-model:value="helperSettings.targetPoints"
              :min="1"
              :max="1000000"
              :step="100"
              size="small"
              style="width: 100%"
            />
          </div>
          <n-alert
            v-if="helperType === 'pointsBox'"
            type="info"
            style="margin-bottom: 12px"
          >
            开箱优先级: 木质宝箱(保留200个) → 青铜宝箱 → 黄金宝箱 → 铂金宝箱<br />
            积分: 木质=1分, 青铜=10分, 黄金=20分, 铂金=50分
          </n-alert>
          <div class="setting-item" v-if="helperType !== 'pointsBox'">
            <label class="setting-label">消耗数量（10的倍数）</label>
            <n-input-number
              v-model:value="helperSettings.count"
              :min="10"
              :max="10000"
              :step="10"
              size="small"
            />
          </div>
        </div>
        <div class="modal-actions" style="margin-top: 20px; text-align: right">
          <n-button @click="showHelperModal = false" style="margin-right: 12px"
            >取消</n-button
          >
          <n-button type="primary" @click="executeHelper">开始执行</n-button>
        </div>
      </div>
    </n-modal>

    <!-- Redeem Code Modal -->
    <n-modal
      v-model:show="showRedeemCodeModal"
      preset="card"
      title="一键使用兑换码"
      style="width: 90%; max-width: 560px"
    >
      <div class="settings-content">
        <n-alert type="info" show-icon style="margin-bottom: 12px">
          每行填写一个兑换码，也支持用空格、逗号或分号分隔。执行时会先读取角色已兑换记录，已使用的兑换码会自动跳过。
        </n-alert>
        <div class="settings-grid">
          <div class="setting-item">
            <label class="setting-label">兑换码列表</label>
            <n-input
              v-model:value="batchDraft.cdkCodes"
              type="textarea"
              placeholder="例如：&#10;vip666&#10;VIP666&#10;happy666"
              :autosize="{ minRows: 7, maxRows: 14 }"
            />
          </div>
          <div class="setting-item">
            <label class="setting-label">平台类型</label>
            <n-input
              v-model:value="batchDraft.cdkPlatformType"
              placeholder="默认 h5"
            />
          </div>
        </div>
        <div class="modal-actions" style="margin-top: 20px; text-align: right">
          <n-button
            @click="showRedeemCodeModal = false"
            style="margin-right: 12px"
          >
            取消
          </n-button>
          <n-button @click="saveRedeemCodeConfig" style="margin-right: 12px">
            保存配置
          </n-button>
          <n-button
            type="primary"
            @click="executeRedeemCodes"
            :disabled="!batchDraft.cdkCodes?.trim()"
          >
            开始兑换
          </n-button>
        </div>
      </div>
    </n-modal>

    <!-- Dream Buy Modal -->
    <n-modal
      v-model:show="showDreamBuyModal"
      preset="card"
      title="梦境商品购买配置"
      style="width: 90%; max-width: 600px"
    >
      <div class="settings-content">
        <div class="settings-grid">
          <n-alert type="info" show-icon style="margin-bottom: 12px">
            请勾选需要购买的商品。只会购买列表中存在的商品。
          </n-alert>

          <div style="display: flex; gap: 12px; margin-bottom: 12px">
            <n-button size="small" type="warning" @click="selectGoldItems">
              一键勾选金币商品
            </n-button>
            <n-button size="small" @click="selectAllItems"> 全选所有 </n-button>
            <n-button size="small" @click="clearAllItems"> 清空选择 </n-button>
          </div>

          <div
            v-for="(merchant, id) in merchantConfig"
            :key="id"
            style="margin-bottom: 16px"
          >
            <div style="font-weight: bold; margin-bottom: 8px">
              {{ merchant.name }}
            </div>
            <n-grid :cols="3" :x-gap="12" :y-gap="8">
              <n-grid-item
                v-for="(item, itemIndex) in merchant.items"
                :key="itemIndex"
              >
                <n-checkbox
                  :value="`${id}-${itemIndex}`"
                  :checked="dreamBuyList.includes(`${id}-${itemIndex}`)"
                  @update:checked="
                    (checked) => toggleDreamItem(`${id}-${itemIndex}`, checked)
                  "
                >
                  {{ item }}
                </n-checkbox>
              </n-grid-item>
            </n-grid>
          </div>
        </div>
        <div class="modal-actions" style="margin-top: 20px; text-align: right">
          <n-button
            @click="showDreamBuyModal = false"
            style="margin-right: 12px"
            >取消</n-button
          >
          <n-button type="primary" @click="saveDreamBuyConfig"
            >保存配置</n-button
          >
        </div>
      </div>
    </n-modal>

    <!-- Black Market Purchase Modal -->
    <n-modal
      v-model:show="showBlackMarketPurchaseModal"
      preset="card"
      title="黑市采购清单配置"
      style="width: 90%; max-width: 760px"
    >
      <div class="settings-content">
        <n-alert type="info" show-icon style="margin-bottom: 12px">
          这里保存的是要下发到游戏服务器的黑市采购清单。每条填写 `itemId`
          和折扣，折扣范围
          1-10；保存后需手动执行“一键配置黑市清单”才会真正写入服务器。
        </n-alert>

        <div style="display: flex; gap: 12px; margin-bottom: 12px">
          <n-button
            size="small"
            type="primary"
            @click="addBlackMarketPurchaseItem"
          >
            新增条目
          </n-button>
          <n-button size="small" @click="resetBlackMarketPurchaseList">
            恢复默认
          </n-button>
        </div>

        <n-alert type="warning" show-icon style="margin-bottom: 12px">
          优先从下拉框选择常用物品，系统会自动填入
          `itemId`、备注和推荐折扣；如果下拉里没有，再手动填写 `itemId`。
        </n-alert>

        <div
          v-for="(item, itemIndex) in blackMarketPurchaseList"
          :key="`${itemIndex}-${item.itemId ?? 'new'}`"
          style="
            display: grid;
            grid-template-columns: 220px 120px 120px 1fr 96px;
            gap: 12px;
            align-items: center;
            margin-bottom: 12px;
          "
        >
          <n-select
            :value="item.itemId"
            :options="blackMarketItemOptions"
            placeholder="选择常用物品"
            clearable
            filterable
            @update:value="
              (value) => applyBlackMarketCatalogItem(itemIndex, value)
            "
          />
          <n-input-number
            v-model:value="item.itemId"
            placeholder="itemId"
            :min="1"
            :show-button="false"
          />
          <n-input-number
            v-model:value="item.discount"
            placeholder="折扣"
            :min="1"
            :max="10"
          />
          <n-input v-model:value="item.note" placeholder="备注（可选）" />
          <n-button
            type="error"
            secondary
            @click="removeBlackMarketPurchaseItem(itemIndex)"
          >
            删除
          </n-button>
        </div>

        <div class="modal-actions" style="margin-top: 20px; text-align: right">
          <n-button
            @click="showBlackMarketPurchaseModal = false"
            style="margin-right: 12px"
          >
            取消
          </n-button>
          <n-button type="primary" @click="saveBlackMarketPurchaseConfig">
            保存配置
          </n-button>
        </div>
      </div>
    </n-modal>

    <!-- Tasks List Modal -->
    <n-modal
      v-model:show="showTasksModal"
      preset="card"
      title="定时任务列表"
      style="width: 90%; max-width: 800px"
    >
      <div class="tasks-list" style="max-height: 600px; overflow-y: auto">
        <div
          v-for="task in scheduledTasks"
          :key="task.id"
          class="task-item"
          style="
            margin-bottom: 16px;
            padding: 12px;
            border: 1px solid #e5e7eb;
            border-radius: 8px;
          "
        >
          <div
            style="
              display: flex;
              justify-content: space-between;
              align-items: center;
              margin-bottom: 8px;
            "
          >
            <div style="font-weight: bold">{{ task.name }}</div>
            <n-switch
              :value="task.enabled"
              @update:value="toggleTaskEnabled(task.id, $event)"
            >
            </n-switch>
          </div>
          <div style="margin-bottom: 4px">
            <span style="color: #6b7280">运行类型：</span>
            <span>{{
              task.runType === "daily" ? "每天固定时间" : "Cron表达式"
            }}</span>
          </div>
          <div style="margin-bottom: 4px">
            <span style="color: #6b7280">运行时间：</span>
            <span>{{
              task.runType === "daily" ? task.runTime : task.cronExpression
            }}</span>
          </div>
          <div style="margin-bottom: 4px">
            <span style="color: #6b7280">下次执行：</span>
            <span
              :style="{
                fontWeight: 'bold',
                color: taskCountdowns[task.id]?.isNearExecution
                  ? '#ff4d4f'
                  : '#1677ff',
              }"
            >
              {{
                task.enabled
                  ? taskCountdowns[task.id]?.formatted || "计算中..."
                  : "已禁用"
              }}
            </span>
          </div>
          <div style="margin-bottom: 4px">
            <span style="color: #6b7280">选中账号：</span>
            <span>{{ task.selectedTokens.length }} 个</span>
          </div>
          <div style="margin-bottom: 8px">
            <span style="color: #6b7280">选中任务：</span>
            <span>{{ task.selectedTasks.length }} 个</span>
          </div>
          <div style="display: flex; gap: 8px">
            <n-button size="tiny" @click="editTask(task)"> 编辑 </n-button>
            <n-button size="tiny" type="error" @click="deleteTask(task.id)">
              删除
            </n-button>
            <n-button
              size="tiny"
              type="info"
              secondary
              :loading="executingTaskIds.includes(task.id)"
              @click="manualExecuteTask(task)"
            >
              立即执行
            </n-button>
          </div>
        </div>
        <div
          v-if="scheduledTasks.length === 0"
          style="text-align: center; padding: 24px; color: #6b7280"
        >
          暂无定时任务
        </div>
      </div>
    </n-modal>

    <!-- Task Modal -->
    <n-modal
      v-model:show="showTaskModal"
      preset="card"
      :title="editingTask ? '编辑定时任务' : '新增定时任务'"
      style="width: 90%; max-width: 600px"
    >
      <div class="settings-content">
        <div class="settings-grid">
          <div class="setting-item">
            <label class="setting-label">任务名称</label>
            <n-input
              v-model:value="taskForm.name"
              placeholder="请输入任务名称"
            />
          </div>
          <div class="setting-item">
            <label class="setting-label">运行类型</label>
            <n-radio-group
              v-model:value="taskForm.runType"
              @update:value="resetRunType"
            >
              <n-radio value="daily">每天固定时间</n-radio>
              <n-radio value="cron">Cron表达式</n-radio>
            </n-radio-group>
          </div>
          <div class="setting-item" v-if="taskForm.runType === 'daily'">
            <label class="setting-label">运行时间</label>
            <n-time-picker v-model:value="taskForm.runTime" format="HH:mm" />
          </div>
          <div class="setting-item" v-if="taskForm.runType === 'cron'">
            <label class="setting-label">Cron表达式</label>
            <n-input
              v-model:value="taskForm.cronExpression"
              placeholder="请输入Cron表达式"
              @input="parseCronExpression"
            />

            <!-- Cron表达式解析结果 -->
            <div class="cron-parser" v-if="taskForm.cronExpression">
              <div v-if="cronValidation.valid" class="cron-validation success">
                <n-text type="success">✓ {{ cronValidation.message }}</n-text>
              </div>
              <div v-else class="cron-validation error">
                <n-text type="error">✗ {{ cronValidation.message }}</n-text>
              </div>

              <!-- 未来执行时间 -->
              <div
                v-if="cronValidation.valid && cronNextRuns.length > 0"
                class="cron-next-runs"
              >
                <h4>未来5次执行时间：</h4>
                <ul>
                  <li v-for="(run, runIndex) in cronNextRuns" :key="runIndex">
                    {{ run }}
                  </li>
                </ul>
              </div>
            </div>
          </div>
          <div class="setting-item">
            <div
              style="
                display: flex;
                justify-content: space-between;
                align-items: center;
                margin-bottom: 8px;
              "
            >
              <label class="setting-label">选择账号</label>
              <n-space size="small">
                <n-button size="small" @click="selectAllTokens">
                  全选
                </n-button>
                <n-button size="small" @click="deselectAllTokens">
                  全不选
                </n-button>
              </n-space>
            </div>

            <!-- 分组快速选择 (仅在定时任务中显示) -->
            <div style="margin-bottom: 12px">
              <div
                style="
                  display: flex;
                  justify-content: space-between;
                  align-items: center;
                  margin-bottom: 8px;
                "
              >
                <div style="font-size: 12px; color: #86909c">
                  快速选择分组：
                </div>
                <n-button
                  type="primary"
                  size="tiny"
                  text
                  @click="showGroupManageModal = true"
                >
                  管理分组
                </n-button>
              </div>
              <div
                v-if="tokenGroups.length === 0"
                style="font-size: 12px; color: #ccc"
              >
                暂无分组
              </div>
              <div style="display: flex; gap: 6px; flex-wrap: wrap">
                <n-button
                  v-for="group in tokenGroups"
                  :key="group.id"
                  size="small"
                  :type="
                    taskScheduleSelectedGroupIds.includes(group.id)
                      ? 'primary'
                      : 'default'
                  "
                  @click="
                    () => {
                      const index = taskScheduleSelectedGroupIds.indexOf(
                        group.id,
                      );
                      const groupTokenIds = getValidGroupTokenIds(group.id);

                      if (index > -1) {
                        // 取消选择该分组
                        taskScheduleSelectedGroupIds.splice(index, 1);
                        taskForm.selectedTokens =
                          taskForm.selectedTokens.filter(
                            (id) => !groupTokenIds.includes(id),
                          );
                      } else {
                        // 选择该分组
                        taskScheduleSelectedGroupIds.push(group.id);
                        groupTokenIds.forEach((id) => {
                          if (!taskForm.selectedTokens.includes(id)) {
                            taskForm.selectedTokens.push(id);
                          }
                        });
                      }
                    }
                  "
                  :style="{
                    borderColor: group.color,
                  }"
                >
                  {{ group.name }}
                </n-button>
              </div>
            </div>

            <n-checkbox-group v-model:value="taskForm.selectedTokens">
              <n-grid cols="1 530:2" :x-gap="12" :y-gap="8">
                <n-grid-item
                  v-for="gameToken in sortedTokens"
                  :key="gameToken.id"
                >
                  <n-checkbox :value="gameToken.id">{{
                    roleLabel(gameToken)
                  }}</n-checkbox>
                </n-grid-item>
              </n-grid>
            </n-checkbox-group>
          </div>
          <div class="setting-item">
            <div
              style="
                display: flex;
                justify-content: space-between;
                align-items: center;
                margin-bottom: 8px;
              "
            >
              <label class="setting-label">选择任务</label>
              <n-space size="small">
                <n-button size="small" @click="selectAllTasks"> 全选 </n-button>
                <n-button size="small" @click="deselectAllTasks">
                  全不选
                </n-button>
              </n-space>
            </div>

            <n-checkbox-group v-model:value="taskForm.selectedTasks">
              <n-tabs
                type="line"
                animated
                size="small"
                pane-style="padding-top: 12px;"
                default-value="daily"
              >
                <n-tab-pane
                  v-for="group in taskGroupDefinitions"
                  :key="group.name"
                  :name="group.name"
                  :tab="group.label"
                >
                  <n-grid cols="1 530:2" :x-gap="12" :y-gap="8">
                    <n-grid-item
                      v-for="task in groupedAvailableTasks[group.name]"
                      :key="task.value"
                    >
                      <n-checkbox :value="task.value">{{
                        task.label
                      }}</n-checkbox>
                    </n-grid-item>
                  </n-grid>
                </n-tab-pane>

                <n-tab-pane
                  v-if="
                    groupedAvailableTasks.other &&
                    groupedAvailableTasks.other.length > 0
                  "
                  name="other"
                  tab="其他"
                >
                  <n-grid cols="1 530:2" :x-gap="12" :y-gap="8">
                    <n-grid-item
                      v-for="task in groupedAvailableTasks.other"
                      :key="task.value"
                    >
                      <n-checkbox :value="task.value">{{
                        task.label
                      }}</n-checkbox>
                    </n-grid-item>
                  </n-grid>
                </n-tab-pane>
              </n-tabs>
            </n-checkbox-group>
          </div>
          <div
            v-if="taskForm.selectedTasks.includes('batchApplyLegion')"
            class="setting-item"
          >
            <label class="setting-label">目标俱乐部ID</label>
            <n-input-number
              v-model:value="taskForm.legionApplyTargetId"
              placeholder="请输入目标俱乐部ID"
              :min="1"
              clearable
            />
            <div style="font-size: 12px; color: #86909c">
              定时执行“批量申请俱乐部”时会对所有选中账号申请这个俱乐部。
            </div>
          </div>
        </div>
        <div class="modal-actions" style="margin-top: 20px; text-align: right">
          <n-button @click="showTaskModal = false" style="margin-right: 12px"
            >取消</n-button
          >
          <n-button type="primary" @click="saveTask">保存</n-button>
        </div>
      </div>
    </n-modal>

    <!-- Batch Settings Modal -->
    <n-modal
      v-model:show="showBatchSettingsModal"
      preset="card"
      title="任务设置"
      style="width: 90%; max-width: 700px"
    >
      <div class="settings-content">
        <n-grid cols="1 640:2" :x-gap="24">
          <!-- 左列：批量操作设置 -->
          <n-grid-item>
            <n-divider title-placement="left" style="margin: 1px 0 8px 0"
              >批量操作设置</n-divider
            >
            <div class="settings-grid">
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">开箱数量(10倍)</label>
                <n-input-number
                  v-model:value="batchDraft.boxCount"
                  :min="10"
                  :max="10000"
                  :step="10"
                  size="small"
                  style="width: 100px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">钓鱼数量(10倍)</label>
                <n-input-number
                  v-model:value="batchDraft.fishCount"
                  :min="10"
                  :max="10000"
                  :step="10"
                  size="small"
                  style="width: 100px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">招募数量(10倍)</label>
                <n-input-number
                  v-model:value="batchDraft.recruitCount"
                  :min="10"
                  :max="10000"
                  :step="10"
                  size="small"
                  style="width: 100px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">默认宝箱类型</label>
                <n-select
                  v-model:value="batchDraft.defaultBoxType"
                  :options="boxTypeOptions"
                  size="small"
                  style="width: 100px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">默认鱼竿类型</label>
                <n-select
                  v-model:value="batchDraft.defaultFishType"
                  :options="fishTypeOptions"
                  size="small"
                  style="width: 100px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">按积分开箱目标</label>
                <n-input-number
                  v-model:value="batchDraft.targetBoxPoints"
                  :min="1"
                  :max="1000000"
                  :step="100"
                  size="small"
                  style="width: 100px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">梦境商品购买配置</label>
                <n-button size="small" @click="openDreamBuyModal"
                  >点击配置</n-button
                >
              </div>
            </div>
            <n-divider title-placement="left" style="margin: 12px 0 8px 0"
              >功法赠送设置</n-divider
            >
            <div class="settings-grid">
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">接收者ID</label>
                <n-input-number
                  v-model:value="batchDraft.receiverId"
                  placeholder="ID"
                  size="small"
                  style="width: 100px"
                  :show-button="false"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">密码</label>
                <n-input
                  v-model:value="batchDraft.password"
                  type="password"
                  placeholder="密码"
                  size="small"
                  style="width: 100px"
                />
              </div>
            </div>
          </n-grid-item>
          <!-- 右列：延迟与连接设置 -->
          <n-grid-item>
            <n-divider title-placement="left" style="margin: 1px 0 8px 0"
              >延迟设置(ms)</n-divider
            >
            <div class="settings-grid">
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">命令延迟</label>
                <n-input-number
                  v-model:value="batchDraft.commandDelay"
                  :min="100"
                  :max="2000"
                  :step="100"
                  size="small"
                  style="width: 100px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">任务间延迟</label>
                <n-input-number
                  v-model:value="batchDraft.taskDelay"
                  :min="100"
                  :max="2000"
                  :step="100"
                  size="small"
                  style="width: 100px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">操作延迟</label>
                <n-input-number
                  v-model:value="batchDraft.actionDelay"
                  :min="100"
                  :max="2000"
                  :step="100"
                  size="small"
                  style="width: 100px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">战斗延迟</label>
                <n-input-number
                  v-model:value="batchDraft.battleDelay"
                  :min="100"
                  :max="2000"
                  :step="100"
                  size="small"
                  style="width: 100px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">刷新延迟</label>
                <n-input-number
                  v-model:value="batchDraft.refreshDelay"
                  :min="500"
                  :max="3000"
                  :step="100"
                  size="small"
                  style="width: 100px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">长延迟</label>
                <n-input-number
                  v-model:value="batchDraft.longDelay"
                  :min="1000"
                  :max="10000"
                  :step="500"
                  size="small"
                  style="width: 100px"
                />
              </div>
            </div>
            <n-divider title-placement="left" style="margin: 12px 0 8px 0"
              >连接设置</n-divider
            >
            <div class="settings-grid">
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">最大并发数</label>
                <n-input-number
                  v-model:value="batchDraft.maxActive"
                  :min="1"
                  :max="20"
                  :step="1"
                  size="small"
                  style="width: 100px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">连接超时(ms)</label>
                <n-input-number
                  v-model:value="batchDraft.connectionTimeout"
                  :min="1000"
                  :max="30000"
                  :step="1000"
                  size="small"
                  style="width: 100px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">重连等待(ms)</label>
                <n-input-number
                  v-model:value="batchDraft.reconnectDelay"
                  :min="100"
                  :max="5000"
                  :step="100"
                  size="small"
                  style="width: 100px"
                />
              </div>
            </div>
            <n-divider title-placement="left" style="margin: 12px 0 8px 0"
              >系统设置</n-divider
            >
            <div class="settings-grid">
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">列表每行数量</label>
                <n-input-number
                  v-model:value="batchDraft.tokenListColumns"
                  :min="1"
                  :max="10"
                  :step="1"
                  size="small"
                  style="width: 100px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">最大日志条目</label>
                <n-input-number
                  v-model:value="batchDraft.maxLogEntries"
                  :min="100"
                  :max="5000"
                  :step="100"
                  size="small"
                  style="width: 100px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">定时提醒刷新页面</label>
                <n-switch
                  v-model:value="batchDraft.enableRefresh"
                  aria-label="定时提醒刷新页面"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
                v-if="batchDraft.enableRefresh"
              >
                <label class="setting-label">提醒间隔（分钟）</label>
                <n-input-number
                  v-model:value="batchDraft.refreshInterval"
                  :min="10"
                  :max="1440"
                  :step="30"
                  size="small"
                  style="width: 100px"
                />
              </div>
            </div>
          </n-grid-item>
        </n-grid>
        <div class="modal-actions" style="margin-top: 20px; text-align: right">
          <n-button
            @click="showBatchSettingsModal = false"
            style="margin-right: 12px"
            >取消</n-button
          >
          <n-button type="primary" @click="saveBatchSettings(batchDraft)"
            >保存设置</n-button
          >
        </div>
      </div>
    </n-modal>

    <!-- War Guess Modal -->
    <n-modal
      v-model:show="showWarGuessModal"
      preset="card"
      title="月赛助威"
      style="width: 90%; max-width: 800px"
    >
      <div class="settings-content">
        <div class="settings-grid" style="display: block">
          <div
            style="
              margin-bottom: 16px;
              display: flex;
              align-items: center;
              gap: 12px;
            "
          >
            <span style="font-size: 16px">拍手器:</span>
            <n-input-number
              v-model:value="warGuessCoin"
              placeholder="拍手器"
              :min="1"
              :max="20"
              style="width: 120px"
            >
            </n-input-number>
            <n-button
              type="primary"
              @click="handleWarGuessCheer"
              :disabled="!selectedWarGuessLegionId || isRunning"
            >
              助威
            </n-button>
            <n-button @click="fetchWarGuessRank" :loading="warGuessLoading">
              刷新数据
            </n-button>
          </div>

          <n-data-table
            :columns="warGuessColumns"
            :data="warGuessList"
            :loading="warGuessLoading"
            :row-key="(row) => row.id"
            :checked-row-keys="
              selectedWarGuessLegionId ? [selectedWarGuessLegionId] : []
            "
            @update:checked-row-keys="
              (keys) => (selectedWarGuessLegionId = keys[0])
            "
            :row-props="warGuessRowProps"
            style="height: 400px; flex: 1"
            flex-height
          />
        </div>
        <div class="modal-actions" style="margin-top: 20px; text-align: right">
          <n-button @click="showWarGuessModal = false">关闭</n-button>
        </div>
      </div>
    </n-modal>

    <!-- Batch Apply Legion Modal -->
    <n-modal
      v-model:show="showApplyLegionModal"
      preset="card"
      title="批量申请俱乐部"
      style="width: 90%; max-width: 720px"
    >
      <div class="settings-content">
        <div class="settings-grid" style="display: block">
          <div
            style="
              margin-bottom: 16px;
              display: flex;
              align-items: center;
              gap: 12px;
              flex-wrap: wrap;
            "
          >
            <span style="font-size: 16px">俱乐部ID:</span>
            <n-input-number
              v-model:value="applyLegionTargetId"
              placeholder="请输入俱乐部ID"
              :min="1"
              clearable
              style="width: 180px"
            />
            <n-button
              @click="fetchApplyLegionTargetInfo"
              :loading="applyLegionLoading"
            >
              查询俱乐部
            </n-button>
            <n-button
              type="primary"
              @click="handleBatchApplyLegion"
              :disabled="!applyLegionPreview?.id || isRunning"
            >
              发起申请
            </n-button>
          </div>

          <div
            style="
              margin-bottom: 12px;
              padding: 12px;
              border-radius: 8px;
              background: #f8f9fa;
              border: 1px solid #e9ecef;
              color: #666;
            "
          >
            仅会对当前未加入俱乐部的账号发申请，已加入任意俱乐部的账号会自动跳过。
          </div>

          <n-alert
            v-if="applyLegionError"
            type="error"
            :show-icon="true"
            style="margin-bottom: 16px"
          >
            {{ applyLegionError }}
          </n-alert>

          <div
            v-if="applyLegionPreview"
            style="
              display: flex;
              gap: 16px;
              align-items: flex-start;
              padding: 16px;
              border: 1px solid #e5e7eb;
              border-radius: 10px;
              background: white;
            "
          >
            <img
              :src="applyLegionPreview.logo || ''"
              alt="俱乐部头像"
              style="
                width: 64px;
                height: 64px;
                border-radius: 50%;
                object-fit: cover;
                background: #f3f4f6;
                border: 1px solid #e5e7eb;
              "
            />
            <div style="flex: 1; min-width: 0">
              <div
                style="
                  display: flex;
                  justify-content: space-between;
                  gap: 12px;
                  flex-wrap: wrap;
                  margin-bottom: 8px;
                "
              >
                <div style="font-size: 18px; font-weight: 600">
                  {{ applyLegionPreview.name }}
                </div>
                <n-tag type="info">ID: {{ applyLegionPreview.id }}</n-tag>
              </div>
              <div
                style="display: flex; gap: 16px; flex-wrap: wrap; color: #666"
              >
                <span>等级: {{ applyLegionPreview.level || 0 }}</span>
                <span>成员数: {{ applyLegionPreview.memberCount || 0 }}</span>
                <span v-if="applyLegionPreview.chairmanName">
                  会长: {{ applyLegionPreview.chairmanName }}
                </span>
              </div>
              <div
                v-if="applyLegionPreview.notice"
                style="margin-top: 10px; color: #666; line-height: 1.5"
              >
                公告: {{ applyLegionPreview.notice }}
              </div>
            </div>
          </div>
        </div>
        <div class="modal-actions" style="margin-top: 20px; text-align: right">
          <n-button @click="showApplyLegionModal = false">关闭</n-button>
        </div>
      </div>
    </n-modal>

    <!-- Token Group Management Modal -->
    <n-modal
      v-model:show="showGroupManageModal"
      preset="card"
      title="分组管理"
      style="width: 90%; max-width: 800px"
    >
      <div class="settings-content">
        <!-- 创建新分组 -->
        <n-divider title-placement="left" style="margin: 0 0 16px 0">
          创建新分组
        </n-divider>
        <div style="margin-bottom: 24px">
          <div
            style="
              display: flex;
              gap: 12px;
              align-items: center;
              margin-bottom: 12px;
              flex-wrap: wrap;
            "
          >
            <n-input
              v-model:value="newGroupName"
              placeholder="输入分组名称"
              style="width: 200px"
              size="small"
            />
            <div style="display: flex; gap: 8px; align-items: center">
              <span style="font-size: 12px">选择颜色:</span>
              <div style="display: flex; gap: 6px">
                <div
                  v-for="slotColor in groupColors"
                  :key="slotColor"
                  :style="{
                    width: '24px',
                    height: '24px',
                    backgroundColor: slotColor,
                    borderRadius: '4px',
                    border:
                      newGroupColor === slotColor
                        ? '3px solid #000'
                        : '2px solid #ddd',
                    cursor: 'pointer',
                    transition: 'transform 0.2s',
                  }"
                  @click="newGroupColor = slotColor"
                  @mouseover="$event.target.style.transform = 'scale(1.1)'"
                  @mouseleave="$event.target.style.transform = 'scale(1)'"
                />
              </div>
            </div>
            <n-button type="primary" size="small" @click="createNewGroup">
              创建分组
            </n-button>
          </div>

          <!-- 选择包含的账号 -->
          <div
            style="
              background: #f9f9f9;
              padding: 12px;
              border-radius: 8px;
              border: 1px solid #eee;
            "
          >
            <div
              style="
                display: flex;
                justify-content: space-between;
                margin-bottom: 8px;
              "
            >
              <span style="font-size: 13px; font-weight: bold"
                >包含账号 ({{ newGroupSelectedTokens.length }})</span
              >
              <n-space size="small">
                <n-button size="tiny" @click="selectAllNewGroup">全选</n-button>
                <n-button size="tiny" @click="deselectAllNewGroup"
                  >全不选</n-button
                >
              </n-space>
            </div>
            <div style="max-height: 150px; overflow-y: auto">
              <n-checkbox-group v-model:value="newGroupSelectedTokens">
                <n-grid :cols="3" :x-gap="12" :y-gap="8">
                  <n-grid-item
                    v-for="gameToken in sortedTokens"
                    :key="gameToken.id"
                  >
                    <n-checkbox :value="gameToken.id">{{
                      roleLabel(gameToken)
                    }}</n-checkbox>
                  </n-grid-item>
                </n-grid>
              </n-checkbox-group>
            </div>
          </div>
        </div>

        <!-- 分组列表 -->
        <n-divider title-placement="left" style="margin: 0 0 16px 0">
          分组列表
        </n-divider>
        <div
          style="
            max-height: 500px;
            overflow-y: auto;
            border: 1px solid #e5e7eb;
            border-radius: 8px;
            padding: 12px;
          "
        >
          <div
            v-for="group in tokenGroups"
            :key="group.id"
            style="
              padding: 12px;
              border: 1px solid #e5e7eb;
              border-radius: 6px;
              margin-bottom: 12px;
              background: #fafafa;
            "
          >
            <div
              style="
                display: flex;
                justify-content: space-between;
                align-items: flex-start;
                gap: 12px;
              "
            >
              <div style="flex: 1">
                <!-- 编辑模式 -->
                <div
                  v-if="editingGroupId === group.id"
                  style="display: flex; gap: 8px"
                >
                  <n-input
                    v-model:value="editingGroupName"
                    placeholder="分组名称"
                    size="small"
                    style="width: 150px"
                  />
                  <div style="display: flex; gap: 6px; align-items: center">
                    <div
                      v-for="slotColor in groupColors"
                      :key="slotColor"
                      :style="{
                        width: '20px',
                        height: '20px',
                        backgroundColor: slotColor,
                        borderRadius: '4px',
                        border:
                          editingGroupColor === slotColor
                            ? '3px solid #000'
                            : '2px solid #ddd',
                        cursor: 'pointer',
                      }"
                      @click="editingGroupColor = slotColor"
                    />
                  </div>
                  <n-button
                    size="small"
                    type="primary"
                    @click="saveEditGroup"
                    style="width: 60px"
                  >
                    保存
                  </n-button>
                  <n-button
                    size="small"
                    @click="cancelEditGroup"
                    style="width: 60px"
                  >
                    取消
                  </n-button>
                </div>
                <!-- 显示模式 -->
                <div v-else>
                  <div
                    style="
                      display: flex;
                      align-items: center;
                      gap: 8px;
                      margin-bottom: 8px;
                    "
                  >
                    <div
                      :style="{
                        width: '16px',
                        height: '16px',
                        backgroundColor: group.color,
                        borderRadius: '3px',
                      }"
                    />
                    <span style="font-weight: 500; font-size: 14px">
                      {{ group.name }}
                    </span>
                    <n-tag size="small" type="info">
                      {{ getValidGroupTokenIds(group.id).length }} 个账号
                    </n-tag>
                  </div>
                  <div
                    style="
                      display: flex;
                      gap: 4px;
                      flex-wrap: wrap;
                      margin-bottom: 8px;
                    "
                  >
                    <div
                      v-for="tokenId in getValidGroupTokenIds(group.id)"
                      :key="tokenId"
                      style="
                        padding: 2px 8px;
                        background: white;
                        border: 1px solid #ddd;
                        border-radius: 4px;
                        font-size: 12px;
                        display: flex;
                        align-items: center;
                        gap: 4px;
                      "
                    >
                      {{ tokens.find((t) => t.id === tokenId)?.name }}
                      <n-button
                        size="tiny"
                        type="error"
                        text
                        @click="removeTokenFromSelectedGroup(group.id, tokenId)"
                      >
                        ×
                      </n-button>
                    </div>
                  </div>
                  <!-- 添加token到分组 -->
                  <div style="margin-bottom: 8px">
                    <n-select
                      placeholder="添加账号到分组"
                      size="small"
                      filterable
                      :options="
                        tokens
                          .filter(
                            (t) =>
                              !getValidGroupTokenIds(group.id).includes(t.id),
                          )
                          .map((t) => ({ label: t.name, value: t.id }))
                      "
                      @update:value="
                        (tokenId) => {
                          if (tokenId) {
                            addTokenToSelectedGroup(group.id, tokenId);
                          }
                        }
                      "
                    />
                  </div>
                </div>
              </div>

              <!-- 操作按钮 -->
              <div
                style="display: flex; gap: 8px"
                v-if="editingGroupId !== group.id"
              >
                <n-button size="small" @click="startEditGroup(group.id)">
                  编辑
                </n-button>
                <n-button
                  size="small"
                  type="error"
                  @click="deleteGroup(group.id)"
                >
                  删除
                </n-button>
              </div>
            </div>
          </div>

          <div
            v-if="tokenGroups.length === 0"
            style="text-align: center; padding: 24px; color: #86909c"
          >
            暂无分组，请创建一个新分组
          </div>
        </div>

        <!-- 关闭按钮 -->
        <div class="modal-actions" style="margin-top: 20px; text-align: right">
          <n-button @click="showGroupManageModal = false">关闭</n-button>
        </div>
      </div>
    </n-modal>
  </div>
</template>

<script setup>
import { Settings } from "@vicons/ionicons5";
import { useDialog, useMessage } from "naive-ui";
// Import required dependencies
import {
  computed,
  h,
  nextTick,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  watch,
} from "vue";
import { onBeforeRouteLeave, useRoute } from "vue-router";
import CampSettingsFields from "@/components/Club/CampSettingsFields.vue";
import {
  confirmCredentialExport,
  confirmTokenImport,
} from "@/persistence/importDialogs";
import {
  appStorage,
  claimWorkspaceSlot,
  databasePage,
  flushWorkspace,
  persistence,
} from "@/persistence/store";
import { $emit } from "@/stores/events/index.ts";

import { tokenGroups, useTokenStore } from "@/stores/tokenStore";
import { api } from "@/tasks/api";
// Import batch task modules
import {
  addTaskSaveLog,
  availableTasks,
  bossTimesOptions,
  // Constants
  boxTypeOptions,
  calculateMonthProgress,
  calculateNextExecutionTime,
  calculateNextRuns,
  createTasksApex,
  createTasksArena,
  createTasksBottle,
  createTasksCampChallenge,
  createTasksDungeon,
  createTasksFootball,
  // Task factories
  createTasksHangUp,
  createTasksItem,
  createTasksLegacy,
  createTasksPeriodic,
  createTasksStore,
  createTasksTower,
  createTasksXuanwuBlessing,
  defaultSettings,
  defaultTemplate,
  fishTypeOptions,
  formationOptions,
  formatTimeDifference,
  getTodayStartSec,
  isTodayAvailable,
  matchesCronExpression,
  pickArenaTargetId,
  validateCronExpression,
} from "@/utils/batch";
import {
  blackMarketItemCatalog,
  createBlackMarketPurchaseEntry,
  defaultBlackMarketPurchaseList,
  normalizeBlackMarketPurchaseList,
} from "@/utils/batch/blackMarketConfig";
import { confirmRun, roleLabel } from "@/utils/batch/confirmRun.js";
import { beginReceipt, readReceipts } from "@/utils/batch/receipts.js";
import {
  actionCost,
  checkActionLimits,
  costKeys,
  dailyCosts,
  enqueueRole,
  freeSettings,
  reviewedSettings,
  selectedRoleIds,
  taskLabel,
} from "@/utils/batch/runScope.js";
import { CAMP_DEFAULTS } from "@/utils/campChallenge.js";
import { DailyTaskRunner } from "@/utils/dailyTaskRunner";
import { runWithDailyTaskLock } from "@/utils/dailyTaskState";
import { goldItemsConfig, merchantConfig } from "@/utils/dreamConstants";

import { isSameGameValue } from "@/utils/gameValue.js";

import { DEFAULT_WEIRD_TOWER_MAX_CLIMB } from "@/utils/towerClimbLimit.js";

// Initialize token store, message service, and task runner
const tokenStore = useTokenStore();
const message = useMessage();
const dialog = useDialog();
const route = useRoute();
const weirdTowerMaxClimb = ref(DEFAULT_WEIRD_TOWER_MAX_CLIMB);

// 排序配置（从工作台读取，与TokenImport共享）
const savedSortConfig = appStorage.getItem("tokenSortConfig");
const sortConfig = ref(
  savedSortConfig
    ? JSON.parse(savedSortConfig)
    : {
        field: "createdAt", // 排序字段：name, server, createdAt, lastUsed
        direction: "asc", // 排序方向：asc, desc
      },
);

// 计算属性 - 从gameData中获取塔相关信息

// 排序后的游戏角色Token列表
const sortedTokens = computed(() => {
  return [...tokenStore.gameTokens].sort((tokenA, tokenB) => {
    let valueA, valueB;

    // 根据排序字段获取比较值
    switch (sortConfig.value.field) {
      case "name":
        valueA = tokenA.name?.toLowerCase() || "";
        valueB = tokenB.name?.toLowerCase() || "";
        break;
      case "server":
        valueA = tokenA.server?.toLowerCase() || "";
        valueB = tokenB.server?.toLowerCase() || "";
        break;
      case "createdAt":
        valueA = new Date(tokenA.createdAt || 0).getTime();
        valueB = new Date(tokenB.createdAt || 0).getTime();
        break;
      case "lastUsed":
        valueA = new Date(tokenA.lastUsed || 0).getTime();
        valueB = new Date(tokenB.lastUsed || 0).getTime();
        break;
      default:
        valueA = tokenA.name?.toLowerCase() || "";
        valueB = tokenB.name?.toLowerCase() || "";
    }

    // 根据排序方向比较值
    if (valueA < valueB) {
      return sortConfig.value.direction === "asc" ? -1 : 1;
    }
    if (valueA > valueB) {
      return sortConfig.value.direction === "asc" ? 1 : -1;
    }
    return 0;
  });
});

// 切换排序
const toggleSort = (field) => {
  if (sortConfig.value.field === field) {
    // 如果点击的是当前排序字段，则切换排序方向
    sortConfig.value.direction =
      sortConfig.value.direction === "asc" ? "desc" : "asc";
  } else {
    // 如果点击的是新的排序字段，则默认升序
    sortConfig.value.field = field;
    sortConfig.value.direction = "asc";
  }

  // 保存排序设置到工作台
  appStorage.setItem("tokenSortConfig", JSON.stringify(sortConfig.value));
};

// 获取排序图标
const getSortIcon = (field) => {
  if (sortConfig.value.field !== field) return null;
  return sortConfig.value.direction === "asc" ? "↑" : "↓";
};

const tokens = computed(() => tokenStore.gameTokens);
const ismengjingActivityOpen = computed(() => {
  const day = new Date().getDay();
  return day === 0 || day === 1 || day === 3 || day === 4;
});
const isbaokuActivityOpen = computed(() => {
  const day = new Date().getDay();
  return !isSameGameValue(day, 1) && !isSameGameValue(day, 2);
});
const isarenaActivityOpen = computed(() => {
  const hour = new Date().getHours();
  return hour >= 6 && hour < 22;
});
const getCurrentActivityWeek = computed(() => {
  const now = new Date();
  const start = new Date("2025-12-12T12:00:00"); // 起始时间：黑市周开始
  const weekDuration = 7 * 24 * 60 * 60 * 1000; // 一周毫秒数
  const cycleDuration = 3 * weekDuration; // 三周期毫秒数

  const elapsed = now - start;
  if (elapsed < 0) return null; // 活动开始前

  const cyclePosition = elapsed % cycleDuration;

  if (cyclePosition < weekDuration) {
    return "黑市周";
  } else if (cyclePosition < 2 * weekDuration) {
    return "招募周";
  } else {
    return "宝箱周";
  }
});

const isWeirdTowerActivityOpen = computed(() => {
  if (getCurrentActivityWeek.value !== "黑市周") return false;

  const now = new Date();
  const day = now.getDay();
  const hour = now.getHours();
  // 如果是周五，必须在12点之后
  if (day === 5) {
    return hour >= 12;
  }
  return true;
});

// 获取本月第四个周日的日期
const getFourthSundayOfMonth = () => {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();

  // 当月第一天
  const firstDay = new Date(year, month, 1);
  const dayOfWeek = firstDay.getDay(); // 0-6

  // 计算第一个周日的日期 (1号是周日则为1，否则为 1 + 7 - dayOfWeek)
  let firstSundayDate = 1 + ((7 - dayOfWeek) % 7);

  // 仅针对2026年3月进行特殊处理
  if (year === 2026 && month === 2 && dayOfWeek === 0) {
    firstSundayDate = 8;
  }

  // 第四个周日 = 第一个周日 + 21天
  return new Date(year, month, firstSundayDate + 21);
};

const isWarGuessActivityOpen = computed(() => {
  const now = new Date();

  // 手动修正：2026年3月1日开放
  if (
    now.getFullYear() === 2026 &&
    now.getMonth() === 2 &&
    now.getDate() === 1
  ) {
    const hour = now.getHours();
    const minute = now.getMinutes();
    if (hour < 19 || (hour === 19 && minute <= 55)) return true;
  }

  const fourthSunday = getFourthSundayOfMonth();

  // 检查是否是今天
  if (now.getDate() !== fourthSunday.getDate()) return false;

  // 检查时间 00:00 - 19:55
  const hour = now.getHours();
  const minute = now.getMinutes();
  if (hour > 19 || (hour === 19 && minute > 55)) return false;

  return true;
});

const warGuessActivityTip = computed(() => {
  if (isWarGuessActivityOpen.value) return "";

  const fourthSunday = getFourthSundayOfMonth();
  const month = fourthSunday.getMonth() + 1;
  const date = fourthSunday.getDate();
  return `月赛助威仅在每月第四个周日 (${month}月${date}日) 00:00-19:55 开放`;
});

const selectedTokens = ref([]);
watch(
  () => route.query.roles,
  (ids) => {
    const next = selectedRoleIds(ids, tokens.value);
    selectedTokens.value = next;
    if (ids && next.length !== (Array.isArray(ids) ? ids.length : 1))
      message.warning("已过滤重复或已移除的角色，请核对选择范围");
  },
  { immediate: true },
);
const tokenStatus = ref(Object.create(null)); // { tokenId: 'waiting' | 'running' | 'completed' | 'failed' }
const isRunning = ref(false);
const shouldStop = ref(false);

// =====================
// Token分组管理状态
// =====================
const showGroupManageModal = ref(false);

const selectedGroups = ref([]); // 选中的分组ID列表
const newGroupName = ref("");
const newGroupColor = ref("#1677ff");
const newGroupSelectedTokens = ref([]); // 新建分组时选中的Token ID列表
const editingGroupId = ref(null);
const editingGroupName = ref("");
const editingGroupColor = ref("");
const taskScheduleSelectedGroupIds = ref([]); // 定时任务中通过分组按钮选中的分组ID列表
const groupColors = [
  "#1677ff", // 蓝色
  "#52c41a", // 绿色
  "#faad14", // 橙色
  "#f5222d", // 红色
  "#722ed1", // 紫色
  "#13c2c2", // 青色
  "#eb2f96", // 粉色
  "#fa8c16", // 赤红色
];

// ======================
// War Guess Feature
// ======================
const showWarGuessModal = ref(false);
const warGuessList = ref([]);
const warGuessLoading = ref(false);
const warGuessCoin = ref(20);
const selectedWarGuessLegionId = ref(null);

const formatPower = (power) => {
  if (!power) return "0";
  if (power >= 100000000) {
    return `${(power / 100000000).toFixed(2)}亿`;
  }
  if (power >= 10000) {
    return `${(power / 10000).toFixed(2)}万`;
  }
  return power.toString();
};

const warGuessColumns = [
  {
    type: "selection",
    multiple: false,
  },
  { title: "ID", key: "id", width: 100 },
  {
    title: "头像",
    key: "logo",
    render(row) {
      return h("img", {
        src: row.logo,
        style: { width: "30px", height: "30px", borderRadius: "50%" },
      });
    },
    width: 60,
  },
  { title: "区服", key: "serverId", width: 80 },
  { title: "俱乐部", key: "name", width: 120 },
  {
    title: "战力",
    key: "power",
    render(row) {
      return formatPower(row.power);
    },
    width: 100,
  },
  { title: "红淬", key: "quenchNum" },
  { title: "已助威", key: "guessNum" },
  {
    title: "总热度",
    key: "totalNum",
    render(row) {
      return formatPower(row.totalNum || 0);
    },
    width: 100,
  },
];

const warGuessRowProps = (row) => {
  return {
    style: "cursor: pointer",
    onClick: () => {
      selectedWarGuessLegionId.value = row.id;
    },
  };
};

const openWarGuessModal = () => {
  showWarGuessModal.value = true;
  // Reset selection
  selectedWarGuessLegionId.value = null;
  warGuessList.value = [];

  // Auto fetch if tokens selected
  if (selectedTokens.value.length > 0) {
    fetchWarGuessRank();
  }
};

// Read-only previews use the same role queue as writes. Never initialize a
// battle or leave a temporary connection/slot occupied after looking someone up.
async function readPreview(id, read) {
  if (!isRunning.value) shouldStop.value = false;
  return enqueueRole(id, () =>
    runWithDailyTaskLock(id, async () => {
      let ownsSlot = false;
      try {
        if (disposed || shouldStop.value) throw new Error("查询已取消");
        await ensureConnection(
          id,
          2,
          (owned) => {
            ownsSlot = owned;
          },
          false,
        );
        if (disposed || shouldStop.value) throw new Error("查询已取消");
        return await read();
      } finally {
        if (ownsSlot) {
          try {
            tokenStore.closeWebSocketConnection(id);
          } finally {
            releaseConnectionSlot();
          }
        }
      }
    }),
  );
}

const fetchWarGuessRank = async () => {
  if (selectedTokens.value.length === 0) {
    message.warning("请先选择一个账号用于获取月赛助威数据");
    return;
  }

  const tokenId = selectedTokens.value[0];
  const token = tokens.value.find((t) => t.id === tokenId);

  warGuessLoading.value = true;
  try {
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `正在使用 ${token.name} 获取月赛助威数据...`,
      type: "info",
    });

    const res = await readPreview(tokenId, () =>
      tokenStore.sendMessageWithPromise(
        tokenId,
        "warguess_getrank",
        { bfId: "" },
        5000,
      ),
    );

    if (res && res.list) {
      let list = [];
      if (Array.isArray(res.list)) {
        list = res.list;
      } else {
        list = Object.values(res.list);
      }

      // Sort by totalNum desc
      warGuessList.value = list
        .sort((a, b) => (b.totalNum || 0) - (a.totalNum || 0))
        .slice(0, 20);
    } else {
      message.warning("获取月赛助威数据为空");
    }
  } catch (error) {
    console.error("Fetch rank error:", error);
    message.error(`获取月赛助威数据失败: ${error.message}`);
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `获取月赛助威数据失败: ${error.message}`,
      type: "error",
    });
  } finally {
    warGuessLoading.value = false;
  }
};

const handleWarGuessCheer = async () => {
  if (!selectedWarGuessLegionId.value) {
    message.warning("请先选择一个俱乐部");
    return;
  }
  // Close modal
  showWarGuessModal.value = false;
  // Call the batch function
  await runImmediate(
    "batchWarGuessCheer",
    selectedWarGuessLegionId.value,
    warGuessCoin.value,
  );
};

// ======================
// Batch Apply Legion Feature
// ======================
const showApplyLegionModal = ref(false);
const applyLegionTargetId = ref(null);
const applyLegionPreview = ref(null);
const applyLegionLoading = ref(false);
const applyLegionError = ref("");

const openApplyLegionModal = () => {
  showApplyLegionModal.value = true;
  applyLegionError.value = "";
  applyLegionPreview.value = null;
};

const fetchApplyLegionTargetInfo = async () => {
  if (selectedTokens.value.length === 0) {
    message.warning("请先选择一个账号用于查询俱乐部");
    return;
  }

  if (!applyLegionTargetId.value) {
    message.warning("请先输入俱乐部ID");
    return;
  }

  const tokenId = selectedTokens.value[0];
  const token = tokens.value.find((t) => t.id === tokenId);

  applyLegionLoading.value = true;
  applyLegionError.value = "";
  applyLegionPreview.value = null;

  try {
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `正在使用 ${token.name} 查询俱乐部 ${applyLegionTargetId.value}...`,
      type: "info",
    });

    const target = applyLegionTargetId.value;
    const result = await readPreview(tokenId, () =>
      queryLegionById(tokenId, target),
    );
    if (target !== applyLegionTargetId.value) return;
    applyLegionPreview.value = result;

    addLog({
      time: new Date().toLocaleTimeString(),
      message: `已查询到目标俱乐部: ${applyLegionPreview.value.name} (${applyLegionPreview.value.id})`,
      type: "success",
    });
  } catch (error) {
    console.error("Fetch legion info error:", error);
    applyLegionError.value = error.message || "查询俱乐部失败";
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `查询俱乐部失败: ${applyLegionError.value}`,
      type: "error",
    });
    message.error(applyLegionError.value);
  } finally {
    applyLegionLoading.value = false;
  }
};

const handleBatchApplyLegion = async () => {
  if (
    !applyLegionPreview.value?.id ||
    Number(applyLegionTargetId.value) !== Number(applyLegionPreview.value.id)
  ) {
    message.warning("请先查询并确认目标俱乐部");
    return;
  }

  showApplyLegionModal.value = false;
  await runImmediate("batchApplyLegion", applyLegionPreview.value.id);
};

// Settings Modal State
const showSettingsModal = ref(false);
const currentSettingsTokenId = ref(null);
const currentSettingsTokenName = ref("");
const dailySettingsDefaults = { ...defaultSettings, ...CAMP_DEFAULTS };
const currentSettings = reactive({ ...dailySettingsDefaults });

// Task Template State
const showTaskTemplateModal = ref(false);
const showApplyTemplateModal = ref(false);
const showTemplateManagerModal = ref(false);
const showAccountTemplateModal = ref(false);
const taskTemplates = ref([]);
const selectedTemplateId = ref(null);
const selectedTokensForApply = ref([]);
const currentTemplateName = ref("");
const currentTemplateId = ref(null); // 用于编辑现有模板
const templateDefaults = { ...defaultTemplate, ...CAMP_DEFAULTS };
const currentTemplate = reactive({ ...templateDefaults });

// Account Template References
const accountTemplateReferences = ref([]);
const filteredAccountTemplates = ref([]);
const selectedTemplateForFilter = ref(null);

// Computed for Apply Template
const isAllSelectedForApply = computed(() => {
  return (
    selectedTokensForApply.value.length === sortedTokens.value.length &&
    sortedTokens.value.length > 0
  );
});

const isIndeterminateForApply = computed(() => {
  return (
    selectedTokensForApply.value.length > 0 &&
    selectedTokensForApply.value.length < sortedTokens.value.length
  );
});

// Computed for Template Manager
const filteredTaskTemplates = computed(() => {
  return taskTemplates.value;
});

// Helper Modal State
const showHelperModal = ref(false);
const helperType = ref("box"); // 'box' | 'fish' | 'recruit'
const helperSettings = reactive({
  boxType: 2001,
  fishType: 1,
  count: 100,
  targetPoints: 1000,
});

const helperModalTitle = computed(() => {
  const titles = {
    box: "批量开宝箱",
    fish: "批量钓鱼",
    recruit: "批量招募",
    pointsBox: "按积分开箱",
  };
  return titles[helperType.value] || "批量助手";
});

// Batch Settings State
const showBatchSettingsModal = ref(false);
const batchDraft = ref({});

const defaultDreamPurchaseList = [];
for (const merchantId in goldItemsConfig) {
  goldItemsConfig[merchantId].forEach((index) => {
    defaultDreamPurchaseList.push(`${merchantId}-${index}`);
  });
}

const createDefaultBlackMarketPurchaseList = () =>
  defaultBlackMarketPurchaseList.map((item) => ({ ...item }));

const blackMarketItemOptions = blackMarketItemCatalog.map((item) => ({
  label: `${item.label} (${item.itemId})`,
  value: item.itemId,
}));

const batchSettings = reactive({
  dreamPurchaseList: defaultDreamPurchaseList,
  blackMarketPurchaseList: createDefaultBlackMarketPurchaseList(),
  boxCount: 100,
  fishCount: 100,
  recruitCount: 100,
  cdkCodes: "",
  cdkPlatformType: "h5",
  defaultBoxType: 2001,
  defaultFishType: 1,
  targetBoxPoints: 1000,
  receiverId: "",
  password: "",
  tokenListColumns: 2,
  // 延迟配置（毫秒）
  commandDelay: 500, // 命令间延迟
  taskDelay: 500, // 任务间延迟
  actionDelay: 300, // 一般操作延迟（开箱、钓鱼、招募等）
  battleDelay: 500, // 战斗延迟（宝库、竞技场等）
  refreshDelay: 1000, // 刷新延迟
  longDelay: 3000, // 长延迟（功法赠送等）
  // 其他配置
  maxActive: 2,
  connectionTimeout: 10000,
  reconnectDelay: 1000,
  maxLogEntries: 1000,
  // 页面刷新配置
  enableRefresh: false,
  refreshInterval: 360, // 分钟
});

// Load batch settings from the workspace
const loadBatchSettings = () => {
  try {
    const saved = appStorage.getItem("batchSettings");
    if (saved) {
      const parsed = JSON.parse(saved);
      Object.assign(batchSettings, parsed);
    }
    batchSettings.cdkCodes = batchSettings.cdkCodes || "";
    batchSettings.cdkPlatformType = batchSettings.cdkPlatformType || "h5";
    batchSettings.blackMarketPurchaseList = normalizeBlackMarketPurchaseList(
      batchSettings.blackMarketPurchaseList?.length
        ? batchSettings.blackMarketPurchaseList
        : createDefaultBlackMarketPurchaseList(),
    );
  } catch (error) {
    console.error("Failed to load batch settings:", error);
  }
};

// Save batch settings to the workspace
async function confirmSave(text) {
  try {
    await flushWorkspace();
    if (persistence.conflict || persistence.error || persistence.locked)
      throw new Error("工作台保存未确认");
    message.success(text);
    return true;
  } catch {
    message.error("工作台未确认保存，改动暂留本页，请先重试保存");
    return false;
  }
}
const saveBatchSettings = async (settings) => {
  if (!Number.isInteger(settings.maxActive) || settings.maxActive < 1) {
    message.error("请先设置有效的并发连接数");
    return false;
  }
  appStorage.setItem("batchSettings", JSON.stringify(settings));
  if (!(await confirmSave("批量任务设置已保存"))) return false;
  Object.assign(batchSettings, clone(settings));
  showBatchSettingsModal.value = false;
  return true;
};

// Open batch settings modal
const openBatchSettings = () => {
  batchDraft.value = clone(batchSettings);
  showBatchSettingsModal.value = true;
};

// Load settings on component mount
loadBatchSettings();

// ======================
// Legacy Gift Feature
// ======================

// Legacy Gift Modal State
const showLegacyGiftModal = ref(false);
const recipientIdInput = ref("");
const recipientIdError = ref("");
const recipientInfo = ref(null);
const isQueryingRecipient = ref(false);
const giftQuantity = ref(10);
const securityPassword = ref(""); // 安全密码
// 头像加载状态
const isAvatarLoading = ref(false);
const avatarLoadError = ref(false);

// ======================
// Scheduled Tasks Feature
// ======================

// Scheduled Tasks State Management
const scheduledTasks = ref([]); // List of all scheduled tasks
const showTaskModal = ref(false); // Control the visibility of the add/edit task modal
const showTasksModal = ref(false); // Control the visibility of the tasks list modal
const showRedeemCodeModal = ref(false); // Control the visibility of the redeem code modal
const editingTask = ref(null); // Currently editing task
const taskForm = reactive({
  name: "", // Task name
  runType: "daily", // 'daily' or 'cron'
  runTime: null, // Daily run time (HH:mm format)
  cronExpression: "", // Cron expression for complex scheduling
  selectedTokens: [], // Selected token IDs
  selectedTasks: [], // Selected task function names
  legionApplyTargetId: null, // Target legion for batchApplyLegion
  enabled: true, // Whether the task is enabled
});

// 任务分组定义
const taskGroupDefinitions = [
  {
    name: "daily",
    label: "日常",
    tasks: [
      "startBatch",
      "claimHangUpRewards",
      "batchAddHangUpTime",
      "resetBottles",
      "batchlingguanzi",
      "batchclubsign",
      "batchApplyLegion",
      "batchStudy",
      "batcharenafight",
      "batchCampChallenge",
      "batchCampChallengePet",
      "batchCampClaimTasks",
      "store_syncpurchaseconfig",
      "store_purchase",
      "collection_claimfreereward",
      "batchGenieSweep",
      "batchXuanwuBlessing",
    ],
  },
  {
    name: "dungeon",
    label: "副本",
    tasks: [
      "climbTower",
      "batchmengjing",
      "skinChallenge",
      "batchClaimPeachTasks",
      "batchBuyDreamItems",
    ],
  },
  { name: "baoku", label: "宝库", tasks: ["batchbaoku13", "batchbaoku45"] },
  {
    name: "weirdTower",
    label: "怪异塔",
    tasks: [
      "climbWeirdTower",
      "batchUseItems",
      "batchMergeItems",
      "batchClaimFreeEnergy",
    ],
  },
  {
    name: "resource",
    label: "资源",
    tasks: [
      "batchOpenBox",
      "batchOpenBoxByPoints",
      "batchClaimBoxPointReward",
      "batchFish",
      "batchRecruit",
      "batchRedeemCodes",
      "legion_storebuygoods",
    ],
  },
  {
    name: "legacy",
    label: "功法",
    tasks: ["batchLegacyClaim", "batchLegacyGiftSendEnhanced"],
  },
  {
    name: "periodic",
    label: "周期奖励",
    tasks: [
      "batchClaimWeeklyRewards",
      "batchClaimActivityRewards",
      "batchCheckMonthlyProgress",
    ],
  },
  {
    name: "monthly",
    label: "月度",
    tasks: ["batchTopUpFish", "batchTopUpArena"],
  },
];

// 计算属性，根据 taskGroupDefinitions 将 availableTasks 分组
const groupedAvailableTasks = computed(() => {
  const groups = {};
  taskGroupDefinitions.forEach((group) => {
    groups[group.name] = availableTasks.filter((task) =>
      group.tasks.includes(task.value),
    );
  });

  // 处理未分组的任务
  const groupedTaskValues = taskGroupDefinitions.flatMap((g) => g.tasks);
  const otherTasks = availableTasks.filter(
    (task) => !groupedTaskValues.includes(task.value),
  );
  if (otherTasks.length > 0) {
    groups.other = otherTasks;
  }

  return groups;
});

// Cron表达式解析相关变量
const cronValidation = ref({ valid: true, message: "" });
const cronNextRuns = ref([]);

// ======================
// Scheduled Tasks Storage
// ======================

// Track executing tasks for UI loading state
const executingTaskIds = ref([]);

const manualExecuteTask = (task) => executeScheduledTask(task, true);

// Load scheduled tasks from the workspace
const loadScheduledTasks = () => {
  try {
    const saved = appStorage.getItem("scheduledTasks");

    if (saved) {
      const parsed = JSON.parse(saved);

      // Ensure we have an array
      scheduledTasks.value = Array.isArray(parsed) ? parsed : [];
    } else {
      scheduledTasks.value = [];
    }
  } catch (error) {
    console.error("Failed to load scheduled tasks:", error);
    scheduledTasks.value = [];
  }
};

// Save scheduled tasks to the workspace
const saveScheduledTasks = async () => {
  try {
    appStorage.setItem("scheduledTasks", JSON.stringify(scheduledTasks.value));
    await flushWorkspace();
    if (
      persistence.stale ||
      persistence.conflict ||
      persistence.error ||
      persistence.locked
    )
      throw new Error("工作台保存未确认");
    return true;
  } catch {
    message.error("定时任务未确认保存，请先重试保存并核对计划");
    return false;
  }
};

// Open task modal for adding new task
const openTaskModal = () => {
  editingTask.value = null;
  Object.assign(taskForm, {
    name: "",
    runType: "daily",
    runTime: undefined,
    cronExpression: "",
    selectedTokens: [...selectedTokens.value],
    selectedTasks: [],
    legionApplyTargetId: null,
    enabled: true,
  });
  taskScheduleSelectedGroupIds.value = [];
  showTaskModal.value = true;
};

// Edit existing task
const editTask = (task) => {
  editingTask.value = task;
  const taskData = clone(task);
  if (
    task.runType === "daily" &&
    task.runTime &&
    typeof task.runTime === "string"
  ) {
    const [hours, minutes] = task.runTime.split(":").map(Number);
    const now = new Date();
    taskData.runTime = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      hours,
      minutes,
    );
  }
  Object.assign(taskForm, {
    name: "",
    runType: "daily",
    runTime: undefined,
    cronExpression: "",
    selectedTokens: [],
    selectedTasks: [],
    legionApplyTargetId: null,
    enabled: true,
  });
  Object.assign(taskForm, taskData);
  taskScheduleSelectedGroupIds.value = [];
  showTaskModal.value = true;
};

// 注: validateCronExpression 已从 @/utils/batch 导入

// Parse cron expression and calculate next execution times
const parseCronExpression = (expression) => {
  // Validate the expression first
  const validation = validateCronExpression(expression);
  cronValidation.value = validation;

  if (!validation.valid) {
    cronNextRuns.value = [];
    return;
  }

  // Parse the expression and calculate next runs
  const cronParts = expression.split(" ").filter(Boolean);
  const [minuteField, hourField, dayOfMonthField, monthField, dayOfWeekField] =
    cronParts;

  // Calculate next 5 execution times
  const nextRuns = calculateNextRuns(
    minuteField,
    hourField,
    dayOfMonthField,
    monthField,
    dayOfWeekField,
    5,
  );
  cronNextRuns.value = nextRuns;
};

// 注: calculateNextRuns 已从 @/utils/batch 导入

// Save task (create or update)
const saveTask = async () => {
  if (!taskForm.name) {
    message.warning("请输入任务名称");
    return;
  }

  if (taskForm.runType === "daily" && !taskForm.runTime) {
    message.warning("请选择运行时间");
    return;
  }

  if (taskForm.runType === "cron") {
    if (!taskForm.cronExpression) {
      message.warning("请输入Cron表达式");
      return;
    }

    // Validate cron expression
    const validation = validateCronExpression(taskForm.cronExpression);
    if (!validation.valid) {
      message.warning(validation.message);
      return;
    }
  }

  if (taskForm.selectedTokens.length === 0) {
    message.warning("请选择至少一个账号");
    return;
  }

  if (taskForm.selectedTasks.length === 0) {
    message.warning("请选择至少一个任务");
    return;
  }

  if (
    taskForm.selectedTasks.includes("batchApplyLegion") &&
    !Number(taskForm.legionApplyTargetId)
  ) {
    message.warning("请为批量申请俱乐部任务填写目标俱乐部ID");
    return;
  }

  // Format runTime as string for storage
  let formattedRunTime = null;
  if (taskForm.runType === "daily" && taskForm.runTime) {
    const time = new Date(taskForm.runTime);
    formattedRunTime = time.toLocaleTimeString("zh-CN", {
      hour12: false,
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  const taskData = {
    id: editingTask.value?.id || `task_${Date.now()}`,
    name: taskForm.name,
    runType: taskForm.runType,
    runTime: formattedRunTime,
    cronExpression: taskForm.runType === "cron" ? taskForm.cronExpression : "",
    selectedTokens: [...taskForm.selectedTokens],
    selectedTasks: [...taskForm.selectedTasks],
    legionApplyTargetId: Number(taskForm.legionApplyTargetId || 0) || null,
    enabled: taskForm.enabled,
  };

  try {
    const plan = capturePlan(taskData);
    if (!(await confirmPlan(plan, true))) return;
    taskData.approved = scopeOf(plan);
  } catch (error) {
    planError(error);
    return;
  }
  const isNew = !editingTask.value;

  if (editingTask.value) {
    // Update existing task
    const index = scheduledTasks.value.findIndex(
      (t) => t.id === editingTask.value.id,
    );
    if (index !== -1) {
      scheduledTasks.value[index] = taskData;
    }
  } else {
    // Add new task
    scheduledTasks.value.push(taskData);
  }

  if (!(await saveScheduledTasks())) {
    // A retry must update the same pending schedule, not create a duplicate.
    editingTask.value = taskData;
    return;
  }

  // Add log entry for task save
  addTaskSaveLog(taskData, isNew, addLog);

  showTaskModal.value = false;
  message.success("定时任务已保存");
};

// Delete task
const deleteTask = async (taskId) => {
  const task = scheduledTasks.value.find((t) => t.id === taskId);
  if (task) {
    scheduledTasks.value = scheduledTasks.value.filter((t) => t.id !== taskId);
    if (!(await saveScheduledTasks())) return;
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `=== 定时任务 ${task.name} 已删除 ===`,
      type: "info",
    });
    message.success("定时任务已删除");
  }
};

// Toggle task enabled state
const toggleTaskEnabled = async (taskId, enabled) => {
  const task = scheduledTasks.value.find((t) => t.id === taskId);
  if (task) {
    if (enabled) {
      try {
        const plan = capturePlan(task);
        if (
          !(await confirmPlan(plan, true)) ||
          !scheduledTasks.value.includes(task)
        )
          return;
        task.approved = scopeOf(plan);
      } catch (error) {
        planError(error);
        return;
      }
    }
    task.enabled = enabled;
    if (!(await saveScheduledTasks())) return;
    message.success(`定时任务已${enabled ? "启用" : "禁用"}`);
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `=== 定时任务 ${task.name} 已${enabled ? "启用" : "禁用"} ===`,
      type: "info",
    });
  }
};

// 注: addTaskSaveLog 已从 @/utils/batch 导入，调用时需传入 addLog

// Reset run type related fields
const resetRunType = () => {
  if (taskForm.runType === "daily") {
    taskForm.cronExpression = "";
  } else {
    taskForm.runTime = undefined;
  }
};

// Select all tokens
const selectAllTokens = () => {
  taskForm.selectedTokens = tokens.value.map((token) => token.id);
};

// Deselect all tokens
const deselectAllTokens = () => {
  taskForm.selectedTokens = [];
};

// Select all tasks
const selectAllTasks = () => {
  taskForm.selectedTasks = availableTasks.map((task) => task.value);
};

// Deselect all tasks
const deselectAllTasks = () => {
  taskForm.selectedTasks = [];
};

// ======================
// Import/Export Config
// ======================

// Export all tokens and scheduled tasks configuration
const exportConfig = () => {
  try {
    // Get all valid token IDs
    const validTokenIds = new Set(tokens.value.map((t) => t.id));

    // Filter scheduled tasks: remove invalid token IDs from selectedTokens
    const filteredScheduledTasks = scheduledTasks.value
      .map((task) => ({
        ...task,
        selectedTokens:
          task.selectedTokens?.filter((tokenId) =>
            validTokenIds.has(tokenId),
          ) || [],
      }))
      .filter((task) => task.selectedTokens.length > 0); // Remove tasks with no valid tokens

    // Gather token settings
    const tokenSettings = [];
    tokens.value.forEach((token) => {
      const settings = appStorage.getItem(`daily-settings:${token.id}`);
      if (settings) {
        try {
          tokenSettings.push({
            tokenId: token.id,
            settings: JSON.parse(settings),
          });
        } catch (e) {
          console.warn(`Failed to parse settings for token ${token.id}`, e);
        }
      }
    });

    const exportData = {
      version: "1.1",
      exportTime: new Date().toISOString(),
      tokens: tokens.value.map((t) => ({
        id: t.id,
        name: t.name,
        token: t.token,
        server: t.server,
        wsUrl: t.wsUrl,
        remark: t.remark,
        importMethod: t.importMethod,
        sourceUrl: t.sourceUrl,
        upgradedToPermanent: true,
        upgradedAt: t.upgradedAt,
        updatedAt: t.updatedAt,
      })),
      scheduledTasks: filteredScheduledTasks,
      batchSettings: {
        boxCount: batchSettings.boxCount,
        fishCount: batchSettings.fishCount,
        recruitCount: batchSettings.recruitCount,
        defaultBoxType: batchSettings.defaultBoxType,
        defaultFishType: batchSettings.defaultFishType,
        blackMarketPurchaseList: batchSettings.blackMarketPurchaseList,
        commandDelay: batchSettings.commandDelay,
        taskDelay: batchSettings.taskDelay,
        actionDelay: batchSettings.actionDelay,
        battleDelay: batchSettings.battleDelay,
        refreshDelay: batchSettings.refreshDelay,
        longDelay: batchSettings.longDelay,
        maxActive: batchSettings.maxActive,
        tokenListColumns: batchSettings.tokenListColumns,
      },
      tokenSettings,
    };

    const blob = new Blob([JSON.stringify(exportData, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `xyzw_config_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    message.success(
      `导出成功: ${exportData.tokens.length} 个账号, ${exportData.scheduledTasks.length} 个定时任务`,
    );
  } catch (error) {
    console.error("Export failed:", error);
    message.error(`导出失败: ${error.message}`);
  }
};

// Import tokens and scheduled tasks configuration
const importConfig = async ({ file }) => {
  try {
    const data = JSON.parse(await file.file.text());
    confirmTokenImport(dialog, message, tokenStore, data, () => {
      loadScheduledTasks();
      loadBatchSettings();
    });
  } catch {
    message.error("无法读取配置文件，请选择有效的 JSON 备份");
  }
};

// ======================
// Scheduled Tasks Countdown
// ======================

// 注: parseCronField, calculateNextExecutionTime, formatTimeDifference 已从 @/utils/batch 导入

// Task countdowns ref
const taskCountdowns = ref({});
const nextExecutionTimes = ref({});

const refreshReminderDue = ref(false);
let nextRefreshReminder = Infinity;
const refreshBlocked = computed(
  () =>
    isRunning.value ||
    executingTaskIds.value.length > 0 ||
    connectionQueue.active > 0,
);
const postponeRefreshReminder = () => {
  refreshReminderDue.value = false;
  const minutes = Number(batchSettings.refreshInterval);
  nextRefreshReminder =
    batchSettings.enableRefresh && Number.isFinite(minutes) && minutes > 0
      ? Date.now() + minutes * 60000
      : Infinity;
};
watch(
  [() => batchSettings.enableRefresh, () => batchSettings.refreshInterval],
  postponeRefreshReminder,
  { immediate: true },
);
const confirmPageRefresh = () => {
  if (refreshReminderDue.value && !refreshBlocked.value)
    window.location.reload();
};

// Update countdowns for all tasks
const updateCountdowns = () => {
  const now = Date.now();
  if (now >= nextRefreshReminder) refreshReminderDue.value = true;

  scheduledTasks.value.forEach((task) => {
    if (!task.enabled) {
      // Clear countdown for disabled tasks
      delete taskCountdowns.value[task.id];
      return;
    }

    if (
      !nextExecutionTimes.value[task.id] ||
      nextExecutionTimes.value[task.id] <= now
    ) {
      // Calculate next execution time if not set or passed
      nextExecutionTimes.value[task.id] = calculateNextExecutionTime(task);
    }

    if (nextExecutionTimes.value[task.id]) {
      const timeDiff = nextExecutionTimes.value[task.id] - now;
      taskCountdowns.value[task.id] = {
        remainingTime: Math.max(0, timeDiff),
        formatted: formatTimeDifference(Math.max(0, timeDiff)),
        isNearExecution: timeDiff < 5 * 60 * 1000, // Less than 5 minutes
      };
    }
  });
};

// 计算最短倒计时任务
const shortestCountdownTask = computed(() => {
  if (scheduledTasks.value.length === 0) return null;

  let shortestTask = null;
  let shortestTime = Infinity;

  // 遍历所有任务，找到倒计时最短的任务
  scheduledTasks.value.forEach((task) => {
    if (!task.enabled) return;

    const countdown = taskCountdowns.value[task.id];
    if (countdown && countdown.remainingTime < shortestTime) {
      shortestTime = countdown.remainingTime;
      shortestTask = {
        task,
        countdown,
      };
    }
  });

  return shortestTask;
});

// Start countdown interval
let countdownInterval = null;

const startCountdown = () => {
  // Clear any existing interval
  if (countdownInterval) {
    clearInterval(countdownInterval);
  }

  // Update countdowns immediately
  updateCountdowns();

  // Update countdowns every second
  countdownInterval = setInterval(updateCountdowns, 1000);
};

// ======================
// Scheduled Tasks Scheduler
// ======================

// Initialize scheduled tasks from the workspace
loadScheduledTasks();

// Watch for changes to scheduledTasks for debugging
watch(
  scheduledTasks,
  () => {
    // Reset countdowns when tasks change
    nextExecutionTimes.value = {};
    taskCountdowns.value = {};
    updateCountdowns();
  },
  { deep: true },
);

// 修复TimePicker的"Invalid time value"错误：确保runTime的初始值不是null
watch(
  () => showTaskModal.value,
  (isVisible) => {
    if (isVisible && !taskForm.runTime) {
      // 当模态框显示且runTime为null时，将其设置为undefined
      taskForm.runTime = undefined;
    }
  },
);

// Task scheduler variables - moved to component level scope
const intervalId = ref(null);
let healthCheckInterval = null;

// Health check for the scheduler
const healthCheck = () => {
  // If interval is not running, restart it
  if (!intervalId.value) {
    console.error(
      `[${new Date().toISOString()}] Task scheduler interval is not running, restarting...`,
    );
    startScheduler();
  }
};

// Start the scheduler
const startScheduler = () => {
  // Clear any existing interval first
  if (intervalId.value) {
    clearInterval(intervalId.value);
  }

  // Check every 10 seconds instead of 60 seconds for more timely task execution
  intervalId.value = setInterval(() => {
    try {
      const now = new Date();
      const currentTime = now.toLocaleTimeString("zh-CN", {
        hour12: false,
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });

      // Don't skip all tasks if isRunning is true, just skip individual task execution if already running
      const tasksToRun = scheduledTasks.value.filter((task) => task.enabled);

      if (tasksToRun.length === 0) {
        return;
      }

      tasksToRun.forEach((task) => {
        let shouldRun = false;

        if (task.runType === "daily") {
          // Check if current time matches the scheduled time
          const taskTime = task.runTime;
          const nowTime = now.toLocaleTimeString("zh-CN", {
            hour12: false,
            hour: "2-digit",
            minute: "2-digit",
          });
          shouldRun = nowTime === taskTime;
        } else if (task.runType === "cron") {
          // Improved cron expression parsing using shared utility
          try {
            shouldRun = matchesCronExpression(task.cronExpression, now);
          } catch (error) {
            console.error(
              `[${new Date().toISOString()}] Error parsing cron expression ${task.cronExpression}:`,
              error,
            );
            addLog({
              time: currentTime,
              message: `=== 解析定时任务 ${task.name} 的Cron表达式失败: ${error.message} ===`,
              type: "error",
            });
            return;
          }
        }

        if (shouldRun) {
          if (!databasePage) return;
          void claimWorkspaceSlot(task.id, now, api)
            .then((acquired) => {
              if (acquired && intervalId.value && task.enabled)
                return executeScheduledTask(task);
            })
            .catch(() => {
              addLog({
                time: currentTime,
                message: `定时任务 ${task.name} 未能确认执行，请核对数据库连接和任务记录`,
                type: "error",
              });
            });
        }
      });
    } catch (error) {
      console.error(
        `[${new Date().toISOString()}] Error in task scheduler:`,
        error,
      );
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `=== 定时任务调度服务发生错误: ${error.message} ===`,
        type: "error",
      });
    }
  }, 10000); // Check every 10 seconds
};

// Token刷新等待处理函数
const handleTokenRefreshWaiting = (data) => {
  addLog({
    time: new Date().toLocaleTimeString(),
    message: `Token刷新限流等待中，预计等待 ${data.waitSeconds} 秒（队列: ${data.queueSize}）`,
    type: "warning",
  });
};

// Debug: Log initial state when component mounts
const guardPageClose = (event) => {
  if (!isRunning.value && !scheduledTasks.value.some((task) => task.enabled))
    return;
  event.preventDefault();
  event.returnValue = "";
};
onBeforeRouteLeave(async () => {
  const scheduled = scheduledTasks.value.filter((task) => task.enabled);
  if (!isRunning.value && !scheduled.length) return true;
  if (isRunning.value) {
    message.warning(
      `仍在执行 ${activeRoleNames.value.join(
        "、",
      )}。请先停止或等待结果后再离开`,
    );
    return false;
  }
  const choice = await confirmRun(dialog, {
    title: "离开后本页定时任务暂停",
    details:
      "下列任务需要保留此页面，离开后不会自动转为后台托管。返回本页后按下一次计划执行。",
    rows: scheduled.map((task) => ({
      name: task.name,
      text: task.runTime || task.cronExpression,
    })),
    submit: "确认离开",
  });
  return choice === "confirm" && !isRunning.value;
});
onMounted(() => {
  window.addEventListener("beforeunload", guardPageClose);
  // Start the task scheduler after all functions are initialized
  scheduleTaskExecution();
  // Start countdown timer
  startCountdown();
  loadTaskTemplates();
  // 监听Token刷新等待事件
  $emit.on("token:refresh:waiting", handleTokenRefreshWaiting);
});

// Cleanup countdown interval on unmount
onBeforeUnmount(() => {
  disposed = true;
  shouldStop.value = true;
  window.removeEventListener("beforeunload", guardPageClose);
  if (countdownInterval) {
    clearInterval(countdownInterval);
    countdownInterval = null;
  }

  // 移除Token刷新等待事件监听
  $emit.off("token:refresh:waiting", handleTokenRefreshWaiting);

  // Cleanup task scheduler intervals
  if (intervalId.value) {
    clearInterval(intervalId.value);
    intervalId.value = null;
    addLog({
      time: new Date().toLocaleTimeString(),
      message: "=== 定时任务调度服务已停止 ===",
      type: "info",
    });
  }

  if (healthCheckInterval) {
    clearInterval(healthCheckInterval);
    healthCheckInterval = null;
  }
});

// Task scheduler - ensure it runs properly
const scheduleTaskExecution = () => {
  // Log the start of the scheduler
  addLog({
    time: new Date().toLocaleTimeString(),
    message: "=== 定时任务调度服务已启动 ===",
    type: "info",
  });

  // Start the scheduler
  startScheduler();

  // Health check every 5 minutes instead of 1 hour for more frequent safety checks
  if (healthCheckInterval) {
    clearInterval(healthCheckInterval);
  }
  healthCheckInterval = setInterval(healthCheck, 5 * 60 * 1000);

  // Initial health check
  healthCheck();
};

// Build fresh adapters for each role. Task modules mutate their own refs and
// should never observe another plan's selection, settings or stop reset.
function createActions(deps) {
  return {
    startBatch: () => startBatch(deps),
    ...createTasksPeriodic(deps),
    ...createTasksHangUp(deps),
    ...createTasksBottle(deps),
    ...createTasksTower(deps),
    ...createTasksItem(deps),
    ...createTasksDungeon(deps),
    ...createTasksArena(deps),
    ...createTasksStore(deps),
    ...createTasksLegacy(deps),
    ...createTasksFootball(deps),
    ...createTasksApex(deps),
    ...createTasksCampChallenge(deps),
    ...createTasksXuanwuBlessing(deps),
  };
}

function getScheduledTask(taskName, actions) {
  return availableTasks.some(({ value }) => value === taskName) &&
    Object.hasOwn(actions, taskName)
    ? actions[taskName]
    : undefined;
}

const clone = (value) => JSON.parse(JSON.stringify(value));
const activePlans = new Set();
const recentResults = ref(
  readReceipts().filter((entry) => entry.mode === "batch"),
);
const activeRoleNames = ref([]);
const selectedRoles = computed(() =>
  tokens.value
    .filter((t) => selectedTokens.value.includes(t.id))
    .map(roleLabel),
);
const receiptName = (id) => {
  const role = tokens.value.find((t) => t.id === id);
  return role ? roleLabel(role) : "已移除角色";
};
let disposed = false;

// Only task parameters that influence the approved actions belong in a saved
// authorization. Do not copy passwords or login material into a schedule.
function scopeOf(plan) {
  const { roles, steps, batch } = plan;
  const limits = {
    batchOpenBox: [batch.defaultBoxType, batch.boxCount],
    batchFish: [batch.defaultFishType, batch.fishCount],
    batchOpenBoxByPoints: batch.targetBoxPoints,
    batchRecruit: batch.recruitCount,
    batchLegacyGiftSendEnhanced: batch.receiverId,
    batchBuyDreamItems: batch.dreamPurchaseList,
    store_syncpurchaseconfig: batch.blackMarketPurchaseList,
    batchApplyLegion: plan.legionApplyTargetId,
  };
  return {
    roles: roles.map(({ id, roleId, server, settings }) => ({
      id,
      roleId,
      server,
      daily: steps.includes("startBatch")
        ? Object.fromEntries(
            [
              ...costKeys,
              "apexVoteEnable",
              "apexGuessEnable",
              "bossTimes",
              "campEnable",
            ].map((key) => [key, settings[key]]),
          )
        : null,
    })),
    steps: steps.map((name) => [name, limits[name] ?? null]),
  };
}

function capturePlan(task, args = []) {
  if (
    persistence.stale ||
    persistence.conflict ||
    persistence.locked ||
    persistence.error
  )
    throw new Error("工作台有未确认的变更，请先保存或刷新，再核对执行范围");
  if (!Number.isInteger(batchSettings.maxActive) || batchSettings.maxActive < 1)
    throw new Error("请先设置有效的并发连接数");
  const selected = task ? task.selectedTokens : selectedTokens.value;
  const ids = selectedRoleIds(selected, tokens.value);
  if (!ids.length) throw new Error("没有可用的Token，请重新选择角色");
  if (ids.length !== selected.length)
    throw new Error("部分角色已移除或重复，请重新选择角色后执行");
  const steps = task ? [...new Set(task.selectedTasks)] : [args[0]];
  if (
    !steps.length ||
    (task &&
      steps.some((key) => !availableTasks.some(({ value }) => key === value)))
  )
    throw new Error("任务为空或不受支持，请重新选择任务");
  if (
    steps.includes("batchApplyLegion") &&
    !Number(task?.legionApplyTargetId ?? args[1])
  )
    throw new Error("请先填写目标俱乐部 ID");
  if (
    steps.includes("batchLegacyGiftSendEnhanced") &&
    task &&
    (!Number.isSafeInteger(Number(batchSettings.receiverId)) ||
      Number(batchSettings.receiverId) < 1 ||
      !batchSettings.password)
  )
    throw new Error(
      "请先在设置中确认功法赠送的接收角色、安全密码和全量赠送范围",
    );
  checkActionLimits(steps, batchSettings, task ? null : helperSettings);
  const roles = ids.map((id) => {
    const role = tokens.value.find((t) => t.id === id);
    const settings = loadSettings(id);
    if (!settings) throw new Error(`${roleLabel(role)} 的设置无法读取`);
    return {
      id,
      roleId: role.roleId,
      server: role.server,
      name: roleLabel(role),
      settings,
    };
  });
  return {
    roles,
    steps,
    args: args.slice(1),
    task,
    taskId: task?.id,
    legionApplyTargetId: task?.legionApplyTargetId,
    batch: clone(batchSettings),
    helper: task
      ? null
      : {
          ...helperSettings,
          receiverId: recipientIdInput.value,
          quantity: giftQuantity.value,
        },
    towerLimit: weirdTowerMaxClimb.value,
    password: securityPassword.value,
    recipient: clone(recipientInfo.value),
  };
}

function planError(error) {
  const text = error.message || "未能执行，请核对角色和任务设置";
  addLog({
    time: new Date().toLocaleTimeString(),
    message: text,
    type: "error",
  });
  message.error(text);
}

async function confirmPlan(plan, save = false) {
  const rows = plan.roles.map((role) => ({
    name: role.name,
    text: plan.steps
      .map((key) => {
        if (key === "startBatch")
          return `日常补差 · ${dailyCosts(role.settings).join("、") || "仅免费项目"}`;
        const inputs =
          key === "batchApplyLegion" && plan.task
            ? [plan.legionApplyTargetId]
            : plan.args;
        return [
          taskLabel(key),
          actionCost(key, plan.batch, plan.helper, inputs),
        ]
          .filter(Boolean)
          .join(" · ");
      })
      .join("；"),
  }));
  const allowFree =
    !save &&
    plan.steps.length === 1 &&
    plan.steps[0] === "startBatch" &&
    plan.roles.some(({ settings }) => dailyCosts(settings).length);
  const choice = await confirmRun(dialog, {
    title: `${save ? "确认定时计划" : "确认本次执行"} · ${rows.length} 个角色`,
    details: save
      ? "仅在本页打开时按计划重复执行。消耗或角色范围变化后需重新确认，不会开启后台托管。"
      : "本次仅对以下角色生效。执行中请停留在本页，不修改后台托管计划。",
    rows,
    allowFree,
    submit: save ? "确认保存" : "确认执行",
  });
  if (
    choice !== "cancel" &&
    plan.roles.some(
      (role) =>
        JSON.stringify(loadSettings(role.id)) !== JSON.stringify(role.settings),
    )
  )
    throw new Error("角色设置已改变，请重新确认");
  if (choice === "free") {
    for (const role of plan.roles) role.settings = freeSettings(role.settings);
  }
  return choice !== "cancel" && !disposed;
}

function isClosed(key) {
  if (["batchbaoku45", "batchbaoku13"].includes(key))
    return !isbaokuActivityOpen.value;
  if (["batchmengjing", "batchBuyDreamItems"].includes(key))
    return !ismengjingActivityOpen.value;
  if (["batchTopUpArena", "batcharenafight"].includes(key))
    return !isarenaActivityOpen.value;
  return (
    [
      "climbWeirdTower",
      "batchUseItems",
      "batchMergeItems",
      "batchClaimFreeEnergy",
    ].includes(key) && !isWeirdTowerActivityOpen.value
  );
}

// These adapters already acquire the same lock internally.
const selfLocking = new Set([
  "startBatch",
  "batchCampChallenge",
  "batchCampChallengePet",
  "batchCampClaimTasks",
  "batchmengjing",
  "claimHangUpRewards",
  "batchAddHangUpTime",
  "batchClaimWeeklyRewards",
  "batchClaimActivityRewards",
  "batchCheckMonthlyProgress",
]);

async function runStep(plan, role, key) {
  const id = role.id;
  const label = taskLabel(key);
  const record = beginReceipt(
    id,
    "batch",
    `${plan.task ? "前台计划" : "本次批量"} · ${label}`,
  );
  let result = "failed";
  tokenStatus.value[id] = "waiting";
  try {
    const current = tokens.value.find((t) => t.id === id);
    if (
      !current ||
      current.roleId !== role.roleId ||
      current.server !== role.server ||
      persistence.stale ||
      persistence.conflict ||
      persistence.locked ||
      persistence.error
    )
      throw new Error("角色或工作台资料已变化，请重新核对");
    if (disposed || shouldStop.value) result = "stopped";
    else if (plan.task && isClosed(key)) {
      result = "skipped";
      addLog({
        time: new Date().toLocaleTimeString(),
        type: "warning",
        message: `${role.name} · ${label} 未到开放时间，已跳过`,
      });
    } else {
      const deps = createTaskDeps(plan, role);
      const actions = createActions(deps);
      const run = plan.task ? getScheduledTask(key, actions) : actions[key];
      const execute = () => {
        if (!plan.task) return run(...plan.args);
        if (key === "batchApplyLegion") return run(plan.legionApplyTargetId);
        return run(true);
      };
      if (selfLocking.has(key)) await execute();
      else await runWithDailyTaskLock(id, execute);
      const state = tokenStatus.value[id];
      result =
        shouldStop.value || disposed
          ? "stopped"
          : ["completed", "failed", "pending", "skipped", "stopped"].includes(
                state,
              )
            ? state
            : "pending";
    }
  } catch (error) {
    addLog({
      time: new Date().toLocaleTimeString(),
      type: "error",
      message: `${role.name} · ${label} 未完成，${error.message}`,
    });
    result = shouldStop.value ? "stopped" : "failed";
  } finally {
    tokenStatus.value[id] = result;
    record(result);
    recentResults.value = readReceipts().filter(
      (entry) => entry.mode === "batch",
    );
  }
  return result;
}

async function dispatchPlan(plan) {
  if (disposed || (isRunning.value && shouldStop.value)) return;
  if (!activePlans.size) shouldStop.value = false;
  if (plan.task) executingTaskIds.value.push(plan.taskId);
  activePlans.add(plan);
  const updateActive = () => {
    isRunning.value = activePlans.size > 0;
    activeRoleNames.value = [
      ...new Set(
        [...activePlans].flatMap((p) => p.roles.map((role) => role.name)),
      ),
    ];
  };
  updateActive();
  const label = plan.task?.name ?? taskLabel(plan.steps[0]);
  try {
    const outcomes = await Promise.allSettled(
      plan.roles.map((role) =>
        enqueueRole(role.id, async () => {
          let done = true;
          for (const key of plan.steps) {
            const result = await runStep(plan, role, key);
            if (result !== "completed") done = false;
            if (["failed", "stopped", "pending"].includes(result)) break;
          }
          return done;
        }),
      ),
    );
    const count = outcomes.filter(
      (entry) => entry.status === "fulfilled" && entry.value,
    ).length;
    const text = `${label} · ${count}/${outcomes.length} 个角色完成`;
    if (count === outcomes.length) message.success(text);
    else message.warning(`${text}，其余请查看执行记录，先核实进度`);
  } finally {
    activePlans.delete(plan);
    if (plan.task)
      executingTaskIds.value = executingTaskIds.value.filter(
        (id) => id !== plan.taskId,
      );
    updateActive();
  }
}

async function runImmediate(key, ...args) {
  if (isRunning.value) return;
  try {
    const plan = capturePlan(null, [key, ...args]);
    if (!(await confirmPlan(plan))) return;
    await dispatchPlan(plan);
  } catch (error) {
    planError(error);
  }
}

async function executeScheduledTask(task, manual = false) {
  if (
    executingTaskIds.value.includes(task.id) ||
    !scheduledTasks.value.includes(task)
  )
    return;
  try {
    const plan = capturePlan(task);
    if (manual) {
      if (!(await confirmPlan(plan)) || !scheduledTasks.value.includes(task))
        return;
    } else {
      if (
        task.approved &&
        JSON.stringify(task.approved) !== JSON.stringify(scopeOf(plan))
      ) {
        throw new Error(
          `${task.name} 的资源设置或角色已变化，请编辑并重新确认`,
        );
      }
      if (!task.approved)
        for (const role of plan.roles)
          role.settings = freeSettings(role.settings);
    }
    if (executingTaskIds.value.includes(task.id)) return;
    await dispatchPlan(plan);
  } catch (error) {
    planError(error);
  }
}

// 注: boxTypeOptions, fishTypeOptions 已从 @/utils/batch 导入

const openHelperModal = (type) => {
  helperType.value = type;
  showHelperModal.value = true;
};

// 批量功法残卷赠送相关方法
const clearRecipientError = () => {
  recipientIdError.value = "";
};

// 头像处理方法
const handleAvatarLoad = () => {
  isAvatarLoading.value = false;
  avatarLoadError.value = false;
};

const handleAvatarError = () => {
  isAvatarLoading.value = false;
  avatarLoadError.value = true;
};

const resetAvatarState = () => {
  isAvatarLoading.value = true;
  avatarLoadError.value = false;
};

const queryRecipientInfo = async () => {
  // 1. 输入验证
  if (!recipientIdInput.value || recipientIdInput.value === "") {
    recipientIdError.value = "请输入接收者ID";
    return;
  }

  const recipientId = Number(recipientIdInput.value);
  if (!Number.isSafeInteger(recipientId) || recipientId <= 0) {
    recipientIdError.value = "请输入有效的数字ID";
    return;
  }

  // 2. 检查选中账号
  if (selectedTokens.value.length === 0) {
    recipientIdError.value = "请先选择要操作的角色";
    return;
  }

  // 3. 初始化状态
  isQueryingRecipient.value = true;
  recipientIdError.value = "";
  recipientInfo.value = null;
  // 重置头像状态
  resetAvatarState();

  const firstTokenId = selectedTokens.value[0];
  const token = tokens.value.find((t) => t.id === firstTokenId);

  // 记录开始查询
  addLog({
    time: new Date().toLocaleTimeString(),
    message: `=== 开始查询接收者信息: 使用账号 ${token.name} (ID: ${firstTokenId}) ===`,
    type: "info",
  });

  try {
    const resp = await readPreview(firstTokenId, () =>
      tokenStore.sendMessageWithPromise(
        firstTokenId,
        "rank_getroleinfo",
        {
          bottleType: 0,
          includeBottleTeam: false,
          isSearch: false,
          roleId: recipientId,
        },
        10000,
      ),
    );
    if (Number(recipientIdInput.value) !== recipientId) return;

    // 兼容不同的响应结构
    const roleData = resp?.role || resp?.roleInfo;

    if (roleData) {
      // 构建完整的角色信息，移除等级和VIP字段
      recipientInfo.value = {
        roleId: roleData.roleId || roleData.role?.roleId,
        name: roleData.name || roleData.role?.name,
        // 添加头像URL
        avatarUrl:
          resp?.roleInfo?.headImg ||
          roleData?.headImg ||
          roleData?.role?.headImg ||
          "",
        // 战力转换为亿为单位
        power: (function (p) {
          const billion = 100000000;
          return (p / billion).toFixed(2);
        })(roleData.power || roleData.role?.power || 0),
        powerUnit: "亿",
        // 扩展更多角色信息
        serverName: roleData.serverName || roleData.role?.serverName || "",
        legionName: resp?.legionInfo?.name || "",
        legionId: resp?.legionInfo?.id || 0,
      };

      // 格式化角色名，处理特殊字符
      const displayName = recipientInfo.value.name || "未知角色";

      addLog({
        time: new Date().toLocaleTimeString(),
        message: `=== 查询成功: 找到角色 ${displayName} (ID: ${recipientInfo.value.roleId})，战力: ${recipientInfo.value.power}${recipientInfo.value.powerUnit} ===`,
        type: "success",
      });

      message.success("查询成功");
    } else {
      const errorMsg = "未找到该角色信息";
      recipientIdError.value = errorMsg;

      addLog({
        time: new Date().toLocaleTimeString(),
        message: `=== 查询失败: ${errorMsg} ===`,
        type: "error",
      });

      message.error(errorMsg);
    }
  } catch (error) {
    // 详细的错误处理
    console.error("查询接收者信息失败:", error);

    let errorMsg = "查询失败";
    let logType = "error";

    // 根据错误类型提供更友好的错误信息
    if (error.message.includes("连接失败")) {
      errorMsg = "WebSocket连接失败，请检查网络或账号状态";
    } else if (
      error.message.includes("timeout") ||
      error.message.includes("超时")
    ) {
      errorMsg = "查询超时，请稍后重试";
      logType = "warning";
    } else if (error.message.includes("200160")) {
      errorMsg = "功法系统未开启";
    } else {
      errorMsg = `查询失败: ${error.message}`;
    }

    recipientIdError.value = errorMsg;

    // 记录错误日志
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `=== ${errorMsg} ===`,
      type: logType,
    });

    // 显示用户友好的错误提示
    message.error(errorMsg);
  } finally {
    isQueryingRecipient.value = false;

    // 记录查询完成
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `=== 查询操作完成 ===`,
      type: "info",
    });
  }
};

const confirmLegacyGift = async () => {
  if (
    !recipientIdInput.value ||
    Number(recipientInfo.value?.roleId) !== Number(recipientIdInput.value)
  ) {
    message.error("请先查询并确认接收者信息");
    return;
  }

  if (!securityPassword.value) {
    message.error("请输入安全密码");
    return;
  }

  // 调用增强版批量赠送功能
  await runImmediate("batchLegacyGiftSendEnhanced");

  // 关闭模态框
  showLegacyGiftModal.value = false;
  // 清空安全密码
  securityPassword.value = "";
};

const executeHelper = () => {
  if (helperType.value !== "pointsBox") {
    if (helperSettings.count % 10 !== 0 || helperSettings.count < 10) {
      message.warning("消耗数量必须是10的整数倍，最小为10");
      return;
    }
  }
  showHelperModal.value = false;
  if (helperType.value === "box") {
    runImmediate("batchOpenBox");
  } else if (helperType.value === "fish") {
    runImmediate("batchFish");
  } else if (helperType.value === "recruit") {
    runImmediate("batchRecruit");
  } else if (helperType.value === "pointsBox") {
    runImmediate("batchOpenBoxByPoints");
  }
};

const openRedeemCodeModal = () => {
  batchDraft.value = clone(batchSettings);
  showRedeemCodeModal.value = true;
};
const saveRedeemCodeConfig = () =>
  saveBatchSettings({
    ...batchSettings,
    cdkCodes: batchDraft.value.cdkCodes || "",
    cdkPlatformType: batchDraft.value.cdkPlatformType || "h5",
  });
const executeRedeemCodes = async () => {
  if (!batchDraft.value.cdkCodes?.trim()) {
    message.error("请先填写兑换码");
    return;
  }
  if (!(await saveRedeemCodeConfig())) return;
  showRedeemCodeModal.value = false;
  await runImmediate("batchRedeemCodes");
};

// Dream Buy Modal Logic
const showDreamBuyModal = ref(false);
const dreamBuyList = ref([]);

// Black Market Purchase Modal Logic
const showBlackMarketPurchaseModal = ref(false);
const blackMarketPurchaseList = ref(createDefaultBlackMarketPurchaseList());

const openBlackMarketPurchaseModal = () => {
  blackMarketPurchaseList.value = normalizeBlackMarketPurchaseList(
    batchSettings.blackMarketPurchaseList?.length
      ? batchSettings.blackMarketPurchaseList
      : createDefaultBlackMarketPurchaseList(),
  ).map((item) => ({ ...item }));

  showBlackMarketPurchaseModal.value = true;
};

const addBlackMarketPurchaseItem = () => {
  blackMarketPurchaseList.value.push(createBlackMarketPurchaseEntry());
};

const applyBlackMarketCatalogItem = (index, itemId) => {
  blackMarketPurchaseList.value[index] = {
    ...blackMarketPurchaseList.value[index],
    ...createBlackMarketPurchaseEntry(itemId),
  };
};

const removeBlackMarketPurchaseItem = (index) => {
  blackMarketPurchaseList.value.splice(index, 1);
};

const resetBlackMarketPurchaseList = () => {
  blackMarketPurchaseList.value = createDefaultBlackMarketPurchaseList();
};

const saveBlackMarketPurchaseConfig = async () => {
  const normalized = normalizeBlackMarketPurchaseList(
    blackMarketPurchaseList.value,
  );

  if (normalized.length === 0) {
    message.error("请至少配置一项黑市采购条目");
    return;
  }

  if (
    await saveBatchSettings({
      ...batchSettings,
      blackMarketPurchaseList: normalized,
    })
  )
    showBlackMarketPurchaseModal.value = false;
};

const openDreamBuyModal = () => {
  // Load saved settings
  dreamBuyList.value = [...(batchSettings.dreamPurchaseList || [])];
  showDreamBuyModal.value = true;
};

const toggleDreamItem = (itemKey, checked) => {
  if (checked) {
    if (!dreamBuyList.value.includes(itemKey)) {
      dreamBuyList.value.push(itemKey);
    }
  } else {
    dreamBuyList.value = dreamBuyList.value.filter((k) => k !== itemKey);
  }
};

const saveDreamBuyConfig = async () => {
  if (
    await saveBatchSettings({
      ...batchSettings,
      dreamPurchaseList: [...dreamBuyList.value],
    })
  )
    showDreamBuyModal.value = false;
};

const selectGoldItems = () => {
  const newSelection = new Set(dreamBuyList.value);

  for (const merchantId in goldItemsConfig) {
    const items = goldItemsConfig[merchantId];
    items.forEach((index) => {
      newSelection.add(`${merchantId}-${index}`);
    });
  }

  dreamBuyList.value = Array.from(newSelection);
};

const selectAllItems = () => {
  const newSelection = new Set(dreamBuyList.value);

  for (const merchantId in merchantConfig) {
    const items = merchantConfig[merchantId].items;
    items.forEach((_, index) => {
      newSelection.add(`${merchantId}-${index}`);
    });
  }

  dreamBuyList.value = Array.from(newSelection);
};

const clearAllItems = () => {
  dreamBuyList.value = [];
};

// 注: formationOptions, bossTimesOptions 已从 @/utils/batch 导入

const loadSettings = (tokenId) => {
  try {
    const raw = appStorage.getItem(`daily-settings:${tokenId}`);
    return reviewedSettings({
      ...dailySettingsDefaults,
      ...JSON.parse(raw || "{}"),
    });
  } catch (error) {
    console.error("Failed to load settings:", error);
    return null;
  }
};

const openSettings = (token) => {
  currentSettingsTokenId.value = token.id;
  currentSettingsTokenName.value = token.name;
  const saved = loadSettings(token.id);
  const previous = JSON.parse(
    appStorage.getItem(`daily-settings:${token.id}`) || "{}",
  );
  if (!previous?.costsReviewed && costKeys.some((key) => previous?.[key]))
    message.info("已关闭旧版默认启用的消耗开关，请重新核对");
  if (!saved) {
    message.error("账号设置读取失败");
    return;
  }
  for (const key of Object.keys(currentSettings)) delete currentSettings[key];
  Object.assign(currentSettings, saved);
  showSettingsModal.value = true;
};

const saveSettings = async () => {
  if (currentSettingsTokenId.value) {
    appStorage.setItem(
      `daily-settings:${currentSettingsTokenId.value}`,
      JSON.stringify({ ...currentSettings, costsReviewed: true }),
    );
    if (await confirmSave(`已保存 ${currentSettingsTokenName.value} 的设置`))
      showSettingsModal.value = false;
  }
};

// Task Template Functions

const loadTaskTemplates = () => {
  const templates = appStorage.getItem("task-templates");
  const parsed = templates ? JSON.parse(templates) : [];
  taskTemplates.value = parsed;
  return parsed;
};

const openApplyTemplateModal = () => {
  // 加载模板列表
  loadTaskTemplates();
  // 重置选择
  selectedTemplateId.value = null;
  selectedTokensForApply.value = [];
  showApplyTemplateModal.value = true;
};

const handleSelectAllForApply = (checked) => {
  if (checked) {
    selectedTokensForApply.value = sortedTokens.value.map((token) => token.id);
  } else {
    selectedTokensForApply.value = [];
  }
};

async function reviewTemplate() {
  const template = loadTaskTemplates().find(
    (t) => t.id === selectedTemplateId.value,
  );
  if (!template) return;
  const ids = selectedRoleIds(selectedTokensForApply.value, tokens.value);
  if (ids.length !== selectedTokensForApply.value.length) {
    message.error("角色选择已变化，请重新核对");
    return;
  }
  const choice = await confirmRun(dialog, {
    title: "核对模板改动",
    details: "只更新下列角色的前台设置。本次不会运行任务，托管计划不变。",
    rows: ids.map((id) => {
      const before = loadSettings(id);
      const after = reviewedSettings({
        ...before,
        ...template.settings,
        costsReviewed: template.settings.costsReviewed === true,
      });
      const changes = Object.entries(template.settings).filter(
        ([key]) => before[key] !== after[key],
      );
      return {
        name: receiptName(id),
        text: `${changes.length} 项变化 · 消耗从 ${dailyCosts(before).join("、") || "无"} 改为 ${dailyCosts(after).join("、") || "无"}`,
      };
    }),
    submit: "确认应用",
  });
  if (choice === "confirm" && !disposed) {
    if (
      JSON.stringify(ids) !== JSON.stringify(selectedTokensForApply.value) ||
      selectedTemplateId.value !== template.id ||
      persistence.stale ||
      persistence.conflict ||
      persistence.locked
    ) {
      message.error("角色或模板已变化，请刷新后重新核对");
      return;
    }
    const count = applyTemplate();
    if (count && (await confirmSave(`已成功应用模板到 ${count} 个账号`)))
      showApplyTemplateModal.value = false;
  }
}

const applyTemplate = () => {
  if (!selectedTemplateId.value || selectedTokensForApply.value.length === 0) {
    message.error("请选择模板和要应用的账号");
    return;
  }

  // 找到选中的模板
  const templates = loadTaskTemplates();
  const template = templates.find((t) => t.id === selectedTemplateId.value);
  if (!template) {
    message.error("模板不存在");
    return;
  }

  // 应用模板到选中的账号
  let successCount = 0;
  selectedTokensForApply.value.forEach((tokenId) => {
    // 保存账号设置时同时保存模板ID
    const accountSettings = {
      ...loadSettings(tokenId),
      ...template.settings,
      costsReviewed: template.settings.costsReviewed === true,
      templateId: template.id, // 记录模板ID
    };
    appStorage.setItem(
      `daily-settings:${tokenId}`,
      JSON.stringify(accountSettings),
    );
    successCount++;
  });

  return successCount;
};

// Template Manager Functions
const openTemplateManagerModal = () => {
  // 加载模板列表
  loadTaskTemplates();
  showTemplateManagerModal.value = true;
};

const openEditTemplateModal = (template) => {
  // 加载模板数据到当前编辑模板
  currentTemplateId.value = template.id;
  currentTemplateName.value = template.name;
  Object.assign(
    currentTemplate,
    reviewedSettings({ ...templateDefaults, ...template.settings }),
  );
  showTaskTemplateModal.value = true;
};

const updateTaskTemplate = async () => {
  if (!currentTemplateName.value.trim()) {
    message.error("请输入模板名称");
    return;
  }

  // 找到并更新模板
  const templates = loadTaskTemplates();
  const templateIndex = templates.findIndex(
    (t) => t.id === currentTemplateId.value,
  );
  if (templateIndex === -1) {
    message.error("模板不存在");
    return;
  }

  // 更新模板
  templates[templateIndex] = {
    ...templates[templateIndex],
    name: currentTemplateName.value.trim(),
    settings: {
      ...currentTemplate,
      costsReviewed: true,
    },
    updatedAt: new Date().toISOString(),
  };

  // 保存模板到工作台
  appStorage.setItem("task-templates", JSON.stringify(templates));

  // 更新模板列表
  taskTemplates.value = templates;

  if (!(await confirmSave(`已更新模板 "${templates[templateIndex].name}"`)))
    return;
  showTaskTemplateModal.value = false;

  // 重置编辑状态
  resetTemplateForm();
};

const deleteTaskTemplate = async (templateId) => {
  // 确认删除
  // eslint-disable-next-line no-alert -- Preserve the existing native notification or confirmation flow.
  if (confirm("确定要删除这个模板吗？")) {
    // 找到并删除模板
    const templates = loadTaskTemplates();
    const filteredTemplates = templates.filter((t) => t.id !== templateId);

    // 保存模板到工作台
    appStorage.setItem("task-templates", JSON.stringify(filteredTemplates));

    // 更新模板列表
    taskTemplates.value = filteredTemplates;

    await confirmSave("模板已删除");
  }
};

const resetTemplateForm = () => {
  currentTemplateId.value = null;
  currentTemplateName.value = "";
  Object.assign(currentTemplate, templateDefaults);
};

const openAccountTemplateModal = () => {
  // 加载账号模板引用关系
  loadAccountTemplateReferences();
  showAccountTemplateModal.value = true;
};

const loadAccountTemplateReferences = () => {
  const templates = loadTaskTemplates();
  const references = [];

  // 遍历所有账号，获取其模板引用
  sortedTokens.value.forEach((token) => {
    const settingsStr = appStorage.getItem(`daily-settings:${token.id}`);
    if (settingsStr) {
      try {
        const settings = JSON.parse(settingsStr);
        const templateId = settings.templateId;
        const template = templates.find((t) => t.id === templateId);

        references.push({
          tokenId: token.id,
          tokenName: token.name,
          templateId,
          templateName: template ? template.name : "未引用模板",
        });
      } catch (e) {
        console.error(`解析账号 ${token.name} 的设置失败:`, e);
      }
    } else {
      // 没有设置的账号
      references.push({
        tokenId: token.id,
        tokenName: token.name,
        templateId: null,
        templateName: "未引用模板",
      });
    }
  });

  accountTemplateReferences.value = references;
  filteredAccountTemplates.value = references;
};

const filterAccountTemplates = () => {
  if (!selectedTemplateForFilter.value) {
    filteredAccountTemplates.value = accountTemplateReferences.value;
  } else {
    filteredAccountTemplates.value = accountTemplateReferences.value.filter(
      (item) => item.templateId === selectedTemplateForFilter.value,
    );
  }
};

const openNewTemplateModal = () => {
  // 重置表单，准备创建新模板
  resetTemplateForm();
  showTaskTemplateModal.value = true;
};

// 修改saveTaskTemplate函数，支持新增和编辑
const saveTaskTemplate = async () => {
  if (!currentTemplateName.value.trim()) {
    message.error("请输入模板名称");
    return;
  }

  const templates = loadTaskTemplates();

  if (currentTemplateId.value) {
    // 更新现有模板
    await updateTaskTemplate();
  } else {
    // 创建新模板
    const template = {
      id: Date.now().toString(),
      name: currentTemplateName.value.trim(),
      settings: {
        ...currentTemplate,
        costsReviewed: true,
      },
      createdAt: new Date().toISOString(),
    };

    // 添加新模板
    templates.push(template);
    appStorage.setItem("task-templates", JSON.stringify(templates));

    // 更新模板列表
    taskTemplates.value = templates;

    if (!(await confirmSave(`已保存模板 "${template.name}"`))) return;
    showTaskTemplateModal.value = false;

    // 重置表单
    resetTemplateForm();
  }
};

const currentRunningTokenId = ref(null);
const currentProgress = ref(0);
const logs = ref([]);
const logContainer = ref(null);
const autoScrollLog = ref(true);
const filterErrorsOnly = ref(false);
const errorCount = computed(() => {
  return logs.value.filter((log) => log.type === "error").length;
});

const filteredLogs = computed(() => {
  if (filterErrorsOnly.value) {
    return logs.value.filter((log) => log.type === "error");
  }
  return logs.value;
});

const currentRunningTokenName = computed(() => {
  const t = tokens.value.find((x) => x.id === currentRunningTokenId.value);
  return t ? t.name : "";
});

// Selection logic
const isAllSelected = computed(
  () =>
    selectedTokens.value.length === tokens.value.length &&
    tokens.value.length > 0,
);
const isIndeterminate = computed(
  () =>
    selectedTokens.value.length > 0 &&
    selectedTokens.value.length < tokens.value.length,
);

const handleSelectAll = (checked) => {
  if (checked) {
    selectedTokens.value = tokens.value.map((t) => t.id);
  } else {
    selectedTokens.value = [];
  }
};

const getStatusType = (tokenId) => {
  const status = tokenStatus.value[tokenId];
  if (status === "completed") return "success";
  if (status === "failed") return "error";
  if (status === "running") return "info";
  return "default";
};

const getStatusText = (tokenId) => {
  const status = tokenStatus.value[tokenId];
  if (status === "completed") return "已完成";
  if (status === "failed") return "失败";
  if (status === "stopped") return "已停止";
  if (status === "skipped") return "已跳过";
  if (status === "pending") return "待继续";
  if (status === "running") return "执行中";
  return "等待中";
};

// =====================
// Token分组管理相关方法
// =====================

/**
 * 创建新分组
 */
const createNewGroup = () => {
  if (!newGroupName.value.trim()) {
    message.warning("请输入分组名称");
    return;
  }

  const newGroup = tokenStore.createTokenGroup(
    newGroupName.value.trim(),
    newGroupColor.value,
  );

  // 添加选中的Token到新分组
  if (newGroupSelectedTokens.value.length > 0) {
    newGroupSelectedTokens.value.forEach((tokenId) => {
      tokenStore.addTokenToGroup(newGroup.id, tokenId);
    });
  }

  message.success("分组创建成功");
  newGroupName.value = "";
  newGroupColor.value = "#1677ff";
  newGroupSelectedTokens.value = [];
};

const selectAllNewGroup = () => {
  newGroupSelectedTokens.value = sortedTokens.value.map((t) => t.id);
};

const deselectAllNewGroup = () => {
  newGroupSelectedTokens.value = [];
};

/**
 * 删除分组
 */
const deleteGroup = (groupId) => {
  // eslint-disable-next-line no-alert -- Preserve the existing native notification or confirmation flow.
  if (confirm("确定要删除这个分组吗？分组中的token不会被删除。")) {
    tokenStore.deleteTokenGroup(groupId);
    message.success("分组已删除");
  }
};

/**
 * 保存编辑的分组
 */
const saveEditGroup = () => {
  if (!editingGroupId.value) return;

  if (!editingGroupName.value.trim()) {
    message.warning("请输入分组名称");
    return;
  }

  tokenStore.updateTokenGroup(editingGroupId.value, {
    name: editingGroupName.value.trim(),
    color: editingGroupColor.value,
  });

  message.success("分组已更新");
  editingGroupId.value = null;
  editingGroupName.value = "";
  editingGroupColor.value = "";
};

/**
 * 开始编辑分组
 */
const startEditGroup = (groupId) => {
  const group = tokenGroups.value.find((g) => g.id === groupId);
  if (group) {
    editingGroupId.value = groupId;
    editingGroupName.value = group.name;
    editingGroupColor.value = group.color;
  }
};

/**
 * 取消编辑分组
 */
const cancelEditGroup = () => {
  editingGroupId.value = null;
  editingGroupName.value = "";
  editingGroupColor.value = "";
};

/**
 * 切换分组选择状态
 */
const toggleGroupSelection = (groupId) => {
  const index = selectedGroups.value.indexOf(groupId);
  if (index > -1) {
    selectedGroups.value.splice(index, 1);
  } else {
    selectedGroups.value.push(groupId);
  }

  // 更新selectedTokens
  updateSelectedTokensFromGroups();
};

/**
 * 判断分组是否被选中
 */
const isGroupSelected = (groupId) => {
  return selectedGroups.value.includes(groupId);
};

/**
 * 根据选中的分组更新selectedTokens
 */
const updateSelectedTokensFromGroups = () => {
  const tokenIds = new Set();

  selectedGroups.value.forEach((groupId) => {
    const validTokenIds = tokenStore.getValidGroupTokenIds(groupId);
    validTokenIds.forEach((id) => tokenIds.add(id));
  });

  selectedTokens.value = Array.from(tokenIds);
};

/**
 * 一键清除所有分组选择
 */
const clearAllGroupSelection = () => {
  selectedGroups.value = [];
  selectedTokens.value = [];
};

/**
 * 添加token到分组
 */
const addTokenToSelectedGroup = (groupId, tokenId) => {
  tokenStore.addTokenToGroup(groupId, tokenId);
  message.success("已将token添加到分组");
};

/**
 * 从分组移除token
 */
const removeTokenFromSelectedGroup = (groupId, tokenId) => {
  tokenStore.removeTokenFromGroup(groupId, tokenId);
  message.success("已将token从分组移除");
};

/**
 * 获取分组中有效的token ID列表（用于模板中展示）
 */
const getValidGroupTokenIds = (groupId) => {
  return tokenStore.getValidGroupTokenIds(groupId);
};

/**
 * 获取分组中的token列表
 */

// 注: pickArenaTargetId, FISH_TARGET, ARENA_TARGET, getTodayStartSec, isTodayAvailable, calculateMonthProgress 已从 @/utils/batch 导入

const addLog = (log) => {
  // 添加日志数据到数组
  logs.value.push(log);

  // 限制logs数组大小，防止内存占用过大
  const maxLogEntries = batchSettings.maxLogEntries || 1000;
  if (logs.value.length > maxLogEntries) {
    logs.value = logs.value.slice(-maxLogEntries);
  }

  // 尝试DOM操作，但不依赖nextTick确保日志显示
  // 在后台运行时，浏览器可能会限制DOM操作
  try {
    if (logContainer.value && autoScrollLog.value) {
      // 直接尝试滚动，不使用nextTick
      logContainer.value.scrollTop = logContainer.value.scrollHeight;
    }
  } catch (error) {
    // 忽略DOM操作错误，确保日志数据仍然被记录
    console.warn("Failed to scroll log container:", error);
  }

  // 同时使用nextTick作为后备，确保在页面回到前台时能正确滚动
  nextTick(() => {
    try {
      if (logContainer.value && autoScrollLog.value) {
        logContainer.value.scrollTop = logContainer.value.scrollHeight;
      }
    } catch (error) {
      // 忽略错误
    }
  });
};

watch(autoScrollLog, (newValue) => {
  if (newValue && logContainer.value) {
    nextTick(() => {
      try {
        logContainer.value.scrollTop = logContainer.value.scrollHeight;
      } catch (error) {
        // 忽略DOM操作错误
        console.warn("Failed to scroll log container:", error);
      }
    });
  }
});

const copyLogs = () => {
  if (logs.value.length === 0) {
    message.warning("没有可复制的日志");
    return;
  }
  const logText = logs.value
    .map((log) => `${log.time} ${log.message}`)
    .join("\n");
  navigator.clipboard
    .writeText(logText)
    .then(() => {
      message.success("日志已复制到剪贴板");
    })
    .catch((err) => {
      message.error(`复制日志失败: ${err.message}`);
    });
};

const clearLogs = () => {
  logs.value = [];
  message.success("日志已清空");
};

const waitForConnection = async (
  tokenId,
  timeout = batchSettings.connectionTimeout,
) => {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const status = tokenStore.getWebSocketStatus(tokenId);
    if (status === "connected") return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
};

// 全局连接队列控制 - 限制并发连接数
const connectionQueue = reactive({ active: 0 });

const waitForConnectionSlot = async () => {
  while (connectionQueue.active >= batchSettings.maxActive) {
    if (shouldStop.value) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  if (shouldStop.value) {
    const error = new Error("批量任务已停止，取消等待连接槽位");
    error.interrupted = true;
    throw error;
  }
  connectionQueue.active++;
};

const releaseConnectionSlot = () => {
  if (connectionQueue.active > 0) {
    connectionQueue.active--;
  }
};

/**
 * Establish a connection and report whether this caller owns a queue slot.
 * @param {string} tokenId Account identity.
 * @param {number} maxRetries Whether connection retry is allowed.
 * @param {Function|null} onSlotChange Optional ownership notification.
 * @param {boolean} initializeBattle Whether the task needs battle initialization.
 * @returns {Promise<boolean>} True after connection initialization.
 */
const ensureConnection = async (
  tokenId,
  maxRetries = 2,
  onSlotChange = null,
  initializeBattle = true,
) => {
  const latestToken = tokens.value.find((t) => t.id === tokenId);
  if (!latestToken) {
    throw new Error(`Token not found: ${tokenId}`);
  }

  const status = tokenStore.getWebSocketStatus(tokenId);
  let connected = status === "connected";

  if (!connected) {
    // 等待连接槽位，限制并发连接数
    await waitForConnectionSlot();
    onSlotChange?.(true);

    addLog({
      time: new Date().toLocaleTimeString(),
      message: `正在连接... (队列: ${connectionQueue.active}/${batchSettings.maxActive})`,
      type: "info",
    });

    tokenStore.createWebSocketConnection(
      tokenId,
      latestToken.token,
      latestToken.wsUrl,
    );
    connected = await waitForConnection(tokenId);

    if (!connected && maxRetries > 0) {
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `连接超时，尝试重连...`,
        type: "warning",
      });

      tokenStore.closeWebSocketConnection(tokenId);
      await new Promise((r) => setTimeout(r, batchSettings.reconnectDelay));

      addLog({
        time: new Date().toLocaleTimeString(),
        message: `正在重连...`,
        type: "info",
      });

      const refreshedToken = tokens.value.find((t) => t.id === tokenId);
      tokenStore.createWebSocketConnection(
        tokenId,
        refreshedToken.token,
        refreshedToken.wsUrl,
      );

      connected = await waitForConnection(tokenId);
    }

    if (!connected) {
      // 连接失败，释放槽位
      try {
        tokenStore.closeWebSocketConnection(tokenId);
      } finally {
        releaseConnectionSlot();
        onSlotChange?.(false);
      }
      throw new Error("连接失败 (重试后仍超时)");
    }
  }

  // 连接成功，槽位保持占用，直到任务完成后手动释放
  if (!initializeBattle) return true;

  // Initialize Game Data (Critical for Battle Version and Session)
  try {
    // Fetch Role Info first (Standard flow)
    await tokenStore.sendMessageWithPromise(
      tokenId,
      "role_getroleinfo",
      {},
      5000,
    );

    // Fetch Battle Version
    const res = await tokenStore.sendMessageWithPromise(
      tokenId,
      "fight_startlevel",
      {},
      5000,
    );
    if (res?.battleData?.version) {
      tokenStore.setBattleVersion(res.battleData.version, tokenId);
    }
  } catch (e) {
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `初始化数据失败: ${e.message}`,
      type: "warning",
    });
  }

  return true;
};

// One adapter handles exactly one role. Do not let legacy finally blocks
// disconnect a pre-existing game session or release another role's queue slot.
function createTaskDeps(plan, role) {
  const settings = plan.batch;
  let ownsSlot = false;
  const store = Object.create(tokenStore, {
    closeWebSocketConnection: {
      value: (id) => {
        if (id === role.id && ownsSlot) tokenStore.closeWebSocketConnection(id);
      },
    },
  });
  const cancelled = computed({
    get: () => disposed || shouldStop.value,
    set: (value) => {
      if (value) shouldStop.value = true;
    },
  });
  return {
    selectedTokens: ref([role.id]),
    tokens,
    tokenStatus,
    isRunning: ref(false),
    shouldStop: cancelled,
    ensureConnection: (id, retries, notify, battle) =>
      ensureConnection(
        id,
        retries,
        (owned) => {
          ownsSlot = owned;
          notify?.(owned);
        },
        battle,
      ),
    releaseConnectionSlot: () => {
      if (ownsSlot) releaseConnectionSlot();
      ownsSlot = false;
    },
    connectionQueue,
    batchSettings: settings,
    tokenStore: store,
    addLog,
    message: {
      info: message.info,
      error: message.error,
      warning: message.warning,
      success: () => {},
    },
    currentRunningTokenId,
    delayConfig: {
      command: settings.commandDelay,
      task: settings.taskDelay,
      action: settings.actionDelay,
      battle: settings.battleDelay,
      refresh: settings.refreshDelay,
      long: settings.longDelay,
    },
    logs,
    logContainer,
    autoScrollLog,
    nextTick,
    currentSettings: role.settings,
    helperSettings: plan.helper,
    weirdTowerMaxClimb: ref(plan.towerLimit),
    recipientIdInput: ref(plan.helper?.receiverId),
    recipientInfo: ref(plan.recipient),
    securityPassword: ref(plan.password),
    giftQuantity: ref(plan.helper?.quantity),
    pickArenaTargetId,
    getTodayStartSec,
    isTodayAvailable,
    calculateMonthProgress,
    loadSettings: () => role.settings,
  };
}

const { queryLegionById } = createTasksHangUp({ tokenStore });

// 营地挑战模式选择
const campChallengeMode = ref("pet");
const campChallengeModeOptions = [
  { label: "挑战宠物", value: "pet" },
  { label: "随机挑战人员", value: "random" },
  { label: "领取任务奖励", value: "claim" },
];
const campChallengeModeLabel = computed(() => {
  return (
    campChallengeModeOptions.find((o) => o.value === campChallengeMode.value)
      ?.label || ""
  );
});
const onCampChallengeModeChange = async (val) => {
  campChallengeMode.value = val;
  if (val === "pet") {
    await runImmediate("batchCampChallengePet");
  } else if (val === "claim") {
    await runImmediate("batchCampClaimTasks");
  } else {
    await runImmediate("batchCampChallenge");
  }
};

// 盐杯竞猜 pick 选择
const footballPick = ref(3);
const footballPickOptions = [
  { label: "主胜", value: 1 },
  { label: "平局", value: 2 },
  { label: "客胜", value: 3 },
];
const footballPickLabel = computed(() => {
  return (
    footballPickOptions.find((o) => o.value === footballPick.value)?.label || ""
  );
});
const onFootballPickChange = async (val) => {
  footballPick.value = val;
  await runImmediate("batchFootballBet", val);
};

const startBatch = async ({
  selectedTokens,
  tokens,
  isRunning,
  shouldStop,
  tokenStatus,
  ensureConnection,
  releaseConnectionSlot,
  tokenStore,
  batchSettings,
  loadSettings,
}) => {
  if (isRunning.value || selectedTokens.value.length === 0) return;

  isRunning.value = true;
  shouldStop.value = false;

  // Reset status
  selectedTokens.value.forEach((id) => {
    tokenStatus.value[id] = "waiting";
  });

  // 并行执行任务，但通过connectionQueue限制并发连接数
  const taskPromises = selectedTokens.value.map(async (tokenId) => {
    if (shouldStop.value) return;

    tokenStatus.value[tokenId] = "running";

    const token = tokens.value.find((t) => t.id === tokenId);
    if (!token) {
      tokenStatus.value[tokenId] = "failed";
      addLog({
        time: new Date().toLocaleTimeString(),
        message: "账号已移除，跳过执行",
        type: "error",
      });
      return;
    }
    let ownsSlot = false;
    try {
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `=== 开始执行: ${token.name} ===`,
        type: "info",
      });
      await ensureConnection(tokenId, 2, (owned) => {
        ownsSlot = owned;
      });
      const runner = new DailyTaskRunner(tokenStore, {
        commandDelay: batchSettings.commandDelay,
        taskDelay: batchSettings.taskDelay,
      });
      const result = await runner.run(
        tokenId,
        {
          shouldStop: () => shouldStop.value,
          onLog: (log) =>
            addLog({ ...log, message: `${token.name}: ${log.message}` }),
          onProgress: (progress) =>
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name}: 服务器每日任务完成并领奖 ${progress}%`,
              type: "info",
            }),
        },
        loadSettings(tokenId),
      );
      tokenStatus.value[tokenId] = result.incomplete ? "pending" : "completed";
      addLog({
        time: new Date().toLocaleTimeString(),
        message: result.incomplete
          ? `=== ${token.name} 本轮结束，${result.incomplete} 个步骤待继续 ===`
          : `=== ${token.name} 执行完成 ===`,
        type: result.incomplete ? "warning" : "success",
      });
    } catch (error) {
      tokenStatus.value[tokenId] = error.interrupted ? "stopped" : "failed";
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `${token.name}: ${error.message}`,
        type: error.interrupted ? "warning" : "error",
      });
    } finally {
      if (ownsSlot) {
        try {
          tokenStore.closeWebSocketConnection(tokenId);
        } finally {
          releaseConnectionSlot();
        }
      }
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `${token.name} 连接清理结束  (队列: ${connectionQueue.active}/${batchSettings.maxActive})`,
        type: "info",
      });
    }
  });

  try {
    await Promise.all(taskPromises);
  } finally {
    isRunning.value = false;
    currentRunningTokenId.value = null;
  }
};

const stopBatch = () => {
  shouldStop.value = true;
  addLog({
    time: new Date().toLocaleTimeString(),
    message: "正在停止...",
    type: "warning",
  });
};
</script>

<style scoped>
.batch-daily-tasks {
  padding: 20px;
  height: 100vh;
  box-sizing: border-box;
  overflow: hidden;
}

.main-layout {
  display: flex;
  gap: 20px;
  height: 100%;
  overflow: hidden;
}

.left-column {
  flex: 1;
  overflow-y: auto;
  min-width: 0;
  padding-right: 8px;
}

.right-column {
  width: 400px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  height: 700px;
}

.page-header {
  display: grid;
  gap: 12px;
  margin-bottom: 16px;
}
.page-header h2 {
  margin: 0 0 4px;
}
.page-header p,
.batch-receipts p {
  margin: 6px 0;
  line-height: 1.6;
}
.batch-tools {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  overflow-wrap: anywhere;
}
.batch-tools :deep(.n-upload) {
  width: auto;
}
.batch-progress {
  position: sticky;
  top: 0;
  background: var(--bg-primary, #fff);
  z-index: 3;
  padding: 10px;
  border: 1px solid var(--border-light, #dedede);
  border-radius: 10px;
  margin-bottom: 12px;
}
.batch-receipts {
  margin-top: 16px;
  max-height: 270px;
  overflow: auto;
  overflow-wrap: anywhere;
}
.batch-receipts summary {
  cursor: pointer;
  font-weight: 600;
}
.batch-receipts a {
  color: var(--primary-color, #208c80);
}
.batch-hint {
  margin: 12px 0;
}
.sort-buttons :deep(.n-button-group) {
  flex-wrap: wrap;
  gap: 4px;
}
.token-row,
.token-item {
  min-width: 0;
  overflow-wrap: anywhere;
  flex-wrap: wrap;
}
.token-item {
  display: flex;
  align-items: center;
}

.log-card {
  height: 100%;
  display: flex;
  flex-direction: column;
}

.custom-card-header {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.card-title {
  font-size: 16px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.log-header-controls {
  display: flex;
  align-items: center;
  gap: 12px;
  justify-content: flex-end;
  flex-wrap: nowrap;
}

/* Cron Parser Styles */
.cron-parser {
  margin-top: 12px;
  padding: 12px;
  background-color: var(--bg-tertiary);
  border-radius: 8px;
}

.cron-validation {
  margin-bottom: 12px;
  padding: 8px;
  border-radius: 4px;
}

.cron-validation.success {
  background-color: rgba(24, 160, 88, 0.12);
}

.cron-validation.error {
  background-color: rgba(235, 87, 87, 0.12);
}

.cron-next-runs h4 {
  margin: 0 0 8px 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}

.cron-next-runs ul {
  list-style: none;
  padding: 0;
  margin: 0;
}

.cron-next-runs li {
  padding: 6px 0;
  font-size: 13px;
  color: var(--text-secondary);
  border-bottom: 1px solid var(--border-color);
}

.cron-next-runs li:last-child {
  border-bottom: none;
}

.log-card :deep(.n-card__content) {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.log-header-controls {
  display: flex;
  align-items: center;
  gap: 8px;
}

.log-container {
  flex: 1;
  overflow-y: auto;
  background: #f5f5f5;
  padding: 10px;
  border-radius: 4px;
  margin-top: 10px;
  font-family: monospace;
  min-height: 200px;
}

.log-item {
  margin-bottom: 4px;
  font-size: 12px;
}

.log-item.error {
  color: #d03050;
}

.log-item.success {
  color: #18a058;
}

.log-item.warning {
  color: #f0a020;
}

.log-item.info {
  color: #333;
}

.time {
  color: #999;
  margin-right: 8px;
}

.token-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-right: 8px;
}

/* Settings Modal Styles */
.settings-grid {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.setting-item {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.setting-label {
  font-size: 14px;
  color: #666;
}

.setting-switches {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.switch-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 0;
  border-bottom: 1px solid #eee;
}

.switch-row:last-child {
  border-bottom: none;
}

.switch-label {
  font-size: 14px;
  color: #666;
}

.weird-tower-count-input {
  width: 86px;
  flex-shrink: 0;
}

.weird-tower-count-unit {
  display: inline-flex;
  align-items: center;
  height: 28px;
  color: #666;
  font-size: 14px;
}

/* Responsive Design */
@media (max-width: 1200px) {
  .right-column {
    width: 380px;
  }
}

@media (max-width: 992px) {
  .batch-daily-tasks {
    height: auto;
    overflow: visible;
  }

  .main-layout {
    flex-direction: column;
    height: auto;
    overflow: visible;
  }

  .left-column {
    overflow-y: visible;
    padding-right: 0;
  }

  .right-column {
    width: 100%;
    height: auto;
    flex-shrink: 0;
  }

  .log-container {
    height: 300px;
    min-height: 300px;
  }
}

@media (max-width: 768px) {
  .batch-daily-tasks {
    padding: 12px;
    height: auto;
    overflow: visible;
  }

  .main-layout {
    height: auto;
    overflow: visible;
    flex-direction: column;
  }

  .left-column {
    overflow: visible;
    padding-right: 0;
    flex: none;
    height: auto;
  }

  .right-column {
    height: auto;
    width: 100%;
    flex: none;
  }

  .page-header {
    display: flex;
    flex-direction: column;
    gap: 12px;
    align-items: stretch;
  }

  .page-header .actions {
    display: flex;
    gap: 8px;
  }

  .log-card {
    height: auto !important;
  }

  .log-card :deep(.n-card__content) {
    flex: none !important;
    overflow: visible !important;
    display: block !important;
  }

  .log-container {
    height: 300px;
    min-height: 300px;
    flex: none !important;
  }

  .log-header-controls {
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
  }

  /* 批量功法残卷赠送样式 */
  .recipient-info:hover {
    transform: translateY(-2px);
    box-shadow: 0 6px 16px rgba(0, 0, 0, 0.12);
  }

  /* 头像悬停效果 */
  .avatar-container:hover {
    transform: scale(1.05);
    box-shadow: 0 6px 16px rgba(102, 126, 234, 0.3);
  }

  /* 加载动画 */
  @keyframes spin {
    0% {
      transform: rotate(0deg);
    }

    100% {
      transform: rotate(360deg);
    }
  }

  /* Token分组管理样式 */
  .group-selection-section {
    padding: 12px;
    background-color: #f5f7fa;
    border-radius: 8px;
    border: 1px solid #e5e7eb;
  }

  .group-tag {
    padding: 8px 12px;
    border-radius: 6px;
    cursor: pointer;
    transition: all 0.3s ease;
    user-select: none;
    text-align: center;
    font-weight: 500;
  }

  .group-tag:hover {
    transform: translateY(-2px);
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
  }

  .group-tag-selected {
    color: white;
    font-weight: 600;
  }

  /* 响应式设计 */
  @media (max-width: 600px) {
    .recipient-info {
      flex-direction: column;
      align-items: center;
      text-align: center;
    }

    .avatar-container {
      margin-bottom: 12px;
    }
  }
}
</style>
