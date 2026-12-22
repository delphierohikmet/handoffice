import { unlinkSync } from 'node:fs'
import { basename, isAbsolute, resolve } from 'node:path'
import { Documents, newId, writeDoc } from './files.js'
import { check, optional, required, strings, vendors } from '../errors.js'

function persist(store, doc) {
  writeDoc(store.path(doc.id), doc)
  return doc
}

class Records extends Documents {
  save(doc) {
    return this.write(() => persist(this, doc))
  }
  list({ status, taskId } = {}) {
    return this.all()
      .filter((d) => (!status || status === d.status) && (!taskId || taskId === d.taskId))
      .sort((a, b) => b.createdAt - a.createdAt)
  }
  remove(id) {
    return this.write(() => {
      const doc = this.get(id)
      unlinkSync(this.path(id))
      return doc
    })
  }
}

function boolean(value) {
  check(typeof value === 'boolean', 'Expected a boolean')
  return value
}

function folder(value) {
  check(isAbsolute(required(value)) && !value.includes('\0'), 'Expected an absolute folder path')
  return resolve(value)
}

function template(input, user, previous) {
  check(input && typeof input === 'object' && !Array.isArray(input))
  if (user?.role !== 'owner') {
    check(!['setup', 'check', 'protect', 'autoApprove', 'force'].some((key) => Object.hasOwn(input, key)), 'Owner required', 403)
    if (previous?.check || previous?.autoApprove) {
      const sensitive = ['cwd', 'vendor', 'prompt', 'fallback', 'reviewer', 'rules', 'isolate', 'handoffId']
      check(!sensitive.some((key) => Object.hasOwn(input, key)), 'Owner required to change this task', 403)
    }
  }
  check(!Object.hasOwn(input, 'setup'), 'Set setup in project settings')
  const data = { isolate: true, autoApprove: false, retries: 1, priority: 0, reviewer: null, ...previous, ...input }
  const { vendor, reviewer, retries, priority } = data
  const fallback = strings(data.fallback)
  check(
    [vendor, ...fallback, ...(reviewer === null ? [] : [reviewer])].every((v) => vendors.includes(v)),
    'Invalid vendor',
  )
  check([0, 1, 2, 3].includes(retries) && [-1, 0, 1].includes(priority), 'Invalid retries or priority')
  return {
    title: required(data.title),
    prompt: required(data.prompt),
    cwd: folder(data.cwd),
    vendor,
    fallback,
    check: optional(data.check),
    protect: strings(data.protect),
    rules: strings(data.rules),
    reviewer,
    autoApprove: boolean(data.autoApprove),
    isolate: boolean(data.isolate),
    retries,
    priority,
  }
}

function taskFields(store, id, input, user, old) {
  const fields = template(input, user, old)
  const { after, handoffId = null, project } = { ...old, ...input }
  check(handoffId === null || (typeof handoffId === 'string' && /^h_[a-z0-9]{10}$/.test(handoffId)), 'Invalid handoff')
  const dependencies = [...new Set(strings(after))]
  const visited = new Set()
  const pending = dependencies.slice()
  while (pending.length) {
    const key = pending.pop()
    check(key !== id, 'Circular dependency', 409)
    if (visited.has(key)) continue
    visited.add(key)
    pending.push(...store.get(key).after)
  }
  return { ...fields, after: dependencies, handoffId, project: optional(project) || basename(fields.cwd) }
}

export class TaskStore extends Records {
  constructor(home) {
    super(home, 'tasks', 't')
  }
  decode(doc) {
    check(
      ['thread', 'runs', 'after', 'warnings', 'fallback', 'rules', 'protect'].every((k) => Array.isArray(doc[k])),
      'Damaged task',
      409,
    )
    required(doc.title)
    required(doc.prompt)
    folder(doc.cwd)
    return doc
  }
  create(input, user, now = Date.now()) {
    return this.write(() => {
      const id = newId('t')
      const fields = taskFields(this, id, input, user)
      const queued = user.kind !== 'agent' && boolean(input.queue ?? false)
      return persist(this, {
        id,
        ...fields,
        status: queued ? 'queued' : 'backlog',
        createdBy: user.name,
        createdAt: now,
        updatedAt: now,
        startedAt: null,
        endedAt: null,
        scheduleId: null,
        branch: null,
        base: null,
        worktree: null,
        sessionId: null,
        activeVendor: null,
        runs: [],
        checkRun: null,
        warnings: [],
        changes: null,
        thread: [],
        result: '',
        reason: '',
        limitedUntil: null,
        mergedCommit: null,
      })
    })
  }
  update(id, patch, user, now = Date.now()) {
    return this.write(() => {
      const old = this.get(id)
      const fields = taskFields(this, id, patch, user, old)
      check(['backlog', 'queued'].includes(old.status) && !old.worktree && old.startedAt === null, 'Task already started', 409)
      return persist(this, { ...old, ...fields, updatedAt: now })
    })
  }
}

// Rebuild each occurrence from local calendar fields. In a fold Date chooses the
// first instant, and in a spring gap it advances the requested time by the gap.
export function nextAt(repeat, now = Date.now()) {
  check(repeat && typeof repeat === 'object')
  const { kind, every, days, time } = repeat
  if (kind === 'hours') {
    check(Number.isInteger(every) && every >= 1 && every <= 168, 'Invalid interval')
    return now + every * 3600000
  }
  check(kind === 'daily' || kind === 'weekly', 'Invalid repeat')
  check(typeof time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time), 'Invalid local time')
  if (kind === 'weekly') {
    check(Array.isArray(days) && days.length && days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6), 'Invalid weekdays')
  }
  const [hour, minute] = time.split(':').map(Number)
  const date = new Date(now)
  for (let offset = 0; offset <= 7; offset++) {
    const next = new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset, hour, minute)
    if (+next > now && (kind === 'daily' || days.includes(next.getDay()))) return +next
  }
  check(false, 'Invalid date')
}

export class ScheduleStore extends Records {
  constructor(home) {
    super(home, 'schedules', 's')
  }
  decode(doc) {
    check(doc.template && Number.isFinite(doc.nextAt), 'Damaged schedule', 409)
    nextAt(doc.repeat, doc.nextAt)
    return doc
  }
  saveSchedule(input, user, now = Date.now()) {
    return this.write(() => {
      const old = input.id ? this.get(input.id) : null
      const data = { enabled: true, ...old, ...input }
      const fields = template(input.template ?? {}, user, old?.template)
      return persist(this, {
        id: old?.id ?? newId('s'),
        title: required(data.title ?? fields.title),
        enabled: boolean(data.enabled),
        repeat: data.repeat,
        template: fields,
        nextAt: nextAt(data.repeat, now),
        lastAt: old?.lastAt ?? null,
        lastTaskId: old?.lastTaskId ?? null,
        createdBy: old?.createdBy ?? user.name,
      })
    })
  }
}

export class QuestionStore extends Records {
  constructor(home) {
    super(home, 'questions', 'q')
  }
  decode(doc) {
    required(doc.text)
    check(Array.isArray(doc.options), 'Damaged question', 409)
    return doc
  }
  create({ taskId = null, vendor, cwd, project, text, options }, now = Date.now()) {
    check(taskId === null || (typeof taskId === 'string' && /^t_[a-z0-9]{10}$/.test(taskId)), 'Invalid task')
    check(vendor === 'agent' || vendors.includes(vendor), 'Invalid vendor')
    return this.save({
      id: newId('q'),
      taskId,
      vendor,
      cwd: folder(cwd),
      project: optional(project) || basename(cwd),
      text: required(text),
      options: strings(options),
      status: 'open',
      answer: '',
      answeredBy: null,
      createdAt: now,
      answeredAt: null,
    })
  }
  answer(id, text, user, now = Date.now()) {
    return this.write(() => {
      const q = this.get(id)
      check(q.status === 'open', 'Question already closed', 409)
      return persist(this, { ...q, status: 'answered', answer: required(text), answeredBy: user.name, answeredAt: now })
    })
  }
  withdraw(id) {
    return this.write(() => {
      const q = this.get(id)
      return q.status === 'open' ? persist(this, { ...q, status: 'withdrawn' }) : q
    })
  }
}
