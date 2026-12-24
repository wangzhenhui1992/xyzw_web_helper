import { expect, test } from "@playwright/test";
import { defaults, gameDay, goals } from "../src/tasks/plan.js";
import { seedGameRoles } from "./helpers/gameRoles.js";

test("仅选未解锁项也显示下次检查，不计入进度或待领，手动补做仅发送给已解锁角色", async ({
  page,
}) => {
  await seedGameRoles(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const now = Date.parse("2026-12-22T15:00:00+08:00");
  await page.clock.setFixedTime(new Date(now));
  const day = gameDay(now);
  const reason = "主线需到第 4001 关（当前第 3999 关）";
  const tasks = [
    "4",
    "points",
    "weekly-points",
    "collection",
    "tower",
    "tower-rewards",
    "camp-attack",
    "legacy-hangup",
  ];
  const locks = Object.fromEntries(
    [...tasks, "7", "dream"].map((id) => [id, reason]),
  );
  const box = { points: 50, tiers: [{ id: 1, limit: 20 }], unclaimed: [1] };
  const view = {
    day,
    updated: now,
    levelId: 3999,
    level: 82,
    locks,
    states: goals.map(({ condition }) => ({
      condition,
      status: locks[condition] ? "claimable" : "claimed",
    })),
    daily: box,
    weekly: box,
    dream: "已选武将",
    passes: {
      "tower-rewards": {
        status: "claimable",
        at: now,
        tower: { cleared: 35, energy: 5, pending: 1, total: 4500 },
      },
      "camp-attack": { status: "available", at: now },
      "legacy-hangup": { status: "claimable", at: now },
    },
  };
  const plan = {
    ...defaults(),
    enabled: true,
    tasks,
    spend: ["box", "recruit"],
  };
  const requests = [];
  let saved;
  await page.route("**/api/automation/*", (route) => {
    const op = route.request().url().split("/").at(-1);
    if (op.startsWith("workspace")) return route.fallback();
    if (op === "plan") saved = route.request().postDataJSON().plan;
    if (op === "run") requests.push(route.request().postDataJSON());
    if (op !== "status") return route.fulfill({ json: { ok: true } });
    return route.fulfill({
      json: {
        day,
        runs: [],
        roles: [
          {
            id: "role-a",
            name: "测试主号",
            gameId: "111",
            plan,
            locks: {},
            view,
            upcoming: {
              tower: now + 720000,
              "tower-rewards": now + 900000,
              7: now + 240000,
              4: now + 300000,
              collection: now + 180000,
              gift: now + 60000,
            },
          },
          {
            id: "role-b",
            name: "测试小号",
            gameId: "222",
            plan: {
              ...defaults(),
              enabled: true,
              tasks: ["collection", "tower"],
            },
            locks: { tower: reason },
            upcoming: { tower: now + 720000, collection: now + 1200000 },
          },
        ],
      },
    });
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const drawer = page.locator(".n-drawer");
  const close = async () => {
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
  };
  await page.goto("/");
  const rows = page.locator(".matrix tbody tr");
  await expect(page.locator(".progress-ring")).toHaveText("100%");
  await expect(page.locator(".metric").first()).toContainText(/8\s*\/ 8 项/);
  await expect(
    page.locator(".metric").filter({ hasText: "待领取" }).locator("p"),
  ).toHaveText(/0\s*项/);
  await expect(
    page.getByRole("columnheader", { name: "下次检查" }),
  ).toBeVisible();
  await expect(rows.first().locator(".schedule")).toHaveText("15:03");
  await expect(rows.first().locator(".schedule")).toHaveAttribute(
    "title",
    /珍宝阁免费礼包.*未解锁.*4001/,
  );
  await expect(rows.last().locator(".schedule")).toHaveText("15:12");
  for (const name of [
    "咸将塔",
    "咸王梦境",
    "篝火营地挑战",
    "功法探索",
    "周活跃宝箱",
  ]) {
    const cell = button(`测试主号 ${name}`);
    await expect(cell).toHaveText("未解锁");
    await expect(cell).toHaveAttribute("title", /主线需到第 4001 关/);
  }
  await button("测试主号 咸将塔").click();
  await expect(drawer).toContainText(reason);
  await expect(button("领取章节奖励")).toHaveCount(0);
  await expect(button("挑战一轮")).toHaveCount(0);
  await expect(drawer).not.toContainText("35 / 4500");
  await expect(drawer).toContainText(/挑战.*检查.*15:12/);
  await expect(drawer).toContainText(/领奖.*检查.*15:15/);
  await close();
  await button("测试主号 招募 未解锁").click();
  await expect(drawer.locator(".detail.focus")).toContainText(reason);
  await expect(drawer.locator(".detail.focus button")).toHaveCount(0);
  await expect(drawer.locator(".detail.focus")).toContainText(
    /下次检查.*15:05/,
  );
  await expect(button("只领该角色奖励")).toBeDisabled();
  await button("托管计划").click();
  await expect(
    drawer.locator("label").filter({ hasText: "珍宝阁免费礼包" }),
  ).toContainText(reason);
  await expect(
    drawer.locator("label").filter({ hasText: "珍宝阁免费礼包" }),
  ).toContainText(/下次检查.*15:03/);
  await expect(
    drawer.locator("label").filter({
      has: page.getByRole("checkbox", { name: "咸将塔挑战", exact: true }),
    }),
  ).toContainText(/下次检查.*15:12/);
  await expect(
    drawer.locator(".cost").filter({ hasText: "木质宝箱" }),
  ).toContainText(/下次检查.*15:04/);
  for (const name of [
    "珍宝阁免费礼包",
    "咸将塔挑战",
    "授权消耗木质宝箱",
    "授权消耗招募令",
  ])
    await expect(
      page.getByRole("checkbox", { name, exact: true }),
    ).toBeChecked();
  await button("保存计划").click();
  await expect(drawer).toHaveCount(0);
  expect(saved.tasks).toEqual(plan.tasks);
  expect(saved.spend).toEqual(plan.spend);
  await page.getByLabel("选择 测试主号").check();
  await expect(button("只领奖")).toBeDisabled();
  await expect(button("补做所选 (1)")).toBeDisabled();
  await button("分组操作").click();
  for (const name of ["挑战咸将塔", "挑战营地", "收残卷", "补领本周奖励"])
    await expect(button(name)).toBeDisabled();
  await expect(button("同步周任务")).toBeEnabled();
  await close();
  await page.getByLabel("选择 测试主号").uncheck();
  await button("一键补做").click();
  const included = page.locator(".n-dialog p").filter({ hasText: "将核对" });
  await expect(included).toContainText("测试小号");
  await expect(included).not.toContainText("测试主号");
  await expect(
    page.locator(".n-dialog p").filter({ hasText: "已跳过" }),
  ).toContainText("测试主号");
  await expect(page.locator(".n-dialog")).not.toContainText("小鱼干");
  await button("确认执行").click();
  await expect.poll(() => requests).toEqual([{ id: "role-b", mode: "all" }]);
  for (const name of ["未达标", "可挑战或竞猜", "待领取", "需处理"]) {
    await page.getByLabel("筛选角色").selectOption(name);
    await expect(rows).toHaveCount(0);
  }
  expect(await page.evaluate(() => window.__testWebSockets.created)).toBe(0);
});

test("本机挑战仍核对当前角色，未解锁时保留同步入口，不误用其他角色的状态", async ({
  page,
}) => {
  const now = Date.parse("2026-12-22T15:00:00+08:00");
  await page.clock.setFixedTime(new Date(now));
  const day = gameDay(now);
  const reason = "主公需达到 4001 级（当前 4000 级）";
  const record = (id, locks) => ({
    id,
    day,
    start: now,
    kind: "local",
    mode: "overview-sync",
    status: "done",
    results: {},
    view: {
      day,
      updated: now,
      states: [],
      locks,
      passes: { "camp-attack": { status: "available", at: now } },
    },
  });
  await seedGameRoles(page, {
    "xyzw:local-task-report:v1": JSON.stringify([
      record("role-a", { "camp-attack": reason }),
      record("role-b", {}),
    ]),
  });
  await page.goto("/");
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const drawer = page.locator(".n-drawer");
  await btn("测试主号 篝火营地挑战").click();
  await expect(drawer).toContainText(reason);
  await expect(btn("挑战营地")).toHaveCount(0);
  await expect(btn("同步活动")).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await btn("测试小号 篝火营地挑战").click();
  await expect(btn("挑战营地")).toBeEnabled();
  await btn("挑战营地").click();
  await expect(page.locator(".n-dialog")).toContainText("测试小号");
  await btn("取消").click();
  expect(await page.evaluate(() => window.__testWebSockets.created)).toBe(0);
});
