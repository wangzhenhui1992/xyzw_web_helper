import { expect, test } from "@playwright/test";
import { seedGameRoles } from "./helpers/gameRoles.js";

test.use({ timezoneId: "Asia/Shanghai" });

test.beforeEach(async ({ page }) => {
  // 第一期 64 强（赛程 20）已开放，第二期同时处于报名阶段。
  await page.clock.setFixedTime(new Date("2026-07-20T12:00:00+08:00"));
  const settings = JSON.stringify({
    claimHangUp: false,
    bossTimes: 0,
    arenaEnable: false,
    freeGachaEnable: false,
    claimGenieTickets: false,
    genieSweepEnable: false,
    commandDelay: 0,
    taskDelay: 0,
  });
  await seedGameRoles(page, {
    "daily-settings:role-a": settings,
    "daily-settings:role-b": settings,
  });
  await page.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1"
      ? route.fallback()
      : route.abort(),
  );
  await page.goto("/admin/game-features");
  await page.waitForFunction(() => document.querySelector("#app")?.__vue_app__);
  await page.evaluate(() => {
    const pinia =
      document.querySelector("#app").__vue_app__.config.globalProperties.$pinia;
    const store = [...pinia._s.values()].find(
      (entry) => typeof entry.sendGetRoleInfo === "function",
    );
    const roles = Object.fromEntries(
      ["role-a", "role-b"].map((id) => [
        id,
        { guessMap: {}, voteMap: {}, voteItemCnt: id === "role-a" ? 3 : 5 },
      ]),
    );
    window.__apexWrites = [];
    window.__apexVotes = [];
    window.__apexRightLeads = false;
    window.__apexAddDrums = (id, quantity) => {
      roles[id].voteItemCnt += quantity;
    };
    store.sendMessageWithPromise = async (tokenId, cmd, params) => {
      const role = roles[tokenId];
      if (cmd === "apex_getroleinfo") {
        return {
          apexRoleInfo: {
            resetTime: { season: 1, day: 260720 },
            ...structuredClone(role),
          },
        };
      }
      if (cmd === "apex_getguesslist") {
        const matches = [
          [
            { teamId: "left", name: "左队", cheerCnt: 9 },
            {
              teamId: "right",
              name: "右队",
              cheerCnt: window.__apexRightLeads ? 10 : 8,
            },
          ],
          [
            { teamId: "tied-a", name: "平票甲", cheerCnt: 7 },
            { teamId: "tied-b", name: "平票乙", cheerCnt: 7 },
          ],
        ];
        return {
          apexGuessList:
            params.scheduleId === 20 ? matches.slice(params.idx) : [],
          last: true,
        };
      }
      if (cmd === "apex_guess") {
        window.__apexWrites.push({ tokenId, teamId: params.teamId });
        (role.guessMap[20] ??= []).push(params.teamId);
      }
      if (cmd === "apex_getvotelist") {
        const board = [
          { teamId: "left", name: "左队", cheerCnt: 9, isOut: false },
          {
            teamId: "right",
            name: "右队",
            cheerCnt: window.__apexRightLeads ? 10 : 8,
            isOut: false,
          },
          { teamId: "out", name: "已淘汰队", cheerCnt: 25, isOut: true },
        ];
        return {
          apexVoteList: params.round === 1 ? board.slice(params.idx) : [],
          last: true,
        };
      }
      if (cmd === "apex_vote") {
        const { round, teamId, voteCnt } = params;
        window.__apexVotes.push({ tokenId, round, teamId, voteCnt });
        role.voteItemCnt -= voteCnt;
        const votes = (role.voteMap[round] ??= {});
        votes[teamId] = { cnt: (votes[teamId]?.cnt ?? 0) + voteCnt };
      }
      if (cmd === "presetteam_getinfo")
        return { presetTeamInfo: { useTeamId: 1 } };
      return {};
    };
  });
});

test("盐山自动识别竞猜期，按最新助威数选队并跳过平票", async ({ page }) => {
  await page.getByRole("button", { name: "切换到 测试主号" }).click();
  await page.evaluate(() => {
    const store = document
      .querySelector("#app")
      .__vue_app__.config.globalProperties.$pinia._s.get("tokens");
    store.gameData.roleInfo = { role: { levelId: 6001, level: 4001 } };
  });
  await page.locator(".section-tabs").getByText("逐鹿盐山").click();
  const panel = page.locator(".apex-challenge-container");
  await panel.getByText("🎯 竞猜", { exact: true }).click();
  const right = panel.locator(".team-block").filter({ hasText: "右队" });
  await expect(right).toContainText(/助威\s*8/, { timeout: 10000 });

  await page.evaluate(() => {
    window.__apexRightLeads = true;
  });
  await panel.getByRole("button", { name: /自动竞猜/ }).click();
  await expect(
    panel.getByText(/自动竞猜已完成。成功\s*1，跳过\s*1，失败\s*0/),
  ).toBeVisible({ timeout: 15000 });
  await expect(right).toContainText("我押");
  await expect(right).toContainText(/助威\s*10/);
  expect(await page.evaluate(() => window.__apexWrites)).toEqual([
    { tokenId: "role-a", teamId: "right" },
  ]);
});

test("盐山自动识别助威期，用全部鼓槌助威最新人气最高的在赛队伍", async ({
  page,
}) => {
  await page.getByRole("button", { name: "切换到 测试主号" }).click();
  await page.evaluate(() => {
    const store = document
      .querySelector("#app")
      .__vue_app__.config.globalProperties.$pinia._s.get("tokens");
    store.gameData.roleInfo = { role: { levelId: 6001, level: 4001 } };
  });
  await page.locator(".section-tabs").getByText("逐鹿盐山").click();
  const panel = page.locator(".apex-challenge-container");
  await panel.getByText("📣 助威", { exact: true }).click();
  const team = panel.locator(".vote-team-card").filter({ hasText: "右队" });
  await expect(team).toContainText(/🔥\s*8/, { timeout: 10000 });
  await page.evaluate(() => {
    window.__apexRightLeads = true;
    window.__apexAddDrums("role-a", 1);
  });
  await panel.getByRole("button", { name: /自动助威/ }).click();
  await expect(team).toContainText("我助威 4 次", { timeout: 15000 });
  await expect(panel.getByText(/全部鼓槌（当前\s*0\s*个）/)).toBeVisible();
  expect(await page.evaluate(() => window.__apexVotes)).toEqual([
    { tokenId: "role-a", round: 1, teamId: "right", voteCnt: 4 },
  ]);
  expect(await page.evaluate(() => window.__apexWrites)).toEqual([]);
});

test("日常一键补差按各角色独立保存的开关执行竞猜和助威", async ({ page }) => {
  test.slow(); // 切换两个角色，完整运行三轮一键补差。
  const conditions = [1, 2, 3, 4, 5, 6, 7, 13, 12, 14];
  await page.route("**/data/version.json", (route) =>
    route.fulfill({ json: { version: "apex-daily-e2e" } }),
  );
  await page.route("**/data/apex-daily-e2e/config.json", (route) =>
    route.fulfill({
      json: {
        DailyTaskConf: conditions.map((completeCondition, i) => ({
          id: i + 1,
          completeCondition,
          completeValue: 1,
        })),
        DayLimitConf: [{ id: 1, limit: 20 }],
        WeekLimitConf: [{ id: 1, limit: 100 }],
        ConstantConf: { dreamUnlock: [3], dreamTime: 86400 },
        ModuleConf: { 10034: { condition: [{ type: 1, value: 3001 }] } },
      },
    }),
  );
  await page.evaluate((conditions) => {
    const pinia =
      document.querySelector("#app").__vue_app__.config.globalProperties.$pinia;
    const store = [...pinia._s.values()].find(
      (entry) => typeof entry.sendGetRoleInfo === "function",
    );
    const dailyTime = Date.parse("2026-07-20T00:00:00+08:00") / 1000;
    store.sendGetRoleInfo = async () => ({
      role: {
        levelId: 6001,
        level: 4001,
        legionId: 0,
        dailyTask: {
          dailyTime,
          complete: Object.fromEntries(conditions.map((id) => [id, -1])),
          dailyPoint: 0,
          weekPoint: 0,
          dailyReward: {},
          weekReward: {},
        },
        statistics: { "artifact:normal:lottery:time": dailyTime },
      },
    });
  }, conditions);
  const daily = page.locator(".daily-task");
  const settingsButton = daily.getByRole("button", { name: "任务设置" });
  const apexSwitch = page.getByRole("switch", {
    name: "盐山自动竞猜",
    exact: true,
  });
  const voteSwitch = page.getByRole("switch", {
    name: "盐山自动助威",
    exact: true,
  });
  const run = daily.getByRole("button", { name: "一键补差" });
  const primary = page.getByRole("button", { name: "切换到 测试主号" });
  const secondary = page.getByRole("button", { name: "切换到 测试小号" });
  await primary.click();
  await settingsButton.click();
  await expect(apexSwitch).toHaveAttribute("aria-checked", "false");
  await expect(voteSwitch).toHaveAttribute("aria-checked", "false");
  await apexSwitch.click();
  await expect(apexSwitch).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");

  await secondary.click();
  await settingsButton.click();
  await expect(apexSwitch).toHaveAttribute("aria-checked", "false");
  await expect(voteSwitch).toHaveAttribute("aria-checked", "false");
  await voteSwitch.click();
  await expect(voteSwitch).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await run.click();
  await page.getByRole("button", { name: "确认执行", exact: true }).click();
  await expect(
    page.getByRole("dialog").filter({ hasText: "任务执行日志" }),
  ).toContainText("任务执行完成", {
    timeout: 15000,
  });
  expect(await page.evaluate(() => window.__apexWrites)).toEqual([]);
  const smallRoleVote = [
    { tokenId: "role-b", round: 1, teamId: "left", voteCnt: 5 },
  ];
  expect(await page.evaluate(() => window.__apexVotes)).toEqual(smallRoleVote);
  await page.keyboard.press("Escape");

  // 同一期又获得鼓槌，重新补差仍须遵守已助威记录。
  await page.evaluate(() => window.__apexAddDrums("role-b", 2));
  await run.click();
  await page.getByRole("button", { name: "确认执行", exact: true }).click();
  await expect(
    page.getByRole("dialog").filter({ hasText: "任务执行日志" }),
  ).toContainText("任务执行完成", {
    timeout: 15000,
  });
  await expect(page.getByRole("dialog")).toContainText("已经助威过");
  expect(await page.evaluate(() => window.__apexVotes)).toEqual(smallRoleVote);
  await page.keyboard.press("Escape");

  await primary.click();
  await settingsButton.click();
  await expect(apexSwitch).toHaveAttribute("aria-checked", "true");
  await expect(voteSwitch).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Escape");
  await run.click();
  await page.getByRole("button", { name: "确认执行", exact: true }).click();
  await expect(
    page.getByRole("dialog").filter({ hasText: "任务执行日志" }),
  ).toContainText("任务执行完成", {
    timeout: 15000,
  });
  await expect(page.getByRole("dialog")).toContainText(
    "盐山自动竞猜：成功 1，跳过 1，失败 0",
  );
  expect(await page.evaluate(() => window.__apexWrites)).toEqual([
    { tokenId: "role-a", teamId: "left" },
  ]);
  expect(await page.evaluate(() => window.__apexVotes)).toEqual(smallRoleVote);
});
