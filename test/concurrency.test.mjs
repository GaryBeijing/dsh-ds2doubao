import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DoubaoDriver } from '../server/doubao.mjs'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-doubao-concurrency-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function directStubDriver(t, { maxConcurrent = 2, callback = true } = {}) {
  const driver = new DoubaoDriver({ stateDir: tempDir(t), maxConcurrent, ui: {}, logger: () => {} })
  driver.ensureResumed = () => {}
  driver.snapshot = async () => ({ nodes: [{ type: 'Button', name: '测试项目 项目主页 新对话 更多' }] })
  driver.openNewConversation = async () => ({ nodes: [] })
  driver.applyModelPreferences = async () => ({ model: '测试模型', reasoning_effort: '低', selector_text: '测试模型 低' })
  driver.prepareDirectCallback = async job => callback
    ? { mode: 'direct', script_path: `D:\\work\\.dsh-bridge\\${job.job_id}\\complete.ps1`, report_path: `D:\\work\\.dsh-bridge\\${job.job_id}\\report.txt`, outbox_dir: 'D:\\work' }
    : null
  driver.submitTask = async () => ({ baseline: { version: 2 }, sentAt: new Date().toISOString() })
  driver.watchJob = async () => {}
  return driver
}

test('default capacity is four and delegateTask accepts up to maxConcurrent direct jobs in one project', async t => {
  const defaultDriver = new DoubaoDriver({ stateDir: tempDir(t), ui: {}, logger: () => {} })
  assert.equal(defaultDriver.maxConcurrent, 4)
  defaultDriver.ui.close?.()

  const driver = directStubDriver(t, { maxConcurrent: 2 })
  const a = await driver.delegateTask({ workspace: '测试项目', prompt: '任务 A', workingDirectory: 'D:\\work' })
  assert.equal(a.active_jobs, 1)
  assert.equal(a.max_concurrency, 2)
  assert.equal(a.callback_mode, 'direct')
  const b = await driver.delegateTask({ workspace: '测试项目', prompt: '任务 B', workingDirectory: 'D:\\work' })
  assert.equal(b.active_jobs, 2)
  assert.notEqual(a.job_id, b.job_id)
  assert.equal(driver.jobs[a.job_id].status, 'running')
  assert.equal(driver.jobs[b.job_id].status, 'running')
  await assert.rejects(
    () => driver.delegateTask({ workspace: '测试项目', prompt: '任务 C', workingDirectory: 'D:\\work' }),
    error => error.message.includes('并发任务已达上限 2') && error.message.includes(a.job_id) && error.message.includes(b.job_id),
  )
  assert.equal(driver.activeJobs().length, 2)
  assert.equal(Object.keys(driver.jobs).length, 2)
})

test('a fallback UI-monitored job blocks parallel submissions; concurrent direct jobs are required', async t => {
  const driver = directStubDriver(t, { maxConcurrent: 4, callback: false })
  const first = await driver.delegateTask({ workspace: '测试项目', prompt: '走界面监视的任务', workingDirectory: 'D:\\work' })
  assert.equal(first.callback_mode, 'ui_monitor')
  await assert.rejects(
    () => driver.delegateTask({ workspace: '测试项目', prompt: '第二个任务', workingDirectory: 'D:\\work' }),
    /界面监视兜底.*无法与其它任务并发/,
  )

  const driver2 = directStubDriver(t, { maxConcurrent: 4, callback: true })
  const a = await driver2.delegateTask({ workspace: '测试项目', prompt: 'direct A', workingDirectory: 'D:\\work' })
  assert.equal(a.callback_mode, 'direct')
  driver2.prepareDirectCallback = async () => null
  await assert.rejects(
    () => driver2.delegateTask({ workspace: '测试项目', prompt: '没有 direct 的第二个任务', workingDirectory: 'D:\\work' }),
    /并发任务必须使用独立 HTTP 回调/,
  )
  assert.deepEqual(driver2.activeJobs().map(j => j.job_id), [a.job_id])
})

test('direct watcher finalizes from the Host delivery receipt without touching the Doubao UI', async t => {
  const dir = tempDir(t)
  let uiTouched = false
  const driver = new DoubaoDriver({
    stateDir: dir, maxConcurrent: 4, pollMs: 100, taskTimeoutMs: 5000, logger: () => {},
    ui: { snapshot() { uiTouched = true; throw new Error('UI must not be used for direct callbacks') }, close() {} },
  })
  const jobId = 'dbj_concurrentreceipt1'
  driver.jobs[jobId] = {
    job_id: jobId, status: 'running', workspace: '测试项目', prompt: 'x', baseline: { version: 2 },
    callback: { mode: 'direct' }, notification: { state: 'pending', attempts: 0, error: null }, result: null,
  }
  driver.activeJobIds.add(jobId)
  driver.saveJobs()
  fs.writeFileSync(path.join(dir, 'host-delivered.json'), JSON.stringify({
    [jobId]: {
      sessionId: 'session-test', deliveredAt: '2026-12-22T13:00:00.000Z', status: 'completed',
      via: 'doubao_callback', messageId: 'message-test', result: '并行任务独立结果 42',
      completedAt: '2026-12-22T12:59:59.000Z', error: null,
    },
  }))
  await driver.watchJob(jobId)
  assert.equal(uiTouched, false)
  assert.equal(driver.jobs[jobId].status, 'completed')
  assert.equal(driver.jobs[jobId].result, '并行任务独立结果 42')
  assert.equal(driver.jobs[jobId].notification.state, 'delivered')
  assert.equal(driver.jobs[jobId].notification.via, 'doubao_callback')
  assert.equal(driver.jobs[jobId].notification.message_id, 'message-test')
  assert.equal(driver.activeJobs().length, 0)
})

test('ensureResumed restores every unfinished job, not only one active slot', async t => {
  const dir = tempDir(t)
  const stored = {}
  for (const id of ['dbj_resumeone1234', 'dbj_resumetwo5678', 'dbj_resumethree90']) {
    stored[id] = { job_id: id, status: 'running', callback: { mode: 'direct' }, baseline: { version: 2 }, notification: { state: 'pending' } }
  }
  fs.writeFileSync(path.join(dir, 'jobs.json'), JSON.stringify(stored))
  const driver = new DoubaoDriver({ stateDir: dir, maxConcurrent: 4, ui: {}, logger: () => {} })
  const started = []
  driver.watchJob = async id => { started.push(id); await sleep(5) }
  driver.ensureResumed()
  assert.deepEqual(started.sort(), Object.keys(stored).sort())
  assert.equal(driver.activeJobs().length, 3)
})

test('four simultaneous delegate_task calls reserve four slots but serialize all UI setup', async t => {
  const driver = directStubDriver(t, { maxConcurrent: 4 })
  let uiDepth = 0
  let maxUiDepth = 0
  const uiStep = async (ms = 12) => {
    uiDepth++
    maxUiDepth = Math.max(maxUiDepth, uiDepth)
    await sleep(ms)
    uiDepth--
  }
  driver.openNewConversation = async () => { await uiStep(); return { nodes: [] } }
  driver.applyModelPreferences = async () => { await uiStep(); return { model: '测试模型', reasoning_effort: '低', selector_text: '测试模型 低' } }
  driver.submitTask = async () => { await uiStep(); return { baseline: { version: 2 }, sentAt: new Date().toISOString() } }
  const results = await Promise.all([1, 2, 3, 4].map(i =>
    driver.delegateTask({ workspace: '测试项目', prompt: `并发提交 ${i}`, workingDirectory: 'D:\\work' })))
  assert.equal(results.length, 4)
  assert.equal(new Set(results.map(r => r.job_id)).size, 4)
  assert.equal(results[3].active_jobs, 4)
  assert.equal(maxUiDepth, 1, 'UI preparation must be serialized even when MCP requests arrive together')
  assert.equal(driver.activeJobs().length, 4)
  await assert.rejects(
    () => driver.delegateTask({ workspace: '测试项目', prompt: '第五个', workingDirectory: 'D:\\work' }),
    /并发任务已达上限 4/,
  )
})
