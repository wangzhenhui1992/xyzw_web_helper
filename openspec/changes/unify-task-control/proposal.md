## Why

从今日进度进入游戏会丢失任务，手动结束也不等于交还。并发批量、旧计划、不同入口的默认消耗及未确认的数据库写入会改变用户没有选择的角色、资源或数据。

## What Changes

- 从角色任务直达手动工具、单次执行和持续计划。交还先核实，提供可恢复的今日进度、筛选、草稿与执行记录。
- **BREAKING** 后台对执行、计划保存及批量设置校验角色与授权快照。升级时前后端一起更新，过期页面需要重新确认。
- 固定批量执行目标，区分后台接收与本页运行，提供逐角色结果。所有有风险的补差消耗先说明范围、再确认。
- 分开选中、保存、同步、托管和撤销。修复空导入覆盖、失败报成功、慢轮询、续期与个人资料入口问题，改善手机操作。

## Capabilities

### New Capabilities

- 无，沿用现有多角色能力。

### Modified Capabilities

- `account-automation` 增补角色任务交接、执行与数据一致性、跨页恢复、账号与批量操作要求。

## Impact

影响 Vue 今日进度、游戏工具、批量、资料导入与账号页，自动化服务的排程、接管和授权校验，单元及模拟浏览器用例。更新 docs/guides/automation.md、docs/guides/database-workspace.md、docs/guides/daily-tasks.md、docs/guides/task-copy.md、docs/guides/README.md、docs/README.md、README.md，并在 docs/reports/ 下记录本次验收范围。不引入游戏新协议及生产数据。
