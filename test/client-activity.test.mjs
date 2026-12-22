import test from 'node:test'
import assert from 'node:assert/strict'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

test('client activity renders native-subagent-style running and settled rows with live titles, states and hover details', async t => {
  let definition
  const previousWindow = globalThis.window
  const previousFetch = globalThis.fetch
  globalThis.window = { __ModuleLoader__: { load(def) { definition = def } } }
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
    if (previousFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = previousFetch
  })
  await import('../client.js?case=roster')
  assert.equal(definition.id, '@local/dsh-doubao-bridge')
  const React = { createElement: (...args) => args }
  const plugin = definition.factory(name => {
    assert.equal(name, 'react')
    return React
  })
  assert.deepEqual(plugin.inject, ['slots'])

  const slotRegistrations = []
  let activity
  let disposerCalls = 0
  const ctx = {
    slots: {
      inject(_slot, callback) { callback(); return () => {} },
      register(options, component) { slotRegistrations.push({ options, component }); return () => {} },
    },
    inject(deps, callback) {
      assert.deepEqual(deps, ['sessionPanelActivities'])
      callback({
        effect(fn) { const dispose = fn(); return dispose },
        sessionPanelActivities: {
          register(registration) { activity = registration; return () => { disposerCalls++ } },
        },
      })
      return () => {}
    },
  }
  plugin.apply(ctx)
  assert.ok(activity, 'activity registered')
  assert.equal(activity.id, 'doubao-tasks')
  assert.equal(activity.title(), '豆包任务')
  assert.equal(activity.uncounted, true)
  assert.equal(activity.order, 310)
  assert.ok(slotRegistrations.some(r => r.options.name === 'conversation.session.panel.activity.icon' && r.options.key === 'doubao-tasks'))

  let payload = {
    ok: true,
    sessions: {
      'session-a': [
        { job_id: 'dbj_jobone', status: 'running', title: '分析需求', workspace: '项目甲', model: 'DeepSeek V4.1 Flash', reasoning_effort: '高', sent_at: '2026-12-22T14:00:00.000Z', finished_at: null, duration_ms: null, error: null },
        { job_id: 'dbj_jobtwo', status: 'done', title: '整理报告', workspace: '项目甲', model: 'DeepSeek V4.1 Flash', reasoning_effort: '高', sent_at: '2026-12-22T14:00:01.000Z', finished_at: '2026-12-22T14:01:01.000Z', duration_ms: 60000, error: null },
        { job_id: 'dbj_jobfour', status: 'failed', title: '超时示例', workspace: '项目甲', model: '豆包 2.1 Lite', reasoning_effort: '低', sent_at: '2026-12-22T14:00:02.000Z', finished_at: '2026-12-22T14:00:12.000Z', duration_ms: 10000, error: '等待豆包主动回调超时' },
      ],
      'session-b': [
        { job_id: 'dbj_jobthree', status: 'running', workspace: '项目乙', sent_at: '2026-12-22T14:00:02.000Z' },
      ],
    },
  }
  const fetchCalls = []
  globalThis.fetch = async (url, options) => {
    fetchCalls.push({ url, options })
    return { ok: true, status: 200, json: async () => structuredClone(payload) }
  }

  const a = activity.observe('session-a')
  const b = activity.observe('session-b')
  assert.deepEqual(a.getSnapshot(), [], 'no items before first fetch')
  let aChanges = 0
  let bChanges = 0
  const offA = a.subscribe(() => { aChanges++ })
  const offB = b.subscribe(() => { bChanges++ })
  await sleep(30)
  assert.equal(fetchCalls.length, 1)
  assert.equal(fetchCalls[0].url, '/__dsh_doubao_bridge/activity')
  assert.equal(fetchCalls[0].options.cache, 'no-store')
  assert.ok(aChanges >= 1)
  assert.ok(bChanges >= 1)
  const itemsA = a.getSnapshot()
  assert.equal(itemsA.length, 3)
  assert.deepEqual(itemsA.map(i => i.id), ['dbj_jobone', 'dbj_jobtwo', 'dbj_jobfour'])
  assert.deepEqual(itemsA.map(i => i.status), ['running', 'done', 'failed'])
  assert.deepEqual(itemsA.map(i => i.text), ['分析需求', '整理报告', '超时示例'])
  assert.equal(itemsA[0].time, Date.parse('2026-12-22T14:00:00.000Z'))
  assert.equal(itemsA[0].details.title, '分析需求')
  assert.equal(itemsA[0].details.statusText, '运行中 · 豆包')
  assert.deepEqual(itemsA[0].details.description, ['工作区：项目甲', '模型：DeepSeek V4.1 Flash · 高'])
  assert.equal(itemsA[0].details.usage, undefined)
  assert.equal(itemsA[1].time, Date.parse('2026-12-22T14:01:01.000Z'), 'settled rows use the finish time')
  assert.equal(itemsA[1].details.statusText, '已完成 · 豆包')
  assert.deepEqual(itemsA[1].details.usage, { durationMs: 60000 })
  assert.equal(itemsA[2].details.statusText, '失败 · 豆包')
  assert.equal(itemsA[2].details.description.includes('错误：等待豆包主动回调超时'), true)
  assert.deepEqual(itemsA[2].details.usage, { durationMs: 10000 })
  assert.equal(b.getSnapshot().length, 1)
  assert.equal(b.getSnapshot()[0].id, 'dbj_jobthree')
  assert.equal(b.getSnapshot()[0].text, '项目乙')

  // When the roster has no rows (including when the status route is unavailable),
  // item lists collapse to the shared empty snapshot.
  payload = { ok: true, sessions: {} }
  await sleep(900)
  assert.deepEqual(a.getSnapshot(), [])
  assert.deepEqual(b.getSnapshot(), [])
  offA()
  offB()
  const callsAfterUnsubscribe = fetchCalls.length
  await sleep(900)
  assert.equal(fetchCalls.length, callsAfterUnsubscribe, 'polling stops after the last observer leaves')
})

test('client activity clears stale indicators when the status route fails', async t => {
  let definition
  const previousWindow = globalThis.window
  const previousFetch = globalThis.fetch
  globalThis.window = { __ModuleLoader__: { load(def) { definition = def } } }
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
    if (previousFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = previousFetch
  })
  await import('../client.js?case=failure')
  const plugin = definition.factory(() => ({ createElement: (...args) => args }))
  let activity
  plugin.apply({
    slots: { inject(_slot, cb) { cb(); return () => {} }, register() { return () => {} } },
    inject(_deps, cb) {
      cb({ effect(fn) { return fn() }, sessionPanelActivities: { register(a) { activity = a; return () => {} } } })
      return () => {}
    },
  })
  let fail = false
  globalThis.fetch = async () => {
    if (fail) return { ok: false, status: 503, json: async () => ({}) }
    return { ok: true, status: 200, json: async () => ({ ok: true, sessions: { s: [{ job_id: 'dbj_x', status: 'running', workspace: 'P', sent_at: new Date().toISOString() }] } }) }
  }
  const observer = activity.observe('s')
  const off = observer.subscribe(() => {})
  await sleep(30)
  assert.equal(observer.getSnapshot().length, 1)
  fail = true
  await sleep(900)
  assert.deepEqual(observer.getSnapshot(), [], 'failed poll clears stale running items')
  off()
})
