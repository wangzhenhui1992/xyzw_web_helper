## 1. 核实状态来源与建立回归用例

- [x] 1.1 核实能反映当前账号当日实际竞技场战斗次数的服务器字段、响应、日期重置及缺失值语义，记录来源版本到 `docs/reference/daily-arena-state.md`。提供可区分零、一、二、三次及已领取积分场景的合成快照；无法确认时记录证据并停止依赖该字段的实现，不用猜测值代替。
- [x] 1.2 在 `test/dailyTaskRunner.test.js` 中保留官方条件 `13` 目标为 `1`，开启竞技场并固定开放时段，先加入“当天零次应发三次请求”和“积分已领奖、当天一次应再发两次”的失败用例。

## 2. 实现三次补差与状态展示

- [x] 2.1 在 `src/utils/dailyTaskState.js` 增加基于已核实来源的竞技场状态计算，并在 `test/dailyTaskState.test.js` 覆盖零至三次、超过三次、未知、跨日及账号隔离；官方积分状态计算保持原义。
- [x] 2.2 调整 `src/utils/dailyTaskRunner.js` 的竞技场入队及执行条件，使其独立于条件 `13` 的积分状态；断言当天零、一、二、至少三次分别只追加三、二、一、零次战斗，积分领取仍使用配置中的任务 ID。
- [x] 2.3 完善竞技场结束回读与最终未完成统计；回归验证一次成功后无目标、门票不足、业务拒绝、超时、断线、取消、回读不足或失败，以及可连接时恢复原阵容，不盲目重发或超过本轮初始差额。
- [x] 2.4 在 `src/components/Daily/DailyTaskStatus.vue` 增加独立的“每日竞技场战斗 3 次”目标，复用现有开关和阵容设置；在 `e2e/daily-tasks.spec.js` 验证未知、未启用、`1/3`、`3/3` 和官方积分已领奖时的正确展示。
- [x] 2.5 验证同一天重复运行不多打、已有一次或两次只补差、关闭开关不执行、不在既有开放时段时保留待继续；核对 `test/batchDailyRun.test.js` 中共用 runner 的结果传递，保持独立批量竞技场及月度入口原有规则。

## 3. 文档收尾

- [x] 3.1 更新 `docs/guides/daily-tasks.md`，说明当天累计三次、只补差、与官方一次积分任务的区别、开关及未完成原因；如果实施时已有同主题指南则合并到该文件，并同步本变更的引用。
- [x] 3.2 完善 `docs/reference/daily-arena-state.md` 的计数来源、版本、日期与缺失值语义，分别标注合成测试和真实账号验证范围；不得写入真实 Token、账号响应或凭据。
- [x] 3.3 更新 `docs/guides/README.md` 与 `docs/README.md` 的导航入口，核对新增文档的相对链接、命令和实际界面一致。

## 4. 验收与范围核对

- [x] 4.1 运行 `node --test test/dailyTaskState.test.js test/dailyTaskRunner.test.js test/batchDailyRun.test.js`，再运行 `pnpm run harness:check`；定位首个失败步骤，修复本次问题后重跑对应步骤和完整验收，记录原有问题。
- [x] 4.2 运行 `openspec validate fix-daily-arena-three-fights --type change --strict`，核对实现、文档与规格一致；用 `git diff`、`git status --short` 确认变更范围，记录实际验证与仍需真实账号核实的路径后再勾选完成。

## 提案阶段记录

2026-12-06：用户确认“当天累计打满 3 次，已打过的只补差”。通过现有 fixture 的内存合成复现确认：官方条件 `13` 目标为 `1`、当天从零次开始、竞技场启用时，当前 runner 只发送一次 `fight_startareaarena`，并返回 `incomplete: 0`。尚未修改实现、添加回归测试或操作真实账号；以上实施与文档任务均保持未完成。

提案验证：`openspec validate fix-daily-arena-three-fights --type change --strict`、四份 Markdown 的 Prettier 检查及 `git diff --check` 均通过；OpenSpec 状态为四项产物齐全，可进入实施阶段。

工作区基线验收：已执行 `corepack enable` 和 `pnpm run harness:check`，格式、ESLint、单元测试和生产构建通过。八个 Playwright 页面用例均在浏览器启动阶段失败，原因是缺少 `chromium_headless_shell-1255`，未执行页面断言。尝试 `pnpm exec playwright install chromium` 后下载约五分钟仍未完成，已停止本轮安装；完整验收尚未通过，实施阶段需先安装测试浏览器再重跑。该环境问题和现有未提交改动均不由本次提案新增文件引入。

## 实施验证

2026-12-06：12/12 项任务完成。竞技场根据官方 `area:arena:last` 的当日计数补齐三次，逐场回读确认；官方一次积分任务独立保留。任务详情增加三次目标，开关按账号保存，使用指南、协议来源及文档索引已同步。

- 定向状态、runner 与批量日常测试：86 项通过。
- 完整验收：格式、ESLint、172 项单元测试、生产构建和 9 项 Playwright 页面测试全部通过，命令退出码为 `0`。
- 页面覆盖官方积分已领奖但三次目标未完成、进度 `0/3`、`1/3`、`3/3`、未启用、未知、账号切换，以及浅色与 390px 窄屏深色展示。截图核对新增任务行没有横向溢出。
- 使用项目已有的浏览器路径配置执行完整验收：`env 'PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' pnpm run harness:check`。本轮浏览器下载已停止，页面测试实际使用本机 Chrome。
- OpenSpec 严格校验、变更文档格式检查、相对链接检查与 `git diff --check` 均通过；已对照本轮开始时的源码核对差异，保留原有未提交改动。
- 尚未执行真实账号战斗。真实服务器写后计数更新、断线后的再次补差及特殊开放限制仍需在用户授权范围内实测。

变更已具备归档条件，本次未归档。
