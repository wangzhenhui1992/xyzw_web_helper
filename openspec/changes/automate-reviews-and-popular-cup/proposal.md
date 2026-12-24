## Why

旧版灯神记录缺少战前依据，必须用户逐号点击核实。短暂断线或交还失败也可能让托管一直等待人工同步。盐杯只能逐号选择单一结果，不能跟随每场票数。

## What Changes

- 托管按角色合并未确认的结果，自动读取可确认的进度并有限重试。未核实的写入不重发，保留历史与已暂停计划。
- 首页只提示真正需要本人处理的事项，自动处理、暂无结论和历史记录在详情中查看。
- 盐杯增加按对阵判断的「从众」策略，明确数据来源。保留主胜、平局和客胜。

## Capabilities

### New Capabilities

无新增独立能力。

### Modified Capabilities

- `account-automation` 增加自动同步与按票数选择盐杯竞猜的要求。

## Impact

涉及调度、只读执行、工作台、托管计划、批量任务及回归用例。同步 docs/guides/automation.md、docs/guides/task-copy.md、docs/reference/periodic-rewards.md 和 docs/guides/daily-tasks.md。在 docs/reports/automatic-progress-and-salt-cup.md 记录升级演练及协议限制，更新 docs/README.md。
