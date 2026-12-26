import { Buffer } from "node:buffer";
import { once } from "node:events";
import { expect, test } from "@playwright/test";
import { createApp } from "../automation/http.js";
import { createScheduler } from "../automation/scheduler.js";
import { gameDay, goals } from "../src/tasks/plan.js";
import { g_utils } from "../src/utils/bonProtocol.js";
import {
  answerRoleReads,
  fixtureRoles,
  mockGameConnections,
  seedGameRoles,
} from "./helpers/gameRoles.js";

async function answerInitialRole(page) {
  await page.evaluate(() => {
    window.WebSocket.prototype.send = function () {
      this.onmessage({
        data: JSON.stringify({
          cmd: "role_getroleinforesp",
          seq: 1,
          resp: 1,
          body: { role: { roleId: 1001 } },
        }),
      });
    };
  });
}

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
                levelId: 8001,
                level: 6000,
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
    await p.getByLabel("用户名", { exact: true }).fill("admin");
    await p.locator('input[type="password"]').fill("demo-key");
    await p.getByLabel(/信任此设备/).check();
    await p.getByRole("button", { name: "登录", exact: true }).click();
    await expect(p.getByRole("button", { name: "用户管理" })).toBeVisible();
  }
  try {
    scheduler.workspace.write([
      { key: "gameTokens", value: JSON.stringify(fixtureRoles()), revision: 0 },
    ]);
    await mockGameConnections(page);
    await login(page);
    await expect(page.locator(".matrix tbody tr")).toHaveCount(2);
    expect(scheduler.status().roles).toHaveLength(0);
    await page.evaluate(() => {
      const tokens = document
        .querySelector("#app")
        .__vue_app__.config.globalProperties.$pinia._s.get("tokens");
      tokens.updateToken("role-a", { wsUrl: null });
    });
    await page.getByText("设置托管", { exact: true }).first().click();
    await expect(page.getByText("仅授权，暂不开启")).toBeDisabled();
    await page.getByLabel("同意托管此角色").check();
    await page.getByText("仅授权，暂不开启").click();
    await expect(page.getByText("保存计划")).toBeVisible();
    await expect(page.getByLabel("授权消耗招募令")).not.toBeChecked();
    await expect(page.getByLabel("授权消耗木质宝箱")).not.toBeChecked();
    await expect(page.locator('.plan input[type="time"]')).toHaveCount(0);
    await page.locator(".n-switch").first().click();
    await expect(page.locator(".plan")).toContainText("保存后排程");
    await page.getByText("保存计划").click();
    await expect(page.getByText("计划已保存")).toBeVisible();
    expect(scheduler.status().roles).toHaveLength(1);
    expect(scheduler.status().roles[0].plan.enabled).toBe(true);
    await answerInitialRole(page);
    await page.getByRole("button", { name: "全部上线" }).click();
    await page.getByRole("button", { name: "确认常驻", exact: true }).click();
    await expect
      .poll(() => scheduler.status().roles[0].plan.keepOnline)
      .toBe(true);
    await expect(page.getByText("在线 1 / 2", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => window.__testWebSockets.created)).toBe(1);
    await page.close();
    scheduler.tick();
    await expect.poll(() => scheduler.status().roles[0].busy).toBe(false);
    expect(daily.dailyPoint).toBe(10);
    const reopened = await context.newPage();
    await reopened.goto(url);
    await expect(
      reopened.getByRole("button", { name: "用户管理" }),
    ).toBeVisible();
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

test("日常、周任务和活动每角色同一行，横向定位保留选择、领奖、手动核对及图鉴", async ({
  page,
}) => {
  await seedGameRoles(page);
  const today = gameDay(Date.now());
  const selections = [];
  const plan = {
    enabled: true,
    times: ["20:30"],
    tasks: ["weekly-points", "peach"],
    spend: [],
    weekdays: [1, 5],
  };
  const view = {
    day: today,
    updated: Date.now(),
    states: [],
    passes: {
      "pass-weekly": {
        status: "checked",
        note: "本周暂无可领经验",
        at: Date.now(),
        missions: [
          {
            actId: 9,
            id: 93,
            condition: 7,
            target: 20,
            progress: 2,
            claimed: false,
            exp: 600,
          },
        ],
      },
      peach: {
        status: "claimable",
        note: "个人 30 · 俱乐部 35 分 · 待领 1",
        at: Date.now(),
      },
    },
    weekly: {
      points: 225,
      unclaimed: [2],
      tiers: [
        { id: 1, limit: 100, claimed: true },
        { id: 2, limit: 200, claimed: false },
      ],
    },
    deepSea: { unlocked: true, claimed: true },
  };
  await page.route("**/api/automation/*", (route) => {
    const op = route.request().url().split("/").at(-1);
    if (op.startsWith("workspace")) return route.fallback();
    if (op === "run") selections.push(route.request().postDataJSON());
    return route.fulfill({
      json:
        op === "status"
          ? {
              day: today,
              runs: [],
              roles: [
                {
                  id: "role-a",
                  name: "测试主号",
                  server: "测试一区",
                  gameId: "999",
                  plan,
                  view,
                },
              ],
            }
          : { ok: true },
    });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const button = (name) => page.getByRole("button", { name, exact: true });
  await expect(
    page.getByRole("group", { name: "查看进度" }).getByRole("button"),
  ).toHaveCount(2);
  const table = page.getByRole("table", { name: "角色任务进度" });
  await expect(page.getByRole("table")).toHaveCount(1);
  await expect(table.locator("tbody tr")).toHaveCount(2);
  const row = table.locator("tbody tr").filter({ hasText: "测试主号" });
  await expect(row.locator("td")).toHaveCount(31);
  for (const name of ["每日咸王", "俱乐部BOSS"])
    await expect(
      row.getByRole("button", { name: `测试主号 ${name}` }),
    ).toHaveText("未启用");
  await expect(row.getByRole("button", { name: /测试主号 招募/ })).toHaveCount(
    1,
  );
  await expect(
    row.getByRole("button", { name: "测试主号 周活跃宝箱" }),
  ).toContainText("225/500");
  await expect(
    row.getByRole("button", { name: "测试主号 蟠桃大会领奖" }),
  ).toContainText("待领");
  await page.getByLabel("选择 测试主号").check();
  const top = await page.evaluate(() => scrollY);
  await button("本周任务").click();
  expect(await page.evaluate(() => scrollY)).toBe(top);
  expect(
    await page.locator(".scroll-x").evaluate((el) => el.scrollLeft),
  ).toBeGreaterThan(200);
  await button("测试主号 通行证周任务").click();
  await expect(page.locator(".tiers")).toContainText("领 200");
  const details = page.locator(".missions");
  await expect(details.getByText("还差 18")).toBeVisible();
  await expect(details).toContainText("开启宝箱");
  await expect(details).toContainText("经验 600");
  const manual = page.getByRole("checkbox", { name: "十殿试炼", exact: true });
  await manual.check();
  const close = async () => {
    await page.keyboard.press("Escape");
    await expect(page.locator(".n-drawer")).toHaveCount(0);
  };
  await close();
  await button("测试小号 周活跃宝箱").click();
  await expect(manual).not.toBeChecked();
  await close();
  await button("分组操作").click();
  await button("同步周任务").click();
  await expect.poll(() => selections.length).toBe(1);
  await button("分组操作").click();
  await button("补领本周奖励").click();
  await button("确认执行").click();
  await expect.poll(() => selections.length).toBe(2);
  await button("切换主题").click();
  await button("限时活动").click();
  await button("测试主号 蟠桃大会领奖").click();
  await button("核对并补领").click();
  await button("确认执行").click();
  await expect.poll(() => selections.length).toBe(3);
  expect(selections).toEqual(
    ["weekly-sync", "weekly", "peach"].map((mode) => ({ id: "role-a", mode })),
  );
  await close();
  await expect(page.getByLabel("选择 测试主号")).toBeChecked();
  await button("只领奖").click();
  await expect(page.getByText(/跳过战斗、抽奖和竞猜/)).toBeVisible();
  await button("确认执行").click();
  await expect
    .poll(() => selections.at(-1))
    .toEqual({ id: "role-a", mode: "rewards" });
  await button("任务图鉴").click();
  await button("轮换周").click();
  await page.getByLabel("搜索图鉴").fill("宝箱达标周");
  const chest = page.locator("summary").filter({ hasText: "宝箱达标周" });
  await expect(chest).toContainText("待本服确认");
  await expect(chest).toContainText("轮换开放");
  await chest.click();
  await expect(page.getByText(/非保底合计/)).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await close();
  await button("测试主号 周活跃宝箱").click();
  await expect(manual).toBeChecked();
  await button("托管计划").click();
  await expect(page.getByLabel("周活跃宝箱", { exact: true })).toBeChecked();
  await expect(page.locator(".plan .weekdays")).toContainText("周一、周五");
  await expect(page.locator(".plan .weekdays input")).toHaveCount(0);
  await expect(row.locator(".schedule")).toHaveText("等待排程");
  await expect(page.getByLabel("蟠桃大会领奖", { exact: true })).toBeChecked();
  expect(await page.evaluate(() => window.__testWebSockets.created)).toBe(0);
});

test("托管按服务器给出的北京时间展示各玩法下次安排，保存旧计划保留权限及原周限制", async ({
  page,
}) => {
  await seedGameRoles(page);
  const now = Date.parse("2026-12-22T23:40:00+08:00");
  await page.clock.setFixedTime(new Date(now));
  await page.setViewportSize({ width: 390, height: 844 });
  const plan = {
    enabled: true,
    keepOnline: true,
    times: ["08:00", "20:30"],
    legacyExtra: true,
    tasks: ["2", "weekly-points", "legacy-hangup", "camp"],
    spend: ["box"],
    weekdays: [1, 5],
  };
  const upcoming = {
    "legacy-hangup": Date.parse("2026-12-23T00:05:00+08:00"),
    "weekly-points": Date.parse("2026-12-25T23:15:00+08:00"),
    2: Date.parse("2026-12-23T07:45:00+08:00"),
    7: Date.parse("2026-12-23T07:45:00+08:00"),
  };
  let current = plan;
  const saved = [];
  await page.route("**/api/automation/*", (route) => {
    const op = route.request().url().split("/").at(-1);
    if (op.startsWith("workspace")) return route.fallback();
    if (op === "plan") {
      current = route.request().postDataJSON().plan;
      saved.push(current);
    }
    return route.fulfill({
      json:
        op === "status"
          ? {
              roles: [
                {
                  id: "role-a",
                  name: "测试主号",
                  gameId: "999",
                  plan: current,
                  upcoming,
                },
                {
                  id: "role-b",
                  name: "测试小号",
                  gameId: "888",
                  plan: current,
                  upcoming: { 2: now - 60000, 7: now - 60000 },
                },
              ],
              runs: [],
            }
          : { ok: true },
    });
  });
  await page.goto("/");
  const schedule = page.locator(".matrix tbody .schedule");
  await expect(schedule.first()).toHaveText("明天 00:05");
  await expect(schedule.first()).toHaveAttribute("title", /功法探索/);
  await expect(schedule.last()).toHaveText("已到时 23:39");
  await expect(schedule.last()).toHaveAttribute("title", /分享、开箱/);
  await schedule.first().click();
  const form = page.locator(".plan");
  await expect(form.locator('input[type="time"]')).toHaveCount(0);
  await expect(
    form.locator("label").filter({ hasText: "功法探索" }),
  ).toContainText("明天 00:05");
  await expect(
    form.locator("label").filter({ hasText: "周活跃宝箱" }),
  ).toContainText("12-25 23:15");
  await expect(
    form.locator("label").filter({ hasText: "篝火营地领奖" }),
  ).toContainText("等待排程");
  await expect(form).toContainText("下次开箱 · 明天 07:45");
  await expect(form).toContainText("周一、周五");
  const save = form.getByRole("button", { name: "保存计划" });
  await save.click();
  await expect(form).toHaveCount(0);
  expect(saved[0]).toMatchObject({
    enabled: true,
    keepOnline: true,
    tasks: plan.tasks,
    weekdays: [1, 5],
    spend: ["box"],
  });
  expect(saved[0]).not.toHaveProperty("times");
  expect(saved[0]).not.toHaveProperty("legacyExtra");
  await schedule.first().click();
  await form.getByRole("button", { name: "恢复全周自动安排" }).click();
  await expect(form.locator(".weekdays")).toHaveCount(0);
  await save.click();
  await expect.poll(() => saved[1]?.weekdays).toEqual([1, 2, 3, 4, 5, 6, 7]);
});

test("功法和赛事可分角色授权，补领与挑战、选队分开确认，窄屏可查时段和剩余机会", async ({
  page,
}) => {
  await seedGameRoles(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const now = Date.parse("2026-12-22T16:20:00+08:00");
  await page.clock.setFixedTime(new Date(now));
  const day = gameDay(now);
  let plan = {
    enabled: false,
    times: ["08:00", "20:30"],
    tasks: ["camp", "legacy-hangup"],
    spend: [],
  };
  const requests = [];
  const view = {
    day,
    updated: now,
    states: [],
    passes: {
      "legacy-hangup": {
        status: "claimable",
        note: "Lv.1 · 预计 84/84 残卷",
        at: now,
        until: now + 90000000,
        production: { fullAt: now, estimated: 84, capacity: 84 },
      },
      "camp-attack": {
        status: "available",
        note: "挑战 2/10 · 胜 1/3",
        at: now,
      },
      "apex-guess": {
        status: "available",
        note: "第8期 决赛 · 已猜 0/1",
        at: now,
      },
    },
  };
  await page.route("**/api/automation/*", (route) => {
    const op = route.request().url().split("/").at(-1);
    if (op.startsWith("workspace")) return route.fallback();
    if (op === "run") requests.push(route.request().postDataJSON());
    if (op === "plan") plan = route.request().postDataJSON().plan;
    return route.fulfill({
      json:
        op === "status"
          ? {
              day,
              runs: [],
              roles: [
                {
                  id: "role-a",
                  name: "测试主号",
                  gameId: "999",
                  server: "测试一区",
                  plan,
                  view,
                },
              ],
            }
          : { ok: true },
    });
  });
  await page.goto("/");
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await btn("限时活动").click();
  await expect(btn("测试主号 功法探索")).toContainText("已满");
  await expect(btn("测试主号 篝火营地挑战")).toContainText("2/10");
  await expect(btn("测试主号 盐山竞猜")).toHaveAttribute("title", /未启用/);
  await page.getByLabel("筛选角色").selectOption("可挑战或竞猜");
  await expect(page.locator(".matrix tbody tr")).toHaveCount(1);
  await btn("测试主号 功法探索").click();
  await expect(page.locator(".cycles .schedule")).toContainText("第8期 决赛");
  await expect(page.locator(".cycles .schedule")).toContainText(
    "12-22 20:00 截止",
  );
  await expect(page.locator(".cycles")).toContainText("基础容量已满");
  await page.keyboard.press("Escape");
  await expect(page.locator(".n-drawer")).toHaveCount(0);
  await page.getByLabel("选择 测试主号").check();
  await btn("测试主号 篝火营地挑战").click();
  await btn("未启用 · 设置").click();
  const check = (name) => page.getByRole("checkbox", { name, exact: true });
  await expect(check("每 6 小时加收功法残卷")).toHaveCount(0);
  await expect(check("功法探索")).toBeChecked();
  await expect(page.locator(".plan")).toContainText(
    "每场开赛前 60 分钟和 15 分钟",
  );
  await expect(page.locator(".plan")).toContainText("10:10、15:00、21:00");
  for (const label of ["四阵营灯神免费挑战", "深海灯神免费挑战"])
    await expect(check(label)).not.toBeChecked();
  for (const label of ["篝火营地挑战", "盐山竞猜", "盐杯竞猜"]) {
    await expect(check(label)).not.toBeChecked();
    await check(label).check();
  }
  const popular = page.getByRole("radio", { name: "当前票数多的那队" });
  await expect(popular).toBeChecked();
  await expect(btn("保存计划")).toBeEnabled();
  await expect(page.locator(".plan")).toContainText("平局仅限积分赛");
  const draw = page.getByRole("radio", { name: "平局" });
  await draw.check();
  await expect(btn("保存计划")).toBeEnabled();
  await check("盐杯竞猜").uncheck();
  await check("盐杯竞猜").check();
  await expect(draw).not.toBeChecked();
  await expect(popular).toBeChecked();
  await draw.check();
  await expect(page.locator(".camp-settings")).toContainText("阵容 1");
  await btn("保存计划").click();
  await expect.poll(() => plan.tasks).toContain("apex-guess");
  expect(plan).not.toHaveProperty("times");
  expect(plan).not.toHaveProperty("legacyExtra");
  expect(plan.tasks).toContain("legacy-hangup");
  expect(plan.tasks).toContain("camp-attack");
  expect(plan.tasks).toContain("salt-cup");
  expect(plan.cupPick).toBe(2);
  expect(plan.campSettings.campFormation).toEqual(1);
  expect(requests).toEqual([]);
  await expect(btn("测试主号 盐山竞猜")).toHaveAttribute("title", /已启用/);
  for (const label of [
    "补领活动奖励",
    "挑战营地",
    "盐山竞猜",
    "盐杯竞猜",
    "收残卷",
  ]) {
    await btn("分组操作").click();
    await btn(label).click();
    if (label === "盐山竞猜")
      await expect(page.getByText(/已提交的选择不能撤回/)).toBeVisible();
    if (label === "盐杯竞猜")
      await expect(
        page.getByText(/仅在积分赛选「平局」.*淘汰赛.*跳过/),
      ).toBeVisible();
    if (label === "挑战营地")
      await expect(page.getByText(/最多 10 次或 3 胜，本机角色/)).toBeVisible();
    await btn("确认执行").click();
  }
  await expect
    .poll(() => requests)
    .toEqual(
      ["events", "camp-attack", "apex-guess", "salt-cup", "legacy-hangup"].map(
        (mode) => ({
          id: "role-a",
          mode,
        }),
      ),
    );
  await btn("切换主题").click();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => window.__testWebSockets.created)).toBe(0);
});

test("本机多号同步识别新建的连接，读取成功后逐个释放", async ({ page }) => {
  await seedGameRoles(page);
  await page.route("**/data/version.json", (route) =>
    route.fulfill({ json: { version: "mock" } }),
  );
  await page.route("**/data/mock/config.json", (route) =>
    route.fulfill({
      json: {
        DailyTaskConf: goals.map((g, i) => ({
          id: i + 1,
          completeCondition: g.condition,
          completeValue: g.count,
        })),
        DayLimitConf: [{ id: 1, limit: 20 }],
        WeekLimitConf: [{ id: 1, limit: 100 }],
      },
    }),
  );
  await page.route("**/login/manifest?*", (route) =>
    route.fulfill({ status: 503 }),
  );
  await page.goto("/");
  await page
    .getByRole("button", { name: "测试主号 招募 —" })
    .waitFor({ state: "attached" });
  await answerRoleReads(page);
  await page.getByRole("button", { name: "同步进度" }).click();
  await expect
    .poll(() => page.evaluate(() => window.__testWebSockets), {
      timeout: 22000,
    })
    .toEqual({
      created: 2,
      closed: 2,
    });
  await expect(page.getByText(/游戏连接已断开/)).toHaveCount(0);
  await expect(page.locator(".matrix .points")).toHaveCount(2);
  const gaps = await page.evaluate(() => window.readGaps);
  expect(gaps).toHaveLength(2);
  expect(Math.min(...gaps)).toBeGreaterThanOrEqual(1700);
});

test("今日进度按角色显示托管在线、重连序号和跨日冷却，不绕过等待补做", async ({
  page,
}) => {
  await seedGameRoles(page);
  const now = Date.parse("2026-12-21T23:40:00+08:00");
  await page.clock.setFixedTime(new Date(now));
  const plan = { enabled: true, times: ["08:00"], tasks: ["2"], spend: [] };
  const roles = [
    {
      id: "role-a",
      name: "测试主号",
      plan,
      connection: { state: "waiting", failures: 2, retryAt: now + 15000 },
    },
    {
      id: "role-b",
      name: "测试小号",
      plan,
      connection: {
        state: "cooldown",
        failures: 5,
        retryAt: now + 3600000,
        reason: "登录凭据已过期",
      },
    },
    { id: "role-c", name: "在线角色", plan, connection: { state: "online" } },
  ];
  const selected = [];
  await page.route("**/api/automation/*", (route) => {
    const op = route.request().url().split("/").at(-1);
    if (op.startsWith("workspace")) return route.fallback();
    if (op === "run") selected.push(route.request().postDataJSON());
    return route.fulfill({
      json: op === "status" ? { roles, runs: [] } : { ok: true },
    });
  });
  await page.goto("/");
  await expect(
    page.locator(".matrix").getByText("23:40:15 重连 · 3/5"),
  ).toBeVisible();
  await expect(
    page.locator(".matrix").getByText("5 次失败 · 明天 00:40:00 再试"),
  ).toBeVisible();
  await expect(page.locator(".matrix")).toContainText("登录凭据已过期");
  await expect(page.getByText("托管在线", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "同步进度" }).click();
  await expect
    .poll(() => selected)
    .toEqual([{ id: "role-c", mode: "overview-sync" }]);
  await page
    .locator(".matrix tbody tr")
    .filter({ hasText: "测试小号" })
    .getByRole("button", { name: "详情", exact: true })
    .click();
  await expect(page.getByText(/后台会自动重连/)).toBeVisible();
  await expect(page.getByText(/最近一次失败 · 登录凭据已过期/)).toBeVisible();
  await expect(page.getByText(/再到「托管计划」更新凭据/)).toBeVisible();
});

test("Token 列表全部上线，切换到别的角色仍会独立重连，返回进度可下线", async ({
  page,
}) => {
  await seedGameRoles(page);
  await page.clock.install();
  await page.goto("/tokens");
  await expect(page.getByText("我的Token列表 (2个)")).toBeVisible();
  await page.evaluate(() => {
    const store = document
      .querySelector("#app")
      .__vue_app__.config.globalProperties.$pinia._s.get("tokens");
    for (let i = 3; i <= 9; i++)
      store.addToken({
        id: `mock-${i}`,
        name: `模拟角色${i}`,
        server: "测试服",
        token: `synthetic-token-role-${i}`,
        wsUrl: "wss://game-test.invalid/ws",
      });
  });
  await answerInitialRole(page);
  const all = page.getByRole("button", { name: "全部上线", exact: true });
  await all.click();
  await expect(page.getByText("在线 9 / 9", { exact: true })).toBeVisible();
  await all.click();
  await page.getByRole("button", { name: "切换到 测试小号" }).click();
  await page.evaluate(() => {
    const store = document
      .querySelector("#app")
      .__vue_app__.config.globalProperties.$pinia._s.get("tokens");
    const socket = store.getWebSocketClient("role-a").socket;
    socket.readyState = WebSocket.CLOSED;
    socket.onclose(new CloseEvent("close", { code: 1006 }));
  });
  const main = page.getByRole("button", { name: "切换到 测试主号" });
  await expect(main).toContainText("等待重连");
  await page.getByRole("link", { name: /今日进度/ }).click();
  await expect(page.getByText("在线 8 / 9")).toBeVisible();
  await expect(page.locator(".matrix")).toContainText("重连 · 1/5");
  await page.clock.fastForward(15000);
  await expect(page.getByText("在线 9 / 9")).toBeVisible();
  expect(await page.evaluate(() => window.__testWebSockets.created)).toBe(10);
  await page.getByRole("button", { name: "本机下线 (9)" }).click();
  await expect(page.getByText("在线 0 / 9")).toBeVisible();
  await page.clock.fastForward(60000);
  expect(await page.evaluate(() => window.__testWebSockets.created)).toBe(10);
});

for (const lost of [false, true])
  test(
    lost
      ? "扫码托管成功但回执丢失，核对后退出导入并保留已有计划"
      : "模拟微信扫码，确认时保存全部选中角色，仅托管勾选的一个，失败后可重试",
    async ({ page }) => {
      const records = await seedGameRoles(page);
      const requests = [];
      await page.route("**/api/automation/*", (route) => {
        const op = route.request().url().split("/").at(-1);
        if (op.startsWith("workspace")) return route.fallback();
        if (op === "authorize") {
          requests.push(route.request().postDataJSON());
          if (lost)
            return route.fulfill({ status: 504, json: { error: "回执丢失" } });
          if (requests.length === 1)
            return route.fulfill({
              status: 400,
              json: { error: "核验暂时失败" },
            });
          return route.fulfill({ json: { gameId: "201", freeEnabled: true } });
        }
        return route.fulfill({
          json: {
            day: gameDay(Date.now()),
            roles:
              lost && requests.length
                ? [
                    {
                      id: requests[0].id,
                      gameId: "201",
                      name: "扫码甲",
                      plan: {
                        enabled: false,
                        keepOnline: false,
                        tasks: [],
                        spend: [],
                      },
                    },
                  ]
                : [],
            runs: [],
          },
        });
      });
      const qrImage = "https://open.weixin.qq.com/connect/qrcode/test-qr-only";
      await page.route(qrImage, (route) =>
        route.fulfill({ path: "public/icons/xiaoyugan.png" }),
      );
      await page.route("**/api/weixin/connect/app/qrconnect?*", (route) =>
        route.fulfill({
          contentType: "text/html",
          body: `<img class="auth_qrcode" src="${qrImage}">`,
        }),
      );
      await page.route("**/api/weixin/connect/l/qrconnect?*", (route) =>
        route.fulfill({
          body: "window.wx_errcode=405;window.wx_redirecturl='/?code=fakecode';",
        }),
      );
      await page.route("**/api/hortor/**", (route) =>
        route.fulfill({
          json: {
            meta: { errCode: 0 },
            data: { combUser: { uid: "fake-user", secret: "synthetic-only" } },
          },
        }),
      );
      const reply = (data) =>
        Buffer.from(g_utils.encode({ body: g_utils.bon.encode(data) }));
      await page.route("**/login/serverlist?*", (route) =>
        route.fulfill({
          body: reply({
            roles: [
              { name: "扫码甲", roleId: 201, serverId: 1027, power: 100 },
              { name: "扫码乙", roleId: 202, serverId: 1028, power: 90 },
            ],
          }),
        }),
      );
      // The two server roles have separate credentials but share a login ID.
      let issued = 0;
      await page.route("**/login/authuser?*", (route) =>
        route.fulfill({
          body: reply({
            roleToken: `synthetic-qr-only-${++issued}`,
            roleId: 71001,
          }),
        }),
      );
      await page.goto("/tokens");
      await page
        .getByRole("complementary", { name: "角色列表" })
        .getByRole("button", { name: "添加角色" })
        .click();
      await page.getByText("微信扫码获取", { exact: true }).click();
      await page
        .getByRole("button", { name: "获取二维码", exact: true })
        .click();
      const form = page.locator(".wx-qrcode-import");
      for (const label of ["扫码甲", "扫码乙"]) {
        await form
          .getByRole("row")
          .filter({ hasText: label })
          .getByRole("button", { name: "添加" })
          .click({ timeout: 7500 });
        await expect(
          form.getByRole("checkbox", {
            name: new RegExp(`${label}.*同时开启后台托管`),
          }),
        ).not.toBeChecked();
      }
      await expect(form).not.toContainText("synthetic-qr-only");
      await expect(form).toContainText(
        "按各玩法的开放时间自动做免费任务并领奖",
      );
      await form
        .getByRole("checkbox", { name: /扫码甲.*同时开启后台托管/ })
        .check();
      expect(requests).toEqual([]);
      expect(records.get("gameTokens").value).not.toContain(
        "synthetic-qr-only",
      );
      const submit = form.getByRole("button", { name: /导入并开启托管/ });
      await submit.click();
      if (lost) {
        await expect(form).not.toBeVisible();
        await expect(page.getByText(/计划已暂停/).first()).toBeVisible();
        expect(requests).toHaveLength(1);
        return;
      }
      await expect(form.getByText("核验暂时失败")).toBeVisible();
      await expect(form.locator(".role-choice")).toHaveCount(1);
      await submit.click();
      await expect(form).not.toBeVisible();
      expect(requests).toHaveLength(2);
      expect(requests[1]).toEqual(requests[0]);
      expect(requests[0]).toEqual({
        id: expect.any(String),
        name: expect.stringContaining("扫码甲"),
        roleId: 201,
        token: expect.stringContaining("synthetic-qr-only"),
        server: "1000服",
        startFree: true,
      });
      expect(JSON.parse(requests[0].token)).toMatchObject({
        roleToken: "synthetic-qr-only-1",
        roleId: 71001,
      });
      const saved = JSON.parse(records.get("gameTokens").value).filter(
        (t) => t.importMethod === "wxQrcode",
      );
      expect(saved).toMatchObject([
        { roleId: 201, serverId: 1027 },
        { roleId: 202, serverId: 1028 },
      ]);
      expect(saved.map((t) => JSON.parse(t.token).roleId)).toEqual([
        71001, 71001,
      ]);
      expect(await page.evaluate(() => localStorage.length)).toBe(0);
    },
  );

test("九个长名角色同一行显示日常、周常和活动，笔记本和手机精简模式都能看全九行", async ({
  page,
}) => {
  await seedGameRoles(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/");
  await page.locator(".matrix").waitFor();
  await page.evaluate(() => {
    const store = document
      .querySelector("#app")
      .__vue_app__.config.globalProperties.$pinia._s.get("tokens");
    for (let i = 3; i <= 9; i++)
      store.addToken({
        id: `mock-${i}`,
        name: `模拟角色长名称-${i}-64920584`,
        server: "测试服",
        token: `synthetic-token-role-${i}`,
        wsUrl: "wss://game-test.invalid/ws",
      });
  });
  const items = page.locator(".matrix tbody tr");
  await expect(items).toHaveCount(9);
  const inView = () =>
    items
      .last()
      .evaluate((row) => row.getBoundingClientRect().bottom <= innerHeight);
  await expect.poll(inView).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "只看表格" }).click();
  await expect.poll(inView).toBe(true);
  await page.getByRole("button", { name: "限时活动", exact: true }).click();
  const position = await page
    .locator(".scroll-x")
    .evaluate((el) => el.scrollLeft);
  await page.getByRole("button", { name: "功法", exact: true }).click();
  await expect(page.locator(".library details[open] summary")).toContainText(
    "功法探索",
  );
  await page.keyboard.press("Escape");
  await expect(page.locator(".n-drawer")).toHaveCount(0);
  expect(
    await page.locator(".scroll-x").evaluate((el) => el.scrollLeft),
  ).toEqual(position);
  await page.getByRole("button", { name: "展开概览" }).click();
  await expect(page.getByRole("button", { name: "全部上线" })).toBeVisible();
  expect(await page.evaluate(() => window.__testWebSockets.created)).toBe(0);
});

test("今日进度按筛选批量设置托管，续期单独授权、支持多选和关闭", async ({
  page,
}) => {
  const roles = fixtureRoles().map((r, i) => ({
    ...r,
    wsUrl: null,
    roleId: 101 + i,
    importMethod: "bin",
  }));
  const bins = Object.fromEntries(
    roles.map((r) => [
      `bin:${r.id}`,
      JSON.stringify({
        id: r.id,
        data: {
          __xyzwType: "ArrayBuffer",
          b64: Buffer.from(`demo-${r.id}`).toString("base64"),
        },
      }),
    ]),
  );
  await seedGameRoles(page, { gameTokens: JSON.stringify(roles), ...bins });
  const hosted = roles.map(({ id, roleId, name, server }) => ({
    id,
    name,
    server,
    gameId: String(roleId),
    plan: { enabled: false, keepOnline: false, tasks: ["2"], spend: [] },
    connection: { state: "paused" },
    renewal: { enabled: false },
  }));
  const calls = [];
  await page.route("**/api/automation/*", (route) => {
    const action = route.request().url().split("/").at(-1);
    if (action === "status")
      return route.fulfill({ json: { roles: hosted, runs: [] } });
    if (!["batch-plan", "renewal"].includes(action)) return route.fallback();
    const body = route.request().postDataJSON();
    const r = hosted.find((r) => r.id === body.id);
    calls.push(body);
    if (action === "batch-plan") Object.assign(r.plan, body.changes);
    else r.renewal.enabled = body.enabled;
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto("/");
  await page.getByLabel("搜索角色").fill("主号");
  await page.getByRole("button", { name: "批量设置托管" }).click();
  await expect(page.getByText("当前筛选 1 个角色")).toBeVisible();
  await page.getByLabel("批量自动执行").selectOption({ label: "开启" });
  await page.getByRole("button", { name: "核对设置 (1)" }).click();
  expect(calls).toEqual([]);
  await page.getByRole("button", { name: "确认应用 (1)" }).click();
  await expect(page.getByText(/成功 1 · 跳过 0 · 失败 0/)).toBeVisible();
  expect(calls).toEqual([
    { id: "role-a", gameId: "101", changes: { enabled: true } },
  ]);
  await page.getByRole("button", { name: "完成", exact: true }).click();
  await page.getByLabel("搜索角色").fill("");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "自动续期 (0/2)" }).click();
  await page.getByRole("button", { name: "全选可续期角色" }).click();
  await page.getByRole("button", { name: "授权续期 (2)" }).click();
  await expect(page.getByText("2 / 2 个角色已授权自动续期")).toBeVisible();
  for (const [i, r] of roles.entries()) {
    expect(calls[1 + i]).toEqual({
      id: r.id,
      gameId: String(r.roleId),
      enabled: true,
      bin: JSON.parse(bins[`bin:${r.id}`]).data.b64,
    });
  }
  await page.getByLabel("选择续期角色 测试主号").check();
  await page.getByRole("button", { name: "关闭续期 (1)" }).click();
  await expect(page.getByText("1 / 1 个角色已关闭自动续期")).toBeVisible();
  expect(calls.at(-1)).toEqual({ id: "role-a", gameId: "101", enabled: false });
  expect(await page.evaluate(() => window.__testWebSockets.created)).toBe(0);
});

test("工作台限流期间显示跨日自动恢复时间，冷却结束后提示自动消失", async ({
  page,
}) => {
  await seedGameRoles(page);
  const now = Date.parse("2026-12-21T23:58:00+08:00");
  await page.clock.setFixedTime(new Date(now));
  let cooling = true;
  await page.route("**/api/automation/status", (route) =>
    route.fulfill({
      json: {
        roles: [],
        runs: [],
        day: gameDay(now),
        ...(cooling && { cooldownUntil: now + 321000 }),
      },
    }),
  );
  await page.goto("/");
  const notice = page.getByText(/游戏请求过快，后台已暂停任务/);
  await expect(notice).toContainText("明天 00:03:21");
  await expect(notice).toContainText("无需重复提交");
  cooling = false;
  await page.getByText("刷新状态", { exact: true }).first().click();
  await expect(notice).toHaveCount(0);
});
