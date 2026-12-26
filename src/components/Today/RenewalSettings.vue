<template>
  <NDrawer
    :show="true"
    width="min(490px,100vw)"
    :mask-closable="!saving"
    :close-on-esc="!saving"
    @update:show="close"
  >
    <NDrawerContent title="托管自动续期" :closable="!saving">
      <div class="renewal">
        <p>
          授权后，服务器会单独加密保存所选角色的登录
          BIN。游戏提示登录过期时，后台自动换取新 Token，核对角色 ID
          后恢复连接。关闭网页后仍有效。
        </p>
        <p class="note">
          保留原任务、开关和消耗限额。重新授权会替换续期资料，关闭续期会删除托管端的
          BIN。若登录资料也已失效，请先重新扫码导入。
        </p>
        <div class="toolbar">
          <button
            :disabled="saving || !available.length"
            @click="selectAvailable"
          >
            全选可续期角色
          </button>
          <button :disabled="saving || !selected.length" @click="selected = []">
            清空选择
          </button>
          <span>已选 {{ selected.length }} / {{ roles.length }}</span>
        </div>
        <label v-for="r in roles" :key="r.id" class="choice">
          <input
            v-model="selected"
            type="checkbox"
            :value="r.id"
            :disabled="saving || (!r.available && !r.enabled)"
            :aria-label="`选择续期角色 ${r.name}`"
          />
          <span>
            <strong>{{ r.name }}</strong> · {{ r.server }}
            <small v-if="errors[r.id]" class="problem">{{
              errors[r.id]
            }}</small>
            <small v-else-if="!r.available"
              >缺少匹配的登录资料，请重新导入</small
            >
            <small v-else-if="r.lastAt"
              >上次续期 {{ gameTime(r.lastAt) }}（北京）</small
            >
          </span>
          <b :class="{ active: r.enabled }">{{ r.status }}</b>
        </label>
        <p v-if="summary" role="status">{{ summary }}</p>
      </div>
      <template #footer>
        <div class="toolbar">
          <NButton :disabled="saving || !removable.length" @click="save(false)">
            关闭续期 ({{ removable.length }})
          </NButton>
          <NButton
            type="primary"
            :loading="saving"
            :disabled="saving || !grants.length"
            @click="save(true)"
          >
            授权续期 ({{ grants.length }})
          </NButton>
        </div>
      </template>
    </NDrawerContent>
  </NDrawer>
</template>

<script setup>
import { computed, ref } from "vue";
import { useRoleOnline } from "@/composables/useRoleOnline";
import { abToBase64 } from "@/persistence/codec";
import { appStorage } from "@/persistence/store";
import { useTokenStore } from "@/stores/tokenStore";
import { account, api, session } from "@/tasks/api";
import { gameTime } from "@/tasks/plan";
import { isDouyinMethod, roleLoginBin, validQrRole } from "@/utils/tokenImport";
import { generateBinFromCombUser } from "@/utils/wechatForceLogout";

const props = defineProps({ ids: { type: Array, required: true } });
const emit = defineEmits(["close"]);
const { backend, managed } = useRoleOnline();
const store = useTokenStore();
const owner = account.value?.id;
const selected = ref([]);
const saving = ref(false);
const errors = ref({});
const summary = ref("");
const close = () => {
  if (!saving.value) emit("close");
};

// Never match by nickname, forward a refresh URL, or submit the whole account.
function source(role) {
  const t = store.gameTokens.find((t) => t.id === role.id);
  if (
    !t ||
    t.wsUrl ||
    (t.roleId != null && String(t.roleId) !== String(role.gameId))
  )
    return;
  if (t.combUser && !isDouyinMethod(t.importMethod)) {
    if (!validQrRole(t)) return;
    return () => abToBase64(roleLoginBin(t, null, generateBinFromCombUser));
  }
  const raw = appStorage.getItem(`bin:${role.id}`);
  if (!raw) return;
  return () => {
    const record = JSON.parse(raw);
    if (record.id !== role.id || !record.data?.b64)
      throw new Error("角色资料不匹配");
    return record.data.b64;
  };
}
const roles = computed(() =>
  props.ids
    .map(managed)
    .filter(Boolean)
    .map((r) => {
      const { enabled, pending, lastAt } = r.renewal ?? {};
      return {
        id: r.id,
        gameId: r.gameId,
        name: r.name,
        server: r.server,
        enabled,
        lastAt,
        available: !!source(r),
        status: r.connection?.renewing
          ? "续期中"
          : pending
            ? "等待续期"
            : enabled
              ? "已开启"
              : "未开启",
      };
    }),
);
const available = computed(() => roles.value.filter((r) => r.available));
const grants = computed(() =>
  available.value.filter((r) => selected.value.includes(r.id)),
);
const removable = computed(() =>
  roles.value.filter((r) => r.enabled && selected.value.includes(r.id)),
);
function selectAvailable() {
  selected.value = available.value.map((r) => r.id);
}

async function save(enabled) {
  if (saving.value) return;
  const targets = enabled ? grants.value : removable.value;
  saving.value = true;
  errors.value = {};
  summary.value = "";
  let success = 0;
  try {
    for (const role of targets) {
      if (!session.value || owner !== account.value?.id) break;
      try {
        const data = { id: role.id, gameId: role.gameId, enabled };
        if (enabled) data.bin = source(role)();
        await api("renewal", data);
        success++;
        selected.value = selected.value.filter((id) => id !== role.id);
      } catch {
        errors.value[role.id] = "未保存，请检查登录资料和托管状态后重试";
      }
    }
    summary.value = `${success} / ${targets.length} 个角色已${enabled ? "授权" : "关闭"}自动续期`;
    await backend.refresh();
  } finally {
    saving.value = false;
  }
}
</script>

<style scoped>
.renewal {
  line-height: 1.65;
}
.renewal p {
  margin: 0 0 12px;
}
.note,
small {
  display: block;
  font-size: 13px;
  opacity: 0.78;
}
.toolbar,
.choice {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.toolbar {
  margin: 4px 0;
  font-size: 13px;
}
.toolbar button {
  cursor: pointer;
  color: #087862;
  background: transparent;
  border: 1px solid currentColor;
  border-radius: 6px;
  padding: 5px 8px;
}
.toolbar button:disabled {
  opacity: 0.55;
  cursor: default;
}
.choice {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  padding: 12px 0;
  border-bottom: 1px solid #94a3b833;
  overflow-wrap: anywhere;
}
.choice input {
  width: 16px;
  height: 16px;
  accent-color: #087862;
}
.choice b {
  font-size: 13px;
}
.active {
  color: var(--teal, #087862);
}
.problem {
  color: var(--rose, #c12b40);
}
</style>
