import test from 'node:test'
import assert from 'node:assert/strict'
import { report, limits } from '../src/usage.js'

const from = +new Date('2025-02-01T00:00:00')
const day = +new Date('2025-02-02T00:00:00')
const to = day + 300
const usage = { input: 1e6, cached: 5e5, output: 1e5 }
const prices = { fast: { input: 2, cached: 1, output: 10 } }
const record = {
  vendor: 'claude',
  project: 'repo',
  id: 'a',
  model: 'fast',
  usageDaily: { [from]: { fast: usage }, [day]: { slow: usage } },
  spans: [
    { from: from - 200, to: from + 100 },
    { from: day - 100, to: to + 200 },
  ],
}

test('aggregate across local days, clipping spans, pricing known models and counting sessions once', () => {
  const result = report({ records: [record], from, to, prices })
  assert.deepEqual(result.total, {
    key: 'total',
    usage: { input: 2e6, cached: 1e6, output: 2e5 },
    costUsd: 3.5,
    costPartial: true,
    activeMs: 500,
    sessions: 1,
  })
  assert.deepEqual(
    result.byDay.map((r) => [r.key, r.activeMs]),
    [
      ['2025-02-01', 200],
      ['2025-02-02', 300],
    ],
  )
  assert.equal(result.byVendor[0].sessions, 1)
  assert.equal(result.byProject[0].key, 'repo')
  assert.equal(result.byModel[1].costUsd, null)
  assert.equal(result.byModel[1].costPartial, false)
  assert.equal(report({ records: [record], from, to: day, prices }).total.costPartial, false)
})

test('resumed jobs without logs and overlapping logs use reported cost once', () => {
  const jobs = [1, 2].map((id) => ({ id, vendor: 'claude', sessionId: 'a', startedAt: from + id, costUsd: id, usage, model: 'fast' }))
  const run = (records) => report({ from, to: day, jobs, records, prices }).total
  assert.equal(run([]).usage.input, 2e6)
  assert.equal(run([]).sessions, 1)
  assert.deepEqual(run([record]).usage, usage)
  assert.equal(run([record]).costUsd, 3)
  assert.equal(run([{ ...record, costDaily: { [from]: { fast: 0 } } }]).costUsd, 0)
  assert.equal(run([]).costUsd, 3)
  assert.equal(report({ from, to: day, jobs: [{ ...jobs[0], startedAt: day }] }).total.sessions, 0)
})

test('most recent limit per vendor and window, including runner failures', () => {
  const weekly = { vendor: 'codex', window: 'weekly', seenAt: 20, resetsAt: null, usedPercent: 20 }
  const jobs = [{ vendor: 'claude', limit: { resetsAt: 99 }, endedAt: 30 }]
  assert.deepEqual(limits([{ limits: [weekly, { ...weekly, seenAt: 10 }] }], jobs), [
    weekly,
    { vendor: 'claude', window: 'run', seenAt: 30, resetsAt: 99, usedPercent: 100 },
  ])
})

test('a bill covering two days replaces estimates even before backfill finishes', () => {
  const jobs = [{ vendor: 'claude', sessionId: 'a', startedAt: day - 100, endedAt: day + 10, costUsd: 4 }]
  const result = report({ records: [{ ...record, usagePending: true }], from, to, jobs, prices })
  assert.equal(result.usagePending, true)
  assert.equal(result.total.costUsd, 4)
  assert.equal(result.total.sessions, 1)
})
