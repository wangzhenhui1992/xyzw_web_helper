import { expect, test } from "@playwright/test";
import { seedGameRoles } from "./helpers/gameRoles.js";

test("两种盐场样式均按当前对手名单补查成员，排除本方并支持停止和继续", async ({
  page,
}) => {
  await seedGameRoles(page);
  await page.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1"
      ? route.continue()
      : route.abort(),
  );
  await page.clock.setFixedTime(new Date(2026, 11, 19, 12));
  await page.goto("/admin/game-features");
  await page.getByRole("button", { name: "切换到 测试主号" }).click();
  await page.evaluate(() => {
    const pinia =
      document.querySelector("#app").__vue_app__.config.globalProperties.$pinia;
    const store = [...pinia._s.values()].find(
      (entry) => typeof entry.sendGetRoleInfo === "function",
    );
    const later = window.setTimeout;
    window.holdMember = false;
    window.setTimeout = (fn, ms, ...args) =>
      later(
        fn,
        ms >= 3000 && ms <= 15000 ? (window.holdMember ? 1500 : 25) : ms,
        ...args,
      );
    window.saltRoles = [];
    store.getWebSocketStatus = () => "connected";
    store.sendMessageWithPromise = async (_, command, params) => {
      if (command === "legion_getinfo")
        return { info: { id: 1, islandType: 2 } };
      if (command === "legion_getbattlefield")
        return { info: { battlefieldId: 79, phase: 1 } };
      if (command === "legion_getopponent")
        return {
          opponentList: [
            { id: "1", name: "己方" },
            { id: 2, name: "对手一" },
            { id: 2, name: "对手一" },
          ],
        };
      if (command === "legion_getinfobyid")
        return {
          legionData: {
            members:
              params.legionId === 2
                ? { 21: {}, 22: {}, 23: {}, 24: {} }
                : { 11: {} },
          },
        };
      if (command === "rank_getroleinfo") {
        window.saltRoles.push(params.roleId);
        return {
          roleInfo: {
            roleId: params.roleId,
            name: `选手${params.roleId}`,
            power: 100000000,
            heroes: { 1: { heroId: 107 } },
          },
        };
      }
      return {};
    };
  });
  await page
    .locator(".section-tabs")
    .getByText("盐场", { exact: true })
    .click();
  const panel = page.locator(".salt-members");
  for (const style of ["样式一", "样式二"]) {
    if (style === "样式二")
      await page.getByText(style, { exact: true }).click();
    await expect(panel).toContainText("1 家俱乐部 · 已查 3/4 人");
    await panel.getByText("查看名单").click();
    await expect(panel).toContainText("对手一");
    await expect(panel).not.toContainText("选手11");
    await page.evaluate(() => {
      window.holdMember = true;
    });
    await panel.getByText("查询全部成员").click();
    await panel.getByText("停止查询").click();
    await expect(panel).toContainText("已查 3/4 人");
    await page.evaluate(() => {
      window.holdMember = false;
    });
    await panel.getByText("继续查询").click();
    await expect(panel).toContainText("已查 4/4 人");
    await expect(panel).toContainText("选手24");
    await expect(panel).toContainText("吕布");
  }
  // 同一战场的新快照只补充名单，之前查好的角色继续可用。
  await page.evaluate(() => {
    const pinia =
      document.querySelector("#app").__vue_app__.config.globalProperties.$pinia;
    pinia._s.get("legionWar").rosterSnapshot = {
      tokenId: "role-a",
      date: "2026/12/19",
      battlefieldId: "79",
      clubs: [{ id: "2", members: [{ id: 24 }, { id: 25, name: "参战成员" }] }],
    };
  });
  await expect(panel).toContainText("已查 4/5 人");
  await expect(panel).toContainText("战场名单");
  await panel.getByText("查询全部成员").click();
  await expect(panel).toContainText("已查 5/5 人");
  await expect(panel).toContainText("选手25");
  expect(
    await page.evaluate(
      () => window.saltRoles.filter((id) => id === 24).length,
    ),
  ).toBe(2);
});

test("周六 21:56 查询战绩时可立即查看名单，20 家查完仍显示 19 家对手", async ({
  page,
}) => {
  await seedGameRoles(page);
  await page.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1"
      ? route.continue()
      : route.abort(),
  );
  await page.clock.setFixedTime(new Date(2026, 11, 19, 21, 56, 50));
  await page.goto("/admin/game-features");
  await page.getByRole("button", { name: "切换到 测试主号" }).click();
  await page.evaluate(() => {
    const pinia =
      document.querySelector("#app").__vue_app__.config.globalProperties.$pinia;
    const store = [...pinia._s.values()].find(
      (entry) => typeof entry.sendGetRoleInfo === "function",
    );
    const later = window.setTimeout;
    window.setTimeout = (fn, ms, ...args) =>
      later(fn, ms >= 3000 && ms <= 15000 ? 5 : ms, ...args);
    store.getWebSocketStatus = () => "connected";
    store.sendMessageWithPromise = async (_, command, params) => {
      if (command === "legion_getinfo") return { info: { id: "1" } };
      if (command === "legion_getwarrank")
        return {
          legionRankList: Array.from({ length: 20 }, (_, i) => ({
            id: i + 1,
            name: i ? `对手${i}` : "本方",
          })),
        };
      if (command === "legion_getinfobyid") {
        if (params.legionId === 3)
          await new Promise((resolve) => {
            window.resumeSalt = resolve;
          });
        return { legionData: { members: { [params.legionId * 100]: {} } } };
      }
      if (command === "rank_getroleinfo")
        return {
          roleInfo: { roleId: params.roleId, name: String(params.roleId) },
        };
      return {};
    };
  });
  await page
    .locator(".section-tabs")
    .getByText("盐场", { exact: true })
    .click();
  const panel = page.locator(".salt-members");
  for (const style of ["样式一", "样式二"]) {
    if (style === "样式二")
      await page.getByText(style, { exact: true }).click();
    await expect(panel).toContainText("3/20");
    await expect(panel.getByText("查看名单")).toBeEnabled();
    await panel.getByText("查看名单").click();
    await expect(panel).toContainText("对手1");
    await expect(panel.getByText("查询全部成员")).toBeDisabled();
    await page.waitForFunction(() => typeof window.resumeSalt === "function");
    await page.evaluate(() => {
      window.resumeSalt();
      delete window.resumeSalt;
    });
    await expect(panel).toContainText("19 家俱乐部 · 已查 19/19 人");
    await expect(panel.getByText("收起名单")).toBeVisible();
    await expect(panel).toContainText("200");
    await expect(panel).not.toContainText("本方");
  }
});
