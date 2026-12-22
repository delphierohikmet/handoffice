import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { Access } from '../src/access.js'
import { createServer } from '../src/server.js'

async function setup(t, options = {}) {
  const access = new Access(null)
  const users = Object.fromEntries(['viewer', 'member', 'owner'].map((role) => [role, access.invite({ role, name: role })]))
  const ok = () => ({ ok: true })
  const item = { id: 'x', prompt: 'password=test', thread: [], checkRun: { output: 'private' } }
  const store = { list: () => [item], get: () => item }
  const engine = Object.assign(new EventEmitter(), { tasks: store, schedules: store, questions: store })
  for (const action of 'create update queue cancel retry remove say diff approve undo rejectChanges answer changes saveSchedule removeSchedule runSchedule'.split(
    ' ',
  ))
    engine[action] = ok
  const server = createServer({
    access,
    engine,
    office: { agents: () => [], folders: () => [{ path: 'here' }], day: ok },
    handoffs: {
      list: () => [],
      create: (data, actor) => actor,
      accept: ok,
      complete: ok,
      decline: ok,
      addRule: ok,
      releaseRule: ok,
      brief: () => '',
    },
    memory: { count: () => 0, list: () => [], add: ok, update: ok, remove: ok },
    jobs: { list: () => [], runnable: () => false, start: ok, stop: ok, log: () => 'password=test' },
    peers: { add: ok, remove: ok, forward: () => ({ status: 200, data: ok() }) },
    plugins: { list: () => [{ name: 'plugin' }], enable: ok, disable: ok },
    ...options,
  })
  const base = await server.listen()
  t.after(() => server.close())
  function call(route, role, data = {}, headers = {}) {
    const [method, path] = route.split(' ')
    const auth = users[role] ? { Authorization: 'Bearer ' + users[role].token } : role === 'anonymous' ? { Via: 'proxy' } : {}
    return fetch(base + '/api/' + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...auth, ...headers },
      body: method === 'GET' ? undefined : JSON.stringify(data),
      signal: AbortSignal.timeout(5000),
    })
  }
  return { call, users, access, base, engine }
}

test('all API routes enforce the role matrix, including credential-free proxy and loopback', async (t) => {
  const { call, access } = await setup(t)
  const groups = [
    [
      'GET state',
      'GET stream',
      'GET day?date=2025-01-01',
      'GET memory',
      'GET handoffs/x/brief',
      'GET tasks/x',
      'GET tasks/x/diff',
      'GET changes?cwd=here',
      'GET usage?from=2025-01-01&to=2025-01-01',
      'GET computers/x/api/state',
    ],
    [
      'POST handoffs',
      ...['accept', 'complete', 'decline', 'rules', 'rules/y/release'].map((a) => 'POST handoffs/x/' + a),
      'POST memory',
      'PUT memory/x',
      'DELETE memory/x',
      'POST jobs',
      'POST jobs/x/stop',
      'GET jobs/x/log',
      'POST tasks',
      'PUT tasks/x',
      'DELETE tasks/x',
      ...['queue', 'cancel', 'retry', 'say', 'approve', 'undo', 'reject'].map((a) => 'POST tasks/x/' + a),
      'POST questions/x/answer',
      'POST schedules',
      'PUT schedules/x',
      'DELETE schedules/x',
      'POST schedules/x/run',
      'POST computers/x/api/tasks',
      'PUT computers/x/api/tasks/x',
      'DELETE computers/x/api/tasks/x',
      'GET computers/x/api/jobs/x/log',
    ],
    [
      'GET people',
      'POST people',
      'PUT people/id',
      'POST people/id/link',
      'DELETE people/id',
      'POST computers',
      'DELETE computers/x',
      'GET settings',
      'PUT settings',
      'GET plugins',
    ],
    ['GET pair', 'POST plugins/x/enable', 'POST plugins/x/disable'],
  ]
  for (const [rank, role] of ['viewer', 'member', 'owner', 'local', 'anonymous'].entries()) {
    const { person } = access.invite({ name: 'target', role: 'viewer' })
    for (const [min, routes] of groups.entries())
      for (const route of routes) {
        const data = route === 'POST people' ? { name: 'new', role: 'member' } : route === 'PUT people/id' ? { role: 'member' } : {}
        const r = await call(route.replace('/id', '/' + person.id), role, data)
        assert.equal(r.status, rank >= min && role !== 'anonymous' ? 200 : 403, role + ' ' + route)
        await r.body.cancel()
      }
  }
})

test('member input cannot inject privileged fields, including through forwarding', async (t) => {
  const { call } = await setup(t)
  for (const prefix of ['', 'computers/x/api/']) {
    for (const field of ['check', 'setup', 'protect', 'autoApprove']) {
      for (const [path, data] of [
        ['tasks', { [field]: true }],
        ['schedules', { template: { [field]: true } }],
      ]) {
        assert.equal((await call('POST ' + prefix + path, 'member', data)).status, 403)
      }
    }
    assert.equal((await call('POST ' + prefix + 'tasks/x/approve', 'member', { force: true })).status, 403)
    assert.equal((await call('POST ' + prefix + 'tasks', 'owner', { createdBy: 'fake' })).status, 400)
  }
  assert.equal((await call('PUT settings', 'owner', { plugins: {} })).status, 400)
  assert.deepEqual(await (await call('POST handoffs', 'member')).json(), { kind: 'human', name: 'member' })
  assert.equal((await (await call('GET jobs/x/log', 'member')).json()).text, 'password=[redacted]')
})

test('cookie identity, proxy guard, stream revocation, redaction and token throttling', async (t) => {
  const { call, users } = await setup(t)
  for (const header of ['Via', 'Forwarded', 'X-Forwarded-Host'])
    assert.equal((await call('GET state', 'local', {}, { [header]: '' })).status, 403)
  const cookie = { Cookie: 'handoffice=' + users.viewer.token }
  const state = await (await call('GET state', 'local', {}, cookie)).json()
  assert.equal(state.me.role, 'viewer')
  assert.deepEqual(state.plugins, [])
  assert.deepEqual(state.tasks, [{ id: 'x', prompt: 'password=[redacted]', checkRun: {} }])
  assert.equal((await (await call('GET state', 'owner')).json()).plugins.length, 1)
  for (const method of ['PUT', 'DELETE']) {
    const reader = (await call('GET stream', 'local', {}, cookie)).body.getReader()
    const first = Buffer.from((await reader.read()).value).toString()
    assert.match(first, /"plugins":\[\]/)
    const changed = await call(method + ' people/' + users.viewer.person.id, 'owner', method === 'PUT' ? { role: 'member' } : {})
    assert.equal(changed.status, 200)
    assert.equal((await reader.read()).done, true)
  }
  for (let i = 0; i < 11; i++) assert.equal((await call('GET state', 'local', {}, cookie)).status, i === 10 ? 429 : 403)
  assert.equal((await call('GET state', 'local')).status, 200)
})

test('invite exchange sets the person cookie, rotation revokes it and LAN-off invites explain the missing link', async (t) => {
  const { call, base } = await setup(t, { lan: true, host: 'office.test' })
  const input = { name: 'Sam', role: 'viewer' }
  const { person, link } = await (await call('POST people', 'owner', input)).json()
  const invite = new URL(link)
  assert.equal(invite.hostname, 'office.test')
  const response = await fetch(base + '/' + invite.search, { redirect: 'manual' })
  assert.equal(response.status, 302)
  const cookie = response.headers.get('set-cookie')
  assert.match(cookie, /HttpOnly; SameSite=Strict/)
  const headers = { Cookie: cookie.split(';')[0] }
  assert.equal((await (await call('GET state', 'local', {}, headers)).json()).me.id, person.id)
  assert.equal((await call('POST people/' + person.id + '/link', 'owner')).status, 200)
  assert.equal((await call('GET state', 'local', {}, headers)).status, 403)
  const local = await setup(t)
  const disabled = await (await local.call('POST people', 'owner', input)).json()
  assert.equal(disabled.link, null)
  assert.match(disabled.message, /LAN/)
})

test('linked owner state respects local viewer restrictions', async (t) => {
  const { call } = await setup(t, {
    peers: {
      forward: () => ({
        status: 200,
        data: {
          agents: [{ computer: 'nested' }],
          computers: [{ id: 'x' }],
          settings: { projects: { here: { setup: 'command' } } },
          plugins: [{ name: 'private' }],
        },
      }),
    },
  })
  const result = await (await call('GET computers/x/api/state', 'viewer')).json()
  assert.deepEqual(result, { agents: [], computers: [], settings: { projects: {} }, plugins: [] })
})

test('another office can speak for a lesser person, never for a greater one', async (t) => {
  const { call } = await setup(t)
  const as = (role) => ({ 'X-Handoffice-Peer': '1', 'X-Handoffice-Role': role })
  assert.equal((await call('GET settings', 'owner', {}, as('member'))).status, 403)
  assert.equal((await call('POST tasks', 'owner', { check: 'x' }, as('member'))).status, 403)
  assert.equal((await call('GET people', 'member', {}, as('owner'))).status, 403)
})

test('members only use watched folders, never see the data folder, and no site can frame the office', async (t) => {
  const { call, base } = await setup(t)
  for (const [route, wrap] of [
    ['POST tasks', (cwd) => ({ cwd })],
    ['PUT tasks/x', (cwd) => ({ cwd })],
    ['POST schedules', (cwd) => ({ template: { cwd } })],
    ['PUT schedules/x', (cwd) => ({ template: { cwd } })],
  ]) {
    assert.equal((await call(route, 'member', wrap('elsewhere'))).status, 403)
    assert.equal((await call(route, 'member', wrap('here'))).status, 200)
    assert.equal((await call(route, 'owner', wrap('elsewhere'))).status, 200)
  }
  assert.equal('home' in (await (await call('GET state', 'member')).json()), false)
  assert.match((await fetch(base + '/')).headers.get('content-security-policy'), /frame-ancestors 'none'/)
})
