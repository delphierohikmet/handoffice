import test from 'node:test'
import assert from 'node:assert/strict'
import { notifier } from '../src/notify.js'

test('notifications opt in by type, hide details and refuse redirects', async () => {
  const sent = []
  const notify = { on: { question: true }, url: '' }
  const send = notifier({
    settings: () => ({ notify }),
    fetch: async (url, options) => {
      sent.push(options)
      return { ok: true }
    },
  })
  const event = { type: 'question', task: { title: 'Private' }, question: { text: 'password=test' } }
  await send(event)
  notify.url = 'https://example.invalid/topic'
  await send({ type: 'failed' })
  await send(event)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].method, 'POST')
  assert.equal(sent[0].redirect, 'error')
  assert.equal(sent[0].headers.Title, 'Handoffice')
  assert.ok(sent[0].signal instanceof AbortSignal)
  assert.equal(sent[0].body, 'A task needs your answer')
  notify.details = true
  await send(event)
  assert.match(sent[1].body, /Private/)
  assert.doesNotMatch(sent[1].body, /test/)
})

test('notification failures log once without destination', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {})
  const notify = { on: { review: true }, url: 'file:///private' }
  const fetch = t.mock.fn(async () => {
    throw Error('private')
  })
  const send = notifier({ settings: { get: () => ({ notify }) }, fetch })
  await send({ type: 'review' })
  assert.equal(fetch.mock.callCount(), 0)
  notify.url = 'http://example.invalid/private'
  await send({ type: 'review' })
  assert.equal(warn.mock.callCount(), 2)
  assert.doesNotMatch(JSON.stringify(warn.mock.calls.map((c) => c.arguments)), /private/)
})
