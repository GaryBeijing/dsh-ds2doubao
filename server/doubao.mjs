// Domain layer for the Doubao MCP bridge. It maps the bridge's workspace and
// sub-agent operations onto the Doubao desktop app's Chinese UI using UIA.
import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { DoubaoUi } from './uia.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
export const DEFAULT_STATE_DIR = path.resolve(here, '..', 'state')
export const PROJECT_SUFFIX = ' 项目主页 新对话 更多'
export const DEFAULT_PROJECT_INSTRUCTIONS =
  '你是 DeepSeek Harness（DSH）主智能体委派的子智能体。请在当前项目的本地工作目录中完成用户交给你的任务；先理解目标，必要时读取项目文件，使用可用工具实际执行，完成后给出简洁、真实的结果报告。'

// Capability catalog observed from the live Doubao desktop model selector in
// this environment (2026-12-20). The UI is the authority: selection is always
// verified against the composer after each click. Pro opens a paid
// subscription page on the current free account, so it is intentionally not
// offered as a usable model here.
export const MODEL_CAPABILITIES = [
  {
    name: '豆包 2.1 Lite',
    aliases: ['doubao-2.1-lite', 'doubao2.1lite', '豆包2.1lite'],
    default_reasoning_effort: '自动',
    reasoning_levels: ['自动', '低', '中', '高'],
    selectable_in_current_account: true,
  },
  {
    name: '豆包 2.2 Turbo',
    aliases: ['doubao-2.2-turbo', 'doubao2.2turbo', '豆包2.2turbo'],
    default_reasoning_effort: '高',
    reasoning_levels: ['低', '中', '高'],
    selectable_in_current_account: true,
  },
  {
    name: 'DeepSeek V4.1 Flash',
    aliases: ['deepseek-v4.1-flash', 'deepseekv4.1flash', 'ds-v4.1-flash', 'deepseek-flash', 'deepseek flash', 'deepseekflash'],
    default_reasoning_effort: '高',
    reasoning_levels: ['低', '中', '高', '极高', '最高'],
    selectable_in_current_account: true,
  },
  {
    name: '豆包 2.1 Pro',
    aliases: ['doubao-2.1-pro', 'doubao2.1pro'],
    default_reasoning_effort: null,
    reasoning_levels: [],
    selectable_in_current_account: false,
    note: '当前免费体验账号选择它会打开“豆包订阅”页面，未作为可用模型开放。',
  },
  {
    name: 'Kimi K3.1 Pro 高速',
    aliases: ['kimi-k3.1-pro-高速', 'kimik3.1pro高速'],
    default_reasoning_effort: '高',
    reasoning_levels: ['低', '中', '高', '极高', '最高'],
    selectable_in_current_account: true,
  },
  {
    name: 'Kimi K3.1 Pro',
    aliases: ['kimi-k3.1-pro', 'kimik3.1pro'],
    default_reasoning_effort: '高',
    reasoning_levels: ['低', '中', '高', '极高', '最高'],
    selectable_in_current_account: true,
  },
  {
    name: 'Kimi K3.2 Flash',
    aliases: ['kimi-k3.2-flash', 'kimik3.2flash', 'kimi k3.2 flash'],
    default_reasoning_effort: '高',
    reasoning_levels: ['低', '高', '最高'],
    selectable_in_current_account: true,
  },
  {
    name: 'Qwen 4 Max',
    aliases: ['qwen-4-max', 'qwen4max'],
    default_reasoning_effort: '高',
    reasoning_levels: ['低', '高', '极高'],
    selectable_in_current_account: true,
  },
  {
    name: 'GLM 5.4',
    aliases: ['glm-5.4', 'glm5.4'],
    default_reasoning_effort: '高',
    reasoning_levels: ['低', '高', '最高'],
    selectable_in_current_account: true,
  },
  {
    name: 'DeepSeek V4 Pro',
    aliases: ['deepseek-v4-pro', 'deepseekv4pro', 'ds-v4-pro'],
    default_reasoning_effort: '高',
    reasoning_levels: ['低', '中', '高', '极高', '最高'],
    selectable_in_current_account: true,
  },
  {
    name: 'Kimi K3',
    aliases: ['kimi-k3', 'kimik3'],
    default_reasoning_effort: '高',
    reasoning_levels: ['低', '中', '高', '极高', '最高'],
    selectable_in_current_account: true,
  },
  {
    name: 'GLM 5.3',
    aliases: ['glm-5.3', 'glm5.3'],
    default_reasoning_effort: '高',
    reasoning_levels: ['低', '高', '最高'],
    selectable_in_current_account: true,
  },
  {
    name: 'GLM 5.3 Flash',
    aliases: ['glm-5.3-flash', 'glm5.3flash'],
    default_reasoning_effort: '高',
    reasoning_levels: ['低', '高', '最高'],
    selectable_in_current_account: true,
  },
  {
    name: 'Qwen 3.8 Max',
    aliases: ['qwen-3.8-max', 'qwen3.8max'],
    default_reasoning_effort: '高',
    reasoning_levels: ['低', '高', '极高'],
    selectable_in_current_account: true,
  },
  {
    name: 'Qwen 3.8 Flash',
    aliases: ['qwen-3.8-flash', 'qwen3.8flash'],
    default_reasoning_effort: '高',
    reasoning_levels: ['低', '高', '极高'],
    selectable_in_current_account: true,
  },
  {
    name: 'MiniMax M4',
    aliases: ['minimax-m4', 'minimaxm4', 'minimax m4', 'MiniMax-M4'],
    default_reasoning_effort: '高',
    reasoning_levels: ['低', '中', '高', '极高', '最高'],
    selectable_in_current_account: true,
  },
  {
    name: 'MiniMax M4 高速',
    aliases: ['minimax-m4-高速', 'minimax-m4-fast', 'minimaxm4高速', 'minimaxm4fast'],
    default_reasoning_effort: '高',
    reasoning_levels: ['低', '中', '高', '极高', '最高'],
    selectable_in_current_account: true,
  },
  {
    name: 'MiMo V2.6 Pro',
    aliases: ['mimo-v2.6-pro', 'mimov2.6pro'],
    default_reasoning_effort: '高',
    reasoning_levels: ['低', '中', '高'],
    selectable_in_current_account: true,
  },
  {
    name: 'MiMo V2.6 Flash',
    aliases: ['mimo-v2.6-flash', 'mimov2.6flash'],
    default_reasoning_effort: '高',
    reasoning_levels: ['低', '中', '高'],
    selectable_in_current_account: true,
  },
  {
    name: 'Step 5',
    aliases: ['step-5', 'step5'],
    default_reasoning_effort: '高',
    reasoning_levels: ['低', '中', '高', '极高', '最高'],
    selectable_in_current_account: true,
  },
  {
    name: '自动',
    aliases: ['auto', 'auto_model', '自动选择', '豆包自动'],
    default_reasoning_effort: '自动',
    reasoning_levels: ['自动', '低', '中', '高'],
    selectable_in_current_account: true,
  },
]

export function normalizeModelKey(value) {
  return String(value ?? '').trim().toLowerCase().replace(/[\s_-]+/g, '')
}

export function resolveModelCapability(input) {
  const wanted = normalizeModelKey(input)
  if (!wanted) return null
  const entry = MODEL_CAPABILITIES.find(m =>
    normalizeModelKey(m.name) === wanted || (m.aliases || []).some(alias => normalizeModelKey(alias) === wanted))
  if (!entry) {
    throw new Error(`未知豆包模型「${input}」。请先调用 mcp__doubao__list_models 查看当前可选模型及思考强度。`)
  }
  if (!entry.selectable_in_current_account) {
    throw new Error(`模型「${entry.name}」当前不可选：${entry.note || '当前豆包账号或套餐不支持。'}`)
  }
  return entry
}

// Default routing when the caller did not choose a model: use a DeepSeek
// Flash-family model with high reasoning when the account offers one;
// otherwise fall back to Doubao's own "自动" mode. In auto mode no explicit
// reasoning level is requested (the UI selector is simply "自动").
export const DEFAULT_MODEL_POLICY = Object.freeze({
  preferred_family: 'DeepSeek Flash',
  preferred_reasoning_effort: '高',
  fallback_model: '自动',
})

export function selectDefaultModelPreference({ availableModels = null } = {}) {
  const flash = MODEL_CAPABILITIES.find(m => m.selectable_in_current_account &&
    /deepseek/i.test(m.name) && /flash/i.test(m.name))
  const available = !Array.isArray(availableModels) || availableModels.some(label => {
    const key = normalizeModelKey(label)
    return key.includes('deepseek') && key.includes('flash')
  })
  if (flash && available) {
    return { model: flash.name, reasoning_effort: DEFAULT_MODEL_POLICY.preferred_reasoning_effort, fallback: false }
  }
  return { model: DEFAULT_MODEL_POLICY.fallback_model, reasoning_effort: null, fallback: true }
}

const REASONING_ALIASES = new Map([
  ['auto', '自动'], ['automatic', '自动'], ['自动', '自动'],
  ['low', '低'], ['低', '低'],
  ['medium', '中'], ['mid', '中'], ['中', '中'],
  ['high', '高'], ['高', '高'],
  ['xhigh', '极高'], ['veryhigh', '极高'], ['extrahigh', '极高'], ['极高', '极高'], ['超高', '极高'],
  ['max', '最高'], ['maximum', '最高'], ['highest', '最高'], ['最高', '最高'],
])

export function normalizeReasoningInput(input) {
  if (input === undefined || input === null || String(input).trim() === '') return null
  const key = String(input).trim().toLowerCase().replace(/[\s_-]+/g, '')
  const value = REASONING_ALIASES.get(key)
  if (!value) throw new Error(`未知思考/推理强度「${input}」。可用值：自动、低、中、高、极高、最高（或 auto/low/medium/high/xhigh/max；具体取决于所选模型）。`)
  return value
}

export function parseModelButtonName(name) {
  const raw = String(name ?? '').trim()
  if (!raw) return null
  if (raw === '自动') return { model: '自动', reasoning_effort: '自动', raw }
  for (const suffix of ['极高', '最高', '自动', '低', '中', '高']) {
    if (raw.endsWith(` ${suffix}`)) {
      return { model: raw.slice(0, -(suffix.length + 1)).trim(), reasoning_effort: suffix, raw }
    }
  }
  return { model: raw, reasoning_effort: null, raw }
}

// The static catalog is only a routing aid; Doubao can add models at any time.
// Recognise a selector button by its own label so an unknown current model
// (for example a newly released one) does not block opening a new chat.
function looksLikeModelButton(name, parsed) {
  if (MODEL_CAPABILITIES.some(m => normalizeModelKey(m.name) === normalizeModelKey(parsed.model))) return true
  const label = String(name || '').trim()
  if (/^(?:发送|停止|停止生成|新对话|项目主页|更多|本地电脑|技能|全部允许|设置|收起|展开)$/.test(label)) return false
  if (/(?:^|\s)(?:自动|低|中|高|极高|最高|low|medium|high|xhigh|max)$/i.test(label)) return true
  if (/(?:DeepSeek|Kimi|Qwen|GLM|MiniMax|MiMo|Step|豆包|Claude|GPT|Gemini|Grok|文心|通义|智谱)/i.test(label)) return true
  return /(?:^|\s)(?:Flash|Pro|Max|Ultra|Turbo|Lite|Mini|Plus|Air|Reasoner|v?\d+(?:\.\d+)+)(?:\s|$)/i.test(label)
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const nowIso = () => new Date().toISOString()

export function markersFor(jobId) {
  return {
    begin: `[[DSH_RESULT_BEGIN:${jobId}]]`,
    end: `[[DSH_TASK_DONE:${jobId}]]`,
  }
}

export function buildSubagentPrompt(task, jobId, workspace, workingDirectory, callback = null) {
  const markers = markersFor(jobId)
  const directoryLine = workingDirectory ? `\n本地工作目录：${workingDirectory}` : ''
  const lines = [
    '你是 DeepSeek Harness（DSH）主智能体委派的豆包子智能体。请在豆包桌面 App 当前项目中独立完成以下任务。',
    '',
    '项目工作区：' + workspace + directoryLine,
    '',
    '【任务】',
    String(task).trim(),
    '',
    '【完成与回执】',
    '1. 请实际完成上述任务，不要只给计划或示例。需要读写文件或运行代码时，使用豆包桌面 App 的本地工具，在当前项目工作区内操作。',
  ]
  if (callback?.reportPath) {
    lines.push(
      '2. 全部工作完成后，将最终结果报告以 UTF-8 一次性写入下面文件（路径原样使用，只写一次；内容完整后再保存；只写报告正文，不要写占位符、标记或额外说明）：',
      `\`${callback.reportPath}\``,
      '3. 写完后最终回复只需一句简短确认（如“已完成，报告已写入 report.txt”），不要复述报告全文，也不要在终端运行回调脚本。DSH 桥接会自动读取 report.txt 并回传结果。',
    )
  } else {
    lines.push(
      '2. 全部工作完成后，将最终结果报告放在下面两个标记之间；两个标记都要逐字符原样输出，各占一行，不要改写、加粗、加代码块、翻译或省略。',
      markers.begin,
      '这里替换为你的最终结果报告',
      markers.end,
      `3. ${markers.end} 只能作为最终回复的最后一行出现一次；在这之前不要输出它。`,
    )
  }
  return lines.join('\n')
}

// Only the bridge itself posts report.txt now. Keep the endpoint check strict:
// a tampered jobs.json must not be able to turn a report into an arbitrary
// outbound upload or hit anything except a job-scoped callback capability.
export function assertLoopbackCallbackEndpoint(endpoint) {
  let url
  try { url = new URL(String(endpoint || '')) } catch {}
  if (!url || url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port ||
    !/^\/callback\/[A-Za-z0-9_-]+$/.test(url.pathname) || url.search || url.hash || url.username || url.password) {
    throw new Error('回调地址无效：只允许 http://127.0.0.1:<端口>/callback/<job令牌>')
  }
  return url.href
}

// Visible textual content in document order. Markdown bullets in a Doubao
// conversation are exposed as ListItem nodes whose accessible Name aggregates
// their nested ListItems; paragraphs are Text nodes. Keep top-level list items
// and Text nodes only, so nested list content is neither lost nor duplicated.
export function visibleTextNodes(snapshot) {
  const candidates = snapshot.nodes.filter(n =>
    !n.offscreen && typeof n.name === 'string' && n.name.trim() && n.name !== '\n' &&
    (n.type === 'Text' || n.type === 'ListItem'))
  const lists = candidates.filter(n => n.type === 'ListItem')
  const isDescendant = (ancestor, node) => typeof ancestor.path === 'string' && typeof node.path === 'string' &&
    node.path.startsWith(`${ancestor.path}.`)
  return candidates.filter(n => {
    if (n.type === 'Text') return !lists.some(list => isDescendant(list, n))
    return !lists.some(list => list !== n && isDescendant(list, n))
  })
}

// The user's prompt and Doubao's answer share one accessibility text stream.
// These phrases only occur in the bridge's wrapper (the prompt echo), so a
// marker inside such a node is not evidence that Doubao has finished. The
// generated final report does not contain these instructions.
export function isPromptEchoText(text) {
  return typeof text === 'string' && (
    text.includes('主智能体委派的') ||
    text.includes('完成与回报协议') ||
    text.includes('完成与回执') ||
    text.includes('逐字符原样输出') ||
    text.includes('最终回复的最后一行出现一次') ||
    text.includes('这里替换为你的最终结果报告') ||
    text.includes('DSH 桥接会自动读取 report.txt')
  )
}

export function projectNames(nodes) {
  const names = []
  for (const n of nodes) {
    if (n.type === 'Button' && typeof n.name === 'string' && n.name.endsWith(PROJECT_SUFFIX)) {
      const name = n.name.slice(0, -PROJECT_SUFFIX.length)
      if (name && !names.includes(name)) names.push(name)
    }
  }
  return names
}

function parentPathOf(nodePath) {
  if (!nodePath) return ''
  const i = nodePath.lastIndexOf('.')
  return i >= 0 ? nodePath.slice(0, i) : nodePath
}

function isRunning(snapshot) {
  const texts = visibleTextNodes(snapshot).map(n => n.name)
  const runningText = texts.some(t => /正在思考|正在工作中|正在执行|正在生成|正在规划|正在调用|正在处理|正在分析|思考中|执行中|任务进行中/.test(t))
  const stopButton = snapshot.nodes.some(n => n.type === 'Button' && !n.offscreen && n.enabled &&
    /^(停止|停止生成|停止回答|停止任务|终止任务|中断任务|取消任务)$/.test(n.name || ''))
  return runningText || stopButton
}

function atomicWrite(file, text) {
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(tmp, text, 'utf8')
  try { fs.renameSync(tmp, file) }
  catch (error) {
    try { fs.copyFileSync(tmp, file); fs.unlinkSync(tmp) }
    catch { try { fs.unlinkSync(tmp) } catch {}; throw error }
  }
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) }
  catch { return fallback }
}

function truncate(text, max = 24000) {
  if (typeof text !== 'string') return text
  return text.length <= max ? text : `${text.slice(0, max)}\n…（内容过长，已截断）`
}

// A report is ready only after its size and mtime have stayed unchanged for a
// short window and a read confirms the same version is still on disk. This lets
// Doubao write the report just once while the bridge waits out partial writes.
export function readStableReport(file, previous = null, { now = Date.now(), stableMs = 1200 } = {}) {
  let stat
  try { stat = fs.statSync(file) } catch { return { ready: false, next: null } }
  if (!stat.isFile() || stat.size <= 0) return { ready: false, next: null }
  const signature = `${stat.size}:${stat.mtimeMs}`
  if (!previous || previous.signature !== signature) return { ready: false, next: { signature, since: now } }
  if (now - previous.since < stableMs) return { ready: false, next: previous }
  let text
  let after
  try {
    text = fs.readFileSync(file, 'utf8')
    after = fs.statSync(file)
  } catch {
    return { ready: false, next: null }
  }
  if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs) return { ready: false, next: null }
  text = text.replace(/^\uFEFF/, '')
  if (!text.trim()) return { ready: false, next: null }
  return { ready: true, text, signature, next: previous }
}

export class DoubaoDriver {
  constructor({
    stateDir = process.env.DOUBAO_BRIDGE_STATE_DIR || DEFAULT_STATE_DIR,
    pollMs = Number(process.env.DOUBAO_BRIDGE_POLL_MS || 1500),
    taskTimeoutMs = Number(process.env.DOUBAO_BRIDGE_TASK_TIMEOUT_MS || 30 * 60 * 1000),
    maxConcurrent = Number(process.env.DOUBAO_BRIDGE_MAX_CONCURRENCY || 4),
    reportStableMs = Number(process.env.DOUBAO_BRIDGE_REPORT_STABLE_MS || 1200),
    fetchImpl = (...args) => fetch(...args),
    ui = new DoubaoUi(),
    logger = (...args) => console.error('[doubao]', ...args),
  } = {}) {
    this.stateDir = path.resolve(stateDir)
    this.jobsFile = path.join(this.stateDir, 'jobs.json')
    this.workspacesFile = path.join(this.stateDir, 'workspaces.json')
    this.pollMs = Math.max(100, pollMs)
    this.taskTimeoutMs = Math.max(5000, taskTimeoutMs)
    this.maxConcurrent = Math.max(1, Math.min(32, Math.floor(Number.isFinite(maxConcurrent) ? maxConcurrent : 4)))
    this.reportStableMs = Math.max(50, Number.isFinite(reportStableMs) ? reportStableMs : 1200)
    this.fetchImpl = fetchImpl
    this.ui = ui
    this.logger = logger
    fs.mkdirSync(this.stateDir, { recursive: true })
    this.jobs = readJson(this.jobsFile, {})
    if (!this.jobs || typeof this.jobs !== 'object' || Array.isArray(this.jobs)) this.jobs = {}
    this.workspaces = readJson(this.workspacesFile, {})
    if (!this.workspaces || typeof this.workspaces !== 'object' || Array.isArray(this.workspaces)) this.workspaces = {}
    this.watches = new Set()
    this.activeJobIds = new Set()
    this.uiLock = Promise.resolve()
    this.resumed = false
  }

  saveJobs() {
    atomicWrite(this.jobsFile, JSON.stringify(this.jobs, null, 2))
  }

  saveWorkspaces() {
    atomicWrite(this.workspacesFile, JSON.stringify(this.workspaces, null, 2))
  }

  rememberedWorkspaceFor(directory) {
    if (!directory) return null
    const normalize = value => path.resolve(value).replace(/[\\/]+$/, '').toLowerCase()
    let wanted
    try { wanted = normalize(directory) } catch { return null }
    for (const [name, saved] of Object.entries(this.workspaces)) {
      if (typeof saved === 'string' && normalize(saved) === wanted) return name
    }
    for (const job of Object.values(this.jobs)) {
      if (typeof job?.working_directory === 'string' && job.workspace && normalize(job.working_directory) === wanted) return job.workspace
    }
    return null
  }

  // Serialize only the foreground-looking UI preparation steps (opening a new
  // conversation, choosing model, pasting/sending). Task execution and direct
  // callback monitoring run in parallel after each setup releases this lock.
  async withUiLock(operation) {
    const previous = this.uiLock
    let release
    this.uiLock = new Promise(resolve => { release = resolve })
    await previous
    try {
      return await operation()
    } finally {
      release()
    }
  }

  snapshot() {
    // RawView also exposes list/scroll subtrees that ControlView can hide as
    // offscreen (for example, a newly created project inserted at the top of
    // a scrolled sidebar). Offscreen nodes are filtered by the text helpers.
    return this.ui.snapshot({ rawView: true })
  }

  // Doubao does not always keep its conversation scrolled to the newest
  // answer (long reports, markdown lists, or a window left at the top). The
  // app exposes a "jump to bottom" control while older content is in view.
  // Click it through UIA before each watch poll so final markers inside the
  // newest answer are materialized in the accessibility tree.
  async snapshotAtLatest() {
    let snapshot = await this.snapshot()
    const jump = snapshot.nodes.find(n => n.aid === 'to-bottom-button' && n.enabled && !n.offscreen)
    if (jump) {
      try {
        // Background message only: the jump control stays present even at the
        // bottom, so calling foreground UIA Invoke here used to flash Doubao
        // on every watch poll.
        await this.ui.bgClick(jump.id)
        await sleep(350)
        snapshot = await this.snapshot()
      } catch (error) {
        this.logger('跳转到豆包最新内容失败，将使用当前视图：' + error.message)
      }
    }
    return snapshot
  }

  async waitUntil(label, test, { timeoutMs = 15000, intervalMs = 650 } = {}) {
    const deadline = Date.now() + timeoutMs
    let lastError
    while (Date.now() < deadline) {
      try {
        const snapshot = await this.snapshot()
        const value = test(snapshot)
        if (value) return { snapshot, value }
      } catch (error) {
        lastError = error
      }
      await sleep(intervalMs)
    }
    throw new Error(`等待豆包界面超时：${label}${lastError ? `（${lastError.message}）` : ''}`)
  }

  async listWorkspaces() {
    return await this.withUiLock(async () => {
      const snapshot = await this.snapshot()
      return projectNames(snapshot.nodes)
    })
  }

  // ---- Composer model / reasoning controls -------------------------------

  modelButtonFrom(snapshot) {
    const root = snapshot.nodes.find(n => n.type === 'Window' && !n.offscreen && Array.isArray(n.rect) && n.rect[2] > 800 && n.rect[3] > 500)
    const [rx, ry, rw, rh] = root?.rect ?? [0, 0, 1920, 1080]
    const xMin = rx + rw * 0.7
    const yMin = ry + rh * 0.76
    const candidates = snapshot.nodes.filter(n =>
      n.type === 'Button' && !n.offscreen && n.enabled && typeof n.name === 'string' && n.name.trim() &&
      Array.isArray(n.rect) && n.rect[0] >= xMin && n.rect[1] >= yMin)
    for (const np of [...candidates].reverse()) {
      const nb = snapshot.nodes.find(n => n.id === np.id)
      const parsed = parseModelButtonName(nb.name)
      if (!parsed) continue
      if (looksLikeModelButton(nb.name, parsed)) return { button: nb, selection: parsed }
    }
    return null
  }

  currentModelSelection(snapshot) {
    const found = this.modelButtonFrom(snapshot)
    if (!found) throw new Error('找不到豆包对话的模型选择器；请确认豆包当前在项目对话页且界面未改版')
    return { ...found.selection, button: found.button }
  }

  allModelItems(snapshot) {
    return snapshot.nodes.filter(n => n.type === 'MenuItem' && Array.isArray(n.rect) &&
      n.rect[2] > 400 && typeof n.name === 'string' && n.name.trim())
  }

  baseModelItems(snapshot) {
    return this.allModelItems(snapshot).filter(n => !n.offscreen)
  }

  async collectModelMenuPages(openedSnapshot) {
    // RawView exposes the complete virtualized popup list, including items
    // below the fold marked offscreen. Read all of them from one snapshot:
    // no wheel/ScrollPattern calls, so list_models never activates the window.
    const snapshot = openedSnapshot
    const names = []
    const rawLabels = []
    for (const item of this.allModelItems(snapshot)) {
      if (item.name.startsWith('推理强度')) continue
      const name = this.modelMenuName(item, snapshot)
      if (name && !names.includes(name)) names.push(name)
      if (item.name && !rawLabels.includes(item.name)) rawLabels.push(item.name)
    }
    return { snapshot, names, rawLabels, pages: 1 }
  }

  async findModelInMenu(targetName) {
    let snapshot = await this.openModelMenu()
    let item = this.allModelItems(snapshot).find(n => this.modelMenuName(n, snapshot) === targetName)
    if (!item) return { snapshot, item: null }
    if (item.offscreen) {
      // One UIA ScrollItemPattern.ScrollIntoView on the exact offscreen item.
      // Unlike repeated ScrollPattern.SetScrollPercent paging this does not
      // change the foreground window (verified before/after handle equality).
      await this.ui.scrollIntoView(item.id)
      await sleep(500)
      snapshot = await this.snapshot()
      item = this.allModelItems(snapshot).find(n => this.modelMenuName(n, snapshot) === targetName)
    }
    return { snapshot, item }
  }

  modelMenuName(item, snapshot) {
    const normalized = normalizeModelKey(item.name)
    const catalogMatch = [...MODEL_CAPABILITIES]
      .sort((a, b) => normalizeModelKey(b.name).length - normalizeModelKey(a.name).length)
      .find(m => normalized.startsWith(normalizeModelKey(m.name)))
    if (catalogMatch) return catalogMatch.name
    const child = snapshot.nodes.find(n => n.type === 'Text' && typeof n.name === 'string' && n.name.trim() &&
      typeof n.path === 'string' && n.path.startsWith(`${item.path}.`))
    if (child) return child.name.trim()
    return item.name
      .replace(/\s+(?:限时优惠\s+)?\d+(?:\.\d+)?x(?:\s+.*)?$/, '')
      .replace(/\s+\d{3,}\s+更新.*$/, '')
      .trim()
  }

  reasoningMenuInfo(snapshot) {
    whole: {
      const menu = snapshot.nodes.find(n => n.type === 'Menu' && !n.offscreen && typeof n.name === 'string' && n.name.startsWith('推理强度'))
      if (!menu) break whole
      const options = snapshot.nodes.filter(n => n.type === 'MenuItem' && !n.offscreen &&
        typeof n.path === 'string' && n.path.startsWith(`${menu.path}.`))
      return { menu, current: menu.name.replace(/^推理强度\s*/, '').trim(), choices: options }
    }
    return null
  }

  async closeModelMenus() {
    let snapshot = await this.snapshot()
    for (let i = 0; i < 4; i++) {
      const open = snapshot.nodes.some(n => !n.offscreen && (n.type === 'Menu' || n.type === 'MenuItem'))
      if (!open) break
      // Click inert header text through posted window messages. This closes
      // the popup in Chromium without moving the real pointer or activating
      // the Doubao window.
      const root = snapshot.nodes.find(n => n.type === 'Window' && !n.offscreen && n.rect?.[2] > 800 && n.rect?.[3] > 500)
      const yMax = root ? root.rect[1] + Math.min(170, root.rect[3] * 0.18) : Number.POSITIVE_INFINITY
      const neutral = snapshot.nodes.find(n => n.type === 'Text' && !n.offscreen && typeof n.name === 'string' && n.name.trim() &&
        n.rect && n.rect[1] <= yMax && n.rect[2] > 0)
      if (neutral) await this.ui.bgClick(neutral.id)
      else if (root) await this.ui.bgClickAt(Math.round(root.rect[0] + root.rect[2] * 0.5), Math.round(root.rect[1] + Math.min(90, root.rect[3] * 0.08)))
      else break
      await sleep(450)
      snapshot = await this.snapshot()
    }
    return snapshot
  }

  async openModelMenu() {
    let snapshot = await this.snapshot()
    let current
    try { current = this.currentModelSelection(snapshot) }
    catch (error) {
      snapshot = await this.closeModelMenus()
      current = this.currentModelSelection(snapshot)
    }
    await this.ui.bgClick(current.button.id)
    const { snapshot: opened } = await this.waitUntil('模型选择菜单出现', s => this.baseModelItems(s).length >= 5, { timeoutMs: 12000, intervalMs: 400 })
    return opened
  }

  async revealReasoningChoices(menuSnapshot) {
    const row = this.baseModelItems(menuSnapshot).find(n => n.name.startsWith('推理强度'))
    if (!row) throw new Error('豆包模型菜单中找不到“推理强度”选项')
    await this.ui.bgHover(row.id)
    const { snapshot } = await this.waitUntil('推理强度子菜单出现', s => this.reasoningMenuInfo(s)?.choices.length > 0, { timeoutMs: 7000, intervalMs: 300 })
    return this.reasoningMenuInfo(snapshot)
  }

  async listModels() {
    return await this.withUiLock(() => this.listModelsUnlocked())
  }

  async listModelsUnlocked() {
    let snapshot = await this.closeModelMenus()
    const current = this.currentModelSelection(snapshot)
    snapshot = await this.openModelMenu()
    const collected = await this.collectModelMenuPages(snapshot)
    const advertised = collected.names
    snapshot = collected.snapshot
    let liveReasoning = []
    try {
      const info = await this.revealReasoningChoices(snapshot)
      liveReasoning = info.choices.map(n => n.name)
    } catch (error) {
      this.logger('读取当前模型的推理强度选项失败：' + error.message)
    }
    await this.closeModelMenus()
    const defaultPreference = selectDefaultModelPreference({ availableModels: advertised })
    return {
      current_model: current.model,
      current_reasoning_effort: current.reasoning_effort,
      current_selector_text: current.raw,
      current_model_reasoning_levels: liveReasoning,
      models: MODEL_CAPABILITIES.map(({ aliases, ...entry }) => ({
        ...entry,
        listed_in_menu: advertised.includes(entry.name),
      })),
      default_policy: {
        ...DEFAULT_MODEL_POLICY,
        current_default_model: defaultPreference.model,
        current_default_reasoning_effort: defaultPreference.reasoning_effort,
        fallback_active: defaultPreference.fallback,
        note: '未指定 model 时使用 current_default_model；Flash 默认“高”，回退“自动”时不设强度。',
      },
      note: '由豆包当前菜单单次 RawView 快照读取（含屏外项），不滚动、不激活窗口；实际选择后再以输入框旁的选择器核验。',
    }
  }

  async applyModelPreferences({ model, reasoningEffort } = {}) {
    let snapshot = await this.closeModelMenus()
    let current = this.currentModelSelection(snapshot)
    const requestedModel = model === undefined || model === null || String(model).trim() === '' ? null : String(model).trim()
    let wantedEntry = requestedModel ? resolveModelCapability(requestedModel) : null
    let desiredEffort = normalizeReasoningInput(reasoningEffort)
    const usedDefaultPolicy = !wantedEntry
    if (!wantedEntry) {
      const preference = selectDefaultModelPreference()
      wantedEntry = resolveModelCapability(preference.model)
      if (preference.fallback) {
        // "自动" has no separately configurable thinking level. Never carry
        // the preferred "高" into this fallback (or invent another level).
        if (desiredEffort && desiredEffort !== '自动') {
          throw new Error('当前没有可用的 DeepSeek Flash，默认回退模型「自动」没有可单独指定的思考等级；不要为自动指定思考强度。')
        }
        desiredEffort = null
      } else {
        desiredEffort = desiredEffort || preference.reasoning_effort
      }
    }
    if (normalizeModelKey(wantedEntry.name) === normalizeModelKey('自动')) {
      if (desiredEffort && desiredEffort !== '自动') {
        throw new Error('模型「自动」没有可单独指定的思考等级；请只选择「自动」，不要同时指定思考强度。')
      }
      desiredEffort = null
    }
    if (desiredEffort && wantedEntry.reasoning_levels.length && !wantedEntry.reasoning_levels.includes(desiredEffort)) {
      throw new Error(`模型「${wantedEntry.name}」不支持思考强度「${desiredEffort}」。该模型可选：${wantedEntry.reasoning_levels.join('、')}。`)
    }
    if (normalizeModelKey(current.model) !== normalizeModelKey(wantedEntry.name)) {
      let found = await this.findModelInMenu(wantedEntry.name)
      snapshot = found.snapshot
      let item = found.item
      if (!item && usedDefaultPolicy && normalizeModelKey(wantedEntry.name) !== normalizeModelKey('自动')) {
        this.logger(`默认优选的 DeepSeek Flash（${wantedEntry.name}）不在当前豆包菜单中，回退到“自动”。`)
        snapshot = await this.closeModelMenus()
        wantedEntry = resolveModelCapability('自动')
        desiredEffort = null
        current = this.currentModelSelection(snapshot)
        if (normalizeModelKey(current.model) !== normalizeModelKey(wantedEntry.name)) {
          found = await this.findModelInMenu(wantedEntry.name)
          snapshot = found.snapshot
          item = found.item
        }
      }
      if (normalizeModelKey(current.model) !== normalizeModelKey(wantedEntry.name)) {
        if (!item) {
          await this.closeModelMenus()
          throw new Error(`豆包模型菜单翻页后仍没有找到「${wantedEntry.name}」。请调用 list_models 查看当前账号的实际可选列表。`)
        }
        await this.ui.bgClick(item.id)
        await sleep(900)
        snapshot = await this.snapshot()
        current = this.currentModelSelection(snapshot)
        if (normalizeModelKey(current.model) !== normalizeModelKey(wantedEntry.name)) {
          await this.closeModelMenus()
          throw new Error(`选择模型「${wantedEntry.name}」后选择器仍是「${current.raw}」；该模型可能受当前账号套餐限制。`)
        }
      }
      snapshot = await this.closeModelMenus()
      current = this.currentModelSelection(snapshot)
    }
    if (desiredEffort && current.reasoning_effort !== desiredEffort) {
      snapshot = await this.openModelMenu()
      const info = await this.revealReasoningChoices(snapshot)
      const labels = info.choices.map(n => n.name)
      if (!labels.includes(desiredEffort)) {
        await this.closeModelMenus()
        throw new Error(`模型「${wantedEntry.name}」当前只提供思考强度：${labels.join('、')}；不支持「${desiredEffort}」。`)
      }
      const option = info.choices.find(n => n.name === desiredEffort)
      await this.ui.bgClick(option.id)
      await sleep(900)
      snapshot = await this.snapshot()
      current = this.currentModelSelection(snapshot)
      if (current.reasoning_effort !== desiredEffort) {
        await this.closeModelMenus()
        throw new Error(`选择思考强度「${desiredEffort}」后选择器仍显示「${current.raw}」`)
      }
      snapshot = await this.closeModelMenus()
      current = this.currentModelSelection(snapshot)
    }
    return {
      model: current.model,
      reasoning_effort: current.reasoning_effort,
      selector_text: current.raw,
    }
  }

  async ensureExpanded(name) {
    let snapshot = await this.snapshot()
    let rowIndex = snapshot.nodes.findIndex(n => n.type === 'Button' && n.name === name + PROJECT_SUFFIX)
    if (rowIndex < 0) throw new Error(`豆包中找不到项目：${name}`)
    let controls = snapshot.nodes.slice(rowIndex + 1, rowIndex + 10)
    if (!controls.some(n => n.type === 'Button' && n.name === '新对话')) {
      const label = snapshot.nodes.slice(rowIndex + 1, rowIndex + 10).find(n => n.type === 'Button' && n.name === name && n.patterns?.includes('ExpandCollapsePattern'))
      if (label) {
        await this.ui.expand(label.id)
        await sleep(400)
        snapshot = await this.snapshot()
        rowIndex = snapshot.nodes.findIndex(n => n.type === 'Button' && n.name === name + PROJECT_SUFFIX)
        if (rowIndex < 0) throw new Error(`展开项目后找不到项目：${name}`)
        controls = snapshot.nodes.slice(rowIndex + 1, rowIndex + 10)
      }
    }
    const next = controls.find(n => n.type === 'Button' && n.name === '新对话')
    if (!next) throw new Error(`找不到项目「${name}」的新对话入口`)
    return { snapshot, rowIndex, newConversation: next }
  }

  async openNewConversation(name) {
    const { newConversation } = await this.ensureExpanded(name)
    await this.ui.invoke(newConversation.id)
    // Let the sidebar action commit and the new conversation surface render;
    // an existing blank page already has a placeholder, so placeholder alone
    // is not evidence the click finished. Require the model selector too.
    await sleep(900)
    const { snapshot } = await this.waitUntil('新对话编辑框出现', s => {
      const texts = visibleTextNodes(s)
      return texts.some(n => n.name.includes('发消息或创建任务') || n.name.includes('发消息或按住空格')) && !isRunning(s) && this.modelButtonFrom(s) !== null
    }, { timeoutMs: 15000 })
    return snapshot
  }

  async discardPartialCreate() {
    try {
      let snapshot = await this.snapshot()
      const hasCreateDialog = snapshot.nodes.some(n => n.type === 'Button' && n.name === '创建') &&
        (snapshot.nodes.some(n => n.type === 'Window' && n.name === '创建项目') || snapshot.nodes.some(n => n.type === 'Edit' && n.help === '输入项目名称...'))
      if (hasCreateDialog) {
        const cancel = snapshot.nodes.find(n => n.type === 'Button' && n.name === '取消' && n.enabled)
        if (cancel) {
          await this.ui.invoke(cancel.id)
          await sleep(500)
          snapshot = await this.snapshot()
        }
      }
      const discard = snapshot.nodes.find(n => n.type === 'Button' && n.name === '放弃创建' && n.enabled)
      if (discard) await this.ui.invoke(discard.id)
    } catch (error) {
      this.logger('清理未完成的创建对话框失败：' + error.message)
    }
  }

  normalizeFieldText(text) {
    return String(text ?? '').replaceAll('\uFFFC', '').replaceAll('\r\n', '\n').trim()
  }

  // Paste Unicode text through Chromium's own right-click context menu. The
  // right-click and the menu command work through posted messages/UIA without
  // activating the window, but the menu is a real on-screen popup: if the user
  // clicks anywhere else it closes before "粘贴" can be invoked. Retry the
  // whole right-click sequence instead of letting one such click fail the task.
  // Keep using the original element id on retries so we never silently switch
  // to a different conversation/composer if the user changed the view.
  async pasteViaContextMenu(elementId, text, { attempts = 4, retryDelayMs = 250, pollDelayMs = 120 } = {}) {
    let lastError = null
    for (let attempt = 1; attempt <= attempts; attempt++) {
      let menuSeen = false
      try {
        await this.ui.setClipboard(text)
        await sleep(120)
        await this.ui.bgRightClick(elementId)
        let pasteItem = null
        let readError = null
        // bgRightClick already waits for the popup to render. A UIA snapshot is
        // not cheap, so two checks are enough: one to see the popup and one to
        // confirm it was dismissed by an external click. Retry promptly rather
        // than waiting out a long generic timeout.
        for (let poll = 0; poll < 2 && !pasteItem; poll++) {
          try {
            const snapshot = await this.snapshot()
            pasteItem = snapshot.nodes.find(n => n.type === 'MenuItem' && !n.offscreen && n.enabled && typeof n.name === 'string' && n.name.startsWith('粘贴')) || null
          } catch (error) {
            readError = error
          }
          if (pasteItem) menuSeen = true
          if (!pasteItem) await sleep(pollDelayMs)
        }
        if (!pasteItem) {
          throw new Error(`右键菜单未出现或已被外部点击关闭${readError ? `（${readError.message}）` : ''}`)
        }
        await this.ui.invoke(pasteItem.id)
        await sleep(350)
        return await this.snapshot()
      } catch (error) {
        lastError = error
        this.logger(`后台粘贴第 ${attempt}/${attempts} 次失败（右键菜单可能被外部点击关闭）：${error.message}`)
        // Best-effort cleanup: if the menu is somehow still open, close it
        // before reopening, otherwise the next right-click might toggle it shut.
        if (menuSeen) {
          try {
            const stale = await this.snapshot()
            if (stale.nodes.some(n => n.type === 'MenuItem' && !n.offscreen && typeof n.name === 'string' && n.name.startsWith('粘贴'))) {
              await this.closeModelMenus()
            }
          } catch {}
        }
        if (attempt < attempts) await sleep(retryDelayMs)
      }
    }
    throw new Error(`后台粘贴连续 ${attempts} 次未成功（右键粘贴菜单可能被外部点击关闭）：${lastError?.message || '未知原因'}`)
  }

  composerDraftText(snapshot, composer) {
    const pieces = snapshot.nodes.filter(n => n.type === 'Text' && !n.offscreen && typeof n.name === 'string' &&
      n.name.trim() && `${n.path}.`.startsWith(`${composer.path}.`))
      .map(n => n.name)
    const joined = pieces.join('')
    return joined.includes('发消息或创建任务') || joined.includes('发消息或按住空格') ? '' : joined
  }

  async clearComposerDraft(composerId) {
    let snapshot = await this.snapshot()
    let composer = snapshot.nodes.find(n => n.id === composerId) || this.findComposer(snapshot)
    let draft = this.composerDraftText(snapshot, composer)
    if (!draft) return snapshot
    // Error-recovery only: the normal send path never has a pre-existing
    // draft in a new conversation. Replace the whole editor with one space
    // via a real select-all paste, then remove it with Backspace. This reliably
    // clears arbitrarily long/multi-line drafts whose UIA text is virtualized.
    await this.ui.paste(composer.id, ' ', true)
    await sleep(200)
    await this.ui.keys('{BACKSPACE}')
    await sleep(350)
    snapshot = await this.snapshot()
    composer = this.findComposer(snapshot)
    if (this.composerDraftText(snapshot, composer)) throw new Error('清除失败任务遗留的输入框草稿失败，请手动清空豆包输入框后重试')
    return snapshot
  }

  // Chromium's ValuePattern can briefly lag while the dialog animates. Verify
  // the accessible value and retry; if it is not implemented, fall back to a
  // background Unicode paste through the control's context menu.
  async fillProjectField(findEdit, expected, label) {
    let lastSeen = ''
    for (let attempt = 0; attempt < 3; attempt++) {
      let snapshot = await this.snapshot()
      let edit = findEdit(snapshot.nodes)
      if (!edit) throw new Error(`找不到${label}输入框`)
      await this.ui.setValue(edit.id, expected)
      await sleep(350)
      snapshot = await this.snapshot()
      edit = findEdit(snapshot.nodes)
      lastSeen = this.normalizeFieldText(edit?.value)
      if (lastSeen === this.normalizeFieldText(expected)) return snapshot
      if (lastSeen === '') {
        snapshot = await this.pasteViaContextMenu(edit.id, expected)
        edit = findEdit(snapshot.nodes)
        lastSeen = this.normalizeFieldText(edit?.value)
        if (lastSeen === this.normalizeFieldText(expected)) return snapshot
      }
    }
    throw new Error(`${label}输入校验失败：期望 ${JSON.stringify(expected.slice(0, 60))}，实际读到 ${JSON.stringify(lastSeen.slice(0, 100))}`)
  }

  async createProject(name, workingDirectory, instructions) {
    let snapshot = await this.snapshot()
    const newProject = snapshot.nodes.find(n => n.type === 'Button' && n.name === '新建项目' && n.enabled)
    if (!newProject) throw new Error('找不到豆包的“新建项目”按钮')
    await this.ui.invoke(newProject.id)
    try {
      const { snapshot: dialog } = await this.waitUntil('创建项目对话框', s => s.nodes.find(n => n.type === 'Edit' && n.help === '输入项目名称...'), { timeoutMs: 12000 })
      const nameField = nodes => nodes.find(n => n.type === 'Edit' && n.help === '输入项目名称...')
      let filled = await this.fillProjectField(nameField, name, '项目名称')
      const expand = filled.nodes.find(n => n.type === 'Button' && n.name === '添加项目指令和插件' && n.enabled)
      if (expand) {
        await this.ui.expand(expand.id)
        await sleep(350)
      }
      const instructionField = nodes => nodes.find(n => n.type === 'Edit' && n.help?.includes('提供当前项目的背景信息'))
      snapshot = await this.fillProjectField(instructionField, instructions || DEFAULT_PROJECT_INSTRUCTIONS, '项目指令')
      const addFolder = snapshot.nodes.find(n => n.type === 'Button' && n.name === '添加本地文件夹' && n.enabled)
      if (!addFolder) throw new Error('找不到“添加本地文件夹”按钮')
      await this.ui.invoke(addFolder.id)
      await sleep(900)
      snapshot = await this.snapshot()
      let folderEdit = snapshot.nodes.find(n => n.type === 'Edit' && (n.name === '文件夹:' || n.aid === '1152'))
      if (!folderEdit) throw new Error('没有出现本机文件夹选择器')
      let choose = snapshot.nodes.find(n => n.type === 'Button' && n.name === '选择文件夹' && n.enabled)
      if (!choose) throw new Error('文件夹选择器缺少“选择文件夹”按钮')
      await this.ui.setValue(folderEdit.id, workingDirectory)
      await sleep(250)
      await this.ui.invoke(choose.id)
      await sleep(1000)
      snapshot = await this.snapshot()
      if (snapshot.nodes.some(n => n.type === 'Window' && n.name === '选择文件夹')) {
        throw new Error(`文件夹选择器未接受工作目录：${workingDirectory}`)
      }
      const folderLabel = path.basename(workingDirectory.replace(/[\\/]+$/, ''))
      const attached = snapshot.nodes.some(n => n.type === 'Text' && !n.offscreen && n.name === folderLabel)
      if (!attached) throw new Error(`未能在创建项目对话框中确认工作目录「${folderLabel}」已附加`)
      const create = snapshot.nodes.find(n => n.type === 'Button' && n.name === '创建' && n.enabled)
      if (!create) throw new Error('创建项目对话框中找不到可用的“创建”按钮')
      await this.ui.invoke(create.id)
      await sleep(1200)
      const { snapshot: created } = await this.waitUntil('新项目出现在侧栏', s => projectNames(s.nodes).includes(name), { timeoutMs: 20000 })
      return created
    } catch (error) {
      await this.discardPartialCreate()
      throw error
    }
  }

  activeJobs() {
    const active = []
    for (const jobId of [...this.activeJobIds]) {
      const job = this.jobs[jobId]
      if (!job || !['sending', 'running'].includes(job.status)) {
        this.activeJobIds.delete(jobId)
        continue
      }
      active.push(job)
    }
    return active
  }

  directCallbackMode(job) {
    return job?.callback?.mode === 'direct'
  }

  assertCanStartTask() {
    const active = this.activeJobs()
    if (active.length >= this.maxConcurrent) {
      throw new Error(`豆包并发任务已达上限 ${this.maxConcurrent} 个（当前运行：${active.map(j => j.job_id).join('、')}）。请等待其中至少一个完成通知，或先用 get_task_status 查询后再提交。`)
    }
    // A job still in `sending` may be waiting for the setup lock or preparing
    // its direct callback; only a finalized running fallback blocks others.
    const fallback = active.find(job => job.status === 'running' && !this.directCallbackMode(job))
    if (fallback) {
      throw new Error(`任务 ${fallback.job_id} 正在使用界面监视兜底（没有可用的主动回调脚本），无法与其它任务并发。请等待它完成；并确保后续任务的 working_directory 已知，以便使用每任务独立的 HTTP 回调。`)
    }
  }

  assertCanUseCurrentUi(action) {
    const fallback = this.activeJobs().find(job => !this.directCallbackMode(job))
    if (fallback) {
      throw new Error(`任务 ${fallback.job_id} 正在使用当前豆包界面做兜底监视，不能${action}；请等待该任务完成。`)
    }
  }

  async openWorkspace(args = {}) {
    return await this.withUiLock(() => this.openWorkspaceUnlocked(args))
  }

  async openWorkspaceUnlocked({ name, workingDirectory, instructions } = {}) {
    this.ensureResumed()
    this.assertCanUseCurrentUi('在同一时间切换当前界面')
    name = String(name || '').trim()
    if (!name) throw new Error('name 不能为空')
    if (name.length > 80) throw new Error('工作区名称过长（最多 80 个字符）')
    let snapshot = await this.snapshot()
    const existing = projectNames(snapshot.nodes).includes(name)
    let created = false
    let resolvedDirectory = null
    if (!existing) {
      if (!workingDirectory) throw new Error(`豆包中还没有工作区「${name}」。首次创建必须提供 working_directory（本机绝对路径）。`)
      if (!path.isAbsolute(workingDirectory)) throw new Error('working_directory 必须是本机绝对路径')
      resolvedDirectory = path.resolve(workingDirectory)
      fs.mkdirSync(resolvedDirectory, { recursive: true })
      await this.createProject(name, resolvedDirectory, instructions || DEFAULT_PROJECT_INSTRUCTIONS)
      this.workspaces[name] = resolvedDirectory
      this.saveWorkspaces()
      existing = true
      created = true
    }
    await this.openNewConversation(name)
    return {
      workspace: name,
      created,
      working_directory: resolvedDirectory,
      conversation_opened: true,
      note: created
        ? '已创建豆包项目、附加本地工作目录并打开项目内的新对话。'
        : '已打开该豆包项目内的新对话；已有项目的工作目录、项目指令和插件保持不变。',
    }
  }

  findComposer(snapshot) {
    const candidates = snapshot.nodes.filter(n => n.type === 'Group' && !n.offscreen && n.enabled && n.name === '' &&
      n.patterns?.includes('TextPattern') && n.path)
    if (candidates.length === 0) throw new Error('找不到豆包对话输入框')
    return candidates.find(n => n.focused) || candidates[candidates.length - 1]
  }

  analyzeSnapshot(snapshot, job) {
    const markers = markersFor(job.job_id)
    const nodes = visibleTextNodes(snapshot)
    const candidateNode = nodes.find(n => n.name.includes(markers.end) && !isPromptEchoText(n.name)) || null
    return {
      candidate: candidateNode !== null,
      candidatePath: candidateNode?.path ?? null,
      candidateParent: candidateNode ? parentPathOf(candidateNode.path) : null,
      running: isRunning(snapshot),
      signature: nodes.map(n => n.name).join('\n'),
      nodes,
    }
  }

  extractResult(snapshot, job) {
    const markers = markersFor(job.job_id)
    const nodes = visibleTextNodes(snapshot)
    const full = nodes.map(n => n.name).join('\n')
    const endIndex = full.lastIndexOf(markers.end)
    if (endIndex < 0) return null
    const beginIndex = full.lastIndexOf(markers.begin, endIndex)
    if (beginIndex >= 0) {
      return truncate(full.slice(beginIndex + markers.begin.length, endIndex).trim())
    }
    const candidate = nodes.find(n => n.name.includes(markers.end) && !isPromptEchoText(n.name))
    if (candidate) return truncate(candidate.name.replaceAll(markers.begin, '').replaceAll(markers.end, '').trim())
    // Best-effort fallback when the result markers were malformed: return the
    // last visible lines before the end marker only if the begin marker is gone.
    return truncate(full.slice(Math.max(0, endIndex - 3000), endIndex).trim())
  }

  // Reserve a single-job callback capability with the DSH Host plugin. The
  // bridge watcher reads report.txt and POSTs it itself, so Doubao only has to
  // write the report once and no callback capability enters the prompt or a
  // project-local script.
  async prepareDirectCallback(job, directory) {
    if (!directory) return null
    const resolved = path.resolve(directory)
    fs.mkdirSync(resolved, { recursive: true })
    const outboxDir = path.join(resolved, '.dsh-bridge', job.job_id)
    const reportPath = path.join(outboxDir, 'report.txt')
    let bridge = null
    for (let i = 0; i < 40; i++) {
      try {
        const candidate = JSON.parse(fs.readFileSync(path.join(this.stateDir, 'bridge.json'), 'utf8'))
        if (candidate?.port && candidate?.token) { bridge = candidate; break }
      } catch {}
      await sleep(150)
    }
    if (!bridge) {
      this.logger('Host 回调服务尚未就绪，本任务退回 UI 监视回传。')
      return null
    }
    let response
    try {
      response = await fetch(`http://127.0.0.1:${bridge.port}/prepare`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bridge.token}` },
        body: JSON.stringify({
          job_id: job.job_id,
          workspace: job.workspace,
          working_directory: resolved,
          report_path: reportPath,
          ttl_ms: this.taskTimeoutMs + 5 * 60 * 1000,
        }),
        signal: AbortSignal.timeout(5000),
      })
    } catch (error) {
      this.logger('申请本机回调能力失败，退回 UI 监视回传：' + error.message)
      return null
    }
    let prepared = null
    try { prepared = await response.json() } catch {}
    if (!response.ok || !prepared?.ok || !prepared?.endpoint) {
      this.logger('Host 未批准本机回调能力，退回 UI 监视回传：' + (prepared?.error || `HTTP ${response.status}`))
      return null
    }
    fs.mkdirSync(outboxDir, { recursive: true })
    this.logger(`已为 ${job.job_id} 准备自动回写路径：${reportPath}`)
    return {
      mode: 'direct',
      endpoint: prepared.endpoint,
      expires_at: prepared.expires_at,
      report_path: reportPath,
      outbox_dir: outboxDir,
    }
  }

  async submitTask(job) {
    const reportPath = job.callback?.report_path ||
      (job.callback?.outbox_dir ? path.join(job.callback.outbox_dir, 'report.txt') : null)
    const callback = job.callback?.mode === 'direct'
      ? { reportPath }
      : null
    const fullPrompt = buildSubagentPrompt(job.prompt, job.job_id, job.workspace, job.working_directory, callback)
    let snapshot = await this.snapshot()
    let composer = this.findComposer(snapshot)
    if (this.composerDraftText(snapshot, composer)) {
      snapshot = await this.clearComposerDraft(composer.id)
      composer = this.findComposer(snapshot)
    }
    // Unicode text goes in through Chromium's own Paste menu command (posted
    // right-click + UIA invoke); it does not use SendKeys or the foreground.
    const drafted = await this.pasteViaContextMenu(composer.id, fullPrompt)
    if (!visibleTextNodes(drafted).some(n => n.name.includes(job.job_id))) {
      try {
        const s = await this.snapshot()
        const c = this.findComposer(s)
        if (this.composerDraftText(s, c).includes(job.job_id)) await this.clearComposerDraft(c.id)
      } catch {}
      throw new Error('提示词没有写入豆包输入框，未发送任务')
    }
    const send = drafted.nodes.find(n => n.type === 'Button' && !n.offscreen && n.enabled &&
      (n.aid === 'flow-end-msg-send' || n.name === '发送'))
    if (!send) throw new Error('提示词已写入，但找不到可用的豆包“发送”按钮')
    await this.ui.bgClick(send.id)
    let sendAttempts = 1
    let sentSnapshot = null
    for (let i = 0; i < 12; i++) {
      await sleep(800)
      const s = await this.snapshot()
      const texts = visibleTextNodes(s).map(n => n.name)
      const placeholder = texts.some(t => t.includes('发消息或创建任务') || t.includes('发消息或按住空格'))
      const workStarted = isRunning(s) || texts.some(t => t.includes(job.workspace)) || s.nodes.some(n => n.type === 'Button' && n.name === '共用时') || s.nodes.some(n => /正在/.test(n.name || ''))
      if (placeholder && workStarted) { sentSnapshot = s; break }
      // With other conversations generating, the first posted background
      // click can occasionally only focus the composer/menu layer. If the
      // exact prompt is still in the editor and Send is still enabled, retry:
      // first through UIA Invoke (auto-restores foreground), then background.
      const stillDraft = texts.some(t => t.includes(job.job_id))
      const retrySend = s.nodes.find(n => n.type === 'Button' && !n.offscreen && n.enabled &&
        (n.aid === 'flow-end-msg-send' || n.name === '发送'))
      if (stillDraft && retrySend && sendAttempts < 5) {
        if (sendAttempts === 1) await this.ui.invoke(retrySend.id)
        else await this.ui.bgClick(retrySend.id)
        sendAttempts++
        this.logger(`任务 ${job.job_id} 点击发送后输入框仍有草稿，已重试发送（第 ${sendAttempts} 次点击）。`)
      }
    }
    if (!sentSnapshot) {
      // Never leave our own unsent prompt in the composer: it would block the
      // next "new conversation" with a stale draft.
      try {
        const s = await this.snapshot()
        const c = this.findComposer(s)
        if (this.composerDraftText(s, c).includes(job.job_id)) await this.clearComposerDraft(c.id)
      } catch {}
      throw new Error('点击发送后未能确认豆包已开始执行任务')
    }
    return { baseline: { version: 2, promptEchoFiltered: true }, sentAt: nowIso() }
  }

  publicJob(job) {
    return {
      job_id: job.job_id,
      status: job.status,
      workspace: job.workspace,
      working_directory: job.working_directory ?? null,
      created_at: job.created_at,
      updated_at: job.updated_at,
      sent_at: job.sent_at ?? null,
      completed_at: job.completed_at ?? null,
      model: job.model ?? null,
      reasoning_effort: job.reasoning_effort ?? null,
      result: job.result ?? null,
      error: job.error ?? null,
      callback_mode: job.callback?.mode ?? 'ui_monitor',
      notification_state: job.notification?.state ?? 'pending',
      notification_error: job.notification?.error ?? null,
      notified: job.notification?.state === 'delivered' || job.notification?.state === 'queued',
    }
  }

  async delegateTask({ workspace, prompt, workingDirectory, instructions, model, reasoningEffort, thinkingLevel } = {}) {
    this.ensureResumed()
    this.assertCanStartTask()
    workspace = String(workspace || '').trim()
    prompt = String(prompt || '').trim()
    if (!prompt) throw new Error('prompt 不能为空')
    if (!workspace) {
      if (!workingDirectory) throw new Error('workspace 不能为空；若只传 working_directory，它必须已对应一个已记录的豆包工作区。')
      if (!path.isAbsolute(workingDirectory)) throw new Error('working_directory 必须是本机绝对路径')
      const remembered = this.rememberedWorkspaceFor(workingDirectory)
      if (!remembered) {
        throw new Error(`未指定 workspace，且 working_directory「${workingDirectory}」尚未对应任何豆包工作区。首次创建新项目时请同时传 workspace 名称与 working_directory。`)
      }
      workspace = remembered
    }
    if (workspace.length > 80) throw new Error('工作区名称过长（最多 80 个字符）')
    const effortA = normalizeReasoningInput(reasoningEffort)
    const effortB = normalizeReasoningInput(thinkingLevel)
    if (effortA && effortB && effortA !== effortB) throw new Error(`reasoning_effort（${effortA}）与 thinking_level（${effortB}）冲突，请只传一个或传相同值。`)
    const requestedEffort = effortA || effortB || null
    if (model !== undefined && model !== null && String(model).trim()) resolveModelCapability(model)
    const jobId = `dbj_${randomBytes(8).toString('hex')}`
    this.activeJobIds.add(jobId)
    const createdAt = nowIso()
    const job = {
      job_id: jobId,
      status: 'sending',
      workspace,
      working_directory: null,
      created_workspace: false,
      prompt,
      created_at: createdAt,
      updated_at: createdAt,
      sent_at: null,
      completed_at: null,
      result: null,
      error: null,
      baseline: null,
      callback: null,
      model: null,
      reasoning_effort: null,
      notification: { state: 'pending', attempts: 0, error: null, delivered_at: null },
    }
    // Register the reservation before waiting for the setup lock, so other
    // concurrent delegate_task calls can see this in-flight slot.
    this.jobs[jobId] = job
    this.saveJobs()
    try {
      return await this.withUiLock(async () => {
      const otherRunning = this.activeJobs().filter(j => j.job_id !== jobId && j.status === 'running')
      if (otherRunning.some(j => !this.directCallbackMode(j))) {
        throw new Error('已有任务正在使用当前豆包界面的监视兜底，无法开始新的并发任务；请等待该任务完成。')
      }
      const snapshot = await this.snapshot()
      const existing = projectNames(snapshot.nodes).includes(workspace)
      let effectiveDirectory = null
      if (!existing) {
        if (!workingDirectory) throw new Error(`豆包中还没有工作区「${workspace}」。首次委派必须先提供 working_directory（本机绝对路径），桥接会创建项目并附加该目录。`)
        if (!path.isAbsolute(workingDirectory)) throw new Error('working_directory 必须是本机绝对路径')
        const resolved = path.resolve(workingDirectory)
        fs.mkdirSync(resolved, { recursive: true })
        await this.createProject(workspace, resolved, instructions || DEFAULT_PROJECT_INSTRUCTIONS)
        this.workspaces[workspace] = resolved
        this.saveWorkspaces()
        effectiveDirectory = resolved
        job.working_directory = resolved
        job.created_workspace = true
      } else {
        if (workingDirectory) {
          if (!path.isAbsolute(workingDirectory)) throw new Error('working_directory 必须是本机绝对路径')
          effectiveDirectory = path.resolve(workingDirectory)
          this.workspaces[workspace] = effectiveDirectory
          this.saveWorkspaces()
        } else if (this.workspaces[workspace]) {
          effectiveDirectory = this.workspaces[workspace]
        } else {
          const previous = Object.values(this.jobs).find(j => j.workspace === workspace && j.working_directory)
          if (previous) {
            effectiveDirectory = previous.working_directory
            this.workspaces[workspace] = effectiveDirectory
            this.saveWorkspaces()
          }
        }
        if (effectiveDirectory) job.working_directory = effectiveDirectory
      }
      await this.openNewConversation(workspace)
      try {
        const applied = await this.applyModelPreferences({ model, reasoningEffort: requestedEffort })
        job.model = applied.model
        job.reasoning_effort = applied.reasoning_effort
        job.selector_text = applied.selector_text
        job.updated_at = nowIso()
        this.logger(`任务 ${jobId} 使用豆包模型=${applied.model}，思考强度=${applied.reasoning_effort}（界面确认：${applied.selector_text}）`)
      } catch (error) {
        await this.closeModelMenus().catch(() => {})
        throw new Error(`设置豆包模型/思考强度失败：${error.message}`)
      }
      this.jobs[jobId] = job
      this.saveJobs()
      // Try the direct push channel first. If capability preparation fails the
      // task still proceeds with the UI-monitor fallback, never silently losing
      // the only completion route.
      if (effectiveDirectory) {
        try {
          const callback = await this.prepareDirectCallback(job, effectiveDirectory)
          if (callback) {
            job.callback = callback
            job.updated_at = nowIso()
            this.saveJobs()
          }
        } catch (error) {
          this.logger(`准备主动回调失败，使用 UI 监视兜底：${error.message}`)
        }
      }
      if (!this.directCallbackMode(job) && this.activeJobs().some(j => j.job_id !== jobId)) {
        throw new Error('无法为本次任务准备专属的本机自动回写通道，而且已有其它豆包任务在执行。并发任务必须使用 direct 模式避免界面监视串话；请确认工作目录存在且可写后重试。')
      }
      const { baseline, sentAt } = await this.submitTask(job)
      job.baseline = baseline
      job.sent_at = sentAt
      job.status = 'running'
      job.updated_at = nowIso()
      this.saveJobs()
      this.logger(`任务 ${jobId} 已送入豆包「${workspace}」，模型=${job.model}，思考强度=${job.reasoning_effort}，回调方式=${job.callback?.mode || 'ui_monitor'}，等待完成…`)
      void this.watchJob(jobId)
      const direct = job.callback?.mode === 'direct'
      const activeCount = this.activeJobs().length
      return {
        job_id: jobId,
        status: 'running',
        workspace,
        working_directory: job.working_directory,
        created_workspace: job.created_workspace,
        model: job.model,
        reasoning_effort: job.reasoning_effort,
        callback_mode: direct ? 'direct' : 'ui_monitor',
        active_jobs: activeCount,
        max_concurrency: this.maxConcurrent,
        notification: direct
          ? `已提交；当前在途 ${activeCount}/${this.maxConcurrent}。完成后会自动注入本会话，无需轮询或重复提交。若只剩等待请直接结束本轮，不要 sleep 或循环查询；必须在同轮等待时只用一次 wait_task（≤180 秒）。`
          : '已提交；当前使用界面监视兜底，任务完成前不要并发提交其它任务。完成后会自动注入本会话，无需轮询或重复提交；若只剩等待请直接结束本轮，不要 sleep 或循环查询。',
      }
      })
    } catch (error) {
      job.status = 'failed'
      job.error = error.message
      job.updated_at = nowIso()
      job.notification = { ...job.notification, state: 'not_needed', error: null }
      this.jobs[jobId] = job
      this.activeJobIds.delete(jobId)
      this.saveJobs()
      if (job.callback?.outbox_dir) {
        try { fs.rmSync(job.callback.outbox_dir, { recursive: true, force: true }) } catch {}
      }
      throw error
    }
  }

  ensureResumed() {
    if (this.resumed) return
    this.resumed = true
    for (const job of Object.values(this.jobs)) {
      if (job.status === 'running' && (job.baseline || this.directCallbackMode(job))) {
        this.activeJobIds.add(job.job_id)
        void this.watchJob(job.job_id)
      } else if (job.status === 'sending') {
        job.status = 'failed'
        job.error = '桥接进程在任务发送确认前中断，无法确定豆包是否收到了提示词；请检查豆包中的对应会话。'
        job.updated_at = nowIso()
        job.notification = { ...job.notification, state: 'not_needed', error: null }
        this.activeJobIds.delete(job.job_id)
        this.saveJobs()
      }
    }
  }

  getJob(jobId) {
    const job = this.jobs[jobId]
    if (!job) throw new Error(`找不到任务：${jobId}`)
    return job
  }

  readHostDelivered(jobId) {
    try {
      const delivered = JSON.parse(fs.readFileSync(path.join(this.stateDir, 'host-delivered.json'), 'utf8'))
      return delivered?.[jobId] || null
    } catch {
      return null
    }
  }

  completeFromHostRecord(job, record) {
    if (!record || job.status !== 'running') return false
    const abnormal = record.status === 'failed' || record.status === 'timed_out'
    job.status = abnormal ? record.status : 'completed'
    job.result = record.result ?? null
    job.error = abnormal ? (record.error || '豆包任务异常结束。') : null
    job.completed_at = record.completedAt || record.deliveredAt || nowIso()
    job.updated_at = nowIso()
    job.notification = {
      ...(job.notification || { state: 'pending', attempts: 0, error: null }),
      state: 'delivered',
      error: null,
      delivered_at: record.deliveredAt || nowIso(),
      session_id: record.sessionId ?? job.notification?.session_id ?? null,
      via: record.via || 'doubao_callback',
      message_id: record.messageId ?? null,
    }
    this.saveJobs()
    return true
  }

  taskStatus(job, { includeResult = false } = {}) {
    const status = this.publicJob(job)
    const hasResult = typeof status.result === 'string'
    const injected = status.notified || status.notification_state === 'delivered' || status.notification_state === 'queued'
    status.result_available = hasResult
    status.result_chars = hasResult ? status.result.length : null
    status.report_path = job.callback?.report_path || null
    if (hasResult && injected && !includeResult) status.result = null
    return status
  }

  reconcileRunningJob(job) {
    if (job.status !== 'running') return false
    const record = this.readHostDelivered(job.job_id)
    if (record) {
      if (this.completeFromHostRecord(job, record)) {
        this.logger(`任务 ${job.job_id} 已从 Host 投递回执核对为 ${job.status}。`)
        this.activeJobIds.delete(job.job_id)
        return true
      }
      return false
    }
    if (!this.watches.has(job.job_id)) {
      this.activeJobIds.add(job.job_id)
      void this.watchJob(job.job_id)
    }
    return false
  }

  async getTaskStatus(jobId, { includeResult = false } = {}) {
    this.ensureResumed()
    const job = this.getJob(String(jobId || '').trim())
    this.reconcileRunningJob(job)
    return this.taskStatus(job, { includeResult })
  }

  // One bounded, server-side wait for callers that truly must stay inside the
  // same model turn. The MCP process checks the local delivery receipt here, so
  // the model emits no sleep/get_task_status loop while waiting. Normal callers
  // should end their turn after delegate_task and let Host's steer wake them.
  async waitForTask(jobId, { timeoutMs = 120000, includeResult = false } = {}) {
    this.ensureResumed()
    const job = this.getJob(String(jobId || '').trim())
    const requested = Number(timeoutMs)
    const timeout = Math.max(1000, Math.min(180000, Number.isFinite(requested) && requested > 0 ? requested : 120000))
    const started = Date.now()
    const deadline = started + timeout
    let waitTimedOut = false
    while (true) {
      this.reconcileRunningJob(job)
      if (!['sending', 'running'].includes(job.status)) break
      const remaining = deadline - Date.now()
      if (remaining <= 0) { waitTimedOut = true; break }
      await sleep(Math.min(250, remaining))
    }
    const status = this.taskStatus(job, { includeResult })
    // wait_task's report always arrives through Host's completion notice. Do
    // not duplicate the body here unless the caller explicitly asks for it.
    if (!includeResult) status.result = null
    status.waited_ms = Date.now() - started
    status.wait_timed_out = waitTimedOut
    return status
  }

  async watchJob(jobId) {
    if (this.watches.has(jobId)) return
    const job = this.jobs[jobId]
    if (!job || job.status !== 'running') return
    this.watches.add(jobId)
    this.activeJobIds.add(jobId)
    try {
      if (this.directCallbackMode(job)) await this.watchDirectJob(jobId)
      else await this.watchUiJob(jobId)
    } finally {
      this.watches.delete(jobId)
      this.activeJobIds.delete(jobId)
    }
  }

  // Direct jobs are conversation-independent: Doubao only writes report.txt.
  // This bridge process waits for the file to settle, POSTs it once to the
  // job-scoped Host callback capability, then waits for Host's delivery
  // receipt in host-delivered.json. Several such jobs can run in parallel in
  // different conversations of the same project without reading the screen.
  async watchDirectJob(jobId) {
    const job = this.jobs[jobId]
    const deadline = Date.now() + this.taskTimeoutMs
    const reportPath = job.callback?.report_path ||
      (job.callback?.outbox_dir ? path.join(job.callback.outbox_dir, 'report.txt') : null)
    let reportTracker = null
    let reportAccepted = false
    let uploadFailures = 0
    let nextUploadAt = 0
    let lastProblem = null
    try {
      while (Date.now() < deadline) {
        const record = this.readHostDelivered(jobId)
        if (record) {
          if (this.completeFromHostRecord(job, record)) {
            this.logger(`任务 ${jobId} 的主动回调已由 Host 注入（${record.via || 'doubao_callback'}），结果=${job.status}，消费 ${job.result?.length || 0} 字符。`)
          }
          return
        }
        const now = Date.now()
        if (reportPath && !reportAccepted) {
          const candidate = readStableReport(reportPath, reportTracker, { now, stableMs: this.reportStableMs })
          reportTracker = candidate.next
          if (candidate.ready && now >= nextUploadAt) {
            try {
              const endpoint = assertLoopbackCallbackEndpoint(job.callback?.endpoint)
              const response = await this.fetchImpl(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json; charset=utf-8' },
                body: JSON.stringify({ output: candidate.text }),
                signal: AbortSignal.timeout(15000),
              })
              let body = null
              try { body = await response.json() } catch {}
              if (!response.ok || !body?.ok) {
                throw new Error(`HTTP ${response.status}${body?.error ? `: ${body.error}` : ''}`)
              }
              reportAccepted = true
              lastProblem = null
              this.logger(`任务 ${jobId} 的 report.txt 已自动回传 Host（${candidate.text.length} 字符）；等待注入回执。`)
            } catch (error) {
              uploadFailures++
              lastProblem = `自动回传报告失败：${error.message}`
              nextUploadAt = Date.now() + Math.min(10000, 1000 * 2 ** Math.min(uploadFailures - 1, 3))
              this.logger(`任务 ${jobId} 自动回传报告失败（第 ${uploadFailures} 次），稍后重试：${error.message}`)
            }
          }
        }
        await sleep(Math.min(500, this.pollMs))
      }
      job.status = 'timed_out'
      job.error = `等待豆包完成超过 ${Math.round(this.taskTimeoutMs / 1000)} 秒；未收到该任务的回调投递回执，可能是豆包未写出 report.txt、文件长时间为空或未稳定、任务尚未完成，或本机回传失败。` +
        (lastProblem ? ` ${lastProblem}` : '')
      job.completed_at = null
      job.result = null
      job.updated_at = nowIso()
      this.saveJobs()
      this.logger(`任务 ${jobId} 等待主动回调超时，将把异常上下文通知 DSH。`)
      await this.notifyHost(job)
    } catch (error) {
      job.status = 'failed'
      job.error = `主动回调监视线程异常：${error.message}`
      job.updated_at = nowIso()
      this.saveJobs()
      await this.notifyHost(job).catch(() => {})
    }
  }

  // Legacy single-flight fallback for projects whose working directory is not
  // known (no direct callback helper). UI monitoring reads only the currently
  // visible conversation, so this mode is deliberately never mixed with
  // parallel direct jobs.
  async watchUiJob(jobId) {
    const job = this.jobs[jobId]
    const deadline = Date.now() + this.taskTimeoutMs
    let lastSignature = null
    let stablePolls = 0
    let lastProblem = null
    try {
      while (Date.now() < deadline) {
        await sleep(this.pollMs)
        let snapshot
        try {
          snapshot = await this.snapshotAtLatest()
        } catch (error) {
          lastProblem = error.message
          this.logger(`任务 ${jobId} 读取豆包界面失败，将重试：${error.message}`)
          continue
        }
        const state = this.analyzeSnapshot(snapshot, job)
        if (state.candidate) {
          if (state.signature === lastSignature) stablePolls++
          else { lastSignature = state.signature; stablePolls = 1 }
          if (stablePolls >= 2 && !state.running) {
            job.status = 'completed'
            job.result = this.extractResult(snapshot, job) || '（豆包已输出完成标记，但未能提取到可读报告正文。）'
            job.completed_at = nowIso()
            job.updated_at = job.completed_at
            job.error = null
            this.saveJobs()
            this.logger(`任务 ${jobId} 已在豆包完成，准备通知 DSH。`)
            await this.notifyHost(job)
            return
          }
        } else {
          lastSignature = null
          stablePolls = 0
        }
      }
      job.status = 'timed_out'
      job.error = `等待豆包完成超过 ${Math.round(this.taskTimeoutMs / 1000)} 秒。` + (lastProblem ? ` 最后一次界面错误：${lastProblem}` : '')
      job.completed_at = null
      job.updated_at = nowIso()
      try {
        const finalSnapshot = await this.snapshotAtLatest()
        const tail = visibleTextNodes(finalSnapshot).slice(-20).map(n => n.name).join('\n')
        if (tail) job.result = truncate(tail, 6000)
      } catch {}
      this.saveJobs()
      this.logger(`任务 ${jobId} 超时，将把异常上下文通知 DSH。`)
      await this.notifyHost(job)
    } catch (error) {
      job.status = 'failed'
      job.error = `后台监视线程异常：${error.message}`
      job.updated_at = nowIso()
      this.saveJobs()
      await this.notifyHost(job).catch(() => {})
    }
  }

  async notifyHost(job) {
    const stateFile = path.join(this.stateDir, 'bridge.json')
    let bridge = null
    for (let i = 0; i < 120; i++) {
      try {
        const candidate = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
        if (candidate?.port && candidate?.token) { bridge = candidate; break }
      } catch {}
      await sleep(500)
    }
    job.notification = job.notification || { state: 'pending', attempts: 0, error: null }
    if (!bridge) {
      job.notification.state = 'failed'
      job.notification.error = '找不到 DSH Host 插件的本地回调地址（宿主插件可能未启用）'
      job.updated_at = nowIso()
      this.saveJobs()
      return
    }
    const payload = {
      job_id: job.job_id,
      status: job.status,
      workspace: job.workspace,
      working_directory: job.working_directory ?? null,
      report_path: job.callback?.report_path ?? null,
      result: job.result ?? null,
      error: job.error ?? null,
      completed_at: job.completed_at ?? job.updated_at,
    }
    for (let attempt = 1; attempt <= 12; attempt++) {
      job.notification.attempts = (job.notification.attempts || 0) + 1
      try {
        const response = await fetch(`http://127.0.0.1:${bridge.port}/notify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bridge.token}` },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(5000),
        })
        let body = null
        try { body = await response.json() } catch {}
        if (response.ok && body?.ok) {
          job.notification.state = body.delivered ? 'delivered' : (body.queued ? 'queued' : 'delivered')
          job.notification.delivered_at = nowIso()
          job.notification.error = null
          job.notification.session_id = body.session_id ?? null
          job.updated_at = nowIso()
          this.saveJobs()
          this.logger(`任务 ${jobIdLog(job)} 完成通知已送达 DSH 会话 ${body.session_id || '(待恢复的会话)'}。`)
          return
        }
        job.notification.error = `HTTP ${response.status}: ${body?.error || '回调未被接受'}`
        if (response.status === 400 || response.status === 401 || response.status === 403) break
      } catch (error) {
        job.notification.error = error.message
      }
      await sleep(Math.min(5000, 500 * attempt))
    }
    job.notification.state = 'failed'
    job.updated_at = nowIso()
    this.saveJobs()
    this.logger(`任务 ${job.job_id} 的完成通知发送失败：${job.notification.error}`)
  }
}

function jobIdLog(job) {
  return job.job_id
}
