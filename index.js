// DSH Host half of the Doubao bridge.
//
// The MCP server runs as a stdio child of DSH. This plugin owns the loopback
// callback service. A delegated task receives its own one-shot capability URL;
// when Doubao finishes it runs the generated helper, which POSTs the requested
// final output to that URL. The MCP monitor can also call /notify as a fallback.
// This plugin maps the job id to the live DSH Agent that invoked the tool and
// injects the result as a durable, waking agent/steer message. It is delivered
// at the next model step even while the caller's turn is still running, and
// wakes an idle caller to start a new turn.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'

export const name = 'dsh-doubao-bridge'
export const inject = ['tools', 'agents', 'webServer']

const nowIso = () => new Date().toISOString()

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) }
  catch { return fallback }
}

function saveJson(file, value) {
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8')
  try { fs.renameSync(tmp, file) }
  catch {
    try { fs.copyFileSync(tmp, file); fs.unlinkSync(tmp) }
    catch { try { fs.unlinkSync(tmp) } catch {} }
  }
}

function limited(value, max) {
  if (value == null) return null
  const text = String(value)
  return text.length <= max ? text : `${text.slice(0, max)}\n…（过长已截断）`
}

function findJobId(result) {
  try {
    const structured = result?.value?.structuredContent
    if (structured && typeof structured.job_id === 'string' && /^dbj_[a-z0-9]+$/.test(structured.job_id)) return structured.job_id
    const text = JSON.stringify(result?.value ?? result)
    const match = text.match(/dbj_[a-z0-9]{8,64}/)
    return match ? match[0] : null
  } catch {
    return null
  }
}

// A short, human-readable label for the Session activity row. Native subagent
// rows show a subject, not a raw prompt; derive one from the first sentence and
// never publish the full prompt through the local status roster.
export function summarizeTaskTitle(prompt, fallback = '豆包任务') {
  const raw = String(prompt ?? '').replace(/\r/g, '').trim()
  if (!raw) return fallback
  let first = raw.split('\n').map(line => line.trim()).find(Boolean) || ''
  first = first.replace(/^#+\s*/, '').replace(/^[*>\-\s]+/, '').replace(/\*\*/g, '').trim()
  let title = first.split(/[。！？!?]/)[0].trim()
  const colon = title.search(/[：:]/)
  if (colon > 0) {
    const before = title.slice(0, colon).trim()
    if (before.length >= 4) title = before
  }
  for (let i = 0; i < 3; i++) {
    const next = title.replace(/^(?:请你?|麻烦你?|请帮我|帮我|这是|完成|做一下|进行)\s*/, '')
    if (next === title) break
    title = next
  }
  title = title.replace(/^[：:，,。.\-—\s]+/, '').trim() || first
  // Some prompts repeat their own opening instruction; keep one copy.
  for (let size = 6; size <= Math.floor(title.length / 2); size++) {
    const prefix = title.slice(0, size)
    if (new Set(prefix).size >= 5 && title.startsWith(prefix + prefix)) {
      title = prefix
      break
    }
  }
  if (title.length > 60) title = `${title.slice(0, 59).trimEnd()}…`
  return title || fallback
}

function completionText(payload, owner) {
  const status = payload.status
  const completed = status === 'completed'
  const title = completed
    ? '[豆包子智能体任务完成通知]'
    : '[豆包子智能体任务异常通知]'
  const workspace = payload.workspace || owner?.workspace
  const lines = [title, `任务 ID：${payload.job_id}`, `状态：${status}`]
  if (workspace) lines.push(`工作区：${workspace}`)
  if (payload.working_directory) lines.push(`工作目录：${payload.working_directory}`)
  if (payload.report_path) lines.push(`报告文件：${payload.report_path}`)
  if (!completed && payload.error) lines.push(`异常说明：${payload.error}`)
  lines.push('', completed ? '豆包最终报告：' : '豆包对话中最后可见的内容（可能不是完整结果）：')
  lines.push(payload.result || '（没有可读正文）')
  if (!completed) lines.push('', '请先检查豆包 App 中的会话和文件状态，再决定如何继续或重试，不要直接假定任务成功。')
  return lines.join('\n')
}

export function apply(ctx, rawConfig = {}) {
  const config = rawConfig || {}
  const stateDir = path.resolve(config.stateDir || path.join(os.homedir(), '.dsh-doubao-bridge'))
  const serverName = config.serverName || 'doubao'
  const prefix = `mcp__${serverName}__`
  const delegateToolName = `${prefix}delegate_task`
  const maxResultChars = Math.max(1000, Number(config.maxResultChars) || 8000)
  fs.mkdirSync(stateDir, { recursive: true })
  const bridgeFile = path.join(stateDir, 'bridge.json')
  const ownersFile = path.join(stateDir, 'host-owners.json')
  const deliveredFile = path.join(stateDir, 'host-delivered.json')
  const pendingFile = path.join(stateDir, 'host-pending.json')
  const callbacksFile = path.join(stateDir, 'host-callbacks.json')
  const jobsFile = path.join(stateDir, 'jobs.json')
  const auditFile = path.join(stateDir, 'host-audit.log')

  const owners = readJson(ownersFile, {})
  const delivered = readJson(deliveredFile, {})
  const pending = readJson(pendingFile, {})
  const callbacks = readJson(callbacksFile, {})
  const token = randomBytes(32).toString('hex')
  const timers = new Set()
  let closing = false
  let port = 0

  const audit = (event, detail = {}) => {
    try { fs.appendFileSync(auditFile, `${JSON.stringify({ time: nowIso(), event, ...detail })}\n`, 'utf8') } catch {}
  }
  const logInfo = message => { try { ctx.logger?.info?.(message) } catch {} }
  const logWarn = message => { try { ctx.logger?.warn?.(message) } catch {} }

  const saveOwners = () => saveJson(ownersFile, owners)
  const saveDelivered = () => saveJson(deliveredFile, delivered)
  const savePending = () => saveJson(pendingFile, pending)
  const saveCallbacks = () => saveJson(callbacksFile, callbacks)

  // Small read-only projection consumed by the same-origin Web client plugin
  // that renders the "豆包任务" activity in the DSH session panel/island. It
  // mirrors the native subagent roster: active rows plus settled history.
  const activityPayload = () => {
    const jobs = readJson(jobsFile, {})
    const sessions = {}
    for (const job of Object.values(jobs || {})) {
      if (!job) continue
      const jobId = job.job_id
      if (!jobId) continue
      const sessionId = owners[jobId]?.sessionId
      if (!sessionId) continue
      const receipt = delivered[jobId]
      let status
      if (receipt) status = receipt.status === 'completed' ? 'done' : 'failed'
      else if (['sending', 'running'].includes(job.status)) status = 'running'
      else if (job.status === 'completed') status = 'done'
      else status = 'failed'
      const sentAt = job.sent_at || job.created_at || null
      const finishedAt = status === 'running' ? null : (receipt?.deliveredAt || job.completed_at || job.updated_at || null)
      const durationMs = status !== 'running' && sentAt && finishedAt
        ? Math.max(0, Date.parse(finishedAt) - Date.parse(sentAt))
        : null
      if (!sessions[sessionId]) sessions[sessionId] = []
      sessions[sessionId].push({
        job_id: jobId,
        status,
        title: summarizeTaskTitle(job.prompt, job.workspace || jobId),
        workspace: job.workspace || owners[jobId]?.workspace || null,
        model: job.model || null,
        reasoning_effort: job.reasoning_effort || null,
        sent_at: sentAt,
        finished_at: finishedAt,
        duration_ms: Number.isFinite(durationMs) ? durationMs : null,
        error: status === 'failed' ? limited(receipt?.error || job.error || '任务异常结束', 240) : null,
      })
    }
    for (const [sessionId, rows] of Object.entries(sessions)) {
      rows.sort((left, right) => {
        const rank = row => row.status === 'running' ? 0 : 1
        return rank(left) - rank(right) ||
          Date.parse(right.finished_at || right.sent_at || 0) - Date.parse(left.finished_at || left.sent_at || 0)
      })
      // Keep the roster bounded for a long-lived Session. Active rows are
      // always newest (sent_at), and settled history follows newest-first.
      if (rows.length > 30) sessions[sessionId] = rows.slice(0, 30)
    }
    return { ok: true, generated_at: nowIso(), sessions }
  }

  // The Web client polls this same-origin, read-only route while its header
  // island is mounted. It exposes only short derived task titles and job
  // summaries, never full prompts, results, credentials, or callback tokens.
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/__dsh_doubao_bridge/activity',
    auth: 'anonymous',
    resource: async () => new Response(JSON.stringify(activityPayload()), {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      },
    }),
  }), 'doubao-bridge: Web activity status route')

  const deliver = (payload, owner) => {
    const agent = ctx.agents.get(owner.sessionId)
    if (!agent) return false
    const text = completionText(payload, owner)
    const messageId = randomUUID()
    // steer() wakes an idle agent like followup, but for a running agent it
    // enters the next-step inbox instead of the next-turn queue. That lets a
    // completion arrive while the caller is still working in the same turn
    // (for example waiting on another tool) and be injected at the very next
    // model step, instead of sitting in next-turn until the caller ends.
    agent.steer({
      id: messageId,
      role: 'user',
      content: [{ type: 'text', text }],
      source: { kind: 'doubao-bridge' },
    })
    delivered[payload.job_id] = {
      sessionId: owner.sessionId,
      deliveredAt: nowIso(),
      status: payload.status,
      workspace: payload.workspace || owner.workspace || null,
      via: payload.via || 'mcp_monitor',
      messageId,
      reportPath: payload.report_path ?? null,
      // The MCP-side direct-callback watcher reads this receipt from the
      // shared state directory to finalize jobs independently of the UI.
      result: payload.result ?? null,
      error: payload.error ?? null,
      completedAt: payload.completed_at ?? null,
    }
    if (pending[payload.job_id]) delete pending[payload.job_id]
    saveDelivered()
    savePending()
    audit('context_injected', { job_id: payload.job_id, session_id: owner.sessionId, status: payload.status, delivery: 'agent.steer', message_id: messageId, via: payload.via || 'mcp_monitor' })
    logInfo(`doubao-bridge: injected completion of ${payload.job_id} into DSH session ${owner.sessionId}`)
    return messageId
  }

  const flushPendingFor = agent => {
    let changed = false
    for (const [jobId, item] of Object.entries(pending)) {
      if (item?.sessionId !== String(agent.id)) continue
      try {
        if (deliver(item.payload, item)) changed = true
      } catch (error) {
        audit('pending_delivery_failed', { job_id: jobId, session_id: String(agent.id), error: error.message })
      }
    }
    if (changed) savePending()
  }

  const authorized = req => {
    const header = req.headers?.authorization
    if (typeof header !== 'string') return false
    const expected = `Bearer ${token}`
    const a = Buffer.from(header)
    const b = Buffer.from(expected)
    return a.length === b.length && timingSafeEqual(a, b)
  }

  const sendJson = (res, statusCode, value) => {
    if (res.writableEnded) return
    const body = JSON.stringify(value)
    res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' })
    res.end(body)
  }

  const readBody = async (req, limit) => {
    const chunks = []
    let bytes = 0
    for await (const chunk of req) {
      bytes += chunk.length
      if (bytes > limit) return { tooLarge: true, bytes }
      chunks.push(chunk)
    }
    return { tooLarge: false, bytes, buffer: Buffer.concat(chunks) }
  }

  const callbackPayloadFor = (record, output) => ({
    job_id: record.jobId,
    status: 'completed',
    workspace: record.workspace ?? owners[record.jobId]?.workspace ?? null,
    working_directory: record.working_directory ?? null,
    report_path: record.report_path ?? null,
    result: output,
    error: null,
    completed_at: nowIso(),
    via: 'doubao_callback',
  })

  const removeCallbackPayload = cb => {
    if (cb.pendingOutput !== undefined) delete cb.pendingOutput
  }

  // Called both from Doubao's POST and from the owner-recording hook when a
  // very fast callback arrived before tools/post-execute had seen the result.
  const deliverCallbackRecord = (record, cb) => {
    const owner = owners[record.job_id]
    if (!owner?.sessionId) return { state: 'waiting-owner' }
    if (delivered[record.job_id]) {
      cb.usedAt ||= nowIso()
      cb.delivered = true
      removeCallbackPayload(cb)
      saveCallbacks()
      return { state: 'duplicate', messageId: delivered[record.job_id].messageId }
    }
    const agent = ctx.agents.get(owner.sessionId)
    if (!agent) {
      pending[record.job_id] = { sessionId: owner.sessionId, payload: record, receivedAt: nowIso() }
      savePending()
      cb.usedAt = nowIso()
      cb.delivered = true
      removeCallbackPayload(cb)
      saveCallbacks()
      audit('notification_queued_no_live_agent', { job_id: record.job_id, session_id: owner.sessionId, status: 'completed', via: 'doubao_callback' })
      return { state: 'queued' }
    }
    let messageId
    try {
      messageId = deliver(record, owner)
    } catch (error) {
      audit('doubao_callback_delivery_failed', { job_id: record.job_id, session_id: owner.sessionId, error: error.message })
      throw error
    }
    cb.usedAt = nowIso()
    cb.delivered = true
    removeCallbackPayload(cb)
    saveCallbacks()
    audit('doubao_callback_injected', { job_id: record.job_id, session_id: owner.sessionId, message_id: messageId, output_chars: record.result.length })
    return { state: 'delivered', messageId }
  }

  // Doubao calls this route with its per-job capability token in the path. It
  // must NOT require the global MCP->Host bridge token: that token never leaves
  // the local bridge processes. The capability is single-job, expires, and can
  // only inject into the Agent that called delegate_task for that job.
  const handleDoubaoCallback = async (req, res, url) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'POST required' })
    let callbackToken
    try { callbackToken = decodeURIComponent(url.pathname.slice('/callback/'.length)) }
    catch { return sendJson(res, 400, { ok: false, error: 'invalid callback capability' }) }
    const cb = callbacks[callbackToken]
    if (!cb || typeof cb.jobId !== 'string') return sendJson(res, 404, { ok: false, error: 'invalid callback capability' })
    if (Date.now() > Number(cb.expiresAt || 0)) {
      audit('doubao_callback_expired', { job_id: cb.jobId })
      return sendJson(res, 410, { ok: false, error: 'callback capability expired; task status is still available via get_task_status' })
    }
    if (delivered[cb.jobId]) {
      cb.usedAt ||= nowIso()
      cb.delivered = true
      saveCallbacks()
      return sendJson(res, 200, { ok: true, delivered: true, duplicate: true, message_id: delivered[cb.jobId].messageId })
    }
    if (cb.pendingOutput === undefined) {
      const body = await readBody(req, 1024 * 1024)
      if (body.tooLarge) return sendJson(res, 413, { ok: false, error: 'payload too large' })
      let output
      const contentType = String(req.headers['content-type'] || '').toLowerCase()
      if (contentType.includes('application/json')) {
        let incoming
        try { incoming = JSON.parse(body.buffer.toString('utf8')) } catch { return sendJson(res, 400, { ok: false, error: 'invalid json' }) }
        output = incoming?.output ?? incoming?.result ?? incoming?.text
      } else {
        output = body.buffer.toString('utf8')
      }
      if (typeof output !== 'string' || !output.trim()) return sendJson(res, 400, { ok: false, error: 'output must be non-empty text' })
      output = limited(output, maxResultChars)
      cb.resultChars = output.length
      cb.receivedAt = nowIso()
      audit('doubao_callback_received', { job_id: cb.jobId, bytes: Buffer.byteLength(output), chars: output.length })
      const owner = owners[cb.jobId]
      if (!owner?.sessionId) {
        cb.pendingOutput = output
        saveCallbacks()
        audit('doubao_callback_waiting_owner', { job_id: cb.jobId })
        return sendJson(res, 202, { ok: true, accepted: true, delivered: false, queued: true, reason: 'owner not recorded yet' })
      }
      let outcome
      try { outcome = deliverCallbackRecord(callbackPayloadFor(cb, output), cb) }
      catch (error) { return sendJson(res, 500, { ok: false, error: `followup failed: ${error.message}` }) }
      if (outcome.state === 'queued') return sendJson(res, 202, { ok: true, accepted: true, delivered: false, queued: true })
      if (outcome.state === 'waiting-owner') return sendJson(res, 202, { ok: true, accepted: true, delivered: false, queued: true })
      return sendJson(res, 200, { ok: true, delivered: true, duplicate: outcome.state === 'duplicate', message_id: outcome.messageId })
    }
    // A retry after the accepted payload was waiting for owner binding.
    let outcome
    try { outcome = deliverCallbackRecord(callbackPayloadFor(cb, cb.pendingOutput), cb) }
    catch (error) { return sendJson(res, 500, { ok: false, error: `followup failed: ${error.message}` }) }
    if (outcome.state === 'waiting-owner') return sendJson(res, 202, { ok: true, accepted: true, delivered: false, queued: true })
    if (outcome.state === 'queued') return sendJson(res, 202, { ok: true, accepted: true, delivered: false, queued: true })
    return sendJson(res, 200, { ok: true, delivered: true, duplicate: outcome.state === 'duplicate', message_id: outcome.messageId })
  }

  const handleRequest = async (req, res) => {
    try {
      const remote = req.socket?.remoteAddress || ''
      if (remote !== '127.0.0.1' && remote !== '::ffff:127.0.0.1' && remote !== '::1') {
        return sendJson(res, 403, { ok: false, error: 'loopback only' })
      }
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      if (url.pathname.startsWith('/callback/')) return await handleDoubaoCallback(req, res, url)
      if (!authorized(req)) return sendJson(res, 401, { ok: false, error: 'unauthorized' })
      if (req.method === 'GET' && url.pathname === '/health') {
        return sendJson(res, 200, { ok: true, service: 'dsh-doubao-bridge-host', pid: process.pid, agents: ctx.agents.list().length })
      }
      if (req.method !== 'POST') return sendJson(res, 404, { ok: false, error: 'not found' })
      if (url.pathname !== '/prepare' && url.pathname !== '/notify') return sendJson(res, 404, { ok: false, error: 'not found' })
      const body = await readBody(req, 2 * 1024 * 1024)
      if (body.tooLarge) return sendJson(res, 413, { ok: false, error: 'payload too large' })
      let incoming
      try { incoming = JSON.parse(body.buffer.toString('utf8')) } catch { return sendJson(res, 400, { ok: false, error: 'invalid json' }) }
      if (!incoming || typeof incoming !== 'object') return sendJson(res, 400, { ok: false, error: 'invalid payload' })
      const jobId = String(incoming.job_id || '')
      if (!/^dbj_[a-z0-9]{6,64}$/.test(jobId)) return sendJson(res, 400, { ok: false, error: 'invalid job_id' })

      if (url.pathname === '/prepare') {
        const ttl = Math.max(5000, Math.min(24 * 60 * 60 * 1000, Number(incoming.ttl_ms) || 35 * 60 * 1000))
        const now = Date.now()
        for (const [key, record] of Object.entries(callbacks)) {
          if (record?.expiresAt && record.expiresAt < now - 60 * 60 * 1000) delete callbacks[key]
        }
        const callbackToken = randomBytes(24).toString('base64url')
        callbacks[callbackToken] = {
          jobId,
          createdAt: nowIso(),
          expiresAt: now + ttl,
          workspace: limited(incoming.workspace, 200),
          working_directory: limited(incoming.working_directory, 1000),
          report_path: limited(incoming.report_path, 1000),
        }
        saveCallbacks()
        const expiresAt = new Date(now + ttl).toISOString()
        audit('callback_prepared', { job_id: jobId, expires_at: expiresAt })
        return sendJson(res, 200, { ok: true, endpoint: `http://127.0.0.1:${port}/callback/${callbackToken}`, expires_at: expiresAt })
      }

      if (!['completed', 'failed', 'timed_out'].includes(incoming.status)) return sendJson(res, 400, { ok: false, error: 'invalid status' })
      const owner = owners[jobId]
      if (!owner?.sessionId) {
        audit('unknown_job', { job_id: jobId })
        return sendJson(res, 404, { ok: false, error: 'unknown job: the DSH tool result has not been recorded yet' })
      }
      if (delivered[jobId]) {
        return sendJson(res, 200, { ok: true, delivered: true, duplicate: true, session_id: delivered[jobId].sessionId })
      }
      const payload = {
        job_id: jobId,
        status: incoming.status,
        workspace: limited(incoming.workspace, 200),
        working_directory: limited(incoming.working_directory, 1000),
        report_path: limited(incoming.report_path, 1000),
        result: limited(incoming.result, maxResultChars),
        error: limited(incoming.error, 2000),
        completed_at: limited(incoming.completed_at, 100),
        via: 'mcp_monitor',
      }
      const agent = ctx.agents.get(owner.sessionId)
      if (!agent) {
        pending[jobId] = { sessionId: owner.sessionId, payload, receivedAt: nowIso() }
        savePending()
        audit('notification_queued_no_live_agent', { job_id: jobId, session_id: owner.sessionId, status: payload.status, via: 'mcp_monitor' })
        return sendJson(res, 202, { ok: true, delivered: false, queued: true, session_id: owner.sessionId })
      }
      try {
        deliver(payload, owner)
      } catch (error) {
        audit('delivery_failed', { job_id: jobId, session_id: owner.sessionId, error: error.message })
        return sendJson(res, 500, { ok: false, error: `followup failed: ${error.message}` })
      }
      return sendJson(res, 200, { ok: true, delivered: true, duplicate: false, session_id: owner.sessionId })
    } catch (error) {
      audit('request_error', { error: error.message })
      return sendJson(res, 500, { ok: false, error: error.message })
    }
  }

  const server = http.createServer((req, res) => { void handleRequest(req, res) })
  ctx.effect(() => {
    server.once('error', error => {
      audit('listen_failed', { error: error.message })
      logWarn(`doubao-bridge: callback server failed: ${error.message}`)
    })
    server.listen(0, '127.0.0.1', () => {
      try {
        port = server.address().port
        saveJson(bridgeFile, { version: 1, port, token, pid: process.pid, startedAt: nowIso() })
        audit('host_ready', { port, pid: process.pid })
      } catch (error) {
        audit('bridge_file_failed', { error: error.message })
      }
    })
    return async () => {
      closing = true
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
      await new Promise(resolve => {
        if (!server.listening) return resolve()
        server.close(() => resolve())
        server.closeAllConnections?.()
      })
      try {
        const current = readJson(bridgeFile, null)
        if (current?.token === token) fs.unlinkSync(bridgeFile)
      } catch {}
      audit('host_stopped', { port })
    }
  }, 'doubao-bridge: loopback callback server')

  // Observe the final tool result after downstream policy listeners. Reading
  // the canonical MCP structuredContent gives us the job id; exec.agent is the
  // exact live DSH Agent whose turn called mcp__doubao__delegate_task.
  ctx.on('tools/post-execute', async (exec, result, next) => {
    const decision = await next()
    try {
      // Only delegate_task creates an ownership record. Read-only tools such
      // as get_task_status also return job_id, but a status query from another
      // session must never steal the original caller's completion route.
      if (!closing && exec?.name === delegateToolName && exec.agent && result?.isError === false) {
        const jobId = findJobId(result)
        if (jobId) {
          const structured = result?.value?.structuredContent
          owners[jobId] = {
            sessionId: String(exec.agent.id),
            workspace: structured?.workspace ?? null,
            tool: exec.name,
            recordedAt: nowIso(),
          }
          saveOwners()
          audit('job_owner_recorded', { job_id: jobId, session_id: String(exec.agent.id), workspace: owners[jobId].workspace })
          for (const cb of Object.values(callbacks)) {
            if (cb?.jobId !== jobId || typeof cb.pendingOutput !== 'string' || delivered[jobId]) continue
            try {
              const outcome = deliverCallbackRecord(callbackPayloadFor(cb, cb.pendingOutput), cb)
              audit('callback_flushed_after_owner_recorded', { job_id: jobId, state: outcome.state })
            } catch (error) {
              audit('callback_flush_failed', { job_id: jobId, error: error.message })
            }
          }
        }
      }
    } catch (error) {
      audit('owner_record_failed', { error: error.message })
    }
    return decision
  })

  ctx.on('agent/created', payload => {
    const agent = payload?.agent
    if (!agent) return
    const timer = setTimeout(() => {
      timers.delete(timer)
      flushPendingFor(agent)
    }, 100)
    timers.add(timer)
  })
}
