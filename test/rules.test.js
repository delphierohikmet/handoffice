import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { HandoffStore } from '../src/stores/handoffs.js'
import { MemoryStore } from '../src/stores/memory.js'

const human = { kind: 'human', name: 'you' }
const codex = { kind: 'agent', name: 'codex' }
const cwd = join(tmpdir(), 'shop')

function store(t) {
  const home = mkdtempSync(join(tmpdir(), 'handoffice-rules-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  return new HandoffStore(home)
}

test('an agent that finishes first and hands on afterwards still carries the rules', (t) => {
  const h = store(t)
  const a = h.create({ title: 'A', to: 'codex', cwd, rules: ['Keep the old API.'] }, human)
  h.accept(a.id, codex)
  h.complete(a.id, { result: 'ok' }, codex)
  const b = h.create({ title: 'B', to: 'claude', cwd }, codex)
  assert.equal(b.parentId, a.id)
  assert.deepEqual(b.rules, a.rules)
})

test('naming an unrelated parent does not shake off the current rules', (t) => {
  const h = store(t)
  const a = h.create({ title: 'A', to: 'codex', cwd, rules: ['Rule A'] }, human)
  const other = h.create({ title: 'Other', to: 'codex', cwd, rules: ['Rule B'] }, human)
  h.accept(a.id, codex)
  const b = h.create({ title: 'B', to: 'claude', cwd, parentId: other.id }, codex)
  assert.deepEqual(b.rules.map((r) => r.text).sort(), ['Rule A', 'Rule B'])
})

test('one broken file does not hide the others', (t) => {
  const h = store(t)
  const m = new MemoryStore(h.home)
  h.create({ title: 'Good', to: 'any', cwd }, human)
  m.add({ title: 'Good note', body: '' }, human)
  writeFileSync(join(h.home, 'handoffs', 'h_brokenfile.md'), '<<<<<<< HEAD')
  writeFileSync(join(h.home, 'handoffs', 'h_0123456789.md'), '---\n<<<<<<< HEAD\n---\n')
  writeFileSync(join(h.home, 'memory', 'm_0123456789.md'), '---\ntitle: 5\n---\n')
  assert.equal(h.list().length, 1)
  assert.equal(m.count(), 1)
  assert.equal(m.search('good').length, 1)
})

test('releasing a rule also reaches a handoff that named another parent', (t) => {
  const h = store(t)
  const a = h.create({ title: 'A', to: 'codex', cwd, rules: ['Rule A'] }, human)
  const other = h.create({ title: 'Other', to: 'codex', cwd }, human)
  h.accept(a.id, codex)
  const b = h.create({ title: 'B', to: 'claude', cwd, parentId: other.id }, codex)
  h.releaseRule(a.id, a.rules[0].id, 'No longer needed', human)
  assert.equal(h.get(b.id).rules[0].released.by, 'you')
})

test('repeating a carried rule does not add it twice', (t) => {
  const h = store(t)
  const a = h.create({ title: 'A', cwd, rules: ['Same'] }, human)
  const b = h.create({ title: 'B', cwd, parentId: a.id, rules: ['Same', 'New'] }, human)
  assert.deepEqual(
    b.rules.map((r) => r.text),
    ['Same', 'New'],
  )
})
