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
const agent = { kind: 'agent', name: 'codex' }

import { HandoffStore } from '../src/stores/handoffs.js'
import { readDoc, writeDoc } from '../src/stores/files.js'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
const text = '  "Never"\n  change 🐋\r\n  '
const input = { title: 'Ship', cwd: 'project', rules: [text] }
test('five generations preserve every byte, digest and origin even with contradictions', (t) => {
  const s = new HandoffStore(temp(t))
  let h = s.create(input, agent)
  const original = h.rules[0]
  for (let i = 0; i < 5; i++) {
    h = s.create(
      { ...input, parentId: h.id, rules: i === 1 ? ['Change it', 'Always change'] : [] },
      agent,
    )
    assert.deepEqual(s.get(h.id).rules[0], original)
    assert.deepEqual(Buffer.from(h.rules[0].text), Buffer.from(text))
  }
  assert.equal(h.rules.length, 3)
  const b = s.brief(h.id)
  assert.ok(b.startsWith('RULES (carried word for word; only a human can lift them)\n1. ' + text))
  assert.match(b, /Task:.*\nDone:.*\nNext:.*\nDecisions:\nFiles:\n.*complete_handoff.*create_handoff/)
})
test('default parent, agent release denial and human cascade through closed cards', (t) => {
  const s = new HandoffStore(temp(t)),
    root = s.create(input, agent),
    rid = root.rules[0].id
  s.accept(root.id, agent)
  const child = s.create({ title: 'Child', cwd: input.cwd }, agent)
  assert.equal(child.parentId, root.id)
  assert.equal(s.create({ title: 'Other', cwd: 'other' }, agent).parentId, null)
  const next = () => s.create({ title: 'More', parentId: child.id }, agent)
  const open = next(),
    accepted = s.accept(next().id, agent)
  s.complete(child.id, { result: 'ok' }, agent)
  assert.throws(() => s.releaseRule(root.id, rid, 'why', agent), { httpStatus: 403 })
  const released = s.releaseRule(root.id, rid, 'obsolete', { kind: 'human', name: 'reviewer' }).rules[0]
    .released
  assert.equal(released.by, 'reviewer')
  assert.equal(released.reason, 'obsolete')
  assert.ok(released.at)
  for (const h of [open, accepted]) assert.deepEqual(s.get(h.id).rules[0].released, released)
  assert.equal(s.get(child.id).rules[0].released, null)
  assert.deepEqual(s.create({ title: 'After', parentId: root.id }, agent).rules, [])
})
test('external tampering is visible', (t) => {
  const home = temp(t),
    s = new HandoffStore(home),
    h = s.create(input, agent)
  const path = join(home, 'handoffs', h.id + '.md'),
    { meta, body } = readDoc(path)
  meta.rules[0].text = 'changed'
  writeDoc(path, meta, body)
  assert.equal(s.get(h.id).rules[0].tampered, true)
})
test('two independent writers retain every addition', async (t) => {
  const home = temp(t),
    s = new HandoffStore(home),
    h = s.create(input, agent)
  await Promise.all(
    ['a', 'b'].map((prefix) =>
      promisify(execFile)(process.execPath, [
        '--input-type=module',
        '-e',
        'import {HandoffStore} from ' +
          JSON.stringify(new URL('../src/stores/handoffs.js', import.meta.url).href) +
          ";const s=new HandoffStore(process.argv[1]);for(let i=0;i<15;i++)s.addRule(process.argv[2],process.argv[3]+i,{name:'agent'})",
        home,
        h.id,
        prefix,
      ]),
    ),
  )
  assert.equal(new Set(s.get(h.id).rules.map((r) => r.text)).size, 31)
})
