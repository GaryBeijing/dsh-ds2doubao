import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply, inject, summarizeTaskTitle } from '../index.js'
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

test('task titles are concise native-style subjects derived from the first sentence', () => {
  assert.equal(summarizeTaskTitle('请完成UI徽标验收：\nSECRET BODY'), 'UI徽标验收')
  assert.equal(summarizeTaskTitle('这是并行任务 LONG-8。请创建文件。'), '并行任务 LONG-8')
  assert.equal(summarizeTaskTitle('请完成默认模型路由验收：写三行。'), '默认模型路由验收')
  assert.equal(summarizeTaskTitle('计算17 × 23，创建result.txt'), '计算17 × 23，创建result.txt')
  assert.equal(summarizeTaskTitle('   '), '豆包任务')
  assert.equal(summarizeTaskTitle('# 标题\n正文细节').startsWith('标题'), true)
  assert.equal(summarizeTaskTitle('在当前项目完成验收在当前项目完成验收，并回读结果'), '在当前项目完成验收')
  assert.equal(summarizeTaskTitle('长'.repeat(100)).length, 60)
})

test('Host exposes a native-subagent-style per-session activity roster with active rows and settled history', async t => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-doubao-activity-test-'))
  const t0 = '2026-12-22T14:00:00.000Z'
  const t1 = '2026-12-22T14:00:10.000Z'
  const t2 = '2026-12-22T14:00:20.000Z'
  const t3 = '2026-12-22T14:00:30.000Z'
  const t4 = '2026-12-22T14:00:40.000Z'
  const t5 = '2026-12-22T14:00:50.000Z'
  const jobs = {
    dbj_runningmine1: { job_id: 'dbj_runningmine1', status: 'running', workspace: '项目甲', model: 'DeepSeek V4.1 Flash', reasoning_effort: '高', prompt: '请完成UI徽标验收：\nSECRET PROMPT BODY', result: null, sent_at: t0 },
    dbj_runningother2: { job_id: 'dbj_runningother2', status: 'running', workspace: '项目乙', prompt: '这是并行任务 LONG-8。请创建文件。', sent_at: t0 },
    dbj_donejob000003: { job_id: 'dbj_donejob000003', status: 'completed', workspace: '项目甲', prompt: '请完成默认模型路由验收：写三行。', result: 'done', sent_at: t0, completed_at: t1 },
    dbj_delivered004: { job_id: 'dbj_delivered004', status: 'running', workspace: '项目甲', prompt: '请完成后台任务验收：写文件。', sent_at: t2 },
    dbj_noowner000005: { job_id: 'dbj_noowner000005', status: 'running', workspace: '项目甲', prompt: 'not recorded owner', sent_at: t0 },
    dbj_failed000006: { job_id: 'dbj_failed000006', status: 'timed_out', workspace: '项目甲', prompt: '计算一个超时任务', sent_at: t4, updated_at: t5 },
  }
  const owners = {
    dbj_runningmine1: { sessionId: 'session-mine', workspace: '项目甲' },
    dbj_runningother2: { sessionId: 'session-other', workspace: '项目乙' },
    dbj_donejob000003: { sessionId: 'session-mine', workspace: '项目甲' },
    dbj_delivered004: { sessionId: 'session-mine', workspace: '项目甲' },
    dbj_failed000006: { sessionId: 'session-mine', workspace: '项目甲' },
  }
  fs.writeFileSync(path.join(stateDir, 'jobs.json'), JSON.stringify(jobs))
  fs.writeFileSync(path.join(stateDir, 'host-owners.json'), JSON.stringify(owners))
  fs.writeFileSync(path.join(stateDir, 'host-delivered.json'), JSON.stringify({
    dbj_delivered004: { sessionId: 'session-mine', deliveredAt: t3, completedAt: t3, status: 'completed' },
    dbj_failed000006: { sessionId: 'session-mine', deliveredAt: t5, status: 'timed_out', error: '等待豆包超时测试' },
  }))
  const routes = []
  const disposers = []
  const ctx = {
    logger: { info() {}, warn() {} },
    effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d) },
    on() {},
    webServer: { register(route) { routes.push(route); return () => { const i = routes.indexOf(route); if (i >= 0) routes.splice(i, 1) } } },
  }
  t.after(async () => {
    for (const dispose of disposers) { try { await dispose?.() } catch {} }
    fs.rmSync(stateDir, { recursive: true, force: true })
  })
  assert.ok(inject.includes('webServer'))
  apply(ctx, { stateDir, serverName: 'doubao', maxResultChars: 24000 })
  for (let i = 0; i < 100; i++) {
    try { if (JSON.parse(fs.readFileSync(path.join(stateDir, 'bridge.json'), 'utf8')).port) break } catch {}
    await sleep(20)
  }
  const route = routes.find(r => r.path === '/__dsh_doubao_bridge/activity')
  assert.ok(route, 'activity route registered')
  assert.equal(route.kind, 'exact')
  assert.equal(route.auth, 'anonymous')
  const response = await route.resource(new Request('http://127.0.0.1/__dsh_doubao_bridge/activity'))
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type'), /application\/json/)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const body = await response.json()
  assert.equal(body.ok, true)
  assert.deepEqual(Object.keys(body.sessions).sort(), ['session-mine', 'session-other'])
  const mine = body.sessions['session-mine']
  assert.equal(mine.length, 4, 'one running row, two delivered done rows and one failed history row')
  const byId = Object.fromEntries(mine.map(row => [row.job_id, row]))
  assert.equal(mine[0].job_id, 'dbj_runningmine1', 'running rows sort first')
  assert.deepEqual(byId.dbj_runningmine1, {
    job_id: 'dbj_runningmine1', status: 'running', title: 'UI徽标验收', workspace: '项目甲',
    model: 'DeepSeek V4.1 Flash', reasoning_effort: '高', sent_at: t0, finished_at: null, duration_ms: null, error: null,
  })
  assert.equal(byId.dbj_donejob000003.status, 'done')
  assert.equal(byId.dbj_donejob000003.title, '默认模型路由验收')
  assert.equal(byId.dbj_donejob000003.finished_at, t1)
  assert.equal(byId.dbj_donejob000003.duration_ms, 10000)
  assert.equal(byId.dbj_delivered004.status, 'done')
  assert.equal(byId.dbj_delivered004.title, '后台任务验收')
  assert.equal(byId.dbj_delivered004.finished_at, t3)
  assert.equal(byId.dbj_delivered004.duration_ms, 10000)
  assert.equal(byId.dbj_failed000006.status, 'failed')
  assert.equal(byId.dbj_failed000006.finished_at, t5)
  assert.equal(byId.dbj_failed000006.duration_ms, 10000)
  assert.equal(byId.dbj_failed000006.error, '等待豆包超时测试')
  assert.equal(byId.dbj_noowner000005, undefined, 'jobs without a recorded owner are never attributed to a session')
  assert.equal(body.sessions['session-other'][0].title, '并行任务 LONG-8')
  const serialized = JSON.stringify(body)
  assert.equal(serialized.includes('SECRET PROMPT BODY'), false, 'full prompt body must not leak')
  assert.equal(serialized.includes('"result"'), false, 'result field must not leak to the status route')
  assert.equal(serialized.includes('write file result'), false)
})
