import { gameDay } from "../../src/tasks/plan.js";
import { g_utils } from "../../src/utils/bonProtocol.js";

export function fixtureRoles() {
  return [
    { id: "role-a", name: "测试主号", server: "测试一区" },
    { id: "role-b", name: "测试小号", server: "测试二区" },
  ].map((role) => ({
    ...role,
    token: `synthetic-token-${role.id}`,
    wsUrl: "wss://game-test.invalid/ws",
    upgradedToPermanent: true,
    createdAt: new Date().toISOString(),
  }));
}

// Static Vite preview has no backend. Supply the same authenticated bootstrap
// as the private service, without seeding credentials in browser storage.
export async function seedGameRoles(page, settings = {}) {
  const records = new Map(
    Object.entries({
      gameTokens: JSON.stringify(fixtureRoles()),
      ...settings,
    }).map(([key, value]) => [key, { key, value, revision: 1 }]),
  );
  await page.route("http://127.0.0.1:4173/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      const response = await route.fetch();
      const html = (await response.text()).replace(
        "<head>",
        '<head><meta name="xyzw-storage" content="database">',
      );
      return route.fulfill({ response, body: html });
    }
    if (path === "/api/automation/workspace")
      return route.fulfill({
        json: {
          user: { id: 1, username: "admin", role: "admin" },
          records: [...records.values()],
        },
      });
    if (path === "/api/automation/workspace-save") {
      const versions = request.postDataJSON().changes.map((row) => {
        const revision = row.revision + 1;
        records.set(row.key, { ...row, revision });
        return { key: row.key, revision };
      });
      return route.fulfill({ json: { versions } });
    }
    if (path === "/api/automation/status")
      return route.fulfill({
        json: { day: gameDay(Date.now()), roles: [], runs: [] },
      });
    if (path === "/api/automation/hold")
      return route.fulfill({ json: { ok: true } });
    return route.fallback();
  });
  await mockGameConnections(page);
  return records;
}

export async function answerRoleReads(page) {
  await page.exposeFunction("testPacketHeader", (bytes) => {
    const { cmd, seq } = g_utils.parse(Uint8Array.from(bytes), "auto");
    return { cmd, seq };
  });
  await page.evaluate((date) => {
    const dailyTime = Date.parse(`${date}T00:00:00+08:00`) / 1000;
    window.readGaps = [];
    // 走真实的 Pinia 连接和收发队列。每条连接先初始化，再同步进度。
    window.WebSocket.prototype.send = async function (data) {
      // A heartbeat can occur between reads. It never consumes a request ID.
      const { cmd, seq: resp } = await window.testPacketHeader([
        ...new Uint8Array(data),
      ]);
      if (cmd === "_sys/ack") return;
      if (resp === 1) this.firstRead = performance.now();
      if (resp === 2) window.readGaps.push(performance.now() - this.firstRead);
      const roleId = window.__testWebSockets.created + 100;
      const role = {
        roleId,
        levelId: 8001,
        level: 6000,
        dailyTask: {
          dailyTime,
          weekTime: dailyTime,
          complete: { 1: 1 },
          dailyPoint: 0,
          weekPoint: 0,
          dailyReward: {},
          weekReward: {},
        },
        statistics: {},
        legionId: 0,
      };
      this.onmessage({
        data: JSON.stringify({
          cmd: "role_getroleinforesp",
          resp,
          seq: resp,
          body: { role },
        }),
      });
    };
  }, gameDay(Date.now()));
}

export async function mockGameConnections(page) {
  await page.addInitScript(() => {
    if (window.top !== window) return;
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
