<template>
  <div class="wx-qrcode-import">
    <div class="login-flow-info">
      <h3>{{ title }}</h3>
      <p v-if="method === 'dyWxQrcode'">
        请使用微信扫一扫，确认登录《咸鱼之王抖音版》。请在微信里核对应用名称。
      </p>
      <p v-else-if="douyin">
        打开抖音官方授权页后，使用抖音 App 扫码并确认，再回到本页选角色。
      </p>
      <p v-else>用微信扫码并确认登录，再选择要导入的角色。</p>
      <NCheckbox
        v-if="method === 'wxQrcode'"
        v-model:checked="saveCombUser"
        :disabled="isAdding || isImporting"
        >强制下线账号请勾选</NCheckbox
      >
    </div>

    <p class="hosting-tip" v-if="!databasePage">
      扫码需要登录账号，请打开正式服务首页。
    </p>
    <p class="hosting-tip" v-else-if="!loginAvailable || !session">
      请先登录账号。
    </p>
    <div v-else-if="douyin && !enabled" class="hosting-tip" role="status">
      <template v-if="configError">
        暂时无法读取抖音登录配置。
        <NButton size="small" @click="loadConfig">重新检查</NButton>
      </template>
      <template v-else-if="enabled === null">正在检查抖音登录配置…</template>
      <template v-else>
        本站尚未配置抖音网站授权和游戏登录接口，暂时无法用抖音 App 扫码。
        如果你用微信登录抖音版，请选「抖音版·微信扫」。
      </template>
    </div>
    <div v-else class="qrcode-container">
      <img
        v-if="qrcodeUrl"
        id="qr-image"
        :src="qrcodeUrl"
        referrerpolicy="no-referrer"
        :alt="method === 'wxQrcode' ? '微信登录二维码' : '抖音版微信登录二维码'"
        class="qr-image"
      />
      <div
        v-if="statusMessage"
        id="qr-status"
        role="status"
        class="qr-status"
        :class="statusType"
      >
        {{ statusMessage }}
      </div>
      <NButton
        :type="serverListData.length || qrcodeUrl ? 'default' : 'primary'"
        :disabled="isAdding || isImporting || !!roleList.length"
        :loading="isProcessing"
        @click="generateQRCode"
        block
      >
        <template #icon
          ><NIcon><Scan /></NIcon
        ></template>
        {{
          douyin
            ? "打开抖音扫码授权页"
            : qrcodeUrl
              ? "刷新二维码"
              : serverListData.length
                ? "重新扫码"
                : "获取二维码"
        }}
      </NButton>
      <NButton v-if="douyin && isProcessing" size="small" @click="clearScan"
        >取消本次授权</NButton
      >
      <small v-if="roleList.length"
        >重新扫码前，请先确认导入或移除待选角色。</small
      >
    </div>
    <template v-if="serverListData.length || roleList.length">
      <!-- 角色命名格式配置 -->
      <NForm
        :model="importForm"
        label-placement="top"
        :show-label="true"
        style="margin-top: 16px"
      >
        <NFormItem label="角色命名格式" :show-label="true">
          <NInput
            v-model:value="importForm.nameTemplate"
            placeholder="{name}-{index}-{id}"
          />
          <template #feedback>
            支持变量: {name}角色名, {id}角色ID, {index}角色序号, {server}区服
          </template>
        </NFormItem>
      </NForm>

      <!-- 服务器角色列表 -->
      <ServerRoleList
        :data="serverListData"
        server-column-title="区服ID"
        max-height="50vh"
        @add="addSelectedRole"
        @download="
          (role) => confirmCredentialExport(dialog, () => handleDownload(role))
        "
      />

      <div v-if="roleList.length" class="enrollment">
        <strong
          >已选 {{ roleList.length }} 个角色 ·
          {{
            Object.keys(failures).length ? "资料已保存，托管待确认" : "尚未保存"
          }}</strong
        >
        <p v-if="loginAvailable && session">
          勾选后该角色全天在线，后台按各玩法的开放时间自动做免费任务并领奖。
          默认不消耗库存，不参加营地挑战或竞猜。
        </p>
        <div
          v-for="(role, roleIndex) in roleList"
          :key="role.id"
          class="role-choice"
        >
          <div>
            <b>{{ role.name }}</b> · {{ role.server }}
          </div>
          <NButton
            type="error"
            size="small"
            :disabled="isImporting"
            @click="removeRole(roleIndex)"
            >移除</NButton
          >
          <small
            v-if="
              tokenStore.gameTokens.some((r) => r.id === role.id) &&
              !failures[role.id]
            "
            >已存在，保存时更新工作台凭据。</small
          >
          <small v-if="alreadyHosted(role)"
            >已托管，保留原计划。请在托管计划中更新凭据。</small
          >
          <label v-else-if="loginAvailable && session">
            <input
              type="checkbox"
              v-model="enrollIds"
              :disabled="isImporting"
              :value="role.id"
              :aria-label="`${role.name} 同时开启后台托管`"
              @change="requestPairing"
            />
            同时开启后台托管
          </label>
          <small v-else>临时使用</small>
          <small v-if="failures[role.id]" class="failure">{{
            failures[role.id]
          }}</small>
        </div>
      </div>

      <!-- 操作按钮 -->
      <div class="form-actions">
        <NButton
          type="primary"
          size="large"
          block
          :loading="isImporting"
          :disabled="isAdding || !roleList.length || !session"
          @click="handleImport"
        >
          <template #icon>
            <NIcon>
              <CloudUpload />
            </NIcon>
          </template>
          {{
            enrollIds.length
              ? `导入并开启托管（${enrollIds.length} 个）`
              : "添加Token"
          }}
        </NButton>
      </div>
    </template>
    <NButton block @click="$emit('cancel')" :disabled="isImporting">
      <template #icon>
        <NIcon>
          <Close />
        </NIcon>
      </template>
      取消
    </NButton>
  </div>
</template>

<script lang="ts" setup>
import type { ScanMethod } from "@/utils/qrLogin";
import { Close, CloudUpload, Scan } from "@vicons/ionicons5";
import {
  NButton,
  NCheckbox,
  NForm,
  NFormItem,
  NIcon,
  NInput,
  useDialog,
  useMessage,
} from "naive-ui";
import { inject, onUnmounted, reactive, ref, watch } from "vue";
import { useCredentialImport } from "@/persistence/importCredentials";
import { confirmCredentialExport } from "@/persistence/importDialogs";
import { databasePage } from "@/persistence/store";
import { useTokenStore } from "@/stores/tokenStore";
import {
  accountHeaders,
  api,
  authorizeRole,
  disconnect,
  loginAvailable,
  session,
} from "@/tasks/api";
import {
  buildRoleBin,
  downloadBinFile,
  getRoleBinFileName,
} from "@/utils/binFile";
import { g_utils } from "@/utils/bonProtocol";
import { ScanError, scanGame } from "@/utils/qrLogin";
import { getServerList, getTokenId, transformToken } from "@/utils/token";

import {
  hostedMatch,
  isQrMethod,
  validQrCredentials,
  validQrRole,
} from "@/utils/tokenImport";
// TokenImport keys the component by channel. All scan data is local to that instance.
const { method = "wxQrcode" } = defineProps<{ method?: ScanMethod }>();
const emit = defineEmits(["cancel", "ok", "staged", "saving"]);
const douyin = method === "dyQrcode";
const title = {
  wxQrcode: "微信扫码登录",
  dyWxQrcode: "咸鱼之王抖音版 · 微信扫码",
  dyQrcode: "抖音 App 扫码登录",
}[method];
const tokenStore = useTokenStore();
const { stageBin, commitRoles } = useCredentialImport();
const dialog = useDialog();
const message = useMessage();
const isImporting = ref(false);
const isAdding = ref(false);
const backend = inject<{
  state: { value: { roles: Array<{ id: string; gameId: string }> } };
  connect: () => void;
  refresh: () => Promise<void>;
}>("automation");
const enrollIds = ref<string[]>([]);
const failures = ref<Record<string, string>>({});
const alreadyHosted = (role: { id: string; roleId: string }) =>
  hostedMatch(role, backend?.state.value.roles ?? []);
function requestPairing() {
  if (!session.value && enrollIds.value.length) backend?.connect();
}

const importForm = reactive({
  nameTemplate: "{name}-{index}-{id}",
});

const removeRole = (index: number) => {
  const [role] = roleList.value.splice(index, 1);
  enrollIds.value = enrollIds.value.filter((id) => id !== role.id);
  delete failures.value[role.id];
};

// 响应式数据
const qrcodeUrl = ref<string | null>(null);
const isProcessing = ref(false);
const statusMessage = ref("");
const statusType = ref("info");
const enabled = ref<boolean | null>(null);
const configError = ref(false);
let active: AbortController | undefined;
async function loadConfig() {
  if (!douyin || !loginAvailable || !session.value) return;
  configError.value = false;
  enabled.value = null;
  try {
    const config = await api("douyin-config");
    enabled.value = config.enabled === true;
  } catch {
    configError.value = true;
  }
}
const serverListData = ref<any[]>([]);
const originalBinData = ref<any>(null);
const roleList = ref<
  Array<{
    id: string;
    name: string;
    roleId: string;
    token: string;
    server: string;
    roleIndex?: number;
    wsUrl: string;
    importMethod: ScanMethod;
    serverId?: string | number;
    combUser?: any;
  }>
>([]);
const currentCombUser = ref<any>(null);
const saveCombUser = ref(false);

const handleDownload = (roleInfo: any) => {
  if (!originalBinData.value) {
    message.error("Bin数据丢失，请重新扫码");
    return;
  }
  try {
    const newBinBuffer = buildRoleBin(originalBinData.value, roleInfo.serverId);
    const fileName = getRoleBinFileName(roleInfo);
    downloadBinFile(fileName, newBinBuffer);
    message.success(`已开始下载: ${fileName}`);
  } catch {
    message.error("下载失败，请重新选择角色");
  }
};

const addSelectedRole = async (roleInfo: any) => {
  const scan = active;
  if (
    !scan ||
    scan.signal.aborted ||
    !session.value ||
    isAdding.value ||
    isImporting.value
  )
    return;
  if (!originalBinData.value || !serverListData.value.includes(roleInfo)) {
    message.error("请重新扫码后选择角色");
    return;
  }
  const useComb = method === "wxQrcode" && saveCombUser.value;
  isAdding.value = true;
  try {
    const newBinBuffer = buildRoleBin(originalBinData.value, roleInfo.serverId);
    // A new QR credential can change the binary ID. Reuse the verified role's
    // existing record so a refresh cannot open a competing local connection.
    const sameRole = (id: unknown) =>
      !!id && String(id) === String(roleInfo.roleId);
    const hosted = backend?.state.value.roles.find((r) => sameRole(r.gameId));
    const previous = tokenStore.gameTokens.find(
      (t) =>
        isQrMethod(t.importMethod) &&
        sameRole(t.roleId) &&
        (t.serverId == null ||
          String(t.serverId) === String(roleInfo.serverId)),
    );
    const tokenId = hosted?.id ?? previous?.id ?? getTokenId(newBinBuffer);
    const roleName = roleInfo.name || `角色_${roleInfo.roleId}`;

    let sid = Number(roleInfo.serverId);
    let roleIndex = 0;
    if (sid >= 2000000) {
      roleIndex = 2;
      sid -= 2000000;
    } else if (sid >= 1000000) {
      roleIndex = 1;
      sid -= 1000000;
    }
    const serverNum = sid - 27;

    const template = importForm.nameTemplate || "{name}-{index}-{id}";
    const finalName = template
      .replace(/\{name\}/g, () => roleName)
      .replace(/\{index\}/g, () => String(roleIndex))
      .replace(/\{id\}/g, () => String(roleInfo.roleId))
      .replace(/\{server\}/g, () => `${String(serverNum)}服`);

    // A role may be selected only once, even if its display name changes.
    const exists = roleList.value.some(
      (r) => String(r.roleId) === String(roleInfo.roleId) || r.id === tokenId,
    );

    if (exists) {
      message.warning(`角色 ${finalName} 已在待添加列表中`);
      return;
    }

    const roleToken = await transformToken(newBinBuffer);
    if (scan.signal.aborted || !session.value) return;
    if (!validQrCredentials(JSON.parse(roleToken), roleInfo)) {
      return message.error("游戏未确认所选角色，请重新扫码");
    }
    if (!useComb) stageBin(tokenId, newBinBuffer);
    roleList.value.push({
      id: tokenId,
      roleId: roleInfo.roleId,
      token: roleToken,
      name: finalName,
      server: `${String(serverNum)}服`,
      roleIndex,
      wsUrl: "",
      importMethod: method,
      serverId: roleInfo.serverId,
      ...(useComb ? { combUser: currentCombUser.value } : {}),
    });

    message.success(`已选中，尚未保存 · ${finalName}`);
  } catch {
    if (!scan.signal.aborted)
      message.error("未能取得该角色的游戏凭据，请重新扫码");
  } finally {
    isAdding.value = false;
  }
};

function clearScan() {
  active?.abort();
  active = undefined;
  qrcodeUrl.value = null;
  statusMessage.value = "";
  isProcessing.value = false;
  originalBinData.value = null;
  serverListData.value = [];
  currentCombUser.value = null;
}
function clearForm() {
  clearScan();
  roleList.value = [];
  enrollIds.value = [];
  failures.value = {};
}
watch(
  session,
  (loggedIn) => {
    if (loggedIn) void loadConfig();
    else clearForm();
  },
  { immediate: true },
);
onUnmounted(clearForm);

async function generateQRCode() {
  if (
    !loginAvailable ||
    !session.value ||
    (douyin && !enabled.value) ||
    isImporting.value ||
    isAdding.value ||
    roleList.value.length
  )
    return;
  clearScan();
  const controller = new AbortController();
  active = controller;
  const { signal } = controller;
  isProcessing.value = true;
  statusType.value = "info";
  statusMessage.value = douyin ? "正在打开抖音授权页…" : "正在获取二维码…";
  try {
    const combUser = await scanGame({
      method,
      signal,
      headers: accountHeaders(),
      onImage(url) {
        if (!signal.aborted) {
          qrcodeUrl.value = url;
          isProcessing.value = false;
        }
      },
      onStatus(text) {
        if (!signal.aborted) statusMessage.value = text;
      },
    });
    signal.throwIfAborted();
    qrcodeUrl.value = null;
    isProcessing.value = true;
    statusMessage.value = "正在读取游戏角色…";
    const payload = {
      platform: "hortor",
      platformExt: "mix",
      info: combUser,
      serverId: null,
      scene: 0,
      referrerInfo: "",
    };
    const bin = g_utils.encode(payload, "lx");
    const list = JSON.parse(await getServerList(bin));
    signal.throwIfAborted();
    const roles = Object.values(list ?? {}).filter(validQrRole);
    if (!roles.length)
      throw new ScanError("该登录渠道未返回可用角色，请核对账号和区服");
    serverListData.value = roles.sort((a: any, b: any) => b.power - a.power);
    currentCombUser.value = combUser;
    originalBinData.value = payload;
    statusType.value = "success";
    statusMessage.value = `已找到 ${roles.length} 个角色，请选择要导入的角色`;
  } catch (error: any) {
    if (signal.aborted) return;
    if (error?.status === 401) {
      disconnect();
      return;
    }
    qrcodeUrl.value = null;
    statusType.value = "error";
    statusMessage.value =
      error instanceof ScanError
        ? error.message
        : "游戏登录或角色读取失败，请重新扫码";
  } finally {
    if (!signal.aborted) isProcessing.value = false;
  }
}

const savedIds = new Set<string>();
const savedRows = new WeakSet<object>();
const hostedIds = new Set<string>();
const handleImport = async () => {
  if (isImporting.value || isAdding.value || !session.value) return;
  if (!roleList.value.length) return message.warning("请先选择要导入的角色");
  isImporting.value = true;
  failures.value = {};
  let hosted = 0;
  const selected = new Set(enrollIds.value);
  const batch = [...roleList.value];
  try {
    try {
      const pending = batch.filter((r) => !savedRows.has(r));
      if (pending.length)
        for (const id of await commitRoles(pending)) savedIds.add(id);
      for (const r of pending) savedRows.add(r);
    } catch (e: any) {
      return message.error(
        e.message || "角色未保存，未开启托管。请检查数据库连接后重试",
      );
    }
    for (const role of batch) {
      if (!session.value || !active || active.signal.aborted) return;
      if (!selected.has(role.id)) continue;
      try {
        if (alreadyHosted(role)) continue;
        if (!role.roleId) throw new Error("缺少角色 ID，请重新扫码");
        await authorizeRole(tokenStore, role, true);
        hostedIds.add(role.id);
        hosted++;
      } catch (error) {
        failures.value[role.id] =
          error instanceof Error ? error.message : "授权失败，请重试";
      }
    }
    // An acknowledgement can be lost after the server has already saved
    // the plan. Reconcile identities before deciding which rows need retry.
    if (selected.size) await backend?.refresh();
    if (!session.value || !active || active.signal.aborted) return;
    let existing = 0;
    for (const role of batch) {
      if (!selected.has(role.id) || hostedIds.has(role.id)) continue;
      const match = alreadyHosted(role);
      if (!match) {
        failures.value[role.id] ??= "未确认托管，请重试";
        continue;
      }
      delete failures.value[role.id];
      existing++;
    }
    if (existing)
      message.info(
        `已核对 ${existing} 个已托管角色，保留原计划。如需更新托管凭据，请进入托管计划。`,
      );
    roleList.value = roleList.value.filter(
      (role) => !batch.includes(role) || failures.value[role.id],
    );
    enrollIds.value = enrollIds.value.filter((id) => failures.value[id]);
    if (enrollIds.value.length) {
      message.warning(
        `已导入，${hosted} 个已开启托管，${enrollIds.value.length} 个待重试`,
      );
      return;
    }
    if (!roleList.value.length) emit("ok", [...savedIds], [...hostedIds]);
  } finally {
    isImporting.value = false;
  }
};
watch(
  () => roleList.value.length,
  (n) => emit("staged", n),
  { flush: "sync" },
);
watch(isImporting, (value) => emit("saving", value), { flush: "sync" });
</script>

<style scoped lang="scss">
.hosting-tip,
.enrollment {
  padding: 12px 14px;
  border-radius: 10px;
  background: var(--pond);
  color: var(--ink);
  font-size: 13px;
  line-height: 1.7;
  margin: 12px 0;
}
.role-choice {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 6px;
  border-top: 1px solid var(--stroke);
  padding: 10px 0;
  overflow-wrap: anywhere;
}
.role-choice label,
.role-choice small {
  grid-column: 1/-1;
}
.role-choice label {
  display: flex;
  align-items: center;
  gap: 6px;
}
.role-choice input {
  accent-color: var(--teal);
}
.failure {
  color: var(--rose);
}
.wx-qrcode-import {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-lg);
  padding: var(--spacing-lg) 0;
}

.login-flow-info {
  background: var(--bg-tertiary);
  border-radius: var(--border-radius-medium);
  padding: var(--spacing-md);

  h3 {
    margin: 0 0 var(--spacing-sm) 0;
    color: var(--text-primary);
    font-size: var(--font-size-md);
  }

  p {
    margin: 0 0 8px;
    font-size: 14px;
    line-height: 1.6;
    color: var(--text-secondary);
  }
  p:last-child {
    margin-bottom: 0;
  }
}

.qrcode-container {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-md);
  padding: 0;
}

.qr-image {
  width: 200px;
  height: 200px;
  border: 2px solid var(--border-light);
  border-radius: var(--border-radius-medium);

  transition: all var(--transition-normal);

  &:hover {
    border-color: var(--primary-color);
    box-shadow: var(--shadow-small);
  }
}

.qr-status {
  margin-top: var(--spacing-xs);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  text-align: center;
  padding: var(--spacing-xs) var(--spacing-md);
  border-radius: var(--border-radius-small);

  &.info {
    color: var(--text-secondary);
    background: var(--bg-tertiary);
  }

  &.success {
    color: var(--success-color);
    background: rgba(16, 185, 129, 0.1);
  }

  &.error {
    color: var(--error-color);
    background: rgba(239, 68, 68, 0.1);
  }
}

.account-name-input {
  margin-top: var(--spacing-md);
}

.form-actions {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
  margin-top: var(--spacing-xl);
}
@media (max-width: 760px) {
  .wx-qrcode-import {
    gap: 12px;
    padding: 8px 0 0;
  }
  .login-flow-info {
    padding: 9px 12px;
    p {
      font-size: 13px;
    }
  }
  .qrcode-container {
    padding: 0;
    gap: 4px;
  }
  .form-actions {
    margin: 0;
  }
}
</style>

<route lang="json">
{
  "name": "/TokenImport/wxqrcode",
  "path": "/TokenImport/wxqrcode"
}
</route>
