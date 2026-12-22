import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOffice, startOffice } from '../src/app.js'

const send = (url, path, body) =>
  fetch(url + '/api/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) })

test('one office per data folder, and the address is gone after closing', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'app-'))
  t.after(() => rmSync(home, { recursive: true, force: true, maxRetries: 5 }))
  const office = await startOffice({ home, port: 0 })
  assert.equal(openOffice(home), office.url)
  await assert.rejects(startOffice({ home, port: 0 }), { code: 'OFFICE_OPEN', url: office.url })
  await office.close()
  assert.equal(openOffice(home), null)
  await (await startOffice({ home, port: 0 })).close()
})

test('the demo can be clicked through but starts nothing', async (t) => {
  const office = await startOffice({ demo: true, port: 0 })
  t.after(() => office.close())
  const state = await (await fetch(office.url + '/api/state')).json()
  assert.deepEqual(state.tasks.map((k) => k.status).sort(), ['asking', 'backlog', 'done', 'queued', 'review', 'running'])
  assert.equal(state.questions.length, 1)
  assert.equal(state.me.role, 'owner')
  const review = state.tasks.find((k) => k.status === 'review')
  const diff = await (await fetch(office.url + `/api/tasks/${review.id}/diff`)).json()
  assert.equal(diff.files.length, 2)
  assert.equal((await send(office.url, `tasks/${review.id}/say`, { text: 'hi' })).status, 409)
  assert.equal((await (await send(office.url, `tasks/${review.id}/approve`)).json()).status, 'done')
  assert.equal((await send(office.url, `questions/${state.questions[0].id}/answer`, { text: 'Keep them' })).status, 200)
  const day = new Date().toLocaleDateString('sv')
  assert.ok((await (await fetch(office.url + `/api/usage?from=${day}&to=${day}`)).json()).total.usage.output > 0)
})
