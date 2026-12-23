<template>
  <MyCard class="dream-helper" :status-class="{ active: isRunning }">
    <template #icon>
      <img :src="iconPath" alt="梦境图标" />
    </template>
    <template #title>
      <h3>梦境助手</h3>
    </template>
    <template #badge>
      <span>{{ isRunning ? "运行中" : "已停止" }}</span>
    </template>
    <template #default>
      <div class="dream-helper-content">
        <div class="tabs">
          <div
            class="tab"
            :class="{ active: activeTab === 'battle' }"
            @click="activeTab = 'battle'"
          >
            战斗模块
          </div>
          <div
            class="tab"
            :class="{ active: activeTab === 'buy' }"
            @click="activeTab = 'buy'"
          >
            购买模块
          </div>
        </div>

        <!-- 战斗模块 -->
        <div v-if="activeTab === 'battle'" class="tab-content">
          <div class="team-info">
            <div class="team-title">
              {{
                teamLocked
                  ? "本期已选阵容"
                  : "等级最高的 5 名咸将，同级优先红淬更多的。选定后本期无法更换。"
              }}
            </div>
            <div class="team-list">
              <div class="hero-item" v-for="hero in teamHeroes" :key="hero.id">
                <div
                  class="hero-name"
                  :style="{ borderLeftColor: getTypeColor(hero.type) }"
                >
                  {{ hero.name }}
                </div>
                <a-button
                  v-if="teamLocked"
                  type="primary"
                  size="small"
                  :class="{ 'stop-btn': continuousBattles[hero.id] }"
                  @click="toggleContinuousBattle(hero.id)"
                >
                  {{ continuousBattles[hero.id] ? "停止" : "连续战斗" }}
                </a-button>
              </div>
            </div>
          </div>
          <div class="team-actions">
            <a-button
              type="primary"
              size="small"
              :disabled="isLoading"
              @click="getDreamTeam(false)"
              >获取队伍</a-button
            >
            <a-button
              type="primary"
              size="small"
              :disabled="isLoading || teamLocked"
              @click="getDreamTeam(true)"
              >选择阵容</a-button
            >
            <a-button type="primary" size="small" @click="stopAllBattles"
              >停止所有</a-button
            >
          </div>
        </div>

        <!-- 购买模块 -->
        <div v-if="activeTab === 'buy'" class="tab-content">
          <div class="merchant-info">
            <div class="merchant-title">商品列表</div>
            <div class="merchant-actions">
              <a-button type="primary" size="small" @click="refreshMerchantList"
                >获取商品</a-button
              >
              <a-button type="primary" size="small" @click="buyAllGoldItems"
                >一键购买金币商品</a-button
              >
              <a-button type="primary" size="small" @click="buyAllGoldFishItems"
                >一键购买高级商人鱼竿</a-button
              >
            </div>
          </div>
          <div class="merchant-items" v-if="merchantDataLoaded">
            <div
              class="merchant-section"
              v-for="(items, merchantId) in merchantData"
              :key="merchantId"
            >
              <div class="merchant-name">
                {{ merchantConfig[merchantId].name }}
              </div>
              <div class="items-list">
                <div
                  class="item"
                  v-for="(item, itemIndex) in items"
                  :key="itemIndex"
                >
                  <div
                    class="item-name"
                    :style="{ color: getItemColor(parseInt(merchantId), item) }"
                  >
                    {{ getItemName(parseInt(merchantId), item) }}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>
    <template #action>
      <a-button
        type="primary"
        :disabled="isRunning || isLoading"
        secondary
        size="small"
        block
        @click="startDreamHelper"
      >
        {{ isRunning ? "运行中" : "启动梦境助手" }}
      </a-button>
    </template>
  </MyCard>
</template>

<script setup>
import { useMessage } from "naive-ui";
import { computed, onScopeDispose, ref, watch } from "vue";
import { useTokenStore } from "@/stores/tokenStore";
import { dreamPreview, ensureDreamTeam } from "@/tasks/dreamSelection.js";
import { runWithDailyTaskLock } from "@/utils/dailyTaskState.js";
import {
  dreamSession,
  goldItemsConfig,
  isDungeonOpen,
  merchantConfig,
} from "@/utils/dreamConstants";
import { HERO_DICT as heroData } from "@/utils/HeroList.js";
import MyCard from "../Common/MyCard.vue";

const tokenStore = useTokenStore();
const message = useMessage();

const iconPath = computed(
  () => `${import.meta.env.BASE_URL}174061875626614.png`,
);

// 状态管理
const isRunning = ref(false);
const activeTab = ref("battle");
const isLoading = ref(false);
const teamLocked = ref(false);
const teamHeroes = ref([]);
const continuousBattles = ref({});

// 购买模块状态
const merchantData = ref({ 1: [], 2: [], 3: [] });
const levelId = ref(0);

const merchantDataLoaded = ref(false);

let revision = 0;
function resetRole() {
  revision++;
  isLoading.value = false;
  teamHeroes.value = [];
  teamLocked.value = false;
  continuousBattles.value = {};
  merchantData.value = { 1: [], 2: [], 3: [] };
  merchantDataLoaded.value = false;
  levelId.value = 0;
}
watch(() => tokenStore.selectedToken?.id, resetRole, { flush: "sync" });
onScopeDispose(resetRole);

// 延迟函数
function delay(seconds) {
  return new Promise((resolve) => setTimeout(resolve, seconds * 1000));
}

// 获取类型颜色
function getTypeColor(type) {
  const colorMap = {
    魏国: "#3b82f6",
    蜀国: "#10b981",
    吴国: "#f59e0b",
    群雄: "#ef4444",
  };
  return colorMap[type] || "#8b5cf6";
}

// Preview never locks a roster. An explicit selection always ranks a fresh read.
async function getDreamTeam(select) {
  if (isLoading.value) return;
  const tokenId = tokenStore.selectedToken?.id;
  if (!tokenId) {
    message.warning("请先选择角色");
    return;
  }
  const snapshot = revision;
  const session = dreamSession(
    tokenStore,
    tokenId,
    () => revision === snapshot,
  );
  isLoading.value = true;
  try {
    const result = await runWithDailyTaskLock(tokenId, async () => {
      const role = await session.readRole();
      if (!select) return dreamPreview(role, session.now());
      return ensureDreamTeam({
        role,
        now: session.now,
        write: session.write,
        readRole: session.reread,
      });
    });
    session.check();
    teamLocked.value = result.status !== "ready" && result.ids.length > 0;
    teamHeroes.value = result.ids.map((id) => ({
      id,
      name: heroData[id]?.name ?? `咸将 ${id}`,
      type: heroData[id]?.type,
    }));
    if (result.status === "selected") message.success(result.reason);
    else if (result.status === "deferred") message.warning(result.reason);
    else message.info(result.reason);
  } catch (error) {
    if (revision !== snapshot) return;
    message.error(error.message || "梦境阵容读取失败");
  } finally {
    if (revision === snapshot) isLoading.value = false;
  }
}

// 单个英雄战斗
async function startSingleBattle(heroId) {
  if (!tokenStore.selectedToken) {
    return false;
  }

  const tokenId = tokenStore.selectedToken.id;
  const heroName = heroData[heroId] ? heroData[heroId].name : `ID:${heroId}`;

  try {
    const response = await tokenStore.sendMessageWithPromise(
      tokenId,
      "fight_startdungeon",
      {
        heroId: Number.parseInt(heroId),
      },
      15000,
    );

    if (response) {
      const rawData = response;
      if (rawData) {
        if (rawData.isWin) {
          console.log(`${heroName} 战斗胜利!`);
        } else {
          console.log(`${heroName} 战斗失败`);
        }
      }
      return true;
    }
    return false;
  } catch (error) {
    // 检查是否是2600080或2600050错误码
    if (
      error.message.includes("2600080") ||
      error.message.includes("2600050")
    ) {
      return "stop"; // 返回特殊值表示需要停止
    }
    console.error(`${heroName} 开始战斗出错:`, error);
    return false;
  }
}

// 连续战斗功能
async function startContinuousBattle(heroId) {
  const heroName = heroData[heroId] ? heroData[heroId].name : `ID:${heroId}`;

  continuousBattles.value[heroId] = true;
  message.info(`${heroName} 开始连续战斗`);

  // 连续战斗循环
  while (continuousBattles.value[heroId]) {
    const result = await startSingleBattle(heroId);

    // 如果返回stop，表示遇到2600080或2600050错误，停止战斗
    if (result === "stop") {
      stopContinuousBattle(heroId);
      break;
    }

    // 等待0.1秒再进行下一次战斗
    if (continuousBattles.value[heroId]) {
      await delay(0.1);
    }
  }
}

// 停止连续战斗
function stopContinuousBattle(heroId) {
  const heroName = heroData[heroId] ? heroData[heroId].name : `ID:${heroId}`;

  continuousBattles.value[heroId] = false;
  message.info(`${heroName} 连续战斗已停止`);
}

// 切换连续战斗状态
function toggleContinuousBattle(heroId) {
  if (continuousBattles.value[heroId]) {
    stopContinuousBattle(heroId);
  } else {
    startContinuousBattle(heroId);
  }
}

// 停止所有战斗
function stopAllBattles() {
  continuousBattles.value = {};
  message.info("所有连续战斗已停止");
}

// 获取商品显示名称
function getItemName(merchantId, index) {
  const merchant = merchantConfig[merchantId];
  if (merchant && merchant.items[index] !== undefined) {
    return merchant.items[index];
  }
  return `未知商品(${index})`;
}

// 获取商品颜色
function getItemColor(merchantId, index) {
  const itemName = getItemName(merchantId, index);

  // 黄金鱼竿特殊颜色
  if (itemName.includes("黄金鱼竿")) {
    return "#ffd700";
  }

  // 金币商品颜色
  if (isGoldItem(merchantId, index)) {
    return "#ffa500";
  }

  // 其他商品颜色
  return "#F3BCD6";
}

// 检查是否为金币商品
function isGoldItem(merchantId, index) {
  return (
    goldItemsConfig[merchantId] && goldItemsConfig[merchantId].includes(index)
  );
}

// 购买商品
async function buyItem(merchantId, index, pos) {
  if (!tokenStore.selectedToken) {
    return false;
  }

  const tokenId = tokenStore.selectedToken.id;

  try {
    const response = await tokenStore.sendMessageWithPromise(
      tokenId,
      "dungeon_buymerchant",
      {
        id: merchantId,
        index,
        pos,
      },
      15000,
    );

    return response && response.code === 0;
  } catch (error) {
    console.error("购买商品失败:", error);
    return false;
  }
}

// 批量购买选中的商品

// 一键购买所有金币商品
async function buyAllGoldItems() {
  if (!isDungeonOpen()) {
    message.warning("当前不是梦境开放时间（周三/周四/周日/周一）");
    return;
  }

  if (levelId.value < 4000) {
    message.warning("关卡数小于4000，无法购买金币商品");
    return;
  }

  isRunning.value = true;
  let successCount = 0;
  let failCount = 0;

  // 遍历所有商人的商品
  for (const merchantId in merchantData.value) {
    const items = merchantData.value[merchantId];
    const numId = Number.parseInt(merchantId);

    // 从后往前购买（pos从大到小）
    for (let pos = items.length - 1; pos >= 0; pos--) {
      const index = items[pos];

      if (isGoldItem(numId, index)) {
        try {
          const success = await buyItem(numId, index, pos);
          if (success) {
            successCount++;
          } else {
            failCount++;
          }
        } catch (error) {
          failCount++;
        }

        // 延迟避免请求过快
        await delay(0.5);
      }
    }
  }

  // 重新获取商品列表更新界面
  await refreshMerchantList();

  message.success(
    `一键购买完成: 成功 ${successCount} 件, 失败 ${failCount} 件`,
  );
  isRunning.value = false;
}

// 一键购买所有高级商人鱼竿
async function buyAllGoldFishItems() {
  if (!isDungeonOpen()) {
    message.warning("当前不是梦境开放时间（周三/周四/周日/周一）");
    return;
  }

  if (levelId.value < 4000) {
    message.warning("关卡数小于4000，无法购买金币商品");
    return;
  }

  isRunning.value = true;
  let successCount = 0;
  let failCount = 0;

  const items = merchantData.value[3];
  // 从后往前购买（pos从大到小）
  for (let pos = items.length - 1; pos >= 0; pos--) {
    const index = items[pos];

    if (index === 2) {
      try {
        const success = await buyItem(3, index, pos);
        if (success) {
          successCount++;
        } else {
          failCount++;
        }
      } catch (error) {
        failCount++;
      }

      // 延迟避免请求过快
      await delay(0.5);
    }
  }

  // 重新获取商品列表更新界面
  await refreshMerchantList();

  message.success(
    `一键购买完成: 成功 ${successCount} 件, 失败 ${failCount} 件`,
  );
  isRunning.value = false;
}

// The shop is a read-only entry point until the user explicitly buys.
async function refreshMerchantList() {
  if (!isDungeonOpen()) {
    message.warning("当前不是梦境开放时间（周三/周四/周日/周一）");
    return;
  }
  const tokenId = tokenStore.selectedToken?.id;
  if (!tokenId) {
    message.warning("请先选择角色");
    return;
  }
  const snapshot = revision;
  const session = dreamSession(
    tokenStore,
    tokenId,
    () => revision === snapshot,
  );
  try {
    const role = await session.readRole();
    session.check();
    const merchant =
      dreamPreview(role, session.now()).status === "existing"
        ? role.dungeon.merchant
        : null;
    merchantData.value = { 1: [], 2: [], 3: [], ...merchant };
    merchantDataLoaded.value = !!merchant;
    levelId.value = merchant ? (role.levelId ?? 0) : 0;
    if (merchant) message.success("商品列表获取完成");
    else message.info("本期暂无梦境商品");
  } catch (error) {
    if (revision === snapshot)
      message.error(`获取商品列表失败 · ${error.message}`);
  }
}

// 启动梦境助手
const startDreamHelper = async () => {
  isRunning.value = true;
  try {
    await getDreamTeam(false);
  } finally {
    isRunning.value = false;
  }
};
</script>

<style scoped lang="scss">
.dream-helper-content {
  padding: 10px 0;

  .tabs {
    display: flex;
    margin-bottom: 10px;
    background: var(--bg-tertiary);
    border-radius: var(--border-radius-medium);
    overflow: hidden;

    .tab {
      flex: 1;
      padding: 8px;
      text-align: center;
      cursor: pointer;
      transition: all 0.2s;
      font-size: var(--font-size-sm);

      &.active {
        background: var(--color-primary);
        color: var(--text-light);
      }
    }
  }

  .tab-content {
    padding: 10px 0;
  }

  .team-info {
    margin-bottom: 15px;

    .team-title {
      font-size: var(--font-size-sm);
      color: var(--text-secondary);
      margin-bottom: 8px;
    }

    .team-list {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .hero-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 6px;
      background: var(--bg-tertiary);
      border-radius: var(--border-radius-small);
    }

    .hero-name {
      padding: 4px 8px;
      border-left: 3px solid #8b5cf6;
      font-size: var(--font-size-sm);
    }
  }

  .team-actions {
    display: flex;
    gap: 8px;
    margin-bottom: 15px;
  }

  .merchant-info {
    margin-bottom: 15px;

    .merchant-title {
      font-size: var(--font-size-sm);
      color: var(--text-secondary);
      margin-bottom: 8px;
    }

    .merchant-actions {
      display: flex;
      gap: 8px;
      margin-bottom: 10px;
    }
  }

  .merchant-items {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .merchant-section {
    background: var(--bg-tertiary);
    border-radius: var(--border-radius-small);
    padding: 8px;

    .merchant-name {
      font-size: var(--font-size-sm);
      font-weight: var(--font-weight-semibold);
      margin-bottom: 6px;
    }

    .items-list {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 4px;
      background: var(--bg-primary);
      border-radius: var(--border-radius-xs);
    }

    .item-name {
      font-size: var(--font-size-xs);
    }
  }
}

.stop-btn {
  background-color: var(--color-danger) !important;
  border-color: var(--color-danger) !important;
}
</style>
