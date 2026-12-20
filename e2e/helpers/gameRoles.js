export async function seedGameRoles(page) {
  await page.addInitScript(() => {
    // 导出报表的 iframe 与主页面共享存储，避免再次初始化清空当前角色。
    if (window.top !== window) return;
    localStorage.clear();
    localStorage.setItem(
      "gameTokens",
      JSON.stringify(
        [
          { id: "role-a", name: "测试主号", server: "测试一区" },
          { id: "role-b", name: "测试小号", server: "测试二区" },
        ].map((role) => ({
          ...role,
          token: `synthetic-token-${role.id}`,
          wsUrl: "wss://game-test.invalid/ws",
          upgradedToPermanent: true,
          createdAt: new Date().toISOString(),
        })),
      ),
    );
    localStorage.setItem("selectedTokenId", "");
    window.__testWebSockets = { created: 0, closed: 0 };

    // Exercise the real connection/selection path without contacting game servers.
    window.WebSocket = class extends EventTarget {
      static CONNECTING = 0;
      static OPEN = 1;
      static CLOSING = 2;
      static CLOSED = 3;
      readyState = 0;
      constructor() {
        super();
        window.__testWebSockets.created++;
        setTimeout(() => {
          this.readyState = 1;
          const event = new Event("open");
          this.onopen?.(event);
          this.dispatchEvent(event);
        }, 0);
      }
      send() {}
      close() {
        this.readyState = 3;
        window.__testWebSockets.closed++;
        const event = new CloseEvent("close", { code: 1000 });
        this.onclose?.(event);
        this.dispatchEvent(event);
      }
    };
  });
}
