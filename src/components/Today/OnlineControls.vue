<template>
  <section v-if="ids.length" class="online-controls" aria-label="角色连接">
    <div class="count">
      <span :class="{ live: online > 0 }"></span>
      <b aria-live="polite">在线 {{ online }} / {{ ids.length }}</b>
      <small v-if="waiting">{{ waiting }} 个等待重连</small>
    </div>
    <div class="buttons">
      <button
        type="button"
        class="start"
        :disabled="working"
        @click="change('start')"
      >
        {{ scoped ? "范围内上线" : "全部上线" }}
      </button>
      <button
        v-if="managedIds.length"
        type="button"
        :disabled="working || backend.unreachable.value"
        @click="renewalOpen = true"
      >
        自动续期 ({{ renewalCount }}/{{ managedIds.length }})
      </button>
      <RenewalSettings
        v-if="renewalOpen && session"
        :ids="managedIds"
        @close="renewalOpen = false"
      />
      <button
        v-if="localCount"
        type="button"
        :disabled="working"
        @click="change('stop')"
      >
        本机下线 ({{ localCount }})
      </button>
      <button
        v-if="hostedCount"
        type="button"
        :disabled="working"
        @click="change('pause')"
      >
        取消托管常驻 ({{ hostedCount }})
      </button>
    </div>
    <small class="hint"
      >本次范围
      {{ ids.length }}
      个角色。本机角色请保持网页打开，已授权角色由后台常驻。断线重连 5
      次，失败后等 1 小时。<template v-if="hostedCount"
        >取消常驻后仍按计划上线。</template
      ></small
    >
  </section>
</template>
<script setup>
import { useDialog, useMessage } from "naive-ui";
import { computed, ref } from "vue";
import { useRoleOnline } from "@/composables/useRoleOnline";
import { useTokenStore } from "@/stores/tokenStore";
import { api, knownRole, roleProof, session } from "@/tasks/api";
import RenewalSettings from "./RenewalSettings.vue";

const props = defineProps({
  scoped: Boolean,
  ids: { type: Array, required: true },
});
const store = useTokenStore();
const { backend, managed, connection } = useRoleOnline();
const message = useMessage();
const dialog = useDialog();
const working = ref(false);
const renewalOpen = ref(false);
const managedIds = computed(() => props.ids.filter((id) => managed(id)));
const renewalCount = computed(
  () => managedIds.value.filter((id) => managed(id).renewal?.enabled).length,
);
const online = computed(
  () => props.ids.filter((id) => connection(id).state === "online").length,
);
const waiting = computed(
  () => props.ids.filter((id) => connection(id).retryAt).length,
);
const localCount = computed(
  () => props.ids.filter((id) => store.isKeptOnline(id)).length,
);
const hostedCount = computed(
  () => props.ids.filter((id) => managed(id)?.plan.keepOnline).length,
);

async function change(action) {
  if (working.value) return;
  const scope = props.ids.map((id) => ({ id, role: managed(id) }));
  working.value = true;
  try {
    const changeHosted = scope.filter(
      ({ role }) =>
        role &&
        (action === "start"
          ? !role.plan.keepOnline
          : action === "pause" && role.plan.keepOnline),
    );
    if (changeHosted.length) {
      const start = action === "start";
      const accepted = await new Promise((resolve) =>
        dialog.warning({
          title: start ? "确认开启后台常驻？" : "确认取消后台常驻？",
          content: `${changeHosted.map(({ role }) => [role.name, role.server].filter(Boolean).join(" · ")).join("、")}。${start ? "这些角色关页后仍会在线。其他本机角色只在网页打开时保持在线。" : "这些角色仍会按托管计划上线。"}本次不会修改自动执行开关。`,
          maskClosable: false,
          positiveText: start ? "确认常驻" : "确认取消常驻",
          negativeText: "返回",
          onPositiveClick: () => resolve(true),
          onNegativeClick: () => resolve(false),
          onClose: () => resolve(false),
          onEsc: () => resolve(false),
        }),
      );
      if (!accepted) return;
    }
    if (session.value && backend) await backend.refresh();
    // Never send local credentials here. Only roles explicitly authorized earlier can change presence.
    const results = await Promise.allSettled(
      scope.map(async ({ id, role: before }) => {
        if (action === "stop") {
          if (store.isKeptOnline(id))
            await store.closeWebSocketConnectionAsync(id);
          return;
        }
        if (backend?.unreachable.value) return false;
        const role = managed(id);
        if (
          !!role !== !!before ||
          role?.gameId !== before?.gameId ||
          role?.revision !== before?.revision
        )
          return false;
        const enabled = action === "start";
        if (role) {
          if (!!role.plan.keepOnline !== enabled)
            await api("presence", { ...roleProof(before), enabled });
        } else if (enabled) {
          if (
            knownRole(id) ||
            backend?.unreachable.value ||
            !(await store.keepRoleOnline(id))
          )
            return false;
        }
      }),
    );
    const failed = results.filter(
      (r) => r.status === "rejected" || r.value === false,
    ).length;
    if (failed)
      message.warning(
        `${failed} 个角色未能更新，请检查前台占用、其他标签页或托管连接`,
      );
    if (session.value) await backend?.refresh();
  } finally {
    working.value = false;
  }
}
</script>
<style scoped>
.online-controls,
.count,
.buttons {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}
.online-controls {
  margin: 0 0 16px;
  padding: 12px 16px;
  border-radius: 10px;
  background: rgba(15, 151, 120, 0.065);
  font-size: 14px;
}
button {
  border: 1px solid var(--stroke, #94a3b8);
  color: inherit;
  background: var(--sheet, transparent);
  padding: 6px 10px;
  border-radius: 7px;
  line-height: 1.35;
  font-size: 13px;
  cursor: pointer;
}
button.start {
  color: white;
  background: #087862;
  border-color: #087862;
}
button:hover {
  border-color: #10ae83;
}
button:disabled {
  opacity: 0.6;
  cursor: progress;
}
.count span {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #94a3b8;
}
.count .live {
  background: #10ae83;
}
.online-controls small {
  font-size: 12px;
  opacity: 0.8;
  line-height: 1.65;
}
.hint {
  flex: 1 1 310px;
}
</style>
