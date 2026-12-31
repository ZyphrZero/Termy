<div align="center">

# Termy

<img src="assets\termy-tg-avatar-transparent.svg" width="150" alt="Termy logo" />

*面向 Obsidian 的 AI CLI 集成终端*

由 xterm.js 与原生 Rust PTY 后端驱动，支持分屏、多会话、可复用工作流和文件感知交互。

[![Version](https://img.shields.io/badge/version-1.5.2-7c3aed?style=for-the-badge)](./manifest.json)
[![Obsidian](https://img.shields.io/badge/Obsidian-Desktop%20Only-8b5cf6?style=for-the-badge)](https://obsidian.md/)
[![Community Plugin](https://img.shields.io/badge/Obsidian-Community%20Plugin-22c55e?style=for-the-badge)](https://obsidian.md/plugins?id=termy)
[![License](https://img.shields.io/badge/license-GPL--3.0-blue?style=for-the-badge)](./LICENSE)
[![PTY](https://img.shields.io/badge/backend-Rust%20PTY-f97316?style=for-the-badge)](./rust-servers)

简体中文 / [English](./README.md)

[安装](#安装) · [快速上手](#快速上手) · [功能特性](#功能特性) · [界面导览](#界面导览) · [问题反馈](https://github.com/ZyphrZero/Termy/issues) · [Telegram 群组](https://t.me/+t6oRqhaw8c1jNzE1)

<p align="center">
  <img src="assets/termy-workspace-overview.png" width="980" alt="Termy 主工作区预览，包含 Obsidian、Codex CLI、OpenCode 和 Claude Code" />
</p>

</div>

---

## 为什么用 Termy？

Termy 不是“把一个终端嵌进 Obsidian”这么简单，它更像是把命令行工作流真正带进了笔记环境。它围绕 Obsidian 工作流设计，让终端会话、编辑器上下文和 AI 编码工具保持在同一个工作空间中。

- **原生 PTY 后端**：Rust 后端更轻量，不依赖额外桥接运行时。
- **真实终端体验**：基于 xterm.js，支持搜索、复制粘贴、提示符导航、分屏和多终端会话。
- **工作流驱动自动化**：可从状态栏或命令面板执行终端命令、Obsidian 命令和外部链接组合工作流。
- **文件感知交互**：支持拖拽文本/文件/目录到终端，也支持从终端输出中直接点击文件引用返回 Obsidian。
- **AI 上下文接力**：支持 Claude Code、Codex CLI 与 OpenCode 在终端启动时继承当前笔记上下文。
- **dsh-TUI IDE bridge**：内置 dsh-TUI 启动器通过 dsh-TUI protocol v2 的本机桥接服务接收 Obsidian 编辑器选区，包括未保存的选区文本。
- **桌面端定制完善**：Shell 选择、分屏/新标签行为、主题同步、背景图、模糊、渲染器切换和 Windows 输入处理都可配置。

## 功能特性

### 终端工作区

- 在 Obsidian 内直接运行本地 shell，支持 Windows、macOS 和 Linux。
- 可使用 `cmd`、PowerShell、PowerShell Core、WSL、Git Bash、`bash`、`zsh` 或自定义 shell 路径。
- 新终端可打开在当前标签页、新标签页、左/右侧标签组、水平/垂直分屏或新窗口。
- 支持终端搜索、清屏/清缓冲区、字号调整、提示符导航和正常复制粘贴。
- 可配置新终端是否靠近已有终端创建、是否自动聚焦、是否默认锁定标签页。

### 工作流与启动器

- 创建包含多个有序动作的预设工作流。
- 在同一个工作流中组合终端命令、Obsidian 命令和外部链接。
- 从状态栏菜单、命令面板或自动注册的工作流命令启动。
- 为每个工作流控制是否显示在状态栏、是否自动打开终端、是否每次新建终端实例，以及是否重命名目标标签页。
- 内置 Claude Code、Codex CLI、OpenCode、Gemini CLI、Hermes、Pi、dsh-TUI 和 Antigravity CLI 启动器，开箱即可接入常用 AI CLI。

### Obsidian 感知交互

- 将当前编辑器选区、整篇笔记或活动笔记路径发送到活动终端。
- 将文本、文件和目录拖拽到终端，自动粘贴文本或解析后的路径。
- 点击工具、Agent、脚本或编译器输出中的文件引用，快速打开匹配的库内文件或外部路径。
- 可从命令面板或设置中打开内置更新日志。

### AI 与编码集成

> [!NOTE]
> 如果使用外部终端启动 Claude Code、OpenCode 或 Codex，它们只是普通 CLI 进程，运行在 Termy 的 Obsidian 集成层之外，无法自动知道活动笔记、vault/workspace 根目录或编辑器选区。

- Termy 会在当前 vault 上下文中启动 AI CLI，让活动笔记、选区、已打开文件和 workspace 根目录可用于编码任务。
- Claude Code 和 OpenCode 使用 Termy 的 IDE bridge；Codex 使用 vault 本地 Skill：`.agents/skills/termy-obsidian-context/SKILL.md`。
- 内置 Codex 启动器直接运行 `codex`，不需要 MCP 注册或全局 CLI 配置修改。
- 内置 AI 启动器会检测 PATH 和常见安装目录中的多个安装及版本冲突。只有发现不同版本时才显示“版本冲突”标志，点击后可查看各路径与版本、首个匹配项并刷新检测。扫描不会覆盖任意自定义目录、命令别名或所有终端配置，也不会自动修改安装。

### 隐私与网络访问

- Termy 不包含遥测或分析功能。
- Termy 会在需要时下载与当前平台匹配的原生 PTY server 二进制文件。默认下载源是 `https://termy.changqiu.xyz`；也可以在设置中切换到 GitHub Releases，离线模式会禁用自动下载和更新检查。
- 终端会话会运行本地 shell 命令和用户配置的工作流。这些命令可能会根据实际运行的 shell 命令或外部 CLI 读取文件、修改文件或访问网络。
- Termy 会启动本地 WebSocket 连接，用于 PTY 后端和可选 IDE bridge。这些连接仅用于本地终端传输和编辑器上下文接力。
- Termy 还会在 `127.0.0.1` 启动仅限本机的 dsh-TUI IDE selection bridge，并在 `~/.dsh-tui/ide` 写入带认证信息的发现锁文件；该选区通道不会发送到网络。
- 上下文感知的 AI 启动器可以把活动笔记路径、选区、编辑器上下文以及 vault/workspace 路径传递给本地 CLI 工具。Codex 集成会在 vault 内写入本地 helper skill：`.agents/skills/termy-obsidian-context/`。
- 可选：开启“检查 AI 启动器更新”后，Termy 会查询 `https://registry.npmjs.org` 上的 Claude Code、Codex CLI、Pi 和 dsh-TUI 最新版本，`https://api.github.com` 上的 OpenCode 和 Hermes 最新版本，以及 `https://antigravity.google/api/releases.json` 上的 Antigravity CLI 最新版本。此设置默认关闭，离线模式下也不会执行更新检查。

### 外观与体验

- 可跟随 Obsidian 主题，也可自定义前景色和背景色。
- 支持 Canvas 或 WebGL 渲染；启用背景图时会自动回退到 Canvas。
- 可配置背景图 URL/路径、不透明度、尺寸、位置、模糊强度和文字透明度。
- UI 已支持英语、简体中文、日语、韩语和俄语。
- 支持 Windows 友好的 `win32-input-mode`，适配依赖原生按键事件的 shell。

## 界面导览

<details open>
<summary><strong>工作区预览</strong></summary>
<br />

<p align="center">
  <img src="assets/termy-workspace-overview.png" width="980" alt="Termy 完整工作区预览" />
</p>

</details>

<details>
<summary><strong>工作流界面</strong></summary>
<br />

<table>
  <tr>
    <td width="34%" align="center">
      <img src="assets/termy-statusbar-workflows.png" alt="Termy 状态栏工作流菜单" />
      <br />
      <sub>状态栏工作流启动菜单</sub>
    </td>
    <td width="66%" align="center">
      <img src="assets/termy-settings-workflows.png" alt="Termy 工作流设置界面，包含 Claude Code、Codex CLI、OpenCode、Gemini CLI 和 Hermes 内置项" />
      <br />
      <sub>工作流配置、实例行为与内置启动项</sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="assets/termy-workflow-editor.png" width="900" alt="Termy 预设工作流编辑器，包含动作、备注与上下文感知设置" />
  <br />
  <sub>预设工作流编辑器，支持动作顺序、备注与上下文感知配置</sub>
</p>

</details>

<details>
<summary><strong>主题定制</strong></summary>
<br />

<p align="center">
  <img src="assets/termy-settings-theme.png" width="900" alt="Termy 主题设置界面，包含背景图、模糊和文字透明度控制" />
</p>

</details>

## 重点命令

| 命令 | 作用 |
| --- | --- |
| `Open Termy terminal` | 按当前实例布局策略打开一个新终端。 |
| `Termy: show changelog` | 打开内置更新日志弹窗。 |
| `Terminal: split horizontal / split vertical` | 对活动终端进行分屏。 |
| `Terminal: send selection` | 将当前编辑器选区发送到活动终端。 |
| `Terminal: send current note` | 将当前整篇笔记内容发送到活动终端。 |
| `Terminal: send current path` | 将当前文件路径发送到活动终端。 |
| `Terminal: previous prompt / next prompt` | 在提示符历史之间导航。 |
| `Terminal: last failed command` | 跳转到最近一次失败命令。 |

## 安装

### 环境要求

- Obsidian 桌面端
- Windows、macOS 或 Linux 桌面系统

> [!WARNING]
> Termy 使用原生 PTY 后端，因此仅支持 Obsidian 桌面端。

### 通过 Obsidian 社区插件市场安装（推荐）

Termy 已上架官方 Obsidian Community Plugins 列表。

1. 打开 **设置 → 社区插件**，如已开启 **受限模式（Restricted mode）** 请先关闭。
2. 点击 **浏览（Browse）**，搜索 `Termy`。
3. 依次点击 **安装（Install）** 与 **启用（Enable）**。

### 使用 BRAT 安装（提前体验最新版）

如果想在版本进入社区市场之前抢先体验，可以使用 BRAT 跟随最新 tag。

1. 安装 [BRAT](https://github.com/TfTHacker/obsidian42-brat)。
2. 打开 BRAT 设置，选择 **Add beta plugin**。
3. 输入 `ZyphrZero/Termy`。
4. 安装插件，并在 **设置 → 社区插件** 中启用。

### 手动安装

1. 从 [GitHub Releases](https://github.com/ZyphrZero/Termy/releases) 下载最新发布包。
2. 解压到当前 vault 的 `.obsidian/plugins/termy/` 目录。
3. 重启或重新加载 Obsidian。
4. 在 **设置 → 社区插件** 中启用 Termy。

## 快速上手

1. 通过左侧 ribbon、命令面板、空标签页按钮或状态栏打开 Termy。
2. 在设置中配置 shell、终端创建位置和外观。
3. 从状态栏菜单试运行内置工作流。
4. 将当前选区、整篇笔记或当前路径发送到终端。
5. 拖拽一个文件或目录到终端，确认路径会被正确解析并插入。
6. 点击工具或 Agent 输出中的文件引用，直接跳回对应文件。

## 开发

### 插件集成 API

其他 Obsidian 插件可以通过带版本号的 `api.createTerminal()` 接口创建 Termy 终端，独立指定启动程序、参数、工作目录和标题。返回的终端句柄支持写入输入、聚焦、修改标题和关闭终端。详见[公开 API 文档](docs/public-api.md)及 [TypeScript 类型定义](src/api.ts)。

```bash
pnpm install
pnpm build
pnpm build:rust
pnpm package:zip
```

| 脚本 | 用途 |
| --- | --- |
| `pnpm dev` | 前端构建/监听流程。 |
| `pnpm build` | TypeScript 检查、生产构建和 bundle smoke check。 |
| `pnpm build:rust` | 构建原生 PTY 后端二进制。 |
| `pnpm package:zip` | 生成发布压缩包。 |
| `pnpm install:dev <vault-path>` | 构建全部内容并安装到本地开发 vault。当仅修改 TypeScript 代码时，可追加 `--no-rust` 跳过原生 PTY 后端的重新编译。 |
| `pnpm test:terminal` | 编译并运行终端层 Node 测试。 |

## 架构概览

```mermaid
graph LR
  A[Obsidian 插件 UI] --> B[xterm.js 终端]
  B --> C[原生 Rust PTY Server]
  A --> D[工作流启动器]
  A --> E[上下文服务]
  E --> F[Claude/OpenCode IDE Bridge]
  E --> G[Codex Skill 上下文]
  D --> H[AI CLI 启动器]
```

- **前端**：TypeScript、Obsidian Plugin API 和 xterm.js。
- **后端**：基于 `portable-pty` 的原生 Rust PTY server。
- **AI 上下文**：Claude Code 和 OpenCode 通过 IDE bridge 集成；Codex 通过 vault 本地 Skill 集成。
- **打包**：生成的插件资源位于仓库根目录的 `main.js` 和 `styles.css`；原生二进制复制到 `binaries/`。

## 许可证

Termy 使用 [GPL-3.0](./LICENSE) 许可证。

## 致谢

- [xterm.js](https://xtermjs.org/)
- [portable-pty](https://github.com/wez/wezterm/tree/main/pty)

---

<div align="center">

**用 ❤️ 为 Obsidian 用户构建**

如果 Termy 对你的工作流有帮助，欢迎给项目点一个 Star。

</div>
