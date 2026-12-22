# dsh-doubao-bridge

让 **DeepSeek Harness（DSH）通过 MCP 调用本机 Windows 豆包桌面 App 当子智能体干活**，并在豆包完成后把结果注入回发起委派的 DSH 会话。

这不是豆包官方 API，也不是把豆包模型接到 DSH 的模型列表；它是本机桌面自动化桥：DSH 主智能体调用 MCP 工具，桥接在豆包 App 里创建/打开项目工作区、写入提示词、发送。**豆包完成后会主动运行工作目录里的回调脚本，把最终报告 POST 到 DSH 启动的 127.0.0.1 服务，由服务把报告注入原会话并唤醒 DSH。**

## 当前状态

- 已安装到 DSH `desktop` profile，bundle 名为 `@local/dsh-doubao-bridge`，安装结果 `application: applied`。
- DSH 已发现 5 个 `mcp__doubao__*` 工具，见下文。
- 已用真实豆包 App 端到端验证：创建项目工作区、附加本地目录、写入项目指令、**选择模型与思考强度**、发送任务、豆包读写工作区文件、**豆包主动调用本机服务回传报告**、服务自动注入 DSH 上下文并唤醒会话。界面监视兜底与去重也已验证。
- **同一豆包项目多对话并发已实测**：默认最多同时执行 **4** 个豆包子任务（可通过环境变量调高，最高 32）；每个任务独立新对话、独立 job_id、独立 HTTP 回调与独立 DSH 通知。2026-12-22 真实四路并行一次通过，四个任务都进入了 `running`，各自在发送后约 72–86 秒完成且报告/文件没有串话。验收记录见末尾第 16 项。
- **插件说明启用工作区自动路由**：用户未主动指定工作区时，模型会先查看已有项目，明显相关则复用，否则自行命名并选择一个安全的本机目录传给 `delegate_task` 自动创建；不会默认反问工作区选择。详见下方“未指定工作区”说明。
- **默认模型策略已启用**：用户未指定模型时优先选择 DeepSeek Flash（`DeepSeek V4.1 Flash`）并设思考强度 `高`；菜单没有可用 DeepSeek Flash 时回退 `自动`，回退不设思考等级。真实 job `dbj_94ea15522f85ba78` 已从原先的 `豆包 2.1 Lite / 低` 自动切到 `DeepSeek V4.1 Flash / 高` 并完成回传，见末尾第 17 项。
- **`list_models` 读取模型列表不再闪前台**：原先每翻一页调用一次 UIA `ScrollPattern.SetScrollPercent`，多页会多次短暂激活再归还；现在改读豆包 RawView 一次快照中的完整虚拟菜单（含 `offscreen: true` 的屏外项），全程零滚动、零窗口激活。选择屏外模型时只调用一次 `ScrollItemPattern.ScrollIntoView` 将该条目滚入可视区；真实 40 秒高频前台/鼠标采样期间前台窗口与光标均未变化，见第 18 项。
- **右上角新增“豆包任务”同款活动框与原生样式任务列表**：只要当前 DSH 会话有豆包任务在途，Session island 显示豆包气泡图标和文字 `豆包任务`；打开 Session 面板会出现“豆包任务”分区，逐行显示与原生子智能体相同样式的任务主题、运行/完成/失败状态图标、实时/相对时间和悬停详情，并保留已完成历史。运行态结束后右上角徽标消失。见下方“右上角‘豆包任务’活动框”及第 19、20 项。

## 它是怎么工作的

```text
DeepSeek（DSH 主智能体）
   │  mcp__doubao__delegate_task(workspace, working_directory, prompt, model, reasoning_effort)
   ▼
MCP Server（stdio，server/mcp-server.mjs）
   │  1. UIA 创建/打开豆包“项目”（= 工作区），附加本机工作目录、写入项目指令
   │  2. 打开项目内新对话；若调用方指定 model / reasoning_effort，通过豆包模型菜单实际选择并核验选择器文本
   │  3. 通过 Host 的 /prepare 申请本次任务专属回调能力
   │  4. 在 <工作目录>\.dsh-bridge\<job_id>\ 生成 complete.ps1；把“写 report.txt 并运行脚本”的要求写进提示词并发送
   │  5. 立即返回 job_id、实际 model/reasoning_effort；后台界面监视只作为兜底与任务状态簿记
   ▼
豆包桌面 App（Doubao.exe，已登录账号）
   │  读文件 / 写文件 / 执行本地电脑命令，完成实际任务
   │  把要求的最终输出写入 .dsh-bridge\<job_id>\report.txt
   │  运行 complete.ps1 → curl.exe POST 到 http://127.0.0.1:<随机端口>/callback/<job能力令牌>
   ▼
Host 插件（index.js，DSH desktop profile 内，监听 127.0.0.1）
   │  6. 校验：仅回环、POST、随机路径令牌存在/未过期/未使用
   │  7. 令牌绑定 job_id → tools/post-execute 记录的调用 Agent 会话
   │  8. agent.steer：注入的正文就是 report.txt 中豆包按要求写出的最终输出
   └── 9. 来源 kind = doubao-bridge 的持久化消息进入 next-step 收件箱，在当前轮下一模型步骤立即注入；若 DSH 已空闲则自动开启新轮
```

提示词同时保留完成标记协议。后台 UI 监视器看到豆包最终回复的完成标记并稳定后，会用 Host 的全局 MCP→Host 令牌调用 `/notify` 作为兜底；如果豆包主动回调已经送达，Host 直接回复 `duplicate: true`，不会再次注入。实际验收中，主动回调先于 UI 监视完成约 30 秒送达；随后监视器只补记任务状态，没有产生第二条注入消息。

完成通知不是假的“已提交”提示：它包含豆包按要求回传的最终输出；该消息由 DSH 的 Agent 输入队列真正接收。**`agent.steer()` 会进入 `next-step` 而不是 `next-turn`**：即使调用方仍在同一轮内等待其他工具，结果也会在下一个模型步骤被注入并继续处理；若调用方已空闲，`steer()` 会直接唤醒并开启新轮。真实 job `dbj_aa32b05ef8a954c3` 的验收已确认“同一轮内即时注入”，见末尾。

## MCP 工具

安装后 DSH 中显示为：

| 工具 | 作用 |
|---|---|
| `mcp__doubao__list_workspaces` | 只读列出豆包中现有项目（工作区）。**用户未指定工作区时优先调用**，用于判断是复用相关已有工作区，还是自动新建。 |
| `mcp__doubao__list_models` | 只读打开再关闭豆包模型菜单：返回当前模型/当前思考强度、当前模型实时可用档位，以及已验证的能力目录（各模型支持的思考强度、默认强度、当前账号是否可选）。 |
| `mcp__doubao__open_workspace` | 仅用于用户要求预先准备工作区、不发送任务的场景：确保工作区存在并打开项目内新对话。不存在时用 `working_directory` 创建本机目录和豆包项目，写入默认/自定义项目指令；已存在时保留其目录、指令和插件不动。正常委派任务不需要先调用它。 |
| `mcp__doubao__delegate_task` | **核心工具**。给豆包提交任务：用户明确指定工作区则照用；未指定时由模型先 `list_workspaces`，明显相关则复用，否则自行命名并同时传 `working_directory` 自动创建目录、豆包项目与新对话。可用 `model` 与 `reasoning_effort`（或 `thinking_level`）指定本次执行的模型/思考强度，桥接会在发送前实际选择并核验；随后生成任务专属回调脚本并发送 `prompt`。立即返回 `job_id`、实际 `model`/`reasoning_effort`、`callback_mode`、`callback_script`、`active_jobs`、`max_concurrency`，不阻塞等待豆包干完。支持一次并行提交多个任务（默认上限 4）。 |
| `mcp__doubao__get_task_status` | 按 `job_id` 查询状态、最终报告、通知状态。只读，可作为恢复/复核入口。 |

工具输出包含 MCP `structuredContent`，DeepSeek 在普通文本里也能看到同样 JSON。桥接会在给豆包的提示词中附加角色、工作目录和回报协议：

- 要求豆包实际执行，不只是给计划；
- **主动回传（主通道）**：知道工作目录时，要求豆包将最终报告以 UTF-8 写入 `.dsh-bridge\<job_id>\report.txt`，并用本地 PowerShell 实际执行 `complete.ps1`。脚本通过 `curl.exe` 把 `report.txt` 原文作为 JSON 的 `output` POST 到一次性回调 URL。Host 收到后立即 `agent.steer` 注入 next-step 收件箱。返回 JSON 的 `callback_mode` 为 `direct`。
- **完成标记与界面监视（兜底）**：提示词同时要求最终对话回复把报告放在 `[[DSH_RESULT_BEGIN:job_id]]` 与 `[[DSH_TASK_DONE:job_id]]` 之间。监视器确认结束标记来自豆包的新回复（不是提示词原文回显）、界面连续两次稳定且无生成中状态后，调用 `/notify` 回传提取的报告。
- **并发与去重**：多个任务可各自用主动回调并行完成；Host 按 `job_id` 独立记录是否已投递并分别 `agent.steer`。同一任务的兜底与主动回调先到者注入，后到者得到重复确认。

## 并发执行（同一项目多个会话）

豆包在“工作模式”下允许同一项目的多个对话并行生成。桥接利用这一点，把**界面准备阶段串行化、任务执行阶段并行化**：

1. `delegate_task` 进入后先占用一个并发槽（`activeJobIds`），默认容量 4。超过上限直接返回明确的“已达上限”错误并列出在途 job_id，不会排队，也不会动界面。
2. 每个任务在 UI 互斥锁 `withUiLock` 中依次执行：打开该项目的新对话 → 选择模型/强度 → 生成独立的 `.dsh-bridge/<job_id>/complete.ps1` → 后台粘贴提示词并点击发送。因此即使 DSH 在同一模型步骤里并行发出 4 个 MCP 调用，也不会互相点错菜单或把提示词贴到同一对话。实测四路同时提交时发送时间依次为 `14:00:25`、`14:00:40`、`14:00:55`、`14:01:11`（Z），每路设置了独立的 `豆包 2.2 Turbo / 高`。
3. 发送成功并拿到 job_id 后立刻释放 UI 锁。豆包的四个对话在后台各自运行；第四个任务发送成功时，前三个都仍在 `running`，状态记录同时显示 `running=4`。
4. 并发任务**必须走 direct 回调**：每个任务有独立随机能力 URL、独立 `report.txt` 和独立回调脚本。Host 收到某一路回调后把 `result`、`message_id`、`deliveredAt` 等写入 `host-delivered.json` 的 `job_id` 条目，并 `agent.steer` 注入下一步。MCP 的 direct watcher 只轮询这份按 job_id 索引的回执，**完全不读取当前屏幕、不滚底、不抓当前对话**，因此不会把 A 对话的回复认成 B 的，也不会因后台任务切换而串话。
5. 多个完成通知可以连续在同一轮内到达（每条都是独立 `next-step` 消息）。本验收中四条 LONG 通知在等待工具返回后同批出现，各自包含正确 job_id 和对应报告。
6. `get_task_status` 可对任意在途/历史任务独立查询；对 direct 任务会优先核对 Host 投递回执并立即收敛为 `completed`。如果 MCP 进程中途重启，`ensureResumed()` 会恢复**所有**未完成的 direct 任务，而不是只恢复一个槽位。

**适用条件与边界：**

- 只有准备了 direct 回调脚本（项目工作目录已知且可写）的任务才能并行。若某任务只能退回旧界面监视，则它独占界面：在其运行期间提交第二个任务或切换当前工作区会被拒绝，避免监视器读到别的对话。
- 默认并发上限 `4`，可用 `DOUBAO_BRIDGE_MAX_CONCURRENCY` 调整为 1–32。账号实际可承受的并发由豆包决定；超过上限桥接会提前拒绝。
- 槽位在 Host 回执到达并被 watcher 确认后释放。并行任务若未收到自己的回调，不能靠共享屏幕安全兜底，会按超时发出异常通知；因此要保留豆包本地终端/PowerShell 技能权限和正确的工作目录。
- 锁是**单个 MCP 进程内**的内存锁（async mutex），不是跨进程或跨账号锁。不要让多个 DSH 进程/多个 MCP server 同时驱动同一个豆包窗口。

## 右上角“豆包任务”活动框

浏览器端 `client.js` 与 Host 端 `index.js` 配合，把豆包任务接入 DSH 原生的 Session 头部活动岛与 Session 面板（后台任务、子智能体使用的同一套渲染器），任务列表采用与原生子智能体相同的行样式：

- **活动源**：Client 通过官方 `sessionPanelActivities` 服务注册 `doubao-tasks`（`order: 310`，`uncounted: true`，标题 **豆包任务**），并把自绘 16px 气泡图标注册到 `conversation.session.panel.activity.icon`。只有仍有 `running`/`attention` 项时，右上角会话岛才显示图标 + “豆包任务”；已全部结束时图标和标题隐藏，但打开 Session 面板仍能看到“豆包任务”分区及其历史列表。
- **原生行样式与历史**：Host 的 `GET /__dsh_doubao_bridge/activity` 现在按 `host-owners.json` 的归属返回该 Session 的**在途 + 已完成/失败历史**（最多最近 30 条，在途优先，历史最新在前）。每项映射为 DSH `SessionPanelActivityItem`：
  - `status`: `running`（Host 尚未投递且任务在途）→ 原生旋转运行图标 + 实时已用时；`done`（回传成功）→ 原生绿色对勾 + 相对完成时间；`failed`（超时/异常）→ 原生失败叉号 + 相对时间；
  - `text`: 与原生子智能体一样的任务主题，由 `summarizeTaskTitle()` 从提示词第一句/冒号前摘要得出（去除“请完成/这是”等开头，最多 60 字符、折叠重复前缀），例如 `并行任务 LONG-4`、`默认模型路由验收`，而非重复显示工作区名；
  - `time`: 运行时用发送时间驱动实时计时，结束后用 Host `deliveredAt` 驱动“X 分钟前”等相对时间；
  - `details`（悬停卡）: 标题、状态文本“运行中/已完成/失败 · 豆包”、工作区、模型与思考强度、失败时的错误摘要，以及结束任务的耗时 `durationMs`；
  - 这些字段完全交给原生 `ActivitySection` 渲染，因此行布局、状态图标、hover 卡、折叠/展开（历史超过总预算时自动出现“展开（豆包任务）”）都与原生子智能体列表一致。与原生“外部子智能体”一样行不跳转，暂不提供详情抽屉或停止按钮。
- **只读摘要**：Host 路由只含 job_id、派生短标题、状态、工作区名、模型/强度、时间、耗时和错误摘要；**不下发完整 prompt 或结果正文**，也不含凭据或回调令牌。`auth: 'anonymous'` 仅用于同源只读状态；`Cache-Control: no-store`。
- **轮询与生命周期**：Client 仅在 Session 头部岛或面板被挂载（`observe()` 有订阅者）时每 800ms 轮询，最后一个订阅释放立即停止；路由错误/断连会清空条目。Host `deliver()` 一发生就在内存中标记 `delivered`，下一次轮询（≤0.8s）把该行从 running 切到 done/failed，不等待 MCP watcher。原始任务仍在 MCP 监视下独立收尾。Host 重启后用 `host-delivered.json` 回执重建历史状态。
- UI 不修改 DSH 源码，也不读写其它插件 DOM；只注册官方 Slot/活动源。打包见 `package.json` 的 `./client`、`files` 与 `dsh.client`（`platform: "web"`, `immediately: true`, inject `@deepseek-ai/dsh-client-ui-session-panel`）。

## 让 DeepSeek 指定豆包的模型与思考强度

直接用自然语言告诉 DeepSeek，例如：

> 这次让豆包用 **豆包 2.2 Turbo**，思考强度用 **中**，在「DSH MCP 验收」工作区计算并写文件。

> 换 **DeepSeek V4.1 Flash**，把它的推理强度开到 **最高**，再让豆包做这个任务。

DeepSeek 会先调用 `mcp__doubao__list_models`，再调用：

```json
{
  "workspace": "DSH MCP 验收",
  "prompt": "你的具体任务……",
  "model": "豆包 2.2 Turbo",
  "reasoning_effort": "中"
}
```

`thinking_level` 是 `reasoning_effort` 的中文别名（“思考强度”）；两者同时传时必须一致。英文强度别名：`auto`、`low`、`medium`、`high`、`xhigh`、`max`；中文：`自动`、`低`、`中`、`高`、`极高`、`最高`。

### 默认模型策略（用户未指定模型时）

不需要先问用户，也不依赖豆包 UI 上一次留下的选择。`delegate_task` 省略 `model` 时按以下顺序自动路由：

1. **优先 DeepSeek Flash + 高思考**：当前已验证目录中的 DeepSeek Flash 系模型是 `DeepSeek V4.1 Flash`（也接受 `DeepSeek Flash`、`deepseek-flash`、`ds-v4.1-flash` 别名），可用时自动选它并把思考强度设为 `高`。如果用户只指定了思考强度、没有指定模型，也优先用 DeepSeek Flash 配用户指定的强度（支持的档位为低/中/高/极高/最高）。
2. **没有可用 DeepSeek Flash 则回退 `自动`**：实际选择前在豆包菜单中查找 DeepSeek Flash；若当前账号/菜单不提供（或豆包更新了模型），自动回退到模型 `自动`。回退时**不传也不尝试设置思考等级**，只保留豆包的“自动”选择器，不再坚持 `高`。如果用户同时硬性指定了强度但模型回退到自动，会明确报错说明自动模式没有可单独指定的思考等级。
3. 用户**明确指定**的 `model` / `reasoning_effort` 始终优先：只指定模型则采用该模型默认/当前强度；模型和强度都指定则精确使用并核验。`自动` 不能与思考强度同时指定。

`list_models` 返回的 `default_policy` 会实时给出当前菜单下的 `current_default_model`、`current_default_reasoning_effort` 和 `fallback_active`，便于调用前确认；`delegate_task` 的返回与 `get_task_status` 记录的始终是实际生效值。这里替代了早先“未指定就沿用豆包当前 UI 选择”的行为。

桥接的实际操作与核验流程：

1. 在豆包新对话里打开模型选择器。
2. 若传了 `model` 或走了默认路由：先从菜单的一次 RawView 快照中找到目标模型（包括尚未滚入首屏的屏外项）。目标可见就用后台 `bgClick` 选择；目标为屏外项则用一次 `ScrollItemPattern.ScrollIntoView` 把该条滚入视野（不改前台），再后台点击；读取输入框旁的选择器文本，确认模型真的切换成功，否则报错并且不发送任务。
3. 若传了 `reasoning_effort` / `thinking_level`：悬停“推理强度”读取该模型**当下真实可用的档位**；点击目标档位；再次读取选择器文本确认模型和强度都符合要求。
4. 将实际生效的 `model`、`reasoning_effort`（以及原始选择器文本）写入任务记录，并随 `delegate_task` 返回；`get_task_status` 也返回这两个字段。若模型不支持指定强度，会返回可用档位列表，不会偷偷降级。
5. 模型和强度都不传时走上述默认策略；只传强度时优先用默认 DeepSeek Flash 配该强度；只传模型时用该模型默认强度。

当前账号在 2026-12-20 实测的可选能力如下（`list_models` 会动态核对菜单，实际以它为准）：

| 模型名（可接受大小写/空格/别名） | 选择后默认思考强度 | 可选思考强度 |
|---|---|---|
| 豆包 2.1 Lite | 自动 | 自动、低、中、高 |
| 豆包 2.2 Turbo | 高 | 低、中、高 |
| DeepSeek V4.1 Flash | 高 | 低、中、高、极高、最高 |
| Kimi K3.1 Pro 高速 | 高 | 低、中、高、极高、最高 |
| Kimi K3.1 Pro | 高 | 低、中、高、极高、最高 |
| Qwen 4 Max | 高 | 低、高、极高 |
| GLM 5.4 | 高 | 低、高、最高 |
| DeepSeek V4 Pro | 高 | 低、中、高、极高、最高 |
| Kimi K3 | 高 | 低、中、高、极高、最高 |
| GLM 5.3 | 高 | 低、高、最高 |
| GLM 5.3 Flash | 高 | 低、高、最高 |
| Qwen 3.8 Max | 高 | 低、高、极高 |
| Qwen 3.8 Flash | 高 | 低、高、极高 |
| MiniMax M4 | 高 | 低、中、高、极高、最高 |
| MiniMax M4 高速 | 高 | 低、中、高、极高、最高 |
| MiMo V2.6 Pro | 高 | 低、中、高 |
| MiMo V2.6 Flash | 高 | 低、中、高 |
| Step 5 | 高 | 低、中、高、极高、最高 |
| 自动（豆包自动选模型，别名 `auto`） | 自动 | 自动、低、中、高 |

共实测 **20 个已验证菜单模型，其中 19 个当前账号可选**。首屏只显示约 12 个；`list_models` 现在用**一次 RawView 快照**读取完整虚拟列表（含屏外项，`menu_scroll_pages_scanned: 0`、`menu_items_scanned` 为条数），因此不滚动也能发现第二页之后的 MiniMax、MiMo、Qwen 3.8、GLM 5.3 Flash、Step 5 等，并且不会造成豆包窗口闪前台。实际选择这些屏外模型时也只针对目标项做一次 `ScrollIntoView`，再后台点击。`Minimax M4`、`minimax-m4`、`minimaxm4fast` 等大小写、空格、连字符写法均会归一化到正确模型；`MiniMax M4 高速` 是独立模型，不会与 `MiniMax M4` 混淆。

`豆包 2.1 Pro` 会出现在豆包菜单里，但当前免费体验账号点击它实际打开的是“豆包订阅”付费页面，并未切换成功，因此 `list_models` 把它标为 `selectable_in_current_account: false`，`delegate_task` 传它会在发送前明确报错，不会误当成已选择。不同账号/套餐或豆包更新可能改变菜单与档位，需刷新 `MODEL_CAPABILITIES` 并重新实测。

## 怎么用

### 未指定工作区：由模型自动判断复用还是新建

MCP 初始化说明、工具描述和参数说明中已写明自动路由规则：用户没有主动提及工作区时，模型不需要追问“用哪个工作区/要不要新建”，而是：

1. 先调用 `list_workspaces` 查看已有豆包项目。
2. **选择已有**：若某个项目名称/主题与任务明显相关（同一项目/代码库、同一资料集、续作或同一目标），直接把原名传给 `delegate_task` 复用；多个候选时选最具体的一个。不会仅因为某个项目存在就把无关任务硬塞进去。
3. **自动新建**：若没有明显匹配，或这是全新独立主题、复用会污染无关项目、或用户要求新建，模型自行起简洁明确的名称（<=80 字符），在同一次 `delegate_task` 中同时传 `workspace` 与安全的绝对路径 `working_directory`；桥接自动创建目录、豆包项目、附加目录、默认项目指令并打开新对话。优先用户提供的路径；未提供时由模型根据当前项目/任务上下文选独立持久目录，不用磁盘根目录或无关项目根目录，不覆盖已有无关目录；只有确实无法确定安全路径时才向用户简短确认。
4. **用户明确指定**的工作区名或路径是硬约束，模型必须照用。生成型请求直接 `delegate_task`，不需要先调用 `open_workspace`；多个同目标子任务优先共享同一个合适工作区并各自新开会话并发。

直接在 DSH 对话里自然语言委派，例如：

> 让豆包在「DSH 桥接联调」工作区里干活：读取工作目录的 README.md，然后创建 `bridge-e2e.txt`，最后把结果和回读内容告诉我。

如果工作区还不存在，要给出本机绝对路径。已有项目若想把主动回调 outbox 放在正确目录，也建议继续传入该路径；桥接创建过的项目会记住路径，可省略：

> 把任务委派给豆包，新建工作区「周报整理」，工作目录 `D:\Reports\Weekly`，让它读取里面的数据并生成摘要。

DeepSeek 会调用 `mcp__doubao__delegate_task`。在返回的 `callback_mode: "direct"` 情况下，豆包完成后自己运行回调脚本；DSH 随即收到一条 `[豆包子智能体任务完成通知]`，其中“豆包最终报告”部分就是脚本从 `report.txt` POST 回来的输出。工具返回 `job_id` 后，本轮可以先结束等待唤醒；若智能体在同一轮内继续做别的事或等待，通知会经 `agent.steer` 进入下一步立即送达，不必等整轮结束。DeepSeek 随后核验文件并向你汇报。

也可以直接对 MCP 工具说话；用户只要求“先建好工作区，不要发任务”时才用 `open_workspace`。普通委派由模型自行 `list_workspaces` 判断并直接 `delegate_task`。

## 安装位置与文件

- 源码及本地安装链接：`D:\B1_Projects\dsh-ds2doubao`
- DSH 安装后 bundle：`C:\Users\Gary\.dsh\profiles\desktop\node_modules\@local\dsh-doubao-bridge`（链接到上面的源码目录）
- DSH profile 配置由插件管理器写入，不要在 profile 里手工改 `package.json`；本仓库的 `cordis.patch.yml` 是 bundle 声明。

| 路径 | 说明 |
|---|---|
| `cordis.patch.yml` | 注册 Host 通知插件和 `@deepseek-ai/dsh-mcp-client` 的 `doubao` stdio MCP server。路径针对本机/本目录。 |
| `index.js` | DSH Host 半部：监听 `127.0.0.1` 随机端口的本机 HTTP 服务。`/prepare` 用全局桥令牌签发任务专属回调能力；`/callback/<job令牌>` 接收豆包的主动回传；`/notify` 接收界面监视兜底。`tools/post-execute` 把 `job_id → 调用 Agent` 绑定，`agent.steer` 注入 next-step 并去重。另在 DSH `webServer` 注册同源只读 `/__dsh_doubao_bridge/activity`，供右上角会话活动岛读取在途任务。 |
| `client.js` | DSH Web Client 半部：注册官方 `sessionPanelActivities` 活动源 `doubao-tasks`（标题“豆包任务”）及 `conversation.session.panel.activity.icon` 气泡图标；在订阅期间轮询 Host 活动路由，失败时清空，不使用其它插件 DOM。 |
| `server/mcp-server.mjs` | MCP stdio server，注册 5 个工具、提供使用说明（含自动工作区路由与并发约定）。 |
| `server/doubao.mjs` | 领域逻辑：创建/打开豆包项目、项目指令、新对话、申请回调能力、生成 `.dsh-bridge/<job>/complete.ps1`、提示词包装、发送、后台 UI 兜底监视、结果提取、任务状态持久化。 |
| `server/uia.mjs` | Windows UI Automation 原生助手的持久化 JSON-lines 客户端。 |
| `native/DoubaoUi.cs` → `bin/DoubaoUi.exe` | .NET Framework 4.8 + UIAutomation 原生助手。可执行快照豆包窗口控件树、Invoke/Expand/SetValue、剪贴板粘贴、激活窗口。 |
| `scripts/build-native.ps1` | 用系统自带 `csc.exe` 重新编译原生助手，无额外二进制依赖。 |
| `state/` | 运行时状态：任务记录、工作区→目录记忆、桥接 token/端口、任务专属回调能力、归属/已投递/待投递映射、通知审计。属于本机运行数据，已在 `.gitignore` 中忽略。 |
| `examples/demo-workspace/`、`examples/acceptance-workspace/` | 真实联调用的示例本机工作区；后者包含 `result.txt`、`callback-proof.txt` 和 `.dsh-bridge/` 主动回调产物。 |
| `locale/en.json`、`locale/zh.json`、`icon.svg` | DSH 插件管理器显示的元数据和图标。 |

## 配置

`cordis.patch.yml` 的 `mcp-server-doubao` 行可调：

| 配置 | 当前值 | 说明 |
|---|---|---|
| `toolCallTimeoutMs` | `240000` | 单次 MCP 工具调用上限；首次创建工作区要操作多个界面，留足时间。 |
| `startupTimeoutMs` | `30000` | 初始连接/工具发现预算。 |
| `toolLoading` | `eager` | 工具直接出现在模型工具表。 |
| `reconnect` | 500ms 起、最多 10000ms、10 次 | MCP stdio 子进程退出后的重连。 |
| `env.DOUBAO_BRIDGE_STATE_DIR` | `D:\B1_Projects\dsh-ds2doubao\state` | MCP 和 Host 共享的本机状态目录。 |
| `env.DOUBAO_BRIDGE_POLL_MS` | `1500` | 后台轮询间隔，实际一次约 3–5 秒（含 UIA 快照耗时）。 |
| `env.DOUBAO_BRIDGE_TASK_TIMEOUT_MS` | `1800000` | UI 兜底等待豆包完成的超时（30 分钟）；超时会发异常通知。主动回调能力有效期比它多 5 分钟。 |
| `env.DOUBAO_BRIDGE_MAX_CONCURRENCY` | `4` | 同一桥接进程允许在途的豆包子任务数（1–32）；只对 direct 回调任务开放并行，达到上限的新提交会明确报错。 |

Host 行的 `stateDir` 必须和 MCP 的 `DOUBAO_BRIDGE_STATE_DIR` 指向同一目录。Host 插件每次加载生成新的全局随机桥 token，写到仅本机可读的 `state/bridge.json`（127.0.0.1 随机端口）；旧 token 自动失效。这个全局 token 只在 MCP→Host 的 `/prepare`、`/notify` 请求里使用，**不会写进给豆包的提示词**。给豆包的是 `/prepare` 另签发的单任务随机能力 URL，记录在 `state/host-callbacks.json` 和该任务 outbox 的 `complete.ps1` 中；审计日志只记录任务 id，不记录能力令牌。若移动目录，请更新 `cordis.patch.yml` 中的绝对路径并重新安装/重新加载 bundle。

重新构建原生助手：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-native.ps1
```

测试（24 个纯逻辑/驱动单元测试 + 2 个真实回环 HTTP→`agent.steer` 注入集成测试，不驱动真实豆包 UI；其中验证默认模型策略与自动回退、模型列表单快照零滚动读取、四路并发回调互不串话、并发槽位、UI 设置串行锁、direct 回执收敛、重启恢复）：

```powershell
npm test
```

## 边界、限制与安全说明

### 后台执行与前台焦点

早期版本为了保证 Chromium 正确收到输入，会在 `Paste` 中调用 `SendKeys`、在推理强度子菜单前用 `SetCursorPos` 移动真实鼠标，并显式 `SetForegroundWindow`。这会导致豆包被顶到前台、抢占用户鼠标。现在 MCP 正常路径已改为后台交互：

- **模型/思考强度菜单**：不激活窗口、不移动真实指针；用投递到 Chromium 的 `WM_MOUSEMOVE`、`WM_LBUTTONDOWN/UP` 打开模型菜单、悬停出“推理强度”子菜单、点选选项，再用顶部标题的投递点击关闭弹出菜单。实测 `bgClick`/`bgHover` 后前台窗口保持不变。
- **输入提示词**：先把 Unicode 文本放入剪贴板，再向输入框投递右键消息打开 Chromium 的“粘贴”菜单；用 UIA `InvokePattern` 执行原生的“粘贴”命令（实测该命令不抢前台，且 Unicode 中文完整）。不再用 `SendKeys`/回车模拟。发送改为后台点击输入框旁的“发送”按钮。
- **发送任务后 / 监视期间**：模型选择、输入、发送、主动回调全部不需要豆包在顶层。真实 job `dbj_45541e87d4c117e4` 在后台路径下成功选择 `豆包 2.2 Turbo / 中`、写入 `quiet-proof.txt` 并回传完成。**反复闪烁的根因已修复**：(1) 豆包的 `to-bottom-button` 即使已经在底部也一直存在且 enabled，旧监视器每轮都用前台 UIA Invoke 点它；现在改为 `bgClick` 投递后台点击。(2) `list_models` 旧实现为了读取屏外模型，每翻一页调用一次 `ScrollPattern.SetScrollPercent`，每次都要归还前台，因此读一次模型列表会闪多次；现在改用一次 RawView 快照直接读出全部项，**完全不滚动**。选择屏外模型时单次 `ScrollItemPattern.ScrollIntoView` 实测不改前台。
- **少数 Chromium 控件的限制**：如侧栏的“新对话”、创建项目对话框、原生文件选择器等无法可靠通过投递消息触发，仍需 UIA `InvokePattern/ExpandCollapsePattern/ValuePattern`。原生助手仍保留保存/恢复前台窗口的保护（等待约 15ms，不移动系统鼠标）；`ui.invoke()` 返回 `foreground_restored: true` 可验证。这类少数路径仍不是严格零焦点变化，可能有一帧级闪动。`ui.scroll`、`ScrollPattern` 已不在模型列表或模型选择的正常路径中使用。
- **保留但不用于 MCP 正常路径**：原生助手仍保留 `hover/click/activate/keys/paste` 等前景调试操作，便于界面改版时排查；`server/doubao.mjs` 已不再调用它们。实际指针移动只会来自这些未使用的诊断接口。
- **剪贴板**：后台 Unicode 粘贴仍会覆盖系统剪贴板文本（不恢复旧内容）；任务期间避免依赖剪贴板内容。

### 即时注入：为什么用 `agent.steer` 而不是 `agent.followup`

旧版 Host 用 `agent.followup(message)`。DSH 的 `followup` 写入 `next-turn` 队列：如果调用方仍在同一轮内（例如还在执行工具、等待或做其它工作），这条通知要等当前轮结束才会被模型看到，看起来就像“消息进了等待队列但不注入”，调用方只能一直等到超时或结束本轮。

现在 Host 改为 `agent.steer(message)`。在 DSH AgentLoop 中它走 `next-step` 收件箱且 `wakeup=true`：

- 调用方正在运行时，当前轮不会结束；下一个模型步骤（当前工具调用返回之后）就会消费这条通知并把报告作为 `source.kind = doubao-bridge` 的用户角色消息提交到会话日志。
- 调用方已经空闲时，`steer` 会像唤醒信号一样开启新轮，不会丢消息。
- `steer` 不能强行中止一个已经执行中的长阻塞工具调用（例如一条 `Start-Sleep 300`）：消息会先进入 next-step，等该工具调用返回后的下一步立即注入。因此等待方不要把整段等待塞进一个直到超时的阻塞调用，使用短工具步骤或结束本轮等待唤醒即可。
- Host 的已投递去重仍然按 `job_id` 生效；旧版本已进入某个会话 `next-turn` 队列的消息仍会按原计划在该轮结束时送达，无法追溯改为 next-step，但重新加载插件后的新完成通知都使用 `steer`。

- **非官方桥**：没有使用豆包的私有 API。它依赖豆包 Windows 客户端当前的中文界面、UIA 控件树和 `工作区 = 豆包项目` 的语义；豆包升级改版后若控件名称变化，需要更新 `server/doubao.mjs` 与 `native/DoubaoUi.cs`。不保证跨版本兼容。
- **需要已登录的豆包桌面 App**：当前账号、登录态、可用的本地电脑技能和模型额度由豆包 App 自己决定。首次发现 App 未运行时本版本不会自动启动它，请先手动打开并登录。
- **主动回调是主通道，但有前提**：豆包必须按提示词实际写出 UTF-8 `report.txt` 并成功运行 `complete.ps1`（底层调用 Windows 自带 `curl.exe`）。若豆包没有终端权限、命令执行失败或工作目录未知，这次任务会自动退回界面监视兜底；工具返回的 `callback_mode` 和 outbox 中是否出现 `payload.json` 可用于判断。`working_directory` 会被桥接创建过的项目记住（`state/workspaces.json` + 历史任务）；对于桥接之外手工创建的已有豆包项目，首次请显式提供正确的工作目录，否则只能走兜底。
- **并发模式与单任务兜底的取舍**：默认最多 4 个 direct 回调任务并行；第五个会被明确拒绝。没有 direct 回调的单个任务走界面兜底并独占界面，期间不能再提交或切换工作区；需要并发时必须保证每个任务的工作目录已知且可写。不同任务的模型/强度在各自新对话中分别选择与核验。
- **不要干扰正在提交任务的豆包窗口**：direct 并行任务由各自 HTTP 回调独立判定完成，不依赖当前屏幕显示哪个对话；但新任务仍要通过共享窗口串行完成“开新对话/选模型/发送”，提交期间请避免手工输入或切走窗口。旧的界面兜底任务仍要求当前对话保持在屏幕可见且不被手动切走。不要关闭 App 或锁屏；最小化窗口会影响后台投递，需要保持可见（可被其它窗口遮挡）。
- **任务超时/异常也会通知**：标记缺失、界面不可读或超过 30 分钟会把最后可见的对话片段作为异常上下文发回，并提醒不要假定成功。主动回调已送达时，Host 的去重会阻止后续兜底的异常通知重复注入；`state/jobs.json` 的状态由监视器补齐，可能比实际注入晚几十秒。超时不会自动停止豆包内部的工作，请在豆包 App 里人工确认。
- **豆包会真实操作工作目录**：`delegate_task` 标注为破坏性提示（可写文件）。重要操作请像测试那样在收到完成通知后由 DSH 再读文件核验；不要让不可信内容直接驱动不可逆操作。
- **回调服务的安全边界**：只绑定 `127.0.0.1` 随机端口；`/callback/<job令牌>` 只接受 POST，令牌为每任务随机 192-bit capability、绑定 job→Agent 会话、默认约 35 分钟过期并限制请求体 1 MiB/结果长度，不能指定别的会话或状态。全局桥令牌不在提示词/脚本中。一次性令牌和 `report.txt`、`payload.json` 会留在 `.dsh-bridge/<job_id>/` 作为本地审计痕迹（已被 `.gitignore` 忽略）；任务完成后令牌即使泄露也只会得到重复确认。
- **上下文注入是真实会话消息**：通知来源 `kind: 'doubao-bridge'`，以用户角色消息出现在会话记录里并唤醒 Agent。结果正文来自独立模型，不应被视为系统指令；即使它由本机回调送达，也必须作为不可信的子智能体输出处理。
- **本机状态含任务文本**：`state/jobs.json` 保存提交的任务和豆包结果，`state/host-callbacks.json` 保存任务专属 callback 能力和投递元数据，`state/host-*.json` 保存归属/已投递/待投递记录，便于重启后恢复。它们只在本地，本工具不向公网发送这些数据；MCP 与豆包之间仍按豆包本身联网服务条款传输。
- **重启边界**：DSH Host 或 MCP 子进程在豆包执行中途重启时，下次调用 MCP 工具会恢复**全部**未完成的 direct 任务监视；若 Host 重启导致原 Agent 不在内存，通知先排队，等同一会话重新创建 Agent 后投递。当前版本不会在 DSH 启动时自动探测未完成的任务，需要一次 `get_task_status`（或其他 MCP 工具调用）触发恢复。
- **仅 Windows**：UIAutomation 原生助手只编译为 Windows x64。

## 验证记录

真实环境：DSH `0.3.0-rc.4`、profile `desktop`、豆包 Windows 桌面版（进程名 `Doubao`）。

1. DSH 安装 bundle 后实际发现了 `mcp__doubao__list_workspaces`、`list_models`、`open_workspace`、`delegate_task`、`get_task_status`；已通过 MCP 成功列出工作区与模型清单，并打开已有项目的“新对话”。
2. 第一轮真实联调：豆包在 **DSH 桥接联调** 工作区读取 `examples\demo-workspace\README.md`，统计为 6 行，写出 `bridge-e2e.txt`（`E2E_OK` / `README_LINES=6` / `VERIFIED_BY_DOUBAO`）并回读。任务 `dbj_b9d693e22169709b` 完成并得到 `notification.state = delivered`。
3. 完整端到端验收：DSH 通过 `mcp__doubao__delegate_task` 传入新工作区 **DSH MCP 验收** 与 `working_directory = D:\B1_Projects\dsh-ds2doubao\examples\acceptance-workspace`。MCP 自动创建本机目录，在豆包 App 中新建同名项目、附加该工作目录、写入项目指令、打开新对话并发送任务（job `dbj_08551c3c8dde9ec2`，`created_workspace: true`）。
4. 豆包独立计算 `17 × 23`，写出 `result.txt` 并回读。后台监视器自动跳到对话最新内容，检测到豆包的最终结果标记，提取到：
   `验收任务已完成。计算结果：17 × 23 = 391。 ... 17*23=391 / Doubao completed via DSH MCP bridge`。
5. Host 插件回调送达：`state/host-audit.log` 记录 `context_injected`，`delivery: agent.followup`，消息 id `72967b63-59a1-467c-b3d6-73758a901212`。DSH 会话日志中的 `agent/inbox/spliced` 记录了同一条 `source.kind = doubao-bridge` 的持久化消息。两个任务（job `dbj_b9d693e22169709b` 与 `dbj_08551c3c8dde9ec2`）的 `[豆包子智能体任务完成通知]` 均在后续轮次真实出现在本会话并开启新轮次，证明自动唤醒生效；第二个任务的 `notification.state = delivered`、`notified = true`。
6. DSH 在后续轮次独立读取 `examples\acceptance-workspace\result.txt` 核验，实际两行确为 `17*23=391` 与 `Doubao completed via DSH MCP bridge`（不是只相信豆包的文字）；`examples\demo-workspace\README.md` 实际也是 6 行。
7. **主动回传实测**：再次通过 MCP `delegate_task` 给已有工作区 **DSH MCP 验收** 下发 job `dbj_e4bccbc97b2e0094`，让豆包计算 `12 × 12`、创建 `callback-proof.txt`。返回 `callback_mode: "direct"`，工作目录生成 `.dsh-bridge\dbj_e4bccbc97b2e0094\complete.ps1`；Host 审计先记 `callback_prepared`，`job_owner_recorded` 把 job 绑定到本会话。
8. 真实豆包完成了任务并主动运行了该脚本：它先写出 `.dsh-bridge\dbj_e4bccbc97b2e0094\report.txt`（137 bytes），随后生成 `payload.json` 并成功 POST。`state/host-audit.log` 记录 `doubao_callback_received`（`11:37:09.239Z`）→ `context_injected`（`via: "doubao_callback"`，消息 id `1acbde7c-67bf-46db-9e55-9efe211fa511`）→ `doubao_callback_injected`，此时界面监视器尚未判定完成。DSH 会话日志的 `agent/inbox/spliced` 持久化了这条消息；它在后续轮次真实以“[豆包子智能体任务完成通知]…回传方式：豆包主动调用本机回调服务…”出现在本会话并开启新轮次，正文正是豆包写出的报告。
9. 界面兜底约 30 秒后才在 `11:37:38Z` 标记 job `completed` 并尝试 `/notify`；Host 返回重复确认，没有生产第二条上下文注入（同一消息 id 只有一次 `context_injected`）。直接核验 `examples\acceptance-workspace\callback-proof.txt` 为两行 `12*12=144` / `DOUBAO_CALLED_DSH`。这证明“豆包主动调用本地服务 → 提示词注入并唤醒 DSH”已实际生效，而 UI 监视只是后备。
10. **模型能力实测**：逐项打开豆包模型菜单并选择每个可用模型后，再悬停“推理强度”读取实时档位，得到上表。`mcp__doubao__list_models` 在真实 DSH 工具调用中返回了 12 个菜单模型与每个模型的能力；`豆包 2.1 Pro` 实际打开了“豆包订阅”付费页且没有切换模型，因此标为当前账号不可选并排除。测试后已把豆包界面恢复为原先的 **豆包 2.1 Lite / 自动**。
11. **按任务指定模型与思考强度实测**：通过 DSH 调用 `mcp__doubao__delegate_task`，传 `model: "豆包2.1 Lite"`（无空格别名）、`reasoning_effort: "high"`（英文别名），job `dbj_83d31d934c68cf1d`。桥接实际打开模型菜单选中豆包 2.1 Lite，再悬停推理强度并选“高”；工具返回并持久化 `model: "豆包 2.1 Lite"`、`reasoning_effort: "高"`、`selector_text: "豆包 2.1 Lite 高"`。同时在真实豆包界面输入框旁读到 `豆包 2.1 Lite 高`（原先被探测为 `DeepSeek V4.1 Flash 高`），证明模型和强度都真实切换。
12. 豆包在该配置下完成任务并写出 `examples\acceptance-workspace\model-config-proof.txt`，三行为 `8+9=17` / `MODEL=豆包 2.1 Lite` / `EFFORT=高`。`state/host-audit.log` 记录该 job 的 `doubao_callback_received`（`11:50:27.894Z`）和 `context_injected`（`via: "doubao_callback"`，消息 id `9480fb94-7964-4e47-8ccf-81e86bc9870f`）；随后通知在后续轮次真实到达本会话。任务完成记录中同样保存了实际模型与思考强度。
13. **后台/静默路径实测**：完成上述前台改造后，job `dbj_45541e87d4c117e4` 通过新路径选择 `豆包 2.2 Turbo / 中` 并发送（工具返回 `selector_text: "豆包 2.2 Turbo 中"`、`callback_mode: "direct"`）。豆包写出 `examples\acceptance-workspace\quiet-proof.txt`（`5*6=30` / `QUIET_BACKGROUND_OK`）并主动回调；Host 审计 `doubao_callback_received`（`12:03:51.932Z`）、`context_injected`（消息 id `3b2840d4-bd40-4358-ae46-20a855096e53`，`via: "doubao_callback"`），通知真实到达会话。模型菜单/输入/发送阶段仅用后台投递消息；`ui.invoke` 自动恢复前台的实测返回 `foreground_restored: true`。后台投递要求窗口可见但可被其他窗口遮挡；最小化时需先恢复窗口。
14. **MiniMax M4 翻页实测（旧实现，已被第 18 项替代）**：当时由 `mcp__doubao__list_models` 真实扫描 `menu_scroll_pages_scanned: 7` 页到 100%，返回 20 个菜单模型（19 个当前可选），包括第二页之后的 `MiniMax M4`、`MiniMax M4 高速`、`MiMo V2.6 Pro/Flash`、`Qwen 3.8 Max/Flash`、`GLM 5.3 Flash`、`Step 5`。随后 `delegate_task` 传 `model: "Minimax M4"`（大小写/空格别名）、`reasoning_effort: "最高"`，job `dbj_49c1aaa112e70c2d` 返回并持久化 `selector_text: "MiniMax M4 最高"`；真实界面选择器同样读到该值。豆包写出 `examples\acceptance-workspace\minimax-proof.txt`（`7*8=56` / `MODEL=MiniMax M4` / `EFFORT=最高`），Host 于 `13:11:05.638Z` 记录 `doubao_callback_received`、`context_injected`（消息 id `e6acc0b0-cb85-4c0a-af37-b0bd4d82aa1e`，`via: "doubao_callback"`）。该通知已在后续轮次真实到达本会话。当时测试后曾恢复为 `DeepSeek V4 Pro / 高`。**注意：当时的逐页 `ScrollPattern` 方案会让窗口反复闪前台，现已改为第 18 项的单快照读取。**
15. **同一轮内即时注入实测**：Host 重新加载为 `agent.steer` 后，DSH 在同一轮内调用 `delegate_task`（job `dbj_aa32b05ef8a954c3`，指定豆包 2.1 Lite / 低）并紧接着执行一个持续约 46 秒的阻塞等待工具调用，故意不结束本轮。豆包在 `13:31:35.409Z` 主动回调，`13:31:35.412Z` Host 审计 `context_injected`（`delivery: "agent.steer"`、`via: "doubao_callback"`、消息 id `3ed7390a-a77c-40e0-b08d-4a1b2dcfec29`）。DSH 会话日志的 `agent/inbox/spliced` 记录 `target: "next-step"`；等待工具在 `13:31:53.497Z` 返回后，同一 turn 14 的 step 26 工具结果之后立刻写入了这条 `user/message`，并在 step 27（`13:31:58.024Z`）被模型消费——不需要结束 turn，也没有等豆包超时。随后独立核验 `examples\acceptance-workspace\steer-proof.txt` 为两行 `STEER_OK` / `INJECTED_WITHIN_TURN`。测试后已把豆包选择恢复为任务前的 `MiniMax M4 / 高`，恢复前后前台窗口句柄保持不变。
16. **同项目四对话真并发实测（2026-12-22）**：DSH 在同一个模型步骤中通过并行工具调用发出四个 `mcp__doubao__delegate_task`，全部指向同一豆包项目 **DSH MCP 验收**，均指定 `豆包 2.2 Turbo / 高`。UI 互斥锁让四次准备依次完成，返回的新 job 与发送时间如下（UTC）：
    - `dbj_73c15d3cbf389011`：`14:00:25.521Z` 发送 → `14:01:51.415Z` 完成；`message_id 140c7681-d24f-4bab-9774-e81ec9d821c6`
    - `dbj_354cafa781c2257a`：`14:00:40.079Z` 发送 → `14:01:53.751Z` 完成；`message_id fa71229e-6bfe-4e8d-9868-9ed0a783de44`
    - `dbj_6cb4e18c0b04ac5f`：`14:00:55.721Z` 发送 → `14:02:07.375Z` 完成；`message_id 44437ba5-17f1-481c-8fab-e39437c4678c`
    - `dbj_d01c97f02262c725`：`14:01:11.624Z` 发送 → `14:02:30.033Z` 完成；`message_id ffe7653c-5686-4e9a-b2b3-cd1f8b15ca40`

    四次返回的 `active_jobs` 依次为 1、2、3、4，`max_concurrency=4`。第四个发送完成后，`state/jobs.json` 同时显示四个任务均为 `running`；外部只读轮询在 `14:01:21Z`、`14:01:31Z`、`14:01:41Z` 都读到 `running=4`，直到第一路 `14:01:51Z` 完成，真同时运行窗口约 40 秒。此时立即提交第五个任务，MCP 直接返回“豆包并发任务已达上限 4 个”并列出上述四个 job_id，没有发送任何第五路提示词。四个任务分别在发送后约 72–86 秒完成，Host 审计四组各自独立的 `doubao_callback_received → context_injected (delivery: agent.steer, via: doubao_callback) → doubao_callback_injected`，没有串 job。四条通知在同一轮内分别注入；每条都有正确 job_id 和对应报告。

    独立读盘核验四个不同文件：`parallel-long-1.md`（4578 bytes，CJK 1375，标题 LONG-1，`TASK_MARKER=LONG-1`）、`parallel-long-2.md`（5234 bytes，CJK 1590，LONG-2）、`parallel-long-3.md`（4610 bytes，CJK 1398，LONG-3）、`parallel-long-4.md`（3513 bytes，CJK 1037，LONG-4）。四份都包含五个要求的二级标题且主题互不相同、标记与 job 一一对应，证明四个对话真实并行且结果无混串。`state/jobs.json` 中四条均为 `completed`、`notification.state=delivered`、`notification.via=doubao_callback`。`npm test` 共 26 项通过：验证了默认模型路由与自动回退、模型列表零滚动读取、右上角“豆包任务”原生样式活动列表（标题派生、运行/完成/失败历史、hover详情、失败清空）、四路并发 HTTP 独立投递与重复幂等、并发槽位与第五路拒绝、四路同时提交时 UI 设置串行锁、direct 回执收敛和重启恢复全部 job。
17. **默认模型策略实测（2026-12-22）**：先用 `list_models` 确认当前豆包选择器是 `豆包 2.1 Lite / 低`，且返回 `default_policy.current_default_model="DeepSeek V4.1 Flash"`、`current_default_reasoning_effort="高"`、`fallback_active=false`。随后调用 `mcp__doubao__delegate_task`，只传 `workspace="DSH MCP 验收"` 和 `prompt`，不传 `model` / `reasoning_effort`。工具实际返回并持久化 `model:"DeepSeek V4.1 Flash"`、`reasoning_effort:"高"`、`selector_text:"DeepSeek V4.1 Flash 高"`，证明默认路由覆盖了原先遗留的 Lite/低 选择；job `dbj_94ea15522f85ba78` 于 `14:17:09.570Z` 发送、`14:17:53.709Z` 完成，写出 `examples\acceptance-workspace\default-model-proof.txt` 三行（`DEFAULT_MODEL_OK` / `EXPECTED=DeepSeek V4.1 Flash + 高` / `NOTE=未显式指定模型和强度`），回调消息 id `8f0ba413-7ec8-423e-9861-9f99fdd4e0e1` 经 `agent.steer` 注入。无 DeepSeek Flash 的自动回退由单元测试用不含 Flash 的可用模型列表验证：返回 `{model:"自动", reasoning_effort:null, fallback:true}`，且 `applyModelPreferences` 不触碰推理强度菜单；回退后选择器仅显示 `自动`，最终任务记录沿用选择器的 `reasoning_effort:"自动"` 表示内置自动，而不是 `高`。显式将模型 `自动` 与思考强度同时指定会被拒绝。测试后豆包停留在新的默认选择 `DeepSeek V4.1 Flash / 高`。
18. **`list_models` / 屏外选模型不再闪前台（2026-12-22 实测）**：原实现每翻一页调用 UIA `ScrollPattern.SetScrollPercent` 并在约 15ms 后归还焦点，一页一次可见激活，所以获取完整模型列表时会闪多次。修改后：① `list_models` 直接读 RawView 的完整虚拟菜单（屏外 MenuItem 也在树里），不再调用任何滚动接口；返回 `menu_scroll_pages_scanned:0`、`menu_items_scanned:20`。② 选择屏外模型改用单次 `ScrollItemPattern.ScrollIntoView(item.id)`，实测返回 `foreground_before=67614`、`foreground_after=67614`、`foreground_restored=false`，随后后台点击。③ 高频（约 10ms 间隔）采样 `GetForegroundWindow` 与 `GetCursorPos` 覆盖一次完整 MCP `list_models` 调用：`state/focus-sampler.log` 只有初始 `fg=67614 name=DeepSeek Harness cursor=1041,705`，无任何变化。④ 再采样覆盖从当前 `DeepSeek V4.1 Flash / 高` 选到屏外 `MiniMax M4 / 高`、再恢复默认的全过程：`state/focus-sampler2.log` 同样无前台/光标变化；两次返回的选择器分别是 `MiniMax M4 高`、`DeepSeek V4.1 Flash 高`。新增回归测试 `listModels reads offscreen menu items from one snapshot without scrolling or foreground UIA`，若调用滚动会直接失败。

19. **右上角“豆包任务”会话活动框实测（2026-12-22）**：`set_bundle` 重载后 `cordis_inspect` 的 `Slots.listSubTree` 显示 `conversation.session.panel.activity.icon` 新增 `doubao-tasks` 占用者且 `active: true`。通过 `delegate_task` 提交 job `dbj_42c56de8dbd24edc`（默认 `DeepSeek V4.1 Flash / 高`）运行期间，Host 同源路由 `GET /__dsh_doubao_bridge/activity` 返回 200 并包含该会话的 running 行；DSH 窗口可访问性树中，会话面板切换按钮的名称由 `自动电脑操作 1` 变为 **`豆包任务，自动电脑操作 1`**。当时本次 UI 验证的 CUA 本身也是活动源，按 DSH 原生多活动规则框内合并显示各图标，完整标题进入可访问名称；若只有豆包任务一个活动源则直接显示气泡图标 + `豆包任务`。任务完成回传后 `豆包任务` 从头部运行态名称中消失。独立核验 `ui-badge-proof.txt` 为 `UI_BADGE_OK` / `TASK=豆包任务` / `STATUS=DELIVERED`。
20. **任务列表升级为原生子智能体样式并实测（2026-12-22）**：Host 活动路由改为同时返回当前会话的在途行与已完成/失败历史（最多30条，在途优先），`status` 映射为原生 `running`/`done`/`failed`；Client 将 `text` 改为由 `summarizeTaskTitle()` 派生的任务主题（不再重复工作区名），`time` 在运行态取发送时间、结束后取 Host `deliveredAt`，并填充与原生子智能体一致的 `details`（标题、`运行中/已完成/失败 · 豆包`、工作区/模型/强度/耗时/失败摘要）。重载 Host 后路由即时返回当前会话 16 条历史，均为 `status:"done"`，标题如 `豆包任务状态框验收`、`默认模型路由验收`、`并行任务 LONG-2`；原始完整 prompt/结果未出现在响应中。通过 CUA 打开原生 Session 面板（不新增自定义 UI）：可访问性树出现 `Group "豆包任务"`、`共 16 项` 与自动折叠的 `展开（豆包任务）`；点击展开后每一行均为原生 `ListItem` + 状态 `Image "已完成 · 豆包"` + 标题 + `5分钟前`/`21分钟前` 等相对时间；截图确认与原生后台任务相同的绿色对勾圆形状态图标、字体、间距和对齐。随后真实提交 job `dbj_34fc1c9503e23423`（默认 DeepSeek Flash / 高），route 第一行立即变为 `status:"running", title:"原生列表运行态验收"`，面板第一行显示 `ListItem "原生列表运行态验收4秒"`、`Image "运行中 · 豆包"` 和 `原生列表运行态验收`/`6秒`（截图见原生旋转运行图标）；完成回调后该行变为 `Image "已完成 · 豆包"`、`ListItem "原生列表运行态验收刚刚"`，总数由16→17，顶部运行态徽标消失，历史保留。独立读盘 `native-list-proof.txt` 为 `NATIVE_LIST_OK` / `DOUBAO_ACTIVITY_RUNNING`。新增/更新的测试覆盖：标题摘要与去前缀/去重复/截断、Host 活动/完成/失败历史与隐私过滤、Client running/done/failed 字段、时间与 hover details、失败清空、取消订阅停轮询；`npm test` 26 项全部通过。

原始证据可从 `state/jobs.json`、`state/host-audit.log`、`state/host-delivered.json`、`state/focus-sampler.log`、`state/focus-sampler2.log`、`examples\acceptance-workspace\result.txt`、`callback-proof.txt`、`model-config-proof.txt`、`quiet-proof.txt`、`minimax-proof.txt`、`steer-proof.txt`、`default-model-proof.txt`、`parallel-long-1.md` 至 `parallel-long-4.md`、`ui-badge-proof.txt`、`ui-badge-squares.txt`、`native-list-proof.txt`、`.dsh-bridge\` 与 `examples/demo-workspace/bridge-e2e.txt` 复核。`npm test` 的 24 个纯逻辑/驱动单元测试和 2 个真实回环 HTTP→`agent.steer` 去重与四路并发测试共 26 个全部通过。
