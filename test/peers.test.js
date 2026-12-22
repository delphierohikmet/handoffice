import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Peers } from '../src/peers.js'

const link = 'https://office.test/?token=secret-token-123'
function setup(t, fetch) {
  const home = mkdtempSync(join(tmpdir(), 'peers-'))
  const peers = new Peers(home, { fetch })
  t.after(() => {
    peers.close()
    rmSync(home, { recursive: true, force: true })
  })
  return { peers, home }
}

test('polls immediately, clips remote agents and keeps tokens private', async (t) => {
  const requests = []
  const agent = { id: 'same', vendor: 'codex', status: 'working', name: 'x'.repeat(5000), extra: 'oops' }
  const { peers, home } = setup(t, (url, opts) => {
    requests.push({ url, opts })
    return Response.json({
      version: '2',
      me: { role: 'member' },
      agents: [null, agent, agent, { ...agent, id: 'nested', computer: 'other' }],
    })
  })
  const computer = peers.add({ link, name: 'work' })
  await t.waitFor(() => assert.equal(peers.states().length, 1))
  assert.equal(requests[0].url, 'https://office.test/api/state')
  assert.equal(requests[0].opts.headers.Authorization, 'Bearer secret-token-123')
  assert.equal(requests[0].opts.redirect, 'error')
  assert.equal(peers.list()[0].role, 'member')
  const { agents } = peers.states()[0]
  assert.equal(agents.length, 1)
  assert.equal(agents[0].computer, computer.id)
  assert.notEqual(agents[0].id, agent.id)
  assert.ok(agents[0].name.length < 5000)
  assert.ok(!('extra' in agents[0]))
  assert.doesNotMatch(JSON.stringify([computer, peers.list(), peers.states()]), /secret-token/)
  const file = join(home, 'computers.json')
  assert.match(readFileSync(file, 'utf8'), /secret-token/)
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600)
  peers.remove(computer.id)
  assert.deepEqual(peers.states(), [])
  assert.deepEqual(peers.list(), [])
})

test('refuses unsafe links and paths before sending credentials', async (t) => {
  const calls = []
  const { peers } = setup(t, (url) => {
    calls.push(url)
    return Response.json({}, { status: 403 })
  })
  peers.setLocal(443, ['self.test'])
  for (const url of [
    'ftp://host',
    'https://name:pass@host',
    'https://127.0.0.1',
    'https://self.test',
    'https://[::1]',
    'https://localhost',
  ])
    assert.throws(() => peers.add({ link: url + '/?token=x' }))
  const { id } = peers.add({ link })
  await t.waitFor(() => assert.equal(peers.list()[0].status, 'denied'))
  for (const path of [
    '/api/tasks/../settings',
    '/api/tasks/%2e%2e/settings',
    '/api/tasks/%252e%252e/settings',
    '/api/tasks//state',
    '//other/api/day',
    'https://office.test/api/tasks',
    '/api/tasks\\..',
    '/api/tasks%2f..',
    '/api/computers',
    '/api/settings',
    '/api/tasks/%',
  ])
    await assert.rejects(peers.forward(id, { path, method: 'GET' }), /Invalid peer path/)
  assert.equal(calls.length, 1)
  await peers.forward(id, { path: '/api/changes?cwd=%2Ftmp', method: 'GET' })
  assert.equal(calls[1], 'https://office.test/api/changes?cwd=%2Ftmp')
})

test('caps responses and handles invalid, unavailable, self or credential-echoing peers', async (t) => {
  let reply = () => Response.json({ agents: {} })
  const { peers } = setup(t, () => reply())
  const { id } = peers.add({ link })
  for (const fn of [
    () => Response.json('x'.repeat(3 * 1024 * 1024)),
    () => Response.json({ token: 'secret-token-123' }),
    () => Response.json({}, { headers: { 'X-Handoffice-Instance': peers.instance } }),
    () => {
      throw Error('private')
    },
  ]) {
    reply = fn
    await assert.rejects(
      peers.forward(id, { path: '/api/day', method: 'GET' }),
      (e) => !e.message.includes('private') && !e.message.includes('secret-token'),
    )
  }
  assert.deepEqual(peers.states(), [])
})
