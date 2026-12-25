# 文档导航

按用途查找文档。开发约定统一维护在 [AGENTS.md](../AGENTS.md)，项目介绍、安装和启动入口在 [README](../README.md)。

## 目录职责

| 目录 | 内容 | 维护方式 |
| --- | --- | --- |
| `guides/` | 面向使用者的入口、操作步骤、配置与限制 | 随已交付功能更新，描述当前行为 |
| `development/` | 面向维护者的开发、测试、调试和 OpenSpec 流程 | 更新可复用的方法，不复制每次任务计划 |
| `reference/` | 协议、字段、错误码、格式和技术参考 | 标明来源、适用版本、已确认与待验证内容 |
| `reports/` | 审查、验收、实测结果及未覆盖范围 | 保留日期与验证基线，不把历史通过结果当作当前保证 |
| `archive/` | 历史快照、旧设计和旧实施计划 | 保留当时结论，明确历史状态，供追溯使用 |

按需新增主题，不预建没有内容的分类。同一主题优先更新原文件；文件名使用稳定的英文短横线名称，报告和历史设计保留日期或版本。

## 阅读入口

### 使用指南

- 部署或更新服务器上的游戏助手，可在项目内用 Codex 调用 `$deploy-xyzw`，或在 Claude Code 中调用 `/deploy-xyzw`。[部署技能](../.agents/skills/deploy-xyzw/SKILL.md)

- [使用指南索引](guides/README.md)：安装、操作说明及功能文档的入口。
- [README 使用指南](../README.md#-使用指南)：Token 导入、连接与游戏功能基础说明。
- [个人数据库与扫码导入](guides/database-workspace.md)说明[再次访问与原页重登](guides/database-workspace.md#再次访问和重新登录)、[登录暂停和安全提醒](guides/database-workspace.md#登录暂停和安全提醒)、[开启 MFA、换机和恢复码](guides/database-workspace.md#多因素认证)、管理员首次改密、创建普通用户、查看全部用户、重新扫码、数据范围、跨设备保存、冲突与备份。
- [多角色今日进度与后台托管](guides/automation.md)介绍逐角色授权、单行查看进度、分组补领、全部上线、[后台长连接与断线恢复](guides/automation.md#后台长连接与断线恢复)和 [3000 端口白名单部署](guides/automation.md#启动常驻服务)。查看[自动排程](guides/automation.md#自动排程)了解各玩法执行和补领时间，两塔的领奖和挑战权限见[咸将塔和变异咸将塔](guides/automation.md#咸将塔和变异咸将塔)，参赛权限见[功法探索、篝火营地和竞猜](guides/automation.md#功法探索篝火营地与竞猜)。
- [复制单项托管策略](guides/task-copy.md)说明如何检查来源、目标角色的差异和各自保留的权限。
- [每日任务](guides/daily-tasks.md)说明补差确认、免费项目、批量范围、本页定时任务和停止条件。
- [周期奖励与月度核验](guides/periodic-tasks.md)：游戏功能中的当前角色卡片、周常与活动领奖、月度明细，以及批量和独立调用入口。

### 开发流程

- [OpenSpec 文档收尾流程](development/openspec-workflow.md)：从规划到实现、文档更新、验证与归档的完成条件。
- [新增游戏功能开发指导](development/feature-protocol-dev-guide.md)：以黑市采购清单为例，确认协议并接入任务和界面。

### 技术参考

- [登录编号与区服角色核验](reference/role-identity.md)说明扫码选服、托管续期、游戏身份校验和旧版误拒恢复的边界。
- [全游戏模块、动作、奖励与道具总表](reference/game-action-reward-catalog.md)，可按周期筛选动作、查各档奖励，也可按道具反查来源与用途。
- [批量申请俱乐部协议记录](reference/legion-applyjoin-protocol-note.md)：当前接入方式、命令来源及待实测项。
- [每日竞技场次数来源](reference/daily-arena-state.md)：当日计数、免费次数、日期判定与验证范围。
- [周期奖励协议](reference/periodic-rewards.md)：深海周状态、通行证周任务、蟠桃大会、怪异任务、功法挂机、营地挑战、竞猜回读与月度自动发奖依据。
- [Android APK 样本](../AGENTS.md#安卓互通版-apk-参考样本)：版本、下载来源和校验值。

### 验证报告

- [自动同步与盐杯从众验收（2026-12-24）](reports/automatic-progress-and-salt-cup.md)记录旧任务自动复查、交还恢复与盐杯全服票数的验证范围。
- [任务结果核实与待办验收（2026-12-24）](reports/task-reconciliation.md)记录灯神与梦境防重、免费单抽、答题保护和新旧记录的展示规则。
- [手动与托管交接验收（2026-12-24）](reports/task-control-2026-12-24.md)记录 work-new 的专项问题、回归用例、上线前核验和未覆盖范围。

- [游戏日、周、月事项与助手覆盖盘点（2026-12-06）](reports/periodic-feature-inventory-2026-12-06.md)：全量事项目录、助手支持情况、周期边界与待核实项。
- [公共代码审查与清理记录（2026-10-02）](reports/code-review-2026-10-02.md)。
- [真实功能验证记录（2026-10-02）](reports/live-validation-2026-10-02.md)。

### 历史资料

- [菜单与操作清单 V1](archive/game-features-v1.md)：2026-12-04 的导航重排基线，不代表后续界面。
- [MultiGame 多账号设计（2026-09-02）](archive/designs/2026-09-02-multi-game-multi-account-design.md)。
- [MultiGame 多账号实施计划（2026-09-02）](archive/plans/2026-09-02-multi-game-multi-account.md)。

## 写到哪里

- 智能体协作、定位和验收约定：更新 `AGENTS.md`；`CLAUDE.md` 只导入它。
- 项目介绍、安装、启动和快速入口：更新根目录 `README.md`。
- 已实现功能的操作方法与技术说明：更新上表对应的 `docs/` 分类。
- 新需求的提案、设计、任务与增量规格：写入 `openspec/changes/<change>/`，归档保留在 `openspec/changes/archive/`，不搬到 `docs/archive/`。
- 稳定的行为要求与场景：同步到 `openspec/specs/`；规格与面向使用者的说明各自维护并相互引用。

移动文档时一起修复相对链接与引用它的 OpenSpec 文件；新增文档时在本页或对应分类索引中登记。历史报告保留原验证结果，修正旧结论时注明修正日期和依据。文档中的源码路径默认相对仓库根目录，Markdown 链接则相对当前文件。

## 文档完成检查

- 内容符合本次实际交付的行为，命令、路径和示例可核对。
- 新增或移动页面有导航入口，旧引用已更新。
- 已验证、待实测和历史结果分别标明；示例使用合成数据。
- OpenSpec 文档任务已完成，或已记录并核对无需更新的理由。

详细步骤见 [OpenSpec 文档收尾流程](development/openspec-workflow.md)。
