## Why
首轮上线后观察到已通章角色返回的是秒级领奖时间，原有布尔状态校验把这些记录标为未知。需要避免重复领奖，并让后台重连时能复用角色核验结果补全当日缺失的普通塔进度。
## What Changes
支持已发生的秒级时间标记。按授权复用当日同角色连接核验，保留已执行时段和历史记录。
## Impact
修复普通塔状态判断与后台连接后的读模型，更新 docs/reference/periodic-rewards.md 和 docs/guides/automation.md。
