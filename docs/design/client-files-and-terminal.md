# 客户端文件浏览与终端执行 — 功能设计说明

任务 #5 · 状态：设计稿（未实现）· 2026-11-29 · 分支 `eta/task-5`

> 落到 main（已含 #1114）之后：目录浏览用 `projects.directory`，预览用 `projects.readFile`（256 KiB，远程机器走 SSH）。`places.read` 只留在 `@eta/places` 里当纯函数，不注册 wire，UI 不调用。高亮和 Markdown 渲染不需要超过 256 KiB。

> 本稿由两轮并行执行的产出合并而成：第二轮并入了 wire 取消语义与 `{unordered:true}` 注册先例、Lody `site-docs` 六篇的逐篇核对、路径包含校验、列举的 git 感知问题、开放问题 8–13 等。合并经过见任务时间线。

## 1. 动机

右侧栏「Artifacts」面板只显示 `publish_artifact` 发布的静态站点：页面跑在沙箱 WebView 里，读不到本机文件系统、不能执行命令。用户想看项目文件或跑一条命令，今天只有两条路——切去编辑器/IDE，或在聊天里让智能体代查。两者都把「看一眼」变成了「一轮对话」或「一次窗口切换」。

本设计让 eta 客户端自身能：

1. **浏览项目文件**：目录树/清单 + 文件内容只读查看。
2. **运行命令**：本机项目在 Files 页开一个交互 shell（键入即进该 shell）。不在这台机器上的项目没有终端，也不留一次性运行按钮。host 上的 `projects.run` 仍在，Files 页不再调用它。

边界（任务描述已定）：遵循现有机器/权限模型——文件与命令属于某台机器上的某个项目；不绕过现有任务/确认机制；Artifacts 面板语义不变。

## 2. Lody 参考（LodyAI/Lody）

Lody 是共享工作区产品：任意 ACP agent + 机器经 daemon 接入，桌面/移动/Web/CLI 多端派活。eta 与它同族（都有 daemon 机器模型），但 eta 是自托管单主机、四端共用一套 client 代码。值得借鉴的交互与其在 eta 里的对应（下列交互逐条核对自其 `site-docs/content/docs/` 原文：`file-list` / `terminal` / `session-tabs` / `worktrees` / `local-project` / `diff-viewer` 六篇）：

| Lody 做法                                                                                                                                                                                          | eta 里的对应与取舍                                                                                                                                                                                                                                        |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 会话旁直接浏览工作区文件、看 per-turn / 全会话 diff，行级评论，PR+CI 状态                                                                                                                          | eta 已有 worktree 化任务（`apps/eta/src/tasks/workspace.ts`），「任务 diff 视图」是天然对应物，放后续范围                                                                                                                                                 |
| 终端入口在会话顶部工具栏（⌘J / Ctrl+`），终端出现在聊天区底部而非侧栏                                                                                                                              | eta 的聊天区底部已有吸底滚动先例（`ProcessWindow` 固定 176 高、读者上滑让位，`apps/client/src/pages/chat/process-step.tsx`）——命令面板沿用「底部展开」心智                                                                                                |
| tabs 化工作区：chats / files / diffs / terminals / previews 平铺                                                                                                                                   | eta 是右栏 tab（`PanelTab`，`apps/client/src/pages/chat/conversation-panel.tsx:37`）+ 移动端 more 页；Files 作为新 tab 融入现有结构，不引入新窗口模型                                                                                                     |
| 机器信任模型：文件与命令属于某台机器，权限跟机器走                                                                                                                                                 | eta 已内建：project = machine + path（`apps/eta/src/projects/plugin.ts:1-7`），places 的一切按机器回答（`packages/client-contracts/src/places/types.ts:1-8`）——直接复用，不新造信任层                                                                     |
| 远程机器不开放终端（旧版核实：仅本地会话有终端入口，远程/Web/移动不显示）                                                                                                                          | daemon 链路的 `run` 仍是一次性整段返回、无 PTY 流（`apps/eta/src/machines/link-transport.ts:29-54`）。本机项目的 Files 页是交互式 PTY；不在这台机器上的项目没有终端，也不退回运行按钮。远程交互式 PTY 仍要等链路能中途流式——与 Lody「先本地、后远程」一致 |
| 两个文件面：**Project files**（无会话即可浏览，mobile 从 Projects tab → Files 钻目录、开文本文件）与 **Session files**（会话侧栏 Files tab，当前会话 worktree 全量清单，**本会话改动的文件高亮**） | 「两层文件面」的划分直接可借：对应 eta 的 project 目录层（MVP）与任务 worktree 层（后续）；「改动高亮」是 worktree 层的核心卖点                                                                                                                           |
| 只读预览的可用性状态机：过大 / 二进制 / 只读 / **宿主机器离线** 都在状态栏说明原因，不渲染半空的页面（`file-list.mdx`）                                                                            | eta 的 daemon 机器离线是常态，离线/不可读态必须一等公民                                                                                                                                                                                                   |
| 会话 tabs：chats / files / diffs / terminals / previews 并排，桌面左右分栏（`session-tabs.mdx`）                                                                                                   | 不借：eta 无多 tab 工作区模型，右栏 tab（§5.1）已够 MVP                                                                                                                                                                                                   |

## 3. 设计原则

1. **作用域挂在 project 上**：一切文件/命令操作以 `projectId` 入参，机器与路径由 host 解析，客户端永远不自己拼远端绝对路径（places 的既有纪律，`packages/client-contracts/src/places/types.ts:3-6`）。
2. **客户端发起 = 用户行为**：新能力全部是 wire action（与 `conversations.send` 同级信任——`/ws` 握手已被 `access.ts` 的 origin+token 把关，client 侧有 `can(op)` 权限面，`apps/client/src/services/host.ts:418`）。**不注册为 agent 工具**：智能体继续走既有 Bash 工具与会话审批，本功能不给智能体新增越权面。
3. **读取先行**：MVP 只读文件、只跑用户亲手输入的命令；编辑/写文件、agent 桥接全部后置。
4. **本地与 daemon 同构**：命令执行写在 `SshTransport` 一侧（`transportOn`，`apps/eta/src/machines/shell.ts:14-26`），两种机器一次写好；daemon 版本不足的场景用 `unsupported` 问题码 + capabilities 协商降级（`mkdir` 已有先例，`packages/client-contracts/src/places/types.ts`）。
5. **Artifacts 面板不动**：文件浏览与命令是新 tab/新面板，产物面板保持「发布的静态站点」语义。

## 4. 现状盘点（已在 `eta/task-5` 分支逐文件核实）

| 能力               | 位置                                                                                                                 | 现状                                                                                                                                                                                                             |
| ------------------ | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 目录列举（按机器） | `apps/eta/src/places/plugin.ts:211`（`places.list`）、`:224`（`places.search`）                                      | 已可用；新会话的项目选择流程已在消费（`apps/client/src/pages/new-conversation/use-place-flow.ts`）                                                                                                               |
| 项目文件清单       | `apps/eta/src/projects/plugin.ts:132`（`projects.files`）→ `apps/eta/src/projects/files.ts`                          | 跨机器 `git ls-files` / 有界 `find`，浅序、截断标记；composer `@` 补全在用（`apps/client/src/pages/chat/composer.tsx:161`）                                                                                      |
| 跨机器命令执行原语 | `apps/eta/src/machines/shell.ts:14`（`transportOn`）→ `packages/eta-ssh/src/transport.ts:74-82`（`SshTransport`）    | `run(script, {input, timeoutMs, signal, onChunk})`；本地 `LocalTransport` 是 spawn + 逐块 `onChunk` 真流式（`packages/eta-ssh/src/local-transport.ts:134-160`）                                                  |
| daemon 链路执行    | `apps/eta/src/machines/link-transport.ts:29-70`                                                                      | 一次性调用：输出整段返回、stdin 可传（base64）、可 abort（code 143）、超时 code 124；单脚本默认 60s、上限 `LINK_LIMITS.runTimeoutMs` = 2h（`packages/client-contracts/src/link.ts:63-77`）；**无 PTY、无中途流** |
| 右栏 tab 结构      | `apps/client/src/pages/chat/conversation-panel.tsx:37`                                                               | `PanelTab = "Context" \| "Tasks" \| "Pending" \| "Artifacts"`——Files tab 的接入点                                                                                                                                |
| 文本渲染           | nsh `TextView`（CommonMark+GFM，`apps/client/src/components/text.tsx:11`）                                           | 文件预览复用 TextView：代码按扩展名围栏高亮，Markdown 默认渲染并可切回高亮源码；无专用 diff 渲染器                                                                                                               |
| 鉴权与权限面       | `apps/eta/src/access.ts`（origin+token，守 `/ws`）；`apps/client/src/services/host.ts:418`（`can(op)` 读握手 `ops`） | wire action 天然过闸；新增 action 只需决定是否进 `ops` 协商                                                                                                                                                      |
| **文件内容读取**   | `@eta/places` 无 `read` op                                                                                           | **MVP 的主要缺口**：`MachinePlaceOp` 只有 capabilities/resolve/list/search/mkdir/repos/clone（`apps/eta/src/places/on-machine.ts:30-38`）                                                                        |
| daemon 侧执行入口  | `apps/daemon/src/node.ts:412`（`peer.handle("exec")` → 本机 `LocalTransport`）                                       | MVP 不动 daemon 的依据：`exec` 已带超时/中止/base64 stdin，命令面板直接消费                                                                                                                                      |

## 5. 方案

### 5.1 MVP-A：文件浏览

**Host 侧**

- `@eta/places` 新增 `read` op：

  ```ts
  // packages/eta-places 与 client-contracts/src/places/types.ts 同步
  { op: "read", path: string, offset?: number, limit?: number }
  // → { path, size, binary: boolean, content: string /* utf8, 截断时标 truncated */ , truncated: boolean }
  ```

  - 上限建议 1 MiB/次（composer 附件分块 384 KiB、链接帧上限 8 MiB，取中间量级）；超出返回前缀 + `truncated`，客户端提示「打开前 N 行」。
  - 二进制探测：前 8 KiB 含 NUL 或无效 UTF-8 即判 binary，只回元信息（大小、路径），内容留给后续的下载路由。
  - primary 与 daemon 双实现；旧 daemon 不认识 `read` → 走 `unsupported`（对齐 `mkdir` 的 capabilities gating 先例）。
  - 路径包含校验：入参 `path` 拒绝 `..`，并在目标机器上 `resolve` 后要求结果仍在所列目录内（symlink 解析后逃逸即拒绝）。读取端选「解析后包含」而非 artifacts 式一刀切拒绝 symlink，因为正常仓库里 symlink 常见。
- `apps/eta/src/places/plugin.ts` 注册 `handle("read", …)`，入参带 `machineId`，与 `list` 同构。

**Client 侧**

- `conversation-panel.tsx` 的 `PanelTab` 增加 `"Files"`；无 project 的会话（不在项目里的群聊）隐藏该 tab。
- 列表：MVP 用**搜索框 + 扁平清单**（数据源就是 `projects.files`，与 composer `@` 同源），不做完整树——目录树留后续（`places.list` 已具备能力，纯 UI 工作），形态采用 Lody mobile 的逐层懒展开（drill-down）心智。
- 预览：点文件 → `projects.readFile`（不是 `places.read`）。普通文本和代码按扩展名放进带语言的代码围栏（只读高亮，横向滚动）；`.md` / `.markdown` / `.mdx` 默认用 TextView 渲染，同一预览可切回高亮源码；binary 只显示路径和大小，截断仍提示打开了前 N 行。上限 256 KiB。
- 文案：新 i18n 域 `apps/client/src/i18n/messages/files.ts`，`[EN, ZH]` 元组，禁止裸字符串。

**不做（MVP）**：编辑/保存、diff、目录树、PDF/Office/表格/图片查看、非 project 的任意路径浏览（有 `places.list` 能力，但暴露面先收窄到已登记项目）。语法高亮和 Markdown 渲染已做（见上）。本机交互式终端已做（§5.2）；远程交互式 PTY 仍不做。

### 5.2 MVP-B：命令执行（host 上仍是一次性 `run`；Files 页是本机终端）

**Host 侧**

- `projects` plugin 新增两个 action（`apps/eta/src/projects/plugin.ts`）：

  ```text
  projects.run    { projectId, command, timeoutMs? }  → { runId }
  projects.runStop { runId }                          → { stopped: boolean }
  ```

  两个 action 都按慢操作注册 `{unordered: true}`（读机器的 op 不堵连接的串行尾，先例 `apps/eta/src/plugins/plugin.ts:394`）。取消必须是独立 action：wire 协议没有客户端→host 的通用调用取消（只有 host→daemon 的 link `cancel`，`packages/client-contracts/src/link.ts` 的 `SvcMessage`），`runStop` 即为此设。

- 运行器（建议新文件 `apps/eta/src/projects/runs.ts`）：
  - `transportOn(machine, hub).run("cd <project.path> && <command>", { timeoutMs, signal, onChunk })`。
  - 每次 run 一个 `AbortController`，注册进内存 map（上限并发/数量，防泄漏）。
  - **输出推送**：run 状态发布到 target `projects.runs.<runId>`，section `output`（按序追加 stdout/stderr 块）与 `status`（running / code / timedOut / aborted）。本地机器经 `onChunk` 实时推（wire-service 的 push/pacer 已具备增量推送能力）；daemon 机器在调用返回时整段落 section——同一 target 形状，两种时序，客户端无感。
  - 上限：默认 `timeoutMs` 60s、上限 2h（`LINK_LIMITS.runTimeoutMs`）；输出累计 cap（建议 1 MiB，超出截断并标记）；run 终态后 target 保留可 dispose 的短生命周期（客户端 `target:missing` 本就是常态语义）。
- 产物面板语义不变：命令输出不进 artifacts，只在该面板里。

**Client 侧**

- Files tab 底部一条命令输入行 + 「运行」按钮（⌘Enter）；运行中显示目标机器徽标与项目路径（`~/Developer/eta · 这台 Mac` 的既有 display 规则，`apps/eta/src/projects/plugin.ts:34-44`），输出区吸底滚动（沿用 `ProcessWindow` 的让位交互）。
- 历史：按 project 存 Storage（`eta.run-history.v1` 之类），只存命令行文本，可重跑。
- 停止：运行中「停止」按钮 → `projects.runStop`。

**Files 页现状（任务 #16）**：底部不再是命令输入和运行按钮。项目在本机时，同一位置是一个交互终端（`projects.terminalOpen` / `terminalInput` / `terminalResize` / `terminalClose`；输出是 `projects.terminals.<id>` 上的事件，`data` 为字符串，`exit` 为 `{ code }`）。shell 沿用本地 shell（Unix `/bin/sh`，Windows 为 Git 的 `sh.exe`，可用 `ETA_LOCAL_SHELL` 覆盖）。不在本机的项目显示「这台机器没有终端」，不退回 `projects.run`。`projects.run` / `runStop` 仍在 host 上，Files 页不再调用。

**安全边界（明说）**

- 信任级别与 `conversations.send` 相同：已过 token 闸的真人用户，在自己已登记的项目里，以 host/daemon 进程用户身份执行——与用户在终端里亲手跑等价，也不宽于 agent 的 Bash 工具今天的权限面。
- 不进任何会话的工具电池（`tasks/tools.ts` 模式不适用于此）：智能体无法调用 `projects.run`。
- 可选加固（开放问题 §7.6）：破坏性命令的客户端确认弹窗（`rm -rf`、`sudo` 等启发式）、host 侧运行审计日志。

### 5.3 后续范围（明确不在本 MVP）

1. **远程交互式 PTY**：本机已接上（POSIX 用 Bun 的 PTY，Windows 用 `@lydell/node-pty`；客户端是 NSH `Terminal`，web 与原生都画）。daemon 链路仍是整段返回，远程终端继续不做。
2. **任务 diff 视图**：任务 worktree 的 `git diff`（`apps/eta/src/tasks/workspace.ts` 已管理 worktree 生命周期），对应 Lody 的 per-turn diff；可复用 run 面板的输出区交互。
3. **文件编辑/写**：走 inbox 审批（`ask`）或显式确认对话框；写操作必须过机器的 places 写路径。
4. **目录树 UI**：`places.list` 惰性展开，替换扁平清单。
5. **大文件/二进制下载路由**：类 artifacts 的 HTTP 路由（`apps/eta/src/artifacts/routes.ts` 的 capability 模式），带 `Content-Security-Policy` 与访问闸。
6. **移动端**：Files 只读清单天然可用；命令面板按平台裁量（移动端跑命令的审慎默认可以是「仅查看历史 + 确认弹窗」）。
7. **变更文件高亮**：清单/树里标记「本会话或本任务改过的文件」——`git status --porcelain` 一段脚本经 `transportOn` 即可（Lody Session files 的核心卖点，eta 的对应物是任务 worktree）。
8. **独立项目文件页**：Lody 的 Project files 层——侧栏项目列表直接进文件浏览，无需开会话。
9. **快速打开 / 文件内搜索**：Markdown 预览已做（`.md` / `.markdown` / `.mdx` 默认渲染，可切回高亮源码）。快速打开和文件内搜索仍未做。

## 6. 涉及模块清单

| 层        | 文件                                                                                                                      | 改动                                                                                           |
| --------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| contracts | `packages/client-contracts/src/places/types.ts`                                                                           | `read` op 与结果类型、`PlaceProblem` 无需新增                                                  |
| contracts | `packages/client-contracts/src/projects.ts`（若无则在就近域文件）                                                         | `run`/`runStop` 参数与 run 状态类型                                                            |
| 地板      | `packages/eta-places/src/places.ts`                                                                                       | `read` 实现（primary）                                                                         |
| daemon    | `apps/daemon`（`DaemonServiceParams.places`）                                                                             | `read` 实现 + 版本协商                                                                         |
| host      | `apps/eta/src/places/plugin.ts`                                                                                           | `handle("read")`                                                                               |
| host      | `apps/eta/src/projects/plugin.ts`                                                                                         | `run` / `runStop` action                                                                       |
| host      | `apps/eta/src/projects/runs.ts`（新）                                                                                     | 运行器：transport、AbortController、`projects.runs.<runId>` 发布、输出 cap                     |
| host      | `apps/eta/src/product.ts`                                                                                                 | 装配接线（若 runs 需要独立 store/生命周期）                                                    |
| client    | `apps/client/src/pages/chat/conversation-panel.tsx`                                                                       | `PanelTab` + "Files"                                                                           |
| client    | `apps/client/src/pages/chat/files/`（新目录）                                                                             | 清单、预览、本机终端（`index.tsx` / `file-list.tsx` / `file-view.tsx` / `terminal-panel.tsx`） |
| client    | `apps/client/src/i18n/messages/files.ts`（新）                                                                            | `[EN, ZH]` 元组                                                                                |
| client    | `apps/client/src/services/host.ts`                                                                                        | 若 `run` 进 `ops` 协商则补类型化助手                                                           |
| 测试      | `packages/eta-places`（place 规则测试同侧）；`apps/eta` wire 层；`apps/client/test/files.test.tsx`（`nsh/test` headless） | read 规则、run 状态机、面板渲染与吸底滚动                                                      |

## 7. 开放问题

1. **read 走 places op 还是 HTTP 路由**：文本走 wire op（与 list 同构、离线语义复用）是本设计的取舍；大文件/二进制下载是否需要 artifacts 式路由（capability + CSP + 闸）待实现时定。倾向：MVP 只做 op，路由留给「下载」需求。第三选项留作对照：`projects` 插件内走 `transportOn` 脚本式 `cat`（输出 base64 包装）——MVP 零 daemon 改动、无版本协商，但每读一个文件起一段 shell、二进制必走 base64；若「不动 daemon」是硬要求，此选项可用。
2. **run 状态的 target 形状**：独立 target `projects.runs.<runId>`（本设计）vs 挂在 `projects.<id>` 的 `runs` section（带封顶历史）。前者生命周期干净，后者客户端少一次 follow；实现前拿 wire-service 的 target 生命周期规则定夺。
3. **本地流式的推送频率**：`onChunk` 逐块直推 vs 节流（wire-service 每订阅者 pacer 已存在，确认默认值即可）。
4. **非 project 会话**：Files tab 隐藏（本设计）还是允许浏览机器任意路径（`places.list` 能力上可行，暴露面更大）？MVP 收窄，后续可加「浏览机器」入口。
5. **daemon 版本协商**：`read` 与流式增强都依赖 daemon 升级；capabilities 需要新位（`mkdir` 先例），旧 daemon 的降级文案要进 i18n。
6. **命令确认与审计**：是否对匹配启发式黑名单的命令弹确认；host 是否记运行审计（只记命令行与退出码，不记输出）。涉及安全评审，建议实现在即先出一页 threat note。
7. **并发与资源**：单 project 并发 run 上限、总并发上限、输出 cap 的具体数值——对齐 `LINK_LIMITS` 既有量级再定。
8. **列举的 git 感知**：`projects.files` 是 git 感知（tracked + 未忽略的 untracked），会藏掉 `.env` 与构建产物——「看项目」是对的，「调试构建问题」是错的。建议默认 git 感知 + 目录级「显示被忽略项」开关。
9. **Windows 主机的命令语义**：`LocalTransport` 在 Windows 用 Git 的 `sh.exe`（`packages/eta-ssh/src/local-transport.ts` 的 `windowsShell`）。命令面板对 Windows 用户呈现 sh 而非 PowerShell 语义——agent 侧已是同样事实，UI 文案说明即可还是提供选项？
10. **与 composer `@` 补全的读模型并存**：目录树落地后，composer 的平铺清单是否改走 `places.list`？建议不改（平铺对补全更合适），维持两个读模型。
11. **readFile 的图片支持**：MVP 只做文本；图片走 base64 op 变体还是复用附件下载管线（`conversations.attach` 的分块模式），实现时定。
12. **刷新语义**：daemon link 上没有文件系统 watch。手动刷新 + 「重新拉取本层」够不够？轮询不做。
13. **子目录 cwd**：命令面板允许在 project 内选子目录为 cwd（同样过包含校验）吗？建议允许——`cd` 自由本来就在命令里。

## 8. 后续任务拆分建议

由易到难、可独立合并：

| #  | 任务                                                         | 规模预估 | 验证                                                                  |
| -- | ------------------------------------------------------------ | -------- | --------------------------------------------------------------------- |
| T1 | `places.read` op（contracts + eta-places + plugin + daemon） | 小-中    | `bun test`（eta-places / wire 层）；旧 daemon → `unsupported` 用例    |
| T2 | Files tab UI（清单 + TextView 预览 + i18n）                  | 中       | `apps/client` 的 `nsh test` headless 用例 + `bun run check:affected`  |
| T3 | `projects.run`/`runStop` + 命令面板（含本地流式推送）        | 中       | wire 状态机测试（超时/abort/截断）+ client 面板测试                   |
| T4 | daemon 链路流式帧 + PTY 终端                                 | 大       | 链路协议测试 + 手工多机验证；单独设计评审                             |
| T5 | 任务 worktree diff 视图                                      | 中-大    | 复用 T3 面板；diff 数据走 `transportOn` 的 `git diff --stat/-U0` 脚本 |

依赖关系：T2 依赖 T1 的 `read` op；T3 只依赖契约、不依赖 T2，可并行开工。每条都遵循仓库贡献约定：描述性分支名、约定式提交主题、`bun run check:affected` 全绿。

## 9. 架构示意

```text
  client (nsh, 四端)                       eta-host                        machine
┌──────────────────────┐   /ws   ┌──────────────────────────┐   SshTransport
│ conversation-panel   │         │ places plugin            │    ┌────────────┐
│  └ Files tab         │────────▶│  list / search / read ───│───▶│ primary:   │
│     ├ 文件清单        │         │ projects plugin          │    │ 本进程文件  │
│     ├ TextView 预览   │         │  files / run / runStop ──│───▶│ LocalTransport│
│     └ 命令面板        │◀────────│  runs.<runId> 状态推送    │    │ (spawn+onChunk 流式)
│        (follow target)│  push   │ (wire-service pacer)     │    ├────────────┤
└──────────────────────┘         └──────────────────────────┘    │ daemon:    │
                                                                │ link 整段返回│
                                 Artifacts 面板/语义：不变        │ (无 PTY,MVP)│
                                                                  └────────────┘
```
