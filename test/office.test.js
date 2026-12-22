import test from 'node:test'
import assert from 'node:assert/strict'
import { Office } from '../src/office.js'
test('Idle thresholds, parent links and day totals', () => {
  const now = +new Date('2025-01-02T12:00:00')
  const scan = () =>
    [0, 5, 30].map((n) => ({
      vendor: 'codex',
      id: String(n),
      parentId: n ? '0' : null,
      status: 'working',
      lastAt: now - n * 60000,
      spans: [{ from: now - 100, to: now }],
      stepCount: 42,
    }))
  const office = new Office({ adapters: [{ scan }], isAlive: () => undefined })
  const agents = office.agents(now)
  assert.deepEqual(
    agents.map((a) => a.status),
    ['working', 'quiet', 'stalled'],
  )
  assert.notEqual(agents[1].name, agents[2].name)
  office.isAlive = () => false
  assert.equal(office.agents(now)[0].status, 'stalled')
  assert.equal(office.day('2025-01-02').stats.steps, 126)
})
