import { expect, test } from "@playwright/test";
import { seedGameRoles } from "./helpers/gameRoles.js";

async function openAuto(page) {
  await seedGameRoles(page);
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== "127.0.0.1") return route.abort();
    if (url.pathname === "/game/multi-game.html")
      return route.fulfill({ contentType: "text/html", body: "<body></body>" });
    return route.continue();
  });
  await page.goto("/admin/game-features");
  await page.getByRole("button", { name: "切换到 测试主号" }).click();
  await page.evaluate(async () => {
    const store = document
      .querySelector("#app")
      .__vue_app__.config.globalProperties.$pinia._s.get("tokens");
    store.gameData.roleInfo = { role: { roleId: 5 } };
    store.gameData.legionInfo = { info: { id: 1 } };
    window.peachWrites = [];
    store.sendMessageWithPromise = async (token, cmd, body) => {
      if (cmd === "legion_getpayloadbf")
        return {
          roleBfState: "normal",
          info: {
            bfId: "test",
            startTime: Date.now() / 1000 - 10,
            endTime: Date.now() / 1000 + 1800,
          },
        };
      if (cmd === "legion_getpayloadtask")
        return {
          payloadTask: {
            taskMap: {
              1: {
                typ: 1,
                progress: 1,
                claimedProgress: window.peachWrites.length,
              },
            },
            legionPoint: 1,
            selfPoint: 0,
          },
        };
      if (cmd === "legion_claimpayloadtask")
        window.peachWrites.push([token, body.taskId]);
      return {};
    };
    await new Promise((resolve, reject) => {
      const request = indexedDB.open("xyzw", 1);
      request.onupgradeneeded = () =>
        request.result.createObjectStore("tokens", { keyPath: "id" });
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction("tokens", "readwrite");
        tx.objectStore("tokens").put({
          id: "role-a",
          data: new Uint8Array([1, 2, 3]).buffer,
        });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = reject;
      };
      request.onerror = reject;
    });
  });
  await page
    .locator(".section-tabs")
    .getByText("蟠桃园", { exact: true })
    .click();
  await page.getByText("自动对战", { exact: true }).click();
  await page.getByRole("button", { name: "开始本场自动对战" }).click();
  const game = page.frameLocator('iframe[title="蟠桃园游戏窗口"]');
  await expect(game.locator("body")).toBeAttached();
  return game;
}

test("游戏窗口自动进场、布阵、寻路、结算后回查奖励并清理本场存储", async ({
  page,
}) => {
  const game = await openAuto(page);
  await game.locator("body").evaluate(() => {
    const self = {
      roleId: 5,
      state: "watching",
      position: { x: 1, y: 1 },
      robCarCnt: 0,
      winCnt: 0,
      dieCnt: 0,
    };
    const battle = {
      id: "test",
      state: "started",
      self,
      roles: new Map([[5, self]]),
      getRolePos(id) {
        return this.roles.get(id)?.position;
      },
      carData: new Map([[7, { id: 7, position: { x: 1, y: 2 } }]]),
    };
    const lp = {
      lPWarData: {},
      lpNetworkData: { isConnected: () => true },
      sourceMap: {
        map: { refreshMarchData() {}, getHexDistanceByVec: () => 0 },
        marchArr: () => [{ x: 1, y: 2 }],
      },
      async goto() {
        this.lPWarData.battlefield = battle;
      },
      sendSetBattleTeam(team) {
        if (team instanceof Map && team.get(0) === 101) self.state = "idle";
      },
      sendGetCar(id, path) {
        if (id !== 7 || path[0]?.y !== 2) return;
        self.isOnCar = true;
        battle.roles.set(6, {
          roleId: 6,
          isEnemy: true,
          state: "idle",
          position: self.position,
        });
      },
      sendBattle(id) {
        if (id === 6) battle.state = "ended";
      },
    };
    const modules = {
      ServerData: {
        ROLE: {
          roleId: 5,
          legionId: 1,
          battleTeam: new Map([[0, { heroId: 101 }]]),
        },
      },
      Configs: { ModuleType: { LEGION_PAYLOAD: 1 } },
      ModuleManager: { GET_MODULE: () => lp },
    };
    window.__require = (name) => modules[name];
  });
  await expect(
    page.getByRole("status").filter({ hasText: "已核实领取 1 项任务" }),
  ).toBeVisible({ timeout: 20000 });
  await expect(page.getByRole("log", { name: "对战记录" })).toContainText(
    "挑战附近敌人",
  );
  await expect(page.locator('iframe[title="蟠桃园游戏窗口"]')).toHaveCount(0);
  expect(await page.evaluate(() => window.peachWrites)).toEqual([
    ["role-a", 1],
  ]);
  expect(
    await page.evaluate(() =>
      Object.keys(localStorage).some((k) => k.startsWith("multi-game:")),
    ),
  ).toBe(false);
});

test("加载时手动停止或切换角色，均关闭游戏窗口且不领奖", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await openAuto(page);
  const frame = page.locator('iframe[title="蟠桃园游戏窗口"]');
  await page.setViewportSize({ width: 320, height: 740 });
  await expect
    .poll(() =>
      page
        .locator(".peach-group")
        .evaluate((el) => el.scrollWidth - el.clientWidth),
    )
    .toBeLessThanOrEqual(1);
  await page.getByRole("button", { name: "停止执行" }).click();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(frame).toHaveCount(0);
  await page.getByRole("button", { name: "开始本场自动对战" }).click();
  await expect(frame).toBeVisible();
  await page.getByRole("button", { name: "切换到 测试小号" }).click();
  await expect(frame).toHaveCount(0);
  expect(await page.evaluate(() => window.peachWrites)).toEqual([]);
});
