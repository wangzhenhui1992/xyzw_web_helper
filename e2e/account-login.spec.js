import { Buffer } from "node:buffer";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { expect, test } from "@playwright/test";
import { createApp } from "../automation/http.js";
import { createUserSchedulers, initialDigest } from "../automation/users.js";

test.use({
  launchOptions: {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    args: [
      "--no-proxy-server",
      "--host-resolver-rules=MAP trial.test 127.0.0.1",
    ],
  },
  viewport: { width: 390, height: 844 },
});

test("白名单 HTTP 首次改密、管理员创建用户、普通用户登录后可以扫码", async ({
  page,
  context,
}) => {
  const reserve = createServer().listen(0, "127.0.0.1");
  await once(reserve, "listening");
  const { port } = reserve.address();
  await new Promise((resolve) => reserve.close(resolve));
  const origin = `http://trial.test:${port}`;
  const dir = mkdtempSync(join(tmpdir(), "accounts-ui-"));
  const schedulers = createUserSchedulers(dir, Buffer.alloc(32, 17));
  let calls = 0;
  const qrImage = "https://open.weixin.qq.com/connect/qrcode/test-qr-only";
  await page.route(qrImage, (route) =>
    route.fulfill({ path: "public/icons/xiaoyugan.png" }),
  );
  const server = createApp({
    origin,
    dist: "dist",
    schedulers,
    access: "fixture-access-only",
    forceInitialChange: true,
    bootstrap: initialDigest("first-admin-example"),
    loginRequest: async () => {
      calls++;
      return {
        status: 200,
        body: `<img class="auth_qrcode" src="${qrImage}">`,
      };
    },
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const login = async (username, password) => {
    await expect(page.getByRole("heading", { name: "账号登录" })).toBeVisible();
    await page.getByLabel("用户名", { exact: true }).fill(username);
    await page.getByLabel("密码", { exact: true }).fill(password);
    await button("登录").click();
    await expect(
      page.getByRole("heading", { name: "设置新密码" }),
    ).toBeVisible();
    await expect(button("获取二维码")).toHaveCount(0);
    for (const label of ["新密码", "确认新密码"])
      await page
        .getByLabel(label, { exact: true })
        .fill(`test-password-${username}`);
    await button("保存并登录").click();
  };
  try {
    server.listen(port, "127.0.0.1");
    await once(server, "listening");
    server.startSchedulers();
    await page.goto(`${origin}/tokens`);
    expect(await page.evaluate(() => window.isSecureContext)).toBe(false);
    await expect(page.getByText(/传输未加密/)).toBeVisible();
    await expect(page.getByText(/信任此设备/)).toHaveCount(0);
    await expect(button("获取二维码")).toHaveCount(0);
    await login("admin", "first-admin-example");
    await button("Close").click();
    await button("用户管理").click();
    await button("新建用户").click();
    await page.getByLabel("新用户名").fill("第二用户");
    await button("创建账号").click();
    const temporary = await page.locator(".temporary code").textContent();
    await expect(page.locator(".person b")).toHaveText(["admin", "第二用户"]);
    await button("退出登录").click();
    await login("第二用户", temporary);
    await expect(button("我的账号")).toBeVisible();
    await expect(button("用户管理")).toHaveCount(0);
    expect(calls).toBe(0);
    await button("获取二维码").click();
    await expect(button("刷新二维码")).toBeVisible();
    expect(calls).toBeGreaterThan(0);
    expect(
      (await context.cookies()).find((c) => c.name === "xyzw_admin"),
    ).toMatchObject({ httpOnly: true, sameSite: "Strict", expires: -1 });
  } finally {
    await page.close();
    await new Promise((resolve) => server.close(resolve));
    schedulers.close();
    rmSync(dir, { force: true, recursive: true });
  }
});
