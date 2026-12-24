<template>
  <div class="backup-page">
    <div class="container">
      <div class="page-header">
        <h1>备份 / 恢复</h1>
        <p>导出或恢复全部账号与配置，用于换浏览器 / 换设备</p>
      </div>

      <a-card>
        <div class="backup-items">
          <!-- Export: download all data as a single JSON file -->
          <div class="backup-item">
            <div class="backup-info">
              <h3>一键备份</h3>
              <p>
                导出全部账号 Token、BIN
                登录凭据、批量设置、定时任务、任务模板及全部个人配置
              </p>
            </div>
            <div class="backup-action">
              <n-button
                type="primary"
                :loading="backingUp"
                @click="confirmCredentialExport(dialog, handleBackup)"
              >
                备份
              </n-button>
            </div>
          </div>

          <!-- Restore: pick a backup file, then choose replace or merge -->
          <div class="backup-item">
            <div class="backup-info">
              <h3>一键恢复</h3>
              <p>从备份文件恢复全部数据（换浏览器 / 换设备后使用）</p>
            </div>
            <div class="backup-action">
              <n-upload
                :show-file-list="false"
                accept=".json"
                :custom-request="handleRestoreFile"
              >
                <n-button type="info">恢复</n-button>
              </n-upload>
            </div>
          </div>
        </div>
      </a-card>
    </div>
  </div>
</template>

<script setup>
import { useDialog, useMessage } from "naive-ui";
import { ref } from "vue";
import {
  confirmBackupRestore,
  confirmCredentialExport,
} from "@/persistence/importDialogs";
import { collectFullBackup, downloadBackupFile } from "@/utils/fullBackup";
const message = useMessage();
const dialog = useDialog();
const backingUp = ref(false);
// Export the full backup (workspace settings and BIN credentials)
// and trigger a file download.
const handleBackup = async () => {
  backingUp.value = true;
  try {
    const backup = await collectFullBackup();
    const accountCount = JSON.parse(
      backup.localStorage.gameTokens || "[]",
    ).length;
    const binCount = backup.indexedDB?.xyzw?.tokens?.length ?? 0;
    downloadBackupFile(backup);
    message.success(
      `备份已下载：账号记录 ${accountCount} 条，BIN 凭据 ${binCount} 份`,
    );
  } catch (error) {
    console.error("备份失败:", error);
    message.error(`备份失败：${error.message}`);
  } finally {
    backingUp.value = false;
  }
};

const handleRestoreFile = async ({ file }) => {
  if (file.file.size > 32 * 1024 * 1024)
    return message.error("文件超过 32 MiB");
  try {
    confirmBackupRestore(dialog, message, JSON.parse(await file.file.text()));
  } catch {
    message.error("备份文件解析失败，请确认文件未损坏");
  }
};
</script>

<style scoped lang="scss">
.backup-page {
  min-height: 100dvh;
  background: var(--bg-secondary);
  padding: var(--spacing-xl) 0;
  padding-bottom: calc(var(--spacing-md) + env(safe-area-inset-bottom));
}

.container {
  max-width: 800px;
  margin: 0 auto;
  padding: 0 var(--spacing-lg);
}

.page-header {
  text-align: center;
  margin-bottom: var(--spacing-2xl);

  h1 {
    font-size: var(--font-size-3xl);
    font-weight: var(--font-weight-bold);
    color: var(--text-primary);
    margin-bottom: var(--spacing-sm);
  }

  p {
    color: var(--text-secondary);
    font-size: var(--font-size-lg);
    margin: 0;
  }
}

.backup-items {
  display: flex;
  gap: var(--spacing-lg);
  flex-direction: column;

  .backup-item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: var(--spacing-lg);
    border: 1px solid var(--border-light);
    border-radius: var(--border-radius-medium);
    transition: all var(--transition-fast);

    &:hover {
      box-shadow: var(--shadow-light);
    }

    .backup-info {
      flex: 1;
      min-width: 0;

      h3 {
        font-size: var(--font-size-md);
        font-weight: var(--font-weight-medium);
        color: var(--text-primary);
        margin-bottom: var(--spacing-xs);
      }

      p {
        color: var(--text-secondary);
        font-size: var(--font-size-sm);
        margin: 0;
        line-height: 1.6;
      }
    }

    .backup-action {
      flex: 0 0 auto;
      flex-shrink: 0;
      display: flex;
      align-items: center;
    }
  }
}

@media (max-width: 768px) {
  .container {
    padding: 0 var(--spacing-md);
  }

  .backup-item {
    flex-direction: column;
    align-items: flex-start;
    gap: var(--spacing-md);

    .backup-action {
      width: 100%;
    }
  }
}
</style>
