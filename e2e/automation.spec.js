import { Buffer } from "node:buffer";
import { once } from "node:events";
import { expect, test } from "@playwright/test";
import { createApp } from "../automation/http.js";
import { createScheduler } from "../automation/scheduler.js";
import { gameDay, goals } from "../src/tasks/plan.js";
import { seedGameRoles } from "./helpers/gameRoles.js";

test("今日进度与任务图鉴在窄屏和深色模式可用，查看不会触发游戏请求", async ({
  page,
}) => {
  await seedGameRoles(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByRole("navigation").getByRole("link")).toHaveCount(3);
  await expect(
    page.getByRole("button", { name: "测试主号 招募 —" }),
  ).toBeAttached();
  await page.getByLabel("搜索角色").fill("小号");
  await expect(page.locator(".matrix tbody tr")).toHaveCount(1);
  await page.getByRole("button", { name: "切换主题" }).click();
  await page.getByRole("button", { name: "任务图鉴" }).click();
  await page.getByLabel("搜索图鉴").fill("竞技场");
  await expect(page.getByText("每日 06:00–22:00 · 前 3 场免费")).toBeVisible();
  await page.getByLabel("搜索图鉴").fill("特惠");
  await page.locator("summary").filter({ hasText: "每日特惠" }).click();
  await expect(
    page.getByRole("cell", { name: "金砖×66、木材火把×5、进阶石×50" }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => window.__testWebSockets.created)).toBe(0);
});

test("真实后台配合模拟游戏，逐个角色授权，关闭页面后定时执行再查看与补做", async ({
  page,
  context,
}) => {
  const today = gameDay(Date.now());
  const day = Date.parse(`${today}T00:00:00+08:00`) / 1000;
  const now = () => day * 1000 + 12 * 3600000;
  const daily = {
    dailyTime: day,
    weekTime: day,
    complete: { 1: 1 },
    dailyPoint: 0,
    weekPoint: 0,
    weekReward: {},
    dailyReward: {},
  };
  const calls = [];
  const scheduler = createScheduler({
    key: Buffer.alloc(32, 11),
    path: ":memory:",
    now,
    sleep: async () => {},
    configuration: async () => ({
      raw: {
        DailyTaskConf: goals.map((g, i) => ({
          id: i + 1,
          completeCondition: g.condition,
          completeValue: g.count,
        })),
        DayLimitConf: [{ id: 1, limit: 20 }],
        WeekLimitConf: [{ id: 1, limit: 100 }],
      },
    }),
    transport: async (token) => {
      expect(token).toBe("synthetic-token-role-a");
      return {
        close() {},
        async send(cmd, params) {
          calls.push(cmd);
          if (cmd === "role_getroleinfo")
            return {
              role: {
                roleId: 9999,
                dailyTask: structuredClone(daily),
                legionId: 0,
                statistics: {},
              },
            };
          if (cmd === "system_mysharecallback") daily.complete[2] = 1;
          if (cmd === "task_claimdailypoint") {
            daily.complete[params.taskId] = -1;
            daily.dailyPoint += 5;
          }
          return {};
        },
      };
    },
  });
  const app = createApp({ scheduler, access: "demo-key", dist: "dist" });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  const url = `http://127.0.0.1:${app.address().port}/`;
  async function login(p) {
    await p.goto(url);
    await p.getByRole("button", { name: "连接后台" }).click();
    await p.locator('input[type="password"]').fill("demo-key");
    await p.getByRole("button", { name: "连接托管服务" }).click();
    await expect(p.getByRole("button", { name: "后台已连接" })).toBeVisible();
  }
  try {
    await seedGameRoles(page);
    await login(page);
    await page.evaluate(() => {
      const tokens = document
        .querySelector("#app")
        .__vue_app__.config.globalProperties.$pinia._s.get("tokens");
      tokens.updateToken("role-a", { wsUrl: null });
    });
    await page.getByText("设置托管", { exact: true }).first().click();
    await expect(page.getByText("确认授权")).toBeDisabled();
    await page.getByLabel("同意托管此角色").check();
    await page.getByText("确认授权").click();
    await expect(page.getByText("保存计划")).toBeVisible();
    await expect(page.getByLabel("授权消耗招募令")).not.toBeChecked();
    await expect(page.getByLabel("授权消耗木质宝箱")).not.toBeChecked();
    await page.locator(".n-switch").first().click();
    await page.getByText("保存计划").click();
    await expect(page.getByText("计划已保存")).toBeVisible();
    expect(scheduler.status().roles).toHaveLength(1);
    expect(scheduler.status().roles[0].plan.enabled).toBe(true);
    await page.close();
    scheduler.tick();
    await expect.poll(() => scheduler.status().roles[0].busy).toBe(false);
    expect(daily.dailyPoint).toBe(10);
    const reopened = await context.newPage();
    await login(reopened);
    await expect(
      reopened.getByRole("button", { name: "测试主号 分享 已领取" }),
    ).toBeVisible();
    await reopened
      .getByRole("button", { name: "测试主号 分享 已领取" })
      .click();
    await reopened.locator(".detail.focus").getByText("重做").click();
    await reopened.getByText("确认执行").click();
    await expect.poll(() => scheduler.status().runs.length).toBe(2);
    await expect.poll(() => scheduler.status().roles[0].busy).toBe(false);
    expect(
      calls.filter((cmd) => cmd === "system_mysharecallback"),
    ).toHaveLength(1);
    await reopened.getByText("托管计划", { exact: true }).click();
    await reopened.getByText("撤销托管").click();
    await reopened.getByText("确认撤销", { exact: true }).click();
    await expect.poll(() => scheduler.status().roles.length).toBe(0);
  } finally {
    app.close();
    scheduler.close();
  }
});
