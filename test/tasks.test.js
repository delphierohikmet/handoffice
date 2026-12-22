import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { QuestionStore, ScheduleStore, TaskStore, nextAt } from '../src/stores/tasks.js'

const member = { role: 'member', name: 'Alice' }
const owner = { role: 'owner', name: 'Bob' }
const repeat = { kind: 'hours', every: 2 }

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'tasks-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const input = { title: 'Work', prompt: 'Run it', vendor: 'codex', cwd }
  return { tasks: new TaskStore(cwd), schedules: new ScheduleStore(cwd), questions: new QuestionStore(cwd), input }
}

test('task input cannot set runtime fields or introduce dependency cycles', (t) => {
  const { tasks, input } = fixture(t)
  const a = tasks.create({ ...input, queue: true, status: 'done', worktree: input.cwd }, { kind: 'agent', name: 'codex' })
  assert.equal(a.status, 'backlog')
  assert.equal(a.worktree, null)
  assert.equal(a.retries, 1)
  assert.equal(a.isolate, true)
  const b = tasks.create({ ...input, after: [a.id] }, owner)
  const c = tasks.create({ ...input, after: [b.id] }, owner)
  assert.throws(() => tasks.update(a.id, { after: [c.id] }, member), /Circular/)
  assert.throws(() => tasks.create({ ...input, retries: 4 }, member))
  assert.deepEqual(tasks.get(a.id), a)
  writeFileSync(tasks.path(b.id), 'broken')
  assert.equal(tasks.list().length, 2)
})

test('member cannot inject a command or redirect an owner template', (t) => {
  const { input, tasks, schedules } = fixture(t)
  const template = { ...input, check: 'echo hello' }
  const task = tasks.create(template, owner)
  const schedule = schedules.saveSchedule({ repeat, template }, owner, 100)
  assert.equal(schedule.nextAt, 7200100)
  for (const patch of [{ setup: 'x' }, { check: '' }, { autoApprove: true }, { protect: [] }, { force: true }]) {
    assert.throws(() => tasks.create({ ...input, ...patch }, member), { status: 403 })
    assert.throws(() => schedules.saveSchedule({ repeat, template: { ...input, ...patch } }, member), { status: 403 })
  }
  for (const patch of [{ cwd: tmpdir() }, { prompt: 'different' }]) {
    assert.throws(() => tasks.update(task.id, patch, member), { status: 403 })
    assert.throws(() => schedules.saveSchedule({ id: schedule.id, template: patch }, member), { status: 403 })
  }
  assert.equal(schedules.saveSchedule({ id: schedule.id, enabled: false }, member).template.check, template.check)
})

test('question answers survive simultaneous readers and cannot be overwritten', (t) => {
  const { questions, input } = fixture(t)
  const q = questions.create({ ...input, text: 'Why?' })
  const other = new QuestionStore(input.cwd)
  other.answer(q.id, 'Because', member)
  assert.equal(questions.withdraw(q.id).answer, 'Because')
  assert.throws(() => questions.answer(q.id, 'Again', owner), { status: 409 })
  assert.equal(questions.list({ status: 'open' }).length, 0)
})

test('local schedule crosses daylight saving gaps and folds once per day', (t) => {
  const old = process.env.TZ
  process.env.TZ = 'America/New_York'
  t.after(() => {
    if (old === undefined) delete process.env.TZ
    else process.env.TZ = old
  })
  const spring = { kind: 'daily', time: '02:15' }
  const gap = nextAt(spring, +new Date(2026, 2, 7, 3))
  assert.equal(gap, +new Date(2026, 2, 8, 3, 15))
  assert.equal(nextAt(spring, gap), +new Date(2026, 2, 9, 2, 15))
  const fall = { kind: 'weekly', days: [0], time: '01:15' }
  const fold = nextAt(fall, +new Date(2026, 9, 31))
  assert.equal(fold, +new Date(2026, 10, 1, 1, 15))
  assert.equal(nextAt(fall, fold), +new Date(2026, 10, 8, 1, 15))
  assert.throws(() => nextAt({ ...spring, time: '24:00' }))
  assert.throws(() => nextAt({ ...fall, days: [] }))
  assert.throws(() => nextAt({ ...repeat, every: 169 }))
})
