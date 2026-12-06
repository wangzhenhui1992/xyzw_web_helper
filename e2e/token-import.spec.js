import { expect, test } from "@playwright/test";

test("新用户从首页进入合并页面并切换导入方式", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "专业的游戏管理平台" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "立即开始" }).click();

  await expect(page).toHaveURL(/\/admin\/game-features\?manage=true$/);
  await expect(
    page.getByRole("heading", { name: "游戏功能", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("complementary", { name: "角色列表" }),
  ).toBeVisible();
  await expect(page.getByPlaceholder("粘贴Token字符串...")).toBeVisible();
  await page.getByText("URL获取", { exact: true }).click();
  await expect(page.getByPlaceholder("输入API接口地址...")).toBeVisible();
  await expect(page.getByPlaceholder("粘贴Token字符串...")).toHaveCount(0);
});
