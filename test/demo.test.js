import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DemoOffice } from '../src/demo.js'
import { MemoryStore } from '../src/stores/memory.js'
import { HandoffStore } from '../src/stores/handoffs.js'

test('Paper Lantern loops and seeds one chain only', (t) => {
  const home = fs.mkdtempSync(join(tmpdir(), 'paper-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const demo = new DemoOffice(),
    h = new HandoffStore(home),
    m = new MemoryStore(home)
  demo.seed(h, m)
  demo.seed(h, m)
  assert.equal(m.count(), 6)
  const cards = h.list()
  assert.equal(cards.length, 3)
  assert.equal(cards.filter((c) => c.status === 'open').length, 1)
  assert.equal(new Set(cards.map((c) => c.rules[0].id)).size, 1)
  assert.equal(cards.flatMap((c) => c.rules).filter((r) => r.released).length, 1)
  assert.equal(demo.day('2025-01-02').stats.rulesCarried, 2)
  const plans = (n) => demo.agents(n).map((a) => a.plan)
  assert.equal(plans(0).length, 6)
  assert.deepEqual(plans(0), plans(90000))
  assert.notDeepEqual(plans(0), plans(30000))
})
