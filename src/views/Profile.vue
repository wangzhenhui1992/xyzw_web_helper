<template>
  <div class="profile-page">
    <div class="container">
      <div class="page-header">
        <h1>个人资料</h1>
        <p>管理您的账户信息和偏好设置</p>
      </div>

      <h2>基本信息</h2>
      <a-card>
        <a-form :model="userInfo" label-placement="left" label-width="80px">
          <a-form-item label="用户名">
            <a-input v-model="userInfo.username" readonly />
          </a-form-item>
          <a-form-item label="邮箱">
            <a-input v-model="userInfo.email" />
          </a-form-item>
          <a-form-item label="昵称">
            <a-input v-model="userInfo.nickname" placeholder="请输入昵称" />
          </a-form-item>
          <a-form-item label="手机">
            <a-input v-model="userInfo.phone" placeholder="请输入手机号" />
          </a-form-item>
        </a-form>

        <template #actions>
          <a-button type="primary" @click="saveProfile"> 保存更改 </a-button>
        </template>
      </a-card>

      <a-card v-if="account" title="修改密码"><PasswordForm /></a-card>
      <h2>系统偏好</h2>
      <a-card>
        <a-form>
          <a-form-item label="主题设置">
            <n-select
              v-model:value="preferences.theme"
              :options="themeOptions"
              @update:value="updateTheme"
            />
            <template #extra> 选择您喜欢的界面主题 </template>
          </a-form-item>
        </a-form>
      </a-card>

      <h2>账户与角色</h2>
      <a-card>
        <div class="security-items">
          <div class="security-item">
            <div class="security-info">
              <h3>角色管理</h3>
              <p>查看凭据、托管计划与角色资料</p>
            </div>
            <RouterLink to="/tokens">管理角色</RouterLink>
          </div>
          <div class="security-item">
            <div class="security-info">
              <h3>数据导出</h3>
              <p>备份包括角色和登录凭据。托管计划另存。</p>
            </div>
            <n-button @click="confirmCredentialExport(dialog, exportData)"
              >导出</n-button
            >
          </div>
          <p v-if="account">
            从顶栏账号菜单可退出其他设备。普通用户可联系管理员补发临时密码或停用账号。
          </p>
        </div>
      </a-card>
    </div>
  </div>
</template>

<script setup>
import { useDialog, useMessage } from "naive-ui";
import { onMounted, reactive, watch } from "vue";
import { useTheme } from "@/composables/useTheme";
import { confirmCredentialExport } from "@/persistence/importDialogs";
import PasswordForm from "@/persistence/PasswordForm.vue";
import { appStorage, flushWorkspace } from "@/persistence/store";
import { useAuthStore } from "@/stores/auth";
import { account } from "@/tasks/api";
import { collectFullBackup, downloadBackupFile } from "@/utils/fullBackup";

const message = useMessage();
const dialog = useDialog();
const authStore = useAuthStore();

// 用户信息
const userInfo = reactive({
  username: "",
  email: "",
  nickname: "",
  phone: "",
  avatar: "",
});

// 系统偏好
const preferences = reactive({
  theme: "auto",
  language: "zh-CN",
  notifications: true,
  autoExecute: false,
});

// 选项数据
const themeOptions = [
  { label: "跟随系统", value: "auto" },
  { label: "浅色主题", value: "light" },
  { label: "深色主题", value: "dark" },
];

// 方法
const saveProfile = async () => {
  try {
    const user = { ...authStore.userInfo, ...userInfo };
    appStorage.setItem("user", JSON.stringify(user));
    await flushWorkspace();
    authStore.user = user;
    message.success("个人信息保存成功");
  } catch (error) {
    message.error("保存失败，请稍后重试");
  }
};

const { initTheme } = useTheme();
const updateTheme = (theme) => {
  preferences.theme = theme;
  if (theme === "auto") appStorage.removeItem("theme");
  else appStorage.setItem("theme", theme);
  initTheme();
};
// Export a portable copy of the current workspace.
const exportData = async () => {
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
    console.error("导出失败:", error);
    message.error(`导出失败：${error.message}`);
  }
};

// 生命周期
onMounted(() => {
  // 加载用户信息
  const profile =
    authStore.userInfo ?? JSON.parse(appStorage.getItem("user") ?? "null");
  if (profile) Object.assign(userInfo, profile);

  if (account.value) userInfo.username = account.value.username;
  // 加载用户偏好
  const savedPreferences = appStorage.getItem("userPreferences");
  if (savedPreferences) {
    try {
      Object.assign(preferences, JSON.parse(savedPreferences));
    } catch (error) {
      console.error("解析用户偏好失败:", error);
    }
  }
  preferences.theme = appStorage.getItem("theme") || preferences.theme;
  watch(
    preferences,
    (value) => appStorage.setItem("userPreferences", JSON.stringify(value)),
    { flush: "sync" },
  );
});
</script>

<style scoped lang="scss">
.profile-page {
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

h2 {
  font-size: var(--font-size-xl);
  font-weight: var(--font-weight-semibold);
  color: var(--text-primary);
  margin-bottom: var(--spacing-lg);
}

.profile-section {
  margin-bottom: var(--spacing-2xl);
}

.security-items {
  display: flex;
  gap: var(--spacing-lg);
  flex-direction: column;

  .security-item {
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

    &.danger {
      border-color: var(--error-color);
      background: rgba(208, 48, 80, 0.05);
    }

    .security-info {
      flex: 1;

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
      }
    }
  }
}

@media (max-width: 768px) {
  .container {
    padding: 0 var(--spacing-md);
  }

  .info-card {
    padding: var(--spacing-lg);
  }

  .preference-item,
  .security-item {
    flex-direction: column;
    align-items: flex-start;
    gap: var(--spacing-md);
  }

  .preference-item .n-select,
  .preference-item .n-switch {
    width: 100%;
  }
}
</style>
