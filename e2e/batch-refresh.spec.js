import { expect, test } from "@playwright/test";
import { seedGameRoles } from "./helpers/gameRoles.js";

test("到期提醒保留设置弹窗，推迟后仅在任务结束并确认时刷新", async ({
  page,
}) => {
  test.slow(); // 包含一次完整的批量任务停止流程和页面重载。
  await seedGameRoles(page, {
    batchSettings: JSON.stringify({ enableRefresh: true, refreshInterval: 10 }),
  });
  await page.clock.install();
  await page.goto("/admin/batch-daily-tasks");
  await page.waitForFunction(() => document.querySelector("#app")?.__vue_app__);
  await page.evaluate(() => {
    const pinia =
      document.querySelector("#app").__vue_app__.config.globalProperties.$pinia;
    const store = [...pinia._s.values()].find(
      (entry) => typeof entry.sendGetRoleInfo === "function",
    );
    store.getWebSocketStatus = () => "connected";
    let first = true;
    store.sendMessageWithPromise = async () => {
      if (!first) return {};
      first = false;
      return new Promise((resolve) => {
        window.__finishBatchRequest = () => resolve({});
      });
    };
  });
  await page.getByRole("button", { name: "设置", exact: true }).click();
  const cancel = page
    .getByRole("dialog")
    .getByRole("button", { name: "取消", exact: true });
  await cancel.focus();
  await page.clock.fastForward("10:01");
  await expect(cancel).toBeFocused();
  await cancel.click();
  const refresh = page.getByRole("button", { name: "刷新页面", exact: true });
  await expect(refresh).toBeVisible();
  await page.getByRole("button", { name: "10 分钟后提醒" }).click();
  await expect(refresh).toBeHidden();
  await page.clock.fastForward("09:00");
  await expect(refresh).toBeHidden();

  await page.locator(".token-row").first().getByRole("checkbox").check();
  await page.getByRole("button", { name: "开始执行", exact: true }).click();
  await page.getByRole("button", { name: "确认执行", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => typeof window.__finishBatchRequest))
    .toBe("function");
  await page.clock.fastForward("11:01");
  await expect(refresh).toBeDisabled();
  await page.getByRole("button", { name: "停止", exact: true }).click();
  await page.evaluate(() => window.__finishBatchRequest());
  await expect(refresh).toBeEnabled();
  await Promise.all([page.waitForEvent("domcontentloaded"), refresh.click()]);
  await expect(page).toHaveURL(/\/admin\/batch-daily-tasks$/);
  expect(await page.evaluate(() => typeof window.__finishBatchRequest)).toBe(
    "undefined",
  );
});
