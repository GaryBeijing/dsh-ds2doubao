// Persistent JSON-line client for bin/DoubaoUi.exe (Windows UI Automation).
// The helper keeps a UIA element cache, so ids from one snapshot can be used by
// immediately following action calls on the same DoubaoUi instance.
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import readline from 'node:readline'

const here = path.dirname(fileURLToPath(import.meta.url))
export const DEFAULT_UI_EXE = path.resolve(here, '..', 'bin', 'DoubaoUi.exe')
const debug = (...parts) => { if (process.env.DOUBAO_UI_DEBUG) console.error('[uia]', ...parts) }

export class DoubaoUi {
  constructor({ exe = DEFAULT_UI_EXE, requestTimeoutMs = 30000 } = {}) {
    this.exe = exe
    this.requestTimeoutMs = requestTimeoutMs
    this.child = null
    this.nextId = 1
    this.pending = new Map()
    this.stderr = ''
    this.startPromise = null
  }

  async start() {
    if (this.child && this.child.exitCode === null) return
    if (this.startPromise) return this.startPromise
    this.startPromise = new Promise((resolve, reject) => {
      const child = spawn(this.exe, [], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      })
      this.child = child
      debug('spawned', child.pid, this.exe)
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', chunk => {
        this.stderr = (this.stderr + chunk).slice(-8000)
      })
      child.once('error', err => {
        this.startPromise = null
        for (const { reject: fail, timer } of this.pending.values()) {
          clearTimeout(timer)
          fail(err)
        }
        this.pending.clear()
        reject(err)
      })
      child.once('spawn', () => { debug('spawn event'); resolve() })
      child.once('exit', (code, signal) => {
        this.startPromise = null
        if (this.child === child) this.child = null
        const error = new Error(`DoubaoUi exited (code ${code}, signal ${signal})${this.stderr ? `: ${this.stderr.trim()}` : ''}`)
        for (const { reject: fail, timer } of this.pending.values()) {
          clearTimeout(timer)
          fail(error)
        }
        this.pending.clear()
      })
      const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity })
      rl.on('line', line => {
        debug('line', line.slice(0, 100))
        let message
        try {
          message = JSON.parse(line)
        } catch {
          return
        }
        const entry = this.pending.get(message.id)
        if (!entry) return
        this.pending.delete(message.id)
        clearTimeout(entry.timer)
        if (message.ok) entry.resolve(message.data)
        else entry.reject(new Error(message.error || 'DoubaoUi request failed'))
      })
    })
    return this.startPromise
  }

  async request(op, args = {}, { timeoutMs = this.requestTimeoutMs } = {}) {
    await this.start()
    const child = this.child
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        // A blocked UIA call cannot be reused safely; end the helper so the
        // next request starts with a clean apartment/thread.
        try { child.kill() } catch {}
        if (this.child === child) this.child = null
        reject(new Error(`DoubaoUi ${op} timed out after ${timeoutMs}ms${this.stderr ? `: ${this.stderr.trim().slice(-500)}` : ''}`))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      debug('write', id, op)
      child.stdin.write(`${JSON.stringify({ id, op, args })}\n`)
    })
  }

  snapshot(args = {}) { return this.request('snapshot', args, { timeoutMs: 45000 }) }
  documentText() { return this.request('document') }
  invoke(id) { return this.request('invoke', { id }) }
  setValue(id, text) { return this.request('setValue', { id, text }, { timeoutMs: 45000 }) }
  expand(id) { return this.request('expand', { id }) }
  collapse(id) { return this.request('collapse', { id }) }
  focus(id) { return this.request('focus', { id }) }
  click(id) { return this.request('click', { id }, { timeoutMs: 10000 }) }
  hover(id) { return this.request('hover', { id }, { timeoutMs: 10000 }) }
  bgClick(id) { return this.request('bgClick', { id }, { timeoutMs: 10000 }) }
  bgClickAt(x, y) { return this.request('bgClickAt', { x, y }, { timeoutMs: 10000 }) }
  bgRightClick(id) { return this.request('bgRightClick', { id }, { timeoutMs: 10000 }) }
  bgHover(id) { return this.request('bgHover', { id }, { timeoutMs: 10000 }) }
  bgKeys(combo) { return this.request('bgKeys', { combo }, { timeoutMs: 10000 }) }
  bgBackspaces(count) { return this.request('bgBackspaces', { count }, { timeoutMs: 60000 }) }
  bgPaste(text, clearFirst = false, id = 0) { return this.request('bgPaste', { text, clearFirst, id }, { timeoutMs: 20000 }) }
  bgType(text) { return this.request('bgType', { text }, { timeoutMs: 45000 }) }
  bgWmPaste() { return this.request('bgWmPaste', {}, { timeoutMs: 10000 }) }
  setClipboard(text) { return this.request('setClipboard', { text }, { timeoutMs: 30000 }) }
  activate() { return this.request('activate', {}, { timeoutMs: 10000 }) }
  paste(id, text, clearFirst = false) { return this.request('paste', { id, text, clearFirst }, { timeoutMs: 20000 }) }
  keys(keys) { return this.request('keys', { keys }, { timeoutMs: 10000 }) }
  scroll(id, lines) { return this.request('scroll', { id, lines }) }
  scrollIntoView(id) { return this.request('scrollIntoView', { id }, { timeoutMs: 15000 }) }
  windowInfo() { return this.request('window') }

  close() {
    if (this.child && this.child.exitCode === null) {
      try { this.child.stdin.end() } catch {}
      try { this.child.kill() } catch {}
    }
    this.child = null
    this.startPromise = null
  }
}

export function nodeBrief(node) {
  return {
    id: node.id,
    type: node.type,
    name: node.name,
    ...(node.aid ? { aid: node.aid } : {}),
    ...(node.value !== undefined && node.value !== node.name && node.type !== 'Document' ? { value: node.value?.slice(0, 600) } : {}),
    enabled: node.enabled,
    offscreen: node.offscreen,
    focused: node.focused,
    patterns: node.patterns,
  }
}
