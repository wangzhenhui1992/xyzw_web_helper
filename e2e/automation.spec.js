import { Buffer } from "node:buffer";
import { once } from "node:events";
import { expect, test } from "@playwright/test";
import { createApp } from "../automation/http.js";
import { createScheduler } from "../automation/scheduler.js";
import { gameDay, goals } from "../src/tasks/plan.js";
import { seedGameRoles } from "./helpers/gameRoles.js";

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
    await answerInitialRole(page);
    await page.getByRole("button", { name: "全部上线" }).click();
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

test("周任务按角色勾选补领和保存本周手动核对，活动页按轮换周和奖励筛选", async ({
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
  await page.addInitScript(() =>
    sessionStorage.setItem("xyzw-admin-session", "connected"),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const button = (name) => page.getByRole("button", { name, exact: true });
  await expect(
    page.getByRole("group", { name: "查看进度" }).getByRole("button"),
  ).toHaveCount(2);
  await expect(button("测试主号 查看本周进度")).toContainText("225 / 500");
  await expect(button("测试主号 查看活动进度")).toContainText("1 待领");
  await button("测试主号 查看本周进度").click();
  await expect(page.getByRole("table", { name: "本周任务进度" })).toBeVisible();
  await expect(button("测试主号 周活跃")).toContainText("225 分");
  await expect(button("测试主号 周活跃")).toContainText("领 200");
  const details = page
    .locator("details")
    .filter({ hasText: "测试主号 · 周任务明细" });
  await details.locator("summary").click();
  await expect(details.getByText("还差 18")).toBeVisible();
  await expect(details).toContainText("开启宝箱");
  await expect(details).toContainText("经验 600");
  await page.getByLabel("选择 测试主号").check();
  await button("同步周任务").click();
  await expect.poll(() => selections.length).toBe(1);
  await button("补领所选 (1)").click();
  await button("确认执行").click();
  await expect.poll(() => selections.length).toBe(2);
  const manual = page.getByRole("checkbox", { name: "十殿试炼", exact: true });
  await manual.check();
  await page.getByLabel("手动核对角色").selectOption("role-b");
  await expect(manual).not.toBeChecked();
  await page.getByLabel("手动核对角色").selectOption("role-a");
  await expect(manual).toBeChecked();
  await button("切换主题").click();
  await button("限时活动").click();
  await button("测试主号 蟠桃大会领奖").click();
  await button("确认执行").click();
  await expect.poll(() => selections.length).toBe(3);
  expect(selections).toEqual(
    ["weekly-sync", "weekly", "peach"].map((mode) => ({ id: "role-a", mode })),
  );
  await expect(page.getByLabel("活动勾选 测试主号")).toBeChecked();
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
  await expect(button("本周任务")).toHaveAttribute("aria-expanded", "true");
  await expect(manual).toBeChecked();
  await page.getByRole("button", { name: "计划", exact: true }).first().click();
  await expect(page.getByLabel("周活跃宝箱", { exact: true })).toBeChecked();
  await expect(page.getByLabel("周二", { exact: true })).not.toBeChecked();
  await expect(page.getByLabel("周五", { exact: true })).toBeChecked();
  await expect(page.getByLabel("蟠桃大会领奖", { exact: true })).toBeChecked();
  expect(await page.evaluate(() => window.__testWebSockets.created)).toBe(0);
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
  await page.addInitScript(() =>
    sessionStorage.setItem("xyzw-admin-session", "connected"),
  );
  await page.route("**/api/automation/*", (route) => {
    const op = route.request().url().split("/").at(-1);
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
  await btn("功法探索 · 篝火营地 · 竞猜").click();
  await expect(page.locator(".cycles .schedule")).toContainText("第8期 决赛");
  await expect(page.locator(".cycles .schedule")).toContainText(
    "12-22 20:00 截止",
  );
  await expect(btn("测试主号 功法探索")).toContainText("基础容量已满");
  await expect(btn("测试主号 篝火营地挑战")).toContainText("挑战 2/10");
  await expect(btn("测试主号 盐山竞猜")).toContainText("未启用");
  await page.getByLabel("选择 测试主号").check();
  await btn("测试主号 篝火营地挑战").click();
  const check = (name) => page.getByRole("checkbox", { name, exact: true });
  for (const label of ["每 6 小时加收功法残卷", "篝火营地挑战", "盐山竞猜"]) {
    await expect(check(label)).not.toBeChecked();
    await check(label).check();
  }
  await expect(page.locator(".camp-settings")).toContainText("阵容 1");
  await btn("保存计划").click();
  await expect.poll(() => plan.legacyExtra).toBe(true);
  expect(plan.tasks).toContain("camp-attack");
  expect(plan.tasks).toContain("apex-guess");
  expect(plan.campSettings.campFormation).toEqual(1);
  expect(requests).toEqual([]);
  await expect(btn("测试主号 盐山竞猜")).toContainText("已启用");
  for (const label of ["补领所选 (1)", "挑战营地", "盐山竞猜", "收残卷"]) {
    await btn(label).click();
    if (label === "盐山竞猜")
      await expect(page.getByText(/已提交的选择不能撤回/)).toBeVisible();
    if (label === "挑战营地")
      await expect(page.getByText(/最多 10 次或 3 胜，本机角色/)).toBeVisible();
    await btn("确认执行").click();
  }
  await expect
    .poll(() => requests)
    .toEqual(
      ["events", "camp-attack", "apex-guess", "legacy-hangup"].map((mode) => ({
        id: "role-a",
        mode,
      })),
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
  await page.evaluate((date) => {
    const dailyTime = Date.parse(`${date}T00:00:00+08:00`) / 1000;
    // 走真实的 Pinia 连接和收发队列。每条连接先初始化，再同步进度。
    window.WebSocket.prototype.send = function () {
      this.sequence = (this.sequence || 0) + 1;
      const resp = this.sequence;
      const roleId = window.__testWebSockets.created + 100;
      const role = {
        roleId,
        dailyTask: {
          dailyTime,
          weekTime: dailyTime,
          complete: { 1: 1 },
          dailyPoint: 0,
          weekPoint: 0,
          dailyReward: {},
          weekReward: {},
        },
        statistics: {},
        legionId: 0,
      };
      this.onmessage({
        data: JSON.stringify({
          cmd: "role_getroleinforesp",
          resp,
          seq: resp,
          body: { role },
        }),
      });
    };
  }, gameDay(Date.now()));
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
});

test("今日进度按角色显示托管在线、重连序号和跨日冷却，不绕过等待补做", async ({
  page,
}) => {
  await seedGameRoles(page);
  const now = Date.parse("2026-12-21T23:40:00+08:00");
  await page.clock.setFixedTime(new Date(now));
  await page.addInitScript(() =>
    sessionStorage.setItem("xyzw-admin-session", "connected"),
  );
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
      connection: { state: "cooldown", failures: 5, retryAt: now + 3600000 },
    },
    { id: "role-c", name: "在线角色", plan, connection: { state: "online" } },
  ];
  const selected = [];
  await page.route("**/api/automation/*", (route) => {
    const op = route.request().url().split("/").at(-1);
    if (op === "run") selected.push(route.request().postDataJSON());
    return route.fulfill({
      json: op === "status" ? { roles, runs: [] } : { ok: true },
    });
  });
  await page.goto("/");
  await expect(page.getByText("23:40:15 重连 · 3/5")).toBeVisible();
  await expect(page.getByText("5 次失败 · 明天 00:40:00 再试")).toBeVisible();
  await expect(page.getByText("托管在线", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "同步进度" }).click();
  await expect
    .poll(() => selected)
    .toEqual([{ id: "role-c", mode: "overview-sync" }]);
  await page.getByRole("button", { name: "详情" }).nth(1).click();
  await expect(page.getByText(/后台会自动重连/)).toBeVisible();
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
