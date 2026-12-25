import { expect, test } from "@playwright/test";
import { defaults, gameDay } from "../src/tasks/plan.js";
import { fixtureRoles, seedGameRoles } from "./helpers/gameRoles.js";

test("盐杯按票数选队可按角色保存并可单项复制，执行前说明全服票数规则", async ({
  page,
}) => {
  await seedGameRoles(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const now = Date.now();
  const day = gameDay(now);
  const roles = fixtureRoles().map(({ id, name, server }, i) => ({
    id,
    name,
    server,
    gameId: String(101 + i),
    revision: `rev${i}`,
    plan: { ...defaults(), tasks: ["2", "salt-cup"], cupPick: i + 2 },
    view: { day, updated: now, states: [], locks: {}, passes: {} },
    connection: { state: "paused" },
  }));
  const copied = [];
  const executed = [];
  await page.route("**/api/automation/*", (route) => {
    const request = route.request();
    const action = request.url().split("/").at(-1);
    if (action === "status")
      return route.fulfill({ json: { day, roles, runs: [] } });
    if (action === "plan") roles[0].plan = request.postDataJSON().plan;
    else if (action === "batch-plan") copied.push(request.postDataJSON());
    else if (action === "run") executed.push(request.postDataJSON());
    else return route.fallback();
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto("/");
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.locator(".matrix .schedule").first().click();
  await expect(page.getByRole("radio", { name: "平局" })).toBeChecked();
  await page.getByRole("radio", { name: "当前票数多的那队" }).check();
  await expect(page.locator(".plan")).toContainText(/全服票数.*跳过/);
  const options = page.locator(".cup-options");
  expect(await options.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  const positions = await options
    .locator("label")
    .evaluateAll((labels) => labels.map((label) => label.offsetTop));
  expect(positions[0]).toBeLessThan(positions[1]);
  expect(positions).toHaveLength(4);
  expect(new Set(positions.slice(1)).size).toBe(1);
  await button("保存计划").click();
  await expect(page.locator(".plan")).toHaveCount(0);
  expect(roles.map((role) => role.plan.cupPick)).toEqual(["popular", 3]);
  await button("限时活动").click();
  await button("测试主号 盐杯竞猜").click();
  await expect(page.locator(".cycles")).toContainText(
    "已选策略 · 当前票数多的那队",
  );
  await page.keyboard.press("Escape");
  await expect(page.locator(".n-drawer")).toHaveCount(0);
  await button("分组操作").click();
  await button("盐杯竞猜").click();
  const dialog = page.getByRole("dialog").filter({ has: button("确认执行") });
  await expect(dialog).toContainText(
    /测试主号.*当前票数多的那队.*全服票数.*跳过/,
  );
  await expect(dialog).toContainText(/测试小号.*客胜/);
  await expect(dialog).toHaveCSS("opacity", "1");
  await button("取消").click();
  await expect(dialog).toHaveCount(0);
  await button("批量设置托管").click();
  await expect(page.getByLabel("批量盐杯竞猜")).toHaveValue("");
  await page
    .getByLabel("批量盐杯竞猜")
    .selectOption({ label: "当前票数多的那队" });
  await expect(page.getByLabel("批量盐杯竞猜")).toHaveValue("popular");
  await button("复制单项策略").click();
  await page.getByLabel("来源角色").selectOption("role-a");
  await page.getByLabel("复制的任务").selectOption("salt-cup");
  await expect(page.locator(".batch-hosting .list")).toContainText(
    "客胜 → 当前票数多的那队",
  );
  await button("核对设置 (1)").click();
  expect(copied).toEqual([]);
  await button("确认应用 (1)").click();
  await expect
    .poll(() => copied)
    .toEqual([
      {
        id: "role-b",
        gameId: "102",
        revision: "rev1",
        changes: { "salt-cup": "popular" },
      },
    ]);
  expect(executed).toEqual([]);
  expect(await page.evaluate(() => window.__testWebSockets.created)).toBe(0);
});
