<template>
  <div class="token-import-page" :class="{ embedded }">
    <div class="container">
      <!-- 页面头部 -->
      <div v-if="!embedded" class="page-header">
        <div class="header-content">
          <div class="header-top">
            <img src="/icons/xiaoyugan.png" alt="XYZW" class="brand-logo" />
            <!-- 主题切换按钮 -->
            <ThemeToggle />
          </div>
          <h1>游戏Token管理</h1>
        </div>
      </div>

      <!-- 限流等待提示 -->
      <NAlert
        v-if="rateLimitWaiting"
        type="warning"
        style="margin-bottom: 16px"
      >
        {{ rateLimitMessage }}
      </NAlert>

      <section
        v-if="renewTarget"
        ref="renewBanner"
        class="today-ui saved-roles"
        tabindex="-1"
      >
        <strong
          >重新验证 · {{ renewTarget.name }} · {{ renewTarget.server }}</strong
        >
        <div>
          请使用原登录方式，核对相同区服和角色。保存后还需在托管计划中更新凭据，并确认是否恢复计划和常驻。
        </div>
        <div class="tools">
          <button class="btn primary" @click="startRenewal">
            {{ renewLabel }}
          </button>
          <button class="btn" @click="showPlan(renewTarget.id)">
            核对凭据及计划
          </button>
        </div>
      </section>
      <!-- Token导入区域 -->
      <a-modal
        class="token-import-modal"
        :visible="showImportForm"
        @cancel="requestImportChange()"
        width="min(52rem, calc(100vw - 24px))"
        :footer="false"
        :default-visible="!tokenStore.hasTokens"
      >
        <template #title>
          <h2>
            <NIcon>
              <Add />
            </NIcon>
            添加角色
          </h2>
        </template>
        <div class="card-header">
          <p v-if="renewing">
            请重新选择 {{ renewing.name }} ·
            {{ renewing.server }}，仅更新该角色。
          </p>
          <p v-else>平时从哪里登录？</p>
          <n-radio-group
            :value="importMethod"
            :disabled="!!renewing || submitting"
            @update:value="requestImportChange"
            class="import-method-tabs"
            size="small"
          >
            <n-radio-button value="wxQrcode"> 微信扫码获取 </n-radio-button>
            <n-radio-button value="dyWxQrcode"> 抖音版·微信扫 </n-radio-button>
            <n-radio-button value="dyQrcode"> 抖音 App 扫码 </n-radio-button>
            <n-radio-button value="mobile"> 手机号验证码 </n-radio-button>
          </n-radio-group>
          <p class="advanced">已有 Token 或登录文件</p>
          <n-radio-group
            :value="importMethod"
            :disabled="!!renewing || submitting"
            @update:value="requestImportChange"
            class="import-method-tabs"
            size="small"
          >
            <n-radio-button value="manual"> 手动输入 </n-radio-button>
            <n-radio-button value="url"> URL获取 </n-radio-button>
            <n-radio-button value="bin"> BIN多角色获取 </n-radio-button>
            <n-radio-button value="singlebin"> BIN单角色获取 </n-radio-button>
          </n-radio-group>
        </div>

        <div v-if="!renewing" class="config-import-bar">
          <span class="config-import-tip">
            {{
              databasePage
                ? "确认导入后，角色和登录凭据会加密存入数据库。"
                : "当前为静态预览，刷新后不会保留新角色。"
            }}
          </span>
          <n-upload
            :show-file-list="false"
            accept=".json"
            :custom-request="handleImportConfigFile"
          >
            <n-button size="small" type="info" ghost>
              <template #icon>
                <NIcon>
                  <CloudUpload />
                </NIcon>
              </template>
              导入配置
            </n-button>
          </n-upload>
        </div>
        <div v-if="showImportForm" class="card-body">
          <ManualTokenForm
            @cancel="requestImportChange()"
            @ok="showImportResult"
            @staged="staged = $event"
            @saving="submitting = $event"
            v-if="importMethod === 'manual'"
          />
          <UrlTokenForm
            @cancel="requestImportChange()"
            @ok="showImportResult"
            @staged="staged = $event"
            @saving="submitting = $event"
            v-if="importMethod === 'url'"
          />
          <WxQrcodeForm
            v-if="isQrMethod(importMethod)"
            :key="importMethod"
            :method="importMethod"
            @cancel="requestImportChange()"
            @ok="showImportResult"
            @staged="staged = $event"
            @saving="submitting = $event"
          />
          <MobileTokenForm
            @cancel="requestImportChange()"
            @ok="showImportResult"
            @staged="staged = $event"
            @saving="submitting = $event"
            v-if="importMethod === 'mobile'"
          />
          <BinTokenForm
            @cancel="requestImportChange()"
            @ok="showImportResult"
            @staged="staged = $event"
            @saving="submitting = $event"
            v-if="importMethod === 'bin'"
          />
          <SingleBinTokenForm
            @cancel="requestImportChange()"
            @ok="showImportResult"
            @staged="staged = $event"
            @saving="submitting = $event"
            v-if="importMethod === 'singlebin'"
          />
        </div>
      </a-modal>

      <section
        v-if="savedRoles.length"
        class="today-ui saved-roles"
        aria-live="polite"
        aria-label="角色保存结果"
      >
        <strong
          >{{ databasePage ? "已保存" : "临时添加" }}
          {{ savedRoles.length }} 个角色 ·
          {{
            databasePage ? "同步只查询进度，不执行任务" : "静态预览，刷新后失效"
          }}</strong
        >
        <div v-for="role of savedRoles" :key="role.id">
          {{ role.name }} · {{ role.server }} · {{ planSummary(role) }}
        </div>
        <div class="tools">
          <button class="btn primary" @click="syncSaved">
            同步这 {{ savedRoles.length }} 个角色
          </button>
          <button class="text-btn" @click="savedIds = []">收起</button>
        </div>
      </section>
      <!-- Token列表 -->
      <div v-if="tokenStore.hasTokens" class="tokens-section">
        <div class="section-header">
          <div class="section-main">
            <div class="section-title-row">
              <h2>我的Token列表 ({{ tokenStore.gameTokens.length }}个)</h2>
              <n-radio-group v-model:value="viewMode" size="small">
                <n-radio-button value="list">列表</n-radio-button>
                <n-radio-button value="card">卡片</n-radio-button>
              </n-radio-group>
            </div>
            <n-button-group size="small" class="sort-buttons">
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
                :type="sortConfig.field === 'createdAt' ? 'primary' : 'default'"
              >
                创建时间 {{ getSortIcon("createdAt") }}
              </n-button>
              <n-button
                @click="toggleSort('lastUsed')"
                :type="sortConfig.field === 'lastUsed' ? 'primary' : 'default'"
              >
                最后使用 {{ getSortIcon("lastUsed") }}
              </n-button>
            </n-button-group>
          </div>
          <div class="header-actions">
            <span class="multi-game-selection-count">
              {{ isOpeningMultiGame ? "正在准备" : "已选" }}
              {{ multiGameSelectedTokenIds.size }} 个
            </span>
            <n-button
              size="small"
              :disabled="isOpeningMultiGame"
              @click="selectAllMultiGameTokens"
            >
              {{ allMultiGameTokensSelected ? "已全选" : "全选" }}
            </n-button>
            <n-button
              size="small"
              :disabled="
                multiGameSelectedTokenIds.size === 0 || isOpeningMultiGame
              "
              @click="clearMultiGameTokenSelection"
            >
              清空
            </n-button>
            <n-button
              type="warning"
              :disabled="
                multiGameSelectedTokenIds.size === 0 || isOpeningMultiGame
              "
              :loading="isOpeningMultiGame"
              @click="openSelectedGames"
            >
              <template #icon>
                <NIcon>
                  <GameController />
                </NIcon>
              </template>
              批量进入游戏（{{ multiGameSelectedTokenIds.size }}）
            </n-button>
            <n-button type="info" @click="openGame">
              <template #icon>
                <NIcon>
                  <GameController />
                </NIcon>
              </template>
              打开游戏
            </n-button>
            <n-button type="success" @click="goToDashboard">
              <template #icon>
                <NIcon>
                  <List />
                </NIcon>
              </template>
              批量功能
            </n-button>
            <n-button type="warning" @click="goToPushingLevels">
              <template #icon>
                <NIcon>
                  <Rocket />
                </NIcon>
              </template>
              主线推关
            </n-button>

            <n-button
              v-if="!showImportForm"
              type="primary"
              @click="showImportForm = true"
            >
              <template #icon>
                <NIcon>
                  <Add />
                </NIcon>
              </template>
              添加Token
            </n-button>

            <n-dropdown
              trigger="click"
              :options="bulkOptions"
              @select="handleBulkAction"
            >
              <n-button>
                <template #icon>
                  <NIcon>
                    <Menu />
                  </NIcon>
                </template>
                批量操作
              </n-button>
            </n-dropdown>
          </div>
        </div>

        <OnlineControls
          :scoped="!!selectedMultiGameTokens.length"
          :ids="
            (selectedMultiGameTokens.length
              ? selectedMultiGameTokens
              : tokenStore.gameTokens
            ).map((t) => t.id)
          "
        />
        <div class="tokens-grid" v-if="viewMode === 'card'">
          <a-card
            v-for="(gameToken, tokenIndex) in sortedTokens"
            :key="gameToken.id"
            draggable="true"
            @dragstart="handleDragStart(tokenIndex, $event)"
            @dragover="handleDragOver($event)"
            @drop="handleDrop(tokenIndex, $event)"
            class="token-card"
            :class="{
              active: selectedTokenId === gameToken.id,
            }"
          >
            <template #title>
              <a-space class="token-name" align="center">
                <span
                  class="multi-game-token-checkbox"
                  @click.stop
                  @mousedown.stop
                  @dragstart.stop.prevent
                >
                  <n-checkbox
                    :checked="multiGameSelectedTokenIds.has(gameToken.id)"
                    :disabled="isOpeningMultiGame"
                    :aria-label="`选择 ${gameToken.name} 批量进入游戏`"
                    @click.stop
                    @update:checked="
                      (checked) =>
                        setMultiGameTokenSelected(gameToken.id, checked)
                    "
                  />
                </span>
                <n-avatar
                  v-if="gameToken.avatar"
                  :src="gameToken.avatar"
                  round
                  size="small"
                  fallback-src="/icons/xiaoyugan.png"
                />
                {{ gameToken.name }}
                <a-tag
                  :color="getServerTagColor(gameToken.id)"
                  v-if="gameToken.server"
                  >{{ gameToken.server }}</a-tag
                >
                <!-- 连接状态指示器 -->
                <a-badge
                  :status="getTokenStyle(gameToken.id)"
                  :text="getConnectionStatusText(gameToken.id)"
                />
                <!-- 连接状态文字 -->
                <!-- <a-tag color="green">
                  {{ getConnectionStatusText(token.id) }}
                </a-tag> -->
              </a-space>
            </template>
            <template #extra>
              <n-dropdown
                :options="getTokenActions(gameToken)"
                @select="(key) => handleTokenAction(key, gameToken)"
              >
                <n-button text :aria-label="`管理 ${gameToken.name}`">
                  <template #icon>
                    <NIcon>
                      <EllipsisHorizontal />
                    </NIcon>
                  </template>
                </n-button>
              </n-dropdown>
            </template>

            <template #default>
              <div class="token-display">
                <span class="token-label">Token:</span>
                <code class="token-value">{{
                  maskToken(gameToken.token)
                }}</code>
              </div>

              <!-- 备注信息 -->
              <div
                v-if="editingRemark === gameToken.id"
                class="token-remark token-remark-edit"
                @click.stop
              >
                <span class="remark-label">备注：</span>
                <n-input
                  v-model:value="tempRemarks[gameToken.id]"
                  type="textarea"
                  :rows="2"
                  placeholder="添加备注信息..."
                  @blur="saveRemark(gameToken)"
                  @keyup.enter="saveRemark(gameToken)"
                  @keyup.esc="cancelEditRemark()"
                  autofocus
                />
              </div>
              <div
                v-else
                class="token-remark"
                @click.stop="startEditRemark(gameToken)"
              >
                <span class="remark-label">备注：</span>
                <span class="remark-value">{{
                  gameToken.remark || "点击添加备注"
                }}</span>
                <NIcon style="margin-left: 4px; color: var(--text-tertiary)">
                  <Create />
                </NIcon>
              </div>

              <a-button
                :loading="refreshingTokens.has(gameToken.id)"
                @click.stop="refreshToken(gameToken)"
              >
                <template #icon>
                  <NIcon>
                    <Refresh />
                  </NIcon>
                </template>
                {{ gameToken.sourceUrl ? "刷新" : "重新获取" }}
              </a-button>

              <div class="token-timestamps">
                <div class="timestamp-item">
                  <span class="timestamp-label">创建：</span>
                  <span class="timestamp-value">{{
                    formatTime(gameToken.createdAt)
                  }}</span>
                </div>
                <div class="timestamp-item">
                  <span class="timestamp-label">使用：</span>
                  <span class="timestamp-value">{{
                    formatTime(gameToken.lastUsed)
                  }}</span>
                </div>
              </div>

              <!-- 存储类型信息 -->
              <div class="storage-info">
                <div class="storage-item">
                  <span class="storage-label">存储类型：</span>
                  <n-tag
                    size="small"
                    :type="isPermanentToken(gameToken) ? 'success' : 'warning'"
                  >
                    {{ isPermanentToken(gameToken) ? "长期有效" : "临时存储" }}
                  </n-tag>
                </div>

                <!-- 升级选项（仅对临时存储的token显示） -->
                <div
                  v-if="!isPermanentToken(gameToken)"
                  class="storage-upgrade"
                >
                  <n-button
                    size="tiny"
                    type="success"
                    ghost
                    @click.stop="upgradeTokenToPermanent(gameToken)"
                  >
                    <template #icon>
                      <NIcon>
                        <Star />
                      </NIcon>
                    </template>
                    升级为长期有效
                  </n-button>
                </div>
              </div>
            </template>
            <template #actions>
              <n-button @click.stop="showPlan(gameToken.id)">托管计划</n-button>
              <n-button
                type="primary"
                size="large"
                block
                :aria-label="`切换到 ${gameToken.name}`"
                @click.stop="selectToken(gameToken)"
              >
                <template #icon>
                  <NIcon>
                    <Home />
                  </NIcon>
                </template>
                我来操作
              </n-button>
            </template>
          </a-card>
        </div>

        <!-- List View -->
        <div class="tokens-list" v-else>
          <n-card
            v-for="(gameToken, tokenIndex) in sortedTokens"
            :key="gameToken.id"
            draggable="true"
            @dragstart="handleDragStart(tokenIndex, $event)"
            @dragover="handleDragOver($event)"
            @drop="handleDrop(tokenIndex, $event)"
            size="small"
            style="margin-bottom: 8px"
            hoverable
            :class="{ active: selectedTokenId === gameToken.id }"
          >
            <n-space justify="space-between" align="center">
              <!-- Info -->
              <n-space align="center" :size="6">
                <span
                  class="multi-game-token-checkbox"
                  @click.stop
                  @mousedown.stop
                  @dragstart.stop.prevent
                >
                  <n-checkbox
                    :checked="multiGameSelectedTokenIds.has(gameToken.id)"
                    :disabled="isOpeningMultiGame"
                    :aria-label="`选择 ${gameToken.name} 批量进入游戏`"
                    @click.stop
                    @update:checked="
                      (checked) =>
                        setMultiGameTokenSelected(gameToken.id, checked)
                    "
                  />
                </span>
                <!-- 连接状态 - 移动到最前端显示 -->
                <div style="min-width: 65px">
                  <a-badge
                    :status="getTokenStyle(gameToken.id)"
                    :text="getConnectionStatusText(gameToken.id)"
                  />
                </div>
                <!-- Avatar -->
                <n-avatar
                  v-if="gameToken.avatar"
                  :src="gameToken.avatar"
                  round
                  size="small"
                  fallback-src="/icons/xiaoyugan.png"
                />

                <!-- Token基本信息 -->
                <div style="min-width: 100px">
                  <div
                    style="
                      display: flex;
                      align-items: center;
                      flex-wrap: wrap;
                      gap: 2px;
                    "
                  >
                    <span style="font-weight: bold; font-size: 0.95em">{{
                      gameToken.name
                    }}</span>
                    <n-tag
                      size="small"
                      :type="getServerTagType(gameToken.id)"
                      v-if="gameToken.server"
                      >{{ gameToken.server }}</n-tag
                    >
                    <!-- 备注信息 - 显示在服务器信息后面 -->
                    <div
                      v-if="editingRemark === gameToken.id"
                      style="
                        font-size: 0.75em;
                        display: flex;
                        align-items: center;
                        gap: 4px;
                      "
                      @click.stop
                    >
                      <i
                        class="i-mdi:note-outline"
                        style="margin-right: 1px"
                      ></i>
                      <n-input
                        v-model:value="tempRemarks[gameToken.id]"
                        size="small"
                        placeholder="添加备注..."
                        @blur="saveRemark(gameToken)"
                        @keyup.enter="saveRemark(gameToken)"
                        @keyup.esc="cancelEditRemark()"
                        autofocus
                        style="width: 150px"
                      />
                    </div>
                    <div
                      v-else
                      style="
                        font-size: 0.75em;
                        color: var(--text-secondary);
                        white-space: nowrap;
                        overflow: hidden;
                        text-overflow: ellipsis;
                        cursor: pointer;
                        display: flex;
                        align-items: center;
                        gap: 4px;
                      "
                      @click.stop="startEditRemark(gameToken)"
                    >
                      <i
                        class="i-mdi:note-outline"
                        style="margin-right: 1px"
                      ></i>
                      {{ gameToken.remark || "点击添加备注" }}
                      <NIcon
                        style="font-size: 0.8em; color: var(--text-tertiary)"
                      >
                        <Create />
                      </NIcon>
                    </div>
                  </div>
                </div>
              </n-space>

              <!-- Actions -->
              <n-space>
                <n-button size="small" @click.stop="showPlan(gameToken.id)"
                  >托管计划</n-button
                >
                <!-- 存储类型 -->
                <n-tag
                  size="small"
                  :type="isPermanentToken(gameToken) ? 'success' : 'warning'"
                >
                  {{ isPermanentToken(gameToken) ? "长期" : "临时" }}
                </n-tag>

                <!-- 升级选项（仅对临时存储的token显示） -->
                <n-button
                  v-if="!isPermanentToken(gameToken)"
                  size="small"
                  type="success"
                  ghost
                  @click.stop="upgradeTokenToPermanent(gameToken)"
                >
                  <template #icon>
                    <NIcon>
                      <Star />
                    </NIcon>
                  </template>
                  升级
                </n-button>

                <n-button
                  size="small"
                  type="primary"
                  :aria-label="`切换到 ${gameToken.name}`"
                  @click.stop="selectToken(gameToken)"
                >
                  <template #icon>
                    <NIcon>
                      <Home />
                    </NIcon>
                  </template>
                  我来操作
                </n-button>
                <n-button
                  size="small"
                  @click.stop="refreshToken(gameToken)"
                  :loading="refreshingTokens.has(gameToken.id)"
                >
                  <template #icon>
                    <NIcon>
                      <Refresh />
                    </NIcon>
                  </template>
                  刷新
                </n-button>
                <n-dropdown
                  :options="getTokenActions(gameToken)"
                  @select="(key) => handleTokenAction(key, gameToken)"
                >
                  <n-button
                    size="small"
                    :aria-label="`管理 ${gameToken.name}`"
                    circle
                    @click.stop
                  >
                    <template #icon>
                      <NIcon>
                        <EllipsisHorizontal />
                      </NIcon>
                    </template>
                  </n-button>
                </n-dropdown>
              </n-space>
            </n-space>
          </n-card>
        </div>
      </div>

      <!-- 空状态 -->
      <a-empty v-if="!tokenStore.hasTokens && !showImportForm">
        <template #image>
          <i class="mdi:bed-empty"></i>
        </template>
        还没有导入任何Token
        <a-button type="link" @click="openshowImportForm"
          >打开Token管理</a-button
        >
      </a-empty>
    </div>

    <!-- 编辑Token模态框 -->
    <n-modal
      v-model:show="showEditModal"
      preset="card"
      title="编辑Token"
      style="width: 500px"
    >
      <n-form
        ref="editFormRef"
        :model="editForm"
        :rules="editRules"
        label-placement="left"
        label-width="80px"
      >
        <n-form-item label="名称" path="name">
          <n-input v-model:value="editForm.name" />
        </n-form-item>
        <n-form-item label="Token字符串" path="token">
          <n-input
            v-model:value="editForm.token"
            type="textarea"
            :rows="3"
            placeholder="粘贴Token字符串..."
            clearable
          />
        </n-form-item>
        <n-form-item label="服务器">
          <n-input v-model:value="editForm.server" />
        </n-form-item>
        <n-form-item label="WebSocket地址">
          <n-input v-model:value="editForm.wsUrl" />
        </n-form-item>
        <n-form-item label="备注">
          <n-input
            v-model:value="editForm.remark"
            type="textarea"
            :rows="2"
            placeholder="添加备注信息..."
          />
        </n-form-item>
      </n-form>

      <template #footer>
        <div class="modal-actions">
          <n-button @click="showEditModal = false"> 取消 </n-button>
          <n-button type="primary" @click="saveEdit"> 保存 </n-button>
        </div>
      </template>
    </n-modal>
  </div>
</template>

<script setup>
import {
  Add,
  CloudUpload,
  Copy,
  Create,
  DownloadOutline,
  EllipsisHorizontal,
  GameController,
  Home,
  List,
  Menu,
  Refresh,
  Rocket,
  Star,
  SyncCircle,
  TrashBin,
} from "@vicons/ionicons5";
import lz4 from "lz4js";
import { NAlert, NIcon, useDialog, useMessage } from "naive-ui";
import { computed, h, onMounted, onUnmounted, reactive, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import OnlineControls from "@/components/Today/OnlineControls.vue";
import { useRoleOnline } from "@/composables/useRoleOnline";
import useIndexedDB from "@/hooks/useIndexedDB";
import {
  confirmBackupRestore,
  confirmCredentialExport,
  confirmTokenImport,
} from "@/persistence/importDialogs";
import { appStorage, databasePage, flushWorkspace } from "@/persistence/store";

import { launchStorage } from "@/persistence/temporary";
import { $emit } from "@/stores/events/index.ts";
import { selectedTokenId, useTokenStore } from "@/stores/tokenStore";
import { api, roleProof } from "@/tasks/api";
import { gameTime } from "@/tasks/plan";
import {
  buildRoleBin,
  downloadBinFile,
  getBinPayload,
  getRoleBinFileName,
} from "@/utils/binFile";
import { validateBackup } from "@/utils/fullBackup";
import { prepareMultiGameLaunch } from "@/utils/gameLauncher";
import {
  pruneTokenSelection,
  selectAllTokenIds,
  toggleTokenSelection,
} from "@/utils/gameSelection";
import { scheduleAuthUserRequest, transformToken } from "@/utils/token";
import {
  canRefreshMethod,
  isDouyinMethod,
  isPermanentToken,
  isQrMethod,
  usesBinRefresh,
} from "@/utils/tokenImport";
import {
  generateBinFromCombUser,
  refreshTokenFromCombUser,
  roleIndexFromServerId,
} from "@/utils/wechatForceLogout";
import BinTokenForm from "./BinTokenForm.vue";
import ManualTokenForm from "./ManualTokenForm.vue";
import MobileTokenForm from "./MobileTokenForm.vue";
import SingleBinTokenForm from "./SingleBinTokenForm.vue";
import UrlTokenForm from "./UrlTokenForm.vue";
import WxQrcodeForm from "./WxQrcodeForm.vue";
// 接收路由参数
const props = defineProps({
  embedded: Boolean,
  token: String,
  name: String,
  server: String,
  wsUrl: String,
  api: String,
  auto: Boolean,
});
const emit = defineEmits(["select"]);
const { getArrayBuffer, storeArrayBuffer, deleteArrayBuffer } = useIndexedDB();
const router = useRouter();
const route = useRoute();
const message = useMessage();
const dialog = useDialog();
const tokenStore = useTokenStore();
const online = useRoleOnline();

// 限流等待状态
const rateLimitWaiting = ref(false);
const rateLimitMessage = ref("");

// 响应式数据
const showImportForm = ref(false);
const isImporting = ref(false);
const showEditModal = ref(false);

const editFormRef = ref(null);
const editingToken = ref(null);
const importMethod = ref(
  databasePage && !tokenStore.hasTokens ? "wxQrcode" : "manual",
);
const refreshingTokens = ref(new Set());
const renewBanner = ref();
const renewTarget = computed(() => {
  const id = route.query.renew;
  if (!id || route.query.manage !== "true") return null;
  const local = tokenStore.gameTokens.find((r) => r.id === id);
  const managed = online.managed(id);
  if (!local && !managed) return null;
  return {
    id,
    name: local?.name || managed?.name || id,
    server: local?.server || managed?.server || "未标注区服",
    roleId: local?.roleId ?? managed?.gameId,
    importMethod: local?.importMethod || "wxQrcode",
    serverId: local?.serverId,
  };
});
const renewing = ref(null);
provide("renewingRole", renewing);
const renewLabel = computed(
  () =>
    ({
      mobile: "用手机重新登录",
      bin: "重新选择 BIN",
      manual: "更新原角色 Token",
      url: "从原地址刷新",
    })[renewTarget.value?.importMethod] || "重新扫码",
);
watch(
  () => renewTarget.value?.id,
  async (id) => {
    if (!id) return;
    await nextTick();
    renewBanner.value?.focus();
  },
  { immediate: true },
);
function startRenewal() {
  const target = renewTarget.value;
  if (!target) return;
  const role = tokenStore.gameTokens.find((r) => r.id === target.id);
  if (role?.importMethod === "url" && role.sourceUrl) return refreshToken(role);
  if (
    role &&
    (!target.roleId || ["manual", "url"].includes(target.importMethod))
  )
    return editToken(role);
  renewing.value = target;
  importMethod.value =
    ["bin", "mobile"].includes(target.importMethod) ||
    isQrMethod(target.importMethod)
      ? target.importMethod
      : "wxQrcode";
  showImportForm.value = true;
}
const staged = ref(0);
const submitting = ref(false);
const savedIds = ref([]);
const enrolledIds = ref([]);
const savedRoles = computed(() =>
  tokenStore.gameTokens.filter((r) => savedIds.value.includes(r.id)),
);
function planSummary(role) {
  const managed = online.managed(role.id);
  if (!databasePage) return "仅本页可用";
  if (online.backend?.unreachable.value) return "托管状态未知，请稍后核对";
  if (!managed)
    return enrolledIds.value.includes(role.id)
      ? "已授权免费托管，等待排程"
      : "仅保存资料，未开启托管";
  const next = Math.min(
    ...Object.values(managed.upcoming ?? {}).filter(
      (t) => Number.isSafeInteger(t) && t > 0,
    ),
  );
  return [
    managed.plan.enabled ? "已开启托管" : "计划已暂停",
    managed.plan.keepOnline ? "全天常驻" : "非常驻",
    managed.renewal?.enabled ? "可自动续期" : "未开启续期",
    managed.plan.enabled
      ? Number.isFinite(next)
        ? `下次 ${gameTime(next)}`
        : managed.scheduleError
          ? "排程异常"
          : "等待排程"
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
function showPlan(id) {
  router.push({ path: "/", query: { plan: id } });
}
function syncSaved() {
  router.push({
    path: "/",
    query: { syncIds: savedRoles.value.map((r) => r.id) },
  });
}
function showImportResult(ids, hosted = [], notify = true) {
  renewing.value = null;
  savedIds.value = ids;
  enrolledIds.value = hosted;
  staged.value = 0;
  submitting.value = false;
  showImportForm.value = false;
  if (notify)
    message.success(
      `${(databasePage ? "已保存 " : "已临时添加 ") + ids.length} 个角色`,
    );
}
function requestImportChange(method) {
  if (submitting.value || method === importMethod.value) return;
  function proceed() {
    staged.value = 0;
    if (method) importMethod.value = method;
    else {
      showImportForm.value = false;
      renewing.value = null;
    }
  }
  if (!staged.value) return proceed();
  dialog.warning({
    title: "离开当前导入方式？",
    content: `未保存的 ${staged.value} 个选择将丢失，已保存资料不受影响。`,
    positiveText: "放弃待选",
    negativeText: "继续编辑",
    onPositiveClick: proceed,
  });
}
// 从工作台读取上次的视图模式，默认为列表视图
const viewMode = ref(appStorage.getItem("tokenViewMode") || "list");
const dragIndex = ref(null);
const multiGameSelectedTokenIds = ref(new Set());
const isOpeningMultiGame = ref(false);

// 备注编辑状态管理
const editingRemark = ref(null); // 当前正在编辑备注的tokenId
const tempRemarks = ref({}); // 临时保存编辑中的备注内容

// 监听视图模式变化，保存到工作台
watch(viewMode, (newViewMode) => {
  appStorage.setItem("tokenViewMode", newViewMode);
});

// 排序状态管理 - 从工作台读取上次的排序设置
const savedSortConfig = appStorage.getItem("tokenSortConfig");
const sortConfig = ref(
  savedSortConfig
    ? JSON.parse(savedSortConfig)
    : {
        field: "createdAt", // 排序字段：name, server, createdAt, lastUsed
        direction: "asc", // 排序方向：asc, desc
      },
);

// 排序后的游戏角色Token列表
const sortedTokens = computed(() => {
  if (sortConfig.value.field === "manual") {
    return tokenStore.gameTokens;
  }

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

const selectedMultiGameTokens = computed(() =>
  sortedTokens.value.filter((token) =>
    multiGameSelectedTokenIds.value.has(token.id),
  ),
);
const allMultiGameTokensSelected = computed(
  () =>
    sortedTokens.value.length > 0 &&
    selectedMultiGameTokens.value.length === sortedTokens.value.length,
);

function setMultiGameTokenSelected(tokenId, checked) {
  multiGameSelectedTokenIds.value = toggleTokenSelection(
    multiGameSelectedTokenIds.value,
    tokenId,
    checked,
  );
}

function selectAllMultiGameTokens() {
  multiGameSelectedTokenIds.value = selectAllTokenIds(sortedTokens.value);
}

function clearMultiGameTokenSelection() {
  multiGameSelectedTokenIds.value = new Set();
}

watch(
  () => tokenStore.gameTokens.map((token) => token.id),
  () => {
    multiGameSelectedTokenIds.value = pruneTokenSelection(
      multiGameSelectedTokenIds.value,
      tokenStore.gameTokens,
    );
  },
);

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

const handleDragStart = (index, event) => {
  dragIndex.value = index;
  event.dataTransfer.effectAllowed = "move";
  // 可以在这里设置拖拽时的预览图等
};

const handleDragOver = (event) => {
  event.preventDefault(); // 允许放置
  event.dataTransfer.dropEffect = "move";
};

const handleDrop = (index, event) => {
  event.preventDefault();
  if (dragIndex.value === null || dragIndex.value === index) return;

  // 使用当前显示的列表（sortedTokens）来进行重新排序
  // 这样可以确保用户看到的顺序就是最终保存的顺序
  const currentTokens = [...sortedTokens.value];
  const draggedItem = currentTokens[dragIndex.value];

  // 移动元素
  currentTokens.splice(dragIndex.value, 1);
  currentTokens.splice(index, 0, draggedItem);

  // 更新 store
  tokenStore.gameTokens = currentTokens;

  // 切换到手动排序模式，防止自动排序打乱顺序
  sortConfig.value.field = "manual";
  // 保存排序设置
  appStorage.setItem("tokenSortConfig", JSON.stringify(sortConfig.value));

  dragIndex.value = null;
  message.success("Token 顺序已更新");
};

// 编辑表单
const editForm = reactive({
  name: "",
  token: "",
  server: "",
  wsUrl: "",
  remark: "",
});

const editRules = {
  name: [{ required: true, message: "请输入Token名称", trigger: "blur" }],
  token: [{ required: true, message: "请输入Token字符串", trigger: "blur" }],
};

const bulkOptions = [
  { label: "刷新所有Token", key: "refreshAll" },
  { label: "更新token信息", key: "updateInfo" },
  { label: "导出所有Token", key: "export" },
  { label: "导入Token文件", key: "import" },
  { label: "清理过期Token", key: "clean" },
  { label: "断开所有连接", key: "disconnect" },
  { label: "清除所有Token", key: "clear" },
];

/**
 * 手动打开Token管理卡片
 */
const openshowImportForm = () => {
  showImportForm.value = true;
};
defineExpose({ openImport: openshowImportForm });

// 刷新Token
const refreshToken = async (token) => {
  refreshingTokens.value.add(token.id);

  try {
    if (token.importMethod === "url") {
      // 有源URL的token - 从URL重新获取（使用限流）
      const data = await scheduleAuthUserRequest(async () => {
        let response;

        const isLocalUrl =
          token.sourceUrl.startsWith(window.location.origin) ||
          token.sourceUrl.startsWith("/") ||
          token.sourceUrl.startsWith("http://localhost") ||
          token.sourceUrl.startsWith("http://127.0.0.1");

        if (isLocalUrl) {
          response = await fetch(token.sourceUrl);
        } else {
          try {
            response = await fetch(token.sourceUrl, {
              method: "GET",
              headers: {
                Accept: "application/json",
              },
              mode: "cors",
            });
          } catch (corsError) {
            throw new Error(
              `跨域请求被阻止。请确保目标服务器支持CORS。错误详情: ${corsError.message}`,
            );
          }
        }

        if (!response.ok) {
          throw new Error(
            `请求失败: ${response.status} ${response.statusText}`,
          );
        }

        const result = await response.json();

        if (!result.token) {
          throw new Error("返回数据中未找到token字段");
        }

        return result;
      });

      // 更新token信息
      tokenStore.updateToken(token.id, {
        token: data.token,
        server: data.server || token.server,
        lastRefreshed: Date.now(),
      });

      await flushWorkspace();
      message.success("工作台凭据已更新，托管凭据需另行核对");
    } else if (
      (!isDouyinMethod(token.importMethod) && token.combUser) ||
      token.importMethod === "wxForceLogout"
    ) {
      if (!token.combUser) {
        throw new Error("该账号未保存 combUser，无法自动刷新");
      }
      const refreshed = await refreshTokenFromCombUser(token.combUser, {
        serverId: token.serverId,
        roleIndex: token.roleIndex,
        roleId: token.roleId,
      });
      tokenStore.updateToken(token.id, {
        token: refreshed.token,
        serverId: refreshed.role.serverId,
        roleId: refreshed.role.roleId,
        roleIndex: roleIndexFromServerId(refreshed.role.serverId),
        lastRefreshed: Date.now(),
      });
      await flushWorkspace();
      message.success("工作台凭据已更新，托管凭据需另行核对");
    } else if (usesBinRefresh(token.importMethod)) {
      let userToken = await getArrayBuffer(token.id);
      let usedOldKey = false;
      if (!userToken && !isDouyinMethod(token.importMethod)) {
        userToken = await getArrayBuffer(token.name);
        usedOldKey = true;
      }
      if (!userToken)
        throw new Error(
          isQrMethod(token.importMethod)
            ? "未找到登录凭据，请重新扫码导入"
            : "未找到登录凭据，请重新导入",
        );
      const newToken = await transformToken(userToken);
      tokenStore.updateToken(token.id, {
        token: newToken,
        lastRefreshed: Date.now(),
      });
      if (usedOldKey) {
        if (!(await storeArrayBuffer(token.id, userToken)))
          throw new Error("登录资料未保存");
        await deleteArrayBuffer(token.name);
      }
      await flushWorkspace();
      message.success("工作台凭据已更新，托管凭据需另行核对");
    } else {
      dialog.info({
        title: "重新获取Token",
        content: `Token "${token.name}" 没有可用的自动刷新凭据。

请选择以下操作：
1. 重新手动导入新的Token
2. 尝试重新连接现有Token`,
        positiveText: "重新导入",
        negativeText: "重新连接",
        onPositiveClick: () => {
          editToken(token);
        },
        onNegativeClick: () => {
          // 断开现有连接
          if (tokenStore.getWebSocketStatus(token.id) === "connected") {
            tokenStore.closeWebSocketConnection(token.id);
          }

          // 尝试重新连接
          setTimeout(() => {
            tokenStore.createWebSocketConnection(
              token.id,
              token.token,
              token.wsUrl,
            );
            message.info("正在尝试重新连接...");
          }, 500);
        },
      });
      return;
    }

    // 如果当前token有连接，需要重新连接
    if (tokenStore.getWebSocketStatus(token.id) === "connected") {
      tokenStore.closeWebSocketConnection(token.id);
      setTimeout(() => {
        const updated = tokenStore.gameTokens.find(
          (item) => item.id === token.id,
        );
        if (updated)
          tokenStore.createWebSocketConnection(
            updated.id,
            updated.token,
            updated.wsUrl,
          );
      }, 500);
    }
    return true;
  } catch (error) {
    message.error(error.message || "Token刷新失败");
    return false;
  } finally {
    refreshingTokens.value.delete(token.id);
    // 关闭限流等待提示
    rateLimitWaiting.value = false;
  }
};

// 升级Token为长期有效
const upgradeTokenToPermanent = (token) => {
  dialog.warning({
    title: "升级为长期有效",
    content: `确认要将Token "${token.name}" 升级为长期有效吗？升级后该Token将不会因24小时未使用而被自动清理。`,
    positiveText: "确认升级",
    negativeText: "取消",
    onPositiveClick: async () => {
      const success = tokenStore.upgradeTokenToPermanent(token.id);
      try {
        await flushWorkspace();
      } catch {
        message.error("保存未确认，请重试");
        return;
      }
      if (success) {
        message.success(`Token "${token.name}" 已升级为长期有效！`);
      } else {
        message.error("升级失败，该Token可能已经是长期有效状态");
      }
    },
  });
};

const selectToken = (token, forceReconnect = false) => {
  // 如果有备注正在编辑，保存备注并取消编辑
  if (editingRemark.value) {
    saveCurrentRemark();
    return;
  }

  if (props.embedded) {
    if (tokenStore.selectToken(token.id, forceReconnect)) emit("select", token);
    return;
  }

  const isAlreadySelected = selectedTokenId.value === token.id;
  const connectionStatus = getConnectionStatus(token.id);

  // 降噪日志已移除

  // 如果已经选中且已连接，断开连接
  if (
    isAlreadySelected &&
    connectionStatus === "connected" &&
    !forceReconnect
  ) {
    // 断开连接
    tokenStore.closeWebSocketConnection(token.id);
    message.success(`已断开 ${token.name} 的连接`);
    return;
  }

  // 如果未选中但已连接，断开连接
  if (
    !isAlreadySelected &&
    connectionStatus === "connected" &&
    !forceReconnect
  ) {
    // 断开连接
    tokenStore.closeWebSocketConnection(token.id);
    message.success(`已断开 ${token.name} 的连接`);
    return;
  }

  // 如果已经选中但正在连接，也不执行操作
  if (
    isAlreadySelected &&
    connectionStatus === "connecting" &&
    !forceReconnect
  ) {
    message.info(`${token.name} 正在连接中...`);
    return;
  }

  // 选择token（带智能连接判断）
  const result = tokenStore.selectToken(token.id, forceReconnect);

  if (result) {
    if (forceReconnect) {
      message.success(`强制重连：${token.name}`);
    } else if (isAlreadySelected) {
      message.success(`重新连接：${token.name}`);
    } else {
      message.success(`已选择：${token.name}`);
    }
  } else {
    message.error(`选择Token失败：${token.name}`);
  }
};

const getConnectionStatus = (tokenId) => {
  return tokenStore.getWebSocketStatus(tokenId);
};

const getConnectionStatusText = (tokenId) => {
  const c = online.connection(tokenId);
  if (!c.local || c.retryAt || tokenStore.isKeptOnline(tokenId))
    return online.label(tokenId);
  const status = getConnectionStatus(tokenId);
  const statusMap = {
    connected: "已连接",
    connecting: "连接中...",
    disconnected: "已断开",
    error: "连接错误",
    disconnecting: "断开中...",
  };
  return statusMap[status] || "未连接";
};

const getTokenStyle = (tokenId) => {
  const c = online.connection(tokenId);
  if (c.state === "online") return "success";
  if (c.retryAt || c.state === "connecting") return "warning";
  const status = getConnectionStatus(tokenId);
  const statusMap = {
    connected: "success",
    connecting: "warning",
    disconnected: "danger",
    error: "danger",
    disconnecting: "warning",
  };
  return statusMap[status] || "danger";
};

const getServerTagType = (tokenId) => {
  const status = getConnectionStatus(tokenId);
  // 连接成功时服务器标签使用绿色，其他状态保持红色
  return status === "connected" ? "success" : "error";
};

const getServerTagColor = (tokenId) => {
  const status = getConnectionStatus(tokenId);
  // 连接成功时服务器标签使用绿色，其他状态保持红色
  return status === "connected" ? "green" : "red";
};

const getTokenActions = (token) => {
  const actions = [
    {
      label: "编辑",
      key: "edit",
      icon: () => h(NIcon, null, { default: () => h(Create) }),
    },
    {
      label: "复制Token",
      key: "copy",
      icon: () => h(NIcon, null, { default: () => h(Copy) }),
    },
    {
      label: "下载 BIN",
      key: "download-bin",
      icon: () => h(NIcon, null, { default: () => h(DownloadOutline) }),
    },
  ];

  // 根据Token类型添加刷新选项
  if (token.importMethod === "url" && token.sourceUrl) {
    actions.push({
      label: "从URL刷新",
      key: "refresh-url",
      icon: () => h(NIcon, null, { default: () => h(SyncCircle) }),
    });
  } else {
    actions.push({
      label: "重新获取",
      key: "refresh",
      icon: () => h(NIcon, null, { default: () => h(Refresh) }),
    });
  }

  if (online.managed(token.id)) {
    actions.push(
      { label: "暂停托管并下线", key: "suspend" },
      { label: "撤销托管并移除", key: "revoke" },
    );
  }
  actions.push(
    { type: "divider" },
    {
      label: "删除",
      key: "delete",
      icon: () => h(NIcon, null, { default: () => h(TrashBin) }),
      props: { style: { color: "#e74c3c" } },
    },
  );

  return actions;
};

const handleTokenAction = async (key, token) => {
  switch (key) {
    case "edit":
      editToken(token);
      break;
    case "copy":
      copyToken(token);
      break;
    case "download-bin":
      confirmCredentialExport(dialog, () => downloadTokenBin(token));
      break;
    case "refresh":
      // 重新获取Token
      refreshToken(token);
      break;
    case "refresh-url":
      // URL获取的Token刷新
      refreshToken(token);
      break;
    case "suspend":
    case "revoke":
    case "delete":
      manageRole(token, key);
      break;
  }
};

const editToken = (token) => {
  editingToken.value = token;
  Object.assign(editForm, {
    name: token.name,
    token: token.token,
    server: token.server || "",
    wsUrl: token.wsUrl || "",
    remark: token.remark || "",
  });
  showEditModal.value = true;
};

const saveEdit = async () => {
  if (!editFormRef.value || !editingToken.value) return;

  try {
    editForm.name = editForm.name.trim();
    editForm.token = editForm.token.trim();
    await editFormRef.value.validate();

    tokenStore.updateToken(editingToken.value.id, {
      name: editForm.name,
      token: editForm.token,
      server: editForm.server,
      wsUrl: editForm.wsUrl,
      remark: editForm.remark,
    });

    await flushWorkspace();
    message.success("Token信息已更新");
    showEditModal.value = false;
    editingToken.value = null;
  } catch (error) {
    message.error("未确认保存，请检查输入和数据库连接");
  }
};

const copyToken = async (token) => {
  try {
    await navigator.clipboard.writeText(token.token);
    message.success("Token已复制到剪贴板");
  } catch (error) {
    message.error("复制失败");
  }
};

const downloadTokenBin = async (token) => {
  try {
    let sourceBin;
    if (!isDouyinMethod(token.importMethod) && token.combUser) {
      sourceBin = generateBinFromCombUser(token.combUser, token.serverId);
    } else {
      sourceBin = await getArrayBuffer(token.id);
      if (!sourceBin && !isDouyinMethod(token.importMethod))
        sourceBin = await getArrayBuffer(token.name);
      if (!sourceBin) {
        throw new Error("该账号未保存 BIN 登录凭据，无法下载");
      }
    }

    const payload = getBinPayload(sourceBin);
    const serverId = token.serverId ?? payload.serverId;
    if (serverId === undefined || serverId === null || serverId === "") {
      throw new Error("BIN 登录凭据缺少区服信息");
    }

    const bin = buildRoleBin(payload, serverId);
    const fileName = getRoleBinFileName({
      serverId,
      roleId: token.roleId ?? token.id,
      name: token.name,
    });
    downloadBinFile(fileName, bin);
    message.success(`已开始下载: ${fileName}`);
  } catch (error) {
    console.error("下载 BIN 失败:", error);
    message.error(error.message || "下载 BIN 失败");
  }
};

// 快速编辑备注功能
const startEditRemark = (token) => {
  editingRemark.value = token.id;
  tempRemarks.value[token.id] = token.remark || "";
};

// 保存备注的通用函数
const saveCurrentRemark = async () => {
  if (!editingRemark.value) return;

  const editingTokenId = editingRemark.value;
  const remark = tempRemarks.value[editingTokenId] || "";
  tokenStore.updateToken(editingTokenId, {
    remark,
  });
  editingRemark.value = null;
  await flushWorkspace().then(
    () => message.success("备注已保存"),
    () => message.error("备注未确认保存，请重试"),
  );
};

const saveRemark = () => {
  saveCurrentRemark();
};

const cancelEditRemark = () => {
  editingRemark.value = null;
};

function manageRole(token, action) {
  const role = online.managed(token.id);
  const remove = action === "delete";
  const pause = action === "suspend";
  if (!remove && !role) return message.warning("托管状态已更改，请刷新后重试");
  const detail = remove
    ? "仅移除工作台角色、登录凭据和关联的角色设置。不会撤销托管，原计划和续期授权仍可能运行。"
    : pause
      ? "关闭定时任务和常驻，保留角色、计划与续期授权。需手动恢复。"
      : "撤销后台凭据、计划和续期授权，再移除工作台角色与凭据。当日已用额度仍保留。";
  const card = dialog.warning({
    title: remove
      ? "仅移除工作台角色"
      : pause
        ? "暂停托管并下线"
        : "撤销托管并移除",
    content: [
      token.name,
      token.server,
      planSummary(token),
      detail,
      "已发出的操作无法撤回。",
    ]
      .filter(Boolean)
      .join(" · "),
    positiveText: remove ? "确定删除" : pause ? "确定暂停" : "确认撤销并移除",
    negativeText: "取消",
    async onPositiveClick() {
      if (card.loading) return false;
      card.loading = true;
      let revoked = false;
      try {
        if (pause) {
          await api("batch-plan", {
            ...roleProof(role),
            changes: { enabled: false, keepOnline: false },
          });
          tokenStore.closeWebSocketConnection(token.id);
          message.success("已暂停托管，角色与原计划已保留");
        } else {
          if (!remove) {
            await api("revoke", roleProof(role));
            revoked = true;
          }
          await tokenStore.removeToken(token.id);
          message.success(
            revoked
              ? "已撤销托管并移除工作台资料"
              : "已移除工作台资料，托管授权未更改",
          );
        }
      } catch (e) {
        message.error(
          (revoked ? "已撤销托管，工作台资料移除未确认。" : "操作未确认。") +
            (e.message || "请刷新后重试"),
        );
        if (remove) return false;
      } finally {
        card.loading = false;
        if (!remove) void online.backend?.refresh();
      }
    },
  });
}

// 批量刷新有自动刷新方式的角色
const refreshAllTokens = async () => {
  if (!tokenStore.gameTokens.length) {
    message.warning("没有可刷新的Token");
    return;
  }

  const tokensToRefresh = tokenStore.gameTokens.filter((token) =>
    canRefreshMethod(token.importMethod),
  );
  const manualTokens = tokenStore.gameTokens.filter(
    (token) => token.importMethod === "manual",
  );

  if (tokensToRefresh.length === 0) {
    message.warning("没有支持自动刷新的Token");
    return;
  }

  // 显示确认对话框
  dialog.warning({
    title: "批量刷新Token",
    content: "确定要刷新所有支持自动刷新的Token吗?",
    positiveText: "开始刷新",
    negativeText: "取消",
    onPositiveClick: async () => {
      try {
        let successCount = 0;
        let failCount = 0;

        // 显示进度提示
        const loadingMessage = message.loading(
          `正在批量刷新Token (0/${tokensToRefresh.length})`,
          {
            duration: 0,
          },
        );

        for (let i = 0; i < tokensToRefresh.length; i++) {
          const token = tokensToRefresh[i];

          try {
            // 更新进度显示
            loadingMessage.content = `正在刷新Token (${i + 1}/${tokensToRefresh.length}): ${token.name}`;

            // 调用单个刷新函数（限流器会自动处理等待）
            if (await refreshToken(token)) successCount++;
            else failCount++;
          } catch (error) {
            console.error(`刷新Token "${token.name}" 失败:`, error);
            failCount++;
          }
        }

        // 关闭进度提示
        loadingMessage.destroy();

        // 关闭限流等待提示
        rateLimitWaiting.value = false;

        // 显示结果
        if (failCount === 0) {
          message.success(`批量刷新完成！成功刷新 ${successCount} 个Token`);
        } else {
          message.warning(
            `批量刷新完成，成功 ${successCount} 个，失败 ${failCount} 个`,
          );
        }

        // 如果有手动导入的Token，提示用户
        if (manualTokens.length > 0) {
          message.info(`${manualTokens.length} 个手动导入的Token需要手动刷新`);
        }
      } catch (error) {
        message.error(`批量刷新过程中发生错误: ${error.message}`);
      }
    },
  });
};

const handleBulkAction = (key) => {
  switch (key) {
    case "refreshAll":
      refreshAllTokens();
      break;
    case "updateInfo":
      updateAllTokenInfo();
      break;
    case "export":
      confirmCredentialExport(dialog, exportTokens);
      break;
    case "import":
      importTokenFile();
      break;
    case "clean":
      cleanExpiredTokens();
      break;
    case "disconnect":
      disconnectAll();
      break;
    case "clear":
      clearAllTokens();
      break;
  }
};

const exportTokens = () => {
  try {
    const data = tokenStore.exportTokens();
    const dataStr = JSON.stringify(data, null, 2);
    const dataBlob = new Blob([dataStr], { type: "application/json" });

    const link = document.createElement("a");
    link.href = URL.createObjectURL(dataBlob);
    link.download = `tokens_backup_${new Date().toISOString().split("T")[0]}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
    message.success("Token数据已导出");
  } catch (error) {
    message.error("导出失败");
  }
};

const importTokenFile = () => {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".json";
  input.onchange = () => {
    if (input.files[0])
      handleImportConfigFile({ file: { file: input.files[0] } });
  };
  input.click();
};
const handleImportConfigFile = async ({ file }) => {
  if (staged.value || submitting.value)
    return message.warning("请先处理当前待选角色");
  if (file.file.size > 32 * 1024 * 1024)
    return message.error("文件超过 32 MiB");
  try {
    const data = JSON.parse(await file.file.text());
    if (!validateBackup(data)) confirmBackupRestore(dialog, message, data);
    else
      confirmTokenImport(dialog, message, tokenStore, data, (ids) =>
        showImportResult(ids, [], false),
      );
  } catch {
    message.error("配置文件解析失败，请检查文件格式");
  }
};

const cleanExpiredTokens = async () => {
  try {
    const count = await tokenStore.cleanExpiredTokens();
    message.success(`已清理 ${count} 个过期Token`);
  } catch {
    message.error("未确认清理，已保留列表，请重试");
  }
};

const disconnectAll = () => {
  tokenStore.gameTokens.forEach((token) => {
    tokenStore.closeWebSocketConnection(token.id);
  });
  message.success("所有连接已断开");
};

const clearAllTokens = () => {
  const before = tokenStore.gameTokens.map((t) => t.id);
  const roles = tokenStore.gameTokens.map((r) =>
    [r.name, r.server, planSummary(r)].filter(Boolean).join(" · "),
  );
  const card = dialog.error({
    title: `清除工作台全部 ${before.length} 个角色`,
    content: () =>
      h(
        "div",
        {
          style: {
            maxHeight: "50vh",
            overflow: "auto",
            whiteSpace: "pre-line",
            overflowWrap: "anywhere",
          },
        },
        `清除全部角色、工作台登录资料与关联的角色设置，含未选角色。托管计划、常驻和续期不受影响，仍可能继续运行。如需彻底停用，请先逐个撤销托管。\n${roles.join(
          "\n",
        )}`,
      ),
    positiveText: "确定清除",
    negativeText: "取消",
    onPositiveClick: async () => {
      if (card.loading) return false;
      if (
        JSON.stringify(before) !==
        JSON.stringify(tokenStore.gameTokens.map((t) => t.id))
      )
        return message.warning("名单已变更，请重新核对");
      card.loading = true;
      try {
        await tokenStore.clearAllTokens();
        message.success("工作台角色已清除，托管授权未更改");
      } catch (e) {
        message.error(
          `数据库未确认清除，原列表已保留。${e.message || "请重试"}`,
        );
        return false;
      } finally {
        card.loading = false;
      }
    },
  });
};

// 一键连接更新所有token信息
const updateAllTokenInfo = async () => {
  if (tokenStore.gameTokens.length === 0) {
    message.warning("没有可更新的Token");
    return;
  }

  dialog.warning({
    title: "更新所有Token信息",
    content:
      "此操作将逐个连接所有Token，获取最新的角色名称和服务器信息，完成后自动断开连接。\n\n预计耗时：约3-5秒/个Token",
    positiveText: "开始更新",
    negativeText: "取消",
    onPositiveClick: async () => {
      try {
        let successCount = 0;
        let failCount = 0;
        const totalTokens = tokenStore.gameTokens.length;

        // 显示进度提示
        const loadingMessage = message.loading(
          `正在更新Token信息 (0/${totalTokens})`,
          {
            duration: 0,
          },
        );

        // 顺序处理每个token
        for (let i = 0; i < tokenStore.gameTokens.length; i++) {
          const token = tokenStore.gameTokens[i];

          // 更新进度显示
          loadingMessage.content = `正在更新Token信息 (${i + 1}/${totalTokens}): ${token.name}`;

          try {
            // 连接token获取角色信息
            await tokenStore.selectToken(token.id);

            // 等待1秒确保角色信息已获取（可根据实际情况调整）
            await new Promise((resolve) => setTimeout(resolve, 1000));

            // 断开连接
            tokenStore.closeWebSocketConnection(token.id);

            successCount++;
            message.success(`Token "${token.name}" 信息更新成功`);
          } catch (error) {
            console.error(`更新Token "${token.name}" 失败:`, error);
            failCount++;
            message.error(`Token "${token.name}" 信息更新失败`);
          }

          // 添加短暂延迟，避免服务器压力过大
          if (i < tokenStore.gameTokens.length - 1) {
            await new Promise((resolve) => setTimeout(resolve, 500));
          }
        }

        // 关闭进度提示
        loadingMessage.destroy();

        // 显示结果
        if (failCount === 0) {
          message.success(
            `所有Token信息更新完成！成功更新 ${successCount} 个Token`,
          );
        } else {
          message.warning(
            `Token信息更新完成，成功 ${successCount} 个，失败 ${failCount} 个`,
          );
        }
      } catch (error) {
        message.error(`更新过程中发生错误: ${error.message}`);
      }
    },
  });
};

const maskToken = (token) => {
  if (!token) return "";
  const len = token.length;
  if (len <= 8) return token;
  return `${token.substring(0, 4)}***${token.substring(len - 4)}`;
};

const formatTime = (timestamp) => {
  return new Date(timestamp).toLocaleString("zh-CN");
};

const goToDashboard = () => {
  router.push({
    path: "/admin/batch-daily-tasks",
    query: { roles: selectedMultiGameTokens.value.map((t) => t.id) },
  });
};

const goToPushingLevels = () => {
  router.push("/admin/PushingLevels");
};

// ============ BIN 格式转换（来自 convertBin.mjs） ============

function extractKey(bytes) {
  return (
    (((bytes[2] >> 6) & 1) << 7) |
    (((bytes[2] >> 4) & 1) << 6) |
    (((bytes[2] >> 2) & 1) << 5) |
    ((bytes[2] & 1) << 4) |
    (((bytes[3] >> 6) & 1) << 3) |
    (((bytes[3] >> 4) & 1) << 2) |
    (((bytes[3] >> 2) & 1) << 1) |
    (bytes[3] & 1)
  );
}

function encodeKey(bytes, r) {
  bytes[2] =
    (bytes[2] & 0b10101010) |
    (((r >> 7) & 1) << 6) |
    (((r >> 6) & 1) << 4) |
    (((r >> 5) & 1) << 2) |
    ((r >> 4) & 1);
  bytes[3] =
    (bytes[3] & 0b10101010) |
    (((r >> 3) & 1) << 6) |
    (((r >> 2) & 1) << 4) |
    (((r >> 1) & 1) << 2) |
    (r & 1);
}

function xDecrypt(buf) {
  const e = new Uint8Array(buf);
  const t = extractKey(e);
  const out = new Uint8Array(e);
  for (let n = out.length; --n >= 4;) out[n] ^= t;
  return out.subarray(4);
}

function lxEncrypt(plain) {
  const compressed = lz4.compress(plain);
  const out = new Uint8Array(compressed.length);
  out.set(compressed);
  const r = 2 + ~~(Math.random() * 248);
  for (let n = Math.min(out.length, 100); --n >= 0;) out[n] ^= r;
  out[0] = 112; // 'p'
  out[1] = 108; // 'l'
  encodeKey(out, r);
  return out;
}

function convertBinToLx(buf) {
  const e = new Uint8Array(buf);
  // 已经是 lx 格式
  if (e.length > 4 && e[0] === 112 && e[1] === 108) return e;
  // x 格式，转换为 lx
  if (e.length > 4 && e[0] === 112 && e[1] === 120) {
    const plain = xDecrypt(e);
    return lxEncrypt(plain);
  }
  // 其他格式原样返回
  return e;
}

async function openSelectedGames() {
  if (selectedMultiGameTokens.value.length === 0 || isOpeningMultiGame.value)
    return;
  const tokensToOpen = [...selectedMultiGameTokens.value];
  isOpeningMultiGame.value = true;
  try {
    const { launch, failures } = await prepareMultiGameLaunch({
      tokens: tokensToOpen,
      getArrayBuffer,
      localStorage: launchStorage,
      sessionStorage: launchStorage,
    });

    if (launch.sessions.length === 0) {
      message.error("所选账号均准备失败，请检查 BIN 数据后重试");
      return;
    }
    if (failures.length > 0) {
      const failedNames = failures.map((failure) => failure.name).join("、");
      message.warning(`已跳过 ${failures.length} 个账号：${failedNames}`);
    }
    await router.push("/multi-game");
  } catch (error) {
    console.error("Batch game launch failed:", error);
    message.error("批量进入游戏失败，请重试");
  } finally {
    isOpeningMultiGame.value = false;
  }
}

const openGame = async () => {
  const token = tokenStore.selectedToken;
  if (!token) {
    message.warning("请先选择一个Token");
    return;
  }
  // 读取当前角色的 BIN，仅在本次启动中传给游戏窗口
  const binData = await getArrayBuffer(token.id);
  if (!binData) {
    message.error("未找到该Token的BIN数据");
    return;
  }
  // 转换为 lx 格式供游戏使用
  const converted = convertBinToLx(binData);
  const hex = Array.from(converted)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  launchStorage.setItem(`bin_data_${token.id}`, hex);
  launchStorage.setItem("current_bin_id", token.id);
  let binList = [];
  try {
    binList = JSON.parse(launchStorage.getItem("bin_file_list") || "[]");
  } catch (e) {}
  if (!binList.find((i) => i.id === token.id)) {
    binList.push({
      id: token.id,
      name: token.name || "Token",
      byteLength: binData.byteLength,
      size: `${(binData.byteLength / 1024).toFixed(1)} KB`,
      order: binList.length,
    });
    launchStorage.setItem("bin_file_list", JSON.stringify(binList));
  }
  router.push("/game");
};

// URL参数处理函数
const handleUrlParams = async () => {
  // 检查是否通过URL传递了token参数
  if (props.token || props.api) {
    if (databasePage) {
      const confirmed = await new Promise((resolve) => {
        dialog.warning({
          title: "从链接导入角色",
          content:
            "链接中的登录资料会加密保存到个人数据库。只导入自己信任的链接。",
          positiveText: "确认导入角色",
          negativeText: "取消",
          onPositiveClick: () => resolve(true),
          onNegativeClick: () => resolve(false),
          onClose: () => resolve(false),
          maskClosable: false,
          closeOnEsc: false,
        });
      });
      if (!confirmed) return router.replace("/tokens");
    }
    try {
      isImporting.value = true;
      let tokenResult = null;

      if (props.api) {
        // 通过API获取token
        // 降噪
        message.info("正在从API获取token...");

        const response = await fetch(props.api, {
          method: "GET",
          headers: {
            Accept: "application/json",
          },
          mode: "cors",
        });

        if (!response.ok) {
          throw new Error(
            `API请求失败: ${response.status} ${response.statusText}`,
          );
        }

        const data = await response.json();

        if (!data.token) {
          throw new Error("API返回数据中未找到token字段");
        }

        // 使用API获取的token
        tokenResult = tokenStore.importBase64Token(
          props.name || data.name || "通过API导入的Token",
          data.token,
          {
            server: props.server || data.server,
            wsUrl: props.wsUrl,
            sourceUrl: props.api,
            importMethod: "url",
          },
        );
      } else if (props.token) {
        // 直接使用URL中的token
        // 降噪
        message.info("正在导入token...");

        tokenResult = tokenStore.importBase64Token(
          props.name || "通过URL导入的Token",
          props.token,
          {
            server: props.server,
            wsUrl: props.wsUrl,
            importMethod: "url",
          },
        );
      }

      if (tokenResult && tokenResult.success) {
        await flushWorkspace();
        message.success(`Token "${tokenResult.tokenName}" 导入成功！`);

        // 合并页面内直接选择角色，独立入口保留原有控制台跳转。
        if (props.auto && tokenResult.token) {
          tokenStore.selectToken(tokenResult.token.id);
          if (props.embedded) {
            router.replace("/admin/game-features");
            emit("select", tokenResult.token);
          } else {
            message.success("正在跳转到控制台...");
            setTimeout(() => {
              router.push("/admin/dashboard");
            }, 1500);
          }
        } else {
          // 清除URL参数，避免重复处理
          router.replace("/tokens");
        }
      } else {
        throw new Error(tokenResult?.message || "Token导入失败");
      }
    } catch (error) {
      console.error("URL参数处理失败:", error);
      message.error(`导入失败: ${error.message}`);
      // 清除URL参数
      router.replace("/tokens");
    } finally {
      isImporting.value = false;
    }
  }
};

// 监听路由参数变化
watch(() => [props.token, props.api], handleUrlParams, { immediate: false });

// 限流等待事件处理
const handleRateLimitWaiting = (data) => {
  rateLimitWaiting.value = true;
  rateLimitMessage.value = `Token刷新限流等待中，预计等待 ${data.waitSeconds} 秒（队列: ${data.queueSize}）`;
};

// 生命周期
onMounted(async () => {
  tokenStore.initTokenStore();

  // 监听限流等待事件
  $emit.on("token:refresh:waiting", handleRateLimitWaiting);

  // 处理URL参数
  await handleUrlParams();

  // 如果没有token且没有URL参数，显示导入表单
  if (
    !tokenStore.hasTokens &&
    !props.token &&
    !props.api &&
    !route.query.renew
  ) {
    showImportForm.value = true;
  }
});

onUnmounted(() => {
  // 移除限流等待事件监听
  $emit.off("token:refresh:waiting", handleRateLimitWaiting);
});
</script>

<style scoped lang="scss">
.token-import-page {
  min-height: 100vh;
  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
  padding: var(--spacing-xl) 0;
}

/* 深色主题下的页面背景 */
[data-theme="dark"] .token-import-page {
  background: linear-gradient(135deg, #0f172a 0%, #1f2937 100%);
}

.container {
  max-width: 1200px;
  margin: 0 auto;
  padding: 0 var(--spacing-lg);
}

.token-import-page.embedded {
  min-height: 0;
  padding: 0;
  background: none;

  > .container {
    max-width: none;
    padding: 0;
  }
}

.page-header {
  text-align: center;
  margin-bottom: var(--spacing-2xl);
}

.header-content {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-md);
  color: white;
  text-shadow: 0 2px 4px rgba(0, 0, 0, 0.3);
}

.header-top {
  display: flex;
  align-items: center;
  gap: var(--spacing-md);
  position: relative;
  width: 100%;
  justify-content: center;
}

.theme-toggle {
  position: absolute;
  right: 0;
  background: rgba(255, 255, 255, 0.2);
  backdrop-filter: blur(10px);
  border: 1px solid rgba(255, 255, 255, 0.3);
}

.brand-logo {
  width: 64px;
  height: 64px;
  border-radius: var(--border-radius-medium);
  filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.2));
}

.header-content h1 {
  font-size: var(--font-size-3xl);
  font-weight: var(--font-weight-bold);
  margin: 0;
  color: #ffffff;
  text-shadow: 0 2px 8px rgba(0, 0, 0, 0.5);
}

.header-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-sm);
  margin-top: var(--spacing-sm);
}

.config-import-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-md);
  flex-wrap: wrap;
  padding: var(--spacing-sm) var(--spacing-md);
  margin-bottom: var(--spacing-md);
  border: 1px dashed var(--border-light);
  border-radius: var(--border-radius-medium);
  background: var(--bg-tertiary);
}

.config-import-tip {
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
}

.header-content p {
  font-size: var(--font-size-lg);
  margin: 0;
  color: rgba(255, 255, 255, 0.95);
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.4);
}

.import-section {
  margin-bottom: var(--spacing-2xl);
}

.import-card {
  background: var(--bg-primary);
  border-radius: var(--border-radius-xl);
  padding: var(--spacing-2xl);
  box-shadow: var(--shadow-large);
  max-width: 600px;
  margin: 0 auto;
}

.card-header {
  text-align: center;
  margin-bottom: var(--spacing-xl);

  h2 {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--spacing-sm);
    color: var(--text-primary);
    font-size: var(--font-size-xl);
    margin-bottom: var(--spacing-sm);
  }

  p {
    color: var(--text-secondary);
    margin: 0 0 var(--spacing-md) 0;
  }

  .subtitle {
    font-size: var(--font-size-md);
    color: var(--text-tertiary);
    margin: 0;
    font-weight: var(--font-weight-normal);
  }

  .import-method-tabs {
    display: grid;
    width: 100%;
    height: auto;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 6px;
    :deep(.n-radio-group__splitor) {
      display: none;
    }
    :deep(.n-radio-button) {
      padding: 0 2px;
      border-inline: 1px solid var(--n-button-border-color);
      border-radius: 5px;
      text-align: center;
    }
    :deep(.n-radio-button--checked) {
      border-color: var(--n-button-border-color-active);
    }
    :deep(.n-radio-button__state-border) {
      border-radius: inherit;
    }
  }
}

.form-tips {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs);
}

.form-tip {
  color: var(--text-tertiary);
  font-size: var(--font-size-sm);
}

.cors-tip {
  color: var(--warning-color);
  font-weight: var(--font-weight-medium);
}

.connection-actions {
  display: flex;
  gap: var(--spacing-xs);
  align-items: center;
}

/* 深色主题强制覆盖（与全局 data-theme 保持一致） */
[data-theme="dark"] .n-form-item-label,
[data-theme="dark"] .n-form-item-label__text {
  color: #ffffff !important;
}

[data-theme="dark"] .n-input__input,
[data-theme="dark"] .n-input__textarea {
  color: #ffffff !important;
  background-color: rgba(255, 255, 255, 0.1) !important;
}

[data-theme="dark"] .n-input__placeholder {
  color: rgba(255, 255, 255, 0.5) !important;
}

[data-theme="dark"] .n-card {
  background-color: rgba(255, 255, 255, 0.1) !important;
  color: #ffffff !important;
}

[data-theme="dark"] .import-card {
  background: rgba(45, 55, 72, 0.9) !important;
  color: #ffffff !important;
}

[data-theme="dark"] .import-card h2 {
  color: #ffffff !important;
}

[data-theme="dark"] .import-card .subtitle {
  color: rgba(255, 255, 255, 0.7) !important;
}

[data-theme="dark"] .n-collapse-item__header {
  color: #ffffff !important;
}

[data-theme="dark"] .n-collapse-item__content-wrapper {
  background-color: transparent !important;
}

[data-theme="dark"] .n-radio-button {
  color: #ffffff !important;
}

[data-theme="dark"] .n-radio-button--checked {
  background-color: rgba(16, 185, 129, 0.8) !important;
  color: #ffffff !important;
}

[data-theme="dark"] .form-tip {
  color: rgba(255, 255, 255, 0.6) !important;
}

.optional-fields {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--spacing-md);
}

.form-actions {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
  margin-top: var(--spacing-xl);
}

.tokens-section {
  background: var(--bg-primary);
  border-radius: var(--border-radius-xl);
  padding: var(--spacing-xl);
  box-shadow: var(--shadow-medium);
  display: flex;
  flex-direction: column;
  max-height: calc(100vh - var(--spacing-2xl) * 4);
}

/* 深色主题下的列表区域背景 */
[data-theme="dark"] .tokens-section {
  background: rgba(45, 55, 72, 0.9);
  color: #ffffff;
}

/* 深色主题下的固定头部 */
[data-theme="dark"] .section-header {
  background: rgba(45, 55, 72, 0.9);
  border-bottom-color: rgba(255, 255, 255, 0.1);
}

.section-header {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-bottom: var(--spacing-xl);
  position: sticky;
  top: 0;
  z-index: 10;
  background: var(--bg-primary);
  padding: var(--spacing-lg) 0;
  margin: -var(--spacing-xl) -var(--spacing-xl) var(--spacing-md);
  padding: var(--spacing-xl);
  border-bottom: 1px solid var(--border-light);

  h2 {
    color: var(--text-primary);
    font-size: var(--font-size-xl);
    margin: 0;
  }
}

.section-main {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--spacing-md);
  min-width: 0;
}

.section-title-row {
  display: flex;
  align-items: center;
  gap: var(--spacing-md);
}

.sort-buttons {
  flex-shrink: 0;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: 100%;
  flex-wrap: wrap;
  flex: 0 0 auto;
  overflow: visible;
  justify-content: flex-end;
}

.multi-game-selection-count {
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  white-space: nowrap;
}

.multi-game-token-checkbox {
  display: inline-flex;
  align-items: center;
  cursor: default;
}

.tokens-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(350px, 1fr));
  gap: var(--spacing-lg);
  overflow-y: auto;
  padding-right: var(--spacing-sm);
  scrollbar-width: thin;
  scrollbar-color: var(--border-medium) var(--bg-tertiary);
  flex: 1;

  &::-webkit-scrollbar {
    width: 6px;
  }

  &::-webkit-scrollbar-track {
    background: var(--bg-tertiary);
    border-radius: 3px;
  }

  &::-webkit-scrollbar-thumb {
    background: var(--border-medium);
    border-radius: 3px;
  }

  &::-webkit-scrollbar-thumb:hover {
    background: var(--border-dark);
  }
}

.token-card {
  border: 2px solid var(--border-light);
  border-radius: var(--border-radius-large);
  padding: var(--spacing-lg);
  cursor: pointer;
  transition: all var(--transition-normal);

  &:hover {
    box-shadow: var(--shadow-medium);
    transform: translateY(-2px);
  }

  &.active {
    border-color: var(--primary-color);
    box-shadow: 0 0 0 4px rgba(102, 126, 234, 0.1);
  }

  &.connected {
    border-left: 4px solid var(--success-color);
  }
}

.tokens-list {
  overflow-y: auto;
  padding-right: var(--spacing-sm);
  scrollbar-width: thin;
  scrollbar-color: var(--border-medium) var(--bg-tertiary);
  flex: 1;

  &::-webkit-scrollbar {
    width: 6px;
  }

  &::-webkit-scrollbar-track {
    background: var(--bg-tertiary);
    border-radius: 3px;
  }

  &::-webkit-scrollbar-thumb {
    background: var(--border-medium);
    border-radius: 3px;
  }

  &::-webkit-scrollbar-thumb:hover {
    background: var(--border-dark);
  }
}

.card-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: var(--spacing-md);
}

.token-info {
  flex: 1;
}

.token-name {
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
  color: var(--text-primary);
  margin: 0 0 var(--spacing-xs) 0;
}

.token-meta {
  display: flex;
  gap: var(--spacing-sm);
  flex-wrap: wrap;
}

.meta-item {
  background: var(--bg-tertiary);
  color: var(--text-secondary);
  font-size: var(--font-size-xs);
  padding: var(--spacing-xs) var(--spacing-sm);
  border-radius: var(--border-radius-small);
}

.card-body {
  margin-bottom: var(--spacing-md);
}

.token-display {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  margin-bottom: var(--spacing-md);
  padding: var(--spacing-sm);
  background: var(--bg-tertiary);
  border-radius: var(--border-radius-medium);
}

.token-label {
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
}

.token-value {
  font-family: monospace;
  font-size: var(--font-size-sm);
  color: var(--text-primary);
  flex: 1;
}

.connection-status {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: var(--spacing-md);
}

.status-indicator {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
}

.status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--text-tertiary);

  &.connected {
    background: var(--success-color);
  }

  &.connecting {
    background: var(--warning-color);
  }

  &.error {
    background: var(--error-color);
  }
}

.status-text {
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
}

.token-remark {
  margin: var(--spacing-sm) 0;
  padding: var(--spacing-sm);
  background: var(--bg-tertiary);
  border-radius: var(--border-radius-small);
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
  cursor: pointer;
  transition: all var(--transition-fast);
  display: flex;
  align-items: flex-start;
  gap: var(--spacing-xs);

  &:hover {
    background: var(--bg-secondary);
  }
}

.token-remark-edit {
  cursor: default;
  background: var(--bg-primary);
  border: 1px solid var(--border-medium);

  &:hover {
    background: var(--bg-primary);
  }
}

.remark-label {
  font-weight: var(--font-weight-medium);
  margin-right: var(--spacing-xs);
  color: var(--text-primary);
  flex-shrink: 0;
}

.remark-value {
  font-style: italic;
  flex: 1;
}

.token-timestamps {
  display: flex;
  justify-content: space-between;
  gap: var(--spacing-sm);
}

.timestamp-item {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs);
}

.timestamp-label {
  font-size: var(--font-size-xs);
  color: var(--text-tertiary);
}

.timestamp-value {
  font-size: var(--font-size-xs);
  color: var(--text-secondary);
}

.card-footer {
  border-top: 1px solid var(--border-light);
  padding-top: var(--spacing-md);
}

/* 连接状态指示器样式 */
.connection-indicator {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  margin-left: var(--spacing-xs);
  position: relative;

  &.connected {
    background-color: #10b981;
    /* 绿色 - 已连接 */
    animation: pulse-green 2s infinite;
  }

  &.connecting {
    background-color: #f59e0b;
    /* 黄色 - 连接中 */
    animation: pulse-yellow 1s infinite;
  }

  &.disconnected {
    background-color: #6b7280;
    /* 灰色 - 已断开 */
  }

  &.error {
    background-color: #ef4444;
    /* 红色 - 连接错误 */
    animation: pulse-red 1s infinite;
  }
}

.connection-status {
  font-size: var(--font-size-xs);
  font-weight: 500;
  padding: 2px 6px;
  border-radius: 4px;

  &.connected {
    color: #10b981;
    background-color: rgba(16, 185, 129, 0.1);
  }

  &.connecting {
    color: #f59e0b;
    background-color: rgba(245, 158, 11, 0.1);
  }

  &.disconnected {
    color: #6b7280;
    background-color: rgba(107, 114, 128, 0.1);
  }

  &.error {
    color: #ef4444;
    background-color: rgba(239, 68, 68, 0.1);
  }
}

@keyframes pulse-green {
  0%,
  100% {
    opacity: 1;
  }

  50% {
    opacity: 0.5;
  }
}

@keyframes pulse-yellow {
  0%,
  100% {
    opacity: 1;
  }

  50% {
    opacity: 0.3;
  }
}

@keyframes pulse-red {
  0%,
  100% {
    opacity: 1;
  }

  50% {
    opacity: 0.6;
  }
}

.empty-state {
  display: flex;
  justify-content: center;
  align-items: center;
  min-height: 400px;
  background: var(--bg-primary);
  border-radius: var(--border-radius-xl);
  box-shadow: var(--shadow-medium);
}

.modal-actions {
  display: flex;
  gap: var(--spacing-md);
  justify-content: flex-end;
}

@media (max-width: 768px) {
  .container {
    padding: 0 var(--spacing-md);
  }

  .tokens-grid {
    grid-template-columns: 1fr;
  }

  .optional-fields {
    grid-template-columns: 1fr;
  }

  .section-header {
    flex-direction: column;
    gap: var(--spacing-md);
    align-items: stretch;
  }

  .section-main {
    width: 100%;
  }

  .section-title-row {
    flex-wrap: wrap;
  }

  .header-actions {
    justify-content: flex-start;
    flex-wrap: wrap;
  }

  .token-timestamps {
    flex-direction: column;
  }

  .storage-info {
    flex-direction: column;
    gap: var(--spacing-sm);
  }
}

/* 存储信息样式 */
.storage-info {
  margin-top: var(--spacing-md);
  padding-top: var(--spacing-md);
  border-top: 1px solid var(--border-light);
}

.storage-item {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  margin-bottom: var(--spacing-sm);
}

.storage-label {
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
  font-weight: var(--font-weight-medium);
  min-width: 70px;
}

.storage-upgrade {
  margin-top: var(--spacing-xs);
}

:global([data-theme="dark"] .token-import-modal .arco-modal) {
  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%) !important;
}

[data-theme="dark"] .token-card {
  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
}
@media (max-width: 760px) {
  .config-import-bar {
    flex-wrap: nowrap;
    gap: 8px;
    padding: 4px 0;
    margin: 0;
    background: transparent;
    border: none;
    :deep(.n-upload) {
      width: auto;
      flex: none;
    }
  }
  .card-header:has(.import-method-tabs) {
    height: auto;
    margin-bottom: 12px;
  }
  .card-header .import-method-tabs :deep(.n-radio-button) {
    font-size: 12px;
  }
}
@media (max-width: 520px) {
  .card-header .import-method-tabs {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.saved-roles {
  display: grid;
  gap: 8px;
  margin-bottom: 14px;
  padding: 16px;
  border: 1px solid var(--stroke);
  border-radius: 12px;
  background: var(--pond);
  color: var(--ink);
  overflow-wrap: anywhere;
}
.saved-roles .tools {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
}
.card-header:has(.import-method-tabs) {
  display: grid;
  gap: 5px;
  text-align: left;
}
.card-header:has(.import-method-tabs) p {
  margin: 0;
  font-weight: 600;
  font-size: 14px;
}
.card-header:has(.import-method-tabs) .advanced {
  font-size: 12px;
  color: var(--text-secondary);
  margin-top: 5px;
}
@media (max-width: 760px) {
  .embedded .tokens-section {
    max-height: none;
    padding: 10px;
  }
  .embedded .section-header {
    margin: 0 0 10px;
    padding: 0 0 10px;
    position: static;
  }
  .embedded .section-title-row {
    flex-wrap: wrap;
    gap: 6px;
  }
  .embedded .sort-buttons {
    display: flex;
    flex-wrap: wrap;
  }
  .embedded .header-actions {
    justify-content: flex-start;
  }
  .embedded .tokens-list {
    overflow: visible;
  }
}
</style>

<route lang="json">
{
  "name": "/TokenImport/",
  "path": "/TokenImport"
}
</route>
