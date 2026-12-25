## Why

多个区服角色的登录资料可以共享一个编号。旧版续期把它直接与游戏内角色编号比较，错误拦截了已授权的角色。扫码选择也会拒绝仅含结构化凭据的响应。另有调度器启动每轮清理时遇到数据库锁就退出的问题。

## What Changes

- 区分登录编号和游戏角色编号，结构化续期只接受该角色已成功验证过的不同登录编号。游戏身份验证通过前不得提交新凭据或执行任务。
- 对本次升级前误拒的已授权角色安排一次提前复查，沿用调度队列、前台保护和真实身份验证。
- 扫码添加保留所选区服的独立身份和授权边界。
- 数据库短时争用允许有限等待，仍繁忙时暂缓本轮调度。保留其他异常。
- 前台快速交还时允许取消初始化查询，保留对待发送和等待回执的写操作的保护。

## Capabilities

### Modified Capabilities

- `account-automation` 增加多区服登录凭据处理、旧版错误恢复、调度锁冲突和前台交还的场景。

## Impact

影响 `automation/` 中的托管、重连、调度、`src/tasks/foreground.js` 的前台交还和 `src/views/TokenImport/` 的扫码选择。调度数据库升级标记推进到第 2 版，保留原计划和凭据。更新 `docs/guides/automation.md`、`docs/guides/database-workspace.md`、`docs/README.md`，在 `docs/reference/role-identity.md` 记录登录编号与游戏内角色编号的核验依据。
