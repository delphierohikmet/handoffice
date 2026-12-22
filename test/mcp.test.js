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
  assert.equal(replies[3].result.tools.length, 10)
  assert.equal(replies[4].error.code, -32601)
  assert.equal(replies[5].error.code, -32602)
  const created = JSON.parse(replies[6].result.content[0].text)
  assert.equal(created.handoff.from, 'claude')
  assert.deepEqual(created.carriedRules, parent.rules)
})
