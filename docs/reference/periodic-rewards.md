# 周期奖励协议与状态

本页记录[后台托管](../guides/automation.md)和[独立周期任务](../guides/periodic-tasks.md)使用的命令、状态字段和验证边界。新增协议的开发流程见[游戏功能开发指导](../development/feature-protocol-dev-guide.md)。除注明实服核对的部分，其余规则依据仓库代码、本地配置快照与合成回执核对。

## 统一进度与领奖校验

- `overview-sync` 只读角色、通行证周任务、活动和赛程。单独同步周任务和活动仍可用。过期时段的活动不再计入可领数。
- `all` 和 `rewards` 按角色已有授权，在任务前后核对积分和宝箱。`task_claimdailypoint` 用配置任务 ID，不能用完成条件代替。日奖励使用 `task_claimdailyreward` 的 `rewardId: 0`，周奖励通过 `task_claimweekreward` 逐档领取。每次回读同一角色、当日状态和对应领取标记，跨周时不沿用旧档位。未确认的档位同轮不重复请求。
- `rewards` 使用[独立白名单](../../src/tasks/plan.js)，包含已开启的双塔章奖、活动通行证、合成进度奖、免费礼包等，排除深海扫荡、竞技场、扭蛋、双塔挑战、营地挑战、竞猜和消耗项。`all` 可执行额外授权的挑战和消耗项。
- 2026-12-22 使用合成数据验证业务拒绝、真实连接生命周期的模拟中断、首场竞技达标、日周档位和只领奖范围。执行记录只留数字错误码和安全摘要。无回执不会标记为已到账。

## 证据来源

早期协议证据核实于 2026-12-06，见下表。新增托管项目对照[公开数据与客户端配置快照](game-action-reward-catalog.md#开放时间与本期配置核对)，数据版本为 `da6870e190`，Android 0.36.0 热更版本为 `game=0e890`、`config=71fa9`，样本战斗版本为 `240528`。[配置加载器](../../src/tasks/config.js)对已核实的 71fa9 和 94cad 版本补足免费次数，黑市价格改为每次购买前单独核实。战斗版本从运行时清单取得，不能把样本值固定在请求里。

| 来源 | 版本或位置 | 用途 |
| --- | --- | --- |
| 官方 [manifest](https://xxz-xyzw.hortorgames.com/login/manifest?platform=hortor&version=0.36.0-android) | 请求版本 `0.36.0-android`，返回 `COMMIT_ID=ab3862b3` | 确认当时的远端代码版本 |
| 官方[游戏代码包](https://xxz-xyzw-res.hortorgames.com/remote/game/index.325f3.jsc) | `game=325f3` | `DailyTaskModule`、`GenieModule`、`MergePlayModule`、`MPData`、`LegacyModule`、`LegacyMainPanel`、`LegacyTimeData`、`LegacyScheduleData`、`EvoTowerMissionData`、`FishingActivity`、`ArenaBattleActivity` |
| 官方[生成协议包](https://xxz-xyzw-res.hortorgames.com/remote/TEST_REMOTE_MODULE/index.4a0ef.jsc) | `TEST_REMOTE_MODULE=4a0ef` | `data-index` 中的服务、响应和字段定义 |
| 官方[完整配置](https://xxz-xyzw-res.hortorgames.com/data/da6870e190/config.json) | `da6870e190` | `WeekLimitConf`、`EvoTowerTaskConf`、`EvoTowerScheduleConf`、`ActMergeConstant`、`LegacyConstant`、`LegacyDreamDustConf`、`LegacyScheduleConf`、`ConstantConf` |
| 官方[客户端配置资源](https://xxz-xyzw-res.hortorgames.com/remote/config/import/18/185ae3cd-fd69-4c4b-b2c9-b24af68d82f4.96405.json) | `config=01298` | 完整配置缺少 `MonthActivityConf` 时，核对月度目标配置 |
| 官方 [Android 0.36.0 APK](https://xxz-xyzw-res.hortorgames.com/xyzw_android/20260924172834-android_0.36.0_Release_1278ee41.apk) | 包内 `game/index.1f870.jsc` | 已移除的旧宝库 `BossTowerData` 参考；不作为当前仍开放的证据 |

公开 `.jsc` 使用仓库现有 `public/game/main.2a00e.js` 的加载解码方式进行只读取证。运行时通过配置加载器获取配置，不把这里记录的奖励阈值当作永久常量。

## 排程与开放时间

按官方 [配置版本](https://xxz-xyzw-res.hortorgames.com/data/version.json) 对应的 [`da6870e190` 数据表](https://xxz-xyzw-res.hortorgames.com/data/da6870e190/config.json)核对。游戏配置决定何时可参与，助手在开放范围内安排检查。下列提前量与复查间隔属于[后台排程策略](../guides/automation.md#自动排程)。图鉴快照用于查看赛程，写操作仍需按游戏配置和角色状态校验。

- 周活跃、通行证周任务和深海灯神按北京时间周一 00:00 划分周次。深海周内可补。扭蛋按 `GachaConstant.gachaFreeDay` 和 `gachaFreeNum` 判断，当前为周二、四、六各一次。
- 功法用 `LegacyScheduleConf` 的赛季，寻宝与怪异塔分别用 `EvoTowerScheduleConf` 的 `evoGachaStart / evoGachaEnd` 和 `evoTowerStart / evoTowerEnd`。三项各自截止前 30 分钟补查。寻宝每 3 小时积累、上限 10 点，后台每 6 小时核对时仅收实际可领数量。
- 蟠桃比赛日取 `PayLoadScheduleConf.serverDate`，`PayLoadConstant.matchStartTime` 为 20 时，`totalTime` 为 1,800 秒。赛后 10 分钟查奖，晚间仍查角色任务和积分状态。比赛结束时间不能推算领奖截止时间。
- 营地挑战和领奖分别校验。挑战限赛季周二至四 10:00～22:00，赛季内每天 22:10 的任务和声望核对只查奖。盐山按每场 `fightTime` 提前 60 和 15 分钟检查，实际提交前还要核对当场开始和截止时间。

## 共同约定

- 本页响应路径均从已拆出的 `body` 开始；`role_getroleinfo` 中角色数据为 `role`。
- `now()` 为毫秒，日期和周界按 GMT+8。独立周期执行器用新关联响应的服务器时间加上接收后的经过时长。后台执行器使用调度时钟，核对 `role.dailyTask.dailyTime` 与执行日，发包前检查角色、连接、停止状态和任务截止时间。
- 配置表为以 ID 为键的 JSON 对象，常量配置为直接对象。缺表、缺必要字段、无效数值不能当作零进度。
- 有效计数映射中的缺失键，只有在官方客户端明确按零处理时才使用零值；缺少整个映射时暂缓。
- 有领取标记的项目按回读确认。没有标记时按下文列明的奖励、库存或进度证据判断。`completed` 表示本项操作达到对应确认条件，`checked` 表示已核对状态，`claimable` 表示仍有可领内容，`skipped` 表示跳过，`deferred` 表示需要再核实。独立周期任务的 `claimed` 统计已确认的领取操作次数。
- 写命令不自动重试。停止与账号互斥由任务执行器处理，已经发送的领取允许完成必要的回读。

## 后台日常操作与额度

[执行器](../../src/tasks/run.js)先检查当日目标，已达标就跳过对应的消耗。[后台队列](../../automation/scheduler.js)按游戏角色 ID、北京时间日期和额度名称记录使用量。手动补做与定时任务共用额度，发送前登记，响应丢失不返还。单独的「游戏功能」工具有自己的设置。

| 项目 | 授权、请求和确认条件 |
| --- | --- |
| 招募 | 先查 `statistics["recruit:one:free"]`，免费招募后回读进度。仍有缺口且已授权 `recruit`，才可使用 1 枚招募令，每日最多 1 枚。 |
| 开箱 | 条件 7 未达标时，`box` 只检查木质箱，`box-all` 按 `2001 → 2002 → 2003 → 2004 → 2005` 选第一档库存至少 3 个的箱种。两种授权互斥，共用每日一批的额度。发送一次 `item_openbox { itemId, number }`，其中 `number = min(该档库存, 10)`。日常目标 3 个仅决定是否需要开箱。请求后回读该档库存和任务进度，不拆批、不跨档追加。 |
| 黑市首格 | `market` 与旧值 `market-first` 只对应青铜宝箱两枚装。条件 12 未达标时查 `store_goodslist { storeId: 1 }`，核对 `GoodsConf[1]` 对应商品仅含 `itemId: 2002` 两枚、标价不超过 400 金砖、限购 1 份且无需其他道具。核对已购数为 0、折扣和余额后，每日最多发送一次 `store_buy { goodsId: 1 }`。同角色回读购物达标且金砖扣减等于核实的折后价，才确认购买。 |
| 挂机和盐罐 | 免费加钟后核对可用助力槽减少，持续收取要求 `hangUp.lastTime` 推进。日常 `14` 未达标或单独开启 `bottle-auto` 时共用一套逻辑。仅在 `bottleHelpers.helperStopTime` 已到且配置时长为 8 小时时启动，回读确认运行，不发送停止命令。按官方客户端 `game=0e890` 的 `BottleRobotDialog` 和生成协议 `fcdb6`，仅当 `role.bottleHelpers.bottleHelper` 中 `obtainCnt` 合计大于零时发送 `bottlehelper_claim`。未见库存时先调用 `bottlehelper_getinfo {}` 并回读完整角色。有效条目省略计数按零处理，缺少映射或计数异常则保留待核。日常按条件 14 的新增进度确认，持续收取也接受非空奖励回执。 |
| 咸王、俱乐部首领 | 每日咸王按 `BossLoopConfig` 选目标，核对返回的目标和版本，按胜负、非空奖励或战报一方有效剩余血量确认参战，每日最多尝试 3 场。每场确认后更新结果中的 `battles`，只累计当日已确认场数。俱乐部首领需在 23:30 前核对会籍、`legion:boss` 当日计数和免费成本，只补前两次，每次回读计数加 1。发送前按当日免费场次序号登记，防止同一场重复发出。旧版只保留次数，无法确认对应序号时当日暂停追加。`view.clubBoss` 和该任务的 `battles` 均为当天已用免费次数，不累加跨轮快照。 |
| 免费捕获 | `newFree: true` 单独不足以排除耗竿。仅在本日尚无普通捕获记录、普通竿 `1011` 库存明确为 0 时开始，最多 3 次。逐次核对时间、库存、同一期 `myMonthInfo[2].num` 增加 1。 |
| 免费单抽 | 本机、批量日常和托管共用[扭蛋资格检查](../../src/utils/dailyTaskState.js)。仅在免费日且 `gachaFreeNum = 1` 时考虑 `gacha_drawreward { num: 1, isGroup: false }`。`statistics["gacha:free"]` 必须明确为 0 或早于今日的有效秒时间戳。`statisticsTime` 中同名记录若存在也要核对。两者任一落在当日则跳过，缺少主记录、数据异常或未来时间均不能当成免费资格。托管发出后回读当天使用标记，游戏返回 `200020` 时也要回读。没有确认时本轮不重发。 |
| 大冲关、梦境 | 大冲关只尝试当日首场，逐题匹配当期题库，按本周最佳成绩增量领取新档并检查奖励。梦境[按需选将并核对阵容](#咸王梦境选将与推进)，每轮最多推进 8 层，打过整十层或战败即停。 |

具体判断见[开箱与黑市](../../src/tasks/dailySpend.js)和[免费日常](../../src/tasks/freeDaily.js)。灯神的核对与挑战授权相互独立，详见[灯神挑战](#灯神免费挑战)。

2026-12-25 通过 Android 0.36.0 的公开清单核对了[官方配置 94cad](https://xxz-xyzw-res.hortorgames.com/remote/config/config.94cad.json) 及其 [config_ap 8188e](https://xxz-xyzw-res.hortorgames.com/remote/config/import/18/185ae3cd-fd69-4c4b-b2c9-b24af68d82f4.8188e.json)。与 71fa9 对照，黑市商品、灯神、点金和首领相关表一致。前三张灯神扫荡券的 paymentType 和 price 都为 0。受版本限制的免费项目在未知版本下仍须先确认费用。

[查价流程](../../src/tasks/marketConfig.js)读取当前清单的 `bundleVers.config`，由官方资源索引的 `paths`、`uuids` 和 `versions.import` 定位指定的 JSON 资源，校验类型及商品表。只复用同一版本已验证的表，最多 5 分钟。标价取 `GoodsConf[1].price`，样本为 400。商店的 `StoreConf[1].price` 表示刷新费用。普通排程缓存不提供价格。

黑市首格对应商品 1 的依据是玩家确认的游戏画面和已核实的商店配置。实服无位置回执按商品编号索引，校验 1 至 16 的完整商品表和 `goodsList[1]` 的 `buy_quantity`、`discount`，不依赖对象键的遍历顺序。折扣允许一至十折，兼容单精度误差。旧式货架的数组首项或唯一位置 1 必须与商品 1 一致，无折扣字段时使用已核实的标价。配置缺失时只允许位置明确、全部商品与定价字段齐全且有明确折扣的货架。配置冲突、商品歧义、售罄或折后价不是整金砖时不买、不刷新、不换购。当前公开配置已配合模拟货架和余额做[查价测试](../../test/marketConfig.test.js)及[购买条件测试](../../test/marketQuote.test.js)，不代表验证过实际扣款。

### 托管进度自动同步

[后台调度](../../automation/progressReviews.js)与今日进度共用[结果判断](../../src/tasks/taskReview.js)。后台对仍获授权、满足当天安排且无人接管的角色合并读取。已有战前凭据的任务继续使用专用核实流程。其他任务只读角色数据和相关活动进度，未提交的保护性跳过不触发补做。原来的执行记录不会改写。

个人库 `runs.reviewOf` 关联触发读取的执行记录。提交读取任务时同步写入，普通复查每组至多两次，断线与重启同样计数。交还保护仍未解除时单独计数，低频继续读，不恢复写操作。状态接口可返回角色级 `reviewAt` 和涉及的 `reviewTasks`。复查任务不登记玩法时段，不因自身读取失败创建新一轮复查。

### 挑战结果的只读核实

梦境、四阵营灯神和深海灯神共用[战报解析](../../src/tasks/battleReceipt.js)。允许顶层 `isWin` 或 `battleData.result.isWin` 的布尔值，二者都有时必须相同。出现 `battleData.version` 时应与当前战斗版本相符。缺少胜负、胜负类型错误、两处冲突和版本不符分别处理，缺失值不推断为战败。

[托管核实记录](../../automation/battleChecks.js)按游戏角色 ID 和任务保存到个人数据库的 `battle_checks` 表。实际发送前写入本场战前依据，收到响应更新判定，不保存原始战报。角色不符时拒绝使用该记录。连接中断、重启或新时段到来后，先用同一角色的新状态核对。读数和回执冲突时保留待核实状态。缺少胜负但已能证实进度时，只确认当前进度，不断定当场胜负，不在本轮追发。

- 自动执行已开启、当天允许执行且仍有该项授权时，首次专门复查最早在写入战前记录 1 分钟后，第二次最早在首次复查 5 分钟后。断线或中断也计入这两次。使用 `sync` 只读角色，不消耗玩法排程时段。排队、接管和重连可能延后复查。
- 用户也可点「同步进度」对该角色提交 `overview-sync`，一次读取可核对多项未确认记录。读取不触发挑战。已核实或确认跨期后解除本项拦截。缺少战前依据的旧记录只能说明可观察的当前进度，不能回填当场胜负。

### 咸王梦境选将与推进

托管按角色的 `dream-team` 授权执行。先核对 `ModuleConf[10031]` 的解锁条件，再按 `ConstantConf.dreamUnlock` 和 `dreamTime` 计算本期起止时间。周日到周一是同一期。检查 `role.dungeon.beginTime`，确认本期未选才提交，已有选择时保留原阵容。

1. [武将排序](../../src/tasks/dreamHeroes.js)按 `role.heroes[heroId].level` 降序，同级按红淬数降序，再按武将 ID 升序。对每件 `equipment` 分别统计 `quenches` 与 `quenches2` 中 `colorId = 6` 的词条数，取较大值再逐件相加。红淬数口径见客户端配置 `71fa9` 的 `LanguageConf.languageConfOnline.C_QuenchNum_HelpTips1`。等级优先和同分顺序是助手的选将规则。
2. [选将](../../src/tasks/dreamSelection.js)取五名不同的武将，按顺序将武将 ID 填入槽位 0 至 4，发送 `dungeon_selecthero { battleTeam }`。不足五名不提交。通过 `role_getroleinfo` 回读同一角色、同一游戏日的本期阵容。五个槽位与提交顺序逐一相符才继续。若返回 `2600040` 且回读已有本期阵容，则保留该阵容，本轮不再选将或战斗。无法核实时暂停。
3. 实服角色数据中的 `dungeon.battleTeam` 以槽位为键，槽位记录含 `heroId` 和 `hp`。按顺序跳过 `hp = 0` 的武将，用仍存活的武将发送 `fight_startdungeon { heroId, battleVersion }`。每战回读角色，核对同一期的 `beginTime`、槽位和武将。胜利时 `dungeon.id` 应增加 1 或由第 200 层转为已通关，战败时层数应不变。兼容旧字段 `dungeon.levelId`。
4. 层数未变或缺少胜负且出现预期进度时，在身份、期次和阵容一致的前提下，延迟约 650 毫秒再读一次。明确战败后停止。没有胜负回执时，[核实函数](../../src/tasks/dreamSelection.js)可确认同一期恰好推进一层、末层通关或同层出战武将的血量从正数变为 0，不会凭层数不变判定失败。战败却升层、跳层或战报矛盾时仍须核实。

2026-12-23 实服核对了选将后直接通关的情况。本期 `dungeon.id = -1` 且 `maxId = 200` 时，游戏返回 `2600050`（已通关）。两项同时满足时停止挑战。只看最高纪录不能判定本期通关，其他负数层号仍需核对。

兼容层号 `201` 表示已通关。另一种本期终态是有效阵容非空且所有已选武将明确为 `hp = 0`。只有武将 ID 的旧快照不能证明阵亡。[排程](../../automation/timetable.js)根据本期终态跳过本期剩余时段，不会改动后续授权。截止时间按开放日北京时间 00:00 加 48 小时计算。周一首次进入周日开放的一期，仍在周二 00:00 截止。新一期需重新核对服务器日期、授权、阵容和开放条件。

旧版「梦境战斗结果待核对」缺少战前记录时，`overview-sync` 读到本期已选阵容和有效层数（1～200）后，按 `view.dreamTeam.reviewedAt` 核对读取时间，展示为历史记录。只见旧层号、过期快照或「本期梦境层数待核对」不能据此解除提醒。已确认本期结束时，保留旧战果，撤下本期操作提示。

### 托管结果与历史兼容

[结果分类](../../src/tasks/results.js)供后台和本机共用。正常结束的批次按 `blocked` 统计需处理，按 `sent`、`deferred` 和 `failed` 统计待确认。`checked` 表示对应事实已核对，`skipped` 表示跳过。两者都不能据此推定挑战成功或新增奖励到账。[角色进度](../../src/tasks/cycleProgress.js)只在读取时按任务、旧状态和已知文案解释旧记录，不改写原始数据库。旧批次子项都已解释时不再补一条整轮异常。整轮 `200400` 在后续同角色完成核对或继续执行后撤下，单项写入仍需同项证据。

| 范围 | 证据和边界 |
| --- | --- |
| 每日特惠、珍宝阁 | 仅 `discount_claimreward` 的 `1000020` 和 `collection_claimfreereward` 的 `12000116` 表示当天已领。前者来自游戏错误表，后者沿用项目的命令映射。先行的 `collection_goodslist` 不作为领取凭据。晚间补查先查询当日同角色同项的 `completed` 或 `checked` 回执，避免重复领取。每日卡根据 `lastClaimTime` 逐卡核对。旧记录只按对应任务及历史文案兼容，旧记录未保存具体失败命令。 |
| 签到和俱乐部 | 签到前查不到资格或签到记录时未发起签到，记跳过。签到后缺少回执继续待核对。旧版俱乐部任务的 `2300070` 按未加入俱乐部处理，活动格使用同一判断。 |
| 邮件 | `mail_claimallattachment` 的非空 `reward` 列表表示收到奖励回执。正常响应为空数组或缺少列表时记为 `checked`，只确认操作已处理。旧版对应的三种 `sent` 提示也按此展示，超时和其他业务拒绝保留原状态。`900030` 表示附件已领或邮件已删除，只记跳过。 |
| 开箱、黑市 | `400122` 后同箱种库存与日常计数都未变化时标为受阻。库存或进度变化、缺少回读的旧记录仍需核对。黑市预检拒绝购买时记受阻，购买后回读失败仍为待核对。旧版因没有位置而明确未购的记录不再提示改选商品。已核对的错误表未收录 `400122`，不能由错误码推断开箱失败的原因。 |
| 盐罐 | `2000150` 未见官方含义，不能由此推定仓库已空。对启动和收取分别回读停机时间，收罐前未达标、回读新增条件 14 达标时仅确认日常进度。先前已有的日常记录不能证明本次持续收取成功。 |
| 普通捕获、灯神 | 首次捕获前缺少零库存证据或已有当日记录时跳过，捕获后库存或进度异常仍须核对。灯神的层数和免费扫荡次数不能用于推断剩余挑战次数。 |
| 咸鱼大冲关 | 同一 `StudyConf` 题号的 `question` 与 `chinese` 可能不同。题文只去除前后空白，须完整匹配其中一项。先核对场次和 10 个不同题号，再检查题文、判断题题型、选项和答案标记。任一题不符则整场不发 `study_answer`，当日不重开。记录首个不符的位置、可用数字题号、差异类型和配置版本，版本不可用时显示「未知」。不保存题文或答案。原始 `blocked` 记录保留，首页按「本轮跳过」展示。离线核对的 200 道题中，231、238 的两种题面不同。 |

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

- `weekly-sync` 和 `events-sync` 只读。按组补领 `weekly` 或 `events` 时，只调度该组已启用的免费任务，重新读取角色身份、游戏日和进度。`weekly` 可执行已授权的深海免费扫荡，`events` 包含通行证日任务、寻宝合成进度奖和活动免费礼包。周活跃校验 `dailyTask.weekTime` 在北京时间本周一零点至当前时间内。过期或未知周状态不用于发奖。
- `src/tasks/cycles.js` 的通行证周任务先取 `activity_get` 的 `activity.warOrderActivityInfo`，与 `BattlePassMissionConf` 的周任务活动 ID 取交集，再用 `activity_warorderget { actId }` 查询 `activity.warOrderActivityInfo[actId]`。仅在 `weekTime` 属于本周、`complete[missionId]` 已达 `completeValue` 且尚未领取时发送 `activity_warordertaskclaim { actId, missionId }`。再读同一活动，同一周标记下 `taskClaimed[missionId] === true` 才计入已领。周任务明细展示最后一次查询的计数和领取标记。任务名按本次核对的条件编号显示，未知条件保留任务 ID。经验数取配置值，不代做消耗任务或购买通行证。
- 蟠桃大会查询 `legion_getpayloadtask` 的 `payloadTask`。按 `taskMap` 各项的 `typ` 匹配 `PayLoadTasks.payLoadTaskType`，满足 `claimedProgress < taskPara <= progress` 才发送 `legion_claimpayloadtask { taskId }`。积分按 `legionPoint`（组 1）和 `selfPoint`（组 2）对照 `PayLoadTaskProgress.taskPointRequire`，超过 `progressMap[组号]` 的达标档可发送 `legion_claimpayloadtaskprogress { taskGroup }`。每次发出后重读状态，检查同类任务的已领进度或对应积分组的标记。跨周、俱乐部标记改变或回读不明确时停止该项。批量工具和工作台共用这段逻辑。
- 篝火营地只读同步核对 `club_getinfo` 的 `siege`，声望看 `level` 与 `levelReward`，当日任务看 `taskResetTime`、`taskProgress` 和 `taskClaimedMap`。补领只调用营地领奖，挑战必须单独开启。怪异寻宝、怪异塔和功法探索用下文对应玩法的时间窗和领取条件，只读时在发送领取命令前返回可领状态。
- [通行证日任务与本期任务](../../src/tasks/moreEvents.js)匹配当期 `ActFestivalConf` 的 `actType=9`、`battlePassType=1` 和角色活动列表。按 `periodType=1` 或 `0` 选任务，要求 `dailyTime` 属于当日，逐项回读同一时间标记下的 `taskClaimed`。只在本轮已确认的新经验达到 `BattlePassConf` 某个免费档阈值时尝试一次 `activity_warorderrewardclaim { actId }`，核验配置物品、奖励回执与背包增量。未确认历史等级领取标记，不循环试领。
- `free-events` 只对 `CardConf` 中已有的周卡 4001、月卡 4002 核对 `cardTime[cardId].endTime` 与 `lastClaimTime`，`card_claimreward` 后要求当日领取时间更新。免费商品要在当前角色的 `commonActivityInfo` 内，匹配开放商店和限购 1 件的零价、零道具成本商品。每个商品每天最多尝试一次 `activity_commonbuygoods { goodsId }`，奖励回执和库存增加均要符合配置。点卯补签可能付费，不发送补签命令。
- `weekly-rewards` 仅在当期消耗活动中，用 `commonActivityInfo[actId].task` 和 `MissionConf` 对照招募、宝箱达标档数。该计数无法证明宝箱周、招募周的轮次奖可领。十殿 `nightmare-rewards` 核对 `role.season`、`NightMareMonster.unlockSeason` 和枕头库存，只统计可见且配置了周奖的首领。未核实十殿周通关记录或领奖协议，不自动组队、使用枕头或领周奖。轮换周与十殿的手动标记单独保存，不参与调度。

## 营地挑战和竞猜

2026-12-21 对照[公开赛程及奖励](game-action-reward-catalog.md#探索和赛事补充核对)、既有营地挑战和盐山工具，新增 [contestTimes.js](../../src/tasks/contestTimes.js) 和 [contests.js](../../src/tasks/contests.js)。客户端静态排期用于显示，执行时重新读取配置版本及角色状态。以下字段按仓库已有协议路径和合成数据验证，尚未在实际账号上操作。

### 篝火营地

- `camp-attack` 与 `camp` 分别控制基础挑战和领奖。`events-sync` 复用 `club_getinfo` 读取状态，`events` 不发起挑战。单独执行挑战时，只有托管计划也开启了 `camp` 才在挑战后尝试领奖。
- `ClubWarScheduleConf` 的起止日均按北京时间包含当天。核对 `ClubWarConstantConf` 的基础次数 10、胜场 3、对战时段 36000～79200 秒，并核对周二到周四。当周一的 `YYMMDD` 与 `club.phase` 一致，`club.members` 包含该角色且 `club.oppoMap[星期].defenders` 已下发才选对手。
- 个人进度来自 `siege.attackMap[今日 YYMMDD]` 的 `attackCnt` 和 `aSuccessCnt`。缺少整个映射暂缓，有映射但无当日键沿用原工具的首次挑战语义。按 `campSettings` 选择区域、守卫、难度、敌方阵容和己方预设阵容。忽略成员表里的空槽。所选阵容正使用时优先读取非空实时阵容，否则只查同编号预设。2026-12-23 实服两名角色的 `presetteam_getinfo` 仅返回 `presetTeamInfo.roleId`，`role.battleTeam` 有五人。只对这种归属一致、没有其他预设字段的响应沿用阵容页的默认一队，选择其他编号时不会借用一队。预设不可用返回 `blocked`，保留当前次数和编号。托管默认阵容 1，无特权加场，不调用购买接口。
- 复用 [campChallenge.js](../../src/utils/campChallenge.js) 的 `club_gettargetteam`、`presetteam_getinfo` 和 `club_attack`。每次发起前复核时间及 `useItem === false`，再查 `club_getinfo`，要求次数增加 1，胜场不变或增加 1。对手变化返回 `13000070` 时仅重新查找一次。结果不明确时停止该项。

### 逐鹿盐山和盐杯

- 盐山按 `ApexScheduleConf` 的赛季、期次与日期处理第 4～10 阶段。起点是 `serverDate` 北京时间零点，同日同一期还有前场时改用其 `endTime`，截止于 `fightTime`。按 `advanceNum` 限制名额，季军赛为 1。前端使用 `apexStageMap` 快照，服务使用实时配置。
- `apex_getroleinfo` 返回的 `apexRoleInfo.guessMap[scheduleId]` 包含已选队伍。整张表缺失时不提交。分页查询 `apex_getguesslist { scheduleId, idx }` 的 `apexGuessList`，使用与游戏功能共用的 [apexPicks.js](../../src/utils/apexPicks.js) 筛选双方。只有未选对阵且双方 `cheerCnt` 有效并有唯一领先方，才考虑发送 `apex_guess { teamId }`。发出前再次检查截止时间，每次提交后核对原记录保留且仅新增目标队。没有确认时不继续，不调用 `apex_vote`。托管执行记录按选中队助威数除以两队助威数之和显示最近一次支持率，保留一位小数。选队时直接比较助威数。

#### 盐杯竞猜

[托管与批量竞猜](../../src/tasks/contests.js)共用当前赛程、免费资格和写后校验。按 `FootballMatchScheduleConf.betStart` 和 `betEnd` 判断时段，无后续官方赛程时不排任务。开放期间通过 `saltcup26_getbetinfo` 查询 `roleData.betRecord[赛程 ID][对阵 ID].pick`，0 为未选，1 主胜，2 平局，3 客胜。托管需要逐角色授权。同步进度和补领奖励不会提交竞猜。

核对 Android 配置 `71fa9` 和公开配置 `da6870e190` 的 64 个历史窗口，要求对应 `ActFestivalConf` 类型为 32、价格和道具 ID 均为 0，活动与 `FootballMatchConstantConf` 覆盖赛程且存在竞猜和参与奖励。有费用字段提示消耗、记录矛盾或窗口重叠时停止。只向未选对阵发送 `saltcup26_placebet { matchId, pick }`，逐次重查整场记录，要求仅目标对阵按选项变化。回读未确认时停止本轮。

[竞猜策略](../../src/tasks/plan.js)保留数字 `cupPick` 1、2、3，新开启时默认使用 `"popular"`（「当前票数多的那队」，原「从众」），不改已存选择。只比较主客两队，提交时仅使用数字 1 或 3。**当前没有可核实的盐杯全服票数或支持率，按票数选队会跳过竞猜。**

- 2026-12-25 对照 Android 0.36.0 的[官方配置 94cad](https://xxz-xyzw-res.hortorgames.com/remote/config/import/3f/3fb341dd-e495-4c76-bb4e-7d24cd3308eb.5126a.json) 中的 `C_Football_Match_Rule1` 第 9 条。积分赛（`matchType = 1`）允许平局，淘汰赛只选一队。固定选项 2 在淘汰赛或赛制不明时跳过。复核[协议 9caa6](https://xxz-xyzw-res.hortorgames.com/remote/TEST_REMOTE_MODULE/index.9caa6.jsc)，仍未找到双方票数或百分比字段。盐山的 `cheerCnt` 仅对应盐山对阵。

- 2026-12-24 对照官方生成协议 `TEST_REMOTE_MODULE` 的 [dcdf9](https://xxz-xyzw-res.hortorgames.com/remote/TEST_REMOTE_MODULE/index.dcdf9.jsc)、[4a0ef](https://xxz-xyzw-res.hortorgames.com/remote/TEST_REMOTE_MODULE/index.4a0ef.jsc)、[fcdb6](https://xxz-xyzw-res.hortorgames.com/remote/TEST_REMOTE_MODULE/index.fcdb6.jsc) 三版。最新一版来自 Android 0.36.0 当日清单。`SaltCup26_GetBetInfoResp` 包含 `roleData` 和 `matchList`。`SaltCup26BetEntry` 记录个人选择、结果、时间和领奖状态，`GDSaltCup26Match` 中的 `leftWins`、`rightWins` 表示比赛胜局，均不能表示全服投注人数。
- 保留竞猜界面的官方 [game 22c3b](https://xxz-xyzw-res.hortorgames.com/remote/game/index.22c3b.jsc) 中，`SummerBetDetailCompController` 根据个人选项更新三个按钮，`SummerFootBallBetData` 通过赛程和对阵 ID 读取个人记录。没有查到主胜、平局和客胜三项全服票数的读取接口。
- [策略测试](../../test/saltCup.test.js)使用合成票数，验证只在本赛程、本场两队票数有效且不同的情况下选择领先方，即使另有平局票也不参与比较。缺票、异常、并列或全零时跳过该场，不使用个人记录、其他角色选择或比分代替。真实票数接入仍需官方数据来源和字段核实。

## 灯神免费挑战

- 保留 `genie-fight`、`deep-fight` 为只读项目。新开关为 `genie-auto`、`deep-auto`，均默认关闭。与四阵营和深海免费扫荡、领券分别授权。详见[灯神执行器](../../src/tasks/genieChallenge.js)。
- 根据 Android 0.36.0 的 game 0e890、TEST_REMOTE_MODULE fcdb6、配置 71fa9 核对。使用 `role.statistics` 和 `statisticsTime` 中的 `genie:battle`（日）与 `pearl:genie:battle`（周）。两张非空表中同时缺少该键时按客户端零次语义处理。单边缺失、未来时间、计数异常、深海周界不明均不出战。两项分别核对 `genieDailyChance` 和 `PearlGenieWeekLimit` 为 10。
- 只使用保存的 `genieBattleTeam`、`genieLordWeapon`、`geniePet`，发送 `fight_startgenie { battleTeam, genieId, lordWeaponId, petUId }`。四阵营按魏蜀吴群轮转，深海为 5。按主线、赛季和实际通关层数校验，缺赛季时要求已通关同等门槛的层数。每场发送前按已用次数登记防重，四阵营按天、深海按周划分。深海还要核对 `dailyTask.weekTime` 属于本周。
- 每场挑战的已用次数应增加 1。目标阵营通关层数应在获胜时增加 1、战败时保持不变，其余阵营保持不变。仅当计数尚未更新，或胜利后通关层数尚未增加且没有其他矛盾时，延迟约 1.2 秒再读一次。缺少胜负立即停止本轮，后续[只读核实](#挑战结果的只读核实)只能确认次数和层数，不能推定胜负。跳层、次数倒退、战败却升层等记录保留待核实。
- 旧版本笼统提示「灯神战斗结果、挑战次数或通关层数不一致」且缺少战前记录时，`overview-sync` 通过 `view.genieReview` 核对读取时间、挑战次数和各阵营通关层数。只有读到可信的当日四阵营或本周深海进度时才转为历史记录，数据不完整时保留待核实状态。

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

回读数量未降低时保留为 `deferred`。即使领取和补充恰好同时发生，也不凭推测标记成功。只读查询返回寻宝结束时间 `until`，过期后清除待领状态。

### 已合成进度奖励

`merge-rewards` 与累计免费能量分开。两项都不执行开箱、合成或消耗寻宝道具。只在当前寻宝期内核对同一个 `mergeBox.actId`，匹配 `ActMergeBoardConf.actMergeFestivalType` 和 `ActMergeProgressConf` 的配置 ID。只有 `taskMap[taskId]` 显示已完成、`taskClaimMap` 存在且对应键未标记，才发送 `mergebox_claimmergeprogress { actType: 1, taskId }`。回读同一棋盘已领标记后才确认。缺少整个领奖映射、赛期冲突或游戏日变化时停止。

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

配置依据为上文的 `da6870e190` 与客户端配置包 `71fa9`。普通塔和怪异塔的鱼干自然恢复上限均为 10，每 1,800 秒恢复 1 份。余额不区分来源，挑战可用完现有库存及本轮确认的补给。两塔分别授权挑战和领奖，均不购买鱼干、不换阵、不跳关。遇到待领章奖，未授权领奖或回读未确认时停止挑战。[操作与时间](../guides/automation.md#咸将塔和变异咸将塔)

- **普通塔 B18**。读取 `ModuleConf[10003]`、`role.levelId` 和同角色当天的 `role.tower.{id,energy,reward}`。已过层数从 0 起算，章节号为已过层数除以 10 向下取整，上限来自连续的 `TowerReward`，当前有 450 章。已通章节的领奖标记可为已发生的 Unix 秒级时间戳，兼容布尔或 0/1 标志。未来时间、毫秒值及越界章号都需重新核对。实服高层角色只返回少量领奖记录。参照游戏错误 1500040 和原爬塔工具，未领上座塔奖励时不能继续。仅在已过层数为 10 的正整数倍且本章无已领标记时发 `tower_claimreward({rewardId})`，章号等于已过层数除以 10。回读必须保持层数且该章已领，允许更早的记录移出映射。
- **普通塔挑战**。同轮两场开战随机相隔 5～8 秒，每 10 场后随机相隔 10～15 秒。实际仍可能限流，收到 200400 时中止本轮，不重放战斗。单独勾选 `tower` 才允许开战，`tower-rewards` 控制章奖。后台每小时第 12 分安排一轮，有效 55 分钟且不跨午夜。初始余额低于自然恢复上限 10 时，沿用[批量工具](../../src/utils/batch/tasksTower.js)的顺序，每轮只查一次 `tower_getinfo {}`，再用 `role_getroleinfo` 核实同角色、同游戏日的余额。零余额也先刷新，不根据离线时长推算可用量。若游戏未结算恢复仍按实际回读值执行。手动和自动均逐场发 `fight_starttower({battleVersion})`，发包前核验身份、游戏日、取消状态和适用的时段。每场后重新读取同角色进度。按通关层数恰好加 1 确认胜利，层数不变且鱼干减少 1 条时按正常战败继续，不依赖己方剩余血量。层数、余额和章奖状态全未变时仅追加一次角色查询，不重发战斗。跳层、倒退或扣减不符时暂停并提示前后数值。
- **变异塔章奖 A07** 由 `evo-tower-rewards` 控制。官方名为怪异咸将塔。按 `ModuleConf[10137]` 校验主线门槛，在唯一有效的 `[evoTowerStart, evoTowerEnd)` 窗口内调用 `evotower_getinfo`。对照 `EvoTowerReward` 的 100 章，使用 `evoTower.towerId`、`energy`、`rewardTowerId` 分别确定已通过层数、怪异鱼干和已领章数。每次 `evotower_claimreward({})` 后复查已领章数恰好加 1、层数不变，逐笔检查截止时间。

### 变异塔挑战与双塔轮转

- [变异塔挑战](../../src/tasks/evoFight.js)需单独开启 `evo-fight`。定时轮次在爬塔期每小时第 20 分开始，最长 55 分钟，遇爬塔期结束或午夜提前截止。战前和通章后按领奖授权复用[章奖校验](../../src/tasks/evoTower.js)，不重复补发未确认的领奖命令。
- 先发 `evotower_readyfight {}`。只有 `battleData.result.isWin` 或顶层 `isWin` 明确给出布尔值（同时出现时必须一致），且回执所带的角色、赛程及版本没有冲突，才发 `evotower_fight { battleNum: 1, winNum }`。胜负分别填 1、0。回读要求胜利恰好增加一层、战败层数不变，另核对实际鱼干扣减。若首次回读与战前的层数、余额、待领章数完全相同，仅补读一次。**真实准备回执是否含该胜负字段仍待实测。** 缺少结果时不提交结算，也不按旧工具的固定胜场继续。
- [普通塔](../../src/tasks/tower.js)和变异塔通常每战扣 1 条鱼干。刚通过整章时允许战后净增 9 条，或领取章奖后增加 10 条。同一章不接受两次补给，不预先计入补给。余额归零不等待恢复。每五场若还有角色排队，则保留同一执行记录，先让出执行机会，恢复前再核对进度。回执异常、停止或时段结束时不再追加，服务重启不重放已开始的轮次。
- 普通塔有过只读核验记录，已领章奖映射中可见秒级时间戳。复用角色核验时，仅补齐同一角色当日快照中缺失的普通塔进度或修正旧版多章待领数，保存前再次核对角色、连接、计划和原快照。真实战斗结果、变异塔奖励标记和到账时序仍需对应角色验证。

## 怪异塔日任务与军团协作任务

任务 ID：`weird-tower-tasks`。查询 `evotower_getinfo {}` → `evoTower`，开放窗口是 `EvoTowerScheduleConf.evoTowerStart / evoTowerEnd` 秒字段。

| 任务 | 进度 | 已领取 | 写命令 |
| --- | --- | --- | --- |
| 日任务，`EvoTowerTaskConf.evoTowerTaskType === 1` | `evoTower.taskMap[YYMMDD][taskId]` | `evoTower.taskClaimMap[YYMMDD][taskId]` | `evotower_claimtask { taskId }` |
| 军团协作，`evoTowerTaskType === 2` | `evoTower.legionTaskMap[taskId]` | `evoTower.legionTaskClaimMap[taskId]` | `evotower_claimlegiontask { taskId }` |

`EvoTowerMissionData` 对每项使用配置的 `Id` 和 `taskPara`。进度至少达到 `taskPara` 且对应领取映射未标记时才能领取。正数或布尔值 `true` 表示已经领取。日键来自客户端 `DateUtil.getFormatBySecond(serverTime, 11)` 的 `YYMMDD` 格式，助手按 GMT+8 生成。

怪异塔任务与寻宝能量的只读结果分别携带各自活动的截止时间 `until`。跨日、越过截止时间或回执与当前角色不符时停止。遇到 `200400` 等限流错误，保留原错误码交给后台中止本轮，避免在同一角色上继续发请求。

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

公开快照的 `ConstantConf.bossTowerCloseTime=1771171199` 秒，即 GMT+8 的 **2026-02-15 23:59:59**。早期核对的热更 `game=325f3` 已移除旧 `BossTowerData` 模块。任务据关闭配置返回 `skipped`。

APK 对应旧代码 `game=1f870` 的 `BossTowerData.sendClaimReward` 曾调用 `BossTowerService.claimReward({ idx })`，响应含 `bossTower`。这只能证明历史上存在独立领奖步骤，不能证明当前可领、更不能把挑战完成直接等同于领奖完成。若未来配置重新开放，在奖励槽位 `idx` 和可领状态未得到确认前返回 `deferred`，不猜测索引发送领取。

## 已覆盖与待验证

新增[活动与变异塔测试](../../test/moreEvents.test.js)和[免费日常测试](../../test/freeDaily.test.js)使用合成数据。通行证经验、零价商品、合成奖励、章奖状态和战斗胜负均按预期响应结构检查。批量开箱的实服库存变化、黑市实际扣款、限时卡到期字段、活动物品到账、变异塔准备与结算流程仍需在对应游戏版本和角色上验证。

合成数据回归覆盖深海周中补领、跨周和重复调用；免费能量零积累、活动结束、棋盘变化与回读不变；功法秒/毫秒区别、冷却、尚无产出、赛季变化、缺配置与回读失败。周期执行器另验证账号互斥、停止、批量连接及逐项结果。

这些测试验证协议调用和状态判断，不等于真实账号端到端通过。本轮仍待验证实际账号字段完整性、写后状态同步时序、功法领取转换、活动结束边界和月度自动奖励到账；未确认的分支保留 `deferred`，不会补发写命令。

2026-12-06 游戏功能入口补齐后的完整工作区验收通过：格式检查、ESLint、228 项单元测试、生产构建与 16 项 Playwright 测试。浏览器使用本机 Chrome，页面数据为合成账号；新增用例覆盖游戏功能单账号入口、深色窄屏、指定账号周常执行、回读确认、切换隔离、停止与月度明细。命令与范围记录在 [OpenSpec 验收记录](../../openspec/changes/add-periodic-task-capabilities/tasks.md#游戏功能入口验收2026-12-06)。
