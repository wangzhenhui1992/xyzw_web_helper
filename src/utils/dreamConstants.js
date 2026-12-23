// 商人配置
export const merchantConfig = {
  1: {
    name: "初级商人",
    items: [
      "进阶石",
      "精铁",
      "木质宝箱",
      "青铜宝箱",
      "普通鱼竿",
      "咸神门票",
      "咸神火把",
    ],
  },
  2: {
    name: "中级商人",
    items: [
      "梦魇晶石",
      "进阶石",
      "精铁",
      "黄金宝箱",
      "黄金鱼竿",
      "招募令",
      "橙将碎片",
      "紫将碎片",
    ],
  },
  3: {
    name: "高级商人",
    items: [
      "梦魇晶石",
      "铂金宝箱",
      "黄金鱼竿",
      "招募令",
      "红将碎片",
      "橙将碎片",
      "红将碎片",
      "普通鱼竿",
    ],
  },
};

// 金币购买的商品配置 [商人ID][商品索引]
export const goldItemsConfig = {
  1: [5, 6], // 初级商人: 咸神门票, 咸神火把
  2: [6, 7], // 中级商人: 橙将碎片, 紫将碎片
  3: [5, 6, 7], // 高级商人: 橙将碎片, 红将碎片, 普通鱼竿
};

// 检查梦境开放时间（周三/周四/周日/周一）
export function isDungeonOpen() {
  const now = new Date();
  const day = now.getDay(); // 0=周日, 1=周一, 2=周二, 3=周三, 4=周四, 5=周五, 6=周六
  return day === 0 || day === 1 || day === 3 || day === 4; // 周日、周一、周三、周四
}

// Never submit or accept a roster on a replacement connection.
export function dreamSession(store, tokenId, active) {
  const current = () => store.getWebSocketClient(tokenId);
  const client = current();
  const socket = client?.socket;
  const sameConnection = () =>
    client && current() === client && socket === client.socket;
  function check() {
    if (!active() || !sameConnection()) {
      throw Object.assign(
        new Error("梦境操作已停止或角色连接已变化，请重新获取队伍"),
        { interrupted: true },
      );
    }
  }
  async function send(cmd, params) {
    check();
    const result = await store.sendMessageWithPromise(
      tokenId,
      cmd,
      params,
      15000,
    );
    check();
    return result;
  }
  async function readRole() {
    const response = await send("role_getroleinfo", {});
    return response?.role ?? response?.body?.role ?? response?.data?.role;
  }
  return {
    check,
    sameConnection,
    now: () => client?.serverTime,
    readRole,
    write: send,
    // The role endpoint rate limits consecutive reads independently.
    async reread() {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return readRole();
    },
  };
}
