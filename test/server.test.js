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

import { createServer } from '../src/server.js'
import { HandoffStore } from '../src/stores/handoffs.js'
import { MemoryStore } from '../src/stores/memory.js'
import { setTimeout as wait } from 'node:timers/promises'
async function setup(t, options = {}) {
  const home = temp(t),
    handoffs = new HandoffStore(home),
    memory = new MemoryStore(home)
  let scans = 0
  const office = {
    agents() {
      scans++
      return [{ task: 'password=example' }]
    },
    folders: () => [],
    day: (date) => ({ date }),
  }
  const server = createServer({
    office,
    handoffs,
    memory,
    jobs: { list: () => [], runnable: () => false },
    demo: true,
    port: 0,
    version: 'test',
    ...options,
  })
  const url = await server.listen()
  t.after(() => server.close())
  return {
    url,
    scans: () => scans,
    post: (path, data) =>
      fetch(url + '/api/' + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
  }
}
test('HTTP validation, demo, redaction and persistence', async (t) => {
  const { url, post } = await setup(t)
  assert.equal((await fetch(url, { headers: { Origin: 'https://invalid.example' } })).status, 403)
  assert.equal((await fetch(url + '/api/jobs', { method: 'POST' })).status, 415)
  assert.equal((await post('jobs', {})).status, 409)
  assert.equal((await post('jobs/x/stop', {})).status, 409)
  assert.equal((await post('memory', { title: 'x'.repeat(210000) })).status, 413)
  const h = await (await post('handoffs', { title: 'Example', rules: ['rule'] })).json()
  const path = 'handoffs/' + h.id
  assert.equal((await (await post(path + '/accept', {})).json()).status, 'accepted')
  assert.ok((await (await post(path + '/rules/' + h.rules[0].id + '/release', { reason: 'ok' })).json()).rules[0].released)
  await post('memory', { title: 'searchable' })
  assert.equal((await (await fetch(url + '/api/memory?q=search')).json()).notes.length, 1)
  const state = await fetch(url + '/api/state')
  assert.match(state.headers.get('content-security-policy'), /default-src 'self'/)
  assert.equal((await state.json()).agents[0].task, 'password=[redacted]')
  assert.equal((await fetch(url + '/api/day?date=2025-02-30')).status, 400)
  assert.equal((await fetch(url + '/%2e%2e%2fsrc/server.js')).status, 400)
})
test('one shared poll and no state for clock-only changes', async (t) => {
  const { url, post, scans } = await setup(t)
  assert.equal(scans(), 0)
  const reader = (await fetch(url + '/api/stream')).body.getReader()
  await reader.read()
  // The first poll comes after 1.5 s; a busy computer may need longer.
  for (let i = 0; i < 100 && scans() < 2; i++) await wait(50)
  assert.equal(scans(), 2)
  await post('memory', { title: 'change' })
  const next = await reader.read()
  assert.match(Buffer.from(next.value).toString(), /"memoryCount":1/)
  await reader.cancel()
})
import { get } from 'node:http'
test('untrusted Host is rejected even from loopback', async (t) => {
  const { url } = await setup(t)
  const response = await new Promise((resolve, reject) =>
    get(url + '/api/state', { headers: { Host: 'attacker.invalid:' + new URL(url).port } }, resolve).on('error', reject),
  )
  response.resume()
  assert.equal(response.statusCode, 403)
})
