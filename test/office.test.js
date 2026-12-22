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

test('Office shares project paths, tolerates failed scans and keeps daily counters private', () => {
  const now = Date.now()
  const day = new Date(now).setHours(0, 0, 0, 0)
  const usage = { input: 10, cached: 1, output: 5 }
  const limit = { vendor: 'codex', window: '5h', seenAt: now, usedPercent: 42, resetsAt: null }
  let folders
  const office = new Office({
    adapters: [
      {
        vendor: 'aider',
        scan: (_, paths) => {
          folders = paths
          return []
        },
      },
      {
        scan() {
          throw new Error('unavailable')
        },
      },
      {
        scan: () => [
          { vendor: 'codex', id: 'a', cwd: process.cwd(), lastAt: now, usage, usageDaily: { [day]: { fast: usage } }, limits: [limit] },
        ],
      },
    ],
  })
  const [agent] = office.agents(now)
  assert.equal(folders[0].path, process.cwd())
  assert.equal(agent.usageDaily, undefined)
  assert.equal(agent.limits, undefined)
  assert.deepEqual(office.usage(day, now + 1, { jobs: { list: () => [] } }).total.usage, usage)
  assert.deepEqual(office.limits(), [limit])
})
