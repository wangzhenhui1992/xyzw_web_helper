import { expect, test } from "@playwright/test";
import { seedGameRoles } from "./helpers/gameRoles.js";

async function prepareGame(page, levels = { level: 6000, levelId: 9001 }) {
  await seedGameRoles(page);
  await page.route("**/*", (route) => {
    const hostname = new URL(route.request().url()).hostname;
    return hostname === "127.0.0.1" || hostname === "localhost"
      ? route.fallback()
      : route.abort();
  });
  await page.route("**/data/version.json", (route) =>
    route.fulfill({ json: { version: "game-periodic-e2e" } }),
  );
  await page.route("**/data/game-periodic-e2e/config.json", (route) =>
    route.fulfill({
      json: {
        DailyTaskConf: {
          8: { id: 8, completeCondition: 13, completeValue: 1 },
        },
        DayLimitConf: { 1: { id: 1, limit: 20 } },
        WeekLimitConf: {
          1: { id: 1, limit: 100 },
          2: { id: 2, limit: 200 },
        },
      },
    }),
  );
  await page.goto("/admin/game-features");
  await page.waitForFunction(() => document.querySelector("#app")?.__vue_app__);
  await page.evaluate((levels) => {
    const pinia =
      document.querySelector("#app").__vue_app__.config.globalProperties.$pinia;
    const store = [...pinia._s.values()].find(
      (entry) => typeof entry.sendGetRoleInfo === "function",
    );
    const now = Date.parse("2026-12-06T04:00:00Z");
    const monthStart = Date.parse("2026-12-01T00:00:00+08:00") / 1000;
    let serverTime = now;
    const roles = Object.fromEntries(
      ["role-a", "role-b"].map((id) => [
        id,
        {
          ...levels,
          dailyTask: {
            dailyTime: now / 1000,
            weekTime: now / 1000,
            weekPoint: 200,
            weekReward: {},
            complete: {},
          },
          genie: { 5: 0 },
          statistics: {},
          statisticsTime: {},
        },
      ]),
    );
    window.__gameFeatureRequests = [];
    window.__gamePeriodicCalls = [];
    window.__gamePeriodicClosed = [];
    window.__captureGamePeriodic = false;
    window.__holdGamePeriodicRead = false;
    window.__gamePeriodicReadPending = false;

    const respond = async (tokenId, command, params = {}) => {
      window.__gameFeatureRequests.push(command);
      if (window.__captureGamePeriodic) {
        window.__gamePeriodicCalls.push({ tokenId, command, params });
      }
      if (
        window.__captureGamePeriodic &&
        window.__holdGamePeriodicRead &&
        tokenId === "role-a" &&
        command === "role_getroleinfo"
      ) {
        window.__holdGamePeriodicRead = false;
        window.__gamePeriodicReadPending = true;
        await new Promise((resolve) => {
          window.__releaseGamePeriodicRead = resolve;
        });
        window.__gamePeriodicReadPending = false;
      }
      store.wsConnections[tokenId].client.serverTime = serverTime += 1000;
      const role = roles[tokenId];
      if (command === "role_getroleinfo") {
        return { role: structuredClone(role) };
      }
      if (command === "task_claimweekreward") {
        role.dailyTask.weekReward[params.rewardId] = true;
      }
      if (command === "genie_sweep") {
        role.statistics["genie:daily:free:5"] = 1;
        role.statisticsTime["genie:daily:free:5"] = serverTime / 1000;
      }
      if (command === "activity_get") {
        return {
          activity: {
            myArenaInfo: { num: 240, rounds: 1, openTime: monthStart },
            myMonthInfo: {
              2: { num: 160, rounds: 1, openTime: monthStart },
              3: { num: 80, rounds: 1, openTime: monthStart },
            },
          },
        };
      }
      return {};
    };
    for (const id of Object.keys(roles)) {
      store.wsConnections[id] = {
        tokenId: id,
        status: "connected",
        client: {
          serverTime: now,
          socket: {},
          send() {},
          disconnect() {
            window.__gamePeriodicClosed.push(id);
          },
          sendWithPromise: (command, params) => respond(id, command, params),
        },
      };
    }
    store.sendMessage = (_, command) =>
      window.__gameFeatureRequests.push(command);
    store.sendMessageWithPromise = respond;
    store.sendGetRoleInfo = async (id) => {
      const snapshot = await respond(id, "role_getroleinfo");
      if (store.selectedToken?.id === id) store.gameData.roleInfo = snapshot;
      return snapshot;
    };
    window.__disconnectGamePeriodic = (id) => {
      store.wsConnections[id].status = "disconnected";
    };
  }, levels);
  await page.getByRole("button", { name: "切换到 测试主号" }).click();
  await expect(page.locator(".periodic-task")).toBeVisible();
  await page.evaluate(() => {
    window.__gamePeriodicCalls = [];
    window.__captureGamePeriodic = true;
  });
  return page.locator(".periodic-task");
}

test("游戏功能默认日常分区展示周期奖励，窄屏深色断线时禁止执行", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  const card = await prepareGame(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(card.getByRole("heading", { name: "周期奖励" })).toBeVisible();
  await expect(page.locator(".daily-task")).toBeVisible();
  for (const name of ["每周任务", "活动奖励", "月度进度"]) {
    await expect(card.getByRole("button", { name, exact: true })).toBeVisible();
  }
  const bounds = await card.boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
  await page.evaluate(() => window.__disconnectGamePeriodic("role-a"));
  await expect(
    card.getByRole("button", { name: "领取周常奖励", exact: true }),
  ).toBeDisabled();
  await expect(card).toContainText(/未连接|连接后/);
  await card.screenshot({
    path: testInfo.outputPath("game-periodic-mobile.png"),
  });
});

test("游戏功能周常入口只领取当前角色奖励，回读结果与日志可见", async ({
  page,
}) => {
  const card = await prepareGame(page);
  await card.getByRole("button", { name: "领取周常奖励", exact: true }).click();
  await expect(
    card.locator(".periodic-result").filter({ hasText: "周积分" }),
  ).toContainText("已回读确认 2 档周积分奖励", { timeout: 15000 });
  await expect(
    card.locator(".periodic-result").filter({ hasText: "深海" }),
  ).toContainText("已回读确认本周深海灯神免费扫荡", { timeout: 15000 });
  await card.locator(".periodic-logs summary").click();
  await expect(card).toContainText("开始周积分奖励");
  const calls = await page.evaluate(() => window.__gamePeriodicCalls);
  const writes = calls.filter(({ command }) =>
    ["task_claimweekreward", "genie_sweep"].includes(command),
  );
  expect(writes).toEqual([
    {
      tokenId: "role-a",
      command: "task_claimweekreward",
      params: { rewardId: 1 },
    },
    {
      tokenId: "role-a",
      command: "task_claimweekreward",
      params: { rewardId: 2 },
    },
    {
      tokenId: "role-a",
      command: "genie_sweep",
      params: { genieId: 5, sweepCnt: 1 },
    },
  ]);
  for (const [index, call] of calls.entries()) {
    if (writes.includes(call))
      expect(calls[index + 1]?.command).toBe("role_getroleinfo");
  }
  await page.getByRole("button", { name: "切换到 测试小号" }).click();
  await expect(card).not.toContainText("已回读确认 2 档周积分奖励");
  await page.getByRole("button", { name: "切换到 测试主号" }).click();
  await expect(
    card.locator(".periodic-result").filter({ hasText: "周积分" }),
  ).toContainText("已回读确认 2 档周积分奖励");
});

for (const action of ["切换角色", "手动停止"]) {
  test(`读取期间${action}会停止新写入并保留共享连接`, async ({ page }) => {
    const card = await prepareGame(page);
    await page.evaluate(() => {
      window.__holdGamePeriodicRead = true;
    });
    await card
      .getByRole("button", { name: "领取周常奖励", exact: true })
      .click();
    await expect
      .poll(() => page.evaluate(() => window.__gamePeriodicReadPending))
      .toBe(true);
    if (action === "切换角色") {
      await page.getByRole("button", { name: "切换到 测试小号" }).click();
    } else {
      await card.getByRole("button", { name: "停止", exact: true }).click();
    }
    await page.evaluate(() => window.__releaseGamePeriodicRead());
    await expect(
      card.getByRole("button", { name: "领取周常奖励", exact: true }),
    ).toBeEnabled();
    await expect(card).not.toContainText("已回读确认");
    const calls = await page.evaluate(() => window.__gamePeriodicCalls);
    expect(
      calls.filter(({ command }) =>
        ["task_claimweekreward", "genie_sweep"].includes(command),
      ),
    ).toEqual([]);
    expect(await page.evaluate(() => window.__gamePeriodicClosed)).toEqual([]);
    if (action === "切换角色") {
      await page.getByRole("button", { name: "切换到 测试主号" }).click();
    }
    await expect(card).toContainText("已停止");
  });
}

test("月度核验在游戏功能展示三类进度与剩余量且不发送领取命令", async ({
  page,
}) => {
  const card = await prepareGame(page);
  await card.getByRole("button", { name: "月度进度", exact: true }).click();
  await card.getByRole("button", { name: "检查月度进度", exact: true }).click();
  await expect(card).toContainText(/240\s*\/\s*240/);
  await expect(card).toContainText(/160\s*\/\s*320/);
  await expect(card).toContainText(/80\s*\/\s*160/);
  await expect(card).toContainText(/剩余\s*160/);
  await expect(card).toContainText(/剩余\s*80/);
  await expect(card).toContainText("自动发放");
  const calls = await page.evaluate(() => window.__gamePeriodicCalls);
  expect(calls.some(({ command }) => command === "activity_get")).toBe(true);
  expect(
    calls.filter(({ command }) => /claim|sweep|fish/.test(command)),
  ).toEqual([]);
});

test("低关卡角色不挂载双塔或发起专属查询，升级后仅开放普通塔", async ({
  page,
}) => {
  const card = await prepareGame(page, { levelId: 50, level: 12 });
  const locks = page.locator(".locked-features");
  await expect(locks).toContainText(/咸将塔.*51/);
  await expect(locks).toContainText(/怪异咸将塔.*4001/);
  await expect(page.locator(".tower-status")).toHaveCount(0);
  await card.getByRole("button", { name: "活动奖励", exact: true }).click();
  // The same group includes a separate read-only check for the vault.
  await expect(card.locator(".periodic-state[data-status=locked]")).toHaveCount(
    3,
  );
  await card.getByRole("button", { name: "领取活动奖励" }).click();
  await expect(
    card.locator(".periodic-result").filter({ hasText: "咸王宝库" }),
  ).toContainText("条件尚未核实");
  await page.locator(".section-tabs").getByText("逐鹿盐山").click();
  await expect(locks).toContainText(/逐鹿盐山.*6001/);
  await page.locator(".section-tabs").getByText("营地挑战").click();
  await expect(locks).toContainText(/营地挑战.*201/);
  await page
    .locator(".section-tabs")
    .getByText("日常", { exact: true })
    .click();
  const requests = () => page.evaluate(() => window.__gameFeatureRequests);
  expect(
    (await requests()).filter((cmd) =>
      /^(?:towers?_|evotower_|legacy_|mergebox_|legion_|club_|apex_)/.test(cmd),
    ),
  ).toEqual([]);
  await page.evaluate(() => {
    const store = document
      .querySelector("#app")
      .__vue_app__.config.globalProperties.$pinia._s.get("tokens");
    store.gameData.roleInfo.role.levelId = 51;
  });
  await expect(page.locator(".tower-status")).toHaveCount(1);
  await expect(page.locator(".weird-tower")).toHaveCount(0);
  expect(await requests()).toContain("tower_getinfo");
  expect(await requests()).not.toContain("evotower_getinfo");
});
