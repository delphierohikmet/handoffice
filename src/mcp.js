import { createInterface } from 'node:readline'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { vendors, UserError, check } from './errors.js'

// How long a question keeps the agent waiting before it has to end its turn.
export const ANSWER_WAIT = 40000

const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
const text = { type: 'string' },
  nonempty = { ...text, minLength: 1 },
  array = { type: 'array', items: nonempty }
const id = { ...text, pattern: '^h_[a-z0-9]{10}$' },
  to = { enum: [...vendors, 'any'], type: 'string' }
function tool(name, description, properties, required, call) {
  return {
    name,
    description,
    inputSchema: { type: 'object', properties, required, additionalProperties: false },
    call,
  }
}
function valid(schema, value) {
  if (schema.type === 'array') return Array.isArray(value) && value.every((v) => valid(schema.items, v))
  if (schema.type === 'integer') return Number.isSafeInteger(value) && value >= schema.minimum && value <= schema.maximum
  return (
    typeof value === 'string' &&
    (!schema.minLength || value.trim()) &&
    (!schema.enum || schema.enum.includes(value)) &&
    (!schema.pattern || new RegExp(schema.pattern).test(value))
  )
}
function vendor(client) {
  const name = String(client?.name ?? client ?? '').toLowerCase()
  return vendors.find((v) => name.includes(v)) ?? (name.includes('agy') ? 'antigravity' : 'agent')
}
function summary({ id, title, vendor, project, status, createdAt, updatedAt }) {
  return { id, title, vendor, project, status, createdAt, updatedAt }
}
export async function runMcp({
  handoffs: h,
  memory: m,
  tasks,
  questions,
  client,
  input = process.stdin,
  output = process.stdout,
  taskId = process.env.HANDOFFICE_TASK || null,
  waitMs = ANSWER_WAIT,
}) {
  const actor = { kind: 'agent', name: vendor(client) }
  const taskKey = { ...text, pattern: '^t_[a-z0-9]{10}$' }
  function ownTask(id) {
    check(taskId && (!id || id === taskId), 'Only the current task is available')
    return tasks.get(taskId)
  }
  function canClose(id) {
    check(
      !tasks?.list().some((t) => t.handoffId === id && t.claimed && !['done', 'cancelled'].includes(t.status)),
      'This handoff will close on task approval',
    )
  }
  async function ask({ text, options, cwd = process.cwd() }) {
    const task = taskId ? ownTask() : null
    let question = questions.create({
      taskId,
      vendor: task?.runs.at(-1)?.vendor ?? task?.activeVendor ?? actor.name,
      cwd: task?.cwd ?? cwd,
      project: task?.project,
      text,
      options,
    })
    const deadline = Date.now() + waitMs
    while (question.status === 'open' && Date.now() < deadline) {
      await delay(Math.min(250, deadline - Date.now()))
      question = questions.get(question.id)
    }
    if (question.status === 'answered') return question.answer
    if (question.status === 'withdrawn') return 'Question withdrawn.'
    return taskId
      ? 'No answer yet. End your turn now; you will be continued with the answer.'
      : 'No answer yet. Use check_answer with id ' + question.id
  }
  const tools = [
    tool(
      'list_handoffs',
      'List newest handoffs filtered by exact project, status or recipient.',
      { project: text, status: { type: 'string', enum: ['open', 'accepted', 'done', 'declined'] }, to },
      [],
      (a) => h.list(a),
    ),
    tool('get_handoff', 'Read the full brief with binding rules first.', { id }, ['id'], (a) => h.brief(a.id)),
    tool(
      'create_handoff',
      'Hand work to another agent. Set parentId to preserve rules. An accepted handoff in cwd is the default parent. Rules append verbatim.',
      {
        title: nonempty,
        to,
        cwd: nonempty,
        project: text,
        parentId: id,
        done: text,
        next: text,
        decisions: array,
        files: array,
        rules: array,
        fromAgentId: nonempty,
      },
      ['title', 'to', 'cwd'],
      (a) => {
        const handoff = h.create(a, actor)
        return { handoff, carriedRules: handoff.rules.filter((r) => r.origin !== handoff.id) }
      },
    ),
    tool('accept_handoff', 'Claim an open handoff as this client.', { id }, ['id'], (a) => h.accept(a.id, actor)),
    tool('complete_handoff', 'Close work and record the result.', { id, result: nonempty }, ['id', 'result'], (a) => {
      canClose(a.id)
      return h.complete(a.id, a, actor)
    }),
    tool('decline_handoff', 'Decline work and record why.', { id, reason: nonempty }, ['id', 'reason'], (a) => {
      canClose(a.id)
      return h.decline(a.id, a, actor)
    }),
    tool('add_rule', 'Append a binding rule verbatim. Only humans can release rules.', { id, text: nonempty }, ['id', 'text'], (a) =>
      h.addRule(a.id, a.text, actor),
    ),
    tool(
      'search_memory',
      'Find notes by words or prefixes. Use an empty q for recent notes.',
      { q: text, project: text, limit: { type: 'integer', minimum: 1, maximum: 100 } },
      ['q'],
      (a) => m.search(a.q, a),
    ),
    tool('get_note', 'Read one Markdown note by memory id.', { id: { ...text, pattern: '^m_[a-z0-9]{10}$' } }, ['id'], (a) => m.get(a.id)),
    tool(
      'save_note',
      'Create a shared Markdown note with optional project and tags.',
      { title: nonempty, body: text, tags: array, project: text },
      ['title', 'body'],
      (a) => m.add(a, actor),
    ),
    tool(
      'propose_task',
      'Propose a backlog task. Only a person can queue it.',
      { title: nonempty, prompt: nonempty, cwd: nonempty, vendor: { type: 'string', enum: vendors }, rules: array, handoffId: id },
      ['title', 'prompt', 'cwd', 'vendor'],
      (a) => tasks.create(a, actor),
    ),
    tool('list_tasks', 'List recent task summaries.', { project: text, status: text }, [], ({ project, status }) =>
      tasks
        .list()
        .filter((t) => (!project || t.project === project) && (!status || t.status === status))
        .slice(0, 100)
        .map(summary),
    ),
    tool('get_task', 'Read your task, active rules and thread.', { id: taskKey }, [], ({ id }) => {
      const task = ownTask(id)
      const inherited = task.handoffId
        ? h
            .get(task.handoffId)
            .rules.filter((r) => !r.released)
            .map((r) => r.text)
        : []
      return { ...summary(task), rules: [...inherited, ...task.rules], prompt: task.prompt, thread: task.thread }
    }),
    tool(
      'ask_person',
      'Ask a person for a decision. Waits up to 40 seconds.',
      { text: nonempty, options: array, cwd: nonempty },
      ['text'],
      ask,
    ),
    tool('check_answer', 'Check a previous question.', { id: { ...text, pattern: '^q_[a-z0-9]{10}$' } }, ['id'], ({ id }) => {
      const q = questions.get(id)
      check(q.taskId === taskId && (taskId || q.vendor === actor.name), 'Question belongs to another agent')
      return { id, status: q.status, answer: q.answer }
    }),
    tool('read_messages', 'Read the current task thread, including waiting messages.', {}, [], () => ownTask().thread),
  ]
  const pending = new Set()
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    let request,
      id = null
    const send = (payload) => output.write(JSON.stringify({ jsonrpc: '2.0', id, ...payload }) + '\n')
    const fail = (code, message) => send({ error: { code, message } })
    try {
      request = JSON.parse(line)
    } catch {
      fail(-32700, 'Parse error')
      continue
    }
    if (
      request?.jsonrpc !== '2.0' ||
      typeof request.method !== 'string' ||
      (request.id != null && !['number', 'string'].includes(typeof request.id))
    ) {
      fail(-32600, 'Invalid request')
      continue
    }
    if (!Object.hasOwn(request, 'id')) continue
    id = request.id
    const { method, params: p = {} } = request
    if (!p || typeof p !== 'object' || Array.isArray(p)) {
      fail(-32602, 'Invalid params')
      continue
    }
    if (method === 'initialize') {
      if (!client) actor.name = vendor(p.clientInfo)
      const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
      send({
        result: {
          protocolVersion: versions.includes(p.protocolVersion) ? p.protocolVersion : versions[0],
          capabilities: { tools: {} },
          serverInfo: { name: 'handoffice', version: VERSION },
        },
      })
    } else if (method === 'ping') send({ result: {} })
    else if (method === 'tools/list') send({ result: { tools } })
    else if (method === 'tools/call') {
      const t = tools.find((t) => t.name === p.name),
        a = p.arguments ?? {}
      if (
        !t ||
        typeof a !== 'object' ||
        Array.isArray(a) ||
        !t.inputSchema.required.every((k) => Object.hasOwn(a, k)) ||
        !Object.entries(a).every(([k, v]) => Object.hasOwn(t.inputSchema.properties, k) && valid(t.inputSchema.properties[k], v))
      ) {
        fail(-32602, 'Unknown tool or invalid arguments')
        continue
      }
      const reply = (value) =>
        send({
          result: {
            content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
          },
        })
      const error = (e) => {
        if (e instanceof UserError) send({ result: { isError: true, content: [{ type: 'text', text: e.message }] } })
        else fail(-32603, 'Internal error')
      }
      try {
        const value = t.call(a)
        if (value instanceof Promise) {
          const response = value.then(reply, error).finally(() => pending.delete(response))
          pending.add(response)
        } else reply(value)
      } catch (e) {
        error(e)
      }
    } else fail(-32601, 'Method not found')
  }
  await Promise.all(pending)
}
