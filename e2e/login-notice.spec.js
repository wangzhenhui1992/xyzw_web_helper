import { expect, test } from "@playwright/test";
import { gameDay } from "../src/tasks/plan.js";
import { seedGameRoles } from "./helpers/gameRoles.js";

const lockedAt = Date.parse("2026-12-24T23:35:00+08:00");
const lockedUntil = lockedAt + 3 * 60 * 60 * 1000;
const incident = { lockedAt, lockedUntil, count: 1 };

test("空工作台保留跨日登录提醒，恢复后仍可查看，确认失败可重试", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install({ time: new Date(lockedUntil - 60000) });
  const records = await seedGameRoles(page, {
    gameTokens: "[]",
    theme: "dark",
  });
  const reads = [];
  let loginNotice = { ...incident, count: 2 };
  await page.route("**/api/automation/workspace", (route) =>
    route.fulfill({
      json: {
        user: { id: 1, username: "admin", role: "admin" },
        records: [...records.values()],
        loginNotice,
      },
    }),
  );
  await page.route("**/api/automation/status", (route) =>
    route.fulfill({
      json: { day: gameDay(lockedUntil), roles: [], runs: [], loginNotice },
    }),
  );
  await page.route("**/api/automation/login-notice-read", (route) => {
    reads.push(route.request().postDataJSON());
    if (reads.length === 1)
      return route.fulfill({ status: 500, json: { error: "服务暂时不可用" } });
    loginNotice = null;
    return route.fulfill({ json: { loginNotice } });
  });
  await page.goto("/");
  const notice = page.getByRole("region", { name: "登录安全提醒" });
  await expect(notice).toBeInViewport();
  await expect(notice).toContainText("2 条未读");
  await expect(notice).toContainText(
    "密码连续输错 3 次，系统已暂停新登录 3 小时",
  );
  await expect(notice).toContainText("最近触发 2026-12-24 23:35:00");
  await expect(notice).toContainText(
    "预计恢复 2026-12-25 02:35:00（北京时间）",
  );
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page.clock.fastForward(65000);
  await expect(notice).toContainText("已恢复 2026-12-25 02:35");
  await page.reload();
  await expect(notice).toContainText("已恢复");
  expect(reads).toEqual([]);
  const read = notice.getByRole("button", { name: "我知道了" });
  await read.click();
  await expect(notice.getByRole("alert")).toContainText("请重试");
  await read.click();
  await expect(notice).toHaveCount(0);
  expect(reads).toEqual([{ lockedAt }, { lockedAt }]);
  await page.reload();
  await expect(page.getByRole("heading", { name: "今日进度" })).toBeVisible();
  await expect(notice).toHaveCount(0);
});

test("已有会话随状态刷新收到登录提醒，其他设备确认后不再展示", async ({
  page,
}) => {
  await seedGameRoles(page);
  await page.clock.setFixedTime(new Date(lockedAt));
  let loginNotice = null;
  await page.route("**/api/automation/status", (route) =>
    route.fulfill({
      json: { day: gameDay(lockedAt), roles: [], runs: [], loginNotice },
    }),
  );
  await page.goto("/admin/dashboard");
  const notice = page.getByRole("region", { name: "登录安全提醒" });
  const refresh = page.getByRole("button", { name: "刷新状态", exact: true });
  await expect(refresh).toBeVisible();
  await expect(notice).toHaveCount(0);
  loginNotice = incident;
  await refresh.click();
  await expect(notice).toBeVisible();
  await expect(notice).not.toContainText("条未读");
  loginNotice = null;
  await refresh.click();
  await expect(notice).toHaveCount(0);
});
