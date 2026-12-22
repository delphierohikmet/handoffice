import { createInterface } from 'node:readline'
import { vendors, UserError } from './errors.js'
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
  if (schema.type === 'integer')
    return Number.isSafeInteger(value) && value >= schema.minimum && value <= schema.maximum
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
export async function runMcp({
  handoffs: h,
  memory: m,
  client,
  input = process.stdin,
  output = process.stdout,
}) {
  const actor = { kind: 'agent', name: vendor(client) }
  const tools = [
    tool(
      'list_handoffs',
      'List newest handoffs filtered by exact project, status or recipient.',
      { project: text, status: { type: 'string', enum: ['open', 'accepted', 'done', 'declined'] }, to },
      [],
      (a) => h.list(a),
    ),
    tool('get_handoff', 'Read the full brief with binding rules first.', { id }, ['id'], (a) =>
      h.brief(a.id),
    ),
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
    tool('accept_handoff', 'Claim an open handoff as this client.', { id }, ['id'], (a) =>
      h.accept(a.id, actor),
    ),
    tool(
      'complete_handoff',
      'Close work and record the result.',
      { id, result: nonempty },
      ['id', 'result'],
      (a) => h.complete(a.id, a, actor),
    ),
    tool(
      'decline_handoff',
      'Decline work and record why.',
      { id, reason: nonempty },
      ['id', 'reason'],
      (a) => h.decline(a.id, a, actor),
    ),
    tool(
      'add_rule',
      'Append a binding rule verbatim. Only humans can release rules.',
      { id, text: nonempty },
      ['id', 'text'],
      (a) => h.addRule(a.id, a.text, actor),
    ),
    tool(
      'search_memory',
      'Find notes by words or prefixes. Use an empty q for recent notes.',
      { q: text, project: text, limit: { type: 'integer', minimum: 1, maximum: 100 } },
      ['q'],
      (a) => m.search(a.q, a),
    ),
    tool(
      'get_note',
      'Read one Markdown note by memory id.',
      { id: { ...text, pattern: '^m_[a-z0-9]{10}$' } },
      ['id'],
      (a) => m.get(a.id),
    ),
    tool(
      'save_note',
      'Create a shared Markdown note with optional project and tags.',
      { title: nonempty, body: text, tags: array, project: text },
      ['title', 'body'],
      (a) => m.add(a, actor),
    ),
  ]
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
          serverInfo: { name: 'handoffice', version: '0.1.0' },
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
        !Object.entries(a).every(
          ([k, v]) =>
            Object.hasOwn(t.inputSchema.properties, k) && valid(t.inputSchema.properties[k], v),
        )
      ) {
        fail(-32602, 'Unknown tool or invalid arguments')
        continue
      }
      try {
        const value = t.call(a)
        send({
          result: {
            content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
          },
        })
      } catch (e) {
        if (e instanceof UserError)
          send({ result: { isError: true, content: [{ type: 'text', text: e.message }] } })
        else fail(-32603, 'Internal error')
      }
    } else fail(-32601, 'Method not found')
  }
}
