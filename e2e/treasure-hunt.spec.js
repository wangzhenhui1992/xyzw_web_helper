import { expect, test } from "@playwright/test";
import { seedGameRoles } from "./helpers/gameRoles.js";

test("活动页换皮寻宝使用当前角色单抽一次，断线后禁止执行", async ({ page }) => {
  await seedGameRoles(page);
  await page.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1"
      ? route.continue()
      : route.abort(),
  );
  await page.goto("/admin/game-features");
  await page.evaluate(() => {
    const pinia =
      document.querySelector("#app").__vue_app__.config.globalProperties.$pinia;
    const store = [...pinia._s.values()].find(
      (entry) => typeof entry.sendGetRoleInfo === "function",
    );
    window.__treasureDraws = [];
    store.sendMessageWithPromise = async (tokenId, command, params) => {
      if (command === "activity_warorderget") {
        return { activity: { warOrderActivityInfo: { [params.actId]: {} } } };
      }
      if (command === "activity_lottery") {
        window.__treasureDraws.push({ tokenId, times: params.times });
        return { reward: [{ type: 2, value: 5 }] };
      }
      return {};
    };
  });

  await page.getByRole("button", { name: "切换到 测试主号" }).click();
  await page
    .locator(".section-tabs")
    .getByText("活动", { exact: true })
    .click();
  const card = page.locator(".status-card").filter({
    has: page.getByRole("heading", { name: "换皮寻宝", exact: true }),
  });
  const start = card.getByRole("button", { name: "一键换皮寻宝" });
  await expect(card).toContainText("测试主号");
  await start.click();
  await expect(card.getByRole("status")).toContainText(/抽奖\s*1\s*次/);
  expect(await page.evaluate(() => window.__treasureDraws)).toEqual([
    { tokenId: "role-a", times: 1 },
  ]);

  await page
    .getByRole("group", { name: "角色连接状态" })
    .getByRole("button", { name: "断开连接" })
    .click();
  await expect(card).toContainText("账号未连接");
  await expect(start).toBeDisabled();
});
