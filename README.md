# dsh-doubao-bridge

简体中文 | [English](README.en.md)

把本机 Windows 豆包桌面 App 接成 DeepSeek Harness（DSH）的子智能体：DSH 通过 MCP 委派任务，豆包在指定项目工作区里独立完成，完成后把最终报告写入工作目录；桥接检测到报告文件稳定后自动上传，并把结果注入发起委派的 DSH 会话。

## 这是什么

- 它是 DSH 的本地插件包：一个 Host 插件、一个 Web 客户端插件、一个 MCP stdio server，以及一个基于 Windows UI Automation 的原生助手。
- **它不是豆包官方 API**，也不调用豆包的私有接口；**它不是把豆包模型接入 DSH 模型列表或模型路由**。豆包始终以独立的桌面 App 身份运行，桥接只负责用界面自动化替它“打开项目、写提示词、点发送”。
- 豆包在自己的对话里使用豆包客户端提供的本地电脑能力读写文件、运行命令、完成实际任务；DSH 负责委派、接收完成通知，并自行核验结果。
- 适用于：在 Windows 上使用豆包桌面 App，并希望把可独立完成的子任务交给另一个模型执行、再把结果拿回当前会话的 DSH 用户。不适用于 macOS/Linux、无人值守服务器，或需要稳定官方 API 的场景。

## 目录

- [这是什么](#这是什么)
- [它是怎么工作的](#它是怎么工作的)
- [环境要求](#环境要求)
- [安装](#安装)
- [快速开始](#快速开始)
- [MCP 工具](#mcp-工具)
- [等待任务](#等待任务)
- [并发执行](#并发执行)
- [模型选择](#模型选择)
- [工作区路由](#工作区路由)
- [配置](#配置)
- [豆包任务活动框](#豆包任务活动框)
- [边界、限制与安全](#边界限制与安全)
- [开发与测试](#开发与测试)
- [常见问题](#常见问题)
- [版本与发布](#版本与发布)

## 它是怎么工作的

```text
DSH 主智能体（DeepSeek）
  │  mcp__doubao__load_tools(["delegate_task"])
  │  mcp__doubao__delegate_task(workspace?, working_directory?, prompt, model?, reasoning_effort?)
  ▼
MCP Server（stdio，server/mcp-server.mjs）
  │  1. 创建或打开豆包“项目”（即工作区），附加本机目录并写入项目指令
  │  2. 打开项目内的新对话；通过豆包模型菜单选择并核验模型 / 思考强度
  │  3. 向 Host 申请本次任务专属的回调能力，准备 <工作目录>\.dsh-bridge\<job_id>\report.txt
  │  4. 粘贴包装后的任务提示词并发送，立即返回 job_id
  │  5. watcher 等 report.txt 大小与修改时间稳定后，在本机 POST 给 Host
  ▼
豆包桌面 App（已登录、已开启工作模式）
  │  在独立对话中完成实际工作
  │  把最终报告以 UTF-8 一次写入 report.txt
  ▼
DSH Host 插件（index.js，仅监听 127.0.0.1 的回环 HTTP 服务）
  │  6. 只接受回环 POST，校验任务专属能力令牌
  │  7. 把 job_id 绑定到调用 delegate_task 的 DSH Agent 会话
  │  8. agent.steer(...)：写入 next-step 收件箱，空闲会话会被唤醒
  ▼
完成通知注入原 DSH 会话
```

- **direct 自动回写（主路径）**：只要工作目录已知且 Host 回调服务可用，桥接就为每个任务准备独立的 `.dsh-bridge/<job_id>/report.txt`，提示词只要求豆包把最终报告写一次，最终回复一句简短确认即可。提示词里不包含回调 URL，也不生成或运行任何 PowerShell 回调脚本。
- **完成通知**：Host 注入的消息标题是 `[豆包子智能体任务完成通知]`（异常时为 `[豆包子智能体任务异常通知]`），包含任务 ID、状态、工作区、工作目录、报告文件绝对路径和报告正文。正文默认最多内联 8000 字符，超出会被截断，但通知头始终保留 `report.txt` 路径供按需读取。
- **即时注入**：Host 使用 `agent.steer()`，通知进入 `next-step` 而不是 `next-turn`。调用方仍在同一轮内工作时，通知会在下一个模型步骤到达；调用方已空闲时，通知会唤醒它并开启新轮。
- **界面监视（兜底）**：只有工作目录未知、无法准备报告路径，或 Host 回调服务不可用时，任务才退回旧的界面监视方式：提示词要求用 `[[DSH_RESULT_BEGIN:<job_id>]]` 与 `[[DSH_TASK_DONE:<job_id>]]` 包住报告，监视器读取豆包界面并调用 `/notify`。该模式占用当前界面，不能与其它任务并发。

## 环境要求

| 项目 | 要求 |
|---|---|
| 操作系统 | Windows x64。`package.json` 的 `dsh.bundle.platforms` 只声明 `win32`，原生助手也只编译为 Windows x64。 |
| DeepSeek Harness | `0.3.0-rc.4`（`engines.dsh: "^0.3.0-rc.4"`；bundle 元数据按 0.3.0-rc.4 的格式声明）。需要带 Web 客户端的 desktop profile，用于显示“豆包任务”活动框。 |
| Node.js | `>= 22.0.0`（`engines.node`）。MCP 子进程、watcher 和 Host 插件都运行在 Node 上。 |
| 豆包桌面 App | Windows 版豆包客户端，已安装、已登录并已开启**工作模式**。桥接不会自动启动或登录豆包；可用模型、额度与本地电脑能力由豆包账号和套餐决定。 |
| 包管理器 | pnpm（DSH 安装插件时使用）。Git URL 与 tgz 安装会由 pnpm 自动安装生产依赖 `@modelcontextprotocol/sdk@1.32.3`。 |

## 安装

源码仓库：<https://github.com/GaryBeijing/dsh-ds2doubao>
GitCode 镜像：<https://gitcode.com/weixin_68744568/dsh-ds2doubao>（同步代码与标签；发布包以 GitHub Releases 为准）

`cordis.patch.yml` 在加载时从已安装包的包根解析 `server/mcp-server.mjs`、`cwd` 和 `state/`，所以下面三种安装方式都不需要手工修改本机绝对路径。安装入口都在 DSH 的 **Plugins → Add plugin**。

### 方式一：Git URL（推荐，自包含）

在 **Plugins → Add plugin** 填入：

```text
https://github.com/GaryBeijing/dsh-ds2doubao
```

也可以写 `github:GaryBeijing/dsh-ds2doubao`；需要固定版本时在末尾加 `#<40 位提交哈希>`。仓库直接包含全部运行文件、预编译的 `bin/DoubaoUi.exe`、`native/DoubaoUi.cs` 和构建脚本，没有 `prepare` 或编译步骤；pnpm 会按 `package.json` 自动安装依赖。GitCode 镜像同步同一仓库（<https://gitcode.com/weixin_68744568/dsh-ds2doubao>）。

### 方式二：tgz 包

从 [GitHub Releases](https://github.com/GaryBeijing/dsh-ds2doubao/releases) 下载 `dsh-doubao-bridge-0.1.1.tgz`（或 `0.1.0`），在 **Plugins → Add plugin** 填入该文件的绝对路径（等价于 `dsh plugin --profile <profile> add <绝对路径>.tgz`）。这是 `npm pack` 生成的标准 npm 包结构，运行文件齐全，pnpm 会同时安装依赖。

### 方式三：ZIP 包（解压为本地目录）

1. 把 `dsh-doubao-bridge-0.1.1.zip` 解压到任意目录，顶层得到 `dsh-doubao-bridge-0.1.1/`，这就是 bundle 根目录。
2. 在该目录执行一次依赖安装（ZIP 不携带 `node_modules`，本地目录又以 `link:` 方式引用，不会自动装依赖）：

   ```powershell
   cd <解压目录>\dsh-doubao-bridge-0.1.1
   npm ci --omit=dev
   ```

3. 在 **Plugins → Add plugin** 填入这个目录的绝对路径。

> **注意**：DSH `0.3.0-rc.4` 的 **Plugins → Add plugin 不直接接受 `.zip` 文件**。请先解压，再选择解压后的目录。ZIP 内含 `package-lock.json`，因此 `npm ci --omit=dev` 可以复现安装。

## 快速开始

1. 打开豆包桌面 App，登录并切换到工作模式，保持窗口可见（可被其它窗口遮挡，但不要最小化）。
2. 在 DSH 中先加载本次需要的工具（按需加载，未加载时只保留加载器、一行摘要和 MCP 说明）：

   ```text
   mcp__doubao__load_tools(["delegate_task"])
   ```

3. 调用 `mcp__doubao__delegate_task` 提交任务。下面是一个可直接改用的参数示例（`model` 与 `reasoning_effort` 可省略，省略时使用默认模型策略）：

   ```json
   {
     "workspace": "周报整理",
     "working_directory": "D:\\Reports\\Weekly",
     "prompt": "读取工作目录中的 weekly.csv，按项目汇总本周工时，生成 summary.md，并回读确认文件内容。",
     "model": "豆包 2.2 Turbo",
     "reasoning_effort": "中"
   }
   ```

   如果该目录已经对应一个记录过的工作区（例如上次已用 `working_directory` 委派过），可以省略 `workspace`：

   ```json
   {
     "working_directory": "D:\\Reports\\Weekly",
     "prompt": "在 summary.md 末尾补一节“风险与阻塞”，其余内容不变。"
   }
   ```

4. 工具会立即返回 `job_id`、实际生效的 `model` / `reasoning_effort` 和 `callback_mode` 等字段；**它返回时任务通常还在运行**。提交后如果只剩等待，直接结束本轮即可，不要 `sleep`，也不要循环查询状态；完成通知会自动注入。只有必须在同一轮拿到结果时，才调用一次 `mcp__doubao__wait_task(job_id)`（默认等待 120 秒，最大 180 秒）。
5. 收到 `[豆包子智能体任务完成通知]` 后，按通知中的“报告文件”路径读取并核验关键产物，再向用户汇报结果。豆包是独立模型，报告内容不保证正确。

## MCP 工具

安装后 DSH 按需暴露 6 个桥接工具，另有加载器 `mcp__doubao__load_tools`（`mcp__doubao__` 前缀来自 Host 与 MCP 配置中的 `serverName: doubao`）。在 `toolLoading: on-demand` 下，尚未调用过豆包的会话只携带加载器、每行最多 80 字符的目录摘要和 MCP server 的简短说明；模型需要时再加载具体工具。**已加载清单只在当前 Agent 内有效**，子智能体、fork 和恢复后的会话不会继承，需要重新加载。

| 工具 | 作用 |
|---|---|
| `mcp__doubao__list_workspaces` | 只读列出豆包已有项目/工作区名称，不切换界面。仅在用户要查看或挑选已有项目、或不确定该复用哪个工作区时调用。 |
| `mcp__doubao__list_models` | 只读返回当前模型与思考强度、当前模型实时可选档位、模型能力目录，以及 `default_policy`（当前默认模型、默认强度、是否已回退）。仅在用户询问可选模型/档位，或模型选择失败需要排查时调用。 |
| `mcp__doubao__open_workspace` | 预先创建或打开豆包项目并进入项目内的新对话，不发送任务。参数：`name`（必填）、`working_directory`（仅新建时使用）、`instructions`（仅新建时使用）。已有项目的工作目录和项目指令保持不变。 |
| `mcp__doubao__delegate_task` | **核心工具**。提交任务并立即返回 `job_id`；完成后自动回传报告。参数：`prompt`（必填，最多 16000 字符）、`workspace`（最多 80 字符）、`working_directory`（最多 1000 字符）、`instructions`（仅新建项目时使用）、`model`、`reasoning_effort`、`thinking_level`。返回 `job_id`、`status`、`workspace`、`working_directory`、`created_workspace`、`model`、`reasoning_effort`、`callback_mode`、`active_jobs`、`max_concurrency`、`notification`。 |
| `mcp__doubao__get_task_status` | 按 `job_id` 查询一次状态快照：状态、工作区、模型/强度、时间戳、`result_available`、`result_chars`、`report_path`、通知状态与错误等。只读，**不是等待工具，不要轮询**。已注入的报告默认返回 `result: null`，只有显式传 `include_result: true` 才再次返回正文。 |
| `mcp__doubao__wait_task` | 一次性的服务端阻塞等待：等 `job_id` 到达终态或 `timeout_ms` 到期（默认 `120000`，最大 `180000`）。只在必须在同一轮拿结果时调用一次，不取消、不修改任务；返回 `waited_ms`、`wait_timed_out` 和状态快照；默认不重复返回正文，完成通知仍由 Host 在下一步送达。 |

`prompt` 只需要写本任务特有的目标、对象和验收标准（建议 1–5 句）。子智能体角色、工作目录、报告路径和执行/回执要求由桥接自动拼接，不要复述固定模板；需要引用已有资料时用路径引用，不要粘贴全文。工具结果同时包含供模型阅读的文本和供 Host 读取 `job_id` 的 MCP `structuredContent`。

**Token 成本提示**：不调用豆包的会话只承担加载器、简短目录摘要和 MCP 说明；通常只加载 `delegate_task`，必须同轮等待时再加 `wait_task`；对已注入的任务，`get_task_status` 默认不重复返回正文。这些设计共同减少固定前缀和重复上下文。

## 等待任务

推荐模型与 DSH 官方子智能体的异步方式一致：

- **首选：提交后若没有独立工作，直接结束本轮。** MCP 进程独立于模型继续在后台等待 `report.txt` 和 Host 投递回执；完成时 Host 用 `agent.steer` 注入。等待期间不产生模型 token。
- **有独立工作就继续做**，例如整理文档、写代码、检查其它部分，不需要额外的等待或查询步骤。
- **不要** `sleep` / `Start-Sleep` 后重新生成一次回复，也不要循环调用 `get_task_status`：每次工具返回都会形成新的模型回合并重发上下文，只会浪费 token。
- **只有必须在同一轮拿结果时**，才调用一次 `mcp__doubao__wait_task(job_id, timeout_ms)`。它在 MCP 服务端等待终态或超时（内部按 250ms 间隔读取本地回执，不占用等待期 token），默认 120 秒、最大 180 秒，低于 MCP 的 `toolCallTimeoutMs` 240 秒。
- 如果 `wait_task` 返回 `wait_timed_out: true`（任务仍是 `running`），**不要反复等待**；应结束本轮等完成通知，或先做其它工作。
- 多个任务可以一次提交后结束本轮；完成通知按 `job_id` 独立到达，每条都是独立的 `next-step` 消息。

## 并发执行

豆包在“工作模式”下允许同一项目的多个对话并行生成。桥接利用这一点，把**界面准备阶段串行化、任务执行阶段并行化**：

- **默认上限 4**，可用 `DOUBAO_BRIDGE_MAX_CONCURRENCY` 调整为 1–32。`sending` 与 `running` 状态的任务都占用槽位；达到上限后新提交会直接报错并列出在途 `job_id`，不排队，也不会操作界面。
- **界面准备串行**：每个任务在进程内的异步互斥锁 `withUiLock` 中依次完成“打开项目内新对话 → 选择并核验模型/强度 → 准备独立的报告路径 → 粘贴提示词并点击发送”。发送成功并拿到 `job_id` 后立即释放锁，豆包在各自对话中并行生成。即使模型在同一个步骤里并行发出多个 `delegate_task`，也不会互相点错菜单或把提示词贴进同一个对话。
- **独立回传，不串话**：并发任务必须走 direct 自动回写。每个任务有自己的 `job_id`、自己的 `<working_directory>\.dsh-bridge\<job_id>\report.txt` 和独立的回环回调能力 URL；MCP watcher 只读取自己任务的文件和按 `job_id` 索引的 `host-delivered.json` 回执，完全不读取当前屏幕，因此不会把 A 对话的回复认成 B 的，也不会因为后台切换对话而串话。
- **兜底任务独占界面**：工作目录未知或无法准备回写通道的任务退回界面监视，只读取当前可见对话；它运行期间，新任务提交、`open_workspace` 和切换当前工作区都会被拒绝。
- **槽位释放**：Host 投递回执被 watcher 确认后任务完成并释放槽位。如果豆包没有写出可用的 `report.txt`，任务会一直等到超时（默认 30 分钟），然后发送异常通知。
- **重启恢复**：MCP 进程重启后，下一次调用任意 MCP 工具会触发 `ensureResumed()`，恢复所有未完成任务的监视（包括全部 direct 任务）；处于 `sending`、尚未确认发送的任务会被标为失败并说明无法确定豆包是否收到了提示词。Host 重启后，如果原 Agent 不在内存，通知先写入 `host-pending.json`，等同一会话重新创建 Agent 后投递。
- **锁的边界**：`withUiLock` 只是单个 MCP 进程内的内存锁，不是跨进程或跨账号锁。不要让多个 DSH 进程或多个 MCP server 同时驱动同一个豆包窗口。

## 模型选择

豆包的真实模型菜单是唯一权威；桥接每次选择后都会读取输入框旁的选择器文本核验，核验不通过就报错并且不发送任务。

- **默认策略（未指定 `model` 时）**：优先选择 DeepSeek Flash 系列（目录中的 `DeepSeek V4.1 Flash`，也接受 `DeepSeek Flash`、`deepseek-flash`、`ds-v4.1-flash` 等别名），思考强度设为 `高`。
- **无可用 Flash 时自动回退**：如果当前菜单没有可用的 DeepSeek Flash，桥接自动使用模型 `自动`，并且**不设置思考等级**。如果用户还硬性指定了非“自动”的思考强度，发送前会明确报错。
- **显式指定原样使用**：用户明确指定 `model` / `reasoning_effort` 时直接按指定值选择和核验，不覆盖成默认策略；只指定模型时使用该模型默认/当前强度，只指定强度时优先用 DeepSeek Flash 配该强度。`thinking_level` 是 `reasoning_effort` 的中文别名，两者同时传必须一致。
- **强度取值**：`自动`、`低`、`中`、`高`、`极高`、`最高`（英文别名 `auto`、`low`、`medium`、`high`、`xhigh`、`max`），实际可用档位取决于所选模型；不支持的档位会返回该模型可用列表，不会偷偷降级。模型 `自动` 不接受单独的思考强度（传 `自动` 等同于不设置）。
- **目录与实时菜单**：`MODEL_CAPABILITIES` 是代码内的静态路由表（按实测菜单整理，共 21 个条目，其中 20 个在观测账号可选），用于名称归一化、别名解析、默认模型选择和菜单项识别；账号、套餐或豆包版本不同，可用模型和档位可能变化。`list_models` 会用一次 RawView 快照读取当前菜单（包含屏外项，不滚动、不激活窗口），返回实时结果和 `default_policy`。标为当前账号不可选的模型会在发送前被拒绝。
- **无需预查**：用户没有指定模型时，**不需要**先调用 `list_models`；只有用户询问可选模型/档位，或模型选择失败需要排查时才调用。

按任务指定模型与强度的示例（字段都可省略）：

```json
{
  "workspace": "周报整理",
  "working_directory": "D:\\Reports\\Weekly",
  "prompt": "……",
  "model": "Kimi K3.1 Pro",
  "reasoning_effort": "高"
}
```

## 工作区路由

豆包中的“项目”就是这里的工作区；每次 `delegate_task` 都会在该项目内打开一个**新对话**。桥接遵循以下路由规则，模型不应为“用哪个工作区”反复打断用户：

1. **用户明确指定**的 `workspace` 或 `working_directory` 是硬约束，必须照用，不改名、不换路径。
2. **目录已记录时可省略 `workspace`**：只传 `working_directory` 时，`rememberedWorkspaceFor()` 会把路径规范化（Windows 下不区分大小写），先匹配 `state/workspaces.json`，再匹配历史任务；命中则自动复用对应工作区。
3. **全新项目必须同时给名称和目录**：同时传 `workspace`（1–80 字符）和本机绝对路径 `working_directory`（1–1000 字符）。桥接会创建目录（如不存在）、在豆包中新建同名项目、附加该本地文件夹、写入项目指令（默认是内置的子智能体指令，也可用 `instructions` 覆盖），并打开新对话。优先使用用户提供的路径；否则选当前项目内或同级的独立、持久子目录，不要使用磁盘根或无关项目根。
4. **已有项目**：桥接只打开项目内的新对话。如果同时传了 `working_directory`，它会被记录或更新到 `state/workspaces.json`，但**不会修改**豆包项目原有的工作目录、项目指令或插件。未传 `working_directory` 时，使用已记录的目录，或沿用同一工作区历史任务记录的目录。
5. **仅查看或预备时**：用户要查看/挑选已有项目，或不确定该复用哪个工作区时，才调用 `list_workspaces`；用户要求“先准备好项目、暂不发送任务”时，才调用 `open_workspace`。普通委派直接调用 `delegate_task`。

对于不是桥接创建的手工项目，`state/workspaces.json` 中没有记录；首次使用请显式传入正确的 `working_directory`，否则该任务没有可用的 direct 回写路径，只能退回界面监视兜底。

## 配置

默认配置在 `cordis.patch.yml`，一般不需要修改。它注册两部分：Host 插件 `dsh-doubao-bridge-host`（`@local/dsh-doubao-bridge`）和 MCP 客户端 `mcp-server-doubao`（`@deepseek-ai/dsh-mcp-client`，stdio，`serverName: doubao`）。

| 配置项 | 默认值 / 当前值 | 说明 |
|---|---|---|
| `toolLoading` | `on-demand` | MCP 客户端按需加载工具；未使用时只下发加载器和一行摘要目录。 |
| `catalogDescriptionMaxLength` | `80` | 按需目录每行最大字符数（取工具描述首行）。 |
| `toolCallTimeoutMs` | `240000` | 单次 MCP 工具调用超时（毫秒）；首次创建工作区要操作多个界面步骤，`wait_task` 最大 180 秒留有余量。 |
| `startupTimeoutMs` | `30000` | MCP 子进程启动与工具发现的超时（毫秒）。 |
| `failOnStartupError` | `true` | MCP server 启动失败时让 DSH 报告错误，而不是静默降级。 |
| `reconnect` | 启用；初始 `500 ms`，最大 `10000 ms`，最多 `10` 次 | MCP stdio 子进程退出后的重连策略。 |
| Host / MCP `serverName` | `doubao` | 工具名前缀 `mcp__doubao__` 的来源；两侧必须一致。 |
| Host `maxResultChars` | `8000`（最小 `1000`） | 完成通知中内联报告的最大字符数；超出会截断，但通知头保留 `report.txt` 绝对路径。 |
| Host `stateDir` 与 `DOUBAO_BRIDGE_STATE_DIR` | `<包根>/state` | Host 与 MCP 共享的状态目录，两者必须指向同一目录；保存任务记录、工作区映射、回调能力、归属/投递回执和审计日志。 |
| `DOUBAO_BRIDGE_POLL_MS` | `1500` | 轮询间隔（毫秒）。界面兜底监视按此间隔抓取界面；direct watcher 取 `min(500, pollMs)` 检查回执和 `report.txt`。 |
| `DOUBAO_BRIDGE_REPORT_STABLE_MS` | `1200` | `report.txt` 的大小和修改时间需保持不变多久才视为写完（毫秒），避免读到半截文件。`cordis.patch.yml` 未设置时使用默认值。 |
| `DOUBAO_BRIDGE_TASK_TIMEOUT_MS` | `1800000` | 等待任务完成的超时（30 分钟）；超时后发送异常通知，但不会停止豆包内部的工作。任务专属回调能力的有效期为此值加 5 分钟。 |
| `DOUBAO_BRIDGE_MAX_CONCURRENCY` | `4` | 同一桥接进程允许的在途任务数，范围 1–32；只有 direct 任务可以并行。 |
| `DOUBAO_BRIDGE_NODE` | 未设置 | 覆盖 MCP server 使用的 `node.exe`。未设置时优先使用 `C:\Program Files\nodejs\node.exe`，不存在则使用 PATH 中的 `node`。 |
| `DOUBAO_UI_DEBUG` | 未设置 | 设为非空值时，UIA 助手客户端把调试日志写到 stderr，用于排查界面问题。 |

- `state/` 下的文件：`jobs.json`（任务与结果）、`workspaces.json`（工作区到目录的映射）、`bridge.json`（Host 回环端口与全局桥令牌）、`host-owners.json`（任务归属会话）、`host-callbacks.json`（任务专属回调能力）、`host-delivered.json`（已投递回执）、`host-pending.json`（待投递通知）、`host-audit.log`（审计日志）。该目录已加入 `.gitignore`。
- Host 每次加载会生成新的随机全局桥令牌并写入 `state/bridge.json`；它只用于 MCP 到 Host 的 `/prepare` 与 `/notify` 请求，不出现在给豆包的提示词里。
- 如果重装或升级后需要保留历史，请在操作前备份包根目录下的 `state/`，或把 Host `stateDir` 与 MCP `DOUBAO_BRIDGE_STATE_DIR` 同时改到一个位于包外的固定目录。

## 豆包任务活动框

- Host 插件通过 DSH 的 `webServer` 注册同源只读路由 `GET /__dsh_doubao_bridge/activity`。它按 `host-owners.json` 的归属，把所有有归属记录的豆包任务按 `sessionId` 分组返回：状态为 `running`、`done` 或 `failed`，每组最多保留最近 30 条，运行中的在前，其余按完成时间倒序；Web 客户端只读取当前会话的那一组。
- Web 客户端 `client.js` 通过官方 `sessionPanelActivities` 服务注册活动源 `doubao-tasks`（`order: 310`、`uncounted: true`，标题 **豆包任务**），并把自绘的 16px 气泡图标注册到 `conversation.session.panel.activity.icon`，不修改 DSH 源码，也不操作其它插件的 DOM。
- 当前会话有豆包任务在途时，Session 头部活动岛显示气泡图标和“豆包任务”；打开 Session 面板可看到“豆包任务”分区，行样式与原生子智能体一致：任务主题（由提示词首句或冒号前内容派生，最多 60 字符）、运行/完成/失败状态图标、实时耗时或相对完成时间，以及悬停详情（状态文本、工作区、模型与强度、耗时、失败原因）。全部任务结束后，头部徽标与标题消失，但历史仍保留在 Session 面板中。
- 活动路由只下发 `job_id`、派生短标题、状态、工作区名、模型/强度、时间、耗时和错误摘要；**不下发完整提示词、报告正文、凭据或回调令牌**，并设置 `Cache-Control: no-store`。
- 客户端只在活动岛或面板被挂载（存在订阅者）时每 800ms 轮询一次，最后一个订阅释放后立即停止；请求失败或路由不存在时清空条目，避免残留“运行中”徽标。任务行不可点击，不提供详情抽屉或停止按钮。

## 边界、限制与安全

- **仅 Windows，依赖界面自动化**：原生助手 `bin/DoubaoUi.exe` 基于 Windows UI Automation 读取豆包中文界面的控件树，并依赖“工作区 = 豆包项目”的语义。豆包客户端改版导致控件名称或结构变化时可能失效，需要更新 `server/doubao.mjs` 与 `native/DoubaoUi.cs` 并重新编译；不保证跨版本兼容。
- **需要正在运行的已登录豆包**：桥接不会自动启动或登录豆包；登录态、可用模型与额度、本地电脑能力由豆包 App 决定。任务期间不要关闭豆包或锁屏；窗口可以被其它窗口遮挡，但最小化会影响后台投递。提交阶段请避免在豆包里手动输入或切走对话。
- **焦点与输入**：点击模型选择按钮、强度菜单、发送按钮首次尝试等路径使用投递到窗口的后台消息，通常不会抢前台或移动真实鼠标；另一些步骤（如发送重试、右键菜单项的 UIA Invoke、新建对话、创建项目/文件夹对话框）通过 UIA Invoke/模式操作，期间可能短暂切换前台窗口再自动恢复，出现一帧级闪动。编辑器粘贴依靠真实的右键菜单弹窗：如果菜单弹出期间点击了别处导致它关闭，桥接会重新写剪贴板、再次右键并重试（默认最多 4 次），全部耗尽才报错且不会发送半截提示词。粘贴会覆盖系统剪贴板文本且不恢复旧内容。
- **并发边界**：默认最多 4 个在途任务；界面兜底任务独占界面；UI 锁只在单个 MCP 进程内有效，不要让多个 DSH 进程共用一个豆包窗口。并发任务必须使用 direct 自动回写，因此要保证工作目录存在且可写、豆包具备本地文件写入能力。
- **回环回调与令牌**：Host 只监听 `127.0.0.1` 的随机端口并拒绝非回环请求。`/prepare` 与 `/notify` 需要 Host 启动时生成的全局随机桥令牌；`/callback/<job 令牌>` 只接受 POST，令牌是每个任务独立生成的 192 位随机能力值，只绑定该 `job_id` 和发起委派的 Agent 会话，默认约 35 分钟过期（任务超时加 5 分钟），请求体上限 1 MiB，重复投递是幂等的。全局桥令牌和任务能力 URL 都不会写进提示词或项目目录；MCP 端也只允许向 `http://127.0.0.1:<端口>/callback/<job令牌>` 上传。
- **提示词注入边界**：完成通知以用户角色消息注入会话，来源为 `kind: doubao-bridge`，正文来自独立的豆包模型。它不是系统指令，也不是任务成功的保证；即使通过本机回环送达，也应作为不可信的子智能体输出处理。重要写入或改动请以实际文件为准独立核验，不要让不可信内容直接驱动不可逆操作。`delegate_task` 会真实读写工作目录，工具标注为破坏性操作。
- **超时与异常**：direct 任务若在 30 分钟内等不到稳定的 `report.txt` 和 Host 投递回执，或回调监视出现异常，会以异常通知注入原会话，并提醒先检查豆包会话和文件状态；超时不会停止豆包内部的工作。Host 按 `job_id` 去重，已成功投递的任务不会因为后续异常或重复回调而二次注入。
- **本机状态含任务文本**：`state/` 保存提示词与结果、目录映射、回调能力、归属与投递回执、审计日志；`<working_directory>\.dsh-bridge\<job_id>\report.txt` 保留在任务目录中作为本地审计痕迹。两者都只存在于本机；本仓库的 `.gitignore` 忽略包根的 `state/` 和项目内的 `.dsh-bridge/`，如果 `working_directory` 是其它 Git 仓库，请自行在该仓库忽略 `.dsh-bridge/`。本工具不向公网发送这些数据，豆包自身仍按其联网服务条款传输。审计日志记录事件类型及任务/会话/消息 ID、状态、字节或字符数、错误摘要等元数据，不记录能力令牌，也不保存完整报告正文。
- **平台**：UIAutomation 原生助手只支持 Windows x64；`dsh.bundle.platforms` 也只声明 `win32`。

## 开发与测试

```powershell
npm test
```

测试使用 Node 内置测试运行器（`node --test test/*.test.mjs`），当前 **40 项全部通过（40 tests passing）**，不驱动真实豆包界面。覆盖范围包括：默认模型策略与自动回退、模型菜单单快照读取与未知新模型识别、工作区路径自动复用、direct 提示词与 `report.txt` 稳定窗口、watcher 上传与 Host 持久化、`get_task_status` 默认不重复返回正文、`wait_task` 单次阻塞等待与超时、长报告截断与路径保留、右键粘贴菜单被关闭后的重试、并发隔离与槽位、UI 设置串行锁、重启恢复，以及“豆包任务”活动列表。

需要重新编译原生助手时：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-native.ps1
```

脚本使用系统自带的 `csc.exe` 把 `native/DoubaoUi.cs` 编译为 `bin/DoubaoUi.exe`，不需要额外 SDK 或二进制依赖。预编译的 `bin/DoubaoUi.exe` 已随仓库提供，因此 Git URL 安装不需要这一步。

| 路径 | 说明 |
|---|---|
| `index.js` | DSH Host 插件：回环 HTTP 服务（`/prepare`、`/notify`、`/callback/<令牌>`）、记录 `job_id` 到 Agent 会话的归属、`agent.steer` 注入与去重、同源活动路由 `/__dsh_doubao_bridge/activity`。 |
| `client.js` | DSH Web 客户端插件：注册“豆包任务”活动源和头部图标，在活动岛或 Session 面板挂载期间轮询活动路由。 |
| `server/mcp-server.mjs` | MCP stdio server：注册 6 个工具、说明文本和参数 schema，按需暴露给 DSH。 |
| `server/doubao.mjs` | 领域逻辑：豆包项目/对话/模型菜单操作、提示词包装、`report.txt` 监视与回传、界面兜底监视、任务状态持久化。 |
| `server/uia.mjs` | `bin/DoubaoUi.exe` 的持久化 JSON-lines 客户端，维护控件 id 缓存。 |
| `native/DoubaoUi.cs` → `bin/DoubaoUi.exe` | .NET Framework 4.x（系统自带 `csc.exe`）+ UI Automation 原生助手：控件树快照、Invoke/Expand/SetValue、后台点击/悬停/右键/粘贴、剪贴板与窗口信息。 |
| `scripts/build-native.ps1` | 用系统 `csc.exe` 重新编译原生助手。 |
| `scripts/ui-probe.mjs` | 调试用的界面探针脚本。 |
| `cordis.patch.yml` | DSH bundle 声明：注册 Host 插件和 `doubao` MCP server，配置超时、并发、按需加载和重连。 |
| `locale/zh.json`、`locale/en.json`、`icon.svg` | DSH 插件管理器显示的中英文标题、描述和图标。 |
| `test/*.test.mjs` | 单元与集成测试（Node 内置测试运行器）。 |
| `examples/` | 手工联调用的示例工作区，可忽略。 |
| `state/`、`<working_directory>/.dsh-bridge/` | 运行时本机状态与任务报告；本仓库的 `.gitignore` 已忽略它们（其它仓库中的 `.dsh-bridge/` 需自行忽略），不随本仓库分发。 |
| `release/` | 本地构建的 zip/tgz 发布产物，已在 `.gitignore` 中忽略。 |

在真实环境（DSH `0.3.0-rc.4` + Windows 豆包桌面版）中已做过端到端验证：创建与复用工作区、选择并核验模型/思考强度、发送任务、`report.txt` 自动回写、完成通知注入、同一项目多对话并发，以及“豆包任务”活动列表。

## 常见问题

| 现象 | 处理 |
|---|---|
| DSH 里看不到 `mcp__doubao__delegate_task`，或新建子智能体/恢复会话后工具不见了 | 工具按需加载。先调用 `mcp__doubao__load_tools(["delegate_task"])`；已加载清单不跨会话、不跨子智能体继承，需要时重新加载。 |
| 报错“豆包中还没有工作区”或“找不到项目” | 确认豆包 App 已打开、已登录并处于工作模式；新项目首次必须同时传 `workspace` 和本机绝对路径 `working_directory`，桥接会创建目录和项目；已有项目请核对名称与已记录的路径。 |
| 报错“豆包并发任务已达上限” | 默认上限为 4。等待任意一个完成通知，或用 `get_task_status` 查看在途任务；不要循环重试提交。 |
| 报错“正在使用界面监视兜底，无法并发/切换界面” | 该任务的工作目录未知或没有可用的回写通道，只能在界面上单任务运行。等它结束，并让后续任务提供可写的 `working_directory` 以启用 direct 回写。 |
| 一直收不到完成通知 | 用 `get_task_status(job_id)` 查看 `status`、`callback_mode`、`notification_state` 和 `report_path`；检查 `<working_directory>\.dsh-bridge\<job_id>\report.txt` 是否存在且非空。超过 30 分钟会收到异常通知；超时不会停止豆包，请到豆包 App 中确认。 |
| 模型选择失败或提示“不支持思考强度” | 调用 `list_models` 查看当前账号的真实菜单与档位；`自动` 不接受单独的思考强度；不同模型可选档位不同。核验不通过时桥接不会发送任务，也不会偷偷降级。 |
| Plugins → Add plugin 不接受 `.zip` | DSH `0.3.0-rc.4` 不直接接受 `.zip`。先解压，在得到的 `dsh-doubao-bridge-0.1.1/` 目录执行 `npm ci --omit=dev`，再在 Add plugin 填入该目录的绝对路径。 |
| 提示“等待豆包界面超时”或读取界面失败 | 保持豆包窗口可见（不要最小化），不要锁屏；提交阶段不要手工点击或切换对话；在豆包中清理残留弹窗或草稿后重试。若豆包刚更新，可能需要适配新的界面控件。 |
| 安装后 MCP 子进程起不来 | 确认 Node.js 版本不低于 22，且 `node.exe` 位于 `C:\Program Files\nodejs\node.exe` 或 PATH 中；也可以在 `cordis.patch.yml` 中通过 `DOUBAO_BRIDGE_NODE` 指定 `node.exe` 的绝对路径。 |
| 升级或重装后历史任务不见了 | `state/` 位于包根目录下，会随安装位置变化。操作前备份 `state/`，或把 Host `stateDir` 与 MCP `DOUBAO_BRIDGE_STATE_DIR` 同时改到一个包外的固定目录。 |

## 版本与发布

- 当前最新版本是 **`0.1.1`**（Latest），另有 `0.1.0` 可下载。版本号以 `package.json` 为准。
- `0.1.1` 新增一次性的 `wait_task` 和“提交后结束本轮、等完成通知唤醒”的异步等待方式；`0.1.0` 是首个公开发布，包含 direct `report.txt` 自动回写和 DSH bundle 元数据。
- GitHub Releases：<https://github.com/GaryBeijing/dsh-ds2doubao/releases>。`0.1.1` 的资产包括 `dsh-doubao-bridge-0.1.1.zip`、`dsh-doubao-bridge-0.1.1.tgz` 和校验和文件 `SHA256SUMS-0.1.1.txt`；`0.1.0` 的 zip/tgz 也保留在同一页面。随 `0.1.1` 发布的安装包已基于包含本双语文档的最终提交重新打包；校验和以 Release 附带的 `SHA256SUMS` 文件为准，本 README 不内嵌固定哈希值。
- 仓库与镜像：GitHub <https://github.com/GaryBeijing/dsh-ds2doubao>；GitCode 镜像 <https://gitcode.com/weixin_68744568/dsh-ds2doubao>。GitCode 镜像同步代码与标签；Release 发布包与校验和以 GitHub Releases 为准。
