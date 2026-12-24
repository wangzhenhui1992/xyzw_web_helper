import { expect, test } from "@playwright/test";
import { seedGameRoles } from "./helpers/gameRoles.js";

test("每日任务窄屏深色展示竞技场与灯神，未读取服务器时显示未知", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  await seedGameRoles(page);
  await page.goto("/admin/game-features");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "切换到 测试主号" }).click();
  await page
    .locator(".daily-task")
    .getByText("任务详情", { exact: true })
    .click();
  const tickets = page
    .locator(".task-item")
    .filter({ hasText: "每日灯神获取扫荡券" });
  const sweeps = page
    .locator(".task-item")
    .filter({ hasText: "每日灯神免费扫荡" });
  await expect(tickets).toBeVisible();
  await expect(tickets).toContainText("×3");
  await expect(tickets).toContainText("状态未知");
  const clubSignIn = page
    .locator(".task-item")
    .filter({ hasText: "俱乐部签到" });
  await expect(clubSignIn).toContainText("状态未知");
  await expect(sweeps).toBeVisible();
  await expect(sweeps).toContainText("状态未知");
  const arena = page
    .locator(".task-item")
    .filter({ hasText: "每日竞技场战斗 3 次" });
  await expect(arena).toBeVisible();
  await expect(arena).toContainText("状态未知");
  const arenaBounds = await arena.boundingBox();
  expect(arenaBounds.x).toBeGreaterThanOrEqual(0);
  expect(arenaBounds.x + arenaBounds.width).toBeLessThanOrEqual(390);
  await expect(
    page.getByText("只执行每日免费扫荡，领取的3张扫荡券保留在背包。", {
      exact: true,
    }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("daily-arena-dark-mobile.png"),
  });
});

test("每日竞技场显示独立三次进度，开关和状态按角色隔离", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await seedGameRoles(page);
  await page.route("**/data/version.json", (route) =>
    route.fulfill({ json: { version: "arena-e2e" } }),
  );
  await page.route("**/data/arena-e2e/config.json", (route) =>
    route.fulfill({
      json: {
        DailyTaskConf: {
          8: { id: 8, completeCondition: 13, completeValue: 1 },
        },
        DayLimitConf: { 1: { id: 1, limit: 20 } },
        WeekLimitConf: { 1: { id: 1, limit: 100 } },
        ModuleConf: { 10034: { condition: [{ type: 1, value: 3001 }] } },
      },
    }),
  );
  await page.goto("/admin/game-features");
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", "dark");
  await expect(
    page.getByRole("button", { name: "切换到 测试主号" }),
  ).toBeVisible();
  await page.evaluate(() => {
    const pinia =
      document.querySelector("#app").__vue_app__.config.globalProperties.$pinia;
    const store = [...pinia._s.values()].find(
      (entry) => typeof entry.sendGetRoleInfo === "function",
    );
    window.__arenaSnapshots = Object.fromEntries(
      ["role-a", "role-b"].map((id) => [
        id,
        {
          role: {
            levelId: id === "role-a" ? 3001 : 3000,
            legionId: id === "role-a" ? 42 : 0,
            genie: id === "role-a" ? { 1: 0 } : {},
            dailyTask: { dailyTime: 1700000000, complete: { 13: -1 } },
            statistics: { "area:arena:last": id === "role-a" ? 1 : 0 },
            statisticsTime: { "area:arena:last": 1700000010 },
          },
        },
      ]),
    );
    // Publish synthetic server reads through the same role state the page watches.
    store.sendGetRoleInfo = async (id) => {
      const snapshot = structuredClone(window.__arenaSnapshots[id]);
      if (store.selectedToken?.id === id) store.gameData.roleInfo = snapshot;
      return snapshot;
    };
    window.__refreshArenaSnapshot = () =>
      store.sendGetRoleInfo(store.selectedToken.id);
  });
  const daily = page.locator(".daily-task");
  const arena = page
    .locator(".task-item")
    .filter({ hasText: "每日竞技场战斗 3 次" });
  const official = page
    .locator(".task-item")
    .filter({ hasText: "进行1场竞技场战斗" });
  await page.getByRole("button", { name: "切换到 测试主号" }).click();
  await daily.getByText("任务详情", { exact: true }).click();
  await expect(
    daily.getByRole("button", { name: "一键补差", exact: true }),
  ).toBeVisible();
  await page.evaluate(() => window.__refreshArenaSnapshot());
  await expect(arena).toContainText("1/3");
  const clubSignIn = page
    .locator(".task-item")
    .filter({ hasText: "俱乐部签到" });
  await expect(clubSignIn).toContainText("待签到");
  const sweeps = page
    .locator(".task-item")
    .filter({ hasText: "每日灯神免费扫荡" });
  await expect(sweeps).toContainText("0/1");
  await expect(arena).toContainText("未完成");
  await expect(official).toContainText("1/1");
  await expect(official).toContainText("已领奖");

  await page.evaluate(() => {
    window.__arenaSnapshots["role-a"].role.statistics["area:arena:last"] = 3;
    window.__arenaSnapshots["role-a"].role.statisticsTime["legion:sign:in"] =
      1700000010;
  });
  await page.evaluate(() => window.__refreshArenaSnapshot());
  await expect(arena).toContainText("3/3");
  await expect(clubSignIn).toContainText("已签到");
  await expect(arena).toContainText("已完成");

  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "切换到 测试小号" }).click();
  await daily.getByText("任务详情", { exact: true }).click();
  await expect(
    daily.getByRole("button", { name: "一键补差", exact: true }),
  ).toBeVisible();
  await page.evaluate(() => window.__refreshArenaSnapshot());
  await expect(arena).toContainText("0/3");
  await expect(clubSignIn).toContainText("未加入俱乐部");
  await expect(sweeps).toContainText("未开启");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "任务设置", exact: true })
    .click();
  const arenaSwitch = page.getByRole("switch", {
    name: "每日竞技场战斗 3 次",
    exact: true,
  });
  await expect(arenaSwitch).toHaveAttribute("aria-checked", "true");
  await arenaSwitch.click();
  await page.keyboard.press("Escape");
  await daily.getByText("任务详情", { exact: true }).click();
  await expect(arena).toContainText("未启用");

  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "切换到 测试主号" }).click();
  await daily.getByText("任务详情", { exact: true }).click();
  await page.evaluate(() => window.__refreshArenaSnapshot());
  await expect(arena).toContainText("3/3");
  await expect(arena).not.toContainText("未启用");
});

test("灯神开关可从任务详情进入设置，独立控制且按角色保存", async ({
  page,
}, testInfo) => {
  const records = await seedGameRoles(page, {
    "daily-settings:role-a": JSON.stringify({ payRecruit: false }),
  });
  await page.goto("/admin/game-features");
  await page.getByRole("button", { name: "切换到 测试主号" }).click();
  const dailyCard = page.locator(".daily-task");
  await dailyCard.getByText("任务详情", { exact: true }).click();
  const settingsEntry = page
    .getByRole("dialog")
    .getByRole("button", { name: "任务设置", exact: true });
  await expect(settingsEntry).toBeVisible();
  await settingsEntry.click();

  const claims = page.getByRole("switch", {
    name: "灯神领取扫荡券 ×3",
    exact: true,
  });
  const sweeps = page.getByRole("switch", {
    name: "灯神每日免费扫荡",
    exact: true,
  });
  await expect(claims).toHaveAttribute("aria-checked", "true");
  await expect(sweeps).toHaveAttribute("aria-checked", "true");
  await claims.click();
  await expect(claims).toHaveAttribute("aria-checked", "false");
  await expect(sweeps).toHaveAttribute("aria-checked", "true");
  await sweeps.click();
  await expect(sweeps).toHaveAttribute("aria-checked", "false");
  await expect
    .poll(() => JSON.parse(records.get("daily-settings:role-a").value))
    .toMatchObject({ claimGenieTickets: false, genieSweepEnable: false });
  await page.screenshot({
    path: testInfo.outputPath("genie-task-settings.png"),
  });

  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "切换到 测试小号" }).click();
  await dailyCard
    .getByRole("button", { name: "任务设置", exact: true })
    .click();
  await expect(claims).toHaveAttribute("aria-checked", "true");
  await expect(sweeps).toHaveAttribute("aria-checked", "true");

  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "切换到 测试主号" }).click();
  await dailyCard
    .getByRole("button", { name: "任务设置", exact: true })
    .click();
  await expect(claims).toHaveAttribute("aria-checked", "false");
  await expect(sweeps).toHaveAttribute("aria-checked", "false");
});

test("旧角色消耗默认关闭，手动勾选后仅本次核对且可取消", async ({ page }) => {
  const records = await seedGameRoles(page, {
    "daily-settings:role-a": JSON.stringify({
      payRecruit: true,
      openBox: true,
      blackMarketPurchase: true,
    }),
  });
  await page.goto("/admin/game-features");
  await page.getByRole("button", { name: "切换到 测试主号" }).click();
  const daily = page.locator(".daily-task");
  const run = daily.getByRole("button", { name: "一键补差" });
  await expect(run).toBeEnabled();
  await daily.getByRole("button", { name: "任务设置" }).click();
  await expect(page.getByText(/旧版默认开启的资源项已关闭/)).toBeVisible();
  for (const name of ["开宝箱", "黑市购买物品", "付费招募"])
    await expect(
      page.getByRole("switch", { name, exact: true }),
    ).toHaveAttribute("aria-checked", "false");
  await page.getByRole("switch", { name: "开宝箱", exact: true }).click();
  await page.keyboard.press("Escape");
  await run.click();
  await expect(page.locator(".n-dialog")).toContainText("木质宝箱 10 个");
  await expect(page.locator(".n-dialog")).toContainText("测试主号 · 测试一区");
  await expect(
    page.getByRole("button", { name: "仅执行免费项目" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "取消", exact: true }).click();
  await expect(run).toBeEnabled();
  expect(records.has("xyzw:batch-receipts:v1")).toBe(false);
});
