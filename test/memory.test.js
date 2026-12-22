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

import { MemoryStore } from '../src/stores/memory.js'
test('literal multilingual prefixes and unsegmented text', (t) => {
  const m = new MemoryStore(temp(t))
  for (const [body, q] of [
    ['Running', 'run'],
    ['Stra\u00dfe', 'STRASSE'],
    ['canci\u00f3nes', 'cancion'],
    ['\u041a\u043e\u0448\u043a\u0438', '\u043a\u043e\u0448'],
    ['\u65e5\u672c\u8a9e\u6587', '\u672c\u8a9e'],
    ['\u6211\u559c\u6b22\u4f60', '\u559c\u6b22'],
    ['\ud55c\uad6d\uc5b4', '\uad6d\uc5b4'],
    ['\u0643\u062a\u0627\u0628', '\u0643\u062a'],
    ['\u0130\u015f\u0131k', 'isik'],
    ['\u0e01\u0e02\u0e04\u0e07', '\u0e02\u0e04'],
  ]) {
    const note = m.add({ title: 'Example', body }, agent)
    assert.equal(m.search(q)[0]?.id, note.id)
  }
  assert.deepEqual(m.search('" OR * : NEAR('), [])
})
test('rank, refresh across instances, filter and delete', (t) => {
  const home = temp(t),
    m = new MemoryStore(home),
    other = new MemoryStore(home)
  const ids = ['cat', 'cat', 'a', 'cats', 'bobcat'].map(
    (title, i) => m.add({ title, body: i === 2 ? 'cat' : '', project: String(i) }, agent).id,
  )
  other.update(ids[1], { body: 'updated' }, agent)
  assert.deepEqual(
    m.search('cat').map((n) => n.id),
    [ids[1], ids[0], ...ids.slice(2)],
  )
  assert.equal(m.search('cat', { project: '1' })[0].body, 'updated')
  other.remove(ids[1])
  assert.equal(m.count(), 4)
  assert.deepEqual(m.search('updated'), [])
})
