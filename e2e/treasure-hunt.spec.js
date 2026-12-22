import { expect, test } from "@playwright/test";
import { seedGameRoles } from "./helpers/gameRoles.js";

test("换皮寻宝只补当前角色缺少的次数，已达标时重复点击不再寻宝", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-12-15T07:00:00Z"));
  await seedGameRoles(page);
  await page.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1"
      ? route.fallback()
      : route.abort(),
  );
  await page.goto("/admin/game-features");
  await page.waitForFunction(() => document.querySelector("#app")?.__vue_app__);
  await page.evaluate(() => {
    const pinia =
      document.querySelector("#app").__vue_app__.config.globalProperties.$pinia;
    const store = [...pinia._s.values()].find(
      (entry) => typeof entry.sendGetRoleInfo === "function",
    );
    window.__treasureDraws = [];
    let dailyDraws = 7;
    store.sendMessageWithPromise = async (tokenId, command, params) => {
      if (command === "activity_warorderget") {
        if (params.actId !== 2612111) return {};
        return {
          activity: {
            warOrderActivityInfo: {
              [params.actId]: {
                dailyTime: Date.now() / 1000,
                complete: { 261211105: dailyDraws },
                taskClaimed: {},
              },
            },
          },
        };
      }
      if (command === "activity_lottery") {
        window.__treasureDraws.push({ tokenId, times: params.times });
        dailyDraws += params.times;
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
  const status = card.getByRole("status");
  await expect(status).toContainText(/本次确认寻宝\s*3\s*次/, {
    timeout: 15000,
  });
  await expect(status).toContainText(/今日已完成\s*10\/10/);
  const draws = await page.evaluate(() => window.__treasureDraws);
  expect(draws.every(({ tokenId }) => tokenId === "role-a")).toBe(true);
  expect(draws.reduce((count, { times }) => count + times, 0)).toBe(3);

  await start.click();
  await expect(status).toContainText(/本次确认寻宝\s*0\s*次/, {
    timeout: 15000,
  });
  expect(await page.evaluate(() => window.__treasureDraws)).toEqual(draws);

  await page
    .getByRole("group", { name: "角色连接状态" })
    .getByRole("button", { name: "断开连接" })
    .click();
  await expect(card).toContainText("账号未连接");
  await expect(start).toBeDisabled();
});
