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

test("七个角色只统计一名需介入者，展开可逐项定位、核实和查记录", async ({
  page,
}) => {
  const roles = Array.from({ length: 7 }, (_, i) => role(i));
  const [main, queued, reconnecting, checking, reward, skipped, ended] = roles;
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
  await expect(panel).toContainText("等你处理 · 1 个角色");
  const metric = page.locator(".metric").filter({ hasText: "需处理" });
  await expect(metric).toContainText(/需处理\s*1\s*个角色/);
  await button(panel, "查看全部待办").click();
  await expect(panel.getByRole("article")).toHaveCount(7);
  await expect(panel).toContainText("系统核实中");
  await expect(panel).toContainText("16:11");
  await expect(panel).toContainText("1 项可领");
  await expect(panel).toContainText("本期梦境咸将均已阵亡");
  await expect(panel).toContainText("扭蛋免费单抽");
  await expect(panel).toContainText("咸鱼大冲关");
  await expect(button(panel, "核实进度")).toHaveCount(2);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  const drawer = page.locator(".n-drawer");
  const close = async () => {
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
  };
  await button(panel, "查看角色6的咸王梦境推进详情").click();
  await expect(drawer).toContainText("本期梦境咸将均已阵亡");
  await expect(button(drawer, "推进一轮")).toHaveCount(0);
  await close();
  await button(panel, "查看角色3的咸王梦境推进详情").click();
  await expect(button(drawer, "系统核实中")).toBeDisabled();
  await expect(button(drawer, "选将并推进")).toHaveCount(0);
  await close();
  await metric.click();
  await expect(page.locator(".matrix tbody tr")).toHaveCount(1);
  const first = panel
    .locator(".step")
    .filter({ hasText: "四阵营灯神免费挑战" });
  await button(first, "查看记录").click();
  await expect(page.getByLabel("记录角色")).toHaveValue(main.id);
  await expect(page.getByLabel("记录任务")).toHaveValue(genie);
  await page
    .getByRole("button", { name: /角色进度/ })
    .first()
    .click();
  await button(panel, "查看测试主号的咸王梦境推进详情").click();
  await expect(drawer.locator(".cycles")).toContainText("咸王梦境");
  expect(sent).toEqual([]);
  await button(drawer, "核实进度").click();
  await expect(page.getByText(/已提交只读核实（咸王梦境推进）/)).toBeVisible();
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
  await expect(panel).not.toContainText("等你处理");
  await button(panel, "查看全部待办").click();
  await expect(panel).toContainText("梦境已通关");
  await expect(panel).toContainText("历史记录");
  await expect(button(panel, "核实进度")).toHaveCount(0);
  await button(page, "详情").click();
  const drawer = page.locator(".n-drawer");
  await expect(drawer.locator(".issues")).toHaveCount(0);
  await expect(drawer.getByLabel("任务动态")).toContainText("已挑战 4/10");
  await expect(drawer.getByLabel("任务动态")).toContainText("梦境已通关");
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await button(
    panel.locator(".step").filter({ hasText: "四阵营灯神免费挑战" }),
    "查看记录",
  ).click();
  await expect(page.getByLabel("记录任务")).toHaveValue(genie);
  expect(sent).toEqual([]);
});
