# XYZW Web Helper 智能体指南

本文件是仓库级开发约定的唯一维护入口，适用于所有智能体。先读本文件，再按任务查阅 [文档导航](docs/README.md)；无需通读全部文档。

## 项目与常用命令

- Vue 3 + Pinia + Vite 的游戏辅助前端，以游戏 Token 管理账号，通过 WebSocket / BON 协议通信。
- 在仓库根目录工作。Node.js 版本以 `.nvmrc` 为准，pnpm 版本以 `package.json#packageManager` 为准。
- 前端主要使用浏览器 localStorage / IndexedDB。`render-backend/` 是独立服务；涉及它时另查其配置和测试。
- 安装步骤与环境说明见 [README 快速开始](README.md#-快速开始)。先执行 `corepack enable`，确保 `pnpm` 在 PATH 中；验收脚本内部也会调用它。

| 目的 | 命令 |
| --- | --- |
| 安装依赖 | `pnpm install --frozen-lockfile` |
| 启动开发服务（默认 3000 端口） | `pnpm run dev` |
| 安装测试浏览器（首次） | `pnpm exec playwright install chromium` |
| 定向测试 | `node --test test/fullBackup.test.js`，替换为对应测试文件 |
| 全部单元测试 | `pnpm test` |
| 格式 / 静态检查 | `pnpm run format:check` / `pnpm run lint` |
| 生产构建 / 本地预览 | `pnpm run build` / `pnpm run preview` |
| 页面测试（先构建） | `pnpm run test:e2e` |
| 完整验收 | `pnpm run harness:check` |

完整验收依次执行格式检查、ESLint、单元测试、构建和 Playwright。默认覆盖本地前端及根目录测试，不代表真实账号或独立后端已验证。普通 Vite 预览不执行 Cloudflare Worker，代理部署见 README。

## 工作方式与完成条件

1. 开始前检查 `git status --short`，保留已有改动。明确可观察的结果；多步骤任务给出简短计划，影响实现的歧义先确认。
2. 从下表定位入口，阅读调用方和现有测试。缺陷先用现有测试或最短页面操作复现，记录输入与预期结果。
3. 只修改需求涉及的部分，沿用附近代码风格，不顺手重构、清理旧代码或引入额外抽象。
4. 行为变化补回归用例，先跑最接近该行为的测试。纯文档改动检查内容、路径和引用，不新增无关测试。
5. **同步完善文档后才算完成需求**。先查找已有主题，更新受影响的使用说明、开发说明或协议参考；没有文档影响时记录原因。OpenSpec 的具体要求见下文。
6. 交付前运行 `pnpm run harness:check`。失败时定位第一个失败步骤，修复本次引入的问题后重跑该步骤和完整检查；原有问题单独报告。
7. 用 `git diff` 和 `git status --short` 核对范围。交付说明写明行为变化、更新的文档、实际检查结果，以及仍需真实账号验证的路径。

结构查询优先使用可用的 CodeGraph：任务上下文用 `codegraph_context`，调用链用 `codegraph_trace`，多符号源码用 `codegraph_explore`。字符串、日志和 Markdown 用 `rg`；索引提示文件待同步时直接读该文件。

## 按任务定位

| 任务 | 实现入口 | 验证入口 |
| --- | --- | --- |
| 页面、路由与 Token 导入 | `src/router/index.js`、`src/views/TokenImport/`、`src/stores/tokenStore.ts` | `e2e/token-import.spec.js` |
| 本地备份与恢复 | `src/utils/fullBackup.js` | `test/fullBackup.test.js` |
| 协议编解码、连接和重连 | `src/utils/bonProtocol.js`、`src/utils/xyzwWebSocket.js`、`src/utils/wsAgent.js` | `test/bonProtocol.test.js`、`test/webSocketLifecycle.test.js` |
| 日常任务与批量执行 | `src/utils/dailyTaskRunner.js`、`src/utils/dailyTaskState.js`、`src/utils/batch/`、`src/views/BatchDailyTasks.vue` | `test/dailyTaskRunner.test.js`、`test/batchDailyRun.test.js` |
| 游戏多开与存储隔离 | `src/utils/gameLauncher.js`、`public/game/multi-game-storage-bridge.js` | `test/gameLauncher.test.js`、`test/multiGameStorageBridge.test.js` |
| 主题、共享界面与布局 | `src/composables/useTheme.js`、`src/components/`、`src/layout/DefaultLayout.vue` | 对应单元测试与页面测试 |
| 构建、自动导入与样式 | `vite.config.js`、`uno.config.ts`、`src/assets/` | `pnpm run build` |

组件按功能组织在 `src/components/` 下；页面在 `src/views/`，状态在 `src/stores/`，可复用逻辑在 `src/utils/`、`src/composables/` 和 `src/hooks/`。优先复用现有模块。

## 核心架构与修改约束

主要数据流：Token 导入 → 解析并持久化 → 选择账号 → 连接管理 → WebSocket → BON 游戏消息 → 账号状态与界面。

### Token 与状态

- `tokenStore.ts` 负责 Token 生命周期、当前账号、连接状态和任务协作。增删改选通过 store 方法执行，如 `addToken`、`updateToken`、`removeToken`、`selectToken`、`refreshToken`，不要绕过它直接修改 `gameTokens`。
- 导入涉及手动 Base64、URL 和 BIN 等入口；保留各种格式的解析与错误反馈。修改共享解析逻辑时覆盖受影响的入口。
- 账号数据、请求回调和任务结果要关联正确的 Token ID；切换账号时避免旧请求写入新账号的显示状态。
- 简单持久化状态沿用 VueUse `useLocalStorage`；二进制数据沿用 `src/utils/tokenDb.js` / `src/hooks/useIndexedDB.ts`。恢复、导入导出和多标签页协作应一起考虑。
- `TokenData`、`WebSocketConnection` 等类型以 `tokenStore.ts` 为准。修改 store 时同步类型，不在文档中复制完整接口或可变默认值。

### WebSocket 与 BON 协议

- `xyzwWebSocket.js` 负责命令注册、发送队列、心跳、请求响应和重连；通过 store 的连接及发送接口接入，保留连接池、限流和跨标签页协调。
- 需要确认结果的操作使用 `sendMessageWithPromise` / `sendWithPromise`，处理断线和超时；按实际实现核对参数与默认值。
- `bonProtocol.js` 提供二进制编解码、`ProtoMsg`、`GameMessages` 及 LZ4 / XOR / XXTEA 相关处理。BON 数据是二进制；复用现有编码链路，核对 `cmd`、`body`、`seq`、`ack` 和响应映射。
- 新协议先确认命令、字段、编码和响应来源，再接任务和 UI。写操作按适用场景做写后读校验，区分已证实行为与待实测推测。详见 [游戏功能开发指导](docs/development/feature-protocol-dev-guide.md)。
- 连接、事件监听、定时器和待响应请求应由所属生命周期清理；不要在单个组件卸载时误关其他任务共用的连接。

### 任务、路由与界面

- 单账号日常复用 `DailyTaskRunner`，批量任务沿用 `src/utils/batch/` 的任务和配置组织；执行时明确目标账号、进度、日志、停止和收尾行为。
- `src/router/index.js` 组合手工路由与 `src/views/` 的文件路由，并处理 Token 访问条件。改页面时保留相关旧地址、导入参数和路由守卫行为。
- Vue 组件使用 Composition API 与 `<script setup>`，保持现有 JS / TS 分工。应用导入使用 `@/`（指向 `src/`）；Node 直接运行的脚本使用相对路径。
- Vue、Vue Router、Vue I18n API 和部分组件由 Vite 插件自动导入；以 `vite.config.js` 为准。Arco 组件经 resolver 解析，Naive UI 沿用现有导入方式。
- 主题统一使用 `useTheme()`，检查深浅主题和移动端。翻译沿用 `src/locales/` 与已有 i18n 用法，样式沿用现有 SCSS / UnoCSS。
- `src/auto-imports.d.ts`、`src/typed-router.d.ts`、`components.d.ts` 是生成声明；从源文件和构建配置处理差异，不手工修补生成结果。

## 测试、调试与数据

- 协议和状态回归测试放在 `test/*.test.js`，可复用 `test/helpers/loadModule.js` 隔离浏览器与网络依赖。
- 跨页面行为放在 `e2e/*.spec.js`，使用独立浏览器上下文和合成本地数据。浏览器失败可运行 `pnpm exec playwright show-trace <trace.zip>`。
- 调试可使用 `src/components/Test/` 的消息 / WebSocket 工具、DevTools 的 Network / Application 面板及 `src/utils/logger.js`。手工协议脚本 `pnpm run testr`、`pnpm run testd` 按需使用，不替代验收套件。
- 真实 Token、BIN、账号备份和带凭据的 WebSocket URL 留在本机，不写入代码、日志、文档或提交。文档示例和回归测试使用合成数据；真实账号操作按用户授权范围执行。

## 文档与 OpenSpec

- [docs/README.md](docs/README.md) 定义目录职责和文档索引：`guides/` 使用指南、`development/` 开发流程、`reference/` 技术参考、`reports/` 验证报告、`archive/` 历史资料。
- 本文件维护智能体约定，README 维护项目介绍与快速开始；同一规则保持一个维护位置，其他文档用链接引用。
- OpenSpec 变更的提案、设计、任务和增量规格留在 `openspec/changes/<change>/`；正式规格在 `openspec/specs/`。面向使用者和维护者的文档更新到 `docs/`，不能只留在变更目录。
- 规划时列出文档影响和目标文件，`tasks.md` 必须包含可检查的文档任务。实现完成后同步文档、新增或移动页面后更新索引与引用，归档前核对任务、文档、规格和验证结果。
- 无文档影响也需在文档任务中说明理由并核对后勾选。文档仍缺失或待更新时，不将需求标记为全部完成，不进行归档。
- 流程细节见 [OpenSpec 文档收尾流程](docs/development/openspec-workflow.md)。项目级要求同时配置在 `openspec/config.yaml`，不通过修改自动生成的技能文件维护。

## 安卓互通版 APK 参考样本

研究游戏接口或扩展功能时，可对照官方 Android 互通版，核对字段、响应和错误处理。记录 APK 版本与观察来源，并将已确认行为转成合成数据回归测试。

- 样本：`0.36.0`（versionCode `186`），包名 `com.hortor.games.xyzw`。[官方下载页](https://www.hortorcx.com/web-page/#/home?gameId=xyzwprod) · [该版本 APK](https://xxz-xyzw-res.hortorgames.com/xyzw_android/20260924172834-android_0.36.0_Release_1278ee41.apk)
- 云工作区样本路径：`/workspace/shared/downloads/xyzw-android-0.36.0.apk`；此路径不代表本机已下载。
- SHA-256：`3629eac645790e71539acc1e98d9065651dd2a3ff69bd8f14b7e0b693578b920`。可用 `sha256sum`（macOS 使用 `shasum -a 256`）核对。
