import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { ADAPTERS } from './adapters/index.js'
import { identify, base } from './adapters/events.js'
import { report, limits } from './usage.js'

const minute = 60000
const windows = process.platform === 'win32'
let processes,
  nextCheck = 0
function alive(vendor) {
  if (Date.now() >= nextCheck) {
    nextCheck = Date.now() + 10000
    execFile(
      windows ? 'tasklist' : 'ps',
      windows ? ['/fo', 'csv', '/nh'] : ['-A', '-o', 'comm='],
      { windowsHide: true, timeout: 4000 },
      (error, out) => {
        processes = error ? null : out?.toLowerCase()
      },
    )
  }
  if (!processes) return true
  const executable = vendor === 'antigravity' ? /antigravity|agy\b/ : new RegExp(vendor)
  if (executable.test(processes)) return true
  return vendor !== 'codex' && /\bnode(?:\.exe)?\b/.test(processes)
}

export function bounds(date) {
  const start = new Date(date + 'T00:00:00')
  const from = +start
  const to = start.setDate(start.getDate() + 1)
  return { date, from, to }
}

export function replay(range, agents, handoffs) {
  const { from, to } = range
  const cards = handoffs.filter((h) => h.createdAt >= from && h.createdAt < to)
  const stats = { agents: agents.length, steps: 0, handoffs: cards.length, rulesCarried: 0, activeMs: 0 }
  for (const a of agents) {
    stats.steps += a.steps
    for (const span of a.spans) stats.activeMs += span.to - span.from
  }
  for (const h of cards) stats.rulesCarried += h.rules.filter((r) => r.origin !== h.id).length
  return { ...range, agents, handoffs: cards, stats }
}

export class Office {
  /** `locate(cwd, sessionId)` says which task owns a separate copy, so its agent sits with the real project. */
  constructor({ locate = () => null, extra = [], adapters = ADAPTERS, isAlive = alive, folders = [] } = {}) {
    this.adapters = adapters
    this.isAlive = isAlive
    this.locate = locate
    this.extra = extra // plugins come and go while the office is open
    this.paths = new Set()
    this.known = folders
  }

  records(since) {
    const paths = new Set([...this.paths, ...this.known.map((f) => f.path || f)])
    const records = []
    // Project-local histories need the folders discovered by the other adapters.
    for (const adapter of [...this.adapters, ...this.extra].sort((a, b) => Number(a.vendor === 'aider') - Number(b.vendor === 'aider'))) {
      try {
        const found = adapter.scan(
          since,
          [...paths].map((path) => ({ path, name: base(path) })),
        )
        for (const a of found) {
          if (!a) continue
          const owner = this.locate(a.cwd, a.id)
          if (owner) records.push({ ...a, ...owner })
          else records.push(a)
          if (a.cwd) paths.add(owner?.cwd ?? a.cwd)
        }
      } catch {
        // An unavailable adapter should not hide the other agents.
      }
    }
    return identify(records)
  }

  usage(from, to, { jobs, prices } = {}) {
    return report({ from, to, records: this.records(from), jobs, prices })
  }

  limits({ jobs } = {}) {
    return limits(this.records(Date.now() - 7 * 24 * 60 * minute), jobs)
  }

  agents(now = Date.now()) {
    const records = this.records(now - 24 * 60 * minute)
    this.paths.clear()
    return records
      .sort((a, b) => b.lastAt - a.lastAt)
      .map(({ spans, stepCount, daily, oneShot, usageDaily, costDaily, limits, usagePending, ...a }) => {
        a.usage ??= { input: 0, cached: 0, output: 0 }
        if (usagePending) a.usagePending = true
        if (a.cwd) this.paths.add(a.cwd)
        const idle = now - a.lastAt
        if (a.status === 'working') {
          if (idle >= 30 * minute || this.isAlive(a.vendor) === false) a.status = 'stalled'
          else if (idle >= 5 * minute) a.status = 'quiet'
        } else if (a.status === 'waiting' && (a.parentId || oneShot || a.taskId || idle >= 60 * minute)) a.status = 'done'
        return a
      })
  }

  folders() {
    if (!this.paths.size) this.agents()
    return [...this.paths].filter((path) => existsSync(path)).map((path) => ({ path, name: base(path) }))
  }

  day(date, handoffs = []) {
    const range = bounds(date)
    const { from, to } = range
    const agents = []
    for (const a of this.records(from)) {
      const spans = a.spans
        .filter((s) => s.to >= from && s.from < to)
        .map((s) => ({ from: Math.max(from, s.from), to: Math.min(to, s.to) }))
      if (!spans.length) continue
      const { id, vendor, name, role, parentId, project, task } = a
      agents.push({
        id,
        vendor,
        name,
        role,
        parentId,
        project,
        task,
        spans,
        steps: a.daily ? a.daily[from] || 0 : a.stepCount,
        outcome: a.status === 'waiting' ? 'done' : a.status,
      })
    }
    return replay(range, agents, handoffs)
  }
}
