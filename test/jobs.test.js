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

import { Jobs } from '../src/jobs.js'
import { HandoffStore } from '../src/stores/handoffs.js'
import { writeFileSync, readFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
function setup(t) {
  const cwd = temp(t),
    file = join(cwd, 'fake.cjs'),
    handoffs = new HandoffStore(cwd)
  writeFileSync(
    file,
    "const fs=require('fs'),args=process.argv.slice(2),input=fs.readFileSync(0,'utf8');if(input==='wait')setTimeout(()=>{},4000);else if(input==='fail'||input.endsWith('\\n\\nfail'))process.exit(1);else if(args.join(' ').includes('denied-case'))console.log(JSON.stringify({status:'SUCCESS',response:'',denied_actions:[{action:'command',display_name:'Bash'}]}));else {const result=JSON.stringify({args,input,env:Object.keys(process.env).filter(k=>/^CLAUDECODE$|^CLAUDE_CODE_/i.test(k))});if(args.includes('-o'))fs.writeFileSync(args[args.indexOf('-o')+1],result);else console.log(JSON.stringify({result}))}",
  )
  const options = { handoffs, resolveCommand: () => [process.execPath, file] }
  const jobs = new Jobs(cwd, options)
  t.after(() => jobs.close())
  return {
    jobs,
    cwd,
    handoffs,
    options,
    start: (vendor, prompt, handoffId) => jobs.start({ cwd, vendor, prompt, handoffId }, [{ path: cwd }]),
  }
}
async function finished(jobs, id) {
  for (let i = 0; i < 200; i++) {
    const j = jobs.list().find((j) => j.id === id)
    if (j.status !== 'running') return j
    await wait(50)
  }
  assert.fail('Timeout')
}
test('safe argv, stdin, long brief and fallback completion', async (t) => {
  const { jobs, start, handoffs } = setup(t)
  const h = handoffs.create({ title: 'Ship', rules: ['preserve'] }, agent)
  const brief = handoffs.brief(h.id)
  const job = start('claude', 'extra', h.id)
  assert.equal(handoffs.get(h.id).acceptedBy, 'claude')
  const result = await finished(jobs, job.id)
  assert.equal(result.status, 'done')
  const { args, input, env } = JSON.parse(result.result)
  assert.deepEqual(env, [])
  assert.equal(input, brief + '\n\nextra')
  assert.deepEqual(args.slice(0, -1), ['-p', '--permission-mode', 'acceptEdits', '--output-format', 'json', '--session-id'])
  assert.equal(handoffs.get(h.id).result, result.result)
  const codex = start('codex', 'a & b')
  const report = JSON.parse((await finished(jobs, codex.id)).result)
  assert.equal(report.input, 'a & b')
  assert.equal(report.args[2], 'workspace-write')
  const long = 'x'.repeat(40000),
    agy = start('antigravity', long)
  const flags = JSON.parse((await finished(jobs, agy.id)).result).args
  assert.equal(flags.at(-2), '--add-dir')
  assert.ok(readFileSync(join(flags.at(-1), 'brief.md'), 'utf8').startsWith(long + '\n\nThis is a background run'))
  assert.equal((await finished(jobs, start('claude', 'fail').id)).status, 'error')
})
test('a successful job preserves the agent’s own result', async (t) => {
  const { start, handoffs, jobs } = setup(t)
  const h = handoffs.create({ title: 'Task' }, agent)
  const j = start('claude', '', h.id)
  handoffs.complete(h.id, { result: 'manual' }, agent)
  assert.equal((await finished(jobs, j.id)).status, 'done')
  assert.equal(handoffs.get(h.id).result, 'manual')
})
test('capacity, folder restriction, lost recovery and stop', (t) => {
  const { jobs, cwd, options, start } = setup(t)
  assert.throws(() => jobs.start({ cwd, vendor: 'claude', prompt: 'x' }, []))
  for (let i = 0; i < 3; i++) start('claude', 'wait')
  assert.throws(() => start('claude', 'wait'), { httpStatus: 409 })
  assert.ok(new Jobs(cwd, options).list().every((j) => j.status === 'lost'))
  jobs.close()
  assert.ok(jobs.list().every((j) => j.status === 'stopped'))
})

test('Windows npm shim resolves the script without executing batch commands', { skip: process.platform !== 'win32' }, async (t) => {
  const cwd = temp(t)
  const previous = process.env.PATH
  const jobs = new Jobs(cwd, { handoffs: new HandoffStore(cwd) })
  t.after(() => jobs.close())
  writeFileSync(join(cwd, 'claude.cmd'), '@IF EXIST "%~dp0node.exe" "%~dp0node.exe" "%dp0%entry.cjs" %*')
  writeFileSync(join(cwd, 'node.exe'), '')
  writeFileSync(join(cwd, 'entry.cjs'), "process.stdin.resume(); console.log(JSON.stringify({result:'script'}))")
  let job
  try {
    process.env.PATH = cwd
    job = jobs.start({ vendor: 'claude', cwd, prompt: 'test' }, [{ path: cwd }])
  } finally {
    process.env.PATH = previous
  }
  assert.equal((await finished(jobs, job.id)).result, 'script')
})

test('a run that was refused a tool or failed gives the handoff back', async (t) => {
  const { jobs, start, handoffs } = setup(t)
  const h = handoffs.create({ title: 'denied-case', to: 'any' }, agent)
  const refused = await finished(jobs, start('antigravity', '', h.id).id)
  assert.equal(refused.status, 'error')
  assert.match(refused.result, /permission for Bash/)
  assert.equal(handoffs.get(h.id).status, 'open')
  const failed = await finished(jobs, start('claude', 'fail', h.id).id)
  assert.equal(failed.status, 'error')
  assert.equal(handoffs.get(h.id).status, 'open')
})
