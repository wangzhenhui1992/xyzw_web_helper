import { expect, test } from "@playwright/test";
import {
  costs,
  defaults,
  gameDay,
  options,
  participation,
} from "../src/tasks/plan.js";
import { seedGameRoles } from "./helpers/gameRoles.js";

const now = Date.parse("2026-12-22T15:00:00+08:00");
const day = gameDay(now);
async function dashboard(page, role, runs = []) {
  await seedGameRoles(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date(now));
  await page.route("**/api/automation/*", (route) => {
    const op = route.request().url().split("/").at(-1);
    if (op.startsWith("workspace")) return route.fallback();
    if (op === "plan") role.plan = route.request().postDataJSON().plan;
    return route.fulfill({
      json:
        op === "status"
          ? {
              day,
              roles: [
                { id: "role-a", name: "测试主号", gameId: "999", ...role },
              ],
              runs: runs.map((r) => ({
                day,
                id: "role-a",
                kind: "auto",
                ...r,
              })),
            }
          : { ok: true },
    });
  });
  await page.goto("/");
}
test("按项目保留失败与未确认记录，无关同步不改核对时间，过期任务不计待领", async ({
  page,
}) => {
  const view = {
    day,
    updated: now,
    states: [],
    passes: {
      "pass-weekly": {
        at: now - 3600000,
        status: "checked",
        note: "本周已核对",
      },
      "weird-tower-free": {
        at: now - 3600000,
        until: now,
        status: "claimable",
        note: "旧活动奖励",
      },
      "tower-rewards": {
        at: now - 3600000,
        status: "running",
        note: "执行中",
        tower: { cleared: 100, energy: 2, total: 4500, pending: 0 },
      },
    },
  };
  const runs = [
    { start: now, mode: "sync", status: "done", results: {}, note: "已同步" },
    {
      start: now - 60000,
      mode: "mail",
      status: "failed",
      results: {},
      note: "读取邮件失败",
    },
    {
      start: now - 3600000,
      mode: "tower",
      status: "failed",
      results: { tower: { status: "running", note: "执行中" } },
      note: "服务重启，请重新同步",
    },
    {
      start: now - 7200000,
      mode: "all",
      status: "partial",
      results: { gift: { status: "sent", note: "免费特惠待核验" } },
      note: "部分项目待确认",
    },
  ];
  await dashboard(page, { plan: defaults(), view }, runs);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const drawer = page.locator(".n-drawer");
  const close = async () => {
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
  };
  await page.getByLabel("筛选角色").selectOption("需处理");
  await expect(page.locator(".matrix tbody tr")).toHaveCount(0);
  await page.getByLabel("筛选角色").selectOption("全部状态");
  await expect(button("测试主号 怪异寻宝")).toHaveText("—");
  await expect(button("测试主号 咸将塔")).toHaveAttribute("title", /暂未确认/);
  await button("测试主号 通行证周任务").click();
  await expect(drawer).toContainText("上次核对 12-22 14:00");
  await expect(drawer).not.toContainText("读取邮件失败");
  await close();
  await button("详情").first().click();
  const activity = drawer.getByLabel("任务动态");
  await activity.locator("summary").click();
  await expect(activity).toContainText("读取邮件失败");
  await expect(activity).toContainText("免费特惠待核验");
  await expect(drawer).not.toContainText("执行中");
  await close();
  view.passes["tower-rewards"].status = "checked";
  runs.unshift({
    start: now + 1,
    mode: "all",
    status: "done",
    results: {
      gift: { status: "completed" },
      mail: { status: "checked" },
      tower: { status: "completed" },
    },
  });
  await page.reload();
  await expect(page.locator(".matrix tbody tr")).toHaveCount(2);
  await button("详情").first().click();
  await expect(activity).toHaveCount(0);
  await close();
  await page.getByLabel("筛选角色").selectOption("需处理");
  await expect(page.locator(".matrix tbody tr")).toHaveCount(0);
});

test("计划逐项展示授权，开箱范围互斥，黑市单独同意，补做说明消耗而只领奖不含消耗", async ({
  page,
}) => {
  const role = {
    plan: { ...defaults(), enabled: true, spend: ["box"] },
    upcoming: { 7: now + 60000, 12: now + 120000 },
  };
  await dashboard(page, role);
  const form = page.locator(".plan");
  const button = (name) => page.getByRole("button", { name, exact: true });
  const check = (name) => form.getByRole("checkbox", { name, exact: true });
  const spend = (id) => check(`授权消耗${costs.find((c) => c.id === id).name}`);
  await page.locator(".matrix tbody tr").first().locator(".schedule").click();
  for (const t of options) {
    await expect(check(t.name)).toHaveCount(1);
    if (participation.includes(t.id))
      await expect(check(t.name)).not.toBeChecked();
  }
  await expect(spend("box")).toBeChecked();
  await expect(spend("box-all")).not.toBeChecked();
  await expect(form.getByLabel(/授权消耗黑市/)).toHaveCount(1);
  await expect(spend("market")).not.toBeChecked();
  await spend("box-all").check();
  await expect(spend("box")).not.toBeChecked();
  await spend("box").check();
  await expect(spend("box-all")).not.toBeChecked();
  await spend("box-all").check();
  await spend("market").check();
  await expect(spend("box-all")).toBeChecked();
  await button("保存计划").click();
  await expect(form).toHaveCount(0);
  expect(role.plan.spend).toEqual(["box-all", "market"]);
  await page.getByLabel("选择 测试主号").check();
  await button("补做所选 (1)").click();
  const dialog = page.locator(".n-dialog");
  await expect(dialog).toContainText(/木质.*青铜.*黄金.*铂金.*钻石/);
  await expect(
    dialog.locator("p").filter({ hasText: "顺序开箱" }),
  ).toContainText(/3.*10/);
  await expect(dialog).toContainText(/黑市首格.*青铜宝箱 ×2.*400/);
  await expect(dialog).not.toContainText("2500");
  await expect(dialog).not.toContainText("不使用库存道具");
  await button("取消").click();
  await expect(dialog).toHaveCount(0);
  await button("只领奖").click();
  await expect(dialog).toContainText("不消耗金砖或库存道具");
  await expect(dialog).not.toContainText(/黑市|钻石/);
  await button("取消").click();
  await expect(dialog).toHaveCount(0);
  for (const [goal, approved, excluded] of [
    ["开箱", /黄金.*钻石/, /黑市/],
    ["黑市", /首格.*青铜宝箱 ×2.*400/, /钻石/],
  ]) {
    await button(`测试主号 ${goal} —`).click();
    await page.locator(".detail.focus").getByText("重做").click();
    await expect(dialog).toContainText(approved);
    await expect(dialog).not.toContainText(excluded);
    await button("取消").click();
    await expect(dialog).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.locator(".n-drawer")).toHaveCount(0);
  }
});

test("旧黑市第 1 件授权沿用首格商品，补做只提示一次，保存时统一选项", async ({
  page,
}) => {
  const role = {
    plan: { ...defaults(), enabled: true, spend: ["market-first"] },
  };
  await dashboard(page, role);
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.getByLabel("选择 测试主号").check();
  await button("补做所选 (1)").click();
  const market = page.locator(".n-dialog p").filter({ hasText: "黑市首格" });
  await expect(market).toHaveCount(1);
  await expect(market).toContainText(/青铜宝箱 ×2.*400/);
  await button("取消").click();
  await expect(page.locator(".n-dialog")).toHaveCount(0);
  await page.locator(".matrix tbody tr").first().locator(".schedule").click();
  const form = page.locator(".plan");
  await expect(form.getByLabel(/授权消耗黑市/)).toHaveCount(1);
  await expect(form.getByLabel("授权消耗黑市首格 · 青铜宝箱 ×2")).toBeChecked();
  expect(role.plan.spend).toEqual(["market-first"]);
  await button("保存计划").click();
  await expect(form).toHaveCount(0);
  expect(role.plan.spend).toEqual(["market"]);
});

test("详情分开需处理和待确认，旧礼包不再告警，查看黑市设置不会替玩家改变授权", async ({
  page,
}) => {
  const role = {
    plan: { ...defaults(), enabled: true, spend: ["market"] },
    view: { day, updated: now, states: [], passes: {} },
  };
  const runs = [
    {
      start: now - 1000,
      mode: "all",
      status: "partial",
      note: "部分项目待确认",
      results: {
        12: {
          status: "blocked",
          note: "黑市折扣无效，未购买",
        },
        mail: { status: "sent", note: "请求已返回，到账待核对" },
        "free-fish": {
          status: "deferred",
          note: "未确认普通鱼竿库存为零，为避免消耗已暂停",
        },
      },
    },
    {
      start: now - 4000,
      mode: "all",
      status: "failed",
      results: {},
      note: "操作过快，稍后再试（200400）",
    },
    {
      start: now - 8000,
      mode: "all",
      status: "partial",
      results: {
        gift: { status: "deferred", note: "游戏拒绝请求（1000020）" },
      },
      note: "部分项目待确认",
    },
  ];
  await dashboard(page, role, runs);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const drawer = page.locator(".n-drawer");
  await page.getByLabel("筛选角色").selectOption("需处理");
  await button("详情").click();
  await expect(drawer.getByLabel("任务动态")).toHaveCount(0);
  await expect(drawer).not.toContainText("游戏邮箱");
  await expect(drawer.locator(".review-actions p")).toHaveCount(1);
  await expect(drawer.locator(".review-actions")).toContainText("未购买");
  await expect(drawer).not.toContainText("200400");
  await button("查看黑市设置").click();
  await expect(drawer.getByText("道具和金砖 · 每日上限")).toBeInViewport();
  await expect(
    drawer.getByLabel("授权消耗黑市首格 · 青铜宝箱 ×2"),
  ).toBeChecked();
  await expect(drawer).not.toContainText("改选");
  expect(role.plan.spend).toEqual(["market"]);
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await button("执行记录").click();
  const logs = page.locator(".log");
  await expect(logs.first().locator("summary")).toContainText("1 项需处理");
  await expect(logs.first().locator("summary")).not.toContainText("待确认");
  await expect(logs.nth(1)).toContainText("200400");
  await expect(logs.last().locator("summary")).toContainText("本轮核对结束");
  await logs.last().locator("summary").click();
  await expect(logs.last()).toContainText("今日已领奖（1000020）");
  runs.splice(0, 2);
  await page.reload();
  await page.getByLabel("筛选角色").selectOption("需处理");
  await expect(page.locator(".matrix tbody tr")).toHaveCount(0);
});

test("日常两项 BOSS 在同一行展示，可查看场次和单独挑战，篝火可定位到阵容设置", async ({
  page,
}) => {
  const camp = {
    status: "blocked",
    note: "挑战 1/10 · 出战阵容 2 为空或未解锁，请检查游戏阵容或修改托管计划",
    at: now - 1000,
  };
  const role = {
    plan: {
      ...defaults(true),
      enabled: true,
      tasks: ["14", "daily-boss", "club-boss", "camp-attack"],
    },
    view: {
      day,
      updated: now,
      states: [],
      clubBoss: 2,
      passes: { "camp-attack": camp },
    },
    upcoming: { "daily-boss": now + 60000 },
  };
  const runs = [
    {
      start: now - 1000,
      mode: "all",
      status: "partial",
      results: {
        "daily-boss": {
          status: "deferred",
          battles: 1,
          note: "战斗回执未确认",
        },
        "camp-attack": camp,
      },
    },
  ];
  await dashboard(page, role, runs);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const drawer = page.locator(".n-drawer");
  const close = async () => {
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
  };
  const row = page.locator(".matrix tbody tr").first();
  for (const name of ["每日咸王", "俱乐部BOSS"]) {
    await expect(button(name)).toBeVisible();
    await expect(
      row.getByRole("button", { name: `测试主号 ${name}` }),
    ).toHaveCount(1);
  }
  await expect(button("测试主号 每日咸王")).toHaveText("1/3");
  await expect(button("测试主号 俱乐部BOSS")).toHaveText("2/2");
  await button("测试主号 每日咸王").click();
  await expect(drawer).toContainText(/已核实 1\/3 场.*战斗回执未确认/);
  await expect(drawer).toContainText("15:01");
  await expect(drawer).not.toContainText("活动赛程");
  await expect(button("同步进度").and(drawer.locator("button"))).toBeVisible();
  await button("挑战咸王").click();
  await expect(page.locator(".n-dialog")).toContainText(
    /09:30、15:30、21:30.*每天最多尝试 3 场/,
  );
  await button("取消").click();
  await expect(page.locator(".n-dialog")).toHaveCount(0);
  await close();
  await button("测试主号 俱乐部BOSS").click();
  await expect(drawer).toContainText("免费挑战 2/2 场");
  await expect(button("挑战俱乐部BOSS")).toHaveCount(0);
  await close();
  await expect(button("测试主号 篝火营地挑战")).toHaveText("需处理");
  await button("测试主号 篝火营地挑战").click();
  await expect(drawer).toContainText("出战阵容 2 为空或未解锁");
  await button("设置营地阵容").click();
  await expect(
    drawer.getByRole("checkbox", { name: "篝火营地挑战" }),
  ).toBeChecked();
  await expect(
    drawer.locator("label").filter({
      has: page.getByRole("checkbox", { name: "盐罐", exact: true }),
    }),
  ).toContainText(/自动启动.*持续收罐需单独开启/);
});
