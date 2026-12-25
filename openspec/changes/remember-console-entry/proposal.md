## Why

专用入口标记随普通浏览器会话清除，勾选信任设备时也会和账号会话一起到期。用户用书签再次打开工作台，只看到空 JSON，无法判断下一步。未保存的修改在重登后再次遇到会话失效时也需要继续保护。

## What Changes

- 通过专用地址进入的浏览器独立保留入口标记 90 天。保留现有专用地址、账号会话期限和 MFA 规则。
- 未通过入口的页面请求显示独立、无品牌的 404 页面，接口维持原状态码和 JSON 格式。
- 已进入的浏览器在原页面完成登录，保护需要原账号重试保存的草稿。

## Capabilities

### New Capabilities

- `console-entry-continuity` 记录浏览器的入口访问资格及过期后的原页重登。

### Modified Capabilities

无。

## Impact

影响常驻服务的页面响应、入口 Cookie 和前端登录门禁。无需数据库变更。更新 `README.md`、`docs/README.md`、`docs/guides/automation.md`、`docs/guides/database-workspace.md`。
