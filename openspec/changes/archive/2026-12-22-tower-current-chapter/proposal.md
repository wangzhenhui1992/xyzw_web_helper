## Why
线上读回显示高层普通塔的奖励记录只有少量条目。逐一枚举从第一章起的缺口会把已通过的历史章节误显示为待领取，还可能向游戏发出过时的领取请求。
## What Changes
仅在普通塔整章完成的节点核对该章奖励，在连接恢复时修正不完整的旧状态。变异塔的累计已领章数规则保持独立。
## Impact
更新普通塔读写校验、进度和测试，在 docs/guides/automation.md 及 docs/reference/periodic-rewards.md 说明待领口径。
