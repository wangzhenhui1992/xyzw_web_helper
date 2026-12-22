## Why

等级和关卡可能在后台长连接期间发生变化。用上次保存的数值排除任务时，只有未解锁任务的角色可能一直等不到下一次核验。

## What Changes

- 按已启用的计划和游戏窗口保留检查时间，到点读取当前角色再决定执行哪些任务。
- 未解锁时记录跳过原因和本轮检查时间，下一轮重新核对。保留手动操作和消耗权限的限制。

## Impact

影响托管调度、执行记录与今日进度。更新 README.md、docs/guides/automation.md、docs/reference/game-action-reward-catalog.md 和 account-automation 规格。
