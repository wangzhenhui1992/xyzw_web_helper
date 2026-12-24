import { Buffer } from "node:buffer";
import { once } from "node:events";
import { expect, test } from "@playwright/test";
import { createApp } from "../automation/http.js";
import { createScheduler } from "../automation/scheduler.js";
import { fixtureRoles, seedGameRoles } from "./helpers/gameRoles.js";

test("登录暂停后禁止重复提交，刷新保留恢复时间，到期允许重试", async ({
  page,
}) => {
  // The device clock is ahead of the server. Use the server's remaining time.
  await page.clock.install({ time: new Date("2027-01-01T00:00:00Z") });
  await page.setViewportSize({ width: 375, height: 812 });
  await seedGameRoles(page);
  const lock = {
    lockedUntil: Date.parse("2026-12-24T17:04:05Z"),
    retryAfter: 10800,
  };
  let attempts = 0;
  await page.route("**/api/automation/workspace", (route) =>
    route.fulfill({
      status: 401,
      json: attempts >= 3 ? { ...lock, retryAfter: 120 } : {},
    }),
  );
  await page.route("**/api/automation/login", (route) => {
    attempts++;
    if (attempts === 1)
      return route.fulfill({
        status: 429,
        json: { error: "登录过于频繁，请稍后再试" },
      });
    if (attempts === 3)
      return route.fulfill({
        status: 429,
        json: { ...lock, error: "登录已暂停" },
      });
    return route.fulfill({
      status: 401,
      json: { error: "用户名或密码不正确" },
    });
  });
  await page.goto("/");
  const submit = page.locator("form button").first();
  const password = page.getByLabel("密码", { exact: true });
  const alert = page.getByRole("alert");
  async function attempt() {
    await page.getByLabel("用户名", { exact: true }).fill("fixture");
    await password.fill("sample-only");
    await password.press("Enter");
  }
  await attempt();
  await expect(alert).toContainText("登录过于频繁");
  await expect(submit).toBeEnabled();
  await attempt();
  await expect(alert).toContainText("用户名或密码不正确");
  await expect(submit).toBeEnabled();
  await attempt();
  await expect(alert).toContainText("3 小时");
  await expect(alert).toContainText(/2026\D+12\D+25.*01:04:05.*北京时间/);
  await expect(password).toHaveValue("");
  await expect(submit).toBeDisabled();
  await page.locator("form").dispatchEvent("submit");
  await page.clock.fastForward(60000);
  await expect(submit).toBeDisabled();
  await page.reload();
  await expect(alert).toContainText(/01:04:05.*北京时间/);
  await page.clock.fastForward(60000);
  await expect(submit).toBeDisabled();
  await page.clock.fastForward(61000);
  await expect(submit).toBeEnabled();
  await expect(alert).toHaveCount(0);
  expect(attempts).toBe(3);
  await attempt();
  await expect(alert).toContainText("用户名或密码不正确");
  expect(attempts).toBe(4);
});

test("专用入口三次错误后跨浏览器登录，管理员能看到并确认之前的锁定", async ({
  page,
  browser,
}) => {
  let now = Date.now();
  const loginPath = "/0123456789abcdef0123456789abcdef";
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
  const access = "synthetic-login";
  const server = createApp({
    scheduler,
    dist: "dist",
    access,
    loginPath,
    now: () => now,
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  const next = await browser.newPage({ viewport: { width: 390, height: 844 } });
  async function submit(tab, password) {
    await tab.getByLabel("用户名", { exact: true }).fill("admin");
    await tab.getByLabel("密码", { exact: true }).fill(password);
    await tab.getByRole("button", { name: "登录", exact: true }).click();
  }
  try {
    const direct = await page.goto(`${origin}/admin/dashboard`);
    expect(direct.status()).toBe(404);
    await expect(page.locator("input")).toHaveCount(0);
    await page.goto(origin + loginPath);
    await expect(page).toHaveURL(`${origin}/`);
    await expect(page.getByLabel("用户名", { exact: true })).toHaveValue("");
    for (let i = 0; i < 2; i++) {
      await submit(page, "bad");
      await expect(page.getByLabel("密码", { exact: true })).toHaveValue("");
      await expect(page.getByRole("alert")).toContainText("用户名或密码不正确");
    }
    await submit(page, "bad");
    await expect(
      page.getByRole("button", { name: "登录已暂停" }),
    ).toBeDisabled();
    await page.reload();
    await expect(page.getByRole("alert")).toContainText("3 小时");
    now += 10800000;
    await next.goto(origin + loginPath);
    await submit(next, access);
    const notice = next.getByRole("region", { name: "登录安全提醒" });
    await expect(notice).toContainText("已恢复");
    await next.reload();
    await notice.getByRole("button", { name: "我知道了" }).click();
    await expect(notice).toHaveCount(0);
    await next.reload();
    await expect(next.getByRole("heading", { name: "今日进度" })).toBeVisible();
    await expect(notice).toHaveCount(0);
  } finally {
    await next.close();
    await page.close();
    await new Promise((resolve) => server.close(resolve));
    scheduler.close();
  }
});
