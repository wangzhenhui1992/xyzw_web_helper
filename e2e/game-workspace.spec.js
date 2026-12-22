import { expect, test } from "@playwright/test";
import { seedGameRoles } from "./helpers/gameRoles.js";

test.beforeEach(async ({ page }) => {
  await seedGameRoles(page);
});

test("左侧列表切换角色，重复点击保持连接且页面不跳转", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/admin/game-features");
  const sidebar = page.getByRole("complementary", { name: "角色列表" });
  const first = sidebar.getByRole("button", { name: "切换到 测试主号" });
  const second = sidebar.getByRole("button", { name: "切换到 测试小号" });
  await expect(
    page.getByRole("heading", { name: "请选择一个角色" }),
  ).toBeVisible();
  const sidebarBounds = await sidebar.boundingBox();
  const contentBounds = await page.locator(".workspace-content").boundingBox();
  expect(sidebarBounds.x + sidebarBounds.width).toBeLessThanOrEqual(
    contentBounds.x,
  );
  expect((await first.boundingBox()).y).toBeLessThan(
    (await second.boundingBox()).y,
  );

  await first.click();
  await expect(first).toHaveAttribute("aria-pressed", "true");
  await expect(first).toContainText("已连接");
  await second.click();
  await expect(second).toHaveAttribute("aria-pressed", "true");
  await expect(second).toContainText("已连接");
  await expect(first).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".page-subtitle")).toHaveText("测试小号");
  await second.click();
  await first.click();
  await expect(first).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".page-subtitle")).toHaveText("测试主号");
  await expect(page).toHaveURL(/\/admin\/game-features$/);
  expect(await page.evaluate(() => window.__testWebSockets)).toEqual({
    created: 2,
    closed: 0,
  });
  await page.screenshot({ path: testInfo.outputPath("workspace-desktop.png") });
});

test("旧 Token 管理链接进入同页管理并能直接添加角色", async ({ page }) => {
  await page.goto("/tokens");
  await expect(page).toHaveURL(/\/admin\/game-features\?manage=true$/);
  const manager = page.getByRole("region", { name: "角色管理", exact: true });
  await expect(manager).toBeVisible();
  await expect(manager.getByText("我的Token列表 (2个)")).toBeVisible();
  const sidebar = page.getByRole("complementary", { name: "角色列表" });
  await sidebar.getByRole("button", { name: "添加角色", exact: true }).click();
  await page.getByPlaceholder("例如：主号战士").fill("新测试角色");
  await page
    .getByPlaceholder("粘贴Token字符串...")
    .fill("synthetic-new-role-token");
  await page.getByRole("button", { name: "添加Token", exact: true }).click();
  await expect(page.getByPlaceholder("粘贴Token字符串...")).not.toBeVisible();
  await expect(
    sidebar.getByRole("button", { name: "切换到 新测试角色" }),
  ).toBeVisible();
  await sidebar.getByRole("button", { name: "切换到 测试小号" }).click();
  await expect(manager).not.toBeVisible();
  await expect(page.locator(".page-subtitle")).toHaveText("测试小号");
});

test("身份牌显示连接状态并只对当前角色断开和重连", async ({ page }) => {
  await page.goto("/admin/game-features");
  const first = page.getByRole("button", { name: "切换到 测试主号" });
  const second = page.getByRole("button", { name: "切换到 测试小号" });
  await first.click();
  const identity = page.locator(".identity-card.embedded");
  const connection = identity.getByRole("group", { name: "角色连接状态" });
  await expect(connection).toContainText("测试主号");
  await expect(connection).toContainText("已连接");
  await expect(
    page.getByRole("heading", { name: "连接状态", exact: true }),
  ).toHaveCount(0);

  await connection
    .getByRole("button", { name: "断开连接", exact: true })
    .click();
  await expect(connection).toContainText("未连接");
  await connection
    .getByRole("button", { name: "重新连接", exact: true })
    .click();
  await expect(connection).toContainText("已连接");
  expect(await page.evaluate(() => window.__testWebSockets)).toEqual({
    created: 2,
    closed: 1,
  });

  await second.click();
  await expect(connection).toContainText("测试小号");
  await expect(connection).toContainText("已连接");
  await connection
    .getByRole("button", { name: "断开连接", exact: true })
    .click();
  await expect(connection).toContainText("未连接");
  await expect(first).toContainText("已连接");
  await expect(second).toContainText("未连接");
});

test("当前角色断线后自动恢复，身份牌可取消下一次重连", async ({ page }) => {
  await page.clock.install();
  await page.goto("/admin/game-features");
  const role = page.getByRole("button", { name: "切换到 测试主号" });
  const identity = page.getByRole("group", { name: "角色连接状态" });
  await role.click();
  await expect(identity).toContainText("已连接");
  const dropConnection = () =>
    page.evaluate(() => {
      const pinia =
        document.querySelector("#app").__vue_app__.config.globalProperties
          .$pinia;
      const socket = pinia._s.get("tokens").getWebSocketClient("role-a").socket;
      socket.readyState = WebSocket.CLOSED;
      socket.onclose(new CloseEvent("close", { code: 1006 }));
    });

  await dropConnection();
  await expect(role).toContainText("等待重连");
  await expect(identity).toContainText("等待重连");
  await page.clock.fastForward(2000);
  await expect(identity).toContainText("已连接");
  await expect(role).toContainText("已连接");

  await dropConnection();
  await identity.getByRole("button", { name: "取消重连" }).click();
  await expect(identity).toContainText("未连接");
  await page.clock.fastForward(60000);
  await expect(role).toContainText("未连接");
  expect(await page.evaluate(() => window.__testWebSockets.created)).toBe(2);
});

test("旧链接的 Token 参数仍可导入并在合并页选中角色", async ({ page }) => {
  const query = new URLSearchParams({
    token: "synthetic-linked-role-token",
    name: "链接导入角色",
    server: "测试三区",
    wsUrl: "wss://game-test.invalid/ws",
    auto: "true",
  });
  await page.goto(`/tokens?${query}`);
  await expect(
    page.getByRole("button", { name: "切换到 链接导入角色" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "确认导入角色" }).click();
  await expect(page).toHaveURL(/\/admin\/game-features$/);
  await expect(
    page.getByRole("button", { name: "切换到 链接导入角色" }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".page-subtitle")).toHaveText("链接导入角色");
});

test("手机窄屏保留纵向角色列表与管理入口且不横向溢出", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/admin/game-features");
  const sidebar = page.getByRole("complementary", { name: "角色列表" });
  await sidebar.getByRole("button", { name: "切换到 测试小号" }).click();
  await expect(page.locator(".page-subtitle")).toHaveText("测试小号");
  await expect(
    sidebar.getByRole("button", { name: "角色管理", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page.screenshot({ path: testInfo.outputPath("workspace-mobile.png") });
});
