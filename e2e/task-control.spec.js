import { expect, test } from "@playwright/test";
import { defaults, gameDay } from "../src/tasks/plan.js";
import { fixtureRoles, seedGameRoles } from "./helpers/gameRoles.js";

async function setup(
  page,
  { managed = true, slow = false, retrySync = false, settings = {} } = {},
) {
  await seedGameRoles(page, settings);
  const requests = [];
  const batches = [];
  const roles = managed
    ? fixtureRoles().map(({ id, name, server }, i) => ({
        id,
        name,
        server,
        gameId: String(101 + i),
        revision: `version${i}`,
        plan: { ...defaults(true), enabled: true },
        connection: { state: "online" },
      }))
    : [];
  await page.route("**/api/automation/*", async (route) => {
    const request = route.request();
    const action = request.url().split("/").at(-1);
    if (action.startsWith("workspace")) return route.fallback();
    const body = request.postDataJSON();
    requests.push({ action, ...body });
    const r = roles.find((r) => r.id === body.id);
    if (action === "status") {
      if (slow) await new Promise((resolve) => setTimeout(resolve, 5600));
      return route.fulfill({
        json: { roles, runs: [], batches, day: gameDay(Date.now()) },
      });
    }
    if (action === "hold" && r) {
      r.held = true;
      r.connection.state = "held";
    }
    if (action === "release" && r) {
      r.held = false;
      r.connection.state = "online";
      if (retrySync) {
        r.reviewAt = Date.now() + 60000;
        r.needsSync = true;
        return route.fulfill({ json: { ok: true, synced: false } });
      }
      return route.fulfill({ json: { ok: true, synced: true } });
    }
    if (action === "run-batch") {
      const receipt = {
        batchId: "abc",
        mode: body.mode,
        start: Date.now(),
        results: [
          { id: "role-a", ok: true, n: 1 },
          { id: "role-b", ok: false, error: "需重新确认权限" },
        ],
      };
      batches.push(receipt);
      await new Promise((resolve) => setTimeout(resolve, 450));
      return route.fulfill({ json: receipt });
    }
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto("/");
  if (managed)
    await expect(page.locator(".matrix .connection").first()).toHaveText(
      "托管在线",
      { timeout: 12000 },
    );
  return {
    roles,
    requests,
    byAction: (name) => requests.filter((req) => req.action === name),
  };
}
const btn = (page, name) => page.getByRole("button", { name, exact: true });
const nav = (page, name) =>
  page.getByRole("navigation").getByRole("link", { name });
test("待办直达营地，手动操作结束后只交还自己的角色并恢复筛选", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { byAction } = await setup(page);
  await page.getByLabel("搜索角色").fill("测试主号");
  await page.getByLabel("选择 测试主号").check();
  await btn(page, "测试主号 篝火营地挑战").click();
  expect(byAction("hold")).toHaveLength(0);
  await btn(page, "我来做 · 营地挑战").click();
  await expect(page.locator(".section-tabs .n-tabs-tab--active")).toHaveText(
    "营地挑战",
  );
  await expect(page.locator(".handoff")).toContainText("后台等待交还");
  await expect(page.locator(".handoff")).toContainText("测试主号");
  const lease = byAction("hold")[0];
  expect(lease).toMatchObject({ id: "role-a", renew: false });
  await btn(page, "交还托管并返回").click();
  await expect(page.locator(".cycles")).toContainText("篝火营地挑战");
  expect(byAction("release")).toEqual([
    expect.objectContaining({ owner: lease.owner, id: "role-a" }),
  ]);
  expect(byAction("run")).toHaveLength(0);
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("搜索角色")).toHaveValue("测试主号");
  await expect(page.getByLabel("选择 测试主号")).toBeChecked();
  await expect(page.locator(".matrix tbody tr")).toHaveCount(1);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
});
test("交还时首轮同步失败，显示后台重试，不要求手动同步或重新执行", async ({
  page,
}) => {
  const { byAction } = await setup(page, { retrySync: true });
  await btn(page, "测试主号 篝火营地挑战").click();
  await btn(page, "我来做 · 营地挑战").click();
  await expect(page.locator(".handoff")).toContainText("交还后先同步进度");
  await btn(page, "交还托管并返回").click();
  await expect(page.getByText("已交还，后台将自动重试同步")).toBeVisible();
  const panel = page.locator(".cycles");
  await expect(panel).toContainText("后台同步进度");
  await expect(panel).not.toContainText("请先同步");
  await expect(btn(panel, "仅本次补做")).toBeDisabled();
  expect(byAction("release")).toHaveLength(1);
  expect(byAction("run")).toHaveLength(0);
});
test("没有托管也可以进入营地，查看与返回不授权", async ({ page }) => {
  const { byAction } = await setup(page, { managed: false });
  await btn(page, "测试主号 篝火营地挑战").click();
  await btn(page, "我来做 · 营地挑战").click();
  await expect(page.locator(".section-tabs .n-tabs-tab--active")).toHaveText(
    "营地挑战",
  );
  await btn(page, "返回今日进度").click();
  await expect(page.locator(".cycles")).toBeVisible();
  for (const name of ["authorize", "plan", "release", "run"])
    expect(byAction(name)).toHaveLength(0);
});
test("仅本次营地确认关联计划版本，不改变持续授权", async ({ page }) => {
  const { byAction } = await setup(page);
  await btn(page, "测试主号 篝火营地挑战").click();
  await btn(page, "仅本次补做").click();
  await expect(page.locator(".n-dialog")).toContainText("不开启排程");
  await btn(page, "确认执行").click();
  await expect
    .poll(() => byAction("run"))
    .toEqual([
      {
        action: "run",
        id: "role-a",
        revision: "version0",
        gameId: "101",
        mode: "camp-attack",
        once: true,
      },
    ]);
  expect(byAction("plan")).toHaveLength(0);
});
test("切换计划页签保留草稿，离开前允许放弃，常驻只影响所选角色", async ({
  page,
}) => {
  const { byAction } = await setup(page);
  await page.getByLabel("选择 测试主号").check();
  await btn(page, "范围内上线").click();
  await expect(page.locator(".n-dialog")).not.toContainText("测试小号");
  await btn(page, "确认常驻").click();
  await expect
    .poll(() => byAction("presence"))
    .toEqual([
      {
        action: "presence",
        id: "role-a",
        gameId: "101",
        revision: "version0",
        enabled: true,
      },
    ]);
  await page.locator(".matrix .schedule").first().click();
  const input = page.locator(".plan input[type=checkbox]").first();
  const before = await input.isChecked();
  await input.click();
  await btn(page, "任务详情").click();
  await btn(page, "托管计划").click();
  expect(await input.isChecked()).toBe(!before);
  await page.keyboard.press("Escape");
  await expect(page.locator(".n-dialog")).toContainText("还没保存");
  await page.locator(".n-dialog").getByText("放弃修改").click();
  await expect(page.locator(".n-drawer")).toHaveCount(0);
  expect(byAction("plan")).toHaveLength(0);
});
test("整批发送后立即离开，再回来查到每个角色的接收结果", async ({ page }) => {
  const { byAction } = await setup(page);
  await page.getByLabel("选择筛选结果").check();
  await btn(page, "同步进度").click();
  await nav(page, "角色管理").click();
  await expect(page.locator(".token-management")).toBeVisible();
  await nav(page, "今日进度").click();
  await btn(page, "执行记录").click();
  await page.getByLabel("记录角色").selectOption("role-b");
  await page.getByLabel("记录任务").selectOption("overview-sync");
  await page.getByText(/批次 abc/).click();
  await expect(page.locator(".log")).toContainText("需重新确认权限");
  expect(byAction("run-batch")[0].roles.map((r) => r.id)).toEqual([
    "role-a",
    "role-b",
  ]);
});
test("状态响应超过轮询间隔仍会显示在线", async ({ page }) => {
  const { byAction } = await setup(page, { slow: true });
  expect(byAction("status")).toHaveLength(1);
});

test("营地单场沿用本机阵容，回读后当页战绩与交还后的任务一致", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-12-15T12:00:00+08:00"));
  const { byAction } = await setup(page, {
    settings: {
      "daily-settings:role-a": JSON.stringify({
        campGroup: 2,
        campLevel: 2,
        campSlotType: 1,
        campEnemyLineup: "吕布",
        campFormation: 4,
      }),
    },
  });
  await page.route("**/data/version.json", (route) =>
    route.fulfill({ json: { version: "mock" } }),
  );
  await page.route("**/data/mock/config.json", (route) =>
    route.fulfill({
      json: {
        ClubWarScheduleConf: {
          1: { startDate: "2026/12/11", endDate: "2027/01/07" },
        },
        ClubWarConstantConf: {
          challengeNum: 10,
          SuccessfulChallengeNum: 3,
          matchDayBattleTime: [36000, 79200],
        },
      },
    }),
  );
  await page.route("**/login/manifest?*", (route) =>
    route.fulfill({ status: 503 }),
  );
  await btn(page, "测试主号 篝火营地挑战").click();
  await btn(page, "我来做 · 营地挑战").click();
  await expect(page.locator(".handoff")).toContainText("后台等待交还");
  await page.waitForFunction(
    () =>
      document
        .querySelector("#app")
        .__vue_app__.config.globalProperties.$pinia._s.get("tokens")
        .getWebSocketStatus("role-a") === "connected",
  );
  await page.evaluate(() => {
    const store = document
      .querySelector("#app")
      .__vue_app__.config.globalProperties.$pinia._s.get("tokens");
    const now = Date.parse("2026-12-15T12:00:00+08:00");
    store.getWebSocketClient("role-a").serverTime = now;
    const role = {
      roleId: 101,
      name: "测试主号",
      level: 6000,
      levelId: 9001,
      legionId: 1,
      statistics: {},
      statisticsTime: {},
    };
    const record = { attackCnt: 8, aSuccessCnt: 2 };
    const defenders = {
      3: { roleId: 80, challengeCnt: 3 },
      12: { roleId: 81, challengeCnt: 3 },
      13: { roleId: 82, mirror: true, challengeCnt: 5, failCnt: 2 },
      23: { roleId: 83, challengeCnt: 3 },
    };
    const info = {
      club: {
        phase: "261214",
        members: { 22: { roleId: 101 } },
        oppoMap: { 2: { defenders } },
      },
      siege: {
        roleId: 101,
        attackMap: { 261215: record },
        taskResetTime: now / 1000,
        taskProgress: {},
        taskClaimedMap: {},
      },
    };
    window.campCalls = [];
    store.sendMessageWithPromise = async (id, cmd, args) => {
      window.campCalls.push({ id, cmd, args });
      if (cmd === "role_getroleinfo") return { role };
      if (cmd === "club_getinfo") return structuredClone(info);
      if (cmd === "presetteam_getinfo")
        return {
          presetTeamInfo: {
            presetTeamInfo: {
              4: {
                teamInfo: { 0: { heroId: 114 }, 2: { heroId: 111 } },
                weapon: { weaponId: 19 },
                petUId: "pet-1",
              },
            },
          },
        };
      if (cmd === "club_gettargetteam")
        return {
          roleBattleTeam: {
            battleTeam: { 1: { heroId: 107 }, 3: { heroId: 116 } },
          },
        };
      if (cmd === "club_attack") {
        record.attackCnt++;
        record.aSuccessCnt++;
        defenders[13].challengeCnt++;
        return {};
      }
      return {};
    };
    store.gameData.roleInfo = { role };
  });

  await expect(page.getByText(/8战2胜/).first()).toBeVisible();
  await btn(page, "自己打 1 场").click();
  await expect(page.locator(".camp-log")).toContainText("挑战 9/10 · 胜 3/3");
  await expect(page.getByText(/9战3胜/).first()).toBeVisible();
  const writes = await page.evaluate(() =>
    window.campCalls.filter(
      (x) => x.cmd === "club_attack" || x.cmd === "club_taskclaim",
    ),
  );
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({
    id: "role-a",
    cmd: "club_attack",
    args: { useItem: false, teamSetParams: { battleTeam: { 0: 114, 2: 111 } } },
  });
  await btn(page, "交还托管并返回").click();
  await expect(page.locator(".cycles")).toContainText("挑战 9/10 · 胜 3/3");
  expect(byAction("release")).toHaveLength(1);
  expect(byAction("plan")).toHaveLength(0);
});
