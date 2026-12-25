import { Buffer } from "node:buffer";
import { once } from "node:events";
import { expect, test } from "@playwright/test";
import { createApp } from "../automation/http.js";
import { createScheduler } from "../automation/scheduler.js";
import { fixtureRoles } from "./helpers/gameRoles.js";

test("陌生浏览器只见 404，重开浏览器或会话过期后在原页登录", async ({
  page,
  browser,
}) => {
  test.setTimeout(60000);
  let now = Date.now();
  const loginPath = "/0123456789abcdef0123456789abcdef";
  const access = "synthetic-returning-device";
  const scheduler = createScheduler({
    path: ":memory:",
    key: Buffer.alloc(32, 7),
    transport() {
      throw new Error("不应连接游戏");
    },
  });
  scheduler.workspace.write([
    { key: "gameTokens", value: JSON.stringify(fixtureRoles()), revision: 0 },
  ]);
  const server = createApp({
    access,
    scheduler,
    loginPath,
    dist: "dist",
    now: () => now,
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  const original = `${origin}/admin/game-features?manage=true#roles`;
  const username = (tab) => tab.getByLabel("用户名", { exact: true });
  async function login(tab) {
    const name = username(tab);
    await expect(name).toBeVisible();
    if (await name.isEditable()) await name.fill("admin");
    else await expect(name).toHaveValue("admin");
    await tab.getByLabel("密码", { exact: true }).fill(access);
    await tab.getByRole("button", { name: "登录", exact: true }).click();
  }
  const reopened = await browser.newContext();
  try {
    for (const url of [origin, original]) {
      const response = await page.goto(url);
      expect(response.status()).toBe(404);
      expect(response.headers()["content-type"]).toContain("text/html");
      await expect(page.locator("body")).toContainText("404");
      await expect(page.locator("body")).not.toContainText(/咸鱼助手|登录/);
      await expect(page.locator("input")).toHaveCount(0);
    }
    await page.goto(origin + loginPath);
    await expect(page.getByLabel(/信任此设备/)).not.toBeChecked();
    await login(page);
    await expect(page.getByRole("heading", { name: "今日进度" })).toBeVisible();

    // 浏览器重启只带走持久 Cookie，不复制会话 Cookie 或页面存储。
    const cookies = await page.context().cookies();
    const entry = cookies.find((cookie) => cookie.name === "xyzw_entry");
    expect(entry.expires).toBeGreaterThan(Date.now() / 1000 + 89 * 86400);
    expect(cookies.find((cookie) => cookie.name === "xyzw_admin").expires).toBe(
      -1,
    );
    await page.close();
    await reopened.addCookies(cookies.filter((cookie) => cookie.expires > 0));
    const tab = await reopened.newPage();
    const manager = tab.getByRole("region", { name: "角色管理", exact: true });
    await tab.goto(original);
    await expect(username(tab)).toBeVisible();
    await expect(manager).toHaveCount(0);
    await login(tab);
    await expect(manager).toBeVisible();
    await expect(tab).toHaveURL(original);

    // 等页面初始化完毕，再让下一次轮询发现会话失效。
    const status = (code) =>
      tab.waitForResponse(
        (res) =>
          res.url().endsWith("/api/automation/status") && res.status() === code,
        { timeout: 15000 },
      );
    await status(200);
    now += 12 * 3600 * 1000 + 1;
    await status(401);
    await expect(username(tab)).toBeVisible();
    await expect(tab.getByText(/登录已失效，请重新登录/)).toBeVisible();
    await expect(manager).toBeHidden();
    await login(tab);
    await expect(manager).toBeVisible();
    await expect(tab).toHaveURL(original);
    // A second 401 on the pending write must not expose the old workspace.
    let denied = 0;
    await tab.route(
      "**/api/automation/workspace-save",
      async (route) => {
        denied++;
        await route.fulfill({ status: 401, json: { error: "请先登录账号" } });
      },
      { times: 2 },
    );
    await tab.getByRole("button", { name: "切换主题" }).click();
    await expect(username(tab)).toHaveValue("admin");
    await expect(username(tab)).not.toBeEditable();
    await login(tab);
    await expect(tab.getByRole("alert")).toContainText("登录再次失效");
    expect(denied).toBe(2);
    await expect(manager).toBeHidden();
    await expect(tab.getByLabel("密码", { exact: true })).toHaveValue("");
    await login(tab);
    await expect(manager).toBeVisible();
    await expect(tab).toHaveURL(original);
    await expect
      .poll(
        () => scheduler.workspace.read().find((r) => r.key === "theme")?.value,
      )
      .toBe("dark");
    await tab.getByRole("button", { name: "用户管理", exact: true }).click();
    await tab.getByRole("button", { name: "退出登录", exact: true }).click();
    await expect(username(tab)).toBeVisible();
    await expect(manager).toBeHidden();
    await reopened.clearCookies();
    await login(tab);
    await expect(tab.getByRole("alert")).toContainText("入口已失效");
    await expect(tab.getByLabel("密码", { exact: true })).toHaveValue("");
    const restore = await reopened.newPage();
    await restore.goto(origin + loginPath);
    await restore.close();
    await login(tab);
    await expect(manager).toBeVisible();
    await expect(tab).toHaveURL(original);
  } finally {
    await reopened.close();
    await page.close();
    await new Promise((resolve) => server.close(resolve));
    scheduler.close();
  }
});
