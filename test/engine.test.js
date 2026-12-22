import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Engine } from '../src/engine.js'
import { TaskStore, QuestionStore, ScheduleStore } from '../src/stores/tasks.js'
import { HandoffStore } from '../src/stores/handoffs.js'
import { merge } from '../src/git.js'

const owner = { role: 'owner', name: 'Pat' },
  member = { role: 'member', name: 'Sam' }
class Jobs extends EventEmitter {
  runners = { claude: { canResume: true }, codex: { canResume: false } }
  calls = []
  runnable(v) {
    return v !== 'gemini'
  }
  start(input, folders) {
    assert.equal(folders, null)
    const j = { ...input, id: 'j' + this.calls.length, status: 'running', sessionId: 'session' }
    this.calls.push(j)
    if (j.mode === 'write') writeFileSync(join(j.cwd, 'file.txt'), j.id)
    return j
  }
  finish(data = {}, j = this.calls.at(-1)) {
    Object.assign(j, { status: 'done', result: 'Report', ...data })
    this.emit('end', j)
  }
  stop(id) {
    this.finish(
      { status: 'stopped' },
      this.calls.find((j) => j.id === id),
    )
  }
}
async function until(fn) {
  const end = Date.now() + 10000
  while (!fn()) {
    assert.ok(Date.now() < end, 'Timed out: ' + fn)
    await delay(10)
  }
}
function office(t, repo = false) {
  const root = mkdtempSync(join(tmpdir(), 'engine ')),
    home = join(root, 'home'),
    cwd = join(root, 'repo')
  mkdirSync(home)
  mkdirSync(cwd)
  if (repo) {
    const git = (...args) => execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@localhost', ...args], { cwd })
    git('init', '-qb', 'main')
    git('commit', '--allow-empty', '-qm', 'base')
  }
  const tasks = new TaskStore(home),
    schedules = new ScheduleStore(home),
    questions = new QuestionStore(home),
    handoffs = new HandoffStore(home),
    jobs = new Jobs()
  let now = Date.now()
  const project = {}
  const args = {
    home,
    tasks,
    schedules,
    questions,
    handoffs,
    jobs,
    settings: () => ({ maxParallel: 2, projects: { [cwd]: project } }),
    now: () => now,
  }
  const e = new Engine(args),
    events = []
  e.on('event', (x) => events.push(x.type))
  t.after(() => {
    e.close()
    rmSync(root, { recursive: true, force: true, maxRetries: 4 })
  })
  const template = { title: 'Title', prompt: 'Do it', vendor: 'claude', cwd, isolate: repo }
  const create = (patch) => e.create({ ...template, queue: true, ...patch }, owner).id
  const get = (id) => tasks.get(id)
  return { ...args, cwd, project, template, create, get, e, events, advance: (ms) => (now += ms) }
}
test('queue order, dependencies and cancellation fence old job events', (t) => {
  const { e, create, jobs, get, advance } = office(t)
  const low = create({ priority: -1 }),
    first = create(),
    blocked = create({ after: [first], priority: 1 })
  advance(1)
  const later = create()
  e.queue(first)
  e.queue(first)
  e.tick()
  assert.equal(jobs.calls.length, 1)
  assert.equal(jobs.calls[0].taskId, first)
  e.cancel(first)
  e.cancel(first)
  jobs.finish()
  assert.equal(get(first).status, 'cancelled')
  assert.match(get(blocked).reason, /cancelled/)
  assert.equal(jobs.calls[1].taskId, later)
  jobs.finish()
  assert.equal(jobs.calls[2].taskId, low)
})
test('waiting and immediate messages, no-resume history, late end, reject and retry', (t) => {
  const { e, create, jobs, get } = office(t)
  const id = create({ vendor: 'codex' })
  e.tick()
  e.say(id, { text: 'first' }, member)
  assert.equal(get(id).thread[0].state, 'waiting')
  jobs.finish()
  assert.match(jobs.calls[1].prompt, /first/)
  e.say(id, { text: 'second', now: true }, member)
  jobs.finish({}, jobs.calls[1])
  assert.equal(get(id).status, 'running')
  assert.equal(jobs.calls[2].resume, null)
  assert.match(jobs.calls[2].prompt, /Do it[\s\S]*first[\s\S]*Report[\s\S]*second/)
  jobs.finish()
  assert.equal(get(id).warnings[0].kind, 'no-undo')
  e.rejectChanges(id, { reason: 'try harder', again: true }, member)
  assert.match(jobs.calls.at(-1).prompt, /try harder/)
  jobs.finish({ status: 'error' })
  e.retry(id)
  e.tick()
  jobs.finish()
  assert.equal(e.rejectChanges(id, { reason: 'stop' }, member).status, 'cancelled')
})
test('question noticed across stores, waits then resumes, handoff completed on approval', (t) => {
  const { home, e, create, get, jobs, cwd, events, handoffs } = office(t)
  const h = handoffs.create({ title: 'Work', rules: ['Verbatim  spacing'] }, { kind: 'human', name: 'Pat' })
  const id = create({ handoffId: h.id, rules: ['Second'] })
  e.tick()
  assert.equal(handoffs.get(h.id).status, 'accepted')
  assert.match(jobs.calls[0].prompt, /1. Verbatim  spacing\n2. Second\nTask/)
  const q = new QuestionStore(home).create({ taskId: id, vendor: 'claude', cwd, text: 'Which?' })
  jobs.finish()
  assert.equal(get(id).status, 'asking')
  e.answer(q.id, { text: 'blue' }, member)
  assert.equal(jobs.calls[1].resume, 'session')
  assert.match(jobs.calls[1].prompt, /blue/)
  jobs.finish()
  e.approve(id, {}, member)
  e.approve(id, {}, member)
  assert.equal(handoffs.get(h.id).status, 'done')
  assert.deepEqual(events, ['question', 'review', 'done'])
})
test('limit skips unavailable and exhausted vendors, resumes at reset', (t) => {
  const { e, create, get, jobs, advance, now } = office(t)
  const id = create({ fallback: ['gemini', 'codex', 'claude'] })
  e.tick()
  jobs.finish({ limit: {}, result: 'half done' })
  assert.equal(jobs.calls[1].vendor, 'codex')
  assert.match(jobs.calls[1].prompt, /half done[\s\S]*Diff stat/)
  jobs.finish({ limit: { resetsAt: now() + 10 } })
  assert.equal(get(id).status, 'limited')
  advance(10)
  e.tick()
  assert.equal(get(id).status, 'limited')
  advance(60000)
  e.tick()
  assert.equal(get(id).status, 'running')
  assert.equal(jobs.calls.at(-1).vendor, 'claude')
  assert.match(jobs.calls.at(-1).prompt, /Continue the previous work/)
  jobs.finish({ limit: {} })
  jobs.finish({ limit: {} })
  assert.equal(get(id).limitedUntil, now() + 1800000)
})
test('checks send bounded output to same session, exhausted retries require owner force', async (t) => {
  const { e, create, get, jobs, project } = office(t)
  project.check = 'node -e "console.log(123); process.exit(1)"'
  const id = create()
  e.tick()
  jobs.finish()
  await until(() => jobs.calls.length === 2)
  assert.match(jobs.calls[1].prompt, /123/)
  assert.equal(jobs.calls[1].resume, 'session')
  jobs.finish()
  await until(() => get(id).status === 'failed')
  assert.equal(get(id).checkRun.code, 1)
  assert.throws(() => e.approve(id, {}, owner), { status: 409 })
  assert.throws(() => e.approve(id, { force: true }, member), { status: 403 })
  assert.equal(e.approve(id, { force: true }, owner).status, 'done')
})
test('isolated setup once, both protections, rule, second look, merge crash reconciliation and undo', async (t) => {
  const { e, create, get, jobs, project, cwd, tasks } = office(t, true)
  project.setup = "node -e \"require('fs').appendFileSync('setup','1')\""
  project.protect = ['setup']
  const id = create({ rules: ['Keep `file.txt`'], protect: ['**/*.txt'], reviewer: 'codex', autoApprove: true, check: 'node -v' })
  e.tick()
  await until(() => jobs.calls.length)
  const dir = jobs.calls[0].cwd
  assert.notEqual(dir, cwd)
  e.say(id, { text: 'again' }, member)
  jobs.finish()
  assert.equal(readFileSync(join(dir, 'setup'), 'utf8'), '1')
  jobs.finish()
  await until(() => jobs.calls.length === 3)
  assert.equal(jobs.calls[2].mode, 'read')
  assert.match(jobs.calls[2].prompt, /diff --git/)
  jobs.finish({ result: JSON.stringify({ concerns: [{ file: 'setup', text: 'review' }] }) })
  const task = get(id)
  assert.equal(task.status, 'review')
  assert.deepEqual(
    task.warnings.map((w) => w.kind),
    ['protected-file', 'rule', 'protected-file', 'reviewer'],
  )
  assert.ok(!existsSync(join(cwd, 'file.txt')))
  tasks.save({ ...task, merging: true })
  const hash = merge(task)
  e.tick()
  assert.equal(get(id).mergedCommit, hash)
  assert.equal(get(id).status, 'done')
  assert.ok(!existsSync(dir))
  e.undo(id, member)
  assert.ok(!existsSync(join(cwd, 'file.txt')))
})
test('auto approval needs passing check and no warnings', async (t) => {
  const { e, create, get, jobs, cwd } = office(t, true)
  const id = create({ autoApprove: true })
  e.tick()
  jobs.finish()
  assert.equal(get(id).status, 'review')
  e.rejectChanges(id, { reason: 'no' }, owner)
  assert.ok(!existsSync(jobs.calls[0].cwd))
  const next = create({ autoApprove: true, check: 'node -v' })
  e.tick()
  jobs.finish()
  await until(() => get(next).status === 'done')
  assert.ok(existsSync(join(cwd, 'file.txt')))
})
test('unparseable second look warns', (t) => {
  const { e, create, get, jobs } = office(t)
  const id = create({ reviewer: 'codex' })
  e.tick()
  jobs.finish()
  jobs.finish()
  assert.match(get(id).warnings.at(-1).text, /second look failed/)
})
test('lost runs resume only once and fail without resume support', (t) => {
  const { e, create, get, tasks } = office(t)
  for (const vendor of ['claude', 'codex']) {
    const id = create({ vendor })
    tasks.save({
      ...get(id),
      status: 'running',
      startedAt: 1,
      sessionId: 'session',
      activeVendor: vendor,
      runs: [{ jobId: 'gone', vendor, kind: 'work', status: 'running' }],
    })
    e.tick()
    if (vendor === 'claude') {
      assert.equal(get(id).status, 'running')
      e.close()
      const other = new Engine(e)
      other.tick()
      other.close()
      assert.equal(get(id).status, 'failed')
    } else {
      const other = new Engine(e)
      other.tick()
      other.close()
      assert.equal(get(id).status, 'failed')
    }
  }
})
test('missed schedules run once within a day, privileged commands denied through both paths', (t) => {
  const { e, template, tasks, advance } = office(t)
  const repeat = { kind: 'hours', every: 1 }
  for (const field of ['check', 'setup', 'protect', 'autoApprove']) {
    const input = { ...template, [field]: true }
    assert.throws(() => e.create(input, member), { status: 403 })
    assert.throws(() => e.saveSchedule({ template: input, repeat }, member), { status: 403 })
  }
  const s = e.saveSchedule({ template, repeat }, member)
  advance(7200000)
  e.tick()
  e.tick()
  assert.deepEqual(
    tasks.list().map((t) => t.scheduleId),
    [s.id],
  )
  advance(26 * 3600000)
  e.tick()
  assert.equal(tasks.list().length, 1)
})

test('cancelling a check stops its process tree and ignores its close event', async (t) => {
  const { e, create, get, cwd, jobs } = office(t)
  const id = create({ check: "node -e \"require('fs').writeFileSync('pid',String(process.pid));setTimeout(()=>{},5000)\"" })
  e.tick()
  jobs.finish()
  const file = join(cwd, 'pid')
  await until(() => existsSync(file) && readFileSync(file, 'utf8'))
  const pid = Number(readFileSync(file, 'utf8'))
  e.cancel(id)
  await until(() => {
    try {
      process.kill(pid, 0)
      return false
    } catch {
      return true
    }
  })
  assert.equal(get(id).status, 'cancelled')
  assert.equal(jobs.calls.length, 1)
})
test('dependencies unblock only after approval and failed dependencies leave a reason', (t) => {
  const { e, create, get, jobs } = office(t)
  const a = create(),
    b = create({ after: [a] })
  e.tick()
  jobs.finish({ status: 'error' })
  assert.match(get(b).reason, /failed/)
  e.retry(a)
  e.tick()
  jobs.finish()
  assert.equal(get(b).status, 'queued')
  e.approve(a, {}, member)
  e.tick()
  assert.equal(get(b).status, 'running')
})
test('a passing check in a direct folder never auto-approves', async (t) => {
  const { e, create, get, jobs } = office(t)
  const id = create({ autoApprove: true, check: 'node -v' })
  e.tick()
  jobs.finish()
  await until(() => get(id).status === 'review')
  assert.ok(get(id).checkRun.ok)
  assert.equal(get(id).warnings[0].kind, 'no-undo')
})
test('an answer that comes after the wait still reaches the agent', (t) => {
  const { e, create, get, jobs, questions, cwd, advance } = office(t)
  const id = create()
  e.tick()
  const early = questions.create({ taskId: id, vendor: 'claude', cwd, text: 'Now?' })
  e.answer(early.id, { text: 'yes' }, member)
  assert.equal(get(id).thread.at(-1).state, 'sent')
  const late = questions.create({ taskId: id, vendor: 'claude', cwd, text: 'Which?' })
  advance(41000)
  e.answer(late.id, { text: 'the blue one' }, member)
  jobs.finish()
  assert.equal(get(id).status, 'running')
  assert.match(jobs.calls.at(-1).prompt, /the blue one/)
})
test('the data folder is off limits and project settings survive another spelling of the path', async (t) => {
  const { e, home, template, cwd, project, create, get, jobs } = office(t)
  mkdirSync(join(home, 'plugins'))
  for (const folder of [home, join(home, 'plugins'), join(cwd, '..', 'home')]) {
    assert.throws(() => e.create({ ...template, cwd: folder }, owner), { status: 403 })
    assert.throws(() => e.saveSchedule({ template: { ...template, cwd: folder } }, owner), { status: 403 })
  }
  project.check = 'node -v'
  const id = create({ cwd: process.platform === 'win32' ? cwd.toUpperCase() : join(cwd, '..', 'repo') })
  e.tick()
  jobs.finish()
  await until(() => get(id).status === 'review')
  assert.equal(get(id).checkRun.ok, true)
})
test('direct work in overlapping folders takes turns, a missing folder harms only its own task', (t) => {
  const { create, e, cwd, jobs, get } = office(t)
  mkdirSync(join(cwd, 'src'))
  const gone = join(cwd, '..', 'gone')
  mkdirSync(gone)
  const missing = create({ cwd: gone })
  e.tick()
  rmSync(gone, { recursive: true })
  const outer = create({ priority: 1 }),
    inner = create({ cwd: join(cwd, 'src') })
  e.tick()
  assert.equal(get(missing).status, 'running')
  assert.equal(get(outer).status, 'running')
  jobs.finish({}, jobs.calls[0])
  assert.equal(get(inner).status, 'queued')
  assert.equal(get(inner).reason, 'Waiting for ' + outer + ' (running)')
  jobs.finish({}, jobs.calls[1])
  assert.equal(get(inner).status, 'running')
})
test('a restart repeats an unfinished setup or check, never finished work', async (t) => {
  const { e, create, get, jobs, project } = office(t, true)
  project.setup = 'node -e "setTimeout(()=>{},15000)"'
  const id = create({ check: 'node -e "setTimeout(()=>{},15000)"' })
  e.tick()
  assert.equal(get(id).status, 'running')
  e.close()
  project.setup = 'node -v'
  const second = new Engine(e)
  second.tick()
  await until(() => jobs.calls.length === 1)
  jobs.finish()
  assert.equal(get(id).status, 'checking')
  second.close()
  const third = new Engine(e)
  third.tick()
  const status = get(id).status
  third.close()
  assert.equal(status, 'checking')
  assert.equal(jobs.calls.length, 1)
})
