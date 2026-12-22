import fs from 'node:fs'

const empty = () => ({ input: 0, cached: 0, output: 0 })
const count = (n) => (Number.isSafeInteger(n) && n > 0 ? n : 0)
const seen = new WeakMap()

function limits(a, p, at) {
  for (const key of ['primary', 'secondary']) {
    const r = p.rate_limits?.[key]
    if (!r) continue
    const m = count(r.window_minutes)
    const window = m === 10080 ? 'weekly' : !m ? key : m % 60 ? m + 'm' : m / 60 + 'h'
    const limit = {
      vendor: a.vendor,
      window,
      usedPercent: Number.isFinite(r.used_percent) ? r.used_percent : null,
      resetsAt: count(r.resets_at) * 1000 || null,
      seenAt: at,
    }
    a.limits = a.limits.filter((x) => x.window !== window).concat(limit)
  }
}

export function meter(a, j, at) {
  const p = j.payload || j.message || j.data || j
  const model = (typeof p.model === 'string' && p.model) || a.model || 'unknown'
  let input, cached, output
  if (a.vendor === 'copilot' && j.type === 'assistant.usage' && !j.checkpoint && !j.agentId) {
    cached = count(p.cacheReadTokens)
    input = Math.max(0, count(p.inputTokens) - cached)
    output = count(p.outputTokens)
  } else if (a.vendor === 'codex') {
    if (p.type !== 'token_count') return
    limits(a, p, at)
    const u = p.info?.total_token_usage
    if (!u) return
    const cache = count(u.cached_input_tokens)
    input = Math.max(0, count(u.input_tokens) - cache) - a.usage.input
    cached = cache - a.usage.cached
    output = count(u.output_tokens) - a.usage.output
  } else if (a.vendor === 'claude') {
    const u = p.usage
    if (j.type !== 'assistant' || !u) return
    if (p.id) {
      if (!seen.has(a)) seen.set(a, new Set())
      if (seen.get(a).has(p.id)) return
      seen.get(a).add(p.id)
    }
    input = count(u.input_tokens) + count(u.cache_creation_input_tokens)
    cached = count(u.cache_read_input_tokens)
    output = count(u.output_tokens)
  } else if (a.vendor === 'antigravity') {
    input = count(j.input_tokens)
    cached = count(j.cache_read_tokens)
    output = count(j.output_tokens)
  } else if (a.vendor === 'gemini' && j.tokens) {
    cached = count(j.tokens.cached)
    input = Math.max(0, count(j.tokens.input) - cached)
    output = count(j.tokens.output) + count(j.tokens.thoughts)
  } else if (a.vendor === 'opencode' && p.tokens) {
    input = count(p.tokens.input) + count(p.tokens.cache?.write)
    cached = count(p.tokens.cache?.read)
    output = count(p.tokens.output) + count(p.tokens.reasoning)
  } else return
  if (!input && !cached && !output) return
  const day = new Date(at).setHours(0, 0, 0, 0)
  const models = (a.usageDaily[day] ??= Object.create(null))
  for (const u of [a.usage, (models[model] ??= empty())]) {
    u.input += input
    u.cached += cached
    u.output += output
  }
  if (a.vendor === 'opencode' && Number.isFinite(p.cost)) {
    a.costDaily ??= {}
    const costs = (a.costDaily[day] ??= Object.create(null))
    costs[model] = (costs[model] ?? 0) + p.cost
  }
}

// Bound unfinished lines too, including sparse files and corrupt binary data.
async function* records(stream) {
  let carry = '',
    skip = false
  stream.setEncoding('utf8')
  for await (const chunk of stream) {
    const parts = chunk.split('\n')
    for (const [i, part] of parts.entries()) {
      if (!skip && !part.includes('\0') && carry.length + part.length <= 16 * 1024 * 1024) carry += part
      else skip = true
      if (i === parts.length - 1) break
      if (!skip) yield carry
      carry = ''
      skip = false
    }
  }
  if (carry && !skip) yield carry
}

let active = 0
const waiting = []

// Read older history outside the synchronous office scan. Publish only a complete pass.
export async function backfill(file, a, end) {
  a.usagePending = true
  if (active >= 4) await new Promise((resolve) => waiting.push(resolve))
  else active++
  const totals = { vendor: a.vendor, usage: empty(), usageDaily: {}, limits: [] }
  try {
    const stream = fs.createReadStream(file, { end: end - 1 })
    const lines = records(stream)
    for await (const line of lines) {
      if (!/"(?:assistant\.usage|usage|input_tokens|tokens|turn_context|token_count)"/.test(line)) continue
      try {
        const j = JSON.parse(line)
        if (j.type === 'turn_context') totals.model = j.payload?.model
        const at = typeof j.timestamp === 'number' ? j.timestamp : Date.parse(j.timestamp || j.created_at)
        if (Number.isFinite(at)) meter(totals, j, at)
      } catch {}
    }
    if (stream.bytesRead !== end) return
    if (seen.has(totals)) seen.set(a, seen.get(totals))
    a.usage = totals.usage
    a.usageDaily = totals.usageDaily
    a.limits = totals.limits
    a.usagePending = false
  } catch {
    // File removed or rotated while reading.
  } finally {
    if (waiting.length) waiting.shift()()
    else active--
  }
}
