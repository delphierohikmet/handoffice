import { base } from './adapters/events.js'

const midnight = (ms) => new Date(ms).setHours(0, 0, 0, 0)
const nextDay = (day) => new Date(day).setHours(24)
function dateKey(day) {
  const d = new Date(day)
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-')
}

const list = (jobs) => (Array.isArray(jobs) ? jobs : (jobs?.list(Infinity) ?? []))
export function limits(records = [], jobs) {
  const latest = new Map()
  function observe(l) {
    const key = l.vendor + ':' + l.window
    if (!latest.has(key) || latest.get(key).seenAt < l.seenAt) latest.set(key, l)
  }
  for (const a of records) for (const l of a.limits || []) observe(l)
  for (const j of list(jobs)) {
    if (j.limit)
      observe({ vendor: j.vendor, window: 'run', usedPercent: 100, resetsAt: j.limit.resetsAt ?? null, seenAt: j.endedAt ?? j.startedAt })
  }
  return [...latest.values()]
}

const zero = () => ({ input: 0, cached: 0, output: 0 })
const fields = Object.keys(zero())
function add(total, usage) {
  for (const k of fields) total[k] += usage?.[k] ?? 0
}
function estimate(usage, rates) {
  if (!fields.some((k) => usage[k])) return null
  let cost = 0
  for (const k of fields) {
    if (!usage[k]) continue
    if (!Number.isFinite(rates?.[k]) || rates[k] < 0) return null
    cost += usage[k] * rates[k]
  }
  return cost / 1e6
}

function row(key) {
  return { key, usage: zero(), activeMs: 0, sessions: new Set(), costUsd: null, missing: false }
}
function finish({ sessions, missing, ...r }) {
  return { ...r, sessions: sessions.size, costPartial: missing && r.costUsd !== null }
}
function get(map, key, create) {
  if (!map.has(key)) map.set(key, create(key))
  return map.get(key)
}

// Token counters have local-day resolution. Durations use exact half-open intervals.
export function report({ records = [], jobs, prices = {}, from, to }) {
  jobs = list(jobs)
  const sessions = new Map()
  function session(a, id) {
    return get(sessions, a.vendor + ':' + id, () => ({
      vendor: a.vendor,
      project: a.project || base(a.cwd) || 'unknown',
      model: a.model || 'unknown',
      days: new Map(),
    }))
  }
  function bucket(s, day) {
    return get(s.days, day, () => ({ activeMs: 0, models: new Map(), jobs: [] }))
  }
  for (const a of records) {
    const s = session(a, a.id)
    for (const span of a.spans || []) {
      let start = Math.max(from, span.from)
      const end = Math.min(to, span.to)
      if (start === end && start < to && span.from === span.to) bucket(s, midnight(start))
      while (start < end) {
        const day = midnight(start)
        const stop = Math.min(end, nextDay(day))
        bucket(s, day).activeMs += stop - start
        start = stop
      }
    }
    const daily = Object.entries(a.usageDaily || {})
    if (!daily.length && a.usage && Number.isFinite(a.lastAt)) daily.push([midnight(a.lastAt), { [s.model]: a.usage }])
    for (const [day, models] of daily) {
      if (Object.values(models).some((usage) => fields.some((k) => usage[k]))) s.logged = true
      if (Object.values(a.costDaily?.[day] || {}).some(Number.isFinite)) s.invoiced = true
      if (!(+day < to && nextDay(+day) > from)) continue
      const b = bucket(s, +day)
      for (const [model, usage] of Object.entries(models)) {
        b.models.set(model || s.model, {
          usage,
          cost: a.costDaily?.[day]?.[model] ?? (daily.length === 1 && Object.keys(models).length === 1 ? a.costUsd : null),
        })
      }
    }
  }
  for (const j of jobs) {
    const at = j.endedAt ?? j.startedAt
    if (!(at >= from && at < to)) continue
    const s = session(j, j.sessionId || j.id)
    if (s.logged && Number.isFinite(j.costUsd) && j.startedAt < midnight(at)) {
      // A job crossing midnight reports a single cost at completion.
      for (const [day, b] of s.days) if (day < midnight(at) && nextDay(day) > j.startedAt) b.covered = true
    }
    bucket(s, midnight(at)).jobs.push(j)
  }

  const total = row('total')
  const groups = { byVendor: new Map(), byProject: new Map(), byDay: new Map(), byModel: new Map() }
  for (const [id, s] of sessions)
    for (const [day, b] of s.days) {
      // A resumed job contributes another invoice, but its tokens also appear in the session log.
      const billed = b.jobs.some((j) => Number.isFinite(j.costUsd))
      for (const j of b.jobs) {
        if (s.logged && (s.invoiced || !billed)) continue
        const model = s.logged ? (b.models.size === 1 ? b.models.keys().next().value : 'unknown') : j.model || s.model
        const item = get(b.models, model, () => ({ usage: zero() }))
        if (!s.logged) add(item.usage, j.usage)
        if (Number.isFinite(j.costUsd)) item.billed = (item.billed ?? 0) + j.costUsd
        else if (j.usage) {
          const value = estimate(j.usage, prices[model])
          if (value === null) item.unpriced = true
          else item.estimated = (item.estimated ?? 0) + value
        }
      }
      if (!b.models.size && !b.activeMs && s.logged && b.jobs.length) continue
      const rows = [total, get(groups.byVendor, s.vendor, row), get(groups.byProject, s.project, row), get(groups.byDay, dateKey(day), row)]
      if (!b.models.size) b.models.set(s.model, { usage: zero() })
      // Logs don't split spans by model. Keep ambiguous time in its own bucket.
      const timed = b.models.size === 1 ? b.models.keys().next().value : 'unknown'
      if (b.activeMs)
        for (const r of [...rows, get(groups.byModel, timed, row)]) {
          r.sessions.add(id)
          r.activeMs += b.activeMs
        }
      for (const [model, item] of b.models) {
        let cost = item.cost
        if (cost == null && item.billed != null) cost = item.billed + (item.estimated || 0)
        if (cost == null && !b.covered && !(billed && s.logged)) cost = estimate(item.usage, prices[model])
        for (const r of [...rows, get(groups.byModel, model, row)]) {
          r.sessions.add(id)
          add(r.usage, item.usage)
          if (cost != null) r.costUsd = (r.costUsd ?? 0) + cost
          if (cost == null || (item.cost == null && item.unpriced)) r.missing = true
        }
      }
    }
  const result = { from, to, total: finish(total), limits: limits(records, jobs) }
  if (records.some((a) => a.usagePending)) result.usagePending = true
  for (const [name, map] of Object.entries(groups)) result[name] = [...map.values()].map(finish).sort((a, b) => a.key.localeCompare(b.key))
  return result
}
