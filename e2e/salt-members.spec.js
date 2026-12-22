import { expect, test } from "@playwright/test";
import { seedGameRoles } from "./helpers/gameRoles.js";

async function openSaltField(page, hour = 12) {
  await seedGameRoles(page);
  await page.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1"
      ? route.fallback()
      : route.abort(),
  );
  await page.clock.setFixedTime(new Date(2026, 11, 19, hour));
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
      later(fn, ms >= 3000 && ms <= 15000 && ms !== 10000 ? 25 : ms, ...args);
    window.saltRoles = [];
    store.gameData.roleInfo = {
      role: { level: 4001, levelId: 201, legionId: 1 },
    };
    store.gameData.legionInfo = { info: { id: 1, name: "己方" } };
    store.sendMessageWithPromise = async (_, command, params) => {
      if (command === "legion_getinfo")
        return { info: { id: 1, islandType: 2 } };
      if (command === "legion_getbattlefield")
        return { info: { battlefieldId: 79, phase: 1, sid: 700 } };
      if (command === "legionwar_getdetails")
        return {
          roleDetailsList: [{ roleId: 21, name: "选手21", winCnt: 3 }],
        };
      if (command === "legion_getopponent")
        return {
          opponentList: [
            { id: "1", name: "己方" },
            {
              id: 2,
              name: "对手一",
              serverId: 12345,
              announcement: "A".repeat(80),
            },
            { id: 2, name: "对手一" },
          ],
        };
      if (command === "legion_getinfobyid")
        return {
          legionData: {
            members:
              params.legionId === 2
                ? { 21: { redQuench: 133 }, 22: {}, 23: {}, 24: {} }
                : { 11: {} },
          },
        };
      if (command === "rank_getroleinfo") {
        if (window.disconnectOnMember === params.roleId) {
          window.disconnectOnMember = null;
          store.closeWebSocketConnection("role-a");
          throw new Error("连接中断");
        }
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
}

test("两种盐场样式均自动查完对手全员，排除本方并支持补查新增名单", async ({
  page,
}) => {
  await openSaltField(page);
  const panel = page.locator(".salt-members");
  for (const style of ["样式一", "样式二"]) {
    if (style === "样式二")
      await page.getByText(style, { exact: true }).click();
    await expect(panel).toContainText("1 家俱乐部 · 已查 4/4 人");
    await panel.getByText("查看名单").click();
    await expect(panel).toContainText("对手一");
    await expect(panel).not.toContainText("选手11");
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

test("战场开放时匹配页自动读取参战名单，合并去重后逐批查完", async ({
  page,
}) => {
  await openSaltField(page, 20);
  const panel = page.locator(".salt-members");
  await expect(panel).toContainText("正在获取本场参战名单");
  await page.waitForFunction(() => window.__testWebSockets.created === 2);
  await page.evaluate(() => {
    const pinia =
      document.querySelector("#app").__vue_app__.config.globalProperties.$pinia;
    pinia._s.get("legionWar").rosterSnapshot = {
      tokenId: "role-a",
      date: "2026/12/19",
      battlefieldId: "79",
      clubs: [
        { id: 1, members: [{ id: 12 }] },
        {
          id: "2",
          members: Array.from({ length: 12 }, (_, i) => ({ id: 21 + i })),
        },
      ],
    };
  });
  await expect(panel).toContainText("已查 12/12 人");
  await panel.getByText("查看名单").click();
  await expect(panel).toContainText("战场名单");
  await expect(panel).toContainText("选手32");
  await expect(panel).not.toContainText("选手12");
  expect(
    await page.evaluate(() => window.saltRoles.filter((id) => id >= 21)),
  ).toEqual(Array.from({ length: 12 }, (_, i) => 21 + i));
});

test("补查新增成员期间主动断开，手动连接同一角色后只补剩余成员", async ({
  page,
}) => {
  await openSaltField(page);
  const panel = page.locator(".salt-members");
  await expect(panel).toContainText("已查 4/4 人");
  await page.evaluate(() => {
    const pinia =
      document.querySelector("#app").__vue_app__.config.globalProperties.$pinia;
    pinia._s.get("legionWar").rosterSnapshot = {
      tokenId: "role-a",
      date: "2026/12/19",
      battlefieldId: "79",
      clubs: [{ id: 2, members: [{ id: 25 }] }],
    };
    window.disconnectOnMember = 25;
  });
  await panel.getByText("查询全部成员").click();
  await expect(panel).toContainText("手动连接");
  await expect(panel).toContainText("已查 4/5 人");
  expect(await page.evaluate(() => window.__testWebSockets.created)).toBe(1);
  await page.getByRole("button", { name: "切换到 测试主号" }).click();
  await expect(panel).toContainText("已查 5/5 人");
  expect(await page.evaluate(() => window.saltRoles)).toEqual([
    11, 21, 22, 23, 24, 25,
  ]);
});

test("周六赛后可边查边看，断线重连后从中断的成员继续查完 19 家", async ({
  page,
}) => {
  await seedGameRoles(page);
  await page.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1"
      ? route.fallback()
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
    const send = store.sendMessageWithPromise;
    window.saltRoles = [];
    store.gameData.roleInfo = {
      role: { level: 4001, levelId: 201, legionId: 1 },
    };
    window.saltClubs = [];
    window.pauseMember = 706;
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
        window.saltClubs.push(params.legionId);
        if (params.legionId === 3)
          await new Promise((resolve) => {
            window.resumeSalt = resolve;
          });
        return {
          legionData: {
            members: Array.from(
              { length: params.legionId === 1 ? 1 : 30 },
              (_, i) => ({ roleId: params.legionId * 100 + i }),
            ),
          },
        };
      }
      if (command === "rank_getroleinfo") {
        window.saltRoles.push(params.roleId);
        if (params.roleId === window.pauseMember) {
          window.pauseMember = null;
          await new Promise((resolve) => {
            window.releaseMember = resolve;
          });
        }
        if (params.roleId === 300 && window.disconnectCode) {
          const pending = send("role-a", command, params);
          const socket = store.getWebSocketClient("role-a").socket;
          socket.readyState = WebSocket.CLOSED;
          socket.onclose(
            new CloseEvent("close", { code: window.disconnectCode }),
          );
          window.disconnectCode = null;
          return pending;
        }
        return {
          roleInfo: { roleId: params.roleId, name: String(params.roleId) },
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
    await expect(panel).toContainText("3/20");
    await expect(panel.getByText("查看名单")).toBeEnabled();
    await panel.getByText("查看名单").click();
    await expect(panel).toContainText("对手1");
    await expect(panel.getByText("查询全部成员")).toBeDisabled();
    await page.waitForFunction(() => typeof window.resumeSalt === "function");
    await page.evaluate(
      (code) => {
        window.disconnectCode = code;
        window.resumeSalt();
        delete window.resumeSalt;
      },
      style === "样式一" ? 1006 : 1008,
    );
    if (style === "样式一") {
      await page.waitForFunction(
        () => typeof window.releaseMember === "function",
      );
      await panel.getByText("停止查询").click();
      await page.evaluate(() => window.releaseMember());
      await panel.getByText("继续查询").click();
    } else {
      await expect(panel).toContainText("手动连接");
      expect(await page.evaluate(() => window.__testWebSockets.created)).toBe(
        2,
      );
      await page.getByRole("button", { name: "切换到 测试主号" }).click();
    }
    await expect(panel).toContainText("19 家俱乐部 · 已查 570/570 人", {
      timeout: 15000,
    });
    await expect(panel.getByText("收起名单")).toBeVisible();
    await expect(panel).toContainText("200");
    await expect(panel).not.toContainText("本方");
    const calls = await page.evaluate(() => ({
      clubs: window.saltClubs.splice(0),
      roles: window.saltRoles.splice(0),
    }));
    const ids = Array.from({ length: 20 }, (_, index) => index + 1);
    expect(calls.clubs).toEqual(ids);
    const expected = [100];
    for (const id of ids.slice(1)) {
      for (let i = 0; i < 30; i++) {
        expected.push(id * 100 + i);
        if (id === 3 && i === 4) expected.push(300);
        if (style === "样式一" && id === 7 && i === 9) expected.push(706);
      }
    }
    expect(calls.roles).toEqual(expected);
  }
});

test("盐场随工作区宽度排版，展开名单后仍能查看排名", async ({ page }) => {
  await openSaltField(page);
  const group = page.locator(".salt-field-group");
  const checkLayout = async () => {
    await expect
      .poll(() =>
        group.evaluate((root) => {
          const page = document.documentElement;
          const workspace = root.parentElement.getBoundingClientRect();
          const box = root.getBoundingClientRect();
          const sections = root.querySelectorAll(
            ".sub-nav, .warrank-full-container, .header-section, .function-section, .salt-members .scroll, .alliance-tabs-section, .table-container, .salt-table .n-scrollbar-container, .battle-records-content",
          );
          return Math.max(
            page.scrollWidth - page.clientWidth,
            box.right - workspace.right,
            ...Array.from(sections, (el) => el.scrollWidth - el.clientWidth),
          );
        }),
      )
      .toBeLessThanOrEqual(1);
  };

  for (const style of ["样式一", "样式二"]) {
    await group.getByText(style, { exact: true }).click();
    await expect(group.locator(".salt-members")).toContainText("已查 4/4");
    await group.getByText("查看名单").click();
    for (const width of [1440, 768, 375, 320]) {
      await page.setViewportSize({ width, height: 740 });
      await checkLayout();
      const results = group.locator(".table-container");
      await expect(results).toContainText("对手一");
      expect(await results.evaluate((el) => el.clientHeight)).toBeGreaterThan(
        100,
      );
    }
  }
  await page.clock.setFixedTime(new Date(2026, 11, 19, 20));
  for (const name of ["本周盐场战绩", "本月盐场战绩", "盐场地图", "盐场战况"]) {
    await group.locator(".sub-nav").getByText(name, { exact: true }).click();
    await expect(group.locator(".header-title")).toBeVisible();
    if (name.includes("战绩")) {
      await expect(group.locator(".records-list")).toContainText("选手21");
      await checkLayout();
      await group.getByText("样式二", { exact: true }).click();
      await expect(group.locator(".style2-table-wrapper")).toBeVisible();
    }
    if (name === "盐场地图") {
      await page.evaluate(() => {
        const pinia =
          document.querySelector("#app").__vue_app__.config.globalProperties
            .$pinia;
        pinia._s.get("legionWar").validData = {
          legionInfo: { 2: { id: 2, name: "对手一", strongholdId: "1_17" } },
        };
      });
      const map = await group.locator(".mapCanvas").boundingBox();
      const list = await group.locator(".side-info-panel").boundingBox();
      expect(list.y).toBeGreaterThanOrEqual(map.y + map.height - 1);
      expect(map.width).toBeGreaterThan(250);
    }
    await checkLayout();
  }
});
