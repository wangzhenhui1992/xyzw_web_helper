## Why

未登录访问首页、控制台和其他前端路由都可以看到账号登录表单。原有短时限速不会跨重启保存失败次数，管理员下次登录时也无法知道停登事件。

## What Changes

- **BREAKING** 常驻服务通过每个安装独有的地址进入。普通访客看不到登录页，直接请求密码接口也不能尝试密码。
- 有效入口连续三次提交错误凭据时，立即暂停新登录三小时。已有会话、游戏扫码权限检查和后台计划保持原有规则。
- 安全提醒持久保存，在已登录的控制台和下次登录后显示，直到本人明确确认。记录最近一次暂停和恢复时间，以及累计未读次数。

## Capabilities

### New Capabilities

- `console-login` 专用入口、密码错误保护与控制台安全提醒。

### Modified Capabilities

无。

## Impact

- 影响工作台 HTTP 入口、账号 SQLite 库、登录表单、账号接口和控制台布局，不修改角色、游戏登录协议或任务计划。
- 同步 `README.md`、`docs/README.md`、`docs/guides/automation.md` 和 `docs/guides/database-workspace.md`，记录新地址管理、锁定范围、恢复和通知确认方式。
