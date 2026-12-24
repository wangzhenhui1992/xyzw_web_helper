import type { ProtoMsg } from "@/utils/bonProtocol";
import { defineStore } from "pinia";
import {
  computed,
  markRaw,
  onScopeDispose,
  ref,
  shallowReactive,
  watch,
} from "vue";
import useIndexedDB from "@/hooks/useIndexedDB";

import {
  commitRoleEdit,
  persistence,
  useWorkspaceRef,
} from "@/persistence/store";
import { connectionStorage, coordinateTabs } from "@/persistence/temporary";
import router from "@/router";
import { foreground } from "@/tasks/api";
import { g_utils } from "@/utils/bonProtocol";

import { gameLogger, tokenLogger, wsLogger } from "@/utils/logger";
import { generateRandomSeed } from "@/utils/randomSeed";
import {
  scheduleAuthUserRequest,
  setAuthUserRateLimiterCallback,
  transformToken,
} from "@/utils/token";
import {
  isDouyinMethod,
  isPermanentToken,
  previewTokenImport,
  pruneRoleReferences,
  usesBinRefresh,
  validateRole,
} from "@/utils/tokenImport";
import {
  refreshTokenFromCombUser,
  roleIndexFromServerId,
} from "@/utils/wechatForceLogout";
import { XyzwWebSocketClient } from "@/utils/xyzwWebSocket";
import { $emit, emitPlus } from "./events/index.js";

const { getArrayBuffer, storeArrayBuffer, deleteArrayBuffer } = useIndexedDB();

declare interface TokenData {
  id: string;
  name: string;
  token: string; // 原始Base64 token
  wsUrl: string | null; // 可选的自定义WebSocket URL
  server: string;
  remark?: string; // 备注信息
  importMethod?:
    | "manual"
    | "bin"
    | "url"
    | "wxQrcode"
    | "dyWxQrcode"
    | "dyQrcode"
    | "mobile"
    | "wxForceLogout";
  sourceUrl?: string; // 当importMethod为url时，存储url链接
  avatar?: string; // 用户头像URL
  upgradedToPermanent?: boolean; // 是否升级为长期有效
  upgradedAt?: string; // 升级时间
  updatedAt?: string; // 更新时间
  combUser?: Record<string, unknown>;
  serverId?: string | number;
  roleId?: string | number;
  roleIndex?: number;
}

declare interface WebSocketConnection {
  status:
    "connecting" | "connected" | "disconnecting" | "disconnected" | "error";
  client: XyzwWebSocketClient | null;
  connectedAt?: string | null;
  closeCode?: number;
  reconnectAttempts: number;
  reconnectBlocked?: boolean;
  verified?: boolean;
  lastError: { timestamp: string; error: string } | null;
  tokenId: string;
  sessionId: string;
  createdAt: string;
  lastMessageAt: string | null;
  randomSeedSynced?: boolean;
  lastRandomSeedSource?: number | null;
  lastRandomSeed?: number | null;
}

declare type WebCtx = Record<string, Partial<WebSocketConnection>>;

declare interface ConnectLock {
  tokenId: string;
  operation: "connect" | "disconnect";
  timestamp: number;
  sessionId: string;
}
declare type LockCtx = Record<string, Partial<ConnectLock>>;

// 分组接口定义
declare interface TokenGroup {
  id: string;
  name: string;
  color: string; // 分组颜色，用于UI显示
  tokenIds: string[]; // 属于该分组的token ID列表
  createdAt?: string;
  updatedAt?: string;
}

export const gameTokens = useWorkspaceRef("gameTokens", [] as TokenData[]);
export const hasTokens = computed(() => gameTokens.value.length > 0);
export const selectedTokenId = useWorkspaceRef("selectedTokenId", "");
export const selectedToken = computed(() => {
  return gameTokens.value?.find((token) => token.id === selectedTokenId.value);
});
export const selectedRoleInfo = useWorkspaceRef(
  "selectedRoleInfo",
  null as any,
);

// 跨标签页连接协调
const activeConnections = ref({});

const reconnectDelays = [2000, 5000, 10000, 30000];
const transientCloseCodes = new Set([1001, 1005, 1006, 1011, 1012, 1013, 1014]);
const loginConflict =
  /(?:异地|重复|(?:其他|其它|别处).{0,8})登[录陆]|被踢下线|顶号|(?:other|duplicate)[_ ]?login|logged in (?:elsewhere|on another device)|kick(?:ed)? out/i;

// Token分组管理
export const tokenGroups = useWorkspaceRef("tokenGroups", [] as TokenGroup[]);

/**
 * 重构后的Token管理存储
 * 以名称-token列表形式管理多个游戏角色
 */
export const useTokenStore = defineStore("tokens", () => {
  const wsConnections = ref<WebCtx>({}); // WebSocket连接状态
  const connectionLocks = ref<LockCtx>({}); // 连接操作锁，防止竞态条件
  // 本机常驻只在当前网页有效，各角色独立计时；普通控制台仍只重连当前角色。
  const keptOnline = shallowReactive(new Set<string>());
  const retries = shallowReactive(
    new Map<
      string,
      {
        timer: ReturnType<typeof setTimeout>;
        attempt: number;
        retryAt: number;
        cooldown: boolean;
      }
    >(),
  );
  const isKeptOnline = (id: string) => keptOnline.has(id);
  const reconnectState = (id: string) => retries.get(id);
  const reconnectingTokenId = computed(() =>
    retries.has(selectedTokenId.value) ? selectedTokenId.value : null,
  );
  const cancelReconnect = (tokenId: string) => {
    const retry = retries.get(tokenId);
    if (!retry) return;
    clearTimeout(retry.timer);
    retries.delete(tokenId);
  };
  function stopKeeping(id: string) {
    keptOnline.delete(id);
    cancelReconnect(id);
  }
  watch(
    selectedTokenId,
    (_, previous) => {
      if (!isKeptOnline(previous)) cancelReconnect(previous);
    },
    { flush: "sync" },
  );
  onScopeDispose(() => {
    for (const id of retries.keys()) cancelReconnect(id);
    for (const id of keptOnline) closeWebSocketConnection(id);
  });

  // 每个角色保留独立数据，切换角色后旧连接的响应不会覆盖当前页面。
  const createGameData = () =>
    ref({
      roleInfo: null,
      legionInfo: null,
      commonActivityInfo: null, // 消耗活动进度
      bossTowerInfo: null, //宝库
      evoTowerInfo: null, //怪异塔
      presetTeam: null,
      battleVersion: null as number | null, // 战斗版本号
      studyStatus: {
        isAnswering: false,
        questionCount: 0,
        answeredCount: 0,
        status: "", // '', 'starting', 'answering', 'claiming_rewards', 'completed'
        timestamp: null,
      },
      lastUpdated: null as string | null,
    });
  const gameDataByToken = shallowReactive(
    new Map<string, ReturnType<typeof createGameData>>(),
  );
  const getTokenGameData = (tokenId: string | null) => {
    const key = tokenId || "";
    if (!gameDataByToken.has(key)) gameDataByToken.set(key, createGameData());
    return gameDataByToken.get(key)!;
  };
  const gameData = computed(
    () => getTokenGameData(selectedTokenId.value).value,
  );

  // 获取当前选中token的角色信息
  const selectedTokenRoleInfo = computed(() => {
    return gameData.value.roleInfo;
  });

  const readStatisticsValue = (stats: any, key: string) => {
    if (!stats) return undefined;
    try {
      if (typeof stats.get === "function") {
        return stats.get(key);
      }
      if (Object.prototype.hasOwnProperty.call(stats, key)) {
        return stats[key];
      }
    } catch (error) {
      gameLogger.warn("读取统计数据失败:", error);
    }
    return undefined;
  };

  const extractLastLoginTimestamp = (payload: any) => {
    if (!payload) return null;

    const candidateSources = [
      payload?.role?.statistics,
      payload?.statistics,
      payload?.role?.statisticsTime,
      payload?.statisticsTime,
    ];

    const candidateKeys = [
      "last:login:time",
      "lastLoginTime",
      "last_login_time",
    ];

    for (const stats of candidateSources) {
      if (!stats) continue;
      for (const key of candidateKeys) {
        const value = readStatisticsValue(stats, key);
        if (value !== undefined && value !== null) {
          const numeric = Number(value);
          if (!Number.isNaN(numeric) && numeric > 0) {
            return numeric;
          }
        }
      }
    }
    return null;
  };

  const syncRandomSeedFromStatistics = (
    tokenId: string,
    rolePayload: any,
    client: XyzwWebSocketClient | null,
  ) => {
    if (!client) return;
    const connection = wsConnections.value[tokenId];
    if (!connection || connection.status !== "connected") {
      return;
    }

    const lastLoginTime = extractLastLoginTimestamp(rolePayload);
    if (!lastLoginTime) {
      return;
    }

    if (
      connection.randomSeedSynced &&
      connection.lastRandomSeedSource === lastLoginTime
    ) {
      return;
    }

    const randomSeed = generateRandomSeed(lastLoginTime);

    try {
      client.send("system_custom", {
        key: "randomSeed",
        value: randomSeed,
      });
      connection.randomSeedSynced = true;
      connection.lastRandomSeedSource = lastLoginTime;
      connection.lastRandomSeed = randomSeed;
      wsLogger.info(`同步 randomSeed [${tokenId}]`, {
        lastLoginTime,
        randomSeed,
      });
    } catch (error) {
      wsLogger.error(`发送 randomSeed 失败 [${tokenId}]`, error);
    }
  };

  // Token管理
  /**
   * Persist a token record under its existing byte-derived identity.
   * @param {TokenData} tokenData Imported credential and role metadata.
   * @returns {TokenData} Stored token record.
   */
  const addToken = (tokenData: TokenData) => {
    const id =
      tokenData.id ||
      `token_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const newToken = {
      id,
      name: tokenData.name,
      token: tokenData.token, // 保存原始Base64 token
      wsUrl: tokenData.wsUrl || null, // 可选的自定义WebSocket URL
      server: tokenData.server || "",
      remark: tokenData.remark || "", // 备注信息
      level: tokenData.level || 1,
      profession: tokenData.profession || "",
      createdAt: new Date().toISOString(),
      lastUsed: new Date().toISOString(),
      isActive: true,
      // URL获取相关信息
      sourceUrl: tokenData.sourceUrl || null, // Token来源URL（用于刷新）
      importMethod: tokenData.importMethod || "manual",
      avatar: tokenData.avatar || "", // 用户头像
      combUser: tokenData.combUser || null,
      serverId: tokenData.serverId ?? null,
      roleId: tokenData.roleId ?? null,
      roleIndex: tokenData.roleIndex ?? null,
    };

    gameTokens.value.push(newToken);
    return newToken;
  };

  /**
   * Merge token metadata without replacing unrelated stored fields.
   * @param {string} tokenId Existing token identity.
   * @param {Partial<TokenData>} updates Fields to merge.
   * @returns {boolean} Whether the token was found and updated.
   */
  const updateToken = (tokenId: string, updates: Partial<TokenData>) => {
    const index = gameTokens.value.findIndex((token) => token.id === tokenId);
    if (index !== -1) {
      gameTokens.value[index] = {
        ...gameTokens.value[index],
        ...updates,
        updatedAt: new Date().toISOString(),
      };
      return true;
    }
    return false;
  };

  /**
   * Remove token metadata, its active connection and associated persisted BIN data.
   * @param {string[]} ids Confirmed workspace role IDs.
   * @param {boolean} all Also clear orphan BIN records.
   * @returns {Promise<boolean>} Resolves to true when token cleanup finishes.
   */
  const removeRoles = async (ids: string[], all = false) => {
    const removing = new Set(ids);
    const result = await commitRoleEdit((records: Map<string, string>) => {
      const roles = gameTokens.value.filter((r) => !removing.has(r.id));
      records.set("gameTokens", JSON.stringify(roles));
      const valid = new Set(roles.map((r) => r.id));
      pruneRoleReferences(records, valid);
      for (const key of records.keys())
        if (
          key.startsWith("bin:") &&
          (removing.has(key.slice(4)) || (all && !valid.has(key.slice(4))))
        )
          records.delete(key);
      for (const id of removing)
        for (const prefix of [
          "daily-settings:",
          "dailyTasks_",
          "game-settings:",
          "saved_lineups_",
        ])
          records.delete(prefix + id);
      return { roles, groups: JSON.parse(records.get("tokenGroups") ?? "[]") };
    });
    for (const id of removing) {
      stopKeeping(id);
      if (wsConnections.value[id]) closeWebSocketConnection(id);
      gameDataByToken.delete(id);
    }
    if (removing.has(selectedTokenId.value)) {
      selectedTokenId.value = null;
      selectedRoleInfo.value = null;
    }
    gameTokens.value = result.roles;
    if (tokenGroups.value.length) tokenGroups.value = result.groups;
    return true;
  };
  const removeToken = (tokenId: string) => removeRoles([tokenId]);

  const selectToken = (tokenId: string, forceReconnect = false) => {
    const token = gameTokens.value.find((t) => t.id === tokenId);
    if (!token) {
      return null;
    }

    // 检查是否已经是当前选中的token
    const isAlreadySelected = selectedTokenId.value === tokenId;
    const existingConnection = wsConnections.value[tokenId];
    const isConnected = existingConnection?.status === "connected";
    const isConnecting = existingConnection?.status === "connecting";

    tokenLogger.debug(`选择Token: ${tokenId}`, {
      isAlreadySelected,
      isConnected,
      isConnecting,
      forceReconnect,
    });

    // 更新选中状态
    selectedTokenId.value = tokenId;

    // 更新最后使用时间
    updateToken(tokenId, { lastUsed: new Date().toISOString() });
    //避免点击断开链接
    if (
      isConnected ||
      isConnecting ||
      (isKeptOnline(tokenId) && retries.has(tokenId))
    ) {
      return token;
    }
    // 智能连接判断
    const shouldCreateConnection =
      forceReconnect || // 强制重连
      !isAlreadySelected || // 首次选择此token
      !existingConnection || // 没有现有连接
      existingConnection.status === "disconnected" || // 连接已断开
      existingConnection.status === "error"; // 连接出错

    if (shouldCreateConnection) {
      if (isAlreadySelected && !forceReconnect) {
        wsLogger.info(`Token已选中但无连接，创建新连接: ${tokenId}`);
      } else if (!isAlreadySelected) {
        wsLogger.info(`切换到新Token，创建连接: ${tokenId}`);
      } else if (forceReconnect) {
        wsLogger.info(`强制重连Token: ${tokenId}`);
      }

      // 创建WebSocket连接
      createWebSocketConnection(tokenId, token.token, token.wsUrl);
    } else {
      if (isConnected) {
        wsLogger.debug(`Token已连接，跳过连接创建: ${tokenId}`);
      } else if (isConnecting) {
        wsLogger.debug(`Token连接中，跳过连接创建: ${tokenId}`);
      } else {
        wsLogger.debug(`Token已选中且有连接，跳过连接创建: ${tokenId}`);
      }
    }

    return token;
  };

  // Token刷新尝试记录
  const tokenRefreshAttempts = ref<Record<string, number>>({});

  // 尝试自动刷新Token
  const attemptTokenRefresh = async (
    tokenId: string,
    forceReconnect = false,
  ) => {
    // 检查冷却时间 (10秒)
    const lastAttempt = tokenRefreshAttempts.value[tokenId] || 0;
    const now = Date.now();
    if (now - lastAttempt < 10000) {
      wsLogger.warn(`Token刷新过于频繁，跳过 [${tokenId}]`);
      return false;
    }
    tokenRefreshAttempts.value[tokenId] = now;

    const gameToken = gameTokens.value.find((t) => t.id === tokenId);
    if (!gameToken) return false;
    const originalConnection = wsConnections.value[tokenId];

    wsLogger.info(`尝试自动刷新Token [${tokenId}]`);
    let refreshSuccess = false;

    try {
      if (gameToken.importMethod === "url" && gameToken.sourceUrl) {
        // URL形式token刷新
        const token = await scheduleAuthUserRequest(async () => {
          const response = await fetch(gameToken.sourceUrl!);
          if (response.ok) {
            const data = await response.json();
            if (data.token) {
              return data.token;
            }
          }
          return null;
        });
        if (token) {
          updateToken(tokenId, { ...gameToken, token });
          wsLogger.info(`从URL获取token成功: ${gameToken.name}`);
          refreshSuccess = true;
        }
      } else if (
        !isDouyinMethod(gameToken.importMethod) &&
        gameToken.combUser
      ) {
        const refreshed = await refreshTokenFromCombUser(
          gameToken.combUser as any,
          {
            serverId: gameToken.serverId,
            roleIndex: gameToken.roleIndex,
            roleId: gameToken.roleId,
          },
        );
        updateToken(tokenId, {
          ...gameToken,
          token: refreshed.token,
          serverId: refreshed.role.serverId,
          roleId: refreshed.role.roleId,
          roleIndex: roleIndexFromServerId(refreshed.role.serverId),
          lastRefreshed: Date.now(),
        } as any);
        refreshSuccess = true;
      } else if (gameToken.importMethod === "wxForceLogout") {
        wsLogger.error(`Token刷新失败: 未保存 combUser [${tokenId}]`);
      } else if (usesBinRefresh(gameToken.importMethod)) {
        // Bin形式token刷新
        let userToken: ArrayBuffer | null = await getArrayBuffer(tokenId);
        let usedOldKey = false;

        // Douyin records have always been keyed by ID. Names can coincide across channels.
        if (!userToken && !isDouyinMethod(gameToken.importMethod)) {
          const tokenByName = await getArrayBuffer(gameToken.name);
          if (tokenByName) {
            userToken = tokenByName;
            usedOldKey = true;
          }
        }

        if (userToken) {
          const token = await transformToken(userToken);
          updateToken(tokenId, { ...gameToken, token });
          if (usedOldKey) {
            const saved = await storeArrayBuffer(tokenId, userToken);
            if (saved) {
              await deleteArrayBuffer(gameToken.name);
            }
          }
          refreshSuccess = true;
        } else {
          wsLogger.error(`Token刷新失败: 未找到BIN数据 [${tokenId}]`);
        }
      }
    } catch (error) {
      wsLogger.error(`Token刷新过程出错 [${tokenId}]:`, error);
    }

    if (refreshSuccess) {
      wsLogger.info(`Token刷新成功 [${tokenId}]`);

      const currentPath = router.currentRoute.value.path;
      const shouldReconnect =
        forceReconnect ||
        currentPath === "/tokens" ||
        currentPath === "/admin/game-features";

      if (
        shouldReconnect &&
        selectedTokenId.value === tokenId &&
        wsConnections.value[tokenId] === originalConnection &&
        originalConnection?.status !== "disconnecting"
      ) {
        wsLogger.info(`触发自动重连 [${tokenId}]`);
        selectToken(tokenId, true);
      }
      return true;
    } else {
      wsLogger.error(`Token刷新失败，请手动重新导入 [${tokenId}]`);
      return false;
    }
  };

  // 游戏消息处理
  const handleGameMessage = async (
    tokenId: string,
    message: ProtoMsg,
    client: any,
  ) => {
    try {
      if (!message) {
        gameLogger.warn(`消息处理跳过 [${tokenId}]: 无效消息`);
        return;
      }
      if (message.error) {
        const errText = String(message.error).toLowerCase();
        const conn = wsConnections.value[tokenId];
        gameLogger.warn(`消息处理跳过 [${tokenId}]:`, message.error);
        if (conn && loginConflict.test(errText)) {
          conn.reconnectBlocked = true;
          if (isKeptOnline(tokenId)) closeWebSocketConnection(tokenId);
          return;
        }
        if (errText.includes("token") && errText.includes("expired")) {
          if (conn) {
            conn.reconnectBlocked = true;
            conn.status = "error";
            conn.lastError = {
              timestamp: new Date().toISOString(),
              error: "token expired",
            };
          }

          const gameToken = gameTokens.value.find((t) => t.id === tokenId);
          if (gameToken) {
            // 调用统一的Token刷新逻辑
            const refreshed = await attemptTokenRefresh(tokenId);
            if (!refreshed) {
              wsLogger.error(
                `Token 已过期且无法自动刷新，请重新导入 [${tokenId}]`,
              );
            }
          }
        }
        return;
      }

      const cmd = message.cmd?.toLowerCase();
      const body = message.getData?.() ?? message.decodedBody ?? message.body;

      if (cmd === "role_getroleinforesp") {
        if (body?.role && wsConnections.value[tokenId]?.client === client) {
          const conn = wsConnections.value[tokenId];
          const token = gameTokens.value.find((t) => t.id === tokenId);
          const roleId = body.role.roleId ?? body.role.id;
          if (
            isKeptOnline(tokenId) &&
            token?.roleId &&
            String(token.roleId) !== String(roleId)
          ) {
            closeWebSocketConnection(tokenId);
            return;
          }
          if (roleId) {
            conn.verified = true;
            conn.reconnectAttempts = 0;
          }
        }
        syncRandomSeedFromStatistics(tokenId, body, client);

        // 更新头像
        if (body?.role?.headImg) {
          const token = gameTokens.value.find((t) => t.id === tokenId);
          if (token && token.avatar !== body.role.headImg) {
            updateToken(tokenId, { avatar: body.role.headImg });
            wsLogger.debug(`更新头像 [${tokenId}]: ${body.role.headImg}`);
          }
        }
      }

      emitPlus(cmd, {
        tokenId,
        body,
        message,
        client,
        gameData: getTokenGameData(tokenId),
      });

      gameLogger.gameMessage(tokenId, cmd, !!body);
    } catch (error) {
      gameLogger.error(`处理消息失败 [${tokenId}]:`, error);
    }
  };

  // 验证token有效性
  const validateToken = (token: any) => {
    if (!token) return false;
    if (typeof token !== "string") return false;
    if (token.trim().length === 0) return false;
    // 简单检查：token应该至少有一定长度
    if (token.trim().length < 10) return false;
    return true;
  };

  // Base64解析功能（增强版）
  const parseBase64Token = (base64String: string) => {
    try {
      // 输入验证
      if (!base64String || typeof base64String !== "string") {
        throw new Error("Token字符串无效");
      }

      // 移除可能的前缀和空格
      const cleanBase64 = base64String.replace(/^data:.*base64,/, "").trim();

      if (cleanBase64.length === 0) {
        throw new Error("Token字符串为空");
      }

      // 解码base64
      let decoded;
      try {
        decoded = atob(cleanBase64);
      } catch (decodeError) {
        // 如果不是有效的Base64，作为纯文本token处理
        decoded = base64String.trim();
      }

      // 尝试解析为JSON
      let tokenData;
      try {
        tokenData = JSON.parse(decoded);
      } catch {
        // 不是JSON格式，作为纯token处理
        tokenData = { token: decoded };
      }

      // 提取实际token
      const actualToken = tokenData.token || tokenData.gameToken || decoded;

      // 验证token有效性
      if (!validateToken(actualToken)) {
        throw new Error(`提取的token无效: "${actualToken}"`);
      }

      return {
        success: true,
        data: {
          ...tokenData,
          actualToken, // 添加提取出的实际token
        },
      };
    } catch (error) {
      return {
        success: false,
        error: `解析失败：${error.message}`,
      };
    }
  };

  const importBase64Token = (
    name: string,
    base64String: string,
    additionalInfo = {},
  ) => {
    const parseResult = parseBase64Token(base64String);

    if (!parseResult.success) {
      return {
        success: false,
        error: parseResult.error,
        message: `Token "${name}" 导入失败: ${parseResult.error}`,
      };
    }

    const tokenData = {
      name,
      token: parseResult.data.actualToken, // 使用验证过的实际token
      ...additionalInfo,
      ...parseResult.data, // 解析出的数据覆盖手动输入
    };

    try {
      const newToken = addToken(tokenData);

      // 添加更多验证信息到成功消息
      const tokenInfo = parseResult.data.actualToken;
      const displayToken =
        tokenInfo.length > 20
          ? `${tokenInfo.substring(0, 10)}...${tokenInfo.substring(tokenInfo.length - 6)}`
          : tokenInfo;

      return {
        success: true,
        token: newToken,
        tokenName: name,
        message: `Token "${name}" 导入成功`,
        details: `实际Token: ${displayToken}`,
      };
    } catch (error) {
      return {
        success: false,
        error: error.message,
        message: `Token "${name}" 添加失败: ${error.message}`,
      };
    }
  };

  // 连接管理辅助函数
  const generateSessionId = () =>
    `session_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  const currentSessionId = generateSessionId();

  // 获取连接锁
  const acquireConnectionLock = async (
    tokenId: string,
    operation = "connect",
  ) => {
    const lockKey = `${tokenId}_${operation}`;
    const connect = connectionLocks.value;
    if (connect[lockKey]) {
      wsLogger.debug(`等待连接锁释放: ${tokenId} (${operation})`);
      // 等待现有操作完成，最多等待10秒
      let attempts = 0;
      while (connect[lockKey] && attempts < 100) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        attempts++;
      }
      if (connect[lockKey]) {
        wsLogger.warn(`连接锁等待超时: ${tokenId} (${operation})`);
        return false;
      }
    }
    connect[lockKey] = {
      tokenId,
      operation,
      timestamp: Date.now(),
      sessionId: currentSessionId,
    };
    wsLogger.connectionLock(tokenId, operation, true);
    return true;
  };

  // 释放连接锁
  const releaseConnectionLock = (tokenId: string, operation = "connect") => {
    const lockKey = `${tokenId}_${operation}`;
    if (connectionLocks.value[lockKey]) {
      delete connectionLocks.value[lockKey];
      wsLogger.connectionLock(tokenId, operation, false);
    }
  };

  // 更新跨标签页连接状态
  const updateCrossTabConnectionState = (
    tokenId: string,
    action: string,
    sessionId: string = currentSessionId,
  ) => {
    const state = {
      action, // 'connecting', 'connected', 'disconnecting', 'disconnected'
      sessionId,
      timestamp: Date.now(),
    };
    try {
      if (action.startsWith("disconnect") && checkCrossTabConnection(tokenId))
        return;
      connectionStorage.setItem(
        `ws_connection_${tokenId}`,
        JSON.stringify(state),
      );
    } catch {
      wsLogger.warn("无法更新跨标签页状态");
    }
    if (activeConnections.value) {
      activeConnections.value[tokenId] = state;
    }
  };

  // 检查是否有其他标签页的活跃连接
  const checkCrossTabConnection = (tokenId: string) => {
    const storageKey = `ws_connection_${tokenId}`;
    try {
      const stored = connectionStorage.getItem(storageKey);
      if (stored) {
        const state = JSON.parse(stored);
        const isRecent = Date.now() - state.timestamp < 30000; // 30秒内的状态认为是活跃的
        const isDifferentSession = state.sessionId !== currentSessionId;

        if (
          isRecent &&
          isDifferentSession &&
          (state.action === "connecting" || state.action === "connected")
        ) {
          wsLogger.debug(`检测到其他标签页的活跃连接: ${tokenId}`);
          return state;
        }
      }
    } catch (error) {
      wsLogger.warn("检查跨标签页连接状态失败:", error);
    }
    return null;
  };

  // A WebSocket handshake alone cannot confirm that the role is online.
  async function verifyOnline(connection: WebCtx[string]) {
    const client = connection.client;
    if (!client || connection.verified) return;
    const socket = client.socket;
    try {
      await client.sendWithPromise("role_getroleinfo", {}, 15000);
    } catch {
      // Disconnect and replacement already own their retry/cleanup.
    }
    if (connection.status === "connected" && !connection.verified)
      client.dropUnresponsiveSocket(socket);
  }

  // WebSocket连接管理（重构版 - 防重连）
  const createWebSocketConnection = async (
    tokenId: string,
    base64Token: string,
    customWsUrl = null,
    retryOf?: WebCtx[string],
  ) => {
    if (persistence.locked) throw new Error("请先登录账号");
    const pinned = isKeptOnline(tokenId);
    if (!retryOf) cancelReconnect(tokenId);
    wsLogger.info(`开始创建连接: ${tokenId}`);

    // 1. 获取连接锁，防止竞态条件
    const lockAcquired = await acquireConnectionLock(tokenId, "connect");
    if (retryOf) {
      const stillPending =
        retries.has(tokenId) &&
        (pinned || selectedToken.value?.id === tokenId) &&
        wsConnections.value[tokenId] === retryOf &&
        retryOf.status === "disconnected";
      cancelReconnect(tokenId);
      if (!stillPending) {
        if (lockAcquired) releaseConnectionLock(tokenId, "connect");
        return null;
      }
    }
    if (!lockAcquired) {
      wsLogger.error(`无法获取连接锁: ${tokenId}`);
      return null;
    }

    try {
      if (pinned && !isKeptOnline(tokenId)) {
        releaseConnectionLock(tokenId, "connect");
        return null;
      }
      // 2. 检查跨标签页连接状态
      const crossTabState = checkCrossTabConnection(tokenId);
      if (crossTabState) {
        stopKeeping(tokenId);
        wsLogger.debug(`跳过创建，其他标签页已有连接: ${tokenId}`);
        releaseConnectionLock(tokenId, "connect");
        return null;
      }

      // 已托管角色先请求前台使用权，避免重复登录挤掉后台。
      await foreground(tokenId);

      // 4. 如果存在现有连接，先优雅关闭
      // 自动重试来自 onclose，旧传输已经关闭并清理了请求和定时器。
      if (!retryOf && wsConnections.value[tokenId]) {
        wsLogger.debug(`优雅关闭现有连接: ${tokenId}`);
        await closeWebSocketConnectionAsync(tokenId, true);
      }
      if (pinned && !isKeptOnline(tokenId)) {
        releaseConnectionLock(tokenId, "connect");
        return null;
      }
      updateCrossTabConnectionState(tokenId, "connecting");

      // 5. 解析token
      const parseResult = parseBase64Token(base64Token);
      let actualToken;
      if (parseResult.success) {
        actualToken = parseResult.data.actualToken;
      } else {
        if (validateToken(base64Token)) {
          actualToken = base64Token;
        } else {
          throw new Error(`Token无效: ${parseResult.error}`);
        }
      }
      // 6. 构建WebSocket URL
      const baseWsUrl = `wss://xxz-xyzw.hortorgames.com/agent?p=${encodeURIComponent(actualToken)}&e=x&lang=chinese`;

      const wsUrl = customWsUrl || baseWsUrl;

      wsLogger.debug(
        `Token: ${actualToken.substring(0, 10)}...${actualToken.slice(-4)}`,
      );

      // 7. 创建新的WebSocket客户端（增强版）
      const wsClient = new XyzwWebSocketClient({
        url: wsUrl,
        utils: g_utils,
        heartbeatMs: 5000,
      });

      // 8. 设置连接状态（带会话ID）
      wsConnections.value[tokenId] = {
        // 保留连接实例和发送队列的对象身份，状态由外层记录跟踪。
        client: markRaw(wsClient),
        status: "connecting",
        tokenId,
        wsUrl,
        actualToken,
        sessionId: currentSessionId,
        connectedAt: null,
        lastMessage: null,
        lastError: null,
        reconnectAttempts: retryOf
          ? ((retryOf.reconnectAttempts ?? 0) % 5) + 1
          : 0,
        randomSeedSynced: false,
        lastRandomSeedSource: null,
        lastRandomSeed: null,
      };

      // Capture the reactive record: an older client's callbacks must not update its replacement.
      const connection = wsConnections.value[tokenId];
      const isCurrentConnection = () =>
        wsConnections.value[tokenId] === connection;

      wsClient.maintain = () => isCurrentConnection() && isKeptOnline(tokenId);
      // 9. 设置事件监听（增强版）
      wsClient.onConnect = () => {
        if (!isCurrentConnection()) return;
        cancelReconnect(tokenId);
        connection.closeCode = undefined;
        wsLogger.wsConnect(tokenId);
        if (wsConnections.value[tokenId]) {
          wsConnections.value[tokenId].status = "connected";
          wsConnections.value[tokenId].connectedAt = new Date().toISOString();
          // 常驻角色需等游戏确认角色，避免反复握手成功后立刻掉线导致无限重试。
          if (!isKeptOnline(tokenId)) connection.reconnectAttempts = 0;
          wsConnections.value[tokenId].randomSeedSynced = false;
          wsConnections.value[tokenId].lastRandomSeedSource = null;
          wsConnections.value[tokenId].lastRandomSeed = null;
        }
        updateCrossTabConnectionState(tokenId, "connected");
        releaseConnectionLock(tokenId, "connect");
        try {
          if (isKeptOnline(tokenId)) void verifyOnline(connection);
          else wsClient.send("role_getroleinfo");
        } catch (error) {
          wsLogger.warn(`初始化角色信息请求失败 [${tokenId}]`, error);
        }
      };

      wsClient.onDisconnect = async (event) => {
        if (!isCurrentConnection()) return;
        const reason = event.code === 1006 ? "异常断开" : event.reason || "";
        wsLogger.wsDisconnect(tokenId, reason);
        const wasDisconnecting = connection.status === "disconnecting";
        connection.closeCode = event.code;
        connection.status = "disconnected";
        connection.randomSeedSynced = false;
        updateCrossTabConnectionState(tokenId, "disconnected");
        if (!connection.connectedAt) releaseConnectionLock(tokenId, "connect");

        if (wasDisconnecting) return;
        if (connection.reconnectBlocked || loginConflict.test(event.reason)) {
          stopKeeping(tokenId);
          return;
        }
        const keep = isKeptOnline(tokenId);

        // 仅首次握手失败时尝试刷新 Token，重连握手失败沿用当前重试次数。
        const attempts = connection.reconnectAttempts ?? 0;
        if (!keep && !connection.connectedAt && attempts === 0) {
          if (event.code === 1006) {
            wsLogger.warn(`检测到握手失败(1006)，尝试刷新Token [${tokenId}]`);
            await attemptTokenRefresh(tokenId, true);
          }
          return;
        }

        if (
          !transientCloseCodes.has(event.code) &&
          !(keep && event.code === 1000)
        ) {
          stopKeeping(tokenId);
          return;
        }
        const cooldown = keep && attempts >= 5;
        const delay = keep
          ? cooldown
            ? 3600000
            : 15000
          : reconnectDelays[attempts];
        if (
          (!keep && selectedToken.value?.id !== tokenId) ||
          delay === undefined ||
          retries.has(tokenId)
        )
          return;
        const timer = setTimeout(() => {
          const token = gameTokens.value.find((t) => t.id === tokenId);
          if (
            !token ||
            (!isKeptOnline(tokenId) && selectedToken.value?.id !== tokenId) ||
            !isCurrentConnection()
          ) {
            cancelReconnect(tokenId);
            return;
          }
          void createWebSocketConnection(
            tokenId,
            token.token,
            token.wsUrl,
            connection,
          );
        }, delay);
        retries.set(tokenId, {
          timer,
          retryAt: Date.now() + delay,
          attempt: cooldown ? 1 : attempts + 1,
          cooldown,
        });
      };

      wsClient.onError = (error) => {
        if (!isCurrentConnection()) return;
        wsLogger.wsError(tokenId, error);
        if (wsConnections.value[tokenId]) {
          wsConnections.value[tokenId].status = "error";
          wsConnections.value[tokenId].lastError = {
            timestamp: new Date().toISOString(),
            error: error.toString(),
            url: wsUrl,
          };
        }
        releaseConnectionLock(tokenId, "connect");
      };

      // 10. 设置消息监听
      wsClient.setMessageListener((message: ProtoMsg) => {
        if (!isCurrentConnection()) return;
        const cmd = message?.cmd || "unknown";
        wsLogger.wsMessage(tokenId, cmd, true);

        if (wsConnections.value[tokenId]) {
          wsConnections.value[tokenId].lastMessage = {
            timestamp: new Date().toISOString(),
            data: message,
            cmd: message?.cmd,
          };
          handleGameMessage(tokenId, message, wsClient);
        }
      });

      // 11. 初始化连接
      wsClient.init();

      wsLogger.verbose(`WebSocket客户端创建成功: ${tokenId}`);
      return wsClient;
    } catch (error) {
      stopKeeping(tokenId);
      wsLogger.error(`创建连接失败 [${tokenId}]:`, error);
      if (error instanceof Error && !wsConnections.value[tokenId]?.client) {
        wsConnections.value[tokenId] = {
          tokenId,
          status: "error",
          lastError: {
            error: "请检查托管服务或稍后再试",
            timestamp: new Date().toISOString(),
          },
        };
      }
      updateCrossTabConnectionState(tokenId, "disconnected");
      releaseConnectionLock(tokenId, "connect");
      return null;
    }
  };

  async function keepRoleOnline(id: string) {
    const token = gameTokens.value.find((t) => t.id === id);
    if (!token) return false;
    if (isKeptOnline(id)) return true;
    startCoordination();
    keptOnline.add(id);
    if (getWebSocketStatus(id) === "connecting") return true;
    if (getWebSocketStatus(id) === "connected") {
      void verifyOnline(wsConnections.value[id]);
      return true;
    }
    if (await createWebSocketConnection(id, token.token, token.wsUrl))
      return true;
    stopKeeping(id);
    return false;
  }

  /**
   * Close the current transport before replacing its connection record.
   * @param {string} tokenId Account connection to close.
   * @returns {Promise<void>} Resolves after transport closure or the five-second limit.
   */
  const closeWebSocketConnectionAsync = async (
    tokenId: string,
    replacing = false,
  ) => {
    if (!replacing) stopKeeping(tokenId);
    const lockAcquired = await acquireConnectionLock(tokenId, "disconnect");
    if (!lockAcquired) {
      wsLogger.warn(`无法获取断开连接锁: ${tokenId}`);
      return;
    }

    try {
      const connection = wsConnections.value[tokenId];
      if (connection && connection.client) {
        wsLogger.debug(`开始优雅关闭连接: ${tokenId}`);

        connection.status = "disconnecting";
        updateCrossTabConnectionState(tokenId, "disconnecting");

        // disconnect() clears client.socket immediately, before the native close event.
        const socket = connection.client.socket;
        connection.client.disconnect();

        // 等待连接完全关闭
        await new Promise<void>((resolve) => {
          let pollTimer: ReturnType<typeof setTimeout> | undefined;
          const finish = () => {
            clearTimeout(timeoutTimer);
            clearTimeout(pollTimer);
            resolve();
          };
          const timeoutTimer = setTimeout(finish, 5000);
          const checkDisconnected = () => {
            if (!socket || socket.readyState === WebSocket.CLOSED) {
              finish();
            } else {
              pollTimer = setTimeout(checkDisconnected, 100);
            }
          };
          checkDisconnected();
        });

        if (wsConnections.value[tokenId] === connection) {
          delete wsConnections.value[tokenId];
          updateCrossTabConnectionState(tokenId, "disconnected");
        }
        wsLogger.info(`连接已优雅关闭: ${tokenId}`);
      }
    } catch (error) {
      wsLogger.error(`关闭连接失败 [${tokenId}]:`, error);
    } finally {
      releaseConnectionLock(tokenId, "disconnect");
    }
  };

  // 同步版本的关闭连接（保持向后兼容）
  const closeWebSocketConnection = (tokenId: string) => {
    closeWebSocketConnectionAsync(tokenId).catch((error) => {
      wsLogger.error(`关闭连接异步操作失败 [${tokenId}]:`, error);
    });
  };

  const getWebSocketStatus = (tokenId: string) => {
    return wsConnections.value[tokenId]?.status || "disconnected";
  };

  // 获取WebSocket客户端
  const getWebSocketClient = (tokenId: string) => {
    return wsConnections.value[tokenId]?.client || null;
  };

  // 设置消息监听器
  const setMessageListener = (listener: any) => {
    if (selectedToken.value) {
      const connection = wsConnections.value[selectedToken.value.id];
      if (connection && connection.client) {
        connection.client.setMessageListener(listener);
      }
    }
  };

  // 设置是否显示消息
  const setShowMsg = (show: any) => {
    if (selectedToken.value) {
      const connection = wsConnections.value[selectedToken.value.id];
      if (connection && connection.client) {
        connection.client.setShowMsg(show);
      }
    }
  };

  // 发送消息到WebSocket
  const sendMessage = (
    tokenId: string,
    cmd: string,
    params = {},
    options = {},
  ) => {
    const connection = wsConnections.value[tokenId];
    if (!connection || connection.status !== "connected") {
      wsLogger.error(`WebSocket未连接，无法发送消息 [${tokenId}]`);
      return false;
    }

    try {
      const client = connection.client;
      if (!client) {
        wsLogger.error(`WebSocket客户端不存在 [${tokenId}]`);
        return false;
      }

      client.send(cmd, params, options);
      wsLogger.wsMessage(tokenId, cmd, false);

      return true;
    } catch (error) {
      wsLogger.error(`发送失败 [${tokenId}] ${cmd}:`, error.message);
      return false;
    }
  };

  // Promise版发送消息
  /**
   * Attach the current battle version where required and await a protocol response.
   * @param {string} tokenId Account connection to use.
   * @param {string} cmd Registered protocol command.
   * @param {object} params Command body supplied by the caller.
   * @param {number} timeout Request timeout in milliseconds.
   * @returns {Promise<unknown>} Server response; rejects for connection or command errors.
   */
  const sendMessageWithPromise = async (
    tokenId: string,
    cmd: string,
    params = {},
    timeout = 5000,
  ) => {
    const connection = wsConnections.value[tokenId];
    if (!connection || connection.status !== "connected") {
      return Promise.reject(new Error(`WebSocket未连接 [${tokenId}]`));
    }

    const client = connection.client;
    if (!client) {
      return Promise.reject(new Error(`WebSocket客户端不存在 [${tokenId}]`));
    }

    // 为战斗相关命令自动注入 battleVersion
    const battleCommands = [
      "fight_startareaarena",
      "fight_startpvp",
      "fight_starttower",
      "fight_startboss",
      "fight_startlegionboss",
      "fight_startdungeon",
      "fight_level",
    ];
    if (battleCommands.includes(cmd)) {
      const battleVersion = getTokenGameData(tokenId).value.battleVersion;
      params = { battleVersion, ...params };
      wsLogger.info(
        `⚔️ [战斗命令] 注入 battleVersion: ${battleVersion} [${cmd}]`,
      );
    }

    try {
      const result = await client.sendWithPromise(cmd, params, timeout);

      // 特殊日志：fight_starttower 响应
      if (cmd === "fight_starttower") {
        wsLogger.info(`🗼 [咸将塔] 收到爬塔响应 [${tokenId}]:`, result);
      }

      return result;
    } catch (error) {
      // 特殊日志：fight_starttower 错误
      if (cmd === "fight_starttower") {
        wsLogger.error(`🗼 [咸将塔] 爬塔请求失败 [${tokenId}]:`, error.message);
      }
      return Promise.reject(error);
    }
  };

  // 发送心跳消息
  const sendHeartbeat = (tokenId: string) => {
    return sendMessage(tokenId, "heart_beat");
  };

  // 发送获取角色信息请求（异步处理）
  const sendGetRoleInfo = async (
    tokenId: string,
    params = {},
    retryCount = 0,
  ) => {
    try {
      // 增加超时时间到15秒，并添加重试机制
      const timeout = 15000;
      const roleInfo = await sendMessageWithPromise(
        tokenId,
        "role_getroleinfo",
        params,
        timeout,
      );

      // 手动更新游戏数据（因为响应可能不会自动触发消息处理）
      if (roleInfo) {
        const data = getTokenGameData(tokenId);
        data.value.roleInfo = roleInfo;
        data.value.lastUpdated = new Date().toISOString();
        gameLogger.verbose("角色信息已通过 Promise 更新");
      }

      return roleInfo;
    } catch (error) {
      gameLogger.error(`获取角色信息失败 [${tokenId}]:`, error.message);

      // 重试机制：最多重试2次，每次间隔1秒
      if (retryCount < 2) {
        gameLogger.info(
          `正在重试获取角色信息 [${tokenId}]，重试次数: ${retryCount + 1}`,
        );
        await new Promise((resolve) => setTimeout(resolve, 1000));
        return sendGetRoleInfo(tokenId, params, retryCount + 1);
      }

      throw error;
    }
  };

  // 发送获取数据版本请求
  const sendGetDataBundleVersion = (tokenId: string, params = {}) => {
    return sendMessageWithPromise(tokenId, "system_getdatabundlever", params);
  };

  // 发送签到请求
  const sendSignIn = (tokenId: string) => {
    return sendMessageWithPromise(tokenId, "system_signinreward");
  };

  // 发送领取日常任务奖励
  const sendClaimDailyReward = (tokenId: string, rewardId = 0) => {
    return sendMessageWithPromise(tokenId, "task_claimdailyreward", {
      rewardId,
    });
  };

  // 发送获取队伍信息
  const sendGetTeamInfo = (tokenId: string, params = {}) => {
    return sendMessageWithPromise(tokenId, "presetteam_getinfo", params);
  };

  //发送消息到世界
  const sendMessageToWorld = (tokenId: string, message: string) => {
    return sendMessageWithPromise(tokenId, "system_sendchatmessage", {
      channel: 1,
      emojiId: 0,
      extra: null,
      msg: message,
      msgType: 1,
    });
  };
  //发送消息到俱乐部
  const sendMessageToLegion = (tokenId: string, message: string) => {
    return sendMessageWithPromise(tokenId, "system_sendchatmessage", {
      channel: 2,
      emojiId: 0,
      extra: null,
      msg: message,
      msgType: 1,
    });
  };

  // 发送自定义游戏消息
  const sendGameMessage = (
    tokenId: string,
    cmd: string,
    params = {},
    options = {},
  ) => {
    if (options.usePromise) {
      return sendMessageWithPromise(tokenId, cmd, params, options.timeout);
    } else {
      return sendMessage(tokenId, cmd, params, options);
    }
  };

  // 获取当前塔层数
  const getCurrentTowerLevel = () => {
    try {
      // 从游戏数据中获取塔信息
      const roleInfo = gameData.value.roleInfo;
      if (!roleInfo || !roleInfo.role) {
        gameLogger.warn("角色信息不存在");
        return null;
      }

      const tower = roleInfo.role.tower;
      if (!tower) {
        gameLogger.warn("塔信息不存在");
        return null;
      }

      // 可能的塔层数字段（根据实际数据结构调整）
      const level =
        tower.level || tower.currentLevel || tower.floor || tower.stage;

      // 当前塔层数
      return level;
    } catch (error) {
      gameLogger.error("获取塔层数失败:", error);
      return null;
    }
  };

  // 获取详细塔信息
  const getTowerInfo = () => {
    try {
      const roleInfo = gameData.value.roleInfo;
      if (!roleInfo || !roleInfo.role) {
        return null;
      }

      return roleInfo.role.tower || null;
    } catch (error) {
      gameLogger.error("获取塔信息失败:", error);
      return null;
    }
  };

  // 工具方法
  const exportTokens = () => {
    return {
      tokens: gameTokens.value,
      exportedAt: new Date().toISOString(),
      version: "2.0",
    };
  };

  const importTokens = async (data: any, expected?: string[]) => {
    const added = await commitRoleEdit((records: Map<string, string>) => {
      const preview = previewTokenImport(data, gameTokens.value, records);
      const ids = preview.added.map((r) => r.id);
      if (
        !ids.length ||
        (expected && JSON.stringify(ids) !== JSON.stringify(expected))
      )
        throw new Error("角色范围已变更，请重新预览");
      const now = new Date().toISOString();
      const roles = [
        ...gameTokens.value,
        ...preview.added.map((r) => ({
          ...r,
          name: r.name.trim(),
          token: r.token.trim(),
          lastUsed: now,
          createdAt: r.createdAt || now,
        })),
      ];
      records.set("gameTokens", JSON.stringify(roles));
      for (const [key, value] of preview.settings) records.set(key, value);
      if (preview.tasks.length)
        records.set(
          "scheduledTasks",
          JSON.stringify([
            ...JSON.parse(records.get("scheduledTasks") ?? "[]"),
            ...preview.tasks,
          ]),
        );
      return roles;
    });
    gameTokens.value = added;
  };
  const saveImportedRoles = async (
    incoming: TokenData[],
    bins: Map<string, string | null>,
  ) => {
    const saved = await commitRoleEdit((records: Map<string, string>) => {
      const roles = [...gameTokens.value];
      const seen = new Set();
      const now = new Date().toISOString();
      for (const role of incoming) {
        validateRole(role);
        if (seen.has(role.id)) throw new Error("角色重复，请重新选择");
        seen.add(role.id);
        const idx = roles.findIndex((r) => r.id === role.id);
        if (idx >= 0) {
          if (
            roles[idx].roleId &&
            role.roleId &&
            String(roles[idx].roleId) !== String(role.roleId)
          )
            throw new Error("凭据与原角色不符，请重新选择");
          roles[idx] = {
            ...roles[idx],
            ...role,
            combUser: role.combUser ?? null,
            updatedAt: now,
            lastUsed: now,
          };
        } else
          roles.push({
            ...role,
            createdAt: now,
            lastUsed: now,
            isActive: true,
          });
        const bin = bins.get(role.id);
        if (bin === null) records.delete(`bin:${role.id}`);
        else if (bin) records.set(`bin:${role.id}`, bin);
      }
      records.set("gameTokens", JSON.stringify(roles));
      return roles;
    });
    gameTokens.value = saved;
  };
  const clearAllTokens = () =>
    removeRoles(
      gameTokens.value.map((t) => t.id),
      true,
    );

  const cleanExpiredTokens = async () => {
    const now = new Date();
    const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    // 找出需要清理的token
    const tokensToRemove = gameTokens.value.filter((token) => {
      if (isPermanentToken(token)) return false;
      // 手动导入的token按原逻辑处理（24小时过期）
      const lastUsed = new Date(token.lastUsed || token.createdAt);
      return lastUsed <= oneDayAgo;
    });

    const cleanedCount = tokensToRemove.length;

    // 逐个删除，触发清理逻辑（WebSocket断开、BIN 删除等）
    if (cleanedCount)
      await removeRoles(tokensToRemove.map((token) => token.id));

    return cleanedCount;
  };

  // 将现有token升级为长期有效
  const upgradeTokenToPermanent = (tokenId: string) => {
    const token = gameTokens.value.find((t) => t.id === tokenId);
    if (token && !isPermanentToken(token)) {
      updateToken(tokenId, {
        upgradedToPermanent: true,
        upgradedAt: new Date().toISOString(),
      });
      return true;
    }
    return false;
  };

  // 连接唯一性验证和监控
  const validateConnectionUniqueness = (tokenId: string) => {
    const connections = Object.values(wsConnections.value).filter(
      (conn) =>
        conn.tokenId === tokenId &&
        (conn.status === "connecting" || conn.status === "connected"),
    );

    if (connections.length > 1) {
      wsLogger.warn(
        `检测到重复连接: ${tokenId}, 连接数: ${connections.length}`,
      );
      // 保留最新的连接，关闭旧连接
      const sortedConnections = connections.sort(
        (a, b) => new Date(b.connectedAt || 0) - new Date(a.connectedAt || 0),
      );

      for (let i = 1; i < sortedConnections.length; i++) {
        const oldConnection = sortedConnections[i];
        wsLogger.debug(`关闭重复连接: ${tokenId}`);
        closeWebSocketConnectionAsync(oldConnection.tokenId);
      }

      return false; // 检测到重复连接
    }

    return true; // 连接唯一
  };

  // 连接监控和清理
  const connectionMonitor = {
    // 定期检查连接状态
    startMonitoring: () => {
      if (monitorTimer) return;
      monitorTimer = setInterval(() => {
        const now = Date.now();

        // 检查连接超时（超过30秒未活动）
        Object.entries(wsConnections.value).forEach(([tokenId, connection]) => {
          if (isKeptOnline(tokenId) && connection.status === "connected") {
            // Renew this tab's ownership even when the game is quiet.
            if (!checkCrossTabConnection(tokenId))
              updateCrossTabConnectionState(tokenId, "connected");
            return;
          }
          const lastActivity =
            connection.lastMessage?.timestamp || connection.connectedAt;
          if (lastActivity) {
            const timeSinceActivity = now - new Date(lastActivity).getTime();
            if (
              timeSinceActivity > 30000 &&
              connection.status === "connected"
            ) {
              wsLogger.warn(`检测到连接可能已断开: ${tokenId}`);
              // 发送心跳检测
              if (connection.client) {
                connection.client.sendHeartbeat();
              }
            }
          }
        });

        // 清理过期的连接锁（超过10分钟）
        Object.entries(connectionLocks.value).forEach(([tokenId, lock]) => {
          if (now - lock.timestamp > 600000) {
            delete connectionLocks.value[tokenId];
            wsLogger.debug(`清理过期连接锁: ${tokenId}`);
          }
        });

        // 清理过期的跨标签页状态（超过5分钟）
        Object.entries(activeConnections.value).forEach(([tokenId, state]) => {
          if (now - state.timestamp > 300000) {
            wsLogger.debug(`清理过期跨标签页状态: ${tokenId}`);
            delete activeConnections.value[tokenId];
            connectionStorage.removeItem(`ws_connection_${tokenId}`);
          }
        });
      }, 10000); // 每10秒检查一次
    },

    // 获取连接统计信息
    getStats: () => {
      const duplicateTokens: string[] = [];
      const stats = {
        totalConnections: Object.keys(wsConnections.value).length,
        connectedCount: 0,
        connectingCount: 0,
        disconnectedCount: 0,
        errorCount: 0,
        duplicateTokens,
        activeLocks: Object.keys(connectionLocks.value).length,
        crossTabStates: Object.keys(activeConnections.value).length,
      };

      // 统计连接状态
      const tokenCounts = new Map();
      Object.values(wsConnections.value).forEach((connection) => {
        stats[`${connection.status}Count`]++;

        // 检测重复token
        const count = tokenCounts.get(connection.tokenId) || 0;
        tokenCounts.set(connection.tokenId, count + 1);

        if (count > 0) {
          stats.duplicateTokens.push(connection.tokenId);
        }
      });

      return stats;
    },

    // 强制清理所有连接
    forceCleanup: async () => {
      wsLogger.info("开始强制清理所有连接...");

      const cleanupPromises = Object.keys(wsConnections.value).map((tokenId) =>
        closeWebSocketConnectionAsync(tokenId),
      );

      await Promise.all(cleanupPromises);

      // TODO:
      // 清理所有锁和状态
      // connectionLocks.value.clear()
      // activeConnections.value.clear()

      // 清理内存中的跨标签页状态
      connectionStorage.clear();

      wsLogger.info("强制清理完成");
    },
  };

  // 跨标签页连接通知
  let monitorTimer: ReturnType<typeof setInterval> | undefined;
  function onConnectionStorage(event: StorageEvent) {
    if (event.key?.startsWith("ws_connection_")) {
      const tokenId = event.key.replace("ws_connection_", "");
      wsLogger.debug(`检测到跨标签页连接状态变化: ${tokenId}`, event.newValue);

      // 如果其他标签页建立了连接，考虑关闭本标签页的连接
      if (event.newValue) {
        try {
          const newState = JSON.parse(event.newValue);
          const localConnection = wsConnections.value[tokenId];

          if (
            newState.action === "connected" &&
            newState.sessionId !== currentSessionId
          ) {
            stopKeeping(tokenId);
            if (localConnection?.status !== "connected") return;
            wsLogger.info(
              `检测到其他标签页已连接同一token，关闭本地连接: ${tokenId}`,
            );
            closeWebSocketConnectionAsync(tokenId);
          }
        } catch (error) {
          wsLogger.warn("解析跨标签页状态失败:", error);
        }
      }
    }
  }
  function releaseTab() {
    for (const id of keptOnline) {
      if (!checkCrossTabConnection(id))
        updateCrossTabConnectionState(id, "disconnected");
    }
  }
  let stopCoordination: (() => void) | undefined;
  function startCoordination() {
    if (!window.addEventListener) return;
    connectionMonitor.startMonitoring();
    stopCoordination ??= coordinateTabs(onConnectionStorage);
    window.addEventListener("pagehide", releaseTab);
  }
  onScopeDispose(() => {
    if (monitorTimer) clearInterval(monitorTimer);
    stopCoordination?.();
    window.removeEventListener?.("pagehide", releaseTab);
  });

  // 初始化
  const initTokenStore = () => {
    // 清理过期token
    void cleanExpiredTokens().catch(() =>
      tokenLogger.warn("未能确认过期角色清理，保留原记录"),
    );
    startCoordination();

    // 设置限流等待回调
    setAuthUserRateLimiterCallback((waitTimeMs: number, queueSize: number) => {
      const waitSeconds = Math.ceil(waitTimeMs / 1000);
      $emit.emit("token:refresh:waiting", {
        waitTimeMs,
        waitSeconds,
        queueSize,
        timestamp: Date.now(),
      });
    });

    tokenLogger.info("Token Store 初始化完成，连接监控已启动");
  };
  const setBattleVersion = (
    version: number | null,
    tokenId = selectedTokenId.value,
  ) => {
    const data = getTokenGameData(tokenId);
    data.value.battleVersion = version;
    data.value.lastUpdated = new Date().toISOString();
  };

  const getBattleVersion = (tokenId = selectedTokenId.value) => {
    return getTokenGameData(tokenId).value.battleVersion;
  };

  const setPresetTeam = (tokenId: string, presetTeam: any) => {
    getTokenGameData(tokenId).value.presetTeam = presetTeam;
  };

  // =====================
  // Token分组管理方法
  // =====================

  /**
   * 创建新的分组
   */
  const createTokenGroup = (name: string, color: string = "#1677ff") => {
    const group: TokenGroup = {
      id: `group_${Date.now()}${Math.random().toString(36).slice(2)}`,
      name,
      color,
      tokenIds: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    tokenGroups.value.push(group);
    return group;
  };

  /**
   * 删除分组
   */
  const deleteTokenGroup = (groupId: string) => {
    const index = tokenGroups.value.findIndex((g) => g.id === groupId);
    if (index !== -1) {
      tokenGroups.value.splice(index, 1);
    }
  };

  /**
   * 更新分组信息
   */
  const updateTokenGroup = (groupId: string, updates: Partial<TokenGroup>) => {
    const group = tokenGroups.value.find((g) => g.id === groupId);
    if (group) {
      Object.assign(group, updates, {
        updatedAt: new Date().toISOString(),
      });
    }
  };

  /**
   * 添加token到分组
   */
  const addTokenToGroup = (groupId: string, tokenId: string) => {
    const group = tokenGroups.value.find((g) => g.id === groupId);
    if (group && !group.tokenIds.includes(tokenId)) {
      group.tokenIds.push(tokenId);
      group.updatedAt = new Date().toISOString();
    }
  };

  /**
   * 从分组移除token
   */
  const removeTokenFromGroup = (groupId: string, tokenId: string) => {
    const group = tokenGroups.value.find((g) => g.id === groupId);
    if (group) {
      const index = group.tokenIds.indexOf(tokenId);
      if (index !== -1) {
        group.tokenIds.splice(index, 1);
        group.updatedAt = new Date().toISOString();
      }
    }
  };

  /**
   * 获取token所属的分组
   */
  const getTokenGroups = (tokenId: string): TokenGroup[] => {
    return tokenGroups.value.filter((g) => g.tokenIds.includes(tokenId));
  };

  /**
   * 获取分组中的所有token ID
   */
  const getGroupTokenIds = (groupId: string): string[] => {
    const group = tokenGroups.value.find((g) => g.id === groupId);
    return group ? group.tokenIds : [];
  };

  /**
   * 获取分组中有效的（存在于gameTokens中的）token ID
   */
  const getValidGroupTokenIds = (groupId: string): string[] => {
    const tokenIds = getGroupTokenIds(groupId);
    const validTokenIds = gameTokens.value.map((t) => t.id);
    return tokenIds.filter((id) => validTokenIds.includes(id));
  };

  /**
   * 移除不存在的token从所有分组
   */
  const cleanupInvalidTokens = () => {
    const validTokenIds = new Set(gameTokens.value.map((t) => t.id));
    tokenGroups.value.forEach((group) => {
      group.tokenIds = group.tokenIds.filter((id) => validTokenIds.has(id));
    });
  };

  return {
    // 状态
    gameTokens,
    selectedTokenId,
    reconnectingTokenId,
    keepRoleOnline,
    isKeptOnline,
    reconnectState,
    wsConnections,
    gameData,

    // 计算属性
    hasTokens,
    selectedToken,
    selectedTokenRoleInfo,

    // Token管理方法
    addToken,
    updateToken,
    removeToken,
    selectToken,

    // Base64解析方法
    parseBase64Token,
    importBase64Token,

    // WebSocket方法
    createWebSocketConnection,
    closeWebSocketConnection,
    closeWebSocketConnectionAsync,
    getWebSocketStatus,
    getWebSocketClient,
    sendMessage,
    sendMessageWithPromise,
    setMessageListener,
    setShowMsg,
    sendHeartbeat,
    sendGetRoleInfo,
    sendGetDataBundleVersion,
    sendSignIn,
    sendClaimDailyReward,
    sendGetTeamInfo,
    setPresetTeam,
    sendGameMessage,

    // 工具方法
    exportTokens,
    importTokens,
    saveImportedRoles,
    clearAllTokens,
    cleanExpiredTokens,
    upgradeTokenToPermanent,
    initTokenStore,

    //游戏内发送消息方法
    sendMessageToLegion,
    sendMessageToWorld,

    // 塔信息方法
    getCurrentTowerLevel,
    getTowerInfo,

    // battleVersion
    setBattleVersion,
    getBattleVersion,

    // 调试工具方法
    validateToken,
    debugToken: (tokenString: string) => {
      console.log("🔍 Token调试信息:");
      console.log("原始Token:", tokenString);
      const parseResult = parseBase64Token(tokenString);
      console.log("解析结果:", parseResult);
      if (parseResult.success) {
        console.log("实际Token:", parseResult.data.actualToken);
        console.log(
          "Token有效性:",
          validateToken(parseResult.data.actualToken),
        );
      }
      return parseResult;
    },

    // 连接管理增强功能
    validateConnectionUniqueness,
    connectionMonitor,
    currentSessionId: () => currentSessionId,

    // Token分组管理方法
    tokenGroups,
    createTokenGroup,
    deleteTokenGroup,
    updateTokenGroup,
    addTokenToGroup,
    removeTokenFromGroup,
    getTokenGroups,
    getGroupTokenIds,
    getValidGroupTokenIds,
    cleanupInvalidTokens,

    // 开发者工具
    devTools: {
      getConnectionStats: () => connectionMonitor.getStats(),
      forceCleanup: () => connectionMonitor.forceCleanup(),
      showConnectionLocks: () => Object.keys(connectionLocks.value),
      showCrossTabStates: () => Object.keys(activeConnections.value),
      testDuplicateConnection: (tokenId: string) => {
        // 降噪
        const token = gameTokens.value.find((t) => t.id === tokenId);
        if (token) {
          // 故意创建第二个连接进行测试
          createWebSocketConnection(`${tokenId}_test`, token.token);
        }
      },
    },
  };
});
