import { expect, test } from "@playwright/test";
import { seedGameRoles } from "./helpers/gameRoles.js";

async function openPeach(page, live) {
  await seedGameRoles(page);
  await page.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1"
      ? route.continue()
      : route.abort(),
  );
  await page.clock.setFixedTime(new Date(2026, 11, 20, live ? 18 : 22, 8));
  await page.goto("/admin/game-features");
  await page.getByRole("button", { name: "切换到 测试主号" }).click();
  await page.evaluate((live) => {
    const store = document
      .querySelector("#app")
      .__vue_app__.config.globalProperties.$pinia._s.get("tokens");
    const records = (base) =>
      Array.from({ length: 12 }, (_, i) => ({
        roleInfo: {
          roleId: base + i,
          name: `选手${base + i}`,
          power: 123456789,
        },
        killCnt: 100 - i,
        reviveCnt: 6,
        killStreak: 10,
        carCnt: 4,
      }));
    store.gameData.legionInfo = { info: { id: 1 } };
    window.peachQueries = [];
    store.sendMessageWithPromise = async (_, cmd, params) => {
      if (cmd.startsWith("legion_getpayload")) window.peachQueries.push(cmd);
      if (cmd === "legion_getinfo") return { info: { id: 1 } };
      if (cmd === "legion_getpayloadbf") return live.battlefield;
      if (cmd === "legion_getpayloadtask") return { firstLegionId: 1 };
      if (cmd === "legion_getpayloadrecord")
        return { enemyLegionMap: live?.history ?? { 261220: { id: 2 } } };
      if (cmd === "legion_getpayloadkillrecord")
        return (
          live?.kills ?? { recordsMap: { 1: records(100), 2: records(200) } }
        );
      if (cmd === "legion_getinfobyid")
        return {
          legionData: {
            id: params.legionId,
            name: params.legionId === 1 ? "我方俱乐部" : "对手俱乐部",
            members: { 200: {} },
            serverId: 12345,
            power: 12345678900,
            announcement: `公告${"A".repeat(65)}`,
          },
        };
      if (cmd === "rank_getroleinfo")
        return {
          roleInfo: {
            roleId: params.roleId,
            name: `选手${params.roleId}`,
            power: 123456789,
            heroes: [107, 116, 112, 109, 102].map((heroId, battleTeamSlot) => ({
              heroId,
              battleTeamSlot,
              hB: { active: true, order: 5 },
            })),
          },
        };
      return {};
    };
  }, live);
  await page
    .locator(".section-tabs")
    .getByText("蟠桃园", { exact: true })
    .click();
  return page.locator(".peach-group");
}

test("实时战场缺少双方时，两种样式补查当天记录并支持刷新", async ({ page }) => {
  const group = await openPeach(page, { battlefield: {}, kills: {} });
  for (const style of ["样式一", "样式二"]) {
    await group.getByText(style, { exact: true }).click();
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt) await group.locator(".refresh-btn").click();
      await expect(group.locator(".header-section")).toContainText(
        "我方俱乐部",
      );
      await expect(group.locator(".header-section")).toContainText(
        "对手俱乐部",
      );
      await expect(group.locator(".members-table")).toContainText("选手200");
      expect(await page.evaluate(() => window.peachQueries.splice(0))).toEqual([
        "legion_getpayloadbf",
        "legion_getpayloadrecord",
        "legion_getpayloadkillrecord",
      ]);
    }
  }
});

test("实时已有对手时直接查询，不补查历史记录", async ({ page }) => {
  const group = await openPeach(page, {
    battlefield: { legions: [{ id: "1" }, { id: 2 }] },
  });
  await expect(group.locator(".members-table")).toContainText("选手211");
  expect(await page.evaluate(() => window.peachQueries)).toEqual([
    "legion_getpayloadbf",
    "legion_getpayloadkillrecord",
  ]);
});

test("实时无对手且只有上周记录时提示稍后刷新，不展示上周对手", async ({
  page,
}) => {
  const group = await openPeach(page, {
    battlefield: { legions: [{ id: 1 }] },
    history: { 261213: { id: 2 } },
  });
  await expect(
    page.getByText("实时战场和当天记录均暂无对手信息，请稍后刷新"),
  ).toBeVisible();
  await expect(group.locator(".header-section")).toHaveCount(0);
  expect(await page.evaluate(() => window.peachQueries)).toEqual([
    "legion_getpayloadbf",
    "legion_getpayloadrecord",
  ]);
});

async function checkWidths(page, group) {
  for (const width of [1440, 1024, 768, 375, 320]) {
    await page.setViewportSize({ width, height: 740 });
    await expect
      .poll(() =>
        group.evaluate((root) => {
          const sections = root.querySelectorAll(
            ".sub-nav, .warrank-full-container, .toolbar, .header-section, .function-section, .club-vs-container, .club-details, .members-table, .members-table .n-scrollbar-container, .battle-records-content, .records-wrapper, .god-ranking-content, .summary-card, .style2-dashboard, .style1-table-container, .style2-table-wrapper, .lineup-card-list",
          );
          return [document.documentElement, root, ...sections]
            .filter((el) => el.scrollWidth > el.clientWidth + 1)
            .map((el) => [el.className, el.scrollWidth - el.clientWidth]);
        }),
      )
      .toEqual([]);
  }
}

test("蟠桃园两种信息样式保留完整成员列表，日期和操作区不越界", async ({
  page,
}) => {
  const group = await openPeach(page);
  for (const style of ["样式一", "样式二"]) {
    await group.getByText(style, { exact: true }).click();
    await expect(group.locator(".members-table")).toContainText("选手211");
    await checkWidths(page, group);
    const last = group.getByText("选手211", { exact: true });
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    const row = group.locator("tbody tr").last();
    const avatar = await row.locator('[data-col-key="headImg"]').boundingBox();
    const name = await last.boundingBox();
    expect(name.y).toBeLessThan(avatar.y + avatar.height);
    await last.click();
    const dialog = page.locator(".peach-player-modal");
    await expect(
      dialog.getByRole("button", { name: "切磋", exact: true }),
    ).toBeInViewport();
    expect(
      await dialog
        .locator(".n-card__content")
        .evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await dialog.locator(".hero-item").first().click();
    const hero = page.locator(".peach-hero-modal");
    await expect(hero).toContainText("四圣等级");
    expect(
      await hero
        .locator(".hero-modal-details")
        .evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await page.keyboard.press("Escape");
    await expect(hero).toBeHidden();
    await dialog.getByRole("button", { name: "关闭", exact: true }).click();
    await expect(dialog).toBeHidden();
  }
  await group.locator(".peach-date-tag").click();
  const calendar = await group.locator(".peach-calendar-panel").boundingBox();
  const box = await group.boundingBox();
  expect(calendar.x).toBeGreaterThanOrEqual(box.x);
  expect(calendar.x + calendar.width).toBeLessThanOrEqual(
    box.x + box.width + 1,
  );
});

test("蟠桃园战绩三种样式按工作区宽度排列", async ({ page }) => {
  const group = await openPeach(page);
  await group.locator(".sub-nav").getByText("蟠桃园战绩").click();
  for (const style of ["默认", "样式一", "样式二"]) {
    await group.getByText(style, { exact: true }).click();
    await expect(group.locator(".records-wrapper")).toContainText("选手211");
    await checkWidths(page, group);
    const actions = group.locator(".function-right");
    const date = await actions.locator(".arco-picker").boundingBox();
    const refresh = await actions.locator(".refresh-btn").boundingBox();
    expect(date.y + date.height).toBeLessThanOrEqual(refresh.y + 1);
  }
});

test("手机端导出蟠桃园信息时展开宽表，保留末行和最后一列", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ colorScheme: "dark" });
  const group = await openPeach(page);
  await group.getByText("样式二", { exact: true }).click();
  await expect(group.locator(".members-table")).toContainText("选手211");
  await page.evaluate(() => {
    const draw = CanvasRenderingContext2D.prototype.fillText;
    window.peachText = "";
    CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
      window.peachText += text;
      return draw.call(this, text, ...args);
    };
  });
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    group.getByRole("button", { name: "导出图片" }).click(),
  ]);
  expect(download.suggestedFilename()).toContain("蟠桃园敌方信息");
  const text = await page.evaluate(() => window.peachText);
  expect(text).toContain("选手211");
  expect(text.match(/战斗模拟5次/g)).toHaveLength(1);
  await expect(group.locator(".members-table")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    375,
  );
});
