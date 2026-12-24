## Why

同一角色的旧战斗回执不明会盖过已结束的梦境，通用同步缺少原挑战依据。前台和后台判断免费资格的规则不同，会让用户误以为需要反复补做。

## What Changes

- 按角色、周期和任务记录灯神与梦境挑战前的最小证据，兼容明确的两种胜负回执，冲突时只读复核并防止重复出战。
- 暂停已结束的本期梦境排程，恢复后保留历史记录，区分需操作、系统核实、暂时受阻和已结束。
- 统一免费单抽的安全边界，记录题库差异类型，无资格或未答题的提示不引导重复操作。

## Capabilities

### New Capabilities

无新增独立能力。

### Modified Capabilities

- `account-automation` 补充挑战防重、只读核对、免费判断及待办分类规则。

## Impact

涉及托管数据库、排程、执行器、今日进度和本机日常。同步 docs/guides/automation.md、docs/guides/daily-tasks.md、docs/reference/periodic-rewards.md、docs/README.md 与 docs/reports/task-reconciliation.md。
