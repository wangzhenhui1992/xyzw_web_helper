<template>
  <div class="today-ui storage-panel">
    <div v-if="!databasePage" class="notice">
      静态预览 · 本页改动刷新后丢失。请通过 HTTPS 或本机 SSH
      隧道登录个人数据库后扫码。
    </div>
    <div
      v-else-if="persistence.error || persistence.stale"
      class="notice"
      :class="{ failed: persistence.error }"
      role="status"
    >
      <span>{{
        persistence.error || "另一个页面已保存更改，重新载入可查看最新数据。"
      }}</span>
      <button
        v-if="persistence.error && !persistence.conflict"
        class="text-btn"
        @click="retry"
      >
        重试保存
      </button>
      <button
        v-if="persistence.stale || persistence.conflict"
        class="text-btn"
        @click="reload"
      >
        重新载入
      </button>
      <button class="text-btn" @click="show = true">管理数据</button>
    </div>
    <NModal
      v-model:show="show"
      preset="card"
      title="个人数据库"
      style="width: min(520px, 94vw)"
      :mask-closable="!busy"
      :closable="!busy"
      @after-leave="reset"
    >
      <div class="today-ui workspace-modal">
        <p class="muted">
          已验证的设备共享角色和设置。保存角色不会自动授权后台执行。
        </p>
        <div class="totals">
          <div v-for="(amount, label) of counts" :key="label">
            <strong>{{ amount }}</strong
            ><span>{{ label }}</span>
          </div>
        </div>
        <p class="muted">
          备份包含登录凭据、设置和自定义脚本。请妥善保存，只导入可信文件。托管授权与调度记录单独保留。
        </p>
        <div class="tools">
          <button class="btn" @click="download" :disabled="busy">
            下载备份
          </button>
          <button
            v-if="databasePage"
            class="btn primary"
            :disabled="busy"
            @click="fileInput.click()"
          >
            导入备份
          </button>
          <input
            hidden
            ref="fileInput"
            type="file"
            accept=".json"
            aria-label="备份文件"
            @change="readFile"
          />
        </div>
        <template v-if="databasePage">
          <div v-if="preview" class="preview">
            <b
              >即将合并 {{ previewCount.角色 }} 个角色、{{
                previewCount.BIN
              }}
              份 BIN 和 {{ previewCount.配置 }} 项配置</b
            >
            <p v-if="names.length">{{ names.join("、") }}</p>
            <p>
              将把这些数据加密保存在服务器。已有角色的凭据和同名设置优先保留，不会自动启用托管计划。
            </p>
            <button class="btn primary" :disabled="busy" @click="merge">
              {{ busy ? "正在写入…" : "确认合并到数据库" }}
            </button>
            <button class="text-btn" :disabled="busy" @click="reset">
              取消
            </button>
          </div>
        </template>
        <p v-if="error" role="alert">{{ error }}</p>
      </div>
    </NModal>
  </div>
</template>
<script setup>
import { useDialog } from "naive-ui";
import { computed, ref, shallowRef } from "vue";
import {
  backupFromSnapshot,
  collectFullBackup,
  downloadBackupFile,
  restoreFullBackup,
  snapshotFromBackup,
} from "../utils/fullBackup";
import { databasePage, flushWorkspace, persistence, snapshot } from "./store";
const dialog = useDialog();
const show = ref(false);
const busy = ref(false);
const fileInput = ref();
const error = ref("");
const preview = shallowRef(null);
const counts = computed(() => {
  if (!show.value) return {};
  return count(snapshot());
});
const previewCount = computed(() => count(preview.value));
const names = computed(() =>
  JSON.parse(preview.value.get("gameTokens") || "[]").map((t) => t.name),
);
function count(records) {
  const bins = [...records.keys()].filter((k) => k.startsWith("bin:")).length;
  return {
    角色: JSON.parse(records.get("gameTokens") || "[]").length,
    BIN: bins,
    配置: records.size - bins - Number(records.has("gameTokens")),
  };
}
function reset() {
  preview.value = null;
  error.value = "";
}
function reload() {
  window.location.reload();
}
function retry() {
  flushWorkspace().catch(() => {});
}
function download() {
  dialog.warning({
    title: "确认下载备份",
    content: "文件包含明文 Token 和 BIN 登录凭据，请仅保存在可信设备。",
    positiveText: "确认下载",
    negativeText: "取消",
    onPositiveClick: async () => downloadBackupFile(await collectFullBackup()),
  });
}
async function readFile(event) {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file || !databasePage) return;
  reset();
  try {
    if (file.size > 32 * 1024 * 1024) throw new Error("文件超过 32 MiB");
    preview.value = snapshotFromBackup(JSON.parse(await file.text()));
    if (!preview.value.size) throw new Error("空文件");
  } catch {
    preview.value = null;
    error.value =
      "无法读取备份文件。请使用助手导出的完整 JSON 文件，最大 32 MiB。";
  }
}
async function merge() {
  if (busy.value || !databasePage || !preview.value) return;
  busy.value = true;
  try {
    await restoreFullBackup(backupFromSnapshot(preview.value), "merge");
    reload();
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
defineExpose({
  open: () => {
    show.value = true;
  },
});
</script>
<style scoped>
.notice {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 5px 14px;
  background: var(--sand);
  color: var(--amber);
  font-size: 13px;
  padding: 4px 14px;
}
.notice.failed,
[role="alert"] {
  color: var(--rose);
  background: var(--blush);
}
.notice button {
  font-size: 13px;
}
.workspace-modal {
  display: grid;
  gap: 14px;
}
.totals {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
}
.totals > div {
  display: grid;
  padding: 12px 16px;
  background: var(--canvas);
  border-radius: 10px;
  color: var(--sub);
  font-size: 13px;
}
.totals strong {
  font-size: 22px;
  color: var(--ink);
}
.preview {
  padding: 14px;
  border-radius: 10px;
  background: var(--pond);
  overflow-wrap: anywhere;
}
.preview p {
  margin: 10px 0;
}
.preview .text-btn {
  margin-left: 15px;
}
</style>
