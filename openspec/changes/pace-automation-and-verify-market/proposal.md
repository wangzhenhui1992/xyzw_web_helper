## Why

官方更新配置后，旧版仍能读到黑市货架，但无法用旧版标价核对当前实付金额。多个托管角色同时补做时，旧版的固定发包间隔只在本轮内生效。一个角色被限流后，下一个角色可能立即发送请求。

## What Changes

- 每次购买前根据当前官方商品配置和角色实时货架核对价格。商品、价格或余额无法确认时不买，不放宽角色授权。
- 为托管、今日进度和后台换证增加有下限的随机间隔。在游戏限流时暂缓同一工作台后续任务，记录恢复时间，保留停止和跳过已过期任务的能力。

## Capabilities

### Modified Capabilities

- `account-automation` 增加实时查价和跨角色限流保护。

## Impact

影响 `src/tasks/`、`automation/` 与今日进度的提示。更新 `docs/guides/automation.md` 和 `docs/reference/periodic-rewards.md`，说明实际数据来源、授权边界、等待范围和恢复规则。
