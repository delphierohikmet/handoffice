import test from 'node:test'
import assert from 'node:assert/strict'
import { redact } from '../src/redact.js'
test('Deep masking preserves the input', () => {
  const data = { apiKey: 'hidden', more: [{ password: 'hidden' }, 'token=hidden Bearer hidden sk-hiddenabc'] }
  assert.doesNotMatch(JSON.stringify(redact(data)), /hidden/)
  assert.equal(data.apiKey, 'hidden')
})
