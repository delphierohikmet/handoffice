import assert from 'node:assert/strict'
import test from 'node:test'
import { along, length, plan, pods, route, seated } from '../web/scene/layout.js'
import { busyTimes, cast, duration, momentAt, stateAt } from '../web/replay.js'

const agent = (id, extra = {}) => ({
  id,
  vendor: 'claude',
  name: id,
  parentId: null,
  status: 'working',
  project: 'p',
  lastAt: 1,
  spans: [],
  steps: 1,
  ...extra,
})

test('sub-agents sit with their main session', () => {
  const list = pods([agent('kid', { parentId: 'main' }), agent('main'), agent('orphan', { parentId: 'gone' })])
  assert.deepEqual(
    list.map((p) => p.map((a) => a.id)),
    [['main', 'kid'], ['orphan']],
  )
})

test('a parent loop in the data does not hang the layout', () => {
  assert.equal(pods([agent('a', { parentId: 'b' }), agent('b', { parentId: 'a' })]).flat().length, 2)
})

test('everyone gets their own desk inside the room', () => {
  const people = Array.from({ length: 18 }, (_, i) => agent(`a${i}`, { parentId: i % 4 ? `a${i - (i % 4)}` : null }))
  const p = plan(people),
    spots = [...p.desks.values()]
  assert.equal(spots.length, 18)
  assert.equal(new Set(spots.map((s) => `${s.x},${s.y}`)).size, 18)
  for (const s of spots) assert.ok(s.x > 0.9 && s.x < p.w - 0.9 && s.y > 0.9 && s.y < p.h - 0.9)
})

test('an empty office still has a room', () => {
  const p = plan([])
  assert.ok(p.w > 5 && p.h > 4 && p.desks.size === 0)
})

test('active people keep their seats when the office is full', () => {
  const people = [...Array.from({ length: 30 }, (_, i) => agent(`old${i}`, { status: 'done' })), agent('busy')]
  const ids = seated(people).map((a) => a.id)
  assert.equal(ids.length, 18)
  assert.ok(ids.includes('busy'))
})

test('people go home two hours after their last work, but the office is never empty', () => {
  const now = 1e9,
    old = agent('old', { status: 'done', lastAt: now - 3 * 3600000 })
  assert.deepEqual(
    seated([old, agent('new', { status: 'done', lastAt: now })], { now }).map((a) => a.id),
    ['new'],
  )
  assert.deepEqual(
    seated([old], { now }).map((a) => a.id),
    ['old'],
  )
})

test('a walk starts and ends at the right desks', () => {
  const path = route({ x: 2, y: 2 }, { x: 8, y: 5 }),
    end = along(path, length(path))
  assert.deepEqual([along(path, 0).x, along(path, 0).y], [2, 1.65])
  assert.ok(Math.abs(end.x - 9.2) < 1e-9 && Math.abs(end.y - 5.45) < 1e-9)
})

test('replay skips idle time', () => {
  const day = {
    from: 0,
    to: 86400000,
    handoffs: [],
    agents: [
      agent('a', {
        spans: [
          { from: 1000000, to: 2000000 },
          { from: 50000000, to: 51000000 },
        ],
      }),
    ],
  }
  const busy = busyTimes(day)
  assert.equal(busy.length, 2)
  assert.equal(momentAt(busy, 0), 1000000)
  assert.equal(momentAt(busy, 0.75), 50500000)
  assert.equal(momentAt(busy, 1), 51000000)
})

test('hidden names never reach the film', () => {
  const day = {
    from: 0,
    to: 100,
    agents: [agent('a', { project: 'SECRET', task: 'SECRET', spans: [{ from: 0, to: 50 }] })],
    handoffs: [{ id: 'h', from: 'claude', to: 'codex', title: 'SECRET', createdAt: 1, rules: [] }],
  }
  const s = stateAt(day, day.agents, 10, true)
  assert.ok(![s.agents[0].project, s.agents[0].now, s.handoffs[0].title].includes('SECRET'))
  assert.equal(stateAt(day, day.agents, 10, false).handoffs[0].title, 'SECRET')
})

test('the cast keeps sub-agents together with their main session', () => {
  const people = [agent('main', { steps: 0 }), agent('kid', { parentId: 'main', steps: 99 }), agent('x', { steps: 5 })]
  assert.deepEqual(
    cast(people, 2).map((a) => a.id),
    ['main', 'kid'],
  )
})

test('durations read naturally', () => {
  assert.equal(duration(59 * 60000), '59 min')
  assert.equal(duration(120 * 60000), '2 h')
  assert.equal(duration(125 * 60000), '2 h 5 min')
})
