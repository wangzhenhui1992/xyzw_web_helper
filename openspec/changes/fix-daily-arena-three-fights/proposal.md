## Why

每日任务中的竞技场目前会在完成官方的一次战斗积分任务后结束，未达到用户要求的三次战斗。当前代码把三次执行目标限制为官方任务的剩余次数，合成状态已复现只发送一次战斗请求却报告全部完成，需要将竞技场执行目标与积分领取条件分开。

## What Changes

- 每日任务开启竞技场时，以当天累计完成三次战斗为目标：已完成零、一、二次时分别补三、二、一次，已满三次时跳过。
- 竞技场三次目标独立于官方每日任务条件 `13` 的完成与领奖状态；保留官方配置中的积分任务目标及领取规则。
- 从当前账号的服务器状态判断当日竞技场进度；状态缺失或结果不确定时保留待确认，不能将积分已领取或本地记录当作三次已完成。
- 对齐任务详情、逐次日志和最终结果，避免只完成一次就提示竞技场三次目标已达成。
- 补充次数、重复运行、部分完成及中断场景的回归测试，并更新使用与状态来源说明。

## Capabilities

### New Capabilities

- `daily-arena-completion`: 规定每日竞技场三次目标、按服务器进度补差、与积分任务分离及完成状态展示。当前 `openspec/specs/` 为空，本次新增该行为规格。

### Modified Capabilities

无。

## Impact

- 执行与状态：`src/utils/dailyTaskRunner.js`、`src/utils/dailyTaskState.js`；复用现有连接、账号锁、阵容切换及还原流程。
- 界面：`src/components/Daily/DailyTaskStatus.vue`；展示独立的竞技场三次目标，同时保持官方积分进度的真实含义。
- 测试：`test/dailyTaskRunner.test.js`、`test/dailyTaskState.test.js`、`e2e/daily-tasks.spec.js`，以及调用同一 runner 的批量日常回归用例。
- 文档：新增 `docs/guides/daily-tasks.md`，说明三次目标、补差、开关与未完成原因；新增 `docs/reference/daily-arena-state.md`，记录实现前核实的当日计数来源、日期语义和验证范围；同步 `docs/guides/README.md` 与 `docs/README.md` 的入口。
- 协议：沿用现有竞技场命令；实现前须核实可反映当日实际战斗次数的服务器字段及重置规则，不预设尚无证据的字段名，不以月度计数替代当日计数。
- 范围：修复每日任务及复用同一 runner 的入口；独立批量“竞技场三次”动作、月度竞技场补齐、导航重排和其他日常任务不在本次变更范围。无新增依赖或存储格式迁移。
