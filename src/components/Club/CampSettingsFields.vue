<template>
  <div class="camp-settings">
    <label>
      <span>目标组别</span>
      <n-select
        :value="settings.campGroup"
        :options="groups"
        :disabled="disabled"
        size="small"
        @update:value="update('campGroup', $event)"
      />
    </label>
    <label>
      <span>据点守卫</span>
      <n-select
        :value="settings.campSlotType"
        :options="slotTypes"
        :disabled="disabled"
        size="small"
        @update:value="update('campSlotType', $event)"
      />
    </label>
    <label>
      <span>挑战难度</span>
      <n-select
        :value="settings.campLevel"
        :options="levels"
        :disabled="disabled"
        size="small"
        @update:value="update('campLevel', $event)"
      />
    </label>
    <label>
      <span>对手阵容</span>
      <n-select
        :value="settings.campEnemyLineup"
        :options="enemyLineups"
        :disabled="disabled"
        size="small"
        @update:value="update('campEnemyLineup', $event)"
      />
    </label>
    <label>
      <span>出战阵容</span>
      <n-select
        :value="settings.campFormation"
        :options="presetsOnly ? formations.slice(1) : formations"
        :disabled="disabled"
        size="small"
        @update:value="update('campFormation', $event)"
      />
    </label>
  </div>
</template>

<script setup>
import { LINEUP_RULES } from "@/utils/HeroList";

const props = defineProps({
  settings: { type: Object, required: true },
  disabled: Boolean,
  presetsOnly: Boolean,
});
const emit = defineEmits(["update:settings"]);

const groups = ["不限组别", "第 1 组", "第 2 组", "第 3 组"].map(
  (label, value) => ({ label, value }),
);
const slotTypes = ["不限守卫", "统帅", "骁将", "先锋"].map((label, value) => ({
  label,
  value,
}));
const levels = ["不限难度", "简单", "困难", "炼狱"].map((label, value) => ({
  label,
  value,
}));
const formations = [
  { label: "沿用竞技场阵容", value: 0 },
  ...[1, 2, 3, 4, 5, 6].map((value) => ({ label: `阵容 ${value}`, value })),
];
const enemyLineups = [
  { label: "不限阵容", value: "" },
  ...LINEUP_RULES.map(({ name }) => ({ label: name, value: name })),
  { label: "其他阵容", value: "其他" },
];

function update(key, value) {
  emit("update:settings", { ...props.settings, [key]: value });
}
</script>

<style scoped>
.camp-settings {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(135px, 100%), 1fr));
  gap: 12px;
}

label {
  display: grid;
  gap: 4px;
  min-width: 0;
}

label > span {
  font-size: 13px;
  color: var(--text-secondary);
}
</style>
