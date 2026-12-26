<template>
  <MyCard class="refine-helper" :status-class="{ active: state.isRunning }">
    <template #icon>
      <img src="/icons/ta.png" alt="洗练图标" />
    </template>
    <template #title>
      <h3>洗练助手</h3>
      <p>装备洗练、锁定孔位、自动洗练</p>
    </template>
    <template #badge>
      <span>{{ state.isRunning ? "运行中" : "已停止" }}</span>
    </template>
    <template #default>
      <div class="refine-container">
        <!-- 工具栏 -->
        <div class="toolbar">
          <n-button
            type="primary"
            size="small"
            :disabled="state.isRunning || loading || locking"
            @click="refreshHeroes"
            >刷新阵容</n-button
          >
          <n-button size="small" @click="resetCount">清零</n-button>
          <div class="jade-info">
            <span>白玉: {{ jadeCount }}</span>
            <span>彩玉: {{ colorJadeCount }}</span>
          </div>
        </div>

        <!-- 武将列表 -->
        <div class="hero-list-section">
          <h4>选择武将</h4>
          <div class="hero-list">
            <div v-if="loading" class="loading">加载中...</div>
            <div v-else-if="heroes.length === 0" class="empty">
              暂无武将数据
            </div>
            <div
              v-for="hero in heroes"
              :key="hero.id"
              class="hero-item"
              :class="{ active: selectedHeroId === hero.id }"
              @click="selectHero(hero.id)"
            >
              <div class="hero-avatar">
                <img
                  v-if="HERO_DICT[hero.id]?.avatar"
                  :src="HERO_DICT[hero.id]?.avatar"
                  :alt="hero.name"
                />
                <div v-else class="hero-placeholder">
                  {{ hero.name?.substring(0, 2) || "?" }}
                </div>
              </div>
              <div class="hero-info">
                <div class="hero-name">{{ hero.name }}</div>
                <div class="hero-level">Lv.{{ hero.level }}</div>
              </div>
            </div>
          </div>
        </div>

        <!-- 装备列表 -->
        <div v-if="selectedHeroId" class="equip-section">
          <h4>选择装备</h4>
          <div class="equip-tabs">
            <div
              v-for="part in equipParts"
              :key="part.id"
              class="equip-tab"
              :class="{ active: selectedPart === part.id }"
              @click="selectPart(part.id)"
            >
              <div class="tab-name">{{ part.name }}</div>
              <div class="tab-level">Lv.{{ part.level }}</div>
            </div>
          </div>
        </div>

        <!-- 洗练详情 -->
        <div v-if="selectedPart" class="refine-detail">
          <!-- 洗练统计 -->
          <div class="stats">
            <div class="stat-item">
              <span class="stat-label">淬炼次数</span>
              <span class="stat-value">{{ quenchTimes }}</span>
            </div>
            <div class="stat-item">
              <span class="stat-label">{{ equipBonusName }}</span>
              <span class="stat-value">+{{ equipBonusValue }}</span>
            </div>
          </div>

          <!-- 洗练孔位 -->
          <div class="slots-section">
            <h4>孔位锁定</h4>
            <div class="slots">
              <div
                v-for="slot in slots"
                :key="slot.id"
                class="slot"
                :class="{
                  locked: slot.isLocked,
                  [`color-${slot.colorId}`]: slot.colorId > 0,
                }"
              >
                <n-checkbox
                  :checked="slot.isLocked"
                  :disabled="state.isRunning || locking"
                  @update:checked="handleSlotLock(slot.id, $event)"
                ></n-checkbox>
                <span class="slot-label">孔{{ slot.id }}</span>
                <div v-if="slot.attrId" class="slot-attr">
                  <span>{{ getAttrName(slot.attrId) }}</span>
                  <span>+{{ slot.attrNum }}%</span>
                </div>
                <div v-else class="slot-empty">未淬炼</div>
              </div>
            </div>
          </div>

          <!-- 密码验证区域 -->
          <div class="password-section">
            <div class="password-info" v-if="!isPasswordValidated">
              <span class="password-label">解锁二级密码：</span>
              <n-input
                v-model:value="password"
                type="password"
                placeholder="请输入二级密码"
                size="small"
                style="width: 150px"
                @input="passwordError = ''"
              ></n-input>
              <n-button
                type="primary"
                size="small"
                @click="verifyPassword"
                :loading="isVerifying"
              >
                验证
              </n-button>
              <span v-if="passwordError" class="password-error">{{
                passwordError
              }}</span>
            </div>
            <div class="password-validated" v-else>
              <n-tag type="success" size="small">密码已验证</n-tag>
              <n-button
                type="warning"
                size="small"
                @click="resetPasswordValidation"
              >
                重新验证
              </n-button>
            </div>
          </div>

          <!-- 操作按钮 -->
          <div class="actions">
            <n-button
              type="primary"
              size="small"
              :disabled="state.isRunning || locking || loading"
              @click="quenchOnce"
            >
              淬炼一次
            </n-button>
            <n-button
              type="success"
              size="small"
              :disabled="state.isRunning || locking || loading"
              @click="quenchContinuous"
            >
              连续淬炼
            </n-button>
            <n-button
              type="warning"
              size="small"
              :disabled="state.isRunning || locking || loading"
              @click="startAutoQuench"
            >
              自动淬炼
            </n-button>
            <n-button
              type="error"
              size="small"
              :disabled="!state.isRunning"
              @click="stopQuench"
            >
              停止
            </n-button>
            <div class="count-info">
              已淬炼: <strong>{{ quenchCount }}</strong>
            </div>
          </div>

          <!-- 自动淬炼设置 -->
          <div class="auto-section">
            <h4>自动淬炼设置</h4>
            <!-- 条件列表 -->
            <div class="conditions-list">
              <div
                v-for="(condition, conditionIndex) in targetConditions"
                :key="conditionIndex"
                class="condition-item"
              >
                <div class="auto-form">
                  <div class="form-item">
                    <span class="form-label">属性</span>
                    <n-select
                      :disabled="state.isRunning"
                      v-model:value="condition.attrId"
                      :options="attrOptions"
                      placeholder="选择属性"
                      size="small"
                      style="width: 120px"
                    ></n-select>
                  </div>
                  <div class="form-item">
                    <span class="form-label">≥</span>
                    <n-input-number
                      :disabled="state.isRunning"
                      v-model:value="condition.attrValue"
                      :min="1"
                      :max="100"
                      size="small"
                      style="width: 80px"
                    ></n-input-number>
                  </div>
                  <div class="form-item">
                    <n-button
                      type="error"
                      size="small"
                      @click="removeCondition(conditionIndex)"
                      :disabled="
                        state.isRunning || targetConditions.length <= 1
                      "
                    >
                      删除
                    </n-button>
                  </div>
                </div>
              </div>
            </div>
            <!-- 添加条件按钮 -->
            <div class="add-condition">
              <n-button
                type="primary"
                size="small"
                :disabled="state.isRunning"
                @click="addCondition"
              >
                + 添加条件
              </n-button>
            </div>
            <!-- 延迟设置 -->
            <div class="auto-form delay-setting">
              <div class="form-item">
                <span class="form-label">延迟(ms)</span>
                <n-input-number
                  :disabled="state.isRunning"
                  v-model:value="delay"
                  :min="0"
                  :step="100"
                  size="small"
                  style="width: 100px"
                ></n-input-number>
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>
  </MyCard>
</template>

<script setup>
import { useMessage } from "naive-ui";
import { computed, onScopeDispose, ref, watch } from "vue";
import { useTokenStore } from "@/stores/tokenStore";
import { HERO_DICT } from "@/utils/HeroList.js";
import MyCard from "../Common/MyCard.vue";

const tokenStore = useTokenStore();
const message = useMessage();

// 响应式数据
const loading = ref(false);
const heroes = ref([]);
const selectedHeroId = ref(null);
const selectedPart = ref(null);
const quenchCount = ref(0);
const delay = ref(350);
// 将单个条件改为数组形式，支持多个条件
const targetConditions = ref([
  {
    attrId: null,
    attrValue: null,
  },
]);
const jadeCount = ref(0);
const colorJadeCount = ref(0);
// 密码验证相关
const password = ref("");
const isPasswordValidated = ref(false);
const passwordError = ref("");
const isVerifying = ref(false);

const state = ref({ isRunning: false });
const locking = ref(false);
let roleVersion = 0;
let run = null;

// 属性映射
const attrMap = {
  1: "攻击",
  2: "血量",
  3: "防御",
  4: "速度",
  5: "破甲",
  6: "破甲抵抗",
  7: "精准",
  8: "格挡",
  9: "减伤",
  10: "暴击",
  11: "暴击抵抗",
  12: "爆伤",
  13: "爆伤抵抗",
  14: "技能伤害",
  15: "免控",
  16: "眩晕免疫",
  17: "冰冻免疫",
  18: "沉默免疫",
  19: "流血免疫",
  20: "中毒免疫",
  21: "灼烧免疫",
};

// 装备部位映射
const partMap = {
  1: "武器",
  2: "铠甲",
  3: "头冠",
  4: "坐骑",
};

// 英雄数据
const allHeroesData = ref({});
const heroEquipment = ref({});
const slots = ref([]);
const quenchTimes = ref(0);
const equipBonusName = ref("攻击");
const equipBonusValue = ref(0);

// 属性选项
const attrOptions = computed(() => {
  return Object.entries(attrMap).map(([id, name]) => ({
    label: name,
    value: Number(id),
  }));
});

// 装备部位列表
const equipParts = computed(() => {
  if (!heroEquipment.value) return [];
  return Object.entries(heroEquipment.value).map(([id, equip]) => ({
    id: Number(id),
    name: partMap[Number(id)] || `装备${id}`,
    level: equip?.level || 1,
  }));
});

// 刷新阵容
const refreshHeroes = async () => {
  if (run || loading.value || locking.value) return;
  const version = roleVersion;
  const token = tokenStore.selectedToken;
  if (!token) {
    message.warning("请先选择Token");
    return;
  }

  const tokenId = token.id;
  const status = tokenStore.getWebSocketStatus(tokenId);
  if (status !== "connected") {
    message.error("WebSocket未连接，无法刷新阵容");
    return;
  }

  loading.value = true;
  try {
    // 获取预设队伍信息和角色信息
    const [presetTeamInfo, roleInfo] = await Promise.all([
      tokenStore.sendMessageWithPromise(tokenId, "presetteam_getinfo", {}),
      tokenStore.sendMessageWithPromise(tokenId, "role_getroleinfo", {}),
    ]);

    if (version !== roleVersion) return;
    // 解析队伍数据
    const teamData = parseTeamData(presetTeamInfo);
    const role = roleInfo?.role || roleInfo;
    const heroData = role?.heroes || {};
    const items = role?.items || {};

    // 更新白玉和彩玉数量
    jadeCount.value = items["1022"]?.quantity || 0;
    colorJadeCount.value = items["1023"]?.quantity || 0;

    // 构建英雄列表
    const heroList = buildHeroList(teamData, heroData);
    heroes.value = heroList;
    allHeroesData.value = heroData;
    if (selectedHeroId.value) {
      const heroId = selectedHeroId.value;
      selectHero(heroData[String(heroId)] ? heroId : null);
    }

    message.success("阵容刷新成功");
  } catch (error) {
    if (version === roleVersion)
      message.error(`刷新阵容失败: ${error.message}`);
  } finally {
    if (version === roleVersion) loading.value = false;
  }
};

// 解析队伍数据
const parseTeamData = (presetTeamInfo) => {
  if (!presetTeamInfo) {
    return {
      useTeamId: 1,
      teams: {},
    };
  }
  const root = presetTeamInfo.presetTeamInfo ?? presetTeamInfo;
  const findUseIdRec = (obj) => {
    if (!obj || typeof obj !== "object") return null;
    if (typeof obj.useTeamId === "number") return obj.useTeamId;
    for (const k of Object.keys(obj)) {
      const v = findUseIdRec(obj[k]);
      if (v) return v;
    }
    return null;
  };
  const useTeamId =
    root.useTeamId ?? root.presetTeamInfo?.useTeamId ?? findUseIdRec(root) ?? 1;

  const dict = root.presetTeamInfo ?? root;
  const teams = {};
  const ids = Object.keys(dict || {}).filter((k) => /^\d+$/.test(k));
  for (const idStr of ids) {
    const id = Number(idStr);
    const node = dict[idStr];
    if (!node) {
      teams[id] = { teamInfo: {} };
      continue;
    }
    if (node.teamInfo) {
      teams[id] = { teamInfo: node.teamInfo };
    } else if (node.heroes) {
      const ti = {};
      node.heroes.forEach((h, idx) => {
        ti[String(idx + 1)] = h;
      });
      teams[id] = { teamInfo: ti };
    } else if (typeof node === "object") {
      const hasHero = Object.values(node).some(
        (v) => v && typeof v === "object" && "heroId" in v,
      );
      teams[id] = { teamInfo: hasHero ? node : {} };
    } else {
      teams[id] = { teamInfo: {} };
    }
  }
  return { useTeamId: Number(useTeamId) || 1, teams };
};

// 构建英雄列表
const buildHeroList = (teamData, heroData) => {
  const { useTeamId, teams } = teamData;
  const currentTeam = teams[useTeamId] || { teamInfo: {} };
  const teamInfo = currentTeam.teamInfo;

  const heroList = [];

  // 从当前队伍中获取英雄
  for (const [position, hero] of Object.entries(teamInfo)) {
    const heroId = hero?.heroId || hero?.id;
    if (!heroId) continue;

    const heroDetail = heroData[String(heroId)] || {};
    heroList.push({
      id: heroId,
      name: HERO_DICT[heroId]?.name || `武将${heroId}`,
      position: Number(position),
      level: hero?.level || heroDetail?.level || 1,
      equipment: heroDetail?.equipment || {},
    });
  }

  // 如果队伍中没有英雄，从所有英雄中获取
  if (heroList.length === 0 && Object.keys(heroData).length > 0) {
    for (const [id, hero] of Object.entries(heroData)) {
      if (hero && hero.equipment) {
        heroList.push({
          id: Number(id),
          name: HERO_DICT[Number(id)]?.name || `武将${Number(id)}`,
          position: heroList.length + 1,
          level: hero?.level || 1,
          equipment: hero?.equipment || {},
        });
        if (heroList.length >= 5) break;
      }
    }
  }

  // 按位置排序
  return heroList.sort((a, b) => a.position - b.position);
};

// 选择英雄
const selectHero = (heroId) => {
  if (run || locking.value) return;
  selectedHeroId.value = heroId;
  selectedPart.value = null;
  quenchCount.value = 0;

  // 获取英雄装备
  const heroDetail = allHeroesData.value[String(heroId)] || {};
  heroEquipment.value = heroDetail?.equipment || {};
};

// 选择装备部位
const selectPart = (partId) => {
  if (run || locking.value) return;
  selectedPart.value = partId;
  quenchCount.value = 0;

  // 获取装备详情
  const equip = heroEquipment.value[partId];
  if (equip) {
    // 更新洗练次数和加成
    quenchTimes.value = equip.quenchTimes || 0;

    // 根据部位类型更新加成名称
    const bonusType =
      partId === 1
        ? "quenchAttackExt"
        : partId === 3
          ? "quenchDefenseExt"
          : "quenchHpExt";
    equipBonusName.value =
      partId === 1 ? "攻击" : partId === 3 ? "防御" : "血量";
    equipBonusValue.value = equip[bonusType] || 0;

    // 更新孔位信息
    updateSlots(equip.quenches || {});
  } else {
    quenchTimes.value = 0;
    equipBonusValue.value = 0;
    slots.value = [];
  }
};

// 更新孔位信息
const updateSlots = (quenches) => {
  const slotList = [];
  const slotKeys = Object.keys(quenches).sort((a, b) => Number(a) - Number(b));

  for (const key of slotKeys) {
    const slotId = Number(key);
    const slot = quenches[key];
    slotList.push({
      id: slotId,
      attrId: slot.attrId || null,
      attrNum: slot.attrNum || 0,
      isLocked: slot.isLocked || slot.locked || false,
      colorId: slot.colorId || 0,
    });
  }

  slots.value = slotList;
};

// 获取属性名称
const getAttrName = (attrId) => {
  return attrMap[attrId] || `属性${attrId}`;
};

// 密码验证
const verifyPassword = async () => {
  if (isVerifying.value) return;
  const version = roleVersion;
  if (!password.value) {
    passwordError.value = "请输入密码";
    return;
  }

  const token = tokenStore.selectedToken;
  if (!token) {
    message.warning("请先选择Token");
    return;
  }

  const tokenId = token.id;
  const status = tokenStore.getWebSocketStatus(tokenId);
  if (status !== "connected") {
    message.error("WebSocket未连接，无法验证密码");
    return;
  }

  isVerifying.value = true;
  passwordError.value = "";

  try {
    await tokenStore.sendMessageWithPromise(tokenId, "role_commitpassword", {
      password: password.value,
      passwordType: 1,
    });

    if (version !== roleVersion) return;
    isPasswordValidated.value = true;
    message.success("密码验证成功");
  } catch (error) {
    if (version !== roleVersion) return;
    passwordError.value = `验证失败: ${error.message}`;
    message.error(`密码验证失败: ${error.message}`);
  } finally {
    if (version === roleVersion) isVerifying.value = false;
  }
};

// 重置密码验证
const resetPasswordValidation = () => {
  isPasswordValidated.value = false;
  password.value = "";
  passwordError.value = "";
};

// 处理孔位锁定
const handleSlotLock = async (slotId, isLocked) => {
  if (run || locking.value || loading.value) return;
  const version = roleVersion;
  const token = tokenStore.selectedToken;
  if (!token || !selectedHeroId.value || !selectedPart.value) {
    message.warning("请先选择武将和装备");
    return;
  }

  // 解锁时需要验证密码
  if (!isLocked && !isPasswordValidated.value) {
    message.warning("请先验证二级密码以解锁孔位");
    // 恢复锁定状态
    const slot = slots.value.find((s) => s.id === slotId);
    if (slot) {
      slot.isLocked = true;
    }
    return;
  }

  const tokenId = token.id;
  locking.value = true;
  try {
    await tokenStore.sendMessageWithPromise(
      tokenId,
      "equipment_updatequenchlock",
      {
        heroId: selectedHeroId.value,
        part: selectedPart.value,
        slot: slotId,
        isLocked,
      },
    );

    if (version !== roleVersion) return;
    const saved = heroEquipment.value[selectedPart.value]?.quenches?.[slotId];
    if (saved) saved.isLocked = isLocked;
    // 更新孔位状态
    const slot = slots.value.find((s) => s.id === slotId);
    if (slot) {
      slot.isLocked = isLocked;
    }

    message.success(isLocked ? "孔位已锁定" : "孔位已解锁");
  } catch (error) {
    if (version === roleVersion)
      message.error(`锁定孔位失败: ${error.message}`);
  } finally {
    if (version === roleVersion) locking.value = false;
  }
};

// 添加条件
const addCondition = () => {
  targetConditions.value.push({
    attrId: null,
    attrValue: null,
  });
};

// 删除条件
const removeCondition = (index) => {
  if (targetConditions.value.length <= 1) {
    message.warning("至少需要保留一个条件");
    return;
  }
  targetConditions.value.splice(index, 1);
};

// A stopped request can still resolve. Only its own run may update equipment
// or arrange another turn, including after a stop followed by a quick restart.
function cancelQuench() {
  if (run) clearTimeout(run.timer);
  run = null;
  state.value.isRunning = false;
}

function stopQuench() {
  cancelQuench();
  message.info("淬炼已停止");
}

function resetRole() {
  roleVersion++;
  cancelQuench();
  resetPasswordValidation();
  loading.value = locking.value = isVerifying.value = false;
  heroes.value = [];
  allHeroesData.value = {};
  selectHero(null);
  slots.value = [];
  jadeCount.value = colorJadeCount.value = 0;
}

watch(
  [
    () => tokenStore.selectedToken?.id,
    () => tokenStore.getWebSocketStatus(tokenStore.selectedToken?.id),
    () => tokenStore.getWebSocketClient(tokenStore.selectedToken?.id),
  ],
  resetRole,
  { flush: "sync" },
);
onScopeDispose(resetRole);

const quenchOnce = () => startQuench("once");
const quenchContinuous = () => startQuench("continuous");
const startAutoQuench = () => startQuench("auto");

function startQuench(mode) {
  if (run || locking.value || loading.value) return;
  const tokenId = tokenStore.selectedToken?.id;
  const heroId = selectedHeroId.value;
  const part = selectedPart.value;
  if (!tokenId || !heroId || !part)
    return message.warning("请先选择武将和装备部位");
  if (tokenStore.getWebSocketStatus(tokenId) !== "connected")
    return message.error("WebSocket未连接，无法执行淬炼");
  const equipment = heroEquipment.value[part];
  if (!equipment?.quenches || !Object.keys(equipment.quenches).length)
    return message.error("未获取到装备孔位信息");
  if (part === 1 && !(equipment.level >= 4000))
    return message.warning("武器需要达到 4000 级");
  const conditions = targetConditions.value
    .filter(
      ({ attrId, attrValue }) =>
        attrId && Number.isFinite(attrValue) && attrValue > 0,
    )
    .map(({ attrId, attrValue }) => ({ attrId, attrValue }));
  if (mode === "auto") {
    if (!conditions.length)
      return message.warning("请至少设置一个有效的目标属性和数值");
    const names = conditions.map(
      (c) => `${getAttrName(c.attrId)} ≥ ${c.attrValue}`,
    );
    message.info(`开始自动淬炼，目标为 ${names.join(" 或 ")}`);
  } else if (mode === "continuous") {
    message.info("开始连续淬炼，出现橙色或红色属性时自动暂停");
  }

  const job = {
    tokenId,
    heroId,
    part,
    mode,
    conditions,
    delay: delay.value ?? 350,
  };
  run = job;
  state.value.isRunning = true;
  return executeQuench(job);
}

async function executeQuench(job) {
  if (job !== run) return;
  const { tokenId, heroId, part, mode, conditions } = job;
  const equip = heroEquipment.value[part];
  const params = { heroId, part, quenchId: 0, quenches: equip.quenches };
  try {
    let seed = 0;
    if (
      Object.values(params.quenches).some(
        (slot) => slot.attrNum > 50 && !(slot.isLocked ?? slot.locked),
      )
    ) {
      const confirmed = await tokenStore.sendMessageWithPromise(
        tokenId,
        "equipment_confirm",
        params,
        15000,
      );
      if (job !== run) return;
      seed =
        confirmed?.role?.heroes?.[heroId]?.equipment?.[part]?.seed ??
        confirmed?.seed ??
        confirmed?.equipment?.seed;
      if (!Number.isSafeInteger(seed) || !seed)
        throw new Error("未能确认装备，未继续淬炼");
    }
    const result = await tokenStore.sendMessageWithPromise(
      tokenId,
      "equipment_quench",
      { ...params, seed, skipOrange: false },
      15000,
    );
    if (job !== run) return;
    const updated =
      result?.role?.heroes?.[heroId]?.equipment?.[part] ?? result?.equipment;
    const quenches = updated?.quenches ?? result?.quenches;
    const attrs = Object.values(quenches ?? {});
    if (
      !attrs.length ||
      attrs.some((slot) => !slot || !Number.isFinite(slot.attrNum))
    )
      throw new Error("未能确认淬炼结果，请刷新阵容核对");

    const next = {
      ...equip,
      ...updated,
      quenches,
      quenchTimes: updated?.quenchTimes ?? (equip.quenchTimes || 0) + 1,
    };
    heroEquipment.value[part] = next;
    quenchCount.value++;
    quenchTimes.value = next.quenchTimes;
    const bonus =
      part === 1
        ? "quenchAttackExt"
        : part === 3
          ? "quenchDefenseExt"
          : "quenchHpExt";
    equipBonusValue.value = next[bonus] ?? 0;
    updateSlots(quenches);
    const items = result?.role?.items;
    jadeCount.value = items?.[1022]?.quantity ?? jadeCount.value;
    colorJadeCount.value = items?.[1023]?.quantity ?? colorJadeCount.value;

    if (mode === "once") return cancelQuench();
    const done =
      mode === "continuous"
        ? attrs.some((slot) => slot.colorId >= 5)
        : conditions.some((c) =>
            attrs.some(
              (slot) => slot.attrId === c.attrId && slot.attrNum >= c.attrValue,
            ),
          );
    if (done) {
      message.success(
        mode === "continuous"
          ? "发现橙色或红色属性，已自动暂停"
          : "已达到目标条件，自动淬炼已停止",
      );
      return cancelQuench();
    }
    job.timer = setTimeout(
      () => executeQuench(job),
      Math.floor(Math.random() * 150) + job.delay,
    );
  } catch (error) {
    if (job !== run) return;
    cancelQuench();
    message.error(`淬炼已停止，请核对装备。 ${error.message}`);
  }
}

// 重置淬炼次数
const resetCount = () => {
  quenchCount.value = 0;
  message.success("已清零");
};
</script>

<style scoped lang="scss">
.refine-container {
  padding: var(--spacing-sm);
}

.toolbar {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  margin-bottom: var(--spacing-md);
  flex-wrap: wrap;
}

.jade-info {
  margin-left: auto;
  display: flex;
  gap: var(--spacing-md);
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
}

.hero-list-section,
.equip-section {
  margin-bottom: var(--spacing-md);
}

h4 {
  margin: 0 0 var(--spacing-sm) 0;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  color: var(--text-primary);
}

.hero-list {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-sm);
  max-height: 220px;
  overflow-y: auto;
  padding: var(--spacing-sm);
  background: var(--bg-tertiary);
  border-radius: var(--border-radius-medium);
}

.hero-item {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  padding: var(--spacing-sm);
  background: var(--bg-primary);
  border: 2px solid transparent;
  border-radius: var(--border-radius-medium);
  cursor: pointer;
  font-size: var(--font-size-sm);
  transition: all 0.2s;
  color: var(--text-primary);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.06);
  min-width: 140px;
  flex: 0 0 calc(25% - 8px);
  box-sizing: border-box;
}

.hero-item:hover {
  border-color: var(--primary-color);
  background: var(--primary-color-light);
}

.hero-item.active {
  border-color: var(--primary-color);
  background: var(--primary-color-light);
  color: var(--primary-color);
}

.hero-avatar {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: var(--bg-tertiary);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  flex-shrink: 0;
}

.hero-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.hero-placeholder {
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-bold);
  color: var(--text-secondary);
}

.hero-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-width: 0;
}

.hero-name {
  font-weight: var(--font-weight-medium);
  font-size: var(--font-size-sm);
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.hero-level {
  font-size: var(--font-size-xs);
  color: var(--text-secondary);
}

.loading,
.empty {
  padding: var(--spacing-md);
  color: var(--text-secondary);
  text-align: center;
  font-size: var(--font-size-sm);
}

.equip-tabs {
  display: flex;
  gap: var(--spacing-sm);
  margin-bottom: var(--spacing-md);
}

.equip-tab {
  flex: 1;
  padding: var(--spacing-sm) var(--spacing-md);
  background: var(--bg-tertiary);
  border: 2px solid transparent;
  border-radius: var(--border-radius-medium);
  cursor: pointer;
  text-align: center;
  transition: all 0.2s;
}

.equip-tab:hover {
  border-color: var(--border-light);
}

.equip-tab.active {
  border-color: var(--primary-color);
  background: var(--primary-color-light);
}

.tab-name {
  font-weight: var(--font-weight-medium);
  font-size: var(--font-size-sm);
  color: var(--text-primary);
}

.tab-level {
  font-size: var(--font-size-xs);
  color: var(--text-secondary);
  margin-top: var(--spacing-xs);
}

.stats {
  display: flex;
  gap: var(--spacing-lg);
  padding: var(--spacing-sm) var(--spacing-md);
  background: var(--bg-tertiary);
  border-radius: var(--border-radius-medium);
  margin-bottom: var(--spacing-md);
}

.stat-item {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
}

.stat-label {
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
}

.stat-value {
  font-weight: var(--font-weight-bold);
  font-size: var(--font-size-md);
  color: var(--primary-color);
}

.slots-section {
  margin-bottom: var(--spacing-md);
}

.slots {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
}

.slot {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  padding: var(--spacing-sm) var(--spacing-md);
  background: var(--bg-tertiary);
  border-radius: var(--border-radius-medium);
  border-left: 4px solid var(--border-light);
  transition: all 0.2s;
}

.slot:hover {
  background: var(--bg-secondary);
}

.slot.locked {
  border-left-color: var(--primary-color);
  background: var(--primary-color-light);
}

/* 孔位颜色样式 */
.slot.color-1 {
  background: rgba(255, 255, 255, 0.1);
  border-left-color: #ffffff;
}

.slot.color-2 {
  background: rgba(76, 175, 80, 0.1);
  border-left-color: #4caf50;
}

.slot.color-3 {
  background: rgba(33, 150, 243, 0.1);
  border-left-color: #2196f3;
}

.slot.color-4 {
  background: rgba(156, 39, 176, 0.1);
  border-left-color: #9c27b0;
}

.slot.color-5 {
  background: rgba(255, 152, 0, 0.1);
  border-left-color: #ff9800;
}

.slot.color-6 {
  background: rgba(244, 67, 54, 0.1);
  border-left-color: #f44336;
}

/* 锁定状态下的颜色样式 */
.slot.locked.color-1 {
  background: rgba(255, 255, 255, 0.2);
}

.slot.locked.color-2 {
  background: rgba(76, 175, 80, 0.2);
}

.slot.locked.color-3 {
  background: rgba(33, 150, 243, 0.2);
}

.slot.locked.color-4 {
  background: rgba(156, 39, 176, 0.2);
}

.slot.locked.color-5 {
  background: rgba(255, 152, 0, 0.2);
}

.slot.locked.color-6 {
  background: rgba(244, 67, 54, 0.2);
}

.slot-label {
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
  min-width: 40px;
  font-weight: var(--font-weight-medium);
}

.slot-attr {
  flex: 1;
  display: flex;
  justify-content: space-between;
  font-weight: var(--font-weight-medium);
  font-size: var(--font-size-sm);
}

.slot-empty {
  flex: 1;
  color: var(--text-tertiary);
  font-size: var(--font-size-sm);
}

.actions {
  display: flex;
  gap: var(--spacing-sm);
  margin-bottom: var(--spacing-md);
  flex-wrap: wrap;
}

.count-info {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: var(--spacing-xs);
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
}

.count-info strong {
  color: var(--primary-color);
  font-size: var(--font-size-md);
}

.auto-section {
  padding: var(--spacing-sm);
  background: var(--bg-tertiary);
  border-radius: var(--border-radius-medium);
}

.auto-form {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  flex-wrap: wrap;
}

/* 条件列表样式 */
.conditions-list {
  margin-bottom: var(--spacing-sm);
}

.condition-item {
  padding: var(--spacing-sm);
  background: rgba(0, 0, 0, 0.05);
  border-radius: var(--border-radius-medium);
  margin-bottom: var(--spacing-sm);
  border: 1px solid var(--border-light);
}

/* 添加条件按钮样式 */
.add-condition {
  margin-bottom: var(--spacing-sm);
  display: flex;
  justify-content: flex-start;
}

/* 延迟设置样式 */
.delay-setting {
  padding-top: var(--spacing-sm);
  border-top: 1px dashed var(--border-light);
}

/* 密码验证区域样式 */
.password-section {
  margin-bottom: var(--spacing-md);
  padding: var(--spacing-sm) var(--spacing-md);
  background: rgba(0, 0, 0, 0.05);
  border-radius: var(--border-radius-medium);
  border: 1px solid var(--border-light);
}

.password-info,
.password-validated {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  flex-wrap: wrap;
}

.password-label {
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
  font-weight: var(--font-weight-medium);
}

.password-error {
  color: var(--color-error);
  font-size: var(--font-size-xs);
  margin-left: var(--spacing-sm);
}

.password-validated {
  justify-content: space-between;
  align-items: center;
}

.form-item {
  display: flex;
  align-items: center;
  gap: var(--spacing-xs);
}

.form-label {
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
}
</style>
