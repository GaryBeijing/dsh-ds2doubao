// DSH Web Client half of the Doubao bridge.
//
// Registers a session activity source for running Doubao tasks. The native
// Session header island (the same control that summarizes background jobs and
// subagents) then shows the Doubao glyph and the label "豆包任务" while at
// least one task owned by the current DSH session is in flight.
window.__ModuleLoader__.load({
  id: '@local/dsh-doubao-bridge',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const ACTIVITY_ID = 'doubao-tasks'
    const ACTIVITY_PATH = '/__dsh_doubao_bridge/activity'
    const POLL_INTERVAL_MS = 800
    const EMPTY = []

    function DoubaoActivityIcon() {
      return h('svg', {
        viewBox: '0 0 16 16',
        width: 16,
        height: 16,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.35,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        style: { display: 'block' },
      },
      h('path', {
        d: 'M3.25 3.25h9.5a1.5 1.5 0 0 1 1.5 1.5v5a1.5 1.5 0 0 1-1.5 1.5H8.2l-2.7 2.3v-2.3H3.25a1.5 1.5 0 0 1-1.5-1.5v-5a1.5 1.5 0 0 1 1.5-1.5Z',
      }))
    }

    /**
     * Client-side observable roster backed by a same-origin read-only route in
     * the Host half. One timer is shared by every held Session while a Session
     * toggle/panel is mounted; it stops when the last observer unsubscribes.
     */
    function createRoster() {
      let bySession = new Map()
      let fingerprint = '[]'
      const listeners = new Set()
      let observers = 0
      let timer = null
      let generation = 0

      const notify = () => {
        for (const listener of [...listeners]) {
          try { listener() } catch {}
        }
      }

      async function poll(myGeneration) {
        if (myGeneration !== generation || observers === 0) return
        let next = new Map()
        try {
          const response = await fetch(ACTIVITY_PATH, {
            method: 'GET',
            cache: 'no-store',
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          })
          if (!response.ok) throw new Error(`activity status HTTP ${response.status}`)
          const body = await response.json()
          for (const [sessionId, jobs] of Object.entries(body?.sessions || {})) {
            if (Array.isArray(jobs) && jobs.length > 0) next.set(String(sessionId), jobs)
          }
        } catch {
          // A missing Host route or transient fetch failure must never leave a
          // stale "running" badge stuck on screen.
          next = new Map()
        }
        const nextFingerprint = JSON.stringify([...next])
        if (nextFingerprint !== fingerprint) {
          fingerprint = nextFingerprint
          bySession = next
          notify()
        }
        if (myGeneration === generation && observers > 0) {
          timer = setTimeout(() => { void poll(myGeneration) }, POLL_INTERVAL_MS)
        }
      }

      function retainObserver() {
        observers += 1
        if (observers === 1) {
          generation += 1
          fingerprint = '[]'
          bySession = new Map()
          void poll(generation)
        }
      }

      function releaseObserver() {
        if (observers === 0) return
        observers -= 1
        if (observers === 0) {
          generation += 1
          if (timer !== null) clearTimeout(timer)
          timer = null
        }
      }

      function mapJobs(jobs) {
        if (!Array.isArray(jobs) || jobs.length === 0) return EMPTY
        return jobs.map(job => {
          const status = ['running', 'done', 'failed'].includes(job.status) ? job.status : 'running'
          const sent = typeof job.sent_at === 'string' ? Date.parse(job.sent_at) : Number.NaN
          const finished = typeof job.finished_at === 'string' ? Date.parse(job.finished_at) : Number.NaN
          // Native subagent rows use the start time while running (live
          // elapsed) and the finish time once settled (relative completion).
          const time = status === 'running' ? sent : (Number.isFinite(finished) ? finished : sent)
          const text = job.title || job.workspace || '豆包任务'
          const description = []
          if (job.workspace) description.push(`工作区：${job.workspace}`)
          if (job.model) {
            description.push(`模型：${job.model}${job.reasoning_effort ? ` · ${job.reasoning_effort}` : ''}`)
          }
          if (status === 'failed' && job.error) description.push(`错误：${job.error}`)
          const statusText = status === 'running'
            ? '运行中 · 豆包'
            : status === 'done' ? '已完成 · 豆包' : '失败 · 豆包'
          const details = {
            title: text,
            statusText,
            ...(description.length > 0 ? { description } : {}),
            ...(status !== 'running' && Number.isFinite(job.duration_ms)
              ? { usage: { durationMs: job.duration_ms } }
              : {}),
          }
          return {
            id: String(job.job_id),
            status,
            text,
            details,
            ...(Number.isFinite(time) ? { time } : {}),
          }
        })
      }

      function observe(sessionId) {
        const key = String(sessionId)
        let cachedRaw = null
        let cachedItems = EMPTY
        return {
          getSnapshot() {
            const raw = bySession.get(key) || EMPTY
            if (raw !== cachedRaw) {
              cachedRaw = raw
              cachedItems = mapJobs(raw)
            }
            return cachedItems
          },
          subscribe(listener) {
            listeners.add(listener)
            retainObserver()
            let released = false
            return () => {
              if (released) return
              released = true
              listeners.delete(listener)
              releaseObserver()
            }
          },
        }
      }

      return { observe }
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.session.panel.activity.icon', () => ctx.slots.register({
          name: 'conversation.session.panel.activity.icon',
          key: ACTIVITY_ID,
        }, DoubaoActivityIcon))

        const roster = createRoster()
        ctx.inject(['sessionPanelActivities'], scope => {
          scope.effect(() => scope.sessionPanelActivities.register({
            id: ACTIVITY_ID,
            // After background jobs (300). Mirrors native subagent rows:
            // running tasks show a live elapsed timer; completed/failed tasks
            // stay as settled history with a relative finish time and hover
            // details. Only running/attention items count in the island badge.
            order: 310,
            uncounted: true,
            title: () => '豆包任务',
            observe: sessionId => roster.observe(sessionId),
          }), 'doubao-bridge: session activity')
        })
      },
    }
  },
})
