## Why

后台每轮结束都会断开，网络故障只能等下一个计划。浏览器手动同步新建连接时还会把 Vue 代理误判成连接已被替换。

## What Changes

- 为定时托管角色复用游戏连接，在前台接管、暂停和撤销时释放。
- 限制每轮重连五次，连续失败后等待一小时，按角色显示下次重连时间。
- 修复本机同步和清理时的连接身份判断。

## Impact

涉及托管服务、角色状态、今日进度和连接存储。更新 README.md、docs/guides/automation.md 及 account-automation 规格，核对 docs/README.md 索引。
