import { Buffer } from "node:buffer";
import { expect, test } from "@playwright/test";
import { gameDay, goals } from "../src/tasks/plan.js";
import { fixtureRoles, seedGameRoles } from "./helpers/gameRoles.js";

const button = (page, name) => page.getByRole("button", { name, exact: true });

async function manager(page) {
  const records = await seedGameRoles(page);
  const actions = [];
  await page.route("**/api/automation/*", (route) => {
    const req = route.request();
    const action = new URL(req.url()).pathname.split("/").at(-1);
    if (["workspace", "workspace-save", "status"].includes(action))
      return route.fallback();
    actions.push({ action, id: req.postDataJSON().id });
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto("/admin/game-features?manage=true");
  return { records, actions };
}

test("从角色管理勾选小号进入批量，保留选择且不自动执行", async ({ page }) => {
  const { actions } = await manager(page);
  await page
    .getByRole("checkbox", { name: "选择 测试小号 批量进入游戏" })
    .click();
  await expect(page.locator(".multi-game-selection-count")).toHaveText(
    "已选 1 个",
  );
  await button(page, "批量功能").click();
  await expect(page).toHaveURL(/\/admin\/batch-daily-tasks/);
  const selected = (name) =>
    page.locator(".token-row").filter({ hasText: name }).getByRole("checkbox");
  await expect(selected("测试小号")).toBeChecked();
  await expect(selected("测试主号")).not.toBeChecked();
  await expect(button(page, "开始执行")).toBeVisible();
  expect(actions).toEqual([]);
  expect(await page.evaluate(() => window.__testWebSockets.created)).toBe(0);
});

test("首次同步只读取本次新增角色，跳过重复项，保留未托管状态", async ({
  page,
}) => {
  const { records, actions } = await manager(page);
  const added = ["role-c", "role-d"].map((id, i) => ({
    id,
    name: `新角色${i + 1}`,
    token: `synthetic-new-role-${id}`,
  }));
  await button(page, "添加角色").click();
  await page
    .locator(".token-import-modal input[type=file]")
    .first()
    .setInputFiles({
      name: "new-roles.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({ tokens: [fixtureRoles()[0], ...added] }),
      ),
    });
  // Wait until the opening scale transition stops moving the click target.
  const confirm = button(page, "确认新增 2 个角色");
  await expect(page.getByRole("dialog").filter({ has: confirm })).toHaveCSS(
    "opacity",
    "1",
  );
  await confirm.click();
  const sync = button(page, "同步这 2 个角色");
  await expect(sync).toBeVisible();
  expect(JSON.parse(records.get("gameTokens").value)).toHaveLength(4);
  expect(actions).toEqual([]);
  expect(await page.evaluate(() => window.__testWebSockets.created)).toBe(0);

  await page.route("**/data/version.json", (route) =>
    route.fulfill({ json: { version: "mock" } }),
  );
  await page.route("**/data/mock/config.json", (route) =>
    route.fulfill({
      json: {
        DailyTaskConf: goals.map((g, i) => ({
          id: i + 1,
          completeCondition: g.condition,
          completeValue: g.count,
        })),
        DayLimitConf: [{ id: 1, limit: 20 }],
        WeekLimitConf: [{ id: 1, limit: 100 }],
      },
    }),
  );
  await page.route("**/login/manifest?*", (route) =>
    route.fulfill({ status: 503 }),
  );
  await page.evaluate((date) => {
    const dailyTime = Date.parse(`${date}T00:00:00+08:00`) / 1000;
    window.WebSocket.prototype.send = function () {
      const seq = (this.sequence = (this.sequence || 0) + 1);
      const role = {
        roleId: 100 + window.__testWebSockets.created,
        levelId: 8001,
        level: 6000,
        legionId: 0,
        statistics: {},
        dailyTask: {
          dailyTime,
          weekTime: dailyTime,
          complete: { 1: 1 },
          dailyPoint: 0,
          weekPoint: 0,
          dailyReward: {},
          weekReward: {},
        },
      };
      this.onmessage({
        data: JSON.stringify({
          cmd: "role_getroleinforesp",
          seq,
          resp: seq,
          body: { role },
        }),
      });
    };
  }, gameDay(Date.now()));
  await sync.click();
  await expect
    .poll(() => page.evaluate(() => window.__testWebSockets), {
      timeout: 22000,
    })
    .toEqual({ created: 2, closed: 2 });
  await expect
    .poll(() =>
      JSON.parse(records.get("xyzw:local-task-report:v1")?.value ?? "[]")
        .map((r) => [r.id, r.mode])
        .sort(),
    )
    .toEqual(added.map((r) => [r.id, "overview-sync"]));
  for (const role of added)
    await expect(
      page.getByLabel(`选择 ${role.name}`, { exact: true }),
    ).toBeChecked();
  for (const role of fixtureRoles())
    await expect(
      page.getByLabel(`选择 ${role.name}`, { exact: true }),
    ).not.toBeChecked();
  expect(
    actions.filter((r) => !["hold", "release"].includes(r.action)),
  ).toEqual([]);
  expect(actions.every((a) => added.some((role) => role.id === a.id))).toBe(
    true,
  );
});
