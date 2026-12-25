import { expect, test } from "@playwright/test";
import { seedGameRoles } from "./helpers/gameRoles.js";

async function promptFixture(page, respond) {
  await page.setViewportSize({ width: 360, height: 740 });
  await seedGameRoles(page);
  const requests = [];
  let workspaceReads = 0;
  await page.route("**/api/automation/workspace", (route) => {
    workspaceReads++;
    return route.fulfill({ status: 401, json: {} });
  });
  await page.route("**/api/automation/login", (route) => {
    const body = route.request().postDataJSON();
    requests.push(body);
    return route.fulfill(respond(body));
  });
  await page.goto("/");
  const field = (name) => page.getByLabel(name, { exact: true });
  const button = (name) => page.getByRole("button", { name, exact: true });
  async function password(username = "test-user") {
    await field("用户名").fill(username);
    await field("密码").fill("synthetic-password");
    await button("登录").click();
  }
  return { requests, field, button, password, reads: () => workspaceReads };
}

const challenge = "fixture-challenge";
const prompt = { json: { requireMfa: true, challenge, expiresIn: 300 } };

test("首次改密后验证第二因素，切换恢复码时清除动态码，不重传密码或设备选择", async ({
  page,
}) => {
  const { requests, field, button, password, reads } = await promptFixture(
    page,
    (body) => {
      if (body.username)
        return body.newPassword ? prompt : { json: { requireChange: true } };
      return { status: 400, json: { error: "验证未通过，请重试" } };
    },
  );
  await button("登录").waitFor();
  await page.getByLabel(/信任此设备/).check();
  await password();
  await field("新密码").fill("synthetic-new-password");
  await field("确认新密码").fill("synthetic-new-password");
  await button("保存并登录").click();
  await expect(page.getByRole("heading", { name: "二次验证" })).toBeVisible();
  await expect(page.locator("main")).toContainText("test-user");
  await expect(page.locator('input[type="password"]')).toHaveCount(0);
  await expect(page.getByLabel(/信任此设备/)).toHaveCount(0);
  await expect(field("动态码")).toBeFocused();
  await expect(field("动态码")).toHaveAttribute(
    "autocomplete",
    "one-time-code",
  );
  await field("动态码").fill("1234");
  await button("验证并登录").click();
  await expect(page.getByRole("alert")).toContainText("6 位数字");
  expect(requests).toHaveLength(2);
  await field("动态码").fill("001 234");
  await field("动态码").press("Enter");
  await expect(page.getByRole("alert")).toContainText("验证未通过");
  await expect(field("动态码")).toHaveValue("");
  expect(requests[2]).toEqual({ challenge, code: "001234" });
  await field("动态码").fill("004567");
  await button("使用恢复码").click();
  await expect(field("恢复码")).toHaveValue("");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await field("恢复码").fill("abcd-1234 5678-efab");
  await button("验证并登录").click();
  await expect(page.getByRole("alert")).toContainText("验证未通过");
  expect(requests[3]).toEqual({ challenge, code: "ABCD12345678EFAB" });
  expect(reads()).toBe(1);
  await button("使用动态码").click();
  await expect(field("动态码")).toHaveValue("");
  await button("返回登录").click();
  await expect(field("密码")).toHaveValue("");
  await expect(field("用户名")).toBeEditable();
  await expect(field("新密码")).toHaveCount(0);
});

test("二次验证超时和账号限速可重新登录，三小时停登仍生效", async ({ page }) => {
  await page.clock.install();
  const errors = [
    { status: 410, json: { error: "验证已失效，请重新登录" } },
    { status: 429, json: { error: "本账号稍后再试", retryAfter: 300 } },
    {
      status: 429,
      json: {
        error: "暂停登录",
        lockedUntil: Date.now() + 10800000,
        retryAfter: 10800,
      },
    },
  ];
  const { field, button, password } = await promptFixture(page, (body) =>
    body.username ? prompt : errors.shift(),
  );
  await password();
  await expect(field("动态码")).toBeVisible();
  await page.clock.fastForward(301000);
  await expect(page.getByRole("alert")).toContainText("已过期");
  for (const message of ["验证已失效", "本账号稍后再试", "3 小时"]) {
    await expect(field("密码")).toHaveValue("");
    await password(message === "3 小时" ? "second-user" : "test-user");
    await field("动态码").fill("012345");
    await button("验证并登录").click();
    await expect(page.getByRole("alert")).toContainText(message);
    await expect(field("动态码")).toHaveCount(0);
  }
  await expect(button("登录已暂停")).toBeDisabled();
});
