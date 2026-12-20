import { defineStore } from "pinia";
import { ref, watch } from "vue";
import { useTokenStore } from "@/stores/tokenStore";
import { gettoday } from "@/utils/clubWarrankUtils";
import { getCurrentTimeByFormat } from "@/utils/DateTimeUtils";
import { extractValidData } from "@/utils/legionWar";
import { battlefieldRosters, saltRequest } from "@/utils/saltMembers";
import { XyzwLegionWarWebSocketClient } from "@/utils/xyzwLegionWarWebSocket";

export const useLegionWarStore = defineStore("legionWar", () => {
  const tokenStore = useTokenStore();

  // 状态
  const isConnected = ref(false);
  const connecting = ref(false);
  const battlefieldId = ref(null);
  const validData = ref(null);
  const legionDetails = ref({});
  const rosterSnapshot = ref(null);
  let controller = new AbortController();
  let loadingDetails = false;
  let needsDetails = false;
  const lastUpdateTime = ref("");
  const isJoined = ref(false); // 是否已进入战场

  // 引用计数，用于管理连接生命周期
  const subscriberCount = ref(0);
  let disconnectTimer = null;

  // WebSocket 实例
  let legionWarWebSocket = null;
  // 消息提示实例（需要在组件中使用，这里先用 console 或者简单的 error throwing，或者在 action 中传入 message）
  // 由于 pinia 中不能直接使用 useMessage，我们可以在 action 中接收 message 对象，或者只抛出错误让组件处理
  // 但为了统一管理，简单的 toast 可以在这里处理，或者通过 global properties，或者不处理 UI 反馈只处理逻辑。
  // 最佳实践：Store 处理逻辑和状态，UI 反馈由组件根据 Store 状态变化或 Action 返回结果来处理。
  // 但为了方便，我们可以返回 Promise，组件 catch 错误显示。

  // 连接 WebSocket
  const connect = async (fieldInfo) => {
    subscriberCount.value++;
    // 匹配页只取一份战场名单，俱乐部资料由匹配页逐家查询。
    if (!fieldInfo) needsDetails = true;

    // 如果有待执行的断开操作，取消它
    if (disconnectTimer) {
      clearTimeout(disconnectTimer);
      disconnectTimer = null;
    }

    if (!tokenStore.selectedToken) {
      // 如果没有token，减少计数并抛出错误
      subscriberCount.value--;
      throw new Error("请先选择一个Token");
    }

    if (isConnected.value) {
      // 已经连接，如果还没进入战场（可能是之前的连接还在但状态不对），尝试重新进入
      if (!isJoined.value && !connecting.value) {
        tryJoinBattlefield();
      } else if (!fieldInfo && !loadingDetails && validData.value) {
        loadDetails(validData.value.legionInfo, controller.signal);
      }
      return;
    }

    if (connecting.value) {
      return; // 正在连接中
    }

    connecting.value = true;
    controller.abort();
    controller = new AbortController();
    const { signal } = controller;
    try {
      const tokenId = tokenStore.selectedToken.id;

      // 1. 获取战场信息
      const info =
        fieldInfo ??
        (
          await saltRequest(
            tokenStore,
            tokenId,
            signal,
            "legion_getbattlefield",
          )
        )?.info;
      if (!info) {
        throw new Error("无法获取战场信息");
      }

      battlefieldId.value = info.battlefieldId;

      // 2. 构建 WS URL
      const baseWsUrl =
        "wss://xxz-xyzw-new.hortorgames.com/agent" +
        `?p=${encodeURIComponent(tokenStore.selectedToken.token)}` +
        `&e=x&sid2=${info.sid}&lang=chinese` +
        `&sid2=${info.sid}`;

      // 3. 建立连接
      legionWarWebSocket = new XyzwLegionWarWebSocketClient({
        url: baseWsUrl,
        utils: null,
        hint: battlefieldId.value,
        heartbeatMs: 5000,
      });

      legionWarWebSocket.onConnect = () => {
        if (signal.aborted) return;
        console.log("战场WebSocket连接成功");
        isConnected.value = true;
        connecting.value = false;

        // 延迟发送进入战场指令
        setTimeout(() => {
          if (!signal.aborted) tryJoinBattlefield();
        }, 1000);
      };

      legionWarWebSocket.setMessageListener((msg) => {
        if (signal.aborted || tokenId !== tokenStore.selectedToken?.id) return;
        const cmd = msg?.cmd || "unknown";
        // 1. war_getbattlefieldinfo: 完整的战场快照
        if (
          cmd.includes("war_getbattlefieldinfo") &&
          msg.rawData?.battlefield
        ) {
          rosterSnapshot.value = {
            tokenId,
            battlefieldId: battlefieldId.value,
            date: gettoday(),
            clubs: battlefieldRosters(msg.rawData.battlefield),
          };
          const extracted = extractValidData(msg.rawData);
          if (extracted) {
            validData.value = extracted;
            lastUpdateTime.value = getCurrentTimeByFormat("HH:mm:ss");

            if (needsDetails && !loadingDetails)
              loadDetails(extracted.legionInfo, signal);
          }
        }
      });

      legionWarWebSocket.onDisconnect = (event) => {
        if (signal.aborted) return;
        controller.abort();
        loadingDetails = false;
        console.log("战场WebSocket断开", event);
        isConnected.value = false;
        isJoined.value = false;
        connecting.value = false;
        // 不清除 validData，以便在断开后仍能看到最后的数据？或者清除？
        // 原组件中没有清除 validData (Map)，但 Statistics 组件也没有清除。
        // 为了体验，断开后保留最后数据比较好。
      };

      legionWarWebSocket.onError = (error) => {
        if (signal.aborted) return;
        console.error("战场WebSocket错误", error);
        isConnected.value = false;
        isJoined.value = false;
        connecting.value = false;
      };

      legionWarWebSocket.init();
    } catch (error) {
      if (signal.aborted) return;
      console.error("连接失败:", error);
      connecting.value = false;
      subscriberCount.value--; // 连接失败，回滚计数
      throw error;
    }
  };

  const tryJoinBattlefield = () => {
    if (legionWarWebSocket && isConnected.value) {
      legionWarWebSocket.send("war_enterbattlefield", {
        battlefieldId: battlefieldId.value,
        useGzip: true,
      });
      isJoined.value = true;

      // 主动请求一次数据
      refreshData();
    }
  };

  const disconnect = (force = false) => {
    if (subscriberCount.value > 0) {
      subscriberCount.value--;
    }

    if (force) {
      // 强制断开，重置计数
      subscriberCount.value = 0;
      performDisconnect();
    } else if (subscriberCount.value <= 0) {
      // 延迟断开，防止页面切换时频繁断连
      if (disconnectTimer) clearTimeout(disconnectTimer);

      disconnectTimer = setTimeout(() => {
        if (subscriberCount.value <= 0) {
          performDisconnect();
        }
      }, 3000); // 3秒缓冲期
    }
  };

  const performDisconnect = () => {
    controller.abort();
    loadingDetails = false;
    needsDetails = false;
    if (legionWarWebSocket) {
      legionWarWebSocket.disconnect();
      legionWarWebSocket = null;
    }
    isConnected.value = false;
    isJoined.value = false;
    connecting.value = false;
    // validData.value = null; // 可选：是否清空数据
    battlefieldId.value = null;
    disconnectTimer = null;
  };

  async function fetchRoster(fieldInfo, signal) {
    const tokenId = tokenStore.selectedToken?.id;
    const ready = () =>
      rosterSnapshot.value?.tokenId === tokenId &&
      rosterSnapshot.value?.date === gettoday() &&
      String(rosterSnapshot.value?.battlefieldId) ===
        String(fieldInfo.battlefieldId);
    if (ready()) return;
    await connect(fieldInfo);
    try {
      if (
        ready() ||
        signal.aborted ||
        (!connecting.value && !isConnected.value)
      )
        return;
      // 战场尚未开放或没有快照时，仍可用匹配和俱乐部资料继续查询。
      await new Promise((resolve) => {
        const timer = setTimeout(finish, 10000);
        const unwatch = watch(
          () => ready() || (!connecting.value && !isConnected.value),
          finish,
        );
        signal.addEventListener("abort", finish, { once: true });
        function finish() {
          clearTimeout(timer);
          unwatch();
          signal.removeEventListener("abort", finish);
          resolve();
        }
      });
    } finally {
      if (tokenStore.selectedToken?.id === tokenId) disconnect();
    }
  }

  const refreshData = () => {
    if (!isConnected.value || !legionWarWebSocket) {
      // 如果未连接，尝试连接
      // 但 refreshData 通常由用户手动触发，这里还是抛错比较合适，或者静默失败
      console.warn("请先连接到战场");
      return;
    }

    if (!battlefieldId.value) {
      console.warn("未获取到战场ID");
      return;
    }

    legionWarWebSocket.send("war_getbattlefieldinfo", {
      battlefieldId: battlefieldId.value,
    });
  };

  const fetchLegionDetail = async (legionId) => {
    const tokenId = tokenStore.selectedToken?.id;
    if (!tokenId) return;
    const response = await saltRequest(
      tokenStore,
      tokenId,
      controller.signal,
      "legion_getinfobyid",
      { legionId },
    );
    const info = response?.legionData || response?.info;
    if (info) legionDetails.value[legionId] = info;
  };

  async function loadDetails(legions, signal) {
    loadingDetails = true;
    try {
      for (const { id } of Object.values(legions)) {
        if (signal.aborted || !subscriberCount.value) return;
        if (!legionDetails.value[id]) await fetchLegionDetail(id);
      }
    } catch (error) {
      if (!signal.aborted) console.warn("盐场公告查询已停止", error.message);
    } finally {
      if (!signal.aborted) loadingDetails = false;
    }
  }

  watch(
    () => tokenStore.selectedToken?.id,
    () => {
      disconnect(true);
      rosterSnapshot.value = null;
      validData.value = null;
      legionDetails.value = {};
    },
    { flush: "sync" },
  );

  return {
    // State
    isConnected,
    connecting,
    battlefieldId,
    validData,
    rosterSnapshot,
    legionDetails,
    lastUpdateTime,
    isJoined,

    // Actions
    connect,
    fetchRoster,
    disconnect,
    refreshData,
    fetchLegionDetail,
  };
});
