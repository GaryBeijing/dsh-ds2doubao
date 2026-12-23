#!/usr/bin/env node
// MCP stdio server for the local Doubao desktop app sub-agent bridge.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { DoubaoDriver } from './doubao.mjs'

const VERSION = '0.1.1'
const driver = new DoubaoDriver()

const instructions = [
  '豆包子智能体桥：把本机 Windows 豆包桌面 App 当作 DSH 子智能体，异步执行任务并把最终报告注入本会话。',
  '',
  '【先加载工具】本服务器工具按需加载：先用 mcp__doubao__load_tools 加载所需工具，通常只需 mcp__doubao__delegate_task。子智能体和恢复后的会话不继承已加载工具，需要时重新加载。',
  '',
  '【委派】直接调用 delegate_task（workspace 或 working_directory、prompt；可指定 model/reasoning_effort）。不要反问用哪个工作区：',
  '- 用户指定 workspace 或目录就照用。只给目录时可直接传 working_directory；若它已对应某个豆包工作区，可省略 workspace 自动复用。',
  '- 全新项目必须自行起简洁明确的 workspace 名（≤80 字符），并同时传安全、持久的绝对路径 working_directory；桥接会创建目录、豆包项目与新对话。优先用户给出的路径；否则选当前项目内/同级的独立子目录，不要用磁盘根或无关项目根。',
  `- 仅在用户要查看/挑选已有项目，或不确定该复用哪个工作区时调用 list_workspaces。当前上限 ${driver.maxConcurrent} 个在途任务；同项目可每任务开一个新对话并行执行，独立任务可一次连续提交。`,
  '- 模型默认 DeepSeek V4.1 Flash + 高，无需先问或预查。无可用 Flash 时桥接自动回退“自动”且不设思考强度。用户明确指定时直接传 model/reasoning_effort（或 thinking_level），必须照用；仅当用户询问可选模型/档位或选择失败时才调用 list_models。',
  '- 只有用户只要预先准备项目、暂不执行任务时才调用 open_workspace。',
  '',
  '【结果与等待】delegate_task 立即返回 job_id；完成后桥接会自动把报告注入本会话（运行中在下一步送达，空闲时唤醒），无需轮询或重复提交。本轮还有独立工作就继续做；只剩等待时请直接结束本轮，等完成通知唤醒，**不要用 sleep 或循环调用 get_task_status**。只有必须在同一轮阻塞拿结果时才调用一次 wait_task（默认等 120 秒、最多 180 秒）；一次等不到不要循环重试。默认不重复返回已投递报告的正文。重要写入/改动仍需以实际文件为准独立核验；豆包是独立模型，结果不保证正确。',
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
  description: '列出豆包已有项目/工作区名称。\n仅当用户要查看或挑选现有项目、或不确定该复用哪个工作区时才调用；已有明确 workspace，或 working_directory 可自动匹配时不必预调用。只读，不切换界面。',
  inputSchema: {},
  outputSchema: { workspaces: z.array(z.string()) },
  annotations: { readOnlyHint: true, openWorldHint: false },
}, handle(async () => ({ workspaces: await driver.listWorkspaces() })))

server.registerTool('list_models', {
  title: '查看豆包可选模型与思考强度',
  description: '查看豆包可选模型、当前选择与思考强度档位。\n仅在用户询问可用模型/档位，或模型选择失败需要排查时调用；指定模型/强度可直接传给 delegate_task，无需预调用。只读，不发送任务、不切前台。',
  inputSchema: {},
  outputSchema: {
    current_model: z.string(),
    current_reasoning_effort: z.string(),
    current_selector_text: z.string(),
    current_model_reasoning_levels: z.array(z.string()),
    models: z.array(z.object({
      name: z.string(),
      default_reasoning_effort: z.string().nullable(),
      reasoning_levels: z.array(z.string()),
      selectable_in_current_account: z.boolean(),
      note: z.string().optional(),
      listed_in_menu: z.boolean(),
    })),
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
  description: '预先创建或打开豆包项目工作区，不发送任务。\n仅在用户要求先准备项目、暂不委派任务时使用；delegate_task 自己会创建/打开工作区，无需先调用。已有项目不改目录与指令。',
  inputSchema: {
    name: z.string().min(1).max(80).describe('豆包项目/工作区名称'),
    working_directory: z.string().min(1).max(1000).optional().describe('首次创建时的本机绝对路径；已存在项目忽略此参数。目录不存在时会自动创建。'),
    instructions: z.string().min(1).max(6000).optional().describe('仅创建新项目时的项目指令；省略用内置子智能体指令，通常无需传。'),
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
  description: '把任务委派给本机豆包桌面子智能体并立即返回 job_id；完成后自动回传报告。\n支持同一项目多对话并行（默认 4 个）。workspace 可省略：working_directory 命中已记录工作区时自动复用；全新项目仍需自行起简洁的 workspace 名并同时传安全绝对路径 working_directory。用户指定的名称/目录必须照用。\nmodel/reasoning_effort 省略时默认 DeepSeek V4.1 Flash + 高；无可用 Flash 自动回退“自动”。用户明确指定时直接传，无需预查模型列表。\n提交后无需轮询或重复提交：运行中会在下一步收到完成通知，空闲时唤醒本会话。若只剩等待请直接结束本轮，不要 sleep/循环查询；必须在同轮等结果时只用一次 wait_task。',
  inputSchema: {
    workspace: z.string().min(1).max(80).optional().describe('豆包项目/工作区名称。用户指定时照用；若 working_directory 已记录到某个工作区可省略并自动复用；新项目必须自行起简洁明确的名称（≤80 字符）并同时传 working_directory。'),
    prompt: z.string().min(1).max(16000).describe('交给豆包独立完成的具体任务，只写本任务特有的目标、对象与验收标准（1–5 句）。角色、工作目录、执行与回写要求由桥接自动拼接，不要复述固定格式或回报协议；依据已有文档时用路径引用而非粘贴全文。'),
    working_directory: z.string().min(1).max(1000).optional().describe('本机绝对路径，用于匹配/创建豆包项目与回写报告。只给目录且已记录时自动复用其工作区；新项目首次必须提供安全、持久、独立的目录（不要磁盘根或无关项目根），可由桥接创建。用户给出的路径必须照用。'),
    instructions: z.string().min(1).max(6000).optional().describe('仅创建新工作区时使用的项目指令；省略用内置子智能体指令，通常无需传。'),
    model: z.string().min(1).max(80).optional().describe('豆包模型名或别名（如“DeepSeek V4.1 Flash”“Kimi K3.1 Pro”“Qwen 4 Max”）。省略时默认 DeepSeek V4.1 Flash + 高；无可用 Flash 自动回退“自动”。用户明确指定时照用，可直接传而无需先调 list_models。'),
    reasoning_effort: z.string().min(1).max(20).optional().describe('思考强度：自动、低、中、高、极高、最高（或 auto/low/medium/high/xhigh/max）。省略时随默认策略（Flash 用“高”）或指定模型的默认档位；模型为“自动”时不要传强度。'),
    thinking_level: z.string().min(1).max(20).optional().describe('reasoning_effort 的中文别名；两者同传须一致，通常只传 reasoning_effort。'),
  },
  outputSchema: {
    job_id: z.string(),
    status: z.string(),
    workspace: z.string(),
    working_directory: z.string().nullable(),
    created_workspace: z.boolean(),
    model: z.string(),
    reasoning_effort: z.string(),
    callback_mode: z.string(),
    active_jobs: z.number(),
    max_concurrency: z.number(),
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

const taskStatusOutputSchema = {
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
  result_chars: z.number().nullable(),
  result_available: z.boolean(),
  report_path: z.string().nullable(),
  error: z.string().nullable(),
  callback_mode: z.string(),
  notification_state: z.string(),
  notification_error: z.string().nullable(),
  notified: z.boolean(),
}

server.registerTool('get_task_status', {
  title: '查询豆包子任务状态',
  description: '按 job_id 查询豆包任务状态快照与是否已注入报告。\n只读，不是等待工具；不要轮询或循环查询。需要同轮阻塞等待请用 wait_task。已投递任务默认不重复返回报告正文（返回 result_chars 和 report_path）；确需重读时传 include_result=true。',
  inputSchema: {
    job_id: z.string().regex(/^dbj_[a-z0-9]+$/).describe('delegate_task 返回的任务 ID'),
    include_result: z.boolean().optional().describe('是否返回完整报告正文，默认 false。报告已注入时仅需正文才传 true。'),
  },
  outputSchema: taskStatusOutputSchema,
  annotations: { readOnlyHint: true, openWorldHint: false },
}, handle(args => driver.getTaskStatus(args.job_id, { includeResult: args.include_result === true })))

server.registerTool('wait_task', {
  title: '等待豆包子任务完成（单次阻塞等待）',
  description: '在 MCP 服务端等待 job_id 结束或 timeout_ms 到期，只调用一次、不循环轮询。\n仅当必须在同一轮拿到结果时使用一次；通常 delegate_task 后若没有独立工作，应直接结束本轮，让完成通知自动唤醒，不要 sleep 或循环查询。只是等待状态，不取消、不修改任务；已注入报告的正文默认不重复返回，成功通知仍会由 Host 在下一步送达。',
  inputSchema: {
    job_id: z.string().regex(/^dbj_[a-z0-9]+$/).describe('delegate_task 返回的任务 ID'),
    timeout_ms: z.number().int().min(1000).max(180000).optional().describe('最多阻塞等待的毫秒数，默认 120000、最大 180000（小于工具调用超时）。到期返回 running，不要循环重试。'),
    include_result: z.boolean().optional().describe('是否返回完整报告正文，默认 false；通知已包含正文时无需传。'),
  },
  outputSchema: {
    ...taskStatusOutputSchema,
    waited_ms: z.number(),
    wait_timed_out: z.boolean(),
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
}, handle(args => driver.waitForTask(args.job_id, {
  timeoutMs: args.timeout_ms,
  includeResult: args.include_result === true,
})))

await server.connect(new StdioServerTransport())
process.stderr.write(`[doubao-mcp] ready v${VERSION}; stateDir=${driver.stateDir}\n`)

process.stdin.on('end', () => {
  try { driver.ui.close() } catch {}
  process.exit(0)
})
process.on('SIGINT', () => process.exit(0))
process.on('SIGTERM', () => process.exit(0))
