## Why

工作台保存游戏账号和托管资料，密码泄露会使他人取得这些资料的访问权。用户希望增加独立的验证器校验，丢失手机也需要可恢复的登录流程。

## What Changes

- 管理员和普通账号都可以在账号面板为本人开启验证器，输入首个有效动态码后生效。
- 已绑定账号每次新登录都要完成第二步。信任设备只延长验证成功后的会话。
- 提供一次性恢复码、更换验证器、更新恢复码和关闭功能。保留原专用地址和密码锁定规则。

## Capabilities

### New Capabilities

- `console-mfa` 工作台多因素认证与找回验证器。

### Modified Capabilities

无。

## Impact

- 影响服务端账号数据库、登录和会话签发、登录表单及账号面板。新增 OTPAuth 依赖。游戏登录、扫码协议和托管调度不变。
- 更新 `README.md`、`docs/README.md`、`docs/guides/database-workspace.md`、`docs/guides/automation.md`，说明启用、登录、遗失恢复、升级和备份。
