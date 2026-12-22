## Why

浏览器把游戏拒绝和断线合为一种提示。竞技场中断后，已完成的前序任务可能尚未领取积分。周任务、活动、图鉴分散在三个独立页签，切换后需要重新选择角色。

## What Changes

- 区分游戏错误、超时和连接中断，保护没有可靠回执的操作。
- 任务进行期间自动领取已达标奖励，增加独立的批量只领奖模式。
- 将周任务、活动和图鉴合并进角色进度，保留统一筛选与逐角色操作。
- 支持所有本机角色和已授权托管角色同时保持在线，按角色独立重连。

## Impact

涉及任务执行器、浏览器连接、托管记录和进度界面。同步 README.md、docs/README.md、docs/guides/automation.md、docs/reference/periodic-rewards.md 与 account-automation 规格。
