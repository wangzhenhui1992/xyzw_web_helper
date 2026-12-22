import { expect, test } from "@playwright/test";
import { gameDay } from "../src/tasks/plan.js";
import { seedGameRoles } from "./helpers/gameRoles.js";

test("双塔在同一行，普通塔挑战单独授权，变异塔仅领奖，手动和批量确认都提示鱼干，领奖与挑战独立", async ({
  page,
}) => {
  await seedGameRoles(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const now = Date.parse("2026-12-25T15:00:00+08:00");
  await page.clock.setFixedTime(new Date(now));
  const day = gameDay(now);
  const requests = [];
  let plan = {
    enabled: true,
    keepOnline: true,
    tasks: ["tower-rewards", "evo-tower-rewards", "weird-tower-tasks"],
    spend: [],
  };
  const view = {
    day,
    updated: now,
    states: [],
    passes: {
      "tower-rewards": {
        status: "claimable",
        note: "本期进度已核对",
        at: now,
        tower: { cleared: 270, energy: 4, pending: 1, total: 4500 },
      },
      "evo-tower-rewards": {
        status: "checked",
        note: "已核对",
        at: now,
        until: now + 3600000,
        tower: { cleared: 120, energy: 3, pending: 0, total: 400 },
      },
      "weird-tower-tasks": { status: "claimable", note: "可领 1 项", at: now },
    },
  };
  await page.route("**/api/automation/*", (route) => {
    const op = route.request().url().split("/").at(-1);
    if (op.startsWith("workspace")) return route.fallback();
    if (op === "plan") plan = route.request().postDataJSON().plan;
    if (op === "run") requests.push(route.request().postDataJSON());
    if (op !== "status") return route.fulfill({ json: { ok: true } });
    const upcoming = Object.fromEntries(
      plan.tasks.map((task) => [
        task,
        now + (task === "tower" ? 10 : 20) * 60000,
      ]),
    );
    return route.fulfill({
      json: {
        day,
        runs: [],
        roles: [
          {
            id: "role-a",
            name: "测试主号",
            gameId: "999",
            plan,
            upcoming,
            view,
          },
        ],
      },
    });
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const check = (name) => page.getByRole("checkbox", { name, exact: true });
  const drawer = page.locator(".n-drawer");
  const close = async () => {
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
  };
  await page.goto("/");
  const normal = button("测试主号 咸将塔");
  const evo = button("测试主号 变异咸将塔");
  await expect(normal).toHaveText("270层");
  await expect(normal).toHaveAttribute("title", /小鱼干 4/);
  await expect(evo).toHaveText("120层");
  await expect(evo).toHaveAttribute("title", /怪异鱼干 3/);
  await expect(button("测试主号 怪异塔任务")).toHaveText("待领");
  await button("测试小号 咸将塔").click();
  await expect(button("挑战一次")).toHaveCount(0);
  await expect(button("领取章节奖励")).toBeVisible();
  await close();
  await normal.click();
  await expect(drawer).toContainText("270 / 4500 层");
  await expect(drawer).toContainText("待领 1 章");
  await button("领取章节奖励").click();
  await button("确认执行").click();
  await expect
    .poll(() => requests)
    .toEqual([{ id: "role-a", mode: "tower-rewards" }]);
  await button("设置挑战").click();
  await expect(check("咸将塔挑战")).not.toBeChecked();
  await expect(check("变异咸将塔挑战")).toHaveCount(0);
  await check("咸将塔挑战").check();
  await button("保存计划").click();
  await expect(drawer).toHaveCount(0);
  expect(plan.tasks).toContain("tower");
  expect(plan.tasks).not.toContain("evo-tower");
  expect(plan.tasks).toContain("tower-rewards");
  expect(plan.tasks).toContain("evo-tower-rewards");
  expect(plan.spend).toEqual([]);
  await normal.click();
  await expect(drawer).toContainText(/下次挑战.*15:10/);
  await button("挑战一次").click();
  await expect(page.locator(".n-dialog")).toContainText("小鱼干");
  await expect(page.locator(".n-dialog")).not.toContainText("不使用库存道具");
  await button("确认执行").click();
  await expect
    .poll(() => requests.at(-1))
    .toEqual({ id: "role-a", mode: "tower" });
  await close();
  await evo.click();
  await expect(drawer).toContainText("请在游戏内挑战");
  await expect(button("设置挑战")).toHaveCount(0);
  await expect(button("挑战一次")).toHaveCount(0);
  await button("领取章节奖励").click();
  await button("确认执行").click();
  await expect
    .poll(() => requests.at(-1))
    .toEqual({ id: "role-a", mode: "evo-tower-rewards" });
  await close();
  await check("选择 测试主号").check();
  await button("补做所选 (1)").click();
  await expect(page.locator(".n-dialog")).toContainText("小鱼干");
  await expect(page.locator(".n-dialog")).not.toContainText("怪异鱼干");
  await button("取消").click();
  await expect(page.locator(".n-dialog")).toHaveCount(0);
  await button("只领奖").click();
  await expect(page.locator(".n-dialog")).toContainText("跳过战斗");
  await button("确认执行").click();
  await expect
    .poll(() => requests.at(-1))
    .toEqual({ id: "role-a", mode: "rewards" });
  expect(requests.map((r) => r.mode)).toEqual([
    "tower-rewards",
    "tower",
    "evo-tower-rewards",
    "rewards",
  ]);
  expect(await page.evaluate(() => window.__testWebSockets.created)).toBe(0);
});
