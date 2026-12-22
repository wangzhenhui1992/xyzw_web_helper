## Why

实服商品表返回编号、已购数和折扣，缺少画面位置。开箱错误 400122 无官方解释，普通塔长时间连战也遇到限流。

## What Changes

- 新增按配置第 1 件购买的独立授权，保留原来的首格限制。
- 核实开箱错误后的库存与进度，补充普通塔战前余额刷新、长轮次间隔及挂机冷却。

## Impact

涉及 account-automation。更新 README.md、docs/guides/automation.md、docs/reference/game-action-reward-catalog.md 和 docs/reference/periodic-rewards.md。
