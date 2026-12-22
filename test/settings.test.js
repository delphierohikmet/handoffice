import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SettingsStore } from '../src/settings.js'

test('settings persist, nested notifications merge and plugin grants can be cleared', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'settings-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const store = new SettingsStore(home)
  assert.equal(store.get().maxParallel, 3)
  store.patch({ notify: { url: 'https://example.org' }, plugins: { demo: 'a'.repeat(64) }, projects: { repo: { check: 'test' } } })
  const next = new SettingsStore(home).patch({ notify: { on: { question: false } }, plugins: {} })
  assert.equal(next.notify.url, 'https://example.org')
  assert.equal(next.notify.on.question, false)
  assert.deepEqual(next.projects.repo.protect, [])
  assert.deepEqual(store.get().plugins, {})
  const file = join(home, 'settings.json')
  writeFileSync(file, '{')
  assert.equal(store.get().notify.url, '')
  assert.throws(() => store.patch({ lang: 'en' }))
  assert.equal(readFileSync(file, 'utf8'), '{')
})

test('invalid settings never partially apply', () => {
  const store = new SettingsStore()
  const before = store.get()
  for (const patch of [
    { maxParallel: 9 },
    { maxParallel: 1.5 },
    { lang: '' },
    { unknown: true },
    { notify: { url: 'file:///tmp' } },
    { notify: { on: { foo: false } } },
    { notify: { details: 1 } },
    { prices: { a: { input: -1, output: 1, cached: 0 } } },
    { projects: { repo: { protect: [true] } } },
    { plugins: { foo: 'bad' } },
    JSON.parse('{"__proto__":{}}'),
  ]) {
    assert.throws(() => store.patch({ name: 'new', ...patch }))
  }
  assert.deepEqual(store.get(), before)
})
