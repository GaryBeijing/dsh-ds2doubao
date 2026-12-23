import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../index.js'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

test('job-scoped Doubao callback injects exactly once into the mapped DSH agent', async t => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-doubao-host-test-'))
  const handlers = new Map()
  const messages = []
  const attackerMessages = []
  const agent = {
    id: 'session-original',
    followup() { throw new Error('completion must use steer(), not next-turn followup()') },
    steer: message => { messages.push(message) },
  }
  const attacker = {
    id: 'session-other',
    followup() { throw new Error('unexpected followup') },
    steer: message => { attackerMessages.push(message) },
  }
  const disposers = []
  const routes = []
  const ctx = {
    logger: { info() {}, warn() {} },
    effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d) },
    on(event, fn) { handlers.set(event, fn) },
    agents: { get(id) { return id === agent.id ? agent : id === attacker.id ? attacker : undefined }, list() { return [agent, attacker] } },
    webServer: { register(route) { routes.push(route); return () => { const i = routes.indexOf(route); if (i >= 0) routes.splice(i, 1) } } },
  }
  apply(ctx, { stateDir, serverName: 'doubao', maxResultChars: 8000 })
  t.after(async () => {
    for (const dispose of disposers) { try { await dispose?.() } catch {} }
    fs.rmSync(stateDir, { recursive: true, force: true })
  })

  let bridge
  for (let i = 0; i < 100; i++) {
    try { bridge = JSON.parse(fs.readFileSync(path.join(stateDir, 'bridge.json'), 'utf8')); if (bridge.port) break } catch {}
    await sleep(50)
  }
  assert.ok(bridge?.port && bridge?.token, 'host callback server should publish its loopback port and bridge token')
  const globalHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${bridge.token}` }

  const jobId = 'dbj_abcdef1234567890'
  const reportPath = 'D:\\work\\.dsh-bridge\\dbj_abcdef1234567890\\report.txt'
  const preparedResponse = await fetch(`http://127.0.0.1:${bridge.port}/prepare`, {
    method: 'POST', headers: globalHeaders, body: JSON.stringify({ job_id: jobId, workspace: '测试工作区', working_directory: 'D:\\work', report_path: reportPath, ttl_ms: 60000 }),
  })
  assert.equal(preparedResponse.status, 200)
  const prepared = await preparedResponse.json()
  assert.match(prepared.endpoint, /^http:\/\/127\.0\.0\.1:\d+\/callback\/[A-Za-z0-9_-]+$/)

  const report = '豆包回传的最终报告\n17*23=391\n第二行中文与符号：✅'
  // Doubao can finish before tools/post-execute has bound a fast job to its
  // calling Agent. The callback must be accepted and then flushed by the hook.
  const early = await fetch(prepared.endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ output: report }) })
  assert.equal(early.status, 202)
  assert.equal((await early.json()).queued, true)
  assert.equal(messages.length, 0)

  const postExecute = handlers.get('tools/post-execute')
  assert.equal(typeof postExecute, 'function')
  await postExecute(
    { name: 'mcp__doubao__delegate_task', agent },
    { isError: false, value: { structuredContent: { job_id: jobId, workspace: '测试工作区' } } },
    async () => ({ decision: 'accept' }),
  )
  assert.equal(messages.length, 1)
  assert.equal(messages[0].role, 'user')
  assert.equal(messages[0].source.kind, 'doubao-bridge')
  assert.match(messages[0].id, /^[0-9a-f-]{36}$/)
  assert.ok(messages[0].content[0].text.includes('[豆包子智能体任务完成通知]'))
  assert.ok(messages[0].content[0].text.includes(`报告文件：${reportPath}`))
  assert.equal(messages[0].content[0].text.includes('回传方式：'), false)
  assert.equal(messages[0].content[0].text.includes('get_task_status'), false)
  assert.ok(messages[0].content[0].text.includes('工作区：测试工作区'))
  assert.ok(messages[0].content[0].text.includes(`任务 ID：${jobId}`))
  assert.ok(messages[0].content[0].text.includes(report))
  assert.equal(JSON.parse(fs.readFileSync(path.join(stateDir, 'host-delivered.json'), 'utf8'))[jobId].reportPath, reportPath)

  // A retry of the same capability is idempotent and never injects twice.
  const duplicate = await fetch(prepared.endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ output: 'should be ignored' }) })
  assert.equal(duplicate.status, 200)
  const duplicateBody = await duplicate.json()
  assert.equal(duplicateBody.duplicate, true)
  assert.equal(messages.length, 1)
  assert.equal(messages[0].content[0].text.includes('should be ignored'), false)

  const invalid = await fetch(`http://127.0.0.1:${bridge.port}/callback/not-a-real-capability`, { method: 'POST', body: 'x' })
  assert.equal(invalid.status, 404)
  assert.equal(messages.length, 1)

  // Read-only get_task_status results also contain job_id. They must not be
  // able to re-route an original job's capability to another DSH session.
  const jobId2 = 'dbj_secondjob123456'
  const prep2 = await (await fetch(`http://127.0.0.1:${bridge.port}/prepare`, {
    method: 'POST', headers: globalHeaders, body: JSON.stringify({ job_id: jobId2, workspace: '测试工作区2' }),
  })).json()
  await postExecute(
    { name: 'mcp__doubao__delegate_task', agent },
    { isError: false, value: { structuredContent: { job_id: jobId2, workspace: '测试工作区2' } } },
    async () => ({ decision: 'accept' }),
  )
  await postExecute(
    { name: 'mcp__doubao__get_task_status', agent: attacker },
    { isError: false, value: { structuredContent: { job_id: jobId2, status: 'running' } } },
    async () => ({ decision: 'accept' }),
  )
  const second = await fetch(prep2.endpoint, { method: 'POST', headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: '第二个任务的纯文本报告' })
  assert.equal(second.status, 200)
  assert.equal(messages.length, 2)
  assert.equal(attackerMessages.length, 0)
  assert.ok(messages[1].content[0].text.includes('第二个任务的纯文本报告'))
})

test('four concurrent job callbacks are delivered independently through steer without mixing outputs', async t => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-doubao-concurrent-test-'))
  const handlers = new Map()
  const messages = []
  const agent = {
    id: 'session-concurrent',
    followup() { throw new Error('concurrent completion must use steer()') },
    steer: message => { messages.push(message) },
  }
  const disposers = []
  const routes = []
  const ctx = {
    logger: { info() {}, warn() {} },
    effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d) },
    on(event, fn) { handlers.set(event, fn) },
    agents: { get(id) { return id === agent.id ? agent : undefined }, list() { return [agent] } },
    webServer: { register(route) { routes.push(route); return () => { const i = routes.indexOf(route); if (i >= 0) routes.splice(i, 1) } } },
  }
  apply(ctx, { stateDir, serverName: 'doubao', maxResultChars: 8000 })
  t.after(async () => {
    try { for (const dispose of disposers) { try { await dispose?.() } catch {} } } finally { fs.rmSync(stateDir, { recursive: true, force: true }) }
  })
  let bridge
  for (let i = 0; i < 100; i++) {
    try { bridge = JSON.parse(fs.readFileSync(path.join(stateDir, 'bridge.json'), 'utf8')); if (bridge.port) break } catch {}
    await sleep(50)
  }
  assert.ok(bridge?.port && bridge?.token)
  const globalHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${bridge.token}` }
  const postExecute = handlers.get('tools/post-execute')
  const jobs = ['dbj_concurrentone1', 'dbj_concurrenttwo2', 'dbj_concurrentthre3', 'dbj_concurrentfour4']
  const prepared = []
  for (const jobId of jobs) {
    const r = await fetch(`http://127.0.0.1:${bridge.port}/prepare`, {
      method: 'POST', headers: globalHeaders, body: JSON.stringify({ job_id: jobId, workspace: '并行测试项目', working_directory: 'D:\\work\\parallel', ttl_ms: 60000 }),
    })
    assert.equal(r.status, 200)
    prepared.push(await r.json())
    await postExecute(
      { name: 'mcp__doubao__delegate_task', agent },
      { isError: false, value: { structuredContent: { job_id: jobId, workspace: '并行测试项目' } } },
      async () => ({ decision: 'accept' }),
    )
  }
  const payloads = ['任务一的独立报告：ALPHA-17', '任务二的独立报告：BRAVO-29', '任务三的独立报告：CHARLIE-43', '任务四的独立报告：DELTA-61']
  const responses = await Promise.all(prepared.map((p, i) => fetch(p.endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ output: payloads[i] }),
  })))
  for (const r of responses) assert.equal(r.status, 200)
  assert.equal(messages.length, 4)
  assert.equal(new Set(messages.map(m => m.id)).size, 4)
  for (let i = 0; i < 4; i++) {
    const text = messages[i].content[0].text
    assert.ok(text.includes(`任务 ID：${jobs[i]}`), 'each completion keeps its own job id')
    assert.ok(text.includes(payloads[i]), 'each completion keeps its own report')
    for (let j = 0; j < 4; j++) if (j !== i) assert.equal(text.includes(payloads[j]), false, 'reports must not leak across jobs')
  }
  const delivered = JSON.parse(fs.readFileSync(path.join(stateDir, 'host-delivered.json'), 'utf8'))
  for (let i = 0; i < 4; i++) {
    assert.equal(delivered[jobs[i]].result, payloads[i])
    assert.equal(delivered[jobs[i]].messageId, messages[i].id)
  }
  // Retrying all four callbacks concurrently stays idempotent.
  const retry = await Promise.all(prepared.map((p, i) => fetch(p.endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ output: `DUPLICATE-${i}` }),
  })))
  for (const r of retry) { assert.equal(r.status, 200); assert.equal((await r.json()).duplicate, true) }
  assert.equal(messages.length, 4)
})

test('long reports are bounded in the injected context and keep the saved report path', async t => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-doubao-long-report-test-'))
  const handlers = new Map()
  const messages = []
  const agent = {
    id: 'session-long-report',
    steer: message => { messages.push(message) },
  }
  const disposers = []
  const ctx = {
    logger: { info() {}, warn() {} },
    effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d) },
    on(event, fn) { handlers.set(event, fn) },
    agents: { get(id) { return id === agent.id ? agent : undefined }, list() { return [agent] } },
    webServer: { register() { return () => {} } },
  }
  apply(ctx, { stateDir, serverName: 'doubao', maxResultChars: 1000 })
  t.after(async () => {
    for (const dispose of disposers) { try { await dispose?.() } catch {} }
    fs.rmSync(stateDir, { recursive: true, force: true })
  })
  let bridge
  for (let i = 0; i < 100; i++) {
    try { bridge = JSON.parse(fs.readFileSync(path.join(stateDir, 'bridge.json'), 'utf8')); if (bridge.port) break } catch {}
    await sleep(50)
  }
  assert.ok(bridge?.port && bridge?.token)
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${bridge.token}` }
  const jobId = 'dbj_longreport123456'
  const reportPath = `D:\\work\\.dsh-bridge\\${jobId}\\report.txt`
  const prepared = await (await fetch(`http://127.0.0.1:${bridge.port}/prepare`, {
    method: 'POST', headers, body: JSON.stringify({ job_id: jobId, workspace: '长报告验收', working_directory: 'D:\\work', report_path: reportPath }),
  })).json()
  await handlers.get('tools/post-execute')(
    { name: 'mcp__doubao__delegate_task', agent },
    { isError: false, value: { structuredContent: { job_id: jobId, workspace: '长报告验收' } } },
    async () => ({ decision: 'accept' }),
  )
  const report = `LONG_REPORT_BEGIN\n${'长'.repeat(1500)}\nLONG_REPORT_END`
  const response = await fetch(prepared.endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ output: report }),
  })
  assert.equal(response.status, 200)
  assert.equal(messages.length, 1)
  const text = messages[0].content[0].text
  assert.ok(text.includes(`报告文件：${reportPath}`))
  assert.ok(text.includes('过长已截断'))
  assert.ok(text.length < 2500, 'injected context stays bounded')
  assert.equal(text.includes('LONG_REPORT_END'), false)
  const delivered = JSON.parse(fs.readFileSync(path.join(stateDir, 'host-delivered.json'), 'utf8'))[jobId]
  assert.ok(delivered.result.length < report.length)
  assert.equal(delivered.reportPath, reportPath)
})
