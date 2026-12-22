import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Jobs } from '../src/jobs.js'

function setup(t, script) {
  const cwd = mkdtempSync(join(tmpdir(), 'jobs-'))
  const jobs = new Jobs(cwd, {
    runners: {},
    max: 1,
    mcp: { command: 'test', args: ['mcp'] },
    resolveCommand: () => [process.execPath, '-e', script],
  })
  t.after(() => {
    jobs.close()
    rmSync(cwd, { recursive: true, force: true, maxRetries: 5 })
  })
  const input = { cwd, vendor: 'example', prompt: '-hello', mode: 'read', taskId: 't_42', handoffId: 'engine' }
  jobs.runners.example = {
    command: 'example',
    canResume: true,
    build({ prompt, mode, mcp }) {
      assert.equal(mode, 'read')
      assert.deepEqual(mcp, { command: 'test', args: ['mcp', '--client', 'example'], env: { HANDOFFICE_TASK: 't_42' } })
      return { args: [], stdin: prompt }
    },
    parse({ stdout }) {
      return { ok: true, result: stdout.slice(-11), usage: { input: 1, cached: 2, output: 3 }, costUsd: 0 }
    },
  }
  return { cwd, jobs, input }
}

test('runtime runner receives task context, keeps the output tail and saves before end', async (t) => {
  const { jobs, input, cwd } = setup(
    t,
    `
    process.stdout.write('x'.repeat(6 * 1024 * 1024))
    process.stdout.write(process.env.HANDOFFICE_TASK + ':' + require('fs').readFileSync(0,'utf8'))
  `,
  )
  const ended = once(jobs, 'end')
  const { id } = jobs.start({ ...input, resume: 'session' }, null)
  assert.throws(() => jobs.start(input, null), { httpStatus: 409 })
  const [job] = await ended
  assert.equal(job.result, 't_42:-hello')
  assert.equal(job.costUsd, 0)
  assert.equal(job.sessionId, 'session')
  assert.equal(job.usage.cached, 2)
  assert.deepEqual(JSON.parse(readFileSync(join(cwd, 'jobs', id, 'job.json'))), job)
  assert.equal(jobs.log(id, { bytes: 6 }), '-hello')
  assert.throws(() => jobs.log('../'), { httpStatus: 404 })
})

test('stop emits once and retains a streamed session for resume', async (t) => {
  const { jobs, input } = setup(t, "console.log('session'); setTimeout(()=>{},5000)")
  const events = []
  jobs.on('end', (job) => events.push(job))
  const seen = Promise.withResolvers()
  jobs.runners.example.sessionId = (line) => {
    seen.resolve()
    return line
  }
  const { id } = jobs.start(input, null)
  const closed = once(jobs.running.get(id), 'close')
  await seen.promise
  const stopped = jobs.stop(id)
  await closed
  assert.equal(stopped.status, 'stopped')
  assert.equal(stopped.sessionId, 'session')
  assert.deepEqual(events, [stopped])
})
