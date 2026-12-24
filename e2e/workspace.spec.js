import { Buffer } from "node:buffer";
import { once } from "node:events";
import { expect, test } from "@playwright/test";
import { createApp } from "../automation/http.js";
import { createScheduler } from "../automation/scheduler.js";
import { fixtureRoles, seedGameRoles } from "./helpers/gameRoles.js";

test("未登录不加载旧数据，数据库导入后换浏览器可用，保存失败显式重试", async ({
  page,
  browser,
}) => {
  const scheduler = createScheduler({
    path: ":memory:",
    key: Buffer.alloc(32, 23),
    transport: async () => {
      throw new Error("unexpected game request");
    },
  });
  const server = createApp({ scheduler, access: "test-owner", dist: "dist" });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = `http://127.0.0.1:${server.address().port}/admin/dashboard`;
  const second = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const read = (key) =>
    scheduler.workspace.read().find((r) => r.key === key)?.value;
  const login = async (p) => {
    await p.goto(url);
    await expect(p.getByRole("heading", { name: "账号登录" })).toBeVisible();
    await expect(p.locator(".matrix")).toHaveCount(0);
    await p.getByLabel("用户名", { exact: true }).fill("admin");
    await p.getByLabel("密码", { exact: true }).fill("test-owner");
    await p.getByRole("button", { name: "登录", exact: true }).click();
    await expect(p.getByRole("button", { name: "个人数据库" })).toBeVisible();
  };
  try {
    await page.addInitScript(() =>
      localStorage.setItem(
        "gameTokens",
        JSON.stringify([
          { id: "old", name: "不迁移的旧角色", token: "old-synthetic" },
        ]),
      ),
    );
    await login(page);
    await expect(page.getByText("不迁移的旧角色")).toHaveCount(0);
    expect(read("gameTokens")).toBeUndefined();
    const data = {
      app: "xyzw-web-helper",
      kind: "xyzw-full-backup",
      version: 1,
      localStorage: {
        gameTokens: JSON.stringify(fixtureRoles()),
        "daily-settings:role-a": '{"campEnabled":true}',
        tokenGroups: '[{"id":"g","name":"合成分组","tokenIds":["role-a"]}]',
        unrelated: "ignore",
      },
      indexedDB: {
        xyzw: {
          tokens: [
            { id: "role-a", data: { __xyzwType: "ArrayBuffer", b64: "AQID" } },
          ],
        },
      },
    };
    await page.getByRole("button", { name: "个人数据库" }).click();
    await page.getByLabel("备份文件", { exact: true }).setInputFiles({
      name: "sample.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(data)),
    });
    await expect(page.getByText(/即将合并 2 个角色/)).toBeVisible();
    expect(read("gameTokens")).toBeUndefined();
    await page.getByRole("button", { name: "确认合并到数据库" }).click();
    await expect(page.locator(".matrix tbody tr")).toHaveCount(2);
    expect(read("bin:role-a")).toContain("AQID");
    expect(read("unrelated")).toBeUndefined();
    expect(scheduler.status().roles).toHaveLength(0);
    await page.route(
      "**/api/automation/workspace-save",
      (route) => route.abort(),
      { times: 1 },
    );
    await page.getByRole("button", { name: "切换主题" }).click();
    await expect(page.getByText(/数据库未确认保存/)).toBeVisible();
    expect(read("theme")).not.toBe("dark");
    await page.getByRole("button", { name: "重试保存" }).click();
    await expect.poll(() => read("theme")).toBe("dark");
    expect(
      await page.evaluate(() =>
        JSON.parse(localStorage.gameTokens).map((role) => role.id),
      ),
    ).toEqual(["old"]);
    const other = await second.newPage();
    await login(other);
    await expect(other.locator(".matrix tbody tr")).toHaveCount(2);
    await expect(other.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(
      await other.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
    expect(
      await other.evaluate(async () => [
        localStorage.length,
        sessionStorage.length,
        (await indexedDB.databases()).length,
      ]),
    ).toEqual([0, 0, 0]);
    await other.getByRole("button", { name: "切换主题" }).click();
    await expect.poll(() => read("theme")).toBe("light");
    await page.getByRole("button", { name: "切换主题" }).click();
    await expect(page.getByRole("button", { name: "个人数据库" })).toHaveText(
      "个人数据库",
    );
    await other.getByRole("button", { name: "用户管理" }).click();
    await other.getByRole("button", { name: "退出登录" }).click();
    await expect(
      other.getByRole("heading", { name: "账号登录" }),
    ).toBeVisible();
    await expect(other.getByText("测试主号")).toHaveCount(0);
  } finally {
    await second.close();
    server.close();
    scheduler.close();
  }
});

test("旧静态站不再加载旧角色或持久化改动", async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem(
      "gameTokens",
      JSON.stringify([{ id: "old", name: "旧角色", token: "synthetic" }]),
    ),
  );
  await page.goto("/");
  await expect(page.getByText(/静态预览/)).toBeVisible();
  await expect(page.getByText("旧角色")).toHaveCount(0);
  await page.getByRole("button", { name: "切换主题" }).click();
  expect(
    await page.evaluate(() => [
      localStorage.length,
      localStorage.getItem("theme"),
      sessionStorage.length,
    ]),
  ).toEqual([1, null, 0]);
});

test("全新数据库默认打开扫码导入，未选择和确认前不保存任何账号", async ({
  page,
}) => {
  const records = await seedGameRoles(page, { gameTokens: "[]" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/tokens");
  await expect(
    page.getByRole("button", { name: "获取二维码", exact: true }),
  ).toBeVisible();
  const tab = page.getByText("BIN单角色获取", { exact: true });
  const notice = page.getByText(/确认导入后，角色和登录凭据/);
  await expect(tab).toBeInViewport();
  await expect(notice).toBeVisible();
  // Measure both elements in the same frame while the modal is opening.
  const gap = await tab
    .or(notice)
    .evaluateAll(
      ([button, text]) =>
        text.getBoundingClientRect().top -
        button.getBoundingClientRect().bottom,
    );
  expect(gap).toBeGreaterThan(0);
  expect(records.get("gameTokens").value).toBe("[]");
  expect(
    await page.evaluate(() => [localStorage.length, sessionStorage.length]),
  ).toEqual([0, 0]);
});
