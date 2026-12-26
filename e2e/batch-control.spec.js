import { expect, test } from "@playwright/test";
import { seedGameRoles } from "./helpers/gameRoles.js";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const open = "batchOpenBox";
const recruit = "batchRecruit";
const main = "role-a";
const small = "role-b";
const plan = (id, role, ...actions) => ({
  id,
  name: id,
  enabled: true,
  runType: "daily",
  runTime: "10:01",
  selectedTokens: [role],
  selectedTasks: actions,
});

function approvedPlan(id, role, ...actions) {
  return {
    ...plan(id, role, ...actions),
    approved: {
      roles: [
        {
          id: role,
          server: role === main ? "测试一区" : "测试二区",
          daily: null,
        },
      ],
      steps: actions.map((key) => [key, key === open ? [2001, 10] : 10]),
      schedule: ["UTC+8", "daily", "10:01"],
    },
  };
}

test.use({ timezoneId: "Asia/Shanghai" });
async function prepare(page, plans, query = "") {
  const records = await seedGameRoles(page, {
    scheduledTasks: JSON.stringify(plans),
    batchSettings: JSON.stringify({
      boxCount: 10,
      recruitCount: 10,
      actionDelay: 10,
    }),
    tokenGroups: JSON.stringify([
      { id: "g", name: "仅小号", tokenIds: [small], color: "#00aacc" },
    ]),
  });
  const claimed = new Set();
  await page.route("**/api/automation/workspace-claim", async (route) => {
    const { id, minute } = route.request().postDataJSON();
    const acquired = !claimed.has(id);
    claimed.add(id);
    if (id === "乙" && acquired)
      await page.waitForFunction(() => window.releaseMain);
    await route.fulfill({
      json: {
        acquired,
        key: `lastTaskExecution_${id}`,
        value: String(minute),
        revision: 1,
      },
    });
  });
  await page.clock.install({ time: new Date("2026-12-22T10:00:00+08:00") });
  await page.goto(`/admin/batch-daily-tasks${query}`);
  await button(page, "查看定时任务").waitFor();
  await page.evaluate((hold) => {
    const { $pinia } =
      document.querySelector("#app").__vue_app__.config.globalProperties;
    const store = [...$pinia._s.values()].find(
      (entry) => typeof entry.sendGetRoleInfo === "function",
    );
    window.sent = [];
    window.testClosed = [];
    store.getWebSocketStatus = () => "connected";
    store.closeWebSocketConnection = (id) => window.testClosed.push(id);
    store.sendMessage = async () => {};
    store.sendMessageWithPromise = async (id, cmd) => {
      if (cmd === "role_getroleinfo")
        return {
          role: {
            roleId: id === "role-a" ? 123 : 456,
            level: 6000,
            levelId: 8001,
          },
        };
      if (cmd === "item_openbox" || cmd === "hero_recruit")
        window.sent.push([id, cmd]);
      if (hold && id === "role-a" && cmd === "item_openbox")
        await new Promise((resolve) => {
          window.releaseMain = resolve;
        });
      return {};
    };
  }, plans.length === 2);
  return records;
}

test("同时到期的前台计划保留各自角色，用户改选不影响后续步骤", async ({
  page,
}) => {
  const records = await prepare(page, [
    approvedPlan("甲", main, open, recruit),
    approvedPlan("乙", small, open),
  ]);
  await page.clock.fastForward("01:11");
  await page.waitForFunction(() => window.sent.some(([id]) => id === "role-b"));
  const checked = page
    .locator(".token-row")
    .filter({ hasText: "测试小号" })
    .getByRole("checkbox");
  await checked.check();
  await page.evaluate(() => window.releaseMain());
  await expect
    .poll(() => page.evaluate(() => window.sent))
    .toEqual([
      [main, "item_openbox"],
      [small, "item_openbox"],
      [main, "hero_recruit"],
    ]);
  await expect(checked).toBeChecked();
  await expect
    .poll(
      () =>
        JSON.parse(records.get("xyzw:batch-receipts:v1")?.value ?? "[]").filter(
          (r) => r.status === "done",
        ).length,
    )
    .toBe(3);
  expect(await page.evaluate(() => window.testClosed)).toEqual([]);
});

test("取消编辑分组后只向原计划角色发送", async ({ page }) => {
  await prepare(page, [plan("甲", main, open)]);
  await button(page, "查看定时任务").click();
  await button(page, "编辑").click();
  const modal = page.locator(".n-modal").last();
  await button(modal, "仅小号").click();
  await button(modal, "取消").click();
  await expect(page.locator(".task-item")).toContainText("1 个");
  await button(page, "立即执行").click();
  await expect(page.locator(".n-dialog")).toContainText("测试主号");
  await expect(page.locator(".n-dialog")).not.toContainText("测试小号");
  await expect(page.locator(".n-dialog")).toContainText("木质宝箱 × 10");
  await button(page, "确认执行").click();
  await expect
    .poll(() => page.evaluate(() => window.sent))
    .toEqual([[main, "item_openbox"]]);
});

test("角色不再存在时阻止计划，不显示成功", async ({ page }) => {
  await prepare(page, [plan("甲", "removed-role", open)]);
  await button(page, "查看定时任务").click();
  await button(page, "立即执行").click();
  await expect(page.locator(".n-message")).toContainText("没有可用的Token");
  await expect(page.locator(".n-message")).not.toContainText("执行完成");
  expect(await page.evaluate(() => window.sent)).toEqual([]);
});

test("窄屏带入有效选择，取消核对不触发批量动作，离开提醒前台计划", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepare(
    page,
    [plan("甲", main, open)],
    "?roles=role-b&roles=gone&roles=role-b",
  );
  const selected = page
    .locator(".token-row")
    .filter({ hasText: "测试小号" })
    .getByRole("checkbox");
  await expect(selected).toBeChecked();
  await expect(
    page
      .locator(".token-row")
      .filter({ hasText: "测试主号" })
      .getByRole("checkbox"),
  ).not.toBeChecked();
  for (const action of [
    "开始执行",
    "任务模板",
    "查看定时任务",
    "设置",
    "导入配置",
  ]) {
    const bounds = await button(page, action).boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
  }
  await button(page, "开始执行").click();
  const scope = page.locator(".n-dialog");
  await expect(scope).toContainText("测试小号 · 测试二区");
  await expect(scope).not.toContainText("测试主号");
  await button(page, "取消").click();
  await expect(scope).toHaveCount(0);
  expect(await page.evaluate(() => window.sent)).toEqual([]);
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "今日进度" })
    .click();
  await expect(scope).toContainText("离开后本页定时任务暂停");
  await button(page, "取消").click();
  await expect(scope).toHaveCount(0);
  await expect(selected).toBeChecked();
});

test("前台计划消耗范围改变时须重新确认，不能按新参数开箱", async ({ page }) => {
  await prepare(page, [
    {
      ...plan("甲", main, open),
      approved: {
        roles: [{ id: main, server: "测试一区", daily: null }],
        steps: [[open, [2001, 20]]],
        schedule: ["UTC+8", "daily", "10:01"],
      },
    },
  ]);
  await page.clock.fastForward("01:11");
  await expect(page.locator(".n-message")).toContainText("请编辑并重新确认");
  expect(await page.evaluate(() => window.sent)).toEqual([]);
});

test("缺少确认记录的耗材计划暂停且提示重新确认，保留手动执行入口", async ({
  page,
}) => {
  await prepare(page, [plan("旧计划", main, open)]);
  await page.clock.fastForward("01:11");
  await expect(
    page.getByText("部分计划已暂停", { exact: false }),
  ).toBeVisible();
  await button(page, "查看定时任务").click();
  await expect(page.locator(".task-item")).toContainText(
    "已暂停，请编辑并重新确认北京时间及消耗",
  );
  await expect(button(page, "立即执行")).toBeEnabled();
  expect(await page.evaluate(() => window.sent)).toEqual([]);
});

test.describe("跨时区前台计划", () => {
  test.use({ timezoneId: "UTC" });
  test("设备为 UTC 时仍按已确认的北京时间启动", async ({ page }) => {
    await prepare(page, [approvedPlan("甲", main, open)]);
    await page.clock.fastForward("01:11");
    await expect
      .poll(() => page.evaluate(() => window.sent))
      .toEqual([[main, "item_openbox"]]);
  });
});
