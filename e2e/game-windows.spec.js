import { expect, test } from "@playwright/test";
import { fixtureRoles, seedGameRoles } from "./helpers/gameRoles.js";

for (const multi of [false, true])
  test(`${multi ? "多开" : "单开"}窗口等待接管、独立续租并在离开后交还`, async ({
    page,
  }) => {
    const records = await seedGameRoles(page, { selectedTokenId: "role-a" });
    for (const role of fixtureRoles()) {
      const key = `bin:${role.id}`;
      records.set(key, {
        key,
        revision: 1,
        value: JSON.stringify({ id: role.id, data: { b64: "cGwBAgM=" } }),
      });
    }
    const holds = [];
    const released = [];
    const grant = Promise.withResolvers();
    let lose = false;
    await page.route("**/api/automation/hold", async (route) => {
      const body = route.request().postDataJSON();
      if (!body.game) return route.fallback();
      holds.push(body);
      await grant.promise;
      if (lose && body.id === "role-a")
        return route.fulfill({ status: 409, json: { error: "模拟接管过期" } });
      return route.fulfill({ json: { ok: true, window: true } });
    });
    await page.route("**/api/automation/release", (route) => {
      released.push(route.request().postDataJSON());
      return route.fulfill({ json: { ok: true } });
    });
    await page.route("**/game/*.html*", (route) =>
      route.fulfill({ contentType: "text/html", body: "<p>本地模拟游戏</p>" }),
    );
    await page.clock.install();
    await page.goto("/tokens");
    if (multi) {
      for (const role of fixtureRoles())
        await page
          .getByRole("checkbox", { name: `选择 ${role.name} 批量进入游戏` })
          .check();
      await page.getByRole("button", { name: /批量进入游戏（2）/ }).click();
    } else
      await page.getByRole("button", { name: "打开游戏", exact: true }).click();
    const count = multi ? 2 : 1;
    const frames = page.locator("iframe");
    await expect.poll(() => holds.length).toBe(count);
    await expect(frames).toHaveCount(0);
    grant.resolve();
    await expect(frames).toHaveCount(count);
    for (let n = 1; n <= 4; n++) {
      await page.clock.fastForward(30000);
      await expect
        .poll(() => holds.filter((x) => x.renew).length)
        .toBeGreaterThanOrEqual(n * count);
      await expect(frames).toHaveCount(count);
    }
    if (multi) {
      lose = true;
      await page.clock.fastForward(30000);
      await expect(frames).toHaveCount(1);
      await expect(frames).toHaveAttribute("title", /小号/);
      await expect.poll(() => released.map((r) => r.id)).toEqual(["role-a"]);
    }
    await page.getByRole("button", { name: /← 返回/ }).click();
    await expect(frames).toHaveCount(0);
    await expect.poll(() => released.length).toBe(count);
    for (const row of released)
      expect(row.owner).toBe(holds.find((h) => h.id === row.id).owner);
  });
