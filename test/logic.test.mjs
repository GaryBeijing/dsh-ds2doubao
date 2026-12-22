import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  buildSubagentPrompt,
  buildCallbackScript,
  MODEL_CAPABILITIES,
  DEFAULT_MODEL_POLICY,
  selectDefaultModelPreference,
  resolveModelCapability,
  normalizeReasoningInput,
  parseModelButtonName,
  isPromptEchoText,
  markersFor,
  projectNames,
  visibleTextNodes,
  DoubaoDriver,
} from '../server/doubao.mjs'

const jobId = 'dbj_0123456789abcdef'
const markers = markersFor(jobId)

function text(name, parent, extra = {}) {
  return { id: 1, type: 'Text', name, offscreen: false, path: `${parent}.0`, ...extra }
}

function withDriver(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-doubao-test-'))
  const driver = new DoubaoDriver({ stateDir: dir, ui: {}, logger: () => {} })
  try { return fn(driver) }
  finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

test('markers are job-specific and use the verified square-bracket protocol', () => {
  assert.deepEqual(markers, {
    begin: '[[DSH_RESULT_BEGIN:dbj_0123456789abcdef]]',
    end: '[[DSH_TASK_DONE:dbj_0123456789abcdef]]',
  })
  assert.notEqual(markersFor('dbj_other').end, markers.end)
})

test('task prompt wraps the user request as a DSH sub-agent with the result protocol', () => {
  const prompt = buildSubagentPrompt('读取 README，然后写 summary.txt。', jobId, '示例工作区', 'D:\\work\\demo')
  assert.match(prompt, /DeepSeek Harness（DSH）主智能体委派的子智能体/)
  assert.ok(prompt.includes('读取 README，然后写 summary.txt。'))
  assert.ok(prompt.includes('D:\\work\\demo'))
  assert.ok(prompt.includes(markers.begin))
  assert.ok(prompt.includes(markers.end))
  assert.match(prompt, /不要只给计划或示例/)
  assert.match(prompt, /实际完成/)
})

test('direct-callback prompt includes the scoped report file and generated PowerShell command', () => {
  const prompt = buildSubagentPrompt('汇总周报。', jobId, '周报工作区', 'D:\\work\\weekly', {
    reportPath: 'D:\\work\\weekly\\.dsh-bridge\\dbj_0123456789abcdef\\report.txt',
    scriptPath: 'D:\\work\\weekly\\.dsh-bridge\\dbj_0123456789abcdef\\complete.ps1',
  })
  assert.match(prompt, /【主动回传，必须执行】/)
  assert.ok(prompt.includes('D:\\work\\weekly\\.dsh-bridge\\dbj_0123456789abcdef\\report.txt'))
  assert.ok(prompt.includes('powershell.exe -NoProfile -ExecutionPolicy Bypass -File "D:\\work\\weekly\\.dsh-bridge\\dbj_0123456789abcdef\\complete.ps1"'))
  assert.match(prompt, /不能只复述命令或假装运行/)
  assert.ok(prompt.includes(markers.begin) && prompt.includes(markers.end))
})

test('generated callback sender is self-contained, ASCII-only, and rejects non-loopback URLs', () => {
  const endpoint = 'http://127.0.0.1:45678/callback/AbCd_123-xyz'
  const script = buildCallbackScript(endpoint)
  assert.ok(script.includes("Join-Path $PSScriptRoot 'report.txt'"))
  assert.ok(script.includes("[System.IO.File]::WriteAllText($payloadPath, $json, (New-Object System.Text.UTF8Encoding($false)))"))
  assert.ok(script.includes("& curl.exe --silent --show-error --fail-with-body"))
  assert.ok(script.includes(`$url = '${endpoint}'`))
  assert.ok(script.includes('ConvertTo-Json -Compress'))
  assert.equal(/[^\x00-\x7F]/.test(script), false)
  assert.throws(() => buildCallbackScript('http://example.com:45678/callback/abc'), /loopback/)
  assert.throws(() => buildCallbackScript('http://127.0.0.1:45678/notify'), /loopback/)
})

test('model names accept user-facing aliases while unavailable subscription models are rejected', () => {
  assert.equal(resolveModelCapability('豆包2.1 Lite').name, '豆包 2.1 Lite')
  assert.equal(resolveModelCapability('doubao-2.1-lite').name, '豆包 2.1 Lite')
  assert.equal(resolveModelCapability('GLM 5.4').name, 'GLM 5.4')
  assert.equal(resolveModelCapability('deepseek-v4.1-flash').name, 'DeepSeek V4.1 Flash')
  assert.equal(resolveModelCapability('DeepSeek Flash').name, 'DeepSeek V4.1 Flash')
  assert.equal(resolveModelCapability('deepseek-flash').name, 'DeepSeek V4.1 Flash')
  assert.equal(resolveModelCapability('Kimi K3.1 Pro 高速').name, 'Kimi K3.1 Pro 高速')
  assert.equal(resolveModelCapability('Minimax M4').name, 'MiniMax M4')
  assert.equal(resolveModelCapability('minimax-m4').name, 'MiniMax M4')
  assert.equal(resolveModelCapability('MiniMax M4 高速').name, 'MiniMax M4 高速')
  assert.equal(resolveModelCapability('minimaxm4fast').name, 'MiniMax M4 高速')
  assert.equal(resolveModelCapability('Qwen 3.8 Max').name, 'Qwen 3.8 Max')
  assert.equal(resolveModelCapability('glm5.3flash').name, 'GLM 5.3 Flash')
  assert.equal(resolveModelCapability('MiMo V2.6 Pro').name, 'MiMo V2.6 Pro')
  assert.equal(resolveModelCapability('Step5').name, 'Step 5')
  assert.throws(() => resolveModelCapability('豆包 2.1 Pro'), /不可选.*豆包订阅/)
  assert.throws(() => resolveModelCapability('不存在的模型'), /list_models/)
})

test('pagination reaches models below the first viewport and normalizes them into the catalog', () => {
  assert.equal(MODEL_CAPABILITIES.find(m => m.name === 'MiniMax M4').default_reasoning_effort, '高')
  assert.deepEqual(MODEL_CAPABILITIES.find(m => m.name === 'MiniMax M4').reasoning_levels, ['低', '中', '高', '极高', '最高'])
  assert.deepEqual(MODEL_CAPABILITIES.find(m => m.name === 'Qwen 3.8 Flash').reasoning_levels, ['低', '高', '极高'])
  assert.deepEqual(MODEL_CAPABILITIES.find(m => m.name === 'MiMo V2.6 Flash').reasoning_levels, ['低', '中', '高'])
  assert.equal(MODEL_CAPABILITIES.length, 20)
  assert.equal(MODEL_CAPABILITIES.filter(m => m.selectable_in_current_account).length, 19)
  assert.equal(MODEL_CAPABILITIES.find(m => m.name === 'MiniMax M4').aliases.includes('minimax m4'), true)
})

test('default model policy prefers DeepSeek Flash + high, otherwise falls back to Auto without a reasoning level', () => {
  assert.equal(DEFAULT_MODEL_POLICY.fallback_model, '自动')
  assert.deepEqual(selectDefaultModelPreference(), { model: 'DeepSeek V4.1 Flash', reasoning_effort: '高', fallback: false })
  assert.deepEqual(selectDefaultModelPreference({ availableModels: ['自动', '豆包 2.2 Turbo', 'DeepSeek V4.1 Flash'] }), {
    model: 'DeepSeek V4.1 Flash', reasoning_effort: '高', fallback: false,
  })
  // Raw menu labels may carry promo/update suffixes.
  assert.deepEqual(selectDefaultModelPreference({ availableModels: ['自动 小额免费', 'DeepSeek V4.1 Flash 1214 更新 0.01x'] }), {
    model: 'DeepSeek V4.1 Flash', reasoning_effort: '高', fallback: false,
  })
  assert.deepEqual(selectDefaultModelPreference({ availableModels: ['自动', '豆包 2.2 Turbo', 'GLM 5.4'] }), {
    model: '自动', reasoning_effort: null, fallback: true,
  })
  assert.deepEqual(selectDefaultModelPreference({ availableModels: [] }), {
    model: '自动', reasoning_effort: null, fallback: true,
  })
})

test('applyModelPreferences routes omitted model to Flash high and falls back to Auto without setting effort', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-doubao-default-model-test-'))
  try {
    const driver = new DoubaoDriver({ stateDir: dir, ui: {}, logger: () => {} })
    let current = { model: '豆包 2.2 Turbo', reasoning_effort: '高', raw: '豆包 2.2 Turbo 高' }
    driver.snapshot = async () => ({ nodes: [] })
    driver.closeModelMenus = async () => ({ nodes: [] })
    driver.currentModelSelection = () => current
    driver.openModelMenu = async () => ({ nodes: [] })
    driver.revealReasoningChoices = async () => { throw new Error('default path must not touch reasoning menu') }
    driver.findModelInMenu = async name => ({ snapshot: { nodes: [] }, item: name === '自动' ? { id: 2, name } : { id: 1, name } })
    driver.ui.bgClick = async id => {
      current = id === 2
        ? { model: '自动', reasoning_effort: '自动', raw: '自动' }
        : { model: 'DeepSeek V4.1 Flash', reasoning_effort: '高', raw: 'DeepSeek V4.1 Flash 高' }
    }
    const preferred = await driver.applyModelPreferences({})
    assert.deepEqual(preferred, { model: 'DeepSeek V4.1 Flash', reasoning_effort: '高', selector_text: 'DeepSeek V4.1 Flash 高' })

    // Simulate the menu not offering DeepSeek Flash: the default must fall back
    // to Auto and must not try to switch a reasoning submenu.
    current = { model: '豆包 2.2 Turbo', reasoning_effort: '高', raw: '豆包 2.2 Turbo 高' }
    driver.findModelInMenu = async name => ({ snapshot: { nodes: [] }, item: name === '自动' ? { id: 2, name } : null })
    const fallback = await driver.applyModelPreferences({})
    assert.deepEqual(fallback, { model: '自动', reasoning_effort: '自动', selector_text: '自动' })

    current = { model: '豆包 2.2 Turbo', reasoning_effort: '高', raw: '豆包 2.2 Turbo 高' }
    await assert.rejects(() => driver.applyModelPreferences({ model: '自动', reasoningEffort: '高' }), /自动.*没有可单独指定/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('listModels reads offscreen menu items from one snapshot without scrolling or foreground UIA', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-doubao-listmodels-test-'))
  try {
    const visible = ['自动', '豆包 2.2 Turbo', 'DeepSeek V4.1 Flash', '豆包 2.1 Lite']
    const items = MODEL_CAPABILITIES.map((m, i) => ({
      id: 100 + i, type: 'MenuItem', name: `${m.name} 0.1x`, offscreen: !visible.includes(m.name),
      rect: [1828, 613 + i * 73, 578, 74], path: `menu.${i}`,
    }))
    const menu = { nodes: items, foreground: 1 }
    let closeCalls = 0
    const driver = new DoubaoDriver({
      stateDir: dir, logger: () => {},
      ui: {
        scroll() { throw new Error('listModels must not use foreground ScrollPattern') },
        scrollIntoView() { throw new Error('listModels must not scroll at all') },
        bgHover() { throw new Error('unexpected hover') },
      },
    })
    driver.closeModelMenus = async () => (++closeCalls === 1 ? { nodes: [], foreground: 1 } : menu)
    driver.currentModelSelection = () => ({ model: 'DeepSeek V4.1 Flash', reasoning_effort: '高', raw: 'DeepSeek V4.1 Flash 高' })
    driver.openModelMenu = async () => menu
    driver.revealReasoningChoices = async () => ({ choices: ['低', '中', '高', '极高', '最高'].map(name => ({ name })) })
    const result = await driver.listModelsUnlocked()
    assert.equal(result.menu_scroll_pages_scanned, 0)
    assert.equal(result.menu_items_scanned, MODEL_CAPABILITIES.length)
    assert.equal(result.advertised_models.length, MODEL_CAPABILITIES.length)
    assert.ok(result.advertised_models.includes('MiniMax M4'))
    assert.ok(result.advertised_models.includes('Step 5'))
    assert.equal(result.models.find(m => m.name === 'MiniMax M4').listed_in_menu, true)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('thinking-strength aliases normalize to the exact labels shown by Doubao', () => {
  assert.equal(normalizeReasoningInput('auto'), '自动')
  assert.equal(normalizeReasoningInput('Low'), '低')
  assert.equal(normalizeReasoningInput('medium'), '中')
  assert.equal(normalizeReasoningInput('HIGH'), '高')
  assert.equal(normalizeReasoningInput('very-high'), '极高')
  assert.equal(normalizeReasoningInput('xhigh'), '极高')
  assert.equal(normalizeReasoningInput('max'), '最高')
  assert.equal(normalizeReasoningInput('最高'), '最高')
  assert.equal(normalizeReasoningInput(''), null)
  assert.throws(() => normalizeReasoningInput('ultra'), /未知思考\/推理强度/)
})

test('composer selector text parses into model and reasoning effort, including longest suffixes first', () => {
  assert.deepEqual(parseModelButtonName('豆包 2.1 Lite 自动'), { model: '豆包 2.1 Lite', reasoning_effort: '自动', raw: '豆包 2.1 Lite 自动' })
  assert.deepEqual(parseModelButtonName('DeepSeek V4.1 Flash 极高'), { model: 'DeepSeek V4.1 Flash', reasoning_effort: '极高', raw: 'DeepSeek V4.1 Flash 极高' })
  assert.deepEqual(parseModelButtonName('GLM 5.4 最高'), { model: 'GLM 5.4', reasoning_effort: '最高', raw: 'GLM 5.4 最高' })
  assert.deepEqual(parseModelButtonName('Kimi K3.1 Pro 高速 高'), { model: 'Kimi K3.1 Pro 高速', reasoning_effort: '高', raw: 'Kimi K3.1 Pro 高速 高' })
  assert.deepEqual(parseModelButtonName('自动'), { model: '自动', reasoning_effort: '自动', raw: '自动' })
})

test('workspace names come only from Doubao project rows', () => {
  const nodes = [
    { type: 'Button', name: 'DSH 桥接联调 项目主页 新对话 更多' },
    { type: 'Button', name: '新对话' },
    { type: 'Button', name: 'flee-ghost-street 项目主页 新对话 更多' },
    { type: 'Button', name: 'DSH 桥接联调' },
    { type: 'Button', name: '新工作任务 Ctrl N 新对话 Ctrl Shift K' },
  ]
  assert.deepEqual(projectNames(nodes), ['DSH 桥接联调', 'flee-ghost-street'])
})

test('prompt-echo markers are ignored even while a thinking indicator is visible', () => withDriver(driver => {
  const root = '0.1.0.0.3.0.0.0.0.0.1.1.1'
  const job = { job_id: jobId, workspace: 'demo' }
  const promptNodes = [
    { type: 'Text', name: '你是由 DeepSeek Harness（DSH）主智能体委派的子智能体。', offscreen: false, path: `${root}.0` },
    { type: 'ListItem', name: '完成全部工作后，用简洁的中文给出最终结果报告。', offscreen: false, path: `${root}.5.0` },
    { type: 'ListItem', name: `最终回复必须把报告正文放在下面两个标记之间；${markers.begin}这里替换为你的最终结果报告${markers.end}`, offscreen: false, path: `${root}.5.1` },
    { type: 'ListItem', name: `${markers.end} 只能作为最终回复的最后一行出现一次；在这之前不要输出它。`, offscreen: false, path: `${root}.5.2` },
    { type: 'Text', name: '正在思考', offscreen: false, path: `${root}.6` },
  ]
  const onlyPrompt = driver.analyzeSnapshot({ nodes: promptNodes }, job)
  assert.equal(onlyPrompt.candidate, false)
  assert.equal(onlyPrompt.running, true)
  assert.equal(isPromptEchoText(markers.end), false)
  assert.equal(isPromptEchoText(promptNodes[3].name), true)
}))

test('final marks inside top-level markdown ListItem are detected and nested lists are not duplicated', () => withDriver(driver => {
  const root = '0.1.0.0.3.0.0.0.0.0.1.1.1'
  const job = { job_id: jobId, workspace: 'demo' }
  const promptNodes = [
    { type: 'Text', name: '你是由 DeepSeek Harness（DSH）主智能体委派的子智能体。', offscreen: false, path: `${root}.0` },
    { type: 'ListItem', name: `${markers.end} 只能作为最终回复的最后一行出现一次；在这之前不要输出它。`, offscreen: false, path: `${root}.6.3` },
  ]
  const finalNodes = [
    text(markers.begin, `${root}.8`),
    { type: 'Text', name: '联调验收已完成。', offscreen: false, path: `${root}.9.0` },
    { type: 'ListItem', name: '已创建文件：bridge-e2e.txt。', offscreen: false, path: `${root}.10.0` },
    { type: 'ListItem', name: `回读三行内容：1. E2E_OK2. README_LINES=63. VERIFIED_BY_DOUBAO${markers.end}`, offscreen: false, path: `${root}.10.1` },
    { type: 'ListItem', name: 'E2E_OK', offscreen: false, path: `${root}.10.1.0.0` },
    { type: 'ListItem', name: 'README_LINES=6', offscreen: false, path: `${root}.10.1.0.1` },
    { type: 'ListItem', name: `VERIFIED_BY_DOUBAO${markers.end}`, offscreen: false, path: `${root}.10.1.0.2` },
  ]
  const finalSnap = { nodes: [...promptNodes, ...finalNodes] }
  const visible = visibleTextNodes(finalSnap)
  assert.equal(visible.filter(n => n.type === 'ListItem').length, 3)
  assert.ok(visible.some(n => n.name.includes('已创建文件：bridge-e2e.txt')))
  assert.ok(!visible.some(n => n.name === 'E2E_OK'))

  const final = driver.analyzeSnapshot(finalSnap, job)
  assert.equal(final.candidate, true)
  assert.equal(final.running, false)
  assert.equal(
    driver.extractResult(finalSnap, job),
    '联调验收已完成。\n已创建文件：bridge-e2e.txt。\n回读三行内容：1. E2E_OK2. README_LINES=63. VERIFIED_BY_DOUBAO',
  )
}))

test('offscreen collapsed prompt markers are ignored; generated plain-text markers count', () => withDriver(driver => {
  const job = { job_id: jobId, workspace: 'demo' }
  const snap = {
    nodes: [
      text(markers.end, '0.1.0.5', { offscreen: true }),
      text(markers.begin, '0.1.0.8'),
      text('完成：文件已写入。', '0.1.0.9'),
      text(markers.end, '0.1.0.10'),
    ],
  }
  assert.equal(visibleTextNodes(snap).length, 3)
  const state = driver.analyzeSnapshot(snap, job)
  assert.equal(state.candidate, true)
  assert.equal(driver.extractResult(snap, job), '完成：文件已写入。')
}))
