import { expect, test } from "@playwright/test";
import { defaults, gameDay } from "../src/tasks/plan.js";
import { seedGameRoles } from "./helpers/gameRoles.js";

test("手机托管计划跨页签保留草稿，版本冲突时核对变化，不恢复旧消耗", async ({
  page,
}) => {
  await seedGameRoles(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const role = {
    id: "role-a",
    gameId: "101",
    revision: "v1",
    name: "测试主号",
    plan: { ...defaults(), spend: ["box"] },
  };
  const writes = [];
  await page.route("**/api/automation/*", (route) => {
    const request = route.request();
    if (request.url().endsWith("/status"))
      return route.fulfill({
        json: { day: gameDay(Date.now()), roles: [role], runs: [] },
      });
    if (request.url().endsWith("/plan")) {
      const data = request.postDataJSON();
      writes.push(data);
      if (data.revision === "v1") {
        role.revision = "v2";
        role.plan.spend = [];
        return route.fulfill({
          status: 409,
          json: { error: "托管角色或计划已变化，请刷新并重新核对授权" },
        });
      }
      role.plan = data.plan;
      role.revision = "v3";
      return route.fulfill({ json: { ok: true } });
    }
    return route.fallback();
  });
  await page.goto("/");
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.locator(".matrix .schedule").first().click();
  const keep = page.getByRole("checkbox", { name: "全天保持在线" });
  await keep.check();
  await button("任务详情").click();
  await button("托管计划").click();
  await expect(keep).toBeChecked();
  await button("保存计划").click();
  await expect(page.locator(".plan .warning")).toContainText("关闭木质宝箱");
  await expect(keep).toBeChecked();
  await expect(button("保存计划")).toBeDisabled();
  await button("放弃旧草稿，使用最新设置").click();
  await expect(keep).not.toBeChecked();
  await expect(page.getByLabel("授权消耗木质宝箱")).not.toBeChecked();
  await keep.check();
  await button("保存计划").click();
  await expect(page.getByText("计划已保存")).toBeVisible();
  expect(writes).toMatchObject([
    { id: role.id, gameId: "101", revision: "v1" },
    {
      id: role.id,
      gameId: "101",
      revision: "v2",
      plan: { keepOnline: true, spend: [] },
    },
  ]);
  expect(role.plan.spend).toEqual([]);
});
