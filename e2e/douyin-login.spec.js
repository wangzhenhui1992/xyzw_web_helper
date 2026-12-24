import { Buffer } from "node:buffer";
import { once } from "node:events";
import { expect, test } from "@playwright/test";
import { createApp } from "../automation/http.js";
import { createScheduler } from "../automation/scheduler.js";
import { g_utils } from "../src/utils/bonProtocol.js";
import { mockGameConnections, seedGameRoles } from "./helpers/gameRoles.js";

const combUser = {
  encryptCombUser: "synthetic-game-credential",
  sign: "synthetic-sign",
  timestamp: 1800000000,
};

async function game(page) {
  const reply = (data) =>
    Buffer.from(g_utils.encode({ body: g_utils.bon.encode(data) }));
  await page.route("**/login/serverlist?*", (route) =>
    route.fulfill({
      body: reply({
        roles: [
          { roleId: 732, serverId: 1001028, name: "渠道测试", power: 11 },
        ],
      }),
    }),
  );
  await page.route("**/login/authuser?*", (route) =>
    route.fulfill({
      body: reply({ token: "synthetic-only-login-token", roleId: 732 }),
    }),
  );
}

async function select(page) {
  const form = page.locator(".wx-qrcode-import");
  await expect(form).toContainText("已找到 1 个角色", { timeout: 8500 });
  await form.getByRole("button", { name: "添加", exact: true }).click();
  await expect(
    form.getByRole("checkbox", { name: /渠道测试.*同时开启后台托管/ }),
  ).not.toBeChecked();
  await expect(form).not.toContainText("synthetic");
  return form.getByRole("button", { name: "添加Token", exact: true });
}

test("抖音版微信扫码单独取码，确认才入库，切换渠道清空上次扫码", async ({
  page,
}) => {
  const records = await seedGameRoles(page, { gameTokens: "[]" });
  await game(page);
  const image = "https://open.weixin.qq.com/connect/qrcode/mock-dy-only";
  await page.route(image, (route) =>
    route.fulfill({ path: "public/icons/xiaoyugan.png" }),
  );
  const exchanges = [];
  const apps = [];
  await page.route("**/api/weixin/connect/app/qrconnect?*", (route) => {
    const params = new URL(route.request().url()).searchParams;
    apps.push([params.get("appid"), params.get("bundleid")]);
    return route.fulfill({ body: `<img class="auth_qrcode" src="${image}">` });
  });
  await page.route("**/api/weixin/connect/l/qrconnect?*", (route) =>
    route.fulfill({
      body: "window.wx_errcode=405;window.wx_redirecturl='/?code=synthetic';",
    }),
  );
  await page.route("**/api/hortor/**", (route) => {
    exchanges.push(
      new URL(route.request().url()).searchParams.get("packageName"),
    );
    return route.fulfill({
      json: { meta: { errCode: 0 }, data: { combUser } },
    });
  });
  await page.route("**/api/automation/douyin-config", (route) =>
    route.fulfill({ json: { enabled: false } }),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/tokens");
  await page.getByText("抖音版·微信扫", { exact: true }).click();
  await expect(page.getByText("强制下线账号请勾选")).toHaveCount(0);
  const get = page.getByRole("button", { name: "获取二维码", exact: true });
  await get.click();
  await expect(page.getByAltText("抖音版微信登录二维码")).toBeVisible();
  await page.getByText("抖音 App 扫码", { exact: true }).click();
  await expect(page.getByText(/本站尚未配置抖音/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "打开抖音扫码授权页" }),
  ).toHaveCount(0);
  await expect(page.locator("#qr-image")).toHaveCount(0);
  await page.getByText("抖音版·微信扫", { exact: true }).click();
  await get.click();
  const submit = await select(page);
  expect(apps).toEqual(
    Array.from({ length: 2 }).fill(["wx61f280a66c0fc304", "com.hortor.xyzw"]),
  );
  expect(exchanges).toEqual(["com.hortor.xyzw"]);
  expect(records.get("gameTokens").value).toBe("[]");
  await submit.click();
  await expect(submit).not.toBeVisible();
  const roles = JSON.parse(records.get("gameTokens").value);
  expect(roles).toHaveLength(1);
  expect(roles[0]).toMatchObject({
    roleId: 732,
    roleIndex: 1,
    server: "1001服",
    importMethod: "dyWxQrcode",
  });
  expect(records.has(`bin:${roles[0].id}`)).toBe(true);
  expect(
    await page.evaluate(() => localStorage.length + sessionStorage.length),
  ).toBe(0);
});

test("抖音 App 扫码用官方授权窗口和真实站内回调，仅在兑换游戏凭据后显示选服", async ({
  page,
  context,
}) => {
  const scheduler = createScheduler({
    key: Buffer.alloc(32, 9),
    path: ":memory:",
  });
  const exchanges = [];
  const server = createApp({
    scheduler,
    access: "test-key",
    dist: "dist",
    douyin: {
      clientKey: "test-client",
      exchangeUrl: "https://issuer.example.test/approved",
      request: async (url, options) => {
        exchanges.push(JSON.parse(options.body));
        return Response.json({ data: { combUser } });
      },
    },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    await mockGameConnections(page);
    await game(page);
    await context.route("https://open.douyin.com/**", (route) => {
      const url = new URL(route.request().url());
      const callback = new URL(url.searchParams.get("redirect_uri"));
      callback.searchParams.set("state", url.searchParams.get("state"));
      callback.searchParams.set("code", "synthetic-code");
      return route.fulfill({
        status: 302,
        headers: { location: callback.href },
      });
    });
    await page.goto(`${origin}/tokens`);
    await page.getByLabel("用户名", { exact: true }).fill("admin");
    await page.locator("input[type=password]").fill("test-key");
    await page.getByRole("button", { name: "登录", exact: true }).click();
    await page.getByText("抖音 App 扫码", { exact: true }).click();
    await page.getByRole("button", { name: "打开抖音扫码授权页" }).click();
    const submit = await select(page);
    expect(exchanges).toEqual([
      {
        client_key: "test-client",
        code: "synthetic-code",
        redirect_uri: `${origin}/api/douyin/callback`,
      },
    ]);
    expect(JSON.stringify(scheduler.workspace.read())).not.toContain(
      "synthetic-game-credential",
    );
    await submit.click();
    await expect(submit).not.toBeVisible();
    const records = scheduler.workspace.read();
    const roles = JSON.parse(records.find((r) => r.key === "gameTokens").value);
    expect(roles).toHaveLength(1);
    expect(roles[0]).toMatchObject({ roleId: 732, importMethod: "dyQrcode" });
    expect(records.some((r) => r.key === `bin:${roles[0].id}`)).toBe(true);
    expect(JSON.stringify(records)).not.toContain("synthetic-code");
    expect(scheduler.status().roles).toHaveLength(0);
  } finally {
    await page.close();
    await new Promise((resolve) => server.close(resolve));
    scheduler.close();
  }
});
