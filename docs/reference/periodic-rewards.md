# 周期奖励协议与状态

本页记录独立周期任务使用的真实命令、状态字段和验证边界。调用方式见[周期任务使用说明](../guides/periodic-tasks.md)，新增协议的开发流程见[游戏功能开发指导](../development/feature-protocol-dev-guide.md)。本轮取证没有向真实账号发送游戏命令。

## 统一进度与领奖校验

- `overview-sync` 只读角色、通行证周任务、活动和赛程。单独同步周任务和活动仍可用。过期时段的活动不再计入可领数。
- `all` 和 `rewards` 按角色已有授权，在任务前后核对积分和宝箱。`task_claimdailypoint` 用配置任务 ID，不能用完成条件代替。日奖励使用 `task_claimdailyreward` 的 `rewardId: 0`，周奖励通过 `task_claimweekreward` 逐档领取。每次回读同一角色、当日状态和对应领取标记，跨周时不沿用旧档位。未确认的档位同轮不重复请求。
- `rewards` 使用独立白名单，排除深海扫荡、竞技场、扭蛋、营地挑战、竞猜和消耗项。活动领取仍按各自的命令和回执判断，实际结果以本服为准。
- 2026-12-22 使用合成数据验证业务拒绝、真实连接生命周期的模拟中断、首场竞技达标、日周档位和只领奖范围。执行记录只留数字错误码和安全摘要。无回执不会标记为已到账。

## 证据来源

核实日期：2026-12-06。客户端热更版本和配置版本分开记录，避免把 APK 版本等同于当前在线客户端版本。

| 来源 | 版本或位置 | 用途 |
| --- | --- | --- |
| 官方 [manifest](https://xxz-xyzw.hortorgames.com/login/manifest?platform=hortor&version=0.36.0-android) | 请求版本 `0.36.0-android`；返回 `COMMIT_ID=ab3862b3` | 确认当前远端代码版本 |
| 官方[游戏代码包](https://xxz-xyzw-res.hortorgames.com/remote/game/index.325f3.jsc) | `game=325f3` | `DailyTaskModule`、`GenieModule`、`MergePlayModule`、`MPData`、`LegacyModule`、`LegacyMainPanel`、`LegacyTimeData`、`LegacyScheduleData`、`EvoTowerMissionData`、`FishingActivity`、`ArenaBattleActivity` |
| 官方[生成协议包](https://xxz-xyzw-res.hortorgames.com/remote/TEST_REMOTE_MODULE/index.4a0ef.jsc) | `TEST_REMOTE_MODULE=4a0ef` | `data-index` 中的服务、响应和字段定义 |
| 官方[完整配置](https://xxz-xyzw-res.hortorgames.com/data/da6870e190/config.json) | `da6870e190` | `WeekLimitConf`、`EvoTowerTaskConf`、`EvoTowerScheduleConf`、`ActMergeConstant`、`LegacyConstant`、`LegacyDreamDustConf`、`LegacyScheduleConf`、`ConstantConf` |
| 官方[客户端配置资源](https://xxz-xyzw-res.hortorgames.com/remote/config/import/18/185ae3cd-fd69-4c4b-b2c9-b24af68d82f4.96405.json) | `config=01298` | 完整配置缺少 `MonthActivityConf` 时，核对月度目标配置 |
| 官方 [Android 0.36.0 APK](https://xxz-xyzw-res.hortorgames.com/xyzw_android/20260924172834-android_0.36.0_Release_1278ee41.apk) | 包内 `game/index.1f870.jsc` | 已移除的旧宝库 `BossTowerData` 参考；不作为当前仍开放的证据 |

公开 `.jsc` 使用仓库现有 `public/game/main.2a00e.js` 的加载解码方式进行只读取证。运行时通过配置加载器获取配置，不把这里记录的奖励阈值当作永久常量。

## 排程与开放时间

按官方 [配置版本](https://xxz-xyzw-res.hortorgames.com/data/version.json) 对应的 [`da6870e190` 数据表](https://xxz-xyzw-res.hortorgames.com/data/da6870e190/config.json)核对。游戏配置决定何时可参与，助手在开放范围内安排检查。下列提前量与复查间隔属于[后台排程策略](../guides/automation.md#自动排程)。图鉴快照用于查看赛程，写操作仍需按游戏配置和角色状态校验。

- 周活跃、通行证和深海灯神按北京时间周一 00:00 划分周次。深海周内可补。扭蛋按 `GachaConstant.gachaFreeDay` 和 `gachaFreeNum` 判断，当前为周二、四、六各一次。
- 功法用 `LegacyScheduleConf` 的赛季，寻宝与怪异塔分别用 `EvoTowerScheduleConf` 的 `evoGachaStart / evoGachaEnd` 和 `evoTowerStart / evoTowerEnd`。三项各自截止前 30 分钟补查。寻宝每 3 小时积累、上限 10 点，后台每 6 小时核对时仅收实际可领数量。
- 蟠桃比赛日取 `PayLoadScheduleConf.serverDate`，`PayLoadConstant.matchStartTime` 为 20 时，`totalTime` 为 1,800 秒。赛后 10 分钟查奖，晚间仍查角色任务和积分状态。比赛结束时间不能推算领奖截止时间。
- 营地挑战和领奖分别校验。挑战限赛季周二至四 10:00～22:00，赛季内每天 22:10 的任务和声望核对只查奖。盐山按每场 `fightTime` 提前 60 和 15 分钟检查，实际提交前还要核对当场开始和截止时间。

## 共同约定

- 本页响应路径均从已拆出的 `body` 开始；`role_getroleinfo` 中角色数据为 `role`。
- `now()` 为毫秒，来自本轮新关联响应的服务器时间和接收后的经过时长。首次角色查询不能只沿用旧会话的缓存时间；时间未知或客户端／socket 变更时暂停该轮写入。日期和周界按 GMT+8；周一 00:00 开始新周。
- 配置表为以 ID 为键的 JSON 对象，常量配置为直接对象。缺表、缺必要字段、无效数值不能当作零进度。
- 有效计数映射中的缺失键，只有在官方客户端明确按零处理时才使用零值；缺少整个映射时暂缓。
- 写命令成功响应只是发送成功的依据。需要重新查询并观察对应领取状态，才返回 `completed`；没有可领内容返回 `skipped`，状态不完整或回读未确认返回 `deferred`。`claimed` 统计确认的领取操作次数。
- 写命令不自动重试。停止与账号互斥由任务执行器处理，已经发送的领取允许完成必要的回读。

## 周积分奖励

| 项目 | 协议与字段 |
| --- | --- |
| 查询 | `role_getroleinfo {}` → `role.dailyTask` |
| 积分 | `dailyTask.weekPoint` |
| 周期 | `dailyTask.weekTime`，领取前后保持相同；同时核对 GMT+8 周界 |
| 已领取 | `dailyTask.weekReward[rewardId]`，布尔值 |
| 阈值 | `WeekLimitConf[rewardId].limit` |
| 领取 | `task_claimweekreward { rewardId }` |
| 确认 | 再查角色，确认同一周的目标 `weekReward[rewardId] === true` |

当前 `DailyTaskModule` 使用 `weekPoint` 和 `weekReward` 构建 `WeekLimitConf` 奖励链，并调用 `TaskService.claimWeekReward({ rewardId })`。仅领取积分已达标且尚未领取的档位。

## 多角色周任务与活动

2026-12-21 对照[配置与奖励来源](game-action-reward-catalog.md#周常和限时活动的补充核对)、仓库已有消息映射和游戏功能调用，整理以下核对路径。配置表和界面展示可离线复核。响应字段是当前实现的预期结构，测试采用合成数据，尚需在本服核实对应活动、字段类型、开服条件和到账结果。

- `weekly-sync` 和 `events-sync` 只读。按组补领 `weekly` 或 `events` 时，`src/tasks/run.js` 只调度该组已启用的免费任务，重新读取角色身份、游戏日和进度。周活跃校验 `dailyTask.weekTime` 在北京时间本周一零点至当前时间内。过期或未知周状态不用于发奖。
- `src/tasks/cycles.js` 的通行证周任务先取 `activity_get` 的 `activity.warOrderActivityInfo`，与 `BattlePassMissionConf` 的周任务活动 ID 取交集，再用 `activity_warorderget { actId }` 查询 `activity.warOrderActivityInfo[actId]`。仅在 `weekTime` 属于本周、`complete[missionId]` 已达 `completeValue` 且尚未领取时发送 `activity_warordertaskclaim { actId, missionId }`。再读同一活动，同一周标记下 `taskClaimed[missionId] === true` 才计入已领。周任务明细展示最后一次查询的计数和领取标记。任务名按本次核对的条件编号显示，未知条件保留任务 ID。经验数取配置值，不代做消耗任务或购买通行证。
- 蟠桃大会查询 `legion_getpayloadtask` 的 `payloadTask`。按 `taskMap` 各项的 `typ` 匹配 `PayLoadTasks.payLoadTaskType`，满足 `claimedProgress < taskPara <= progress` 才发送 `legion_claimpayloadtask { taskId }`。积分按 `legionPoint`（组 1）和 `selfPoint`（组 2）对照 `PayLoadTaskProgress.taskPointRequire`，超过 `progressMap[组号]` 的达标档可发送 `legion_claimpayloadtaskprogress { taskGroup }`。每次发出后重读状态，检查同类任务的已领进度或对应积分组的标记。跨周、俱乐部标记改变或回读不明确时停止该项。批量工具和工作台共用这段逻辑。
- 篝火营地只读同步核对 `club_getinfo` 的 `siege`，声望看 `level` 与 `levelReward`，当日任务看 `taskResetTime`、`taskProgress` 和 `taskClaimedMap`。补领只调用营地领奖，挑战必须单独开启。怪异寻宝、怪异塔和功法探索用下文对应玩法的时间窗和领取条件，只读时在发送领取命令前返回可领状态。
- 轮换周与十殿的手动核对标记独立保存在个人数据库。调度器不读取这些标记，也不根据赛程快照判断角色已达标。

## 营地挑战和竞猜

2026-12-21 对照[公开赛程及奖励](game-action-reward-catalog.md#探索和赛事补充核对)、既有营地挑战和盐山工具，新增 [contestTimes.js](../../src/tasks/contestTimes.js) 和 [contests.js](../../src/tasks/contests.js)。客户端静态排期用于显示，执行时重新读取配置版本及角色状态。以下字段按仓库已有协议路径和合成数据验证，尚未在实际账号上操作。

### 篝火营地

- `camp-attack` 与 `camp` 分别控制基础挑战和领奖。`events-sync` 复用 `club_getinfo` 读取状态，`events` 不发起挑战。单独执行挑战时，只有托管计划也开启了 `camp` 才在挑战后尝试领奖。
- `ClubWarScheduleConf` 的起止日均按北京时间包含当天。核对 `ClubWarConstantConf` 的基础次数 10、胜场 3、对战时段 36000～79200 秒，并核对周二到周四。当周一的 `YYMMDD` 与 `club.phase` 一致，`club.members` 包含该角色且 `club.oppoMap[星期].defenders` 已下发才选对手。
- 个人进度来自 `siege.attackMap[今日 YYMMDD]` 的 `attackCnt` 和 `aSuccessCnt`。缺少整个映射暂缓，有映射但无当日键沿用原工具的首次挑战语义。按 `campSettings` 选择区域、守卫、难度、敌方阵容和己方预设阵容。托管默认阵容 1，无特权加场，不调用购买接口。
- 复用 [campChallenge.js](../../src/utils/campChallenge.js) 的 `club_gettargetteam`、`presetteam_getinfo` 和 `club_attack`。每次发起前复核时间及 `useItem === false`，再查 `club_getinfo`，要求次数增加 1，胜场不变或增加 1。结果不明确时停止该项。

### 逐鹿盐山和盐杯

- 盐山按 `ApexScheduleConf` 的赛季、期次与日期处理第 4～10 阶段。起点是 `serverDate` 北京时间零点，同日同一期还有前场时改用其 `endTime`，截止于 `fightTime`。按 `advanceNum` 限制名额，季军赛为 1。前端使用 `apexStageMap` 快照，服务使用实时配置。
- `apex_getroleinfo` 返回的 `apexRoleInfo.guessMap[scheduleId]` 包含已选队伍。整张表缺失时不提交。分页查询 `apex_getguesslist { scheduleId, idx }` 的 `apexGuessList`，使用与游戏功能共用的 [apexPicks.js](../../src/utils/apexPicks.js) 筛选双方。只有未选对阵且双方 `cheerCnt` 有效并有唯一领先方，才考虑发送 `apex_guess { teamId }`。发出前再次检查截止时间，每次提交后核对原记录保留且仅新增目标队。没有确认时不继续，不调用 `apex_vote`。
- 盐杯使用 `FootballMatchScheduleConf.betStart` 和 `betEnd` 判断时段，仅在开放时通过 `saltcup26_getbetinfo` 查询 `roleData.betRecord[赛程 ID]`。仅认可 `pick` 为 0～3 的对阵，0 为未选。托管和进度页均不发送 `saltcup26_placebet`。

## 深海灯神每周免费扫荡

任务 ID：`deep-sea`。实现见 `src/utils/periodicResourceTasks.js`。

`GenieModule.isSweepFree` 对深海阵营 `5` 使用周重置，对其他阵营使用日重置。深海免费次数在周中也可以补领；不能用“今天是否周一”作为领取资格。

1. 查询 `role_getroleinfo {}`。`role.genie[5]` 存在且为非负整数表示已有可扫荡层索引；缺少该阵营表示尚不可扫荡。
2. 免费次数键为 `genie:daily:free:5`。`role.statisticsTime[key]` 是**秒**，`role.statistics[key]` 是次数。只有时间属于本周且次数至少为 `1`，才是本周已经用过免费机会。
3. 本周未使用免费次数时发送 `genie_sweep { genieId: 5, sweepCnt: 1 }`。
4. 重新读取角色，确认同一个周周期内免费次数至少为 `1`。请求期间跨周、回读缺字段或计数未改变时暂缓。

此任务不读取扫荡券存量来决定次数，不发送购买命令，也不把服务器返回成功直接记为完成。字段缺失或异常时不会尝试扫荡。

## 怪异寻宝累计免费能量

任务 ID：`weird-tower-free`。对应怪异塔活动关联寻宝中的免费积累，使用 `mergebox` 协议。

| 项目 | 协议与字段 |
| --- | --- |
| 开放窗口 | `EvoTowerScheduleConf.evoGachaStart <= now / 1000 < evoGachaEnd` |
| 查询 | `mergebox_getinfo { actType: 1 }` → `mergeBox` |
| 活动类型 | `mergeBox.actType === 1` |
| 棋盘身份 | `mergeBox.actId`，如 `251212`；不是 `EvoTowerScheduleConf.id` |
| 可领取 | `mergeBox.freeEnergy > 0` |
| 领取 | `mergebox_claimfreeenergy { actType: 1 }` |
| 确认 | 再查相同 `actType`、相同 `actId`，`freeEnergy` 比领取前降低，且未越过本次活动结束时间 |

`MPData.canClaimFreeRewards` 直接判断 `freeEnergy > 0`，`MergePlayModule.sendClaimFreeEnergy` 用响应的 `mergeBox` 更新状态。当前 `ActMergeConstant` 的免费积累间隔为 `freeConsumeItemValue=10800` 秒，上限为 `freeConsumeItemMaxValue=10`；客户端以 `freeEnergyRTime` 秒字段显示下一次积累时间。本任务使用查询返回的可领数量，不按本地经过时间推算额外免费次数。

回读数量未降低时保留为 `deferred`；即使这可能是领取和补充恰好同时发生，也不凭推测标记成功。任务不执行开箱、合成或消耗寻宝道具。

## 功法探索挂机残卷

任务 ID：`legacy-hangup`。查询 `legacy_getinfo {}`，响应对象是 **`roleLegacy`**。

| 字段或配置 | 单位与作用 |
| --- | --- |
| `roleLegacy.scheduleId` | 功法赛季 ID，须与当前 `LegacyScheduleConf.id` 一致 |
| `LegacyScheduleConf.legacyStart / legacyEnd` | 秒，公开赛季起止时间 |
| `roleLegacy.hangUpBeginTime` | **毫秒**，`0` 表示探索未开始 |
| `roleLegacy.produceLevelId` | 当前生产等级，对应 `LegacyDreamDustConf` |
| `roleLegacy.produceItemCnt` | 客户端显示生产升级进度使用的累计产量 |
| `LegacyConstant.minDreamDustCollect` | 秒，当前为 `60`，领取最短间隔 |
| `LegacyDreamDustConf.produceSpeed` | **毫秒/份**，例如等级 `1` 为 `257142` |
| `LegacyDreamDustConf.produceTimeMax` | 秒，当前基础积累上限为 `21600` |

`LegacyMainPanel` 按 `now - hangUpBeginTime` 检查最短领取间隔；预计产量为 `floor(累计毫秒 / produceSpeed)`。`LegacyTimeData` 的“已满”状态另使用基础上限及特权 `collectTimeAdd` 秒值。领取不要求等待积累到上限。

进度页按 `floor(min(累计毫秒, produceTimeMax × 1000) / produceSpeed)` 计算基础产量，另显示预计存满时间，不计特权增加的容量。领取成功后只有回执中可识别的残卷才显示到账数量。已启用 `legacy-hangup` 的托管角色在赛季内从 00:05 起每 6 小时自动检查，不需要另开加收选项。

本任务要求当前处于公开赛季、服务器赛季一致、探索已经开始、经过最短间隔且至少生产一份，再发送 `legacy_claimhangup {}`。没有开始探索时返回 `skipped`；本入口不发送 `legacy_beginhangup`。白名单提前开放窗口不作为公开自动领取窗口。

领取后重新查询 `legacy_getinfo`。同一赛季内，以下任一观察可以确认结果：

- `produceItemCnt` 比领取前增长；
- 领取响应明确包含正数量的 `LegacyConstant.dreamDustItemId` 奖励，且回读的 `hangUpBeginTime` 清零或推进。

**待实测边界：**客户端包含领取前条件和状态字段，不包含服务端执行 `claimHangUp` 后的具体转换逻辑。上述确认要求可观察的持久状态变化；仅有奖励弹窗数据、只有成功响应、状态保持不变或跨赛季，都不会记为完成。实际服务端采用哪种转换，以及是否还存在其他有效转换，需真实账号验证后再扩展。

## 两塔章节奖和普通塔挑战

配置依据为上文的 `da6870e190` 与客户端配置包 `71fa9`。普通塔和怪异塔的鱼干自然恢复上限均为 10，每 1,800 秒恢复 1 份。通章补给可超过上限。余额不标明来源，普通塔出战需另行授权。两塔都不发送购买或换阵命令。[操作与时间](../guides/automation.md#咸将塔和变异咸将塔)

- **普通塔 B18**。读取 `ModuleConf[10003]`、`role.levelId` 和同角色当天的 `role.tower.{id,energy,reward}`。已过层数从 0 起算，章节号为已过层数除以 10 向下取整，上限来自连续的 `TowerReward`，当前有 450 章。已通章节的领奖标记可为已发生的 Unix 秒级时间戳，兼容布尔或 0/1 标志。未来时间、毫秒值及越界章号都需重新核对。实服高层角色只返回少量领奖记录。参照游戏错误 1500040 和原爬塔工具，未领上座塔奖励时不能继续。仅在已过层数为 10 的正整数倍且本章无已领标记时发 `tower_claimreward({rewardId})`，章号等于已过层数除以 10。回读必须保持层数且该章已领，允许更早的记录移出映射。
- **普通塔挑战**。单独勾选 `tower` 才允许开战，`tower-rewards` 控制章奖。后台每小时第 12 分安排一轮，有效 55 分钟且不跨午夜。手动和自动均逐场发 `fight_starttower({battleVersion})`，发包前核验身份、游戏日、取消状态和适用的时段。每场后重新读取同角色进度。`battleData.result.sponsor.ext.curHP` 为正且通关层数恰好加 1 确认胜利，为 0 且层数不变确认战败。每场须确认鱼干减少 1 条，确认战败也会继续。
- **补给和轮转**。每章可补 10 条，允许刚通过整章时战后净增 9 条，或领取章奖后增加 10 条。同一章不允许两次补给。仅使用实际回读余额，余额归零不等待恢复。每五场若有其他排队角色则先让出执行机会，恢复前核对身份、层数、章奖和余额。回执异常、停止或时段结束时不再发起挑战。轮转不创建新执行记录，已开始的时段重启不重放。
- **变异塔 A07**。官方名为怪异咸将塔。按 `ModuleConf[10137]` 校验主线门槛，在唯一有效的 `[evoTowerStart, evoTowerEnd)` 窗口内调用 `evotower_getinfo`。对照 `EvoTowerReward` 的 100 章，使用 `evoTower.towerId`、`energy`、`rewardTowerId` 分别确定已通过层数、怪异鱼干和已领章数。每次 `evotower_claimreward({})` 后复查已领章数恰好加 1、层数不变，逐笔检查截止时间。旧工具固定填写胜场，没有可信战果依据，托管不会调用准备战斗或结算命令。
- **验证范围**。命令和字段参照仓库的塔功能、事件监听及批量任务。新增测试用合成角色和回执验证授权、跨期、重复领取、写后进度和异常停止。后台只读核验观察到普通塔已领奖映射中的秒级时间戳。复用角色核验时，仅补齐同一角色当日快照中缺失的普通塔进度或修正旧版多章待领数，保存前再次核对角色、连接、计划和原快照。真实战斗回执、变异塔奖励标记和到账时序仍需对应角色验证。缺字段、赛程冲突或状态不一致时保留待核对结果。

## 怪异塔日任务与军团协作任务

任务 ID：`weird-tower-tasks`。查询 `evotower_getinfo {}` → `evoTower`，开放窗口是 `EvoTowerScheduleConf.evoTowerStart / evoTowerEnd` 秒字段。

| 任务 | 进度 | 已领取 | 写命令 |
| --- | --- | --- | --- |
| 日任务，`EvoTowerTaskConf.taskType === 1` | `evoTower.taskMap[YYMMDD][taskId]` | `evoTower.taskClaimMap[YYMMDD][taskId]` | `evotower_claimtask { taskId }` |
| 军团协作，`taskType === 2` | `evoTower.legionTaskMap[taskId]` | `evoTower.legionTaskClaimMap[taskId]` | `evotower_claimlegiontask { taskId }` |

`EvoTowerMissionData` 对每项使用配置的 `Id` 和 `taskPara`：进度至少达到 `taskPara`、且对应领取映射值未标记时才能领取。映射中的值为数字，非零领取值表示已经领取；此处不同于周积分的布尔映射。日键来自客户端 `DateUtil.getFormatBySecond(serverTime, 11)` 的 `YYMMDD` 格式，助手按 GMT+8 生成。

当前日任务 ID `1 / 2 / 3` 的目标分别为 `3 / 6 / 10`，军团协作任务为 ID `4–9`。这些 ID 和目标从官方配置获取，不能用全局战斗次数替代各任务映射。领取后重新读取对应领取映射确认。军团协作的 `claimLegionTask` 是独立服务方法，不能混用日任务的 `claimTask`。

## 月度普通捕获、高级捕获与竞技场

任务 ID：`monthly-progress`，为**只读状态核验**。

查询 `activity_get {}` → `activity`：

| 月度事项 | 状态路径 | 当前 `MonthActivityConf` 目标 |
| --- | --- | --- |
| 普通捕获 | `activity.myMonthInfo[2]` | `80 / 160 / 240 / 320` |
| 高级捕获 | `activity.myMonthInfo[3]` | `40 / 80 / 120 / 160` |
| 竞技场 | `activity.myArenaInfo` | `60 / 120 / 180 / 240` |

三类状态的生成类型均为 `GDTotalRewardInfo`，字段包括 `num`、`rounds`、数字映射 `complete` 和**秒**单位的 `openTime`。活动周期以服务器状态为准，不按每月 1 日自行清零。当前配置的竞技场目标 ID 为 `1–4`、普通捕获为 `5–8`、高级捕获为 `9–12`。

官方 `FishingActivity` 和 `ArenaBattleActivity` 监听 `Activity_MonthRewardNotify` / `Activity_ArenaRewardNotify`，通知携带 `activity`；列表根据 `num >= limitMonth` 显示进度，没有手动领取调用。当前生成的 `ActivityService` 也未提供对应月度手动领取方法。因此助手只查询和报告服务器进度，不创造月度领取命令、不把进度查询算作已领取奖励，也不自动消耗钓竿或竞技场资源补齐目标。

服务端奖励通知与实际背包入账仍需真实会话观察；仅凭目标达标不能宣称已验证实际到账。

## 宝库奖励

任务 ID：`boss-tower-rewards`。

当前官方完整配置 `ConstantConf.bossTowerCloseTime=1771171199` 秒，即 GMT+8 的 **2026-02-15 23:59:59**。核实日期已经超过关闭时间，当前热更 `game=325f3` 也已移除旧 `BossTowerData` 模块；任务据关闭配置返回 `skipped`。

APK 对应旧代码 `game=1f870` 的 `BossTowerData.sendClaimReward` 曾调用 `BossTowerService.claimReward({ idx })`，响应含 `bossTower`。这只能证明历史上存在独立领奖步骤，不能证明当前可领、更不能把挑战完成直接等同于领奖完成。若未来配置重新开放，在奖励槽位 `idx` 和可领状态未得到确认前返回 `deferred`，不猜测索引发送领取。

## 已覆盖与待验证

合成数据回归覆盖深海周中补领、跨周和重复调用；免费能量零积累、活动结束、棋盘变化与回读不变；功法秒/毫秒区别、冷却、尚无产出、赛季变化、缺配置与回读失败。周期执行器另验证账号互斥、停止、批量连接及逐项结果。

这些测试验证协议调用和状态判断，不等于真实账号端到端通过。本轮仍待验证实际账号字段完整性、写后状态同步时序、功法领取转换、活动结束边界和月度自动奖励到账；未确认的分支保留 `deferred`，不会补发写命令。

2026-12-06 游戏功能入口补齐后的完整工作区验收通过：格式检查、ESLint、228 项单元测试、生产构建与 16 项 Playwright 测试。浏览器使用本机 Chrome，页面数据为合成账号；新增用例覆盖游戏功能单账号入口、深色窄屏、指定账号周常执行、回读确认、切换隔离、停止与月度明细。命令与范围记录在 [OpenSpec 验收记录](../../openspec/changes/add-periodic-task-capabilities/tasks.md#游戏功能入口验收2026-12-06)。
