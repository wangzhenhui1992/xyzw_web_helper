import { expect, test } from "@playwright/test";
import { defaults, gameDay } from "../src/tasks/plan.js";
import { seedGameRoles } from "./helpers/gameRoles.js";

test("从梦境进度格单独选将，核实阵容后显示人数、当前层和继续推进", async ({
  page,
}) => {
  await seedGameRoles(page);
  const now = Date.parse("2026-12-23T11:30:00+08:00");
  await page.clock.setFixedTime(new Date(now));
  const day = gameDay(now);
  const requests = [];
  const view = {
    day,
    updated: now,
    locks: {},
    states: [],
    passes: {},
    dream: "",
  };
  const plan = { ...defaults(true), enabled: true, tasks: ["dream-team"] };
  await page.route("**/api/automation/*", (route) => {
    const op = route.request().url().split("/").at(-1);
    if (op.startsWith("workspace")) return route.fallback();
    if (op === "run") {
      requests.push(route.request().postDataJSON());
      view.dream = "本期已选将";
      view.dreamTeam = { ids: [107, 108, 109, 110, 111], floor: 9 };
    }
    if (op !== "status") return route.fulfill({ json: { ok: true } });
    return route.fulfill({
      json: {
        day,
        runs: [],
        roles: [
          {
            id: "role-a",
            name: "梦境主号",
            gameId: "111",
            plan,
            view,
            upcoming: { "dream-team": now + 18 * 60000 },
          },
        ],
      },
    });
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.goto("/");
  const cell = button("梦境主号 咸王梦境");
  await expect(cell).toHaveText("待选将");
  await cell.click();
  await expect(page.locator(".n-drawer")).toContainText("11:48");
  await button("选将并推进").click();
  await expect(page.locator(".n-dialog")).toContainText("同级优先红淬");
  expect(requests).toEqual([]);
  await button("确认执行").click();
  await expect
    .poll(() => requests)
    .toEqual([{ id: "role-a", mode: "dream-team" }]);
  await expect(cell).toHaveText("已选5人");
  await expect(page.locator(".n-drawer")).toContainText(
    "第 9 层 · 吕布、华佗、甄姬、黄月英、孙策",
  );
  await expect(button("推进一轮")).toBeVisible();
});
