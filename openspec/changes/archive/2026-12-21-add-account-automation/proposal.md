## Why

多角色玩家在离开网页后仍需要定时处理免费任务，看清缺口，并保留手动接管能力。每个角色的任务、时间与消耗权限需要独立管理，玩家应能在同一张表里分辨未同步、未完成和待领取的项目。

## What Changes

- 主页展示当日矩阵，顶栏保留今日进度、游戏功能、角色管理三个入口。
- 增加独立单用户后台，按角色授权、排期、撤销，持久保存结果。
- 对照官方客户端配置和奖励表提供可检索的任务图鉴。

## Capabilities

### New Capabilities
- `account-automation`: 多角色托管与进度核对。

## Impact

涉及前端导航、共享任务和协议、Node 服务及部署。更新 README.md、docs/README.md、docs/guides/automation.md、docs/reference/game-action-reward-catalog.md 和 docs/reference/game-catalog/rewards.csv。
