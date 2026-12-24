# Eta 桌面窗口改造追踪

分支 `feat/desktop-window-materials` 从 `origin/main` 的 `e96471a02` 建立。范围为客户端窗口和外观偏好，两种界面共享窗口行为，保留各自排版、图标和圆角。Web 与移动端沿用现有窗口布局。

## 实施顺序

- [x] 对照 Nex、Eta 两套风格规范及 NSH 0.9.0 平台实现，确认 Linux 仅提供窗口透明，模糊取决于用户的合成器。
- [x] 统一界面风格名称为简约（Minimalist）、多彩（Colorful）。读取旧偏好，保持默认简约。
- [x] 公共桌面窗口。macOS 使用原生左上角按钮，Windows 与 Linux 左上角绘制方形关闭、最小化、最大化或还原按钮。保留标题栏拖动和原生窗口操作。
- [x] 简约与多彩的顶行左侧依次为窗口控制、ETA 主机切换，右侧依次为搜索、折叠。新建按钮放在「群组」或「群聊与会话」一行的右侧。简约保留分隔线，多彩保留卡片。设置、启动、连接等无侧栏页面仍可操作窗口。
- [x] 统一背景材质与降级。主内容保持可读，导航和浮层用透明色、弱描边区分层级。Linux 提供透明与实色选择，不安装扩展或修改系统合成器。
- [x] 验证并更新功能文档，记录未完成的平台实测。

## 验收清单

- [x] 客户端类型检查、针对性测试、格式与变更检查。
- [x] Windows 开发版检查两套风格，独立窗口验证最小化、最大化、还原、关闭和系统命中区域。
- [ ] Windows 实机补测系统贴靠菜单、跨屏拖动、实际拖边缩放、透明开关跨进程重启回读。
- [x] 检查窄窗口、侧栏折叠、主机菜单、搜索和新建，确认各入口不重叠，快捷键仍可用。
- [x] macOS 实窗验证材质，窗口在前台时左右侧栏透出背后内容，在后台时为实色。
- [ ] macOS 验证原生控制避让和全屏。Linux 在有、无背景模糊的环境验证透明与实色。

## 验证记录

- 简约与多彩的左右常驻侧栏共用系统材质和透明开关。实色底仅覆盖中间聊天区，窄屏覆盖聊天的抽屉仍用实色。Windows 实窗读取简约左右栏均为 `#f6f6f7d6`，聊天区为 `#ffffffff`。

- 简约版工作区恢复 40 点标题行。Windows 实窗验证侧栏 315 → 64 → 315，折叠时展开按钮在红绿灯下方，聊天区顶部不下移。多彩版使用 44 点顶栏，Windows 实窗验证侧栏 339 → 64 → 339，聊天标题始终位于 y = 0，折叠时保留群聊新建入口，搜索使用 Ctrl+K。Windows、Linux 的按钮方块为 14 × 14，点击区为 24 × 28，两套界面的折叠栏内均为 20 × 28。悬停图标改为以 (7, 7) 为中心的 SVG，避免字体基线偏移。Windows 原生截图放大 8 倍核对了关闭、最小化和最大化图标。
- 独立 Windows 窗口通过系统命中测试，三个按钮依次返回 HTCLOSE、HTMINBUTTON、HTMAXBUTTON。系统识别了标题栏和左边缘。发送对应的非客户区按下、松开消息后核对了窗口状态。开发热更新曾因旧窗口尚未释放而退出，窗口权限允许两个普通窗口短暂共存，应用仍只创建一个主窗口。
- Windows、macOS 默认启用透明，Linux 默认实色。设置 → 外观 → 窗口透明效果仅改变本机导航、搜索与主机浮层填充，不改系统设置。`eta.appearance.windowTransparency` 存储 `true` 或 `false` 字符串。旧版 `eta.appearance.uiVersion` 的 `legacy` 和 `next` 分别对应 `minimalist` 和 `colorful`。
- `apps/client/test/desktop-window.test.tsx` 覆盖三平台布局、旧偏好回读、两套外观页共享开关、悬停图标居中、窄屏与重连、折叠后搜索和创建入口。偏好回读以存储快照重新打开测试应用。macOS、Linux 为模拟平台测试，Linux 尚未验证实际系统材质。
- macOS 关闭主窗口改为隐藏而不是关闭：重新打开复用同一窗口，保留工作区状态、主机连接和尚未完成的引导，避免重新走启动骨架屏；Windows、Linux 关闭窗口仍按平台退出应用。`apps/client/test/desktop-window.test.tsx` 覆盖隐藏、重开复用与窗口内状态保留。
- 各平台的侧栏材质与填充。对比度取默认配色的次要文字在最不利背景上的值：深色主题背后为纯白，浅色主题背后为纯黑。

  | 平台                   | 系统材质                                        | 填充不透明度 | 默认     | 最低对比度（深色 / 浅色） | 窗口失去焦点时 |
  | ---------------------- | ----------------------------------------------- | ------------ | -------- | ------------------------- | -------------- |
  | macOS                  | `sidebar`（`NSVisualEffectView`，窗口后方混合） | 50%（`80`）  | 透明     | 4.6 / 4.8                 | 实色           |
  | Windows 11 22H2 及以上 | `popover`（Acrylic）                            | 84%（`d6`）  | 透明     | 5.5 / 5.0                 | 实色           |
  | Windows 更早版本       | 无，窗口使用自身底色                            | 84%（`d6`）  | 实色观感 | 与实色相同                | 不变           |
  | Linux                  | 无，模糊取决于合成器                            | 90%（`e6`）  | 实色     | 透明时 5.2 / 4.7          | 不变           |

- 导航列整列使用材质，一直通到窗口顶部，内容区从上到下为实色。设置页没有工作区侧栏，窗口栏按分区列表的宽度延续同一种填充（`WindowBar` 的 `column`）。没有导航列的页面和窄窗口使用实色窗口栏。
- 材质上最浅的文字（`faint`）按次要文字（`muted`）的颜色显示（`materialPalette`）。`faint` 在 macOS 的 50% 填充上最低只有 3.4:1。其他配色的次要文字在材质上换用该配色的 `mutedInk`：One 深色的 `muted` 最低为 3.1:1，Nord 深色和 Catppuccin Frappé 为 3.9 和 4.0，Rosé Pine 浅色为 4.1，换用后依次为 3.9、5.2、4.9 和 4.8。One 深色、Solarized 和 Tokyo Night 浅色换用后仍低于 4.5:1，其中 Solarized 浅色和 Tokyo Night 浅色在实色上也达不到。
- 数值来源：macOS 为 15.6 实窗取色。Windows 为 11（22635）上以同一 DWM 材质接口绘制的示意窗口取色，不是 Eta 客户端。Linux 按填充直接叠加计算，未实测。
- macOS 的材质依据 Apple 的指引：[`NSVisualEffectView`](https://developer.apple.com/documentation/appkit/nsvisualeffectview) 要求按用途选材质，侧栏背景用 `sidebar`；[Windows](https://developer.apple.com/design/human-interface-guidelines/windows) 一节说明后台窗口不使用材质。系统侧栏不加填充，靠鲜明（vibrant）文字色保证可读。NSH 的文字没有这种效果，因此保留 50% 填充。
- Windows 使用 Acrylic。微软建议主窗口用 [Mica](https://learn.microsoft.com/en-us/windows/apps/design/style/mica)，[Acrylic](https://learn.microsoft.com/en-us/windows/apps/design/style/acrylic) 用于临时界面。Mica 只取桌面壁纸的色调，不加填充时侧栏内的最大色差为 2（深色）和 5（浅色），看起来是实色。Acrylic 加 84% 填充为 22 和 17，与 macOS 的 22 和 14 接近，文字对比度也足够。
