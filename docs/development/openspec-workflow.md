# OpenSpec 文档收尾流程

适用范围：本仓库通过 OpenSpec 管理的需求。完成一个需求包括实现、验证、同步文档和规格；写完代码或将实现任务勾选完，还没有完成文档收尾。

开发约定见 [AGENTS.md](../../AGENTS.md)，文档归类见 [文档导航](../README.md)。

## 规划时确定文档影响

1. 在 `proposal.md` 的 Impact 中列出受影响的说明和目标文件；没有文档影响时写明理由。
2. 在 `design.md` 中说明需要沉淀到文档的使用流程、架构、配置或协议结论，避免只留在设计讨论中。
3. 在 `tasks.md` 中加入独立的“文档收尾”任务组，使用 OpenSpec 的编号复选框格式，并明确更新什么、如何核对。

按需求选择目标，不要求每次都修改全部类别：

| 变更内容 | 需要核对的文档 |
| --- | --- |
| 菜单、页面操作、账号目标或使用限制 | `docs/guides/`，必要时更新 README |
| 安装、启动、配置或部署 | README 与对应开发说明 |
| 开发约定、测试入口、模块职责 | AGENTS.md 与 `docs/development/` |
| 游戏命令、字段、响应或错误处理 | `docs/reference/`，注明来源与验证状态 |
| 需要留存的审查、验收或真实账号实测 | `docs/reports/`，注明日期、基线和未覆盖范围 |
| 仅内部调整，现有说明仍准确 | 在文档任务中记录核对范围和无需更新的理由 |

任务写法示例，编号按变更中的实际顺序调整：

```markdown
## 7. 文档收尾

- [ ] 7.1 更新 docs/guides/game-features.md 中受影响的入口和步骤，与最终页面逐项核对。
- [ ] 7.2 更新 docs/README.md 及相关引用，检查新增或移动文件的相对链接。
- [ ] 7.3 核对实现、文档与规格一致，记录实际验证结果和未覆盖范围。
```

如果确认没有文档影响，仍保留可核对的任务，例如“检查已有协议说明，确认请求与响应契约未变，记录无需更新原因”。不能直接省略文档任务或先勾选再补写。

## 实现后更新当前说明

- 先搜索同主题文档，优先在原文件更新，避免同时维护两份当前说明。
- 按实际交付结果改写操作步骤、配置和限制；未完成的方案不写成已支持能力。
- 新增或移动文档后更新 `docs/README.md`、分类索引、README 和受影响的 OpenSpec 引用。
- 保留用于前后对比的历史快照；新行为写入当前指南，旧内容放 `docs/archive/` 并标明时间或版本。
- 报告记录实际执行的命令、结果与限制。没有真实账号实测时明确说明，不能把合成测试写成真实游戏验证。

常规小改动可在任务条目中记录验证结果，无需每次创建独立报告。协议结论或复杂验收需要长期追溯时再写报告并关联变更。

## 验证与归档

归档前逐项核对：

1. 实现和回归用例满足需求，执行 `pnpm run harness:check` 并记录结果。
2. 文档反映最终实现，路径、命令、示例、索引与相对链接已检查。
3. 文档任务完成；无需更新的条目已说明原因并核对。
4. 增量规格与最终行为一致，运行 `openspec validate <change> --type change --strict`；按归档流程将增量规格同步到 `openspec/specs/`。
5. 移入 `openspec/changes/archive/` 后检查引用该变更的文档及归档文件内的相对链接，修复目录深度变化造成的失效链接。

可以用以下命令查看进度与校验规格，`<change>` 替换为实际变更名：

```bash
openspec status --change <change> --json
openspec instructions apply --change <change> --json
openspec validate <change> --type change --strict
```

`openspec status` 中产物齐全不表示实现或文档已完成；`openspec validate` 校验规格格式与规则，不会替代页面验证、文档内容审查或 Markdown 链接检查。文档仍待更新时保留未完成任务，不宣称全部完成，不归档。

交付说明列出行为变化、更新的文档、实际验证结果和剩余限制；归档后标明归档位置与规格同步结果。

## 规则维护位置

- `AGENTS.md` 规定跨智能体的完成条件，`CLAUDE.md` 通过 `@AGENTS.md` 复用。
- `openspec/config.yaml` 的 `context` 和各产物 `rules` 为生成提案、设计、任务提供项目要求。
- 已存在的 `tasks.md` 不会因配置更新自动补齐，继续实现前要补上缺少的文档任务。
- `.codex/skills/openspec-*`、`.claude/skills/openspec-*` 与相关命令是工具生成文件，项目文档要求集中维护在上述文件中。

配置方式参考 [OpenSpec 官方自定义说明](https://github.com/Fission-AI/OpenSpec/blob/main/docs/customization.md)；本仓库已用本机 OpenSpec 1.2.0 的 `instructions tasks` 核对配置注入，升级后应重新检查。
