import { expect, test } from "@playwright/test";
import { seedGameRoles } from "./helpers/gameRoles.js";

const BUTTONS = ["领取周常奖励", "领取活动奖励", "检查月度进度"];

async function preparePage(page) {
  await seedGameRoles(page);
  await page.route("**/*", (route) => {
    const hostname = new URL(route.request().url()).hostname;
    return hostname === "127.0.0.1" || hostname === "localhost"
      ? route.fallback()
      : route.abort();
  });
  await page.route("**/data/version.json", (route) =>
    route.fulfill({ json: { version: "periodic-e2e" } }),
  );
  await page.route("**/data/periodic-e2e/config.json", (route) =>
    route.fulfill({
      json: {
        WeekLimitConf: {
          1: { id: 1, limit: 100 },
          2: { id: 2, limit: 200 },
        },
      },
    }),
  );
  await page.goto("/admin/batch-daily-tasks");
  await page.locator(".n-tabs-tab").filter({ hasText: "周期奖励" }).click();
}

test("周期奖励窄屏深色下展示三类入口，未选择账号时禁用", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  await preparePage(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  for (const name of BUTTONS) {
    const button = page.getByRole("button", { name, exact: true });
    await expect(button).toBeVisible();
    await expect(button).toBeDisabled();
    const bounds = await button.boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
  }
  await page.screenshot({
    path: testInfo.outputPath("periodic-dark-mobile.png"),
  });
});

test("周期奖励实际周常入口仅执行选中账号，显示回读确认与完成日志", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await preparePage(page);
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", "dark");
  await page.evaluate(() => {
    const pinia =
      document.querySelector("#app").__vue_app__.config.globalProperties.$pinia;
    const store = [...pinia._s.values()].find(
      (entry) => typeof entry.sendGetRoleInfo === "function",
    );
    const now = Date.now();
    let responseTime = now;
    const roles = Object.fromEntries(
      ["role-a", "role-b"].map((id) => [
        id,
        {
          level: 6000,
          levelId: 9001,
          dailyTask: {
            weekPoint: 200,
            weekTime: Math.floor(now / 1000),
            weekReward: {},
          },
          genie: { 5: 0 },
          statistics: {},
          statisticsTime: {},
        },
      ]),
    );
    window.__periodicCalls = [];
    for (const id of Object.keys(roles)) {
      store.wsConnections[id] = {
        tokenId: id,
        status: "connected",
        client: { serverTime: now },
      };
    }
    // Exercise the real batch adapter and runner, with only their transport replaced.
    store.getWebSocketStatus = (id) =>
      roles[id] ? "connected" : "disconnected";
    store.sendMessageWithPromise = async (tokenId, command, params) => {
      window.__periodicCalls.push({ tokenId, command, params });
      store.wsConnections[tokenId].client.serverTime = responseTime += 1000;
      const role = roles[tokenId];
      if (command === "role_getroleinfo") {
        return { role: structuredClone(role) };
      }
      if (command === "task_claimweekreward") {
        role.dailyTask.weekReward[params.rewardId] = true;
        return {};
      }
      if (command === "genie_sweep") {
        role.statistics["genie:daily:free:5"] = 1;
        role.statisticsTime["genie:daily:free:5"] = Math.floor(now / 1000);
        return {};
      }
      throw new Error(`Unexpected periodic command: ${command}`);
    };
  });

  const main = page.locator(".token-row").filter({ hasText: "测试主号" });
  const secondary = page.locator(".token-row").filter({ hasText: "测试小号" });
  await main.getByRole("checkbox").check();
  await expect(secondary.getByRole("checkbox")).not.toBeChecked();
  for (const name of BUTTONS) {
    await expect(page.getByRole("button", { name, exact: true })).toBeEnabled();
  }
  await page.getByRole("button", { name: "领取周常奖励", exact: true }).click();
  await page.getByRole("button", { name: "确认执行", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "检查月度进度", exact: true }),
  ).toBeDisabled();
  const logs = page.locator(".log-container");
  await expect(logs).toContainText("测试主号: 开始领取周奖励");
  await expect(logs).toContainText("已回读确认 2 档周积分奖励", {
    timeout: 15000,
  });
  await expect(logs).toContainText("已回读确认本周深海灯神免费扫荡", {
    timeout: 15000,
  });
  await expect(main).toContainText("已完成");
  await expect(secondary).not.toContainText("已完成");
  await expect(
    page.getByRole("button", { name: "领取周常奖励", exact: true }),
  ).toBeEnabled();
  const calls = await page.evaluate(() => window.__periodicCalls);
  expect(calls.every(({ tokenId }) => tokenId === "role-a")).toBe(true);
  expect(calls.filter(({ command }) => command !== "role_getroleinfo")).toEqual(
    [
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
    ],
  );
  for (const [index, call] of calls.entries()) {
    if (call.command !== "role_getroleinfo") {
      expect(calls[index + 1]?.command).toBe("role_getroleinfo");
    }
  }
});
