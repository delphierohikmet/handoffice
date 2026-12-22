import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync, readdirSync, mkdirSync, statSync, appendFileSync, accessSync, constants } from 'node:fs'
import { join, delimiter, isAbsolute, dirname, resolve, basename } from 'node:path'
import { atomic, newId } from './stores/files.js'
import { check, optional, required } from './errors.js'

function command(vendor) {
  const name = { claude: 'claude', codex: 'codex', antigravity: 'agy' }[vendor]
  if (typeof name !== 'string') return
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
export class Jobs {
  constructor(home, { handoffs, resolveCommand = command }) {
    this.handoffs = handoffs
    this.resolveCommand = resolveCommand
    this.running = new Map()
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
    if (j.status === 'done' || !j.handoffId) return
    try {
      const h = this.handoffs.get(j.handoffId)
      if (h.status === 'accepted' && h.acceptedBy === j.vendor) this.handoffs.reopen(h.id)
    } catch {}
  }
  list() {
    return [...this.jobs.values()]
      .sort((a, b) => b.startedAt - a.startedAt)
      .slice(0, 20)
      .map((j) => ({ ...j }))
  }
  runnable(v) {
    return ['claude', 'codex', 'antigravity'].includes(v) && !!this.resolveCommand(v)
  }
  start({ vendor, cwd, prompt = '', handoffId = null }, folders) {
    check(this.running.size < 3, 'Three jobs already running', 409)
    check(
      folders.some((f) => f.path === required(cwd)) && isAbsolute(cwd) && statSync(cwd, { throwIfNoEntry: false })?.isDirectory(),
      'Unknown folder',
    )
    check(this.runnable(vendor), 'Agent unavailable', 409)
    const [exe, ...args] = this.resolveCommand(vendor)
    optional(prompt)
    if (handoffId !== null) prompt = [this.handoffs.brief(handoffId), prompt].filter(Boolean).join('\n\n')
    required(prompt)
    const id = newId('j'),
      dir = join(this.dir, id),
      report = join(dir, 'report.md')
    mkdirSync(dir)
    atomic(join(dir, 'brief.md'), prompt)
    if (vendor === 'claude') args.push('-p', '--permission-mode', 'acceptEdits', '--output-format', 'json', '--session-id', randomUUID())
    if (vendor === 'codex') args.push('exec', '--sandbox', 'workspace-write', '--skip-git-repo-check', '-C', cwd, '-o', report, '-')
    if (vendor === 'antigravity') {
      prompt += '\n\nThis is a background run: use your file tools. Shell commands are refused here, so list any that a person should run.'
      atomic(join(dir, 'brief.md'), prompt)
      const long = Buffer.byteLength(prompt) > 6000 || prompt.startsWith('-')
      args.push(
        '-p',
        long ? 'Read and follow the task in ' + join(dir, 'brief.md') : prompt,
        '--mode',
        'accept-edits',
        '--output-format',
        'json',
      )
      if (long) args.push('--add-dir', dir)
    }
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^CLAUDE(?:CODE$|_CODE_)/i.test(k)))
    if (handoffId) this.handoffs.accept(handoffId, actor(vendor))
    const j = {
      id,
      vendor,
      cwd,
      prompt,
      handoffId,
      status: 'running',
      startedAt: Date.now(),
      endedAt: null,
      result: '',
    }
    this.save(j)
    this.jobs.set(id, j)
    let stdout = '',
      stderr = ''
    const finish = (code, error) => {
      if (!this.running.delete(id)) return
      try {
        let result = stdout.trim()
        if (code === 0 && vendor === 'codex') result = readFileSync(report, 'utf8').trim()
        if (vendor !== 'codex') {
          try {
            const data = JSON.parse(stdout)
            result = data.result ?? data.response ?? result
            if (data.is_error) code = 1
            // agy reports SUCCESS with an empty answer when a tool it needed was refused.
            if (!result && data.denied_actions?.length) {
              code = 1
              const names = [...new Set(data.denied_actions.map((a) => a.display_name ?? a.action))].join(', ')
              stderr = 'Stopped without finishing: it needed permission for ' + names + ', and nobody can approve that in a background run.'
            }
          } catch {}
        }
        j.result = String(error?.message || (code !== 0 && stderr.trim()) || result || 'Exit code ' + code)
        j.status = code === 0 ? 'done' : 'error'
        if (vendor !== 'codex') atomic(report, j.result)
        if (j.status === 'done' && handoffId && this.handoffs.get(handoffId).status === 'accepted') {
          this.handoffs.complete(handoffId, { result: j.result }, actor(vendor))
        }
      } catch (e) {
        j.status = 'error'
        j.result = e.message
      }
      j.endedAt = Date.now()
      this.save(j)
      this.giveBack(j)
    }
    let child
    try {
      child = spawn(exe, args, { cwd, env, windowsHide: true, detached: process.platform !== 'win32' })
    } catch (e) {
      Object.assign(j, { status: 'error', endedAt: Date.now(), result: e.message })
      this.save(j)
      this.giveBack(j)
      return { ...j }
    }
    this.running.set(id, child)
    child.on('error', (e) => finish(null, e))
    child.on('close', (code) => finish(code))
    child.stdin.on('error', () => {})
    for (const stream of [child.stdout, child.stderr])
      stream.setEncoding('utf8').on('data', (chunk) => {
        try {
          appendFileSync(join(dir, 'output.log'), chunk)
        } catch (e) {
          stderr = e.message
        }
        if (stream === child.stdout) stdout += chunk
        else stderr += chunk
      })
    child.stdin.end(vendor === 'antigravity' ? '' : prompt)
    return { ...j }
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
    this.running.delete(id)
    const j = this.jobs.get(id)
    j.status = 'stopped'
    j.endedAt = Date.now()
    this.save(j)
    this.giveBack(j)
    return { ...j }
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
