import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'office-'))
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }))
  return dir
}

import { Readable } from 'node:stream'
import { runMcp } from '../src/mcp.js'
import { HandoffStore } from '../src/stores/handoffs.js'
import { MemoryStore } from '../src/stores/memory.js'
import { TaskStore, QuestionStore } from '../src/stores/tasks.js'
test('JSON lines, negotiation, errors and agent-only tools', async (t) => {
  const home = temp(t),
    handoffs = new HandoffStore(home),
    memory = new MemoryStore(home)
  const parent = handoffs.create({ title: 'Root', rules: ['keep'] }, { kind: 'human', name: 'human' })
  const lines = ['{', JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })]
  function rpc(method, params) {
    lines.push(JSON.stringify({ jsonrpc: '2.0', method, id: lines.length, params }))
  }
  rpc('initialize', { protocolVersion: '2025-03-26', clientInfo: { name: 'Claude Code' } })
  rpc('ping')
  rpc('tools/list')
  rpc('unknown')
  rpc('tools/call', { name: 'release_rule' })
  rpc('tools/call', {
    name: 'create_handoff',
    arguments: { title: 'Next', to: 'any', cwd: 'project', parentId: parent.id },
  })
  const replies = []
  await runMcp({
    handoffs,
    memory,
    input: Readable.from([lines.join('\n')]),
    output: { write: (s) => replies.push(JSON.parse(s)) },
  })
  assert.equal(replies.length, 7)
  assert.equal(replies[0].error.code, -32700)
  assert.equal(replies[1].result.protocolVersion, '2025-03-26')
  assert.deepEqual(replies[2].result, {})
  assert.equal(replies[3].result.tools.length, 16)
  assert.equal(replies[4].error.code, -32601)
  assert.equal(replies[5].error.code, -32602)
  const created = JSON.parse(replies[6].result.content[0].text)
  assert.equal(created.handoff.from, 'claude')
  assert.deepEqual(created.carriedRules, parent.rules)
})

function session(t) {
  const home = temp(t)
  const tasks = new TaskStore(home)
  const questions = new QuestionStore(home)
  const handoffs = new HandoffStore(home)
  async function calls(requests, options = {}, onReply = () => {}) {
    const lines = requests.map(([name, args], id) =>
      JSON.stringify({ jsonrpc: '2.0', id, method: name === 'ping' ? name : 'tools/call', params: { name, arguments: args } }),
    )
    const replies = []
    await runMcp({
      handoffs,
      tasks,
      questions,
      client: 'codex',
      taskId: null,
      waitMs: 0,
      ...options,
      input: Readable.from([lines.join('\n')]),
      output: {
        write: (line) => {
          const { id, result, error } = JSON.parse(line)
          replies.push({ id, data: result?.content?.[0].text, error: error?.code ?? result?.isError })
          onReply(id)
        },
      },
    })
    return replies
  }
  const proposal = { title: 'Improve', prompt: 'Improve tests', vendor: 'codex', cwd: home }
  return { tasks, questions, handoffs, calls, proposal }
}

test('MCP proposals can only enter backlog and cannot set privileged fields', async (t) => {
  const { tasks, calls, proposal } = session(t)
  const forbidden = [{ queue: true }, { check: 'echo bad' }, { autoApprove: true }, { protect: ['*'] }, { status: 'done' }]
  const [created, listed, ...errors] = await calls([
    ['propose_task', proposal],
    ['list_tasks'],
    ...forbidden.map((fields) => ['propose_task', { ...proposal, ...fields }]),
    ['approve_task'],
  ])
  assert.equal(tasks.list().length, 1)
  const task = JSON.parse(created.data)
  assert.equal(task.status, 'backlog')
  assert.equal(task.check, '')
  assert.equal(task.autoApprove, false)
  assert.equal(JSON.parse(listed.data)[0].id, task.id)
  assert.ok(errors.every((e) => e.error === -32602))
})

test('the task thread and active rules are scoped, and a ping and other calls pass a waiting question', async (t) => {
  const { tasks, questions, handoffs, calls, proposal } = session(t)
  const user = { kind: 'human', role: 'owner', name: 'you', id: 'local' }
  const h = handoffs.create({ title: 'Original', rules: ['exact rule', 'obsolete'] }, user)
  handoffs.releaseRule(h.id, h.rules[1].id, 'expired', user)
  const task = tasks.create({ ...proposal, rules: ['local rule'], handoffId: h.id }, user)
  task.thread.push({ id: 'msg', at: Date.now(), from: 'human', by: 'you', text: 'Hello', state: 'waiting' })
  tasks.save(task)
  const replies = await calls(
    [
      ['ask_person', { text: 'Proceed?', options: ['yes', 'no'], cwd: 'elsewhere' }],
      ['ping'],
      ['read_messages'],
      ['get_task'],
      ['get_task', { id: 't_1111111111' }],
    ],
    { taskId: task.id, waitMs: 2000 },
    (id) => {
      if (id !== 1) return
      const [q] = questions.list()
      assert.equal(q.taskId, task.id)
      assert.equal(q.cwd, task.cwd)
      questions.answer(q.id, 'yes', user)
    },
  )
  assert.deepEqual(
    replies.map((r) => r.id),
    [1, 2, 3, 4, 0],
  )
  assert.deepEqual(JSON.parse(replies[1].data), task.thread)
  assert.deepEqual(JSON.parse(replies[2].data).rules, ['exact rule', 'local rule'])
  assert.equal(replies[3].error, true)
  assert.equal(replies[4].data, 'yes')
  const [timeout] = await calls([['ask_person', { text: 'Next?' }]], { taskId: task.id })
  assert.equal(timeout.data, 'No answer yet. End your turn now; you will be continued with the answer.')
})

test('standalone agents can check their question later', async (t) => {
  const { calls, questions } = session(t)
  const [timeout] = await calls([['ask_person', { text: 'Which?' }]])
  const [q] = questions.list()
  assert.ok(timeout.data.includes(q.id))
  assert.equal(q.taskId, null)
  questions.answer(q.id, 'first', { name: 'you', role: 'owner' })
  const [reply] = await calls([['check_answer', { id: q.id }]])
  assert.equal(JSON.parse(reply.data).answer, 'first')
})

test('an agent cannot close a task handoff before approval', async (t) => {
  const { tasks, handoffs, proposal, calls } = session(t)
  const user = { role: 'owner', kind: 'human', name: 'Pat' }
  const h = handoffs.create({ title: 'Waiting for approval' }, user)
  const task = tasks.create({ ...proposal, handoffId: h.id }, user)
  tasks.save({ ...task, claimed: true, status: 'review' })
  const replies = await calls(
    [
      ['complete_handoff', { id: h.id, result: 'done' }],
      ['decline_handoff', { id: h.id, reason: 'stop' }],
    ],
    { taskId: task.id },
  )
  assert.ok(replies.every((r) => r.error === true))
  assert.equal(handoffs.get(h.id).status, 'open')
})
