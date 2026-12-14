import { expect, test } from "@playwright/test";
import { seedGameRoles } from "./helpers/gameRoles.js";

test.use({ timezoneId: "Asia/Shanghai" });

test.beforeEach(async ({ page }) => {
  // 第一期 64 强（赛程 20）已开放，第二期同时处于报名阶段。
  await page.clock.setFixedTime(new Date("2026-07-20T12:00:00+08:00"));
  await seedGameRoles(page);
  await page.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1"
      ? route.continue()
      : route.abort(),
  );
  await page.goto("/admin/game-features");
  await page.evaluate(() => {
    const pinia =
      document.querySelector("#app").__vue_app__.config.globalProperties.$pinia;
    const store = [...pinia._s.values()].find(
      (entry) => typeof entry.sendGetRoleInfo === "function",
    );
    const picked = [];
    window.__apexWrites = [];
    window.__apexRightLeads = false;
    store.sendMessageWithPromise = async (tokenId, cmd, params) => {
      if (cmd === "apex_getroleinfo") {
        return {
          apexRoleInfo: {
            resetTime: { season: 1, day: 260720 },
            guessMap: picked.length ? { 20: [...picked] } : {},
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
        picked.push(params.teamId);
      }
      if (cmd === "presetteam_getinfo")
        return { presetTeamInfo: { useTeamId: 1 } };
      return {};
    };
  });
});

test("盐山自动竞猜按本次助威数选队并跳过平票", async ({ page }) => {
  await page.getByRole("button", { name: "切换到 测试主号" }).click();
  await page.locator(".section-tabs").getByText("逐鹿盐山").click();
  const panel = page.locator(".apex-challenge-container");
  await panel.getByText("🎯 竞猜", { exact: true }).click();
  await panel.locator(".toolbar .n-select").click();
  await page.getByText("第1期", { exact: true }).click();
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

test("从日常开启盐山竞猜后，一键补差只为开启的角色竞猜", async ({ page }) => {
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
        levelId: 1,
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
    for (const role of ["role-a", "role-b"]) {
      localStorage.setItem(
        `daily-settings:${role}`,
        JSON.stringify({
          claimHangUp: false,
          bossTimes: 0,
          arenaEnable: false,
          freeGachaEnable: false,
          commandDelay: 0,
          taskDelay: 0,
        }),
      );
    }
  }, conditions);
  const daily = page.locator(".daily-task");
  const settingsButton = daily.getByRole("button", { name: "任务设置" });
  const apexSwitch = page.getByRole("switch", {
    name: "盐山自动竞猜",
    exact: true,
  });
  const run = daily.getByRole("button", { name: "一键补差" });
  const primary = page.getByRole("button", { name: "切换到 测试主号" });
  const secondary = page.getByRole("button", { name: "切换到 测试小号" });
  await primary.click();
  await settingsButton.click();
  await expect(apexSwitch).toHaveAttribute("aria-checked", "false");
  await apexSwitch.click();
  await expect(apexSwitch).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");

  await secondary.click();
  await settingsButton.click();
  await expect(apexSwitch).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Escape");
  await run.click();
  await expect(page.getByRole("dialog")).toContainText("任务执行完成");
  expect(await page.evaluate(() => window.__apexWrites)).toEqual([]);
  await page.keyboard.press("Escape");

  await primary.click();
  await settingsButton.click();
  await expect(apexSwitch).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await run.click();
  await expect(page.getByRole("dialog")).toContainText("任务执行完成", {
    timeout: 15000,
  });
  await expect(page.getByRole("dialog")).toContainText(
    "盐山自动竞猜：成功 1，跳过 1，失败 0",
  );
  expect(await page.evaluate(() => window.__apexWrites)).toEqual([
    { tokenId: "role-a", teamId: "left" },
  ]);
});
