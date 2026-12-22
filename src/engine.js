import { EventEmitter } from 'node:events'
import { spawn, spawnSync } from 'node:child_process'
import { join, matchesGlob, posix, resolve, sep } from 'node:path'
import { realpathSync } from 'node:fs'
import { check, required } from './errors.js'
import { ANSWER_WAIT } from './mcp.js'
import { newId } from './stores/files.js'
import { nextAt } from './stores/tasks.js'
import * as git from './git.js'

const active = (t) => ['running', 'checking'].includes(t.status)
const member = (user) => check(['member', 'owner'].includes(user?.role), 'Member required', 403)
const allowed = (t, ...states) => check(states.includes(t.status), 'Task is ' + t.status, 409)
const windows = process.platform === 'win32'
// One spelling per folder: links resolved and, where the disk ignores case, lower case.
export const folder = (cwd) => {
  let path = resolve(cwd)
  try {
    path = realpathSync.native(path)
  } catch {} // the folder is gone
  return windows || process.platform === 'darwin' ? path.toLowerCase() : path
}
const within = (path, parent) => path === parent || path.startsWith(parent.endsWith(sep) ? parent : parent + sep)

function shell(command, cwd, finish) {
  const child = spawn(command, { cwd, shell: true, windowsHide: true, detached: !windows, stdio: ['ignore', 'pipe', 'pipe'] })
  let tail = Buffer.alloc(0),
    error = ''
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (chunk) => {
      tail = Buffer.concat([tail, chunk]).subarray(-8192)
    })
  function stop() {
    if (!child.pid) return
    if (windows) {
      const kill = spawnSync(join(process.env.SystemRoot, 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        timeout: 10000,
      })
      check(kill.status === 0 || child.exitCode !== null, 'Could not stop command', 500)
    } else
      try {
        process.kill(-child.pid, 'SIGKILL')
      } catch (e) {
        if (e.code !== 'ESRCH') throw e
      }
  }
  const timer = setTimeout(() => {
    error = 'Command timed out'
    try {
      stop()
    } catch (e) {
      error = e.message
    }
  }, 1200000)
  child.on('error', (e) => {
    error = e.message
  })
  child.once('close', (code) => {
    clearTimeout(timer)
    finish({ ok: code === 0 && !error, code, output: error || tail.toString() })
  })
  return stop
}

function inspect(t, diff, rules, patterns) {
  t.changes = { files: diff.files.length, added: 0, removed: 0 }
  for (const f of diff.files) {
    t.changes.added += f.added
    t.changes.removed += f.removed
    for (const file of [f.path, f.oldPath].filter(Boolean)) {
      if (patterns.some((p) => matchesGlob(file, p))) t.warnings.push({ kind: 'protected-file', file, text: file + ' is protected.' })
      for (const ruleText of rules)
        if ([file, posix.basename(file)].some((name) => ruleText.includes('`' + name + '`')))
          t.warnings.push({ kind: 'rule', file, ruleText, text: file + ' may concern this rule.' })
    }
  }
}
function secondLook(t, result) {
  try {
    // Agents like to wrap JSON in a sentence or a code fence.
    const { concerns } = JSON.parse(result.slice(result.indexOf('{'), result.lastIndexOf('}') + 1))
    check(Array.isArray(concerns))
    t.warnings.push(...concerns.map(({ file, text }) => ({ kind: 'reviewer', file: required(file), text: required(text) })))
  } catch {
    t.warnings.push({ kind: 'reviewer', text: 'The second look failed.' })
  }
}

export class Engine extends EventEmitter {
  constructor({ home, tasks, schedules, questions, handoffs, jobs, settings, now = Date.now }) {
    super()
    Object.assign(this, { home, tasks, schedules, questions, handoffs, jobs, settings, now })
    this.commands = new Map()
    this.live = new Map()
    this.seen = new Set()
    this.end = (job) => {
      if (!this.closed && job.id !== this.stopping) {
        this.onEnd(job)
        this.tick()
      }
    }
    jobs.on('end', this.end)
  }
  start() {
    if (!this.timer) {
      this.timer = setInterval(() => this.tick(), 2000)
      this.timer.unref()
      this.tick()
    }
  }
  close() {
    this.closed = true
    clearInterval(this.timer)
    this.jobs.off('end', this.end)
    for (const stop of this.commands.values()) stop()
    this.commands.clear()
    for (const id of this.live.keys()) this.jobs.stop(id)
    this.live.clear()
  }
  save(t, status = t.status, reason = '') {
    const notify = status !== t.status && ['review', 'failed', 'done', 'limited'].includes(status)
    Object.assign(t, {
      status,
      reason,
      updatedAt: this.now(),
      endedAt: ['failed', 'done', 'cancelled'].includes(status) ? this.now() : null,
    })
    this.tasks.save(t)
    if (notify) this.emit('event', { type: status, task: structuredClone(t) })
    return t
  }
  // An agent working in here could hand itself any role, command or plugin.
  outside(cwd) {
    if (typeof cwd === 'string') check(!within(folder(cwd), folder(this.home)), 'Choose a folder outside the Handoffice data folder', 403)
  }
  create(input, user) {
    member(user)
    this.outside(input.cwd)
    if (input.handoffId) this.handoffs.get(input.handoffId)
    return this.tasks.create(input, user, this.now())
  }
  update(id, patch, user) {
    member(user)
    this.outside(patch.cwd)
    if (patch.handoffId) this.handoffs.get(patch.handoffId)
    return this.tasks.update(id, patch, user, this.now())
  }
  queue(id) {
    const t = this.tasks.get(id)
    if (t.status === 'queued' || active(t)) return t
    allowed(t, 'backlog', 'failed', 'limited')
    t.pending = 'work'
    if (t.status === 'limited') this.unlimit(t)
    return this.save(t, 'queued')
  }
  // After a limit the first choice gets another turn, not the last fallback.
  unlimit(t) {
    t.limitedUntil = null
    t.limitedVendors = []
    if (t.activeVendor !== t.vendor) {
      t.activeVendor = t.vendor
      t.sessionId = null
    }
  }
  retry(id) {
    return this.queue(id)
  }
  stop(t) {
    const run = t.runs.at(-1)
    if (run && this.live.has(run.jobId)) {
      this.live.delete(run.jobId)
      // Jobs.stop may synchronously emit end before we persist the new state.
      this.stopping = run.jobId
      try {
        const stopped = this.jobs.stop(run.jobId)
        if (run.kind !== 'review') t.sessionId = stopped?.sessionId ?? t.sessionId
      } catch (e) {
        this.live.set(run.jobId, t.id)
        throw e
      } finally {
        this.stopping = null
      }
      Object.assign(run, { endedAt: this.now(), status: 'stopped' })
    }
    this.commands.get(t.id)?.()
    this.commands.delete(t.id)
  }
  cancel(id) {
    const t = this.tasks.get(id)
    if (t.status === 'cancelled') return t
    check(t.status !== 'done', 'Task already done', 409)
    this.stop(t)
    this.save(t, 'cancelled')
    for (const q of this.questions.list({ taskId: id, status: 'open' })) this.questions.withdraw(q.id)
    if (t.claimed && this.handoffs.get(t.handoffId).status === 'accepted') this.handoffs.reopen(t.handoffId)
    return t
  }
  discard(t) {
    if (t.worktree) {
      git.discard(t)
      t.worktree = null
      t.branch = null
      this.tasks.save(t)
    }
  }
  remove(id) {
    const t = this.tasks.get(id)
    check(!active(t) && !this.tasks.list().some((x) => x.after.includes(id)), 'Task is in use', 409)
    if (t.status !== 'done') this.cancel(id)
    this.discard(this.tasks.get(id))
    return this.tasks.remove(id)
  }
  rejectChanges(id, { reason, again }, user) {
    member(user)
    if (again) return this.say(id, { text: reason, now: true }, user)
    const t = this.cancel(id)
    this.discard(t)
    return this.save(t, 'cancelled', reason || '')
  }
  message(t, from, by, text, state = 'sent') {
    t.thread.push({ id: newId('m'), at: this.now(), from, by, text, state })
    t.thread = t.thread.slice(-100)
  }
  say(id, { text, now = false }, user) {
    member(user)
    const t = this.tasks.get(id)
    allowed(t, 'running', 'checking', 'review', 'failed', 'asking', 'queued')
    this.message(t, 'human', user.name, required(text), 'waiting')
    if ((active(t) && !now) || t.status === 'queued') return this.save(t)
    this.stop(t)
    if (t.status === 'asking' || now) for (const q of this.questions.list({ taskId: id, status: 'open' })) this.questions.withdraw(q.id)
    return this.continue(t, 'reply')
  }
  answer(id, { text }, user) {
    member(user)
    const q = this.questions.answer(id, required(text), user, this.now())
    if (q.taskId) {
      const t = this.tasks.get(q.taskId)
      // The agent stopped listening when its wait ran out, even if its run has not ended yet.
      const missed = t.status === 'asking' || this.now() - q.createdAt >= ANSWER_WAIT
      this.message(t, 'human', user.name, text, missed ? 'waiting' : 'sent')
      if (t.status === 'asking' && !this.open(t)) this.continue(t, 'reply')
      else this.tasks.save(t)
    }
    return q
  }
  open(t) {
    return this.questions.list({ taskId: t.id, status: 'open' }).length > 0
  }
  continue(t, kind) {
    t.pending = kind
    this.save(t, 'queued')
    this.tick()
    return this.tasks.get(t.id)
  }
  project(t) {
    const projects = this.settings().projects ?? {}
    if (projects[t.cwd]) return projects[t.cwd]
    const cwd = folder(t.cwd)
    return Object.entries(projects).find(([path]) => folder(path) === cwd)?.[1] ?? {}
  }
  rules(t) {
    const inherited = t.handoffId
      ? this.handoffs
          .get(t.handoffId)
          .rules.filter((r) => !r.released)
          .map((r) => r.text)
      : []
    return [...inherited, ...t.rules]
  }
  diff(id) {
    const task = this.tasks.get(id)
    return task.worktree || task.mergedCommit ? git.diff({ task }) : this.changes(task.cwd)
  }
  changes(cwd) {
    return git.diff({ cwd })
  }
  approve(id, { force = false } = {}, user) {
    member(user)
    check(!force || user.role === 'owner', 'Owner required', 403)
    const t = this.tasks.get(id)
    if (t.status === 'done') return t
    allowed(t, 'review', 'failed')
    check(t.runs.length && (!t.worktree || t.snapshotCommit), 'No completed work to approve', 409)
    check(force || (t.status === 'review' && (!t.checkRun || t.checkRun.ok)), 'Force approval required', 409)
    if (t.worktree) {
      t.merging = true
      this.tasks.save(t)
      try {
        t.mergedCommit = git.merge(t)
      } catch (e) {
        t.merging = false
        this.tasks.save(t)
        throw e
      }
    }
    return this.complete(t)
  }
  complete(t) {
    t.merging = false
    this.save(t, 'done')
    this.cleanup(t)
    return t
  }
  cleanup(t) {
    if (t.claimed && this.handoffs.get(t.handoffId).status === 'accepted') this.handoffs.complete(t.handoffId, { result: t.result })
    this.discard(t)
  }
  undo(id, user) {
    member(user)
    const t = this.tasks.get(id)
    allowed(t, 'done')
    check(t.mergedCommit, 'No merge to undo', 409)
    git.undo(t)
    return this.save(t, 'cancelled', 'Merge reverted')
  }
  saveSchedule(input, user) {
    member(user)
    this.outside(input.template?.cwd)
    return this.schedules.saveSchedule(input, user, this.now())
  }
  removeSchedule(id) {
    return this.schedules.remove(id)
  }
  runSchedule(id) {
    const s = this.schedules.get(id),
      now = this.now()
    const t = this.tasks.create({ ...s.template, queue: true }, { role: 'owner', name: s.createdBy }, now)
    t.scheduleId = id
    this.tasks.save(t)
    this.schedules.save({ ...s, lastAt: now, lastTaskId: t.id, nextAt: nextAt(s.repeat, now) })
    return t
  }

  tick() {
    if (this.closed || this.ticking) return
    this.ticking = true
    try {
      const now = this.now()
      this.jobs.max = this.settings().maxParallel ?? 3
      for (const s of this.schedules.list())
        if (s.enabled && s.nextAt <= now)
          try {
            if (now - s.nextAt < 86400000) this.runSchedule(s.id)
            else this.schedules.save({ ...s, nextAt: nextAt(s.repeat, now) })
          } catch (e) {
            this.emit('warning', e)
          }
      const open = this.questions.list({ status: 'open' })
      for (const question of open)
        if (!this.seen.has(question.id)) {
          this.seen.add(question.id)
          if (question.taskId)
            try {
              const t = this.tasks.get(question.taskId)
              if (!t.thread.some((m) => m.id === question.id)) {
                this.message(t, question.vendor, question.vendor, question.text)
                t.thread.at(-1).id = question.id
                this.tasks.save(t)
              }
            } catch (e) {
              this.emit('warning', e)
            }
          this.emit('event', { type: 'question', question })
        }
      this.seen = new Set(open.map((q) => q.id))
      const all = this.tasks.list()
      for (const t of all)
        try {
          if (t.merging) {
            const hash = git.merged(t)
            if (hash) {
              t.mergedCommit = hash
              this.complete(t)
            } else {
              t.merging = false
              this.tasks.save(t)
            }
          } else if (t.status === 'done' && t.worktree) this.cleanup(t)
          else if (active(t) && !this.commands.has(t.id) && !this.live.has(t.runs.at(-1)?.jobId)) this.recover(t)
          else if (t.status === 'limited' && t.limitedUntil <= now) {
            this.unlimit(t)
            this.save(t, 'queued')
          }
        } catch (e) {
          this.emit('warning', e)
        }
      const byId = new Map(all.map((t) => [t.id, t]))
      let slots =
        this.jobs.max - this.commands.size - Math.max(this.live.size, this.jobs.list?.().filter((j) => j.status === 'running').length ?? 0)
      for (const t of all.filter((t) => t.status === 'queued').sort((a, b) => b.priority - a.priority || a.createdAt - b.createdAt)) {
        try {
          const dep = t.after.find((id) => byId.get(id)?.status !== 'done')
          if (dep) {
            const reason = 'Waiting for ' + dep + ' (' + (byId.get(dep)?.status ?? 'missing') + ')'
            if (t.reason !== reason) this.save(t, 'queued', reason)
            continue
          }
          if (slots <= 0) continue
          const cwd = folder(t.cwd)
          const busy =
            !t.worktree && all.find((x) => active(x) && !x.worktree && (within(folder(x.cwd), cwd) || within(cwd, folder(x.cwd))))
          if (busy) {
            const reason = 'Waiting for ' + busy.id + ' (' + busy.status + ')'
            if (t.reason !== reason) this.save(t, 'queued', reason)
            continue
          }
          this.begin(t)
          if (active(t)) slots--
        } catch (e) {
          this.save(t, 'failed', e.message)
        }
      }
    } finally {
      this.ticking = false
    }
  }
  recover(t) {
    const run = t.runs.at(-1)
    if (run?.status === 'running') {
      let job
      try {
        job = this.jobs.get?.(run.jobId)
      } catch {}
      // A run is stopped behind the engine's back only when the office closes: that is an interruption, not a result.
      if (job && !['lost', 'running', 'stopped'].includes(job.status)) {
        this.live.set(run.jobId, t.id)
        this.onEnd(job)
        Object.assign(t, this.tasks.get(t.id))
        return
      }
      if (run.kind !== 'review') t.sessionId = job?.sessionId ?? t.sessionId
      Object.assign(run, { status: 'lost', endedAt: this.now() })
    }
    // The work itself was finished: only the check or the second look has to run again.
    const work = t.runs.findLast((r) => r.kind !== 'review')
    if (t.status === 'checking' && work?.status === 'done') return t.checkRun || run.kind === 'review' ? this.checked(t) : this.verify(t)
    if (!t.runs.length) return this.save(t, 'queued', 'Resuming interrupted work')
    if (!t.recovered && t.sessionId && this.jobs.runners[t.activeVendor]?.canResume) {
      t.recovered = true
      t.pending = 'work'
      this.save(t, 'queued', 'Resuming interrupted work')
    } else this.save(t, 'failed', 'Run interrupted and could not be resumed')
  }
  begin(t) {
    t.activeVendor ??= t.vendor
    check(this.jobs.runnable(t.activeVendor), 'Agent unavailable', 409)
    if (t.handoffId) {
      const h = this.handoffs.get(t.handoffId)
      if (h.status === 'open' || !t.claimed) {
        this.handoffs.accept(h.id, { kind: 'agent', name: t.activeVendor })
        t.claimed = true
      }
    }
    if (t.startedAt == null) {
      if (t.isolate) Object.assign(t, git.prepare(t, join(this.home, 'worktrees', t.id)))
      t.startedAt = this.now()
      if (!t.worktree) t.warnings = [{ kind: 'no-undo', text: 'Working directly in this folder. Changes cannot be undone.' }]
      this.save(t, 'running')
    }
    // Until the agent has run once, setup never finished.
    const setup = t.worktree && !t.runs.length && this.project(t).setup
    if (setup) {
      this.save(t, 'running')
      return this.command(t, setup, (task, result) => {
        if (!result.ok) this.save(task, 'failed', 'Setup failed: ' + result.output)
        else this.launch(task)
      })
    }
    this.launch(t)
  }
  command(t, cmd, done) {
    const stop = shell(cmd, git.runDir(t), (result) => {
      if (this.commands.get(t.id) !== stop) return
      this.commands.delete(t.id)
      try {
        const task = this.tasks.get(t.id)
        try {
          done(task, { ...result, at: this.now() })
        } catch (e) {
          this.save(task, 'failed', e.message)
        }
      } catch (e) {
        this.emit('warning', e)
      }
      this.tick()
    })
    this.commands.set(t.id, stop)
  }
  launch(t, kind = t.pending || 'work', diff) {
    const review = kind === 'review',
      vendor = review ? t.reviewer : t.activeVendor
    const resume = !review && this.jobs.runners[vendor]?.canResume ? t.sessionId : null
    const rules = this.rules(t)
    const lines = [
      ...(rules.length ? ['RULES (carried word for word; only a person can lift them)', ...rules.map((r, i) => i + 1 + '. ' + r)] : []),
      'Task: ' + t.title,
      t.prompt,
    ]
    if (review) {
      lines.push(
        'Review only. Return JSON {"concerns":[{"file":"path","text":"concern"}]}.',
        ...diff.files.map((f) => f.path + '\n' + f.patch),
      )
    } else {
      if (t.limitedVendors?.length || (!resume && t.runs.length))
        lines.push('Continue the previous work.', t.result, 'Diff stat: ' + JSON.stringify(t.changes))
      for (const m of t.thread) if (!resume || m.state === 'waiting') lines.push(m.by + ': ' + m.text)
      if (kind === 'fix') lines.push('Fix the failed check:', t.checkRun.output)
      if (t.recovered && kind === 'work') lines.push('Continue interrupted work.')
      lines.push(
        'Work only in this folder. Do not merge or push. Use ask_person for decisions that belong to the person. End with a short report.',
      )
    }
    const job = this.jobs.start(
      { vendor, cwd: git.runDir(t), prompt: lines.join('\n'), taskId: t.id, resume, mode: review ? 'read' : 'write', model: t.model },
      null,
    )
    if (!review) {
      for (const m of t.thread) m.state = 'sent'
      t.sessionId = job.sessionId ?? resume
      t.checkRun = null
      t.pending = null
      if (kind !== 'fix') t.fixes = 0
    }
    t.runs.push({ jobId: job.id, vendor, kind, startedAt: this.now(), endedAt: null, status: 'running' })
    this.live.set(job.id, t.id)
    this.save(t, review ? 'checking' : 'running')
    if (job.status !== 'running') queueMicrotask(() => this.end(job))
  }
  onEnd(job) {
    const id = this.live.get(job.id)
    if (!id) return
    this.live.delete(job.id)
    let t
    try {
      t = this.tasks.get(id)
      const run = t.runs.at(-1)
      if (!active(t) || run?.jobId !== job.id || run.endedAt != null) return
      Object.assign(run, { endedAt: this.now(), status: job.status })
      if (job.result) this.message(t, run.vendor, run.vendor, job.result)
      if (run.kind === 'review') {
        if (this.open(t)) return this.save(t, 'asking')
        secondLook(t, job.status === 'done' ? job.result : '')
        return this.review(t)
      }
      t.sessionId = job.sessionId ?? t.sessionId
      t.result = job.result || ''
      if (t.worktree) t.snapshotCommit = git.snapshot(t)
      if (job.limit) {
        t.limitedVendors = [...new Set([...(t.limitedVendors ?? []), run.vendor])]
        const next = t.fallback.find((v) => !t.limitedVendors.includes(v) && this.jobs.runnable(v))
        if (!next) {
          t.limitedUntil = Math.max(job.limit.resetsAt ?? this.now() + 1800000, this.now() + 60000)
          return this.save(t, 'limited', 'Agent limit reached')
        }
        this.inspect(t)
        t.activeVendor = next
        t.sessionId = null
        t.pending = 'work'
        return this.save(t, 'queued')
      }
      if (this.open(t)) return this.save(t, 'asking')
      if (t.thread.some((m) => m.state === 'waiting')) return this.continue(t, 'reply')
      if (job.status !== 'done') return this.save(t, 'failed', t.result || 'Agent run failed')
      this.save(t, 'checking')
      this.verify(t)
    } catch (e) {
      if (t) this.save(t, 'failed', e.message)
      else this.emit('warning', e)
    }
  }
  verify(t) {
    const cmd = t.check || this.project(t).check
    if (!cmd) return this.checked(t)
    this.command(t, cmd, (task, result) => {
      task.checkRun = result
      if (task.thread.some((m) => m.state === 'waiting')) return this.continue(task, 'reply')
      if (!result.ok && task.fixes < task.retries) {
        task.fixes++
        return this.continue(task, 'fix')
      }
      this.checked(task)
    })
  }
  inspect(t) {
    const diff = git.diff({ task: t })
    t.warnings = t.warnings.filter((w) => w.kind === 'no-undo')
    inspect(t, diff, this.rules(t), [...t.protect, ...(this.project(t).protect ?? [])])
    return diff
  }
  checked(t) {
    const diff = this.inspect(t)
    if (t.reviewer)
      try {
        return this.launch(t, 'review', diff)
      } catch {
        secondLook(t, '')
      }
    this.review(t)
  }
  review(t) {
    if (t.thread.some((m) => m.state === 'waiting')) return this.continue(t, 'reply')
    if (t.checkRun && !t.checkRun.ok) return this.save(t, 'failed', 'Check failed')
    this.save(t, 'review')
    if (t.autoApprove && t.checkRun?.ok && !t.warnings.length)
      try {
        this.approve(t.id, {}, { role: 'owner' })
      } catch (e) {
        const current = this.tasks.get(t.id)
        this.save(current, current.status, e.message)
      }
  }
}
