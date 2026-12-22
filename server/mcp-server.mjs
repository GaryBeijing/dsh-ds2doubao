#!/usr/bin/env node
// MCP stdio server for the local Doubao desktop app sub-agent bridge.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { DoubaoDriver } from './doubao.mjs'

const VERSION = '0.1.0'
const driver = new DoubaoDriver()

const instructions = [
  '豆包子智能体桥（本机 Windows 豆包桌面 App）。',
  '工作区对应豆包的“项目”：可附加一个本机工作目录、项目指令和技能。用 list_workspaces 查看已有项目；通常直接用 delegate_task 把任务发给豆包，它会自动复用已有工作区或创建新工作区并打开新对话；只有用户仅要求预先准备项目、不发送任务时才单独用 open_workspace。',
  '【工作区自动路由：用户没有主动提及工作区时，你必须自行判断，不要反问“用哪个工作区”或“要不要新建”】',
  '1) 先调用 list_workspaces 查看已有项目。若已有工作区的名称、主题或对应目录与当前任务明显相关（例如同一项目/代码库、同一资料集、续作或同一目标），直接复用该工作区原名，不要重复新建；有多个候选时选最具体、最相关的一个。不要仅仅因为某个工作区存在，就把无关的新任务塞进去污染它。',
  '2) 若没有明显匹配的已有工作区，或这是全新的独立主题/交付物、复用会混入无关项目，或用户明确要新建：自行起一个简洁、可识别、不超过 80 字符的工作区名（优先沿用用户提到的项目或主题名），并在同一次 delegate_task 调用里同时传 workspace 和本机绝对路径 working_directory。桥接会自动创建本机目录、豆包项目、附加目录、写入默认项目指令并在项目中打开新对话。路径优先用用户给出的；未给时可依据任务上下文选安全、持久、独立的绝对子目录（如当前项目所在父目录下以任务命名的新目录，或文档目录下的独立目录）；不要把磁盘根目录或无关现有项目根目录当工作目录，也不要覆盖或混入已存在的不相关目录。只有确实无法确定安全路径时才向用户简短确认。',
  '3) 用户明确指定的 workspace 或 working_directory 是硬约束，必须照用，不得自行改名或另建。对于“让豆包帮我做……”且未指定工作区的请求，由你自动完成上述选择或创建，然后直接调用 delegate_task；无需先询问用户，也无需先单独调用 open_workspace。若把一个大目标拆成多个子任务，优先让它们复用同一个合适工作区并各自开启新会话并发执行；只有独立的项目才拆到不同工作区。',
  'delegate_task 只负责提交并立即返回 job_id，不等待长任务结束。只要知道项目工作目录，桥接会为本次任务生成专属的本机回调脚本；豆包完成后会实际运行脚本，把最终报告 POST 到 DSH Host 插件启动的 127.0.0.1 随机端口，Host 用 agent.steer 把报告注入调用方会话的下一步（同一轮内即时送达；空闲时唤醒新轮），无需轮询或重复提交。',
  '支持同一豆包项目的多会话并行：每次 delegate_task 都会打开一个新的豆包项目对话并下发独立的 HTTP 回调脚本；默认并发上限 4（可配置），达到上限会明确报错。可以连续调用多个 delegate_task 委派不同子任务，不需要等前一个完成；每个任务各自返回 job_id，完成时各自以独立完成通知注入。并发任务必须使用主动回调（direct 模式），因此项目工作目录必须已知——新项目必须传 working_directory，已有项目请复用桥接记录的目录或在调用时显式传入。如果某个任务只能走界面监视兜底，则它会独占界面，期间不能再提交或切换其它任务。',
  `当前桥接并发上限为 ${driver.maxConcurrent}。若需同步查看某个任务进度，用 get_task_status（可同时查询多个）；不要用阻塞等待拖住整轮。新建工作区时必须提供本机绝对路径 working_directory，delegate_task 或 open_workspace 会创建该目录并新建豆包项目；已有项目的目录和指令不会被改动。`,
  '模型默认策略（用户未指定模型时）：无需先询问，直接让 delegate_task 走默认规则。桥接会优先选择当前可用的 DeepSeek Flash（目录中为“DeepSeek V4.1 Flash”，也接受 model="DeepSeek Flash" 别名）并把思考强度设为“高”；如果当前菜单没有可用的 DeepSeek Flash，则回退到豆包的“自动”模型，且自动模式不再设置/指定任何思考等级（只显示“自动”）。用户明确指定模型或思考强度时按其要求：先调用 list_models 查看当前可选模型、各模型可用强度与默认值，再把模型名传给 delegate_task 的 model、把强度传给 reasoning_effort（也接受 thinking_level 别名）；例如 model="豆包 2.1 Lite", reasoning_effort="高" 或 "low"/"medium"/"high"/"xhigh"/"max" 等，具体可用值随模型不同。只指定了思考强度而未指定模型时，默认优先 DeepSeek Flash + 该强度；回退“自动”时不能指定思考强度。每次选择后桥接会读取输入框旁的选择器文本核验，并在返回结果中报告实际 model/reasoning_effort。',
  '豆包可能操作工作区里的真实文件，重要写入请在收到完成通知后自行核验。豆包是独立模型，其结果不保证正确。',
].join('\n')

const server = new McpServer(
  { name: 'dsh-doubao-bridge', version: VERSION },
  { instructions },
)

const ok = data => ({
  content: [{ type: 'text', text: JSON.stringify(data) }],
  structuredContent: data,
})

const failed = error => ({
  isError: true,
  content: [{ type: 'text', text: String(error?.message || error) }],
})

const handle = fn => async args => {
  try {
    driver.ensureResumed()
    return ok(await fn(args ?? {}))
  } catch (error) {
    driver.logger('工具调用失败：' + (error?.stack || error))
    return failed(error)
  }
}

server.registerTool('list_workspaces', {
  title: '列出豆包工作区',
  description: '列出本机豆包桌面 App 中现有的项目（作为 DSH 的子智能体工作区）。当用户没有主动指定工作区时，先调用本工具：若某个已有名称/主题明显匹配当前任务，就把它作为 delegate_task 的 workspace 复用；若没有明显匹配或属于全新独立主题，则由你起一个简洁名称并传 working_directory 让 delegate_task 自动创建。不要仅因已有项目存在就硬塞无关任务。只读，不会切换或修改当前豆包界面。',
  inputSchema: {},
  outputSchema: { workspaces: z.array(z.string()) },
  annotations: { readOnlyHint: true, openWorldHint: false },
}, handle(async () => ({ workspaces: await driver.listWorkspaces() })))

server.registerTool('list_models', {
  title: '查看豆包可选模型与思考强度',
  description: '读取本机豆包桌面 App 当前项目的模型选择菜单，返回当前模型/当前思考强度、当前模型实时可用的推理强度、本环境已验证的模型能力目录，以及 default_policy（未指定模型时的默认路由：优先 DeepSeek Flash + 高思考；菜单没有可用 DeepSeek Flash 时回退“自动”，自动不设思考等级）。桥接用一次 RawView 辅助功能快照读取完整虚拟列表（包括屏外选项），全程不滚动、不激活窗口、不移动鼠标，因此不会导致豆包窗口闪到前台。只读打开并关闭菜单，不发送任务。用户要指定豆包用哪个模型或思考多深时先调用它；注意不同模型的可用强度不同。',
  inputSchema: {},
  outputSchema: {
    current_model: z.string(),
    current_reasoning_effort: z.string(),
    current_selector_text: z.string(),
    current_model_reasoning_levels: z.array(z.string()),
    advertised_models: z.array(z.string()),
    models: z.array(z.object({
      name: z.string(),
      default_reasoning_effort: z.string().nullable(),
      reasoning_levels: z.array(z.string()),
      selectable_in_current_account: z.boolean(),
      note: z.string().optional(),
      listed_in_menu: z.boolean(),
    })),
    menu_items_scanned: z.number(),
    menu_scroll_pages_scanned: z.number(),
    default_policy: z.object({
      preferred_family: z.string(),
      preferred_reasoning_effort: z.string(),
      fallback_model: z.string(),
      current_default_model: z.string(),
      current_default_reasoning_effort: z.string().nullable(),
      fallback_active: z.boolean(),
      note: z.string(),
    }),
    note: z.string(),
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
}, handle(async () => await driver.listModels()))

server.registerTool('open_workspace', {
  title: '创建或打开豆包工作区',
  description: '确保豆包中存在名为 name 的项目工作区并打开它的一个新对话。若不存在：创建本机目录（working_directory 必填、绝对路径）、新建豆包项目、附加该目录、写入项目指令（instructions 可省略，默认要求豆包作为 DSH 子智能体实际执行）。若已存在：直接打开其新对话，不改动既有目录/指令。只有在用户仅要求预先准备工作区、不发送任务时才需要调用；委派任务时 delegate_task 自己会完成“查找已有/自动新建 + 新对话 + 发送”，不必先调用本工具。此工具不发送任务。',
  inputSchema: {
    name: z.string().min(1).max(80).describe('豆包项目/工作区名称'),
    working_directory: z.string().min(1).max(1000).optional().describe('首次创建时的本机绝对路径；已存在的项目忽略此参数。目录不存在时会自动创建。'),
    instructions: z.string().min(1).max(6000).optional().describe('仅创建新项目时使用的项目指令；省略时使用内置的子智能体指令。'),
  },
  outputSchema: {
    workspace: z.string(),
    created: z.boolean(),
    working_directory: z.string().nullable(),
    conversation_opened: z.boolean(),
    note: z.string(),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}, handle(args => driver.openWorkspace({
  name: args.name,
  workingDirectory: args.working_directory,
  instructions: args.instructions,
})))

server.registerTool('delegate_task', {
  title: '委派任务给豆包子智能体',
  description: '让本机豆包桌面 App 作为 DSH 的子智能体实际执行任务，支持同一项目内多对话并行（默认最多 4 个，可用 active_jobs/max_concurrency 查看占用）。【工作区自动判断】用户未明确指定工作区时：先调用 list_workspaces；有明显相关的已有工作区就直接传其原名复用；没有则自行起简洁明确的新名称并同时传本机绝对路径 working_directory，本工具会自动创建本机目录、豆包项目并附加目录，然后打开项目内新对话，不改动其它对话。无需为“用哪个工作区/要不要新建”打断用户；用户明确指定的名称/路径必须遵守。【默认模型】省略 model 且未指定强度时自动优先 DeepSeek Flash + 思考强度“高”（DeepSeek V4.1 Flash，也接受 DeepSeek Flash 别名）；若当前菜单没有可用的 DeepSeek Flash，则回退“自动”，自动模式不设任何思考等级。用户明确指定的 model / reasoning_effort 优先照用；可用 model 指定豆包清单中的模型，用 reasoning_effort（别名 thinking_level）指定思考/推理强度，可用档位取决于模型。桥接会在发送前通过界面实际选择并核验模型与强度。每次调用生成独立 job_id 和工作目录下 .dsh-bridge/<job_id>/ 的一次性回调脚本；豆包完成后主动 POST 最终报告，Host 按 job_id 独立注入。并行任务必须使用 direct 回调模式（工作目录已知即可）；只有单个任务且无法 direct 时才走界面监视兜底。达到并发上限会返回明确错误，可等待任一完成通知后重试。无需轮询或重复提交。',
  inputSchema: {
    workspace: z.string().min(1).max(80).describe('豆包项目/工作区名称。用户明确指定时照用；未指定时由你自动路由：明显相关的已有工作区（先查 list_workspaces）填其原名复用，否则自行起简洁、可识别的新名称，并同时传 working_directory 让本工具自动创建。'),
    prompt: z.string().min(1).max(16000).describe('交给豆包独立完成的具体任务。写清目标、约束和验收标准。桥接会自动附加角色与回报格式。'),
    working_directory: z.string().min(1).max(1000).optional().describe('本机绝对路径。新建工作区时必填：本工具会自动创建该目录并把它附加为豆包项目工作目录，同时用于主动回调。已有工作区时不会改绑项目目录，只用于定位 .dsh-bridge 回调 outbox；用户明确给出的路径必须照用。用户未给路径且需新建时，由你选一个安全、持久、独立的绝对子目录（不要用磁盘根目录或无关现有项目根目录），不要仅为获取路径反问用户。'),
    instructions: z.string().min(1).max(6000).optional().describe('仅创建工作区时使用的项目指令，省略则使用内置子智能体指令。'),
    model: z.string().min(1).max(80).optional().describe('豆包子智能体使用的模型名称，如“豆包 2.1 Lite”“豆包 2.2 Turbo”“DeepSeek Flash”“DeepSeek V4.1 Flash”“Kimi K3.1 Pro”“Qwen 4 Max”“GLM 5.4”或别名；先调用 list_models 查看完整可选列表。省略时走默认策略：优先 DeepSeek Flash + 高思考；没有可用 DeepSeek Flash 则回退“自动”（不设思考等级）。用户明确指定的模型必须照用。'),
    reasoning_effort: z.string().min(1).max(20).optional().describe('思考/推理强度。中文：自动、低、中、高、极高、最高；英文别名：auto、low、medium、high、xhigh、max。可用档位取决于所选模型。同时省略 model 和强度时默认 DeepSeek Flash + 高；只省略强度但指定了模型时采用该模型默认/当前档位；模型为“自动”时没有可单独指定的思考等级，不要传强度。'),
    thinking_level: z.string().min(1).max(20).optional().describe('reasoning_effort 的中文别名“思考强度”，可替代 reasoning_effort；两者同时传时必须一致。'),
  },
  outputSchema: {
    job_id: z.string(),
    status: z.string(),
    workspace: z.string(),
    working_directory: z.string().nullable(),
    created_workspace: z.boolean(),
    sent_at: z.string(),
    model: z.string(),
    reasoning_effort: z.string(),
    callback_mode: z.string(),
    callback_script: z.string().nullable(),
    active_jobs: z.number(),
    max_concurrency: z.number(),
    completion_marker: z.string(),
    notification: z.string(),
  },
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
}, handle(args => driver.delegateTask({
  workspace: args.workspace,
  prompt: args.prompt,
  workingDirectory: args.working_directory,
  instructions: args.instructions,
  model: args.model,
  reasoningEffort: args.reasoning_effort,
  thinkingLevel: args.thinking_level,
})))

server.registerTool('get_task_status', {
  title: '查询豆包子任务状态',
  description: '按 job_id 查询由 delegate_task 提交的任务。返回 running / completed / timed_out / failed、豆包最终报告（完成后）、是否已通知并唤醒 DSH。只读；可在等待通知期间复核，不要用它高频轮询。',
  inputSchema: {
    job_id: z.string().regex(/^dbj_[a-z0-9]+$/).describe('delegate_task 返回的任务 ID'),
  },
  outputSchema: {
    job_id: z.string(),
    status: z.string(),
    workspace: z.string(),
    working_directory: z.string().nullable(),
    created_at: z.string(),
    updated_at: z.string(),
    sent_at: z.string().nullable(),
    completed_at: z.string().nullable(),
    model: z.string().nullable(),
    reasoning_effort: z.string().nullable(),
    result: z.string().nullable(),
    error: z.string().nullable(),
    callback_mode: z.string(),
    notification_state: z.string(),
    notification_error: z.string().nullable(),
    notified: z.boolean(),
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
}, handle(args => driver.getTaskStatus(args.job_id)))

await server.connect(new StdioServerTransport())
process.stderr.write(`[doubao-mcp] ready v${VERSION}; stateDir=${driver.stateDir}\n`)

process.stdin.on('end', () => {
  try { driver.ui.close() } catch {}
  process.exit(0)
})
process.on('SIGINT', () => process.exit(0))
process.on('SIGTERM', () => process.exit(0))
