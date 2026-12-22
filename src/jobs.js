import { spawn, spawnSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { openSync, readSync, closeSync, fstatSync } from 'node:fs'
import { RUNNERS } from './runners.js'
import { redact } from './redact.js'
import { readFileSync, readdirSync, mkdirSync, statSync, appendFileSync, accessSync, constants } from 'node:fs'
import { join, delimiter, isAbsolute, dirname, resolve, basename } from 'node:path'
import { atomic, newId } from './stores/files.js'
import { check, optional, required } from './errors.js'

function command(name) {
  if (!name) return
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(dir)) continue
    for (const ext of process.platform === 'win32' ? ['.exe', '.cmd'] : ['']) {
      const path = join(dir, name + ext)
      try {
        if (!statSync(path).isFile()) continue
        if (ext !== '.cmd') {
          accessSync(path, constants.X_OK)
          return [path]
        }
        // Resolve npm-style shims without evaluating batch commands.
        for (const match of readFileSync(path, 'utf8').matchAll(/"(?:%dp0%|%~dp0)[\\/]?([^"%\r\n]+\.(?:[cm]?js|exe))"/gi)) {
          const target = resolve(dirname(path), match[1])
          if (basename(target).toLowerCase() === 'node.exe') continue
          if (statSync(target, { throwIfNoEntry: false })?.isFile()) return /\.exe$/i.test(target) ? [target] : [process.execPath, target]
        }
      } catch {}
    }
  }
}
const actor = (vendor) => ({ kind: 'agent', name: vendor })
function tail(path, bytes) {
  const fd = openSync(path, 'r')
  try {
    const size = fstatSync(fd).size
    const data = Buffer.alloc(Math.min(bytes, size))
    return data.toString('utf8', 0, readSync(fd, data, 0, data.length, size - data.length))
  } finally {
    closeSync(fd)
  }
}

// Preserve stream headers and the final JSON events. The full transcript stays on disk.
function capture() {
  const max = 4 * 1024 * 1024
  let head = '',
    end = ''
  let clipped = false
  return (chunk) => {
    if (chunk === undefined) return clipped ? head + '\n[output clipped]\n' + end : head + end
    const take = Math.min(65536 - head.length, chunk.length)
    head += chunk.slice(0, take)
    end += chunk.slice(take)
    if (end.length > max + 262144) {
      clipped = true
      end = end.slice(-max)
    }
  }
}

export class Jobs extends EventEmitter {
  constructor(home, { handoffs, resolveCommand, runners = RUNNERS, mcp = null, max = 3 } = {}) {
    super()
    this.max = max
    this.runners = { ...runners }
    this.mcp = mcp
    this.handoffs = handoffs
    this.resolveCommand = resolveCommand ?? ((vendor) => command(this.runners[vendor].command))
    this.running = new Map()
    this.known = new Map()
    this.jobs = new Map()
    this.dir = join(home, 'jobs')
    mkdirSync(this.dir, { recursive: true })
    for (const id of readdirSync(this.dir)) {
      if (!/^j_[a-z0-9]{10}$/.test(id)) continue
      let j
      try {
        j = JSON.parse(readFileSync(join(this.dir, id, 'job.json'), 'utf8'))
      } catch {
        continue
      }
      if (j?.id !== id) continue
      j = { taskId: null, mode: 'write', sessionId: null, costUsd: null, usage: null, limit: null, ...j }
      this.jobs.set(id, j)
      if (j.status === 'running') {
        Object.assign(j, { status: 'lost', endedAt: Date.now() })
        this.save(j)
        this.giveBack(j)
      }
    }
  }
  save(j) {
    atomic(join(this.dir, j.id, 'job.json'), JSON.stringify(j))
  }
  /** A run that did not finish must not keep the handoff: someone else should be able to take it. */
  giveBack(j) {
    if (j.taskId || j.status === 'done' || !j.handoffId) return
    try {
      const h = this.handoffs.get(j.handoffId)
      if (h.status === 'accepted' && h.acceptedBy === j.vendor) this.handoffs.reopen(h.id)
    } catch {}
  }
  list(limit = 20) {
    return [...this.jobs.values()]
      .sort((a, b) => b.startedAt - a.startedAt)
      .slice(0, limit)
      .map((j) => structuredClone(j))
  }
  taskOf(sessionId) {
    if (!sessionId) return null
    for (const j of this.jobs.values()) if (j.taskId && j.sessionId === sessionId) return j.taskId
    return null
  }
  get(id) {
    check(this.jobs.has(id), 'Job not found', 404)
    return structuredClone(this.jobs.get(id))
  }
  log(id, { bytes = 65536 } = {}) {
    this.get(id)
    check(Number.isSafeInteger(bytes) && bytes >= 0, 'Invalid byte count')
    try {
      return redact(tail(join(this.dir, id, 'output.log'), Math.min(bytes, 1024 * 1024)))
    } catch (e) {
      if (e.code === 'ENOENT') return ''
      throw e
    }
  }
  runnable(v) {
    if (typeof v !== 'string' || !Object.hasOwn(this.runners, v)) return false
    // The office asks for every agent on every update; walking PATH each time is slow on Windows.
    const known = this.known.get(v)
    if (known?.until > performance.now()) return known.ok
    const ok = !!this.resolveCommand(v)
    this.known.set(v, { ok, until: performance.now() + 10000 })
    return ok
  }
  end(j) {
    this.running.delete(j.id)
    j.endedAt = Date.now()
    this.save(j)
    this.giveBack(j)
    this.emit('end', this.get(j.id))
  }
  start({ vendor, cwd, prompt = '', handoffId = null, taskId = null, resume = null, mode = 'write', model }, folders) {
    check(this.running.size < this.max, 'Job capacity reached', 409)
    check(
      isAbsolute(required(cwd)) &&
        (folders === null || folders?.some((f) => f.path === cwd)) &&
        statSync(cwd, { throwIfNoEntry: false })?.isDirectory(),
      'Unknown folder',
    )
    check(this.runnable(vendor), 'Agent unavailable', 409)
    const runner = this.runners[vendor]
    check(mode === 'write' || mode === 'read', 'Invalid mode')
    if (resume !== null) check(runner.canResume && !required(resume).startsWith('-'), 'Invalid or unsupported resume')
    if (model != null) check(!required(model).startsWith('-'), 'Invalid model')
    if (taskId !== null) required(taskId)
    const [exe, ...prefix] = this.resolveCommand(vendor)
    optional(prompt)
    const standalone = taskId === null && handoffId !== null
    if (standalone) prompt = [this.handoffs.brief(handoffId), prompt].filter(Boolean).join('\n\n')
    required(prompt)
    const id = newId('j'),
      dir = join(this.dir, id),
      report = join(dir, 'report.md')
    mkdirSync(dir)
    atomic(join(dir, 'brief.md'), prompt)
    const taskEnv = taskId ? { HANDOFFICE_TASK: taskId } : {}
    const mcp = this.mcp && { command: this.mcp.command, args: [...this.mcp.args, '--client', vendor], env: taskEnv }
    const { args, stdin, newSessionId } = runner.build({ cwd, prompt, dir, report, resume, mode, mcp, model })
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(?:CLAUDECODE$|CLAUDE_CODE_|HANDOFFICE_TASK$)/i.test(k)))
    Object.assign(env, taskEnv)
    const j = {
      id,
      vendor,
      cwd,
      prompt,
      handoffId,
      taskId,
      mode,
      model: model ?? null,
      sessionId: resume ?? newSessionId ?? null,
      costUsd: null,
      usage: null,
      limit: null,
      status: 'running',
      startedAt: Date.now(),
      endedAt: null,
      result: '',
    }
    if (standalone) this.handoffs.accept(handoffId, actor(vendor))
    try {
      this.save(j)
    } catch (e) {
      this.giveBack(j)
      throw e
    }
    this.jobs.set(id, j)
    const stdout = capture(),
      stderr = capture()
    const finish = (code, error) => {
      if (!this.running.has(id)) return
      try {
        if (error) throw error
        const parsed = runner.parse({
          code,
          stdout: stdout(),
          stderr: stderr(),
          report: statSync(report, { throwIfNoEntry: false })?.isFile() ? tail(report, 4194304) : '',
        })
        j.result = String(parsed.result ?? '')
        j.sessionId = parsed.sessionId || j.sessionId
        j.costUsd = parsed.costUsd ?? null
        j.usage = parsed.usage ?? null
        j.limit = parsed.limit ?? null
        j.status = code === 0 && parsed.ok && !j.limit ? 'done' : 'error'
        atomic(report, j.result)
        if (standalone && j.status === 'done' && this.handoffs.get(handoffId).status === 'accepted') {
          this.handoffs.complete(handoffId, { result: j.result }, actor(vendor))
        }
      } catch (e) {
        j.status = 'error'
        j.result = e.message
      }
      this.end(j)
    }
    let child
    try {
      child = spawn(exe, [...prefix, ...args], { cwd, env, windowsHide: true, detached: process.platform !== 'win32' })
    } catch (e) {
      j.status = 'error'
      j.result = e.message
      this.end(j)
      return this.get(id)
    }
    this.running.set(id, child)
    child.on('error', (e) => finish(null, e))
    child.on('close', (code) => finish(code))
    child.stdin.on('error', () => {})
    let pending = ''
    for (const stream of [child.stdout, child.stderr])
      stream.setEncoding('utf8').on('data', (chunk) => {
        try {
          appendFileSync(join(dir, 'output.log'), chunk, { mode: 0o600 })
        } catch (e) {
          stderr(e.message)
        }
        if (stream === child.stderr) return stderr(chunk)
        stdout(chunk)
        if (j.sessionId || !runner.sessionId || !this.running.has(id)) return
        const lines = (pending + chunk).split('\n')
        pending = lines.pop().slice(-65536)
        for (const line of lines) {
          try {
            const session = runner.sessionId(line)
            if (session) {
              j.sessionId = session
              this.save(j)
              break
            }
          } catch {}
        }
      })
    child.stdin.end(stdin)
    return this.get(id)
  }
  stop(id) {
    const child = this.running.get(id)
    check(child, 'Job is not running', 409)
    if (child.pid) {
      if (process.platform === 'win32') {
        const kill = spawnSync(join(process.env.SystemRoot, 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], {
          windowsHide: true,
        })
        check(kill.status === 0, 'Could not stop job', 500)
      } else
        try {
          process.kill(-child.pid, 'SIGKILL')
        } catch (e) {
          if (e.code !== 'ESRCH') throw e
        }
    }
    const j = this.jobs.get(id)
    j.status = 'stopped'
    this.end(j)
    return this.get(id)
  }
  close() {
    const errors = []
    for (const id of this.running.keys())
      try {
        this.stop(id)
      } catch (e) {
        errors.push(e)
      }
    if (errors.length) throw new AggregateError(errors, 'Could not stop all jobs')
  }
}
