# 每日竞技场次数来源

核对日期：2026-12-06。适用于每日任务“当天累计三次，只补差”；不用于统计月度竞技场场次。使用说明见 [每日任务](../guides/daily-tasks.md)。

## 官方来源

本次只读取公开资源，没有连接真实游戏账号。

- 官方 manifest 的 `COMMIT_ID` 为 `dcb37b23`、`codeVersion` 为 `2.48.2`；资源加载方式沿用仓库 `public/game/main.2a00e.js`。
- [game 资源 22c3b](https://xxz-xyzw-res.hortorgames.com/remote/game/index.22c3b.jsc)：`ArenaPanel._leftFreeTimes`、`_isBattleForFree`、`UIHelper.isSomeThingForFreeByServerStaticData` 和 `DateUtil`。
- [TEST_REMOTE_MODULE 资源 dcdf9](https://xxz-xyzw-res.hortorgames.com/remote/TEST_REMOTE_MODULE/index.dcdf9.jsc)：`types-orange` 将 `Statistics.AreaArenaLast` 映射为 `area:arena:last`。
- [JSON 配置 da6870e190](https://xxz-xyzw-res.hortorgames.com/data/da6870e190/config.json)：`arenaMaxFreeNum = 3`；官方每日积分任务 ID 为 `8`、完成条件为 `13`、目标为 `1`。当前版本来源于 [配置版本索引](https://xxz-xyzw-res.hortorgames.com/data/version.json)。

## 字段与判定

读取新鲜 `role_getroleinfo` 响应的 `role`：

| 字段                                | 用途                                                                   |
| ----------------------------------- | ---------------------------------------------------------------------- |
| `dailyTask.dailyTime`               | 当前服务器每日任务的日期边界，单位为秒；沿用每日任务 runner 的跨日检查 |
| `statisticsTime["area:arena:last"]` | 竞技场计数对应的时间戳，单位为秒                                       |
| `statistics["area:arena:last"]`     | 当日已使用的竞技场免费次数，足以判断前三次目标                         |

官方客户端先检查计数时间是否属于服务器当天，然后读取计数；非当天视为零。完整统计映射中的缺失键按零处理。该计数用于决定下一场是否免费，不以胜利次数或每日积分是否已领取为依据。前三次免费，不应仅因背包门票为零而跳过；目标达到三次后本功能不会继续消耗门票。

辅助工具按当前服务器日界线判断 `dailyTime <= timestamp < dailyTime + 86400`。旧时间戳或缺失时间戳表示当天零次；整个统计映射缺失、字段类型错误或未来日期的时间戳表示未知，不发送战斗。进度最多展示 `3/3`，剩余次数为 `max(0, 3 - 当日次数)`。

`dailyTask.complete[13]` 是一次战斗积分条件，`-1` 表示已领奖，均不足以证明三次目标完成。月度 `myArenaInfo.num` 也不用于当天补差。

## 合成快照与验证范围

合成快照共同使用 `dailyTask.dailyTime = 1700000000`、完整的 `statistics` 和 `statisticsTime` 对象；以下时间均为测试值：

| 计数   | 对应时间戳   | 积分条件 13 | 三次目标与剩余次数    |
| ------ | ------------ | ----------- | --------------------- |
| 键缺失 | 键缺失       | `0`         | `0/3`，补三次         |
| `1`    | `1700000010` | `-1`        | `1/3`，补两次         |
| `2`    | `1700000010` | `1`         | `2/3`，补一次         |
| `3`    | `1700000010` | `-1`        | `3/3`，不再战斗       |
| `3`    | `1699999999` | `0`         | 已跨日，`0/3`，补三次 |

公开客户端已核实字段、缺失键默认值、免费次数及日期判定方式。合成回归测试覆盖补差、结果确认和失败分支；真实账号的战斗后计数更新、断线后的回读及特殊开放限制仍需在用户授权范围内实测，不能把本记录当作真实服务器写操作验证。
