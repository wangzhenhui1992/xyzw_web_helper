import { Buffer } from "node:buffer";
import { once } from "node:events";
import { expect, test } from "@playwright/test";
import { TOTP } from "otpauth";
import { createApp } from "../automation/http.js";
import { createScheduler } from "../automation/scheduler.js";
import { fixtureRoles } from "./helpers/gameRoles.js";

test("管理员绑定验证器、动态码登录、丢失手机后用恢复码换机", async ({
  page,
}) => {
  test.setTimeout(65000);
  let now = Date.UTC(2026, 11, 25, 2);
  const scheduler = createScheduler({
    path: ":memory:",
    key: Buffer.alloc(32, 7),
    transport() {
      throw new Error("不应连接游戏");
    },
  });
  scheduler.workspace.write([
    { key: "gameTokens", value: JSON.stringify(fixtureRoles()), revision: 0 },
    { key: "theme", value: "dark", revision: 0 },
  ]);
  const password = "fixture-only-pass";
  const loginPath = "/abcdef0123456789abcdef0123456789";
  const app = createApp({
    scheduler,
    access: password,
    dist: "dist",
    loginPath,
    now: () => now,
  });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  const origin = `http://127.0.0.1:${app.address().port}`;
  const button = (name) => page.getByRole("button", { name, exact: true });
  const field = (name) => page.getByLabel(name, { exact: true });
  const login = async () => {
    await field("用户名").fill("admin");
    await field("密码").fill(password);
    await button("登录").click();
  };
  async function bind() {
    await field("当前密码").fill(password);
    await button("下一步").click();
    await expect(
      page.getByRole("img", { name: "绑定验证器二维码" }),
    ).toBeVisible();
    await page.getByText("手动输入密钥", { exact: true }).click();
    const secret = await page.locator(".secret").textContent();
    const totp = new TOTP({ secret });
    await field("新验证器动态码").fill(totp.generate({ timestamp: now }));
    await button("确认绑定").click();
    const codes = page.locator(".recovery-codes code");
    await expect(codes).toHaveCount(8);
    const recovery = await codes.first().textContent();
    const download = page.waitForEvent("download");
    await button("下载恢复码").click();
    expect((await download).suggestedFilename()).toBe(
      "xyzw-recovery-codes.txt",
    );
    await button("我已保存").click();
    await expect(codes).toHaveCount(0);
    await expect(page.locator(".secret")).toHaveCount(0);
    return { totp, recovery };
  }
  try {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(origin + loginPath);
    await login();
    await button("用户管理").click();
    const other = await page.context().newPage();
    await other.goto(`${origin}/admin/profile`);
    const verification = other.getByLabel("动态码或恢复码", { exact: true });
    await expect(other.locator(".password-form")).toBeVisible();
    await expect(verification).toHaveCount(0);
    await button("开启 MFA").click();
    const initial = await bind();
    await expect(verification).toBeVisible({ timeout: 12000 });
    await other.close();
    await expect(page.getByText("剩余 8 个恢复码")).toBeVisible();
    await button("退出登录").click();
    await login();
    await expect(button("用户管理")).toHaveCount(0);
    now += 30000;
    await field("动态码").fill(initial.totp.generate({ timestamp: now }));
    await button("验证并登录").click();
    await button("用户管理").click();
    await button("退出登录").click();
    await login();
    await button("使用恢复码").click();
    await field("恢复码").fill(initial.recovery);
    await button("验证并登录").click();
    await expect(page.getByText(/已使用恢复码，剩余 7 个/)).toBeVisible();
    await button("管理验证器").click();
    await button("更换验证器").click();
    const replacement = await bind();
    expect(replacement.recovery).not.toBe(initial.recovery);
    await expect(button("管理验证器")).toHaveCount(0);
    await button("关闭 MFA").click();
    await field("当前密码").fill(password);
    await field("动态码或恢复码").fill(replacement.recovery);
    await button("确认关闭").click();
    await expect(button("开启 MFA")).toBeVisible();
  } finally {
    await page.close();
    await new Promise((resolve) => app.close(resolve));
    scheduler.close();
  }
});
