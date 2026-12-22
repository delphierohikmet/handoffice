import path from 'node:path'

import { labels as names } from '../errors.js'
import { meter } from './meter.js'
export { names }
export const base = (file) => (typeof file === 'string' ? path.win32.basename(file) : '')
const short = (value) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, 240) : '')
export function parse(raw) {
  try {
    return JSON.parse(raw) ?? {}
  } catch {
    return {}
  }
}

export function record(vendor, id, parentId = null) {
  return {
    vendor,
    id,
    parentId,
    name: names[vendor],
    role: 'Main session',
    status: 'working',
    task: '',
    project: '',
    cwd: '',
    now: '',
    startedAt: null,
    lastAt: null,
    model: '',
    steps: [],
    plan: [],
    report: '',
    spans: [],
    usage: { input: 0, cached: 0, output: 0 },
    usageDaily: {},
    limits: [],
    stepCount: 0,
  }
}

export function stamp(a, at) {
  if (!Number.isFinite(at)) return
  a.startedAt = Math.min(a.startedAt ?? at, at)
  a.lastAt = Math.max(a.lastAt ?? at, at)
  const last = a.spans.at(-1)
  if (last && at - last.to < 300000) last.to = Math.max(last.to, at)
  else a.spans.push({ from: at, to: at })
}

function step(a, at, text, kind = 'tool') {
  if (!text) return
  a.now = text
  a.steps.push({ at, text, kind })
  if (a.steps.length > 40) a.steps.shift()
  a.stepCount++
  const day = new Date(at).setHours(0, 0, 0, 0)
  a.daily ??= {}
  a.daily[day] = (a.daily[day] || 0) + 1
  if (kind === 'say') a.report = text
}

function plan(a, input) {
  const rows = input.plan || input.todos || input.items
  if (Array.isArray(rows))
    a.plan = rows.map((row) => ({
      text: short(row.step || row.content || row.text),
      status: ['completed', 'done'].includes(row.status) ? 'done' : ['active', 'in_progress'].includes(row.status) ? 'active' : 'pending',
    }))
  for (const n of input.done || []) if (a.plan[n - 1]) a.plan[n - 1].status = 'done'
  if (a.plan[input.start - 1]) a.plan[input.start - 1].status = 'active'
  if (input.advance) {
    const current = a.plan.find((p) => p.status === 'active')
    if (current) current.status = 'done'
    const next = a.plan.find((p) => p.status === 'pending')
    if (next) next.status = 'active'
  }
}

function tool(a, at, call) {
  const name = call.name || call.tool || ''
  const raw = call.args || call.arguments || call.input || call.state?.input || {}
  const input = typeof raw === 'string' ? parse(raw) : raw
  const file = base(
    input.file_path ||
      input.filePath ||
      input.path ||
      input.TargetFile ||
      input.AbsolutePath ||
      (name === 'apply_patch' && typeof raw === 'string' && raw.match(/\*\*\* (?:Update|Add|Delete) File: (.+)/)?.[1]),
  )
  const suffix = file && !/[;&|$<>\r\n]/.test(file) ? ' ' + file.slice(0, 80) : ''
  let text = 'Using a tool'
  if (/update_plan|todowrite/i.test(name)) {
    plan(a, input)
    text = 'Updating the plan'
  } else if (/handback/i.test(name)) {
    a.report = short(input.message)
    a.status = 'done'
    text = 'Returning results'
  } else if (/bash|shell|command|exec|terminal/i.test(name) || call.type === 'local_shell_call') {
    text = 'Running a command'
    if (/\b(?:npm test|pytest|node --test|cargo test|go test)\b/.test(input.cmd || input.command || input.CommandLine))
      text += ': run the tests'
  } else if (/web|url|browser|fetch/i.test(name)) text = 'Reading the web'
  else if (/search|grep|glob|find|list/i.test(name)) text = 'Searching files'
  else if (/edit|write|replace|patch/i.test(name)) text = suffix ? 'Editing' + suffix : 'Editing files'
  else if (/read|view/i.test(name)) text = suffix ? 'Reading' + suffix : 'Reading a file'
  else if (/agent|^task$/i.test(name)) text = 'Delegating work'
  step(a, at, text)
}

// Agents wrap their own notes to the model in tags; those are not what the person asked for.
const asked = (c) =>
  short(
    (typeof c === 'string' ? c : content(c))
      .replace(/<([\w-]+)[^>]*>[\s\S]*?<\/\1>/g, ' ')
      .split('===== BRIEF =====')
      .at(-1)
      .replace(/^\s*#+\s*/, ''),
  )
const content = (c) =>
  Array.isArray(c)
    ? c
        .map((x) => x?.text)
        .filter(Boolean)
        .join(' ')
    : short(c)
export function feed(a, j) {
  if (a.vendor === 'copilot') {
    const d = j.data
    if (!d || j.checkpoint || j.agentId) return
    const at = Date.parse(j.timestamp)
    if (!Number.isFinite(at)) return
    stamp(a, at)
    if (j.type === 'session.start') {
      a.id = short(d.sessionId) || a.id
      if (typeof d.context?.cwd === 'string') a.cwd = d.context.cwd
    } else if (j.type === 'user.message') {
      a.task = asked(d.content)
      a.status = 'working'
    } else if (j.type === 'assistant.message') step(a, at, short(d.content), 'say')
    else if (j.type === 'assistant.usage') {
      a.model = short(d.model) || a.model
      meter(a, j, at)
    } else if (j.type === 'session.error') a.status = 'error'
    else if (['session.idle', 'session.shutdown'].includes(j.type)) a.status = 'waiting'
    return
  }
  const p = j.payload || j.message || j
  const type = j.type
  if (type === 'session_meta' || (a.vendor === 'gemini' && j.sessionId && j.startTime)) {
    a.id = short(p.id) || short(j.sessionId) || a.id
    a.parentId = short(p.parent_thread_id || p.source?.subagent?.thread_spawn?.parent_thread_id) || null
    if (p.originator === 'codex_exec') a.oneShot = true
    a.startedAt = Date.parse(p.timestamp || j.startTime || j.timestamp) || null
  }
  if (a.vendor === 'claude' && !['user', 'assistant'].includes(type)) return
  if (typeof j.cwd === 'string') a.cwd = j.cwd
  if (typeof p.cwd === 'string') a.cwd = p.cwd
  if (typeof p.model === 'string') a.model = p.model
  const at = typeof j.timestamp === 'number' ? j.timestamp : Date.parse(j.timestamp || j.created_at)
  if (!Number.isFinite(at)) return
  stamp(a, at)
  meter(a, j, at)
  if (type === 'event_msg') {
    if (['error', 'turn_aborted'].includes(p.type)) a.status = 'error'
    if (p.type === 'task_started') a.status = 'working'
    if (p.type === 'task_complete') {
      a.status = 'waiting'
      a.report = short(p.last_agent_message) || a.report
    }
    if (p.type === 'user_message') a.task = asked(p.message) || a.task
    if (p.item?.type === 'UserMessage') a.task = asked(p.item.content) || a.task
    return
  }
  if (['user', 'USER_INPUT'].includes(type) || p.role === 'user') {
    if (type === 'USER_INPUT') a.cwd ||= j.content?.match?.(/inside the workspace '([^']+)'/)?.[1] || ''
    a.task = asked(p.content) || a.task
    a.status = 'working'
    return
  }
  if (type === 'response_item') {
    if (p.type === 'reasoning') step(a, at, 'Thinking', 'think')
    if (['function_call', 'custom_tool_call', 'local_shell_call'].includes(p.type)) tool(a, at, p)
    if (p.role === 'assistant') step(a, at, short(content(p.content)), 'say')
    return
  }
  if (type === 'error' || j.status === 'ERROR') a.status = 'error'
  if (!['assistant', 'gemini', 'PLANNER_RESPONSE'].includes(type)) return
  a.status = 'working'
  const blocks = Array.isArray(p.content) ? p.content : [{ text: p.content }]
  const calls = j.tool_calls || j.toolCalls || []
  if (j.thinking || j.thoughts?.length) step(a, at, 'Thinking', 'think')
  for (const b of blocks) {
    if (b.type === 'thinking' || b.type === 'reasoning') step(a, at, 'Thinking', 'think')
    else if (['tool_use', 'tool'].includes(b.type)) tool(a, at, b)
    else if (!b.type || b.type === 'text') step(a, at, short(b.text), 'say')
  }
  for (const call of calls) tool(a, at, call)
  if (p.error || j.status === 'ERROR') a.status = 'error'
  else if (['end_turn', 'stop_sequence'].includes(p.stop_reason) || (type !== 'assistant' && !calls.length && content(p.content)))
    a.status = 'waiting'
}

const firstNames =
  'Ada Leo Mira Kai Tess Theo Ivy Owen Elle Finn Rosa Noah Alma Max Zoe Sam Aria Ben Lia Ezra Jade Hugo Iris Milo Nia Luca Mae Remy Vera Eli Maya Ash'.split(
    ' ',
  )
export function identify(records) {
  const used = new Set()
  const parents = new Map(records.map((a) => [a.id, a.parentId]))
  return records
    .slice()
    .sort((a, b) => String(a.id).localeCompare(String(b.id)))
    .map((a) => {
      if (!a.parentId) return { ...a, name: names[a.vendor], role: 'Main session' }
      let parentId = a.parentId
      const seen = new Set()
      while (parents.get(parentId) && !seen.has(parentId)) {
        seen.add(parentId)
        parentId = parents.get(parentId)
      }
      let hash = 0
      for (const c of a.id) hash = (hash * 31 + c.charCodeAt(0)) >>> 0
      let name,
        i = 0
      do {
        name = firstNames[(hash + i) % firstNames.length]
        if (i >= firstNames.length) name += ' ' + (1 + Math.floor(i / firstNames.length))
        i++
      } while (used.has(name))
      used.add(name)
      return { ...a, parentId, name, role: 'Sub-agent' }
    })
}
