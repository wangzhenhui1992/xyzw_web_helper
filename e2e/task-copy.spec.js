import { expect, test } from "@playwright/test";
import { defaults, gameDay, goals } from "../src/tasks/plan.js";
import { seedGameRoles } from "./helpers/gameRoles.js";

test("仅复制核对过的一项托管策略，保留目标角色授权并跳过无效范围", async ({
  page,
}) => {
  await seedGameRoles(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const now = Date.now();
  const day = gameDay(now);
  const hosted = ["来源", "目标", "已完成", "未解锁", "需同步", "阵容异常"].map(
    (name, index) => ({
      id: `copy-${index}`,
      gameId: String(101 + index),
      revision: `v${index}`,
      name,
      server: "测试一区",
      plan: {
        ...defaults(true),
        enabled: index === 0,
        keepOnline: index === 0,
        tasks: index === 0 ? ["2", "3", "camp-attack"] : ["3"],
        spend: index === 0 ? ["box"] : [],
        campSettings: {
          ...defaults(true).campSettings,
          campFormation: index === 5 ? 7 : 1,
        },
      },
      connection: { state: "online" },
      view:
        index === 4
          ? null
          : {
              day,
              updated: now,
              states: goals.map(({ condition }) => ({
                condition,
                status: index === 2 ? "claimed" : "pending",
              })),
              locks: index === 3 ? { 2: "主线未达标" } : {},
              daily: { points: 0, tiers: [], unclaimed: [] },
              weekly: { points: 0, tiers: [], unclaimed: [] },
            },
    }),
  );
  const writes = [];
  await page.route("**/api/automation/*", (route) => {
    const action = route.request().url().split("/").at(-1);
    if (action === "status")
      return route.fulfill({ json: { roles: hosted, runs: [], day } });
    if (action !== "batch-plan") return route.fallback();
    writes.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto("/");
  const button = (name) => page.getByRole("button", { name, exact: true });
  await expect(page.locator(".matrix tbody")).toContainText("来源", {
    timeout: 15000,
  });
  await button("批量设置托管").click();
  const automatic = page.getByLabel("批量自动执行");
  await automatic.selectOption({ label: "开启" });
  await button("复制单项策略").click();
  await button("返回批量设置").click();
  await expect(automatic).toHaveValue("true");
  await button("复制单项策略").click();
  await page.getByLabel("来源角色").selectOption("copy-0");
  const task = page.getByLabel("复制的任务");
  const list = page.locator(".batch-hosting .list");
  await task.selectOption("camp-attack");
  await expect(list).toContainText("营地阵容无效");
  await task.selectOption("2");
  for (const reason of [
    "未托管",
    "本期已完成",
    "未解锁",
    "进度未知",
    "计划无效",
    "关闭 → 开启",
  ])
    await expect(list).toContainText(reason);
  await button("核对设置 (1)").click();
  expect(writes).toEqual([]);
  hosted[0].plan.tasks = ["3"];
  await button("确认应用 (1)").click();
  await expect(page.locator(".batch-hosting")).toContainText("成功 1");
  expect(writes).toEqual([
    { id: "copy-1", gameId: "102", revision: "v1", changes: { 2: true } },
  ]);
});
