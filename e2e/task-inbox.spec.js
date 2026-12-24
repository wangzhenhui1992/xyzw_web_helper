import { expect, test } from "@playwright/test";
import { defaults, gameDay } from "../src/tasks/plan.js";
import { fixtureRoles, seedGameRoles } from "./helpers/gameRoles.js";

const now = Date.parse("2026-12-24T16:10:00+08:00");
const day = gameDay(now);
const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
const pending = (note) => ({ status: "deferred", note });
const dream = "dream-team";
const genie = "genie-auto";
function role(i) {
  return {
    id: i === 0 ? "role-a" : i === 1 ? "role-b" : `role-${i}`,
    name: i === 0 ? "测试主号" : `角色${i}`,
    server: "测试一区",
    gameId: String(i + 100),
    revision: `rev${i}`,
    connection: { state: "online" },
    plan: { ...defaults(true), enabled: true, tasks: [dream, genie] },
    view: { day, updated: now, states: [], passes: {} },
  };
}
function run(row, results) {
  return {
    day,
    id: row.id,
    kind: "auto",
    start: now - 20000,
    mode: "all",
    status: "partial",
    note: "有结果需要核对",
    results,
  };
}
async function inbox(page, roles, runs) {
  await seedGameRoles(page, {
    gameTokens: JSON.stringify(fixtureRoles().slice(0, roles.length)),
  });
  await page.clock.setFixedTime(new Date(now));
  await page.setViewportSize({ width: 390, height: 844 });
  const sent = [];
  await page.route("**/api/automation/*", (route) => {
    const req = route.request();
    const action = req.url().split("/").at(-1);
    if (action.startsWith("workspace")) return route.fallback();
    if (action === "status")
      return route.fulfill({ json: { roles, runs, day } });
    sent.push({ action, ...req.postDataJSON() });
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto("/");
  return { panel: page.getByRole("region", { name: "我的待办" }), sent };
}

test("七个角色只有奖励进入待办，后台复查和历史保留在角色详情，不要求逐项确认", async ({
  page,
}) => {
  const roles = Array.from({ length: 7 }, (_, i) => role(i));
  const [main, queued, reconnecting, checking, reward, skipped, ended] = roles;
  main.reviewAt = now + 120000;
  queued.busy = true;
  reconnecting.connection = { state: "waiting", retryAt: now + 30000 };
  checking.pendingChecks = {
    [dream]: {
      at: now - 20000,
      note: "梦境战斗结果待核对",
      retryAt: now + 60000,
    },
  };
  reward.view.daily = { points: 30, unclaimed: [1], tiers: [] };
  ended.view.dream = "本期已选将";
  ended.view.dreamTeam = {
    ids: [1, 2, 3, 4, 5],
    floor: 43,
    terminal: {
      cleared: false,
      reason: "本期梦境咸将均已阵亡",
      beginTime: Math.floor(now / 1000) - 3600,
      until: Date.parse("2026-12-25T00:00:00+08:00"),
    },
  };
  const runs = [
    run(main, {
      [genie]: pending("灯神战斗结果、挑战次数或通关层数不一致，已停止"),
      [dream]: pending("梦境战斗结果待核对"),
    }),
    run(checking, { [dream]: pending("梦境战斗结果待核对") }),
    run(skipped, {
      gacha: pending("免费单抽记录缺失，未抽取"),
      study: {
        status: "blocked",
        note: "第 3 题与官方题库不符，题号不匹配（配置 01），未提交答案，今日不重开",
      },
    }),
    run(ended, { [dream]: pending("梦境战斗结果待核对") }),
  ];
  const { panel, sent } = await inbox(page, roles, runs);
  await expect(panel).toContainText("可领取 · 1 个角色");
  const metric = page.locator(".metric").filter({ hasText: "需处理" });
  await expect(metric).toContainText(/需处理\s*0\s*个角色/);
  await expect(panel.getByRole("article")).toHaveCount(1);
  await expect(panel).toContainText("1 项可领");
  await expect(panel).not.toContainText(
    /等你处理|待确认|核实|后台复查|阵亡|未提交|单抽/,
  );
  await expect(button(page, "核实进度")).toHaveCount(0);
  await metric.click();
  await expect(page.locator(".matrix tbody tr")).toHaveCount(0);
  await metric.click();
  await expect(page.locator(".matrix tbody tr")).toHaveCount(7);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  const drawer = page.locator(".n-drawer");
  const close = async () => {
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
  };
  await button(page, "角色6 咸王梦境").click();
  await expect(drawer).toContainText("本期梦境咸将均已阵亡");
  await expect(button(drawer, "推进一轮")).toHaveCount(0);
  await close();
  await button(page, "角色3 咸王梦境").click();
  await expect(drawer).toContainText(/后台复查.*16:11/);
  await expect(button(drawer, "选将并推进")).toHaveCount(0);
  await close();
  const activity = drawer.getByLabel("任务动态");
  const details = (name) =>
    button(page.locator(".matrix tbody tr").filter({ hasText: name }), "详情");
  await details("角色5").click();
  await expect(activity.locator("p").first()).not.toBeVisible();
  await activity.locator("summary").click();
  await expect(activity).toContainText("扭蛋免费单抽");
  await expect(activity).toContainText("咸鱼大冲关");
  await close();
  await details(main.name).click();
  await expect(drawer).toContainText(/后台同步进度.*16:12/);
  await expect(activity.locator("p").first()).not.toBeVisible();
  await activity.locator("summary").click();
  const first = activity.locator("p").filter({ hasText: "四阵营灯神免费挑战" });
  await button(first, "查看记录").click();
  await expect(page.getByLabel("记录角色")).toHaveValue(main.id);
  await expect(page.getByLabel("记录任务")).toHaveValue(genie);
  await page
    .getByRole("button", { name: /角色进度/ })
    .first()
    .click();
  await button(page, "测试主号 咸王梦境").click();
  await expect(drawer.locator(".cycles")).toContainText("咸王梦境");
  await expect(button(drawer, "核实进度")).toHaveCount(0);
  expect(sent).toEqual([]);
  await button(drawer, "同步进度").click();
  await expect(page.getByText(/已提交只读同步（咸王梦境推进）/)).toBeVisible();
  expect(sent).toEqual([
    {
      action: "run",
      id: main.id,
      gameId: main.gameId,
      revision: main.revision,
      mode: "overview-sync",
    },
  ]);
  expect(await page.evaluate(() => window.__testWebSockets.created)).toBe(0);
});

test("旧灯神缺战前基线只展示记录，梦境通关后不再要求核实", async ({ page }) => {
  const main = role(0);
  main.view.genieReview = { at: now, [genie]: 4 };
  main.view.dream = "本期已选将";
  main.view.dreamTeam = {
    ids: [1, 2, 3, 4, 5],
    floor: 201,
    cleared: true,
    terminal: {
      cleared: true,
      reason: "梦境已通关",
      beginTime: Math.floor(now / 1000) - 3600,
      until: Date.parse("2026-12-25T00:00:00+08:00"),
    },
  };
  const { panel, sent } = await inbox(
    page,
    [main],
    [
      run(main, {
        [genie]: pending("灯神战斗结果、挑战次数或通关层数不一致，已停止"),
        [dream]: pending("梦境战斗结果待核对"),
      }),
    ],
  );
  await expect(page.locator(".matrix tbody tr")).toHaveCount(1);
  await expect(panel).toHaveCount(0);
  await expect(page.getByLabel("下一步")).toContainText(
    "当前没有需要你处理的事项",
  );
  await button(page, "详情").click();
  const drawer = page.locator(".n-drawer");
  const activity = drawer.getByLabel("任务动态");
  await activity.locator("summary").click();
  await expect(activity).toContainText("已挑战 4/10");
  await expect(activity).toContainText("梦境已通关");
  await expect(activity).toContainText("历史记录");
  await expect(button(drawer, "核实进度")).toHaveCount(0);
  await button(
    activity.locator("p").filter({ hasText: "四阵营灯神免费挑战" }),
    "查看记录",
  ).click();
  await expect(page.getByLabel("记录任务")).toHaveValue(genie);
  expect(sent).toEqual([]);
});

test("过期登录与营地配置按角色去重，重连、交还后同步及暂停状态均不催办", async ({
  page,
}) => {
  const roles = Array.from({ length: 5 }, (_, i) => role(i));
  const [main, paused, returned, renewal, other] = roles;
  main.plan.tasks.push("camp-attack");
  main.connection = {
    state: "waiting",
    reason: "登录凭据已过期",
    retryAt: now + 10000,
    failures: 0,
  };
  paused.plan.enabled = false;
  paused.reviewAt = now + 60000;
  paused.pendingChecks = {
    [dream]: { at: now - 5000, note: "缺少回执", retryAt: now + 60000 },
  };
  returned.needsSync = true;
  returned.reviewAt = now + 300000;
  renewal.connection = { ...main.connection };
  renewal.renewal = { pending: true };
  other.plan.tasks.push("camp-attack");
  const blocked = {
    status: "blocked",
    note: "出战阵容 2 为空或未解锁，请检查游戏阵容或修改托管计划",
  };
  const { panel, sent } = await inbox(page, roles, [
    run(main, {
      "camp-attack": blocked,
      [dream]: pending("梦境战斗结果待核对"),
    }),
    run(other, { "camp-attack": blocked }),
    run(paused, { 7: { status: "blocked", note: "宝箱库存数据异常，未开箱" } }),
  ]);
  await expect(panel).toContainText("等你处理 · 2 个角色");
  await button(panel, "查看全部待办").click();
  await expect(panel.getByRole("article")).toHaveCount(2);
  await expect(button(panel, "恢复登录")).toHaveCount(1);
  await expect(button(panel, "查看设置")).toHaveCount(2);
  await expect(panel).not.toContainText(/梦境|宝箱|同步/);
  const drawer = page.locator(".n-drawer");
  await button(
    page.locator(".matrix tbody tr").filter({ hasText: paused.name }),
    "详情",
  ).click();
  await expect(drawer).toContainText("托管已暂停");
  await drawer.getByLabel("任务动态").locator("summary").click();
  await expect(drawer).toContainText("缺少回执");
  await expect(drawer).not.toContainText(/后台复查|后台同步进度/);
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await button(
    page.locator(".matrix tbody tr").filter({ hasText: returned.name }),
    "详情",
  ).click();
  await expect(drawer).toContainText(/后台同步进度.*16:15/);
  await expect(drawer).not.toContainText(/请先同步|仍待确认/);
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await page.getByLabel("筛选角色").selectOption("需处理");
  await expect(page.locator(".matrix tbody tr")).toHaveCount(2);
  expect(sent).toEqual([]);
  expect(await page.evaluate(() => window.__testWebSockets.created)).toBe(0);
});
