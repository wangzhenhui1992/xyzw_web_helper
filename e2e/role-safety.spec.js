import { Buffer } from "node:buffer";
import { expect, test } from "@playwright/test";
import { fixtureRoles, seedGameRoles } from "./helpers/gameRoles.js";

test("手动输入拒绝空内容，普通角色配置需预览且只新增", async ({ page }) => {
  const records = await seedGameRoles(page);
  await page.goto("/tokens");
  const button = (name) => page.getByRole("button", { name, exact: true });
  const read = () => JSON.parse(records.get("gameTokens").value);
  await button("添加角色").click();
  await button("添加Token").click();
  await expect(page.getByText("请输入角色名称", { exact: true })).toBeVisible();
  expect(read()).toHaveLength(2);
  const upload = async (tokens) =>
    page
      .locator(".token-import-modal input[type=file]")
      .first()
      .setInputFiles({
        name: "roles.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify({ tokens })),
      });
  await upload([]);
  await expect(page.getByText(/没有可导入的角色/)).toBeVisible();
  expect(read()).toHaveLength(2);
  await upload([
    { ...fixtureRoles()[0], token: "unauthorized-replacement" },
    { id: "role-c", name: "新角色", token: "synthetic-token-new" },
  ]);
  await expect(page.getByText(/跳过重复角色/)).toBeVisible();
  expect(read()).toHaveLength(2);
  // Wait until the opening scale transition stops moving the click target.
  const confirm = button("确认新增 1 个角色");
  await expect(page.getByRole("dialog").filter({ has: confirm })).toHaveCSS(
    "opacity",
    "1",
  );
  await confirm.click();
  await expect(button("同步这 1 个角色")).toBeVisible();
  expect(read().map((r) => r.id)).toEqual(["role-a", "role-b", "role-c"]);
  expect(read()[0].token).toBe(fixtureRoles()[0].token);
  expect(await page.evaluate(() => window.__testWebSockets.created)).toBe(0);
});
test("删除失败后保留角色和确认框，明确重试后才清空列表", async ({ page }) => {
  const records = await seedGameRoles(page);
  await page.goto("/tokens");
  await page.route(
    "**/api/automation/workspace-save",
    (route) => route.fulfill({ status: 503, json: { error: "暂时不可用" } }),
    { times: 1 },
  );
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("批量操作").click();
  await page.getByText("清除所有Token", { exact: true }).first().click();
  await expect(page.getByText(/托管计划、常驻和续期不受影响/)).toBeVisible();
  await button("确定清除").click();
  await expect(page.getByText(/数据库未确认清除/)).toBeVisible();
  await expect(button("切换到 测试主号")).toBeVisible();
  expect(JSON.parse(records.get("gameTokens").value)).toHaveLength(2);
  await button("确定清除").click();
  await expect(button("切换到 测试主号")).toHaveCount(0);
  expect(JSON.parse(records.get("gameTokens").value)).toEqual([]);
});
