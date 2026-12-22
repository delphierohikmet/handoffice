import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { networkInterfaces, tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { labels, vendors } from './errors.js'
import { atomic } from './stores/files.js'

export const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
export const PORT = 4747

/** How to start this copy of Handoffice as an MCP server. */
export function mcpCommand(home) {
  const bin = fileURLToPath(new URL('../bin/handoffice.js', import.meta.url))
  return { command: process.execPath, args: [bin, 'mcp', '--home', home] }
}

export function lanAddress(nets = networkInterfaces()) {
  const all = Object.entries(nets).flatMap(([name, list]) =>
    (list || []).filter((n) => n.family === 'IPv4' && !n.internal).map((n) => ({ name, ip: n.address })),
  )
  const real = all.filter((n) => !/vEthernet|docker|br-|veth|vmnet|virtualbox|wsl|tailscale|utun/i.test(n.name))
  const home = real.find((n) => /^(192\.168|10|172\.(1[6-9]|2\d|3[01]))\./.test(n.ip))
  return (home || real[0] || all[0])?.ip || null
}

function pairingToken(home) {
  const file = join(home, 'token')
  if (existsSync(file)) {
    const t = readFileSync(file, 'utf8').trim()
    if (t.length >= 32) return t
  }
  const t = randomBytes(24).toString('base64url')
  writeFileSync(file, t, { mode: 0o600 })
  if (process.platform !== 'win32') chmodSync(file, 0o600)
  return t
}

/** The address of the office already open on this data folder, if any. */
export function openOffice(home) {
  try {
    return JSON.parse(readFileSync(join(home, 'office.json'), 'utf8')).url || null
  } catch {
    return null
  }
}

/**
 * Two offices on one data folder would both run the same queue. SQLite holds the lock for as long as this
 * process lives and lets go by itself after a crash.
 */
function lock(home) {
  const db = new DatabaseSync(join(home, '.office'))
  try {
    db.exec('PRAGMA busy_timeout=0; BEGIN EXCLUSIVE')
  } catch {
    db.close()
    const url = openOffice(home)
    throw Object.assign(new Error(`Handoffice is already open${url ? ` at ${url}` : ''}.`), { code: 'OFFICE_OPEN', url })
  }
  return () => db.close()
}

export async function stores(home) {
  const [{ HandoffStore }, { MemoryStore }, { TaskStore, ScheduleStore, QuestionStore }] = await Promise.all([
    import('./stores/handoffs.js'),
    import('./stores/memory.js'),
    import('./stores/tasks.js'),
  ])
  return {
    handoffs: new HandoffStore(home),
    memory: new MemoryStore(home),
    tasks: new TaskStore(home),
    schedules: new ScheduleStore(home),
    questions: new QuestionStore(home),
  }
}

/** Finds the project behind an agent that works in a task's separate copy. */
function taskFolder(home, tasks, jobs) {
  const root = join(home, 'worktrees')
  const cache = new Map()
  return (cwd, session) => {
    // Some agents do not write their folder into the log, but the run knows its session.
    const id = (cwd && /^t_[a-z0-9]{10}/.exec(relative(root, cwd))?.[0]) || jobs.taskOf(session)
    if (!id) return null
    if (!cache.has(id))
      try {
        const { project, cwd } = tasks.get(id)
        cache.set(id, { project, cwd, taskId: id })
      } catch {
        return null
      }
    return cache.get(id)
  }
}

/** Opens an office and returns its address and a way to close it. The CLI and the desktop app both start here. */
export async function startOffice({ home, port = PORT, lan = false, demo = false, tls } = {}) {
  if (demo) home = mkdtempSync(join(tmpdir(), 'handoffice-demo-'))
  else mkdirSync(home, { recursive: true, mode: 0o700 })
  const undo = []
  const close = async () => {
    const errors = []
    for (const step of undo.splice(0).reverse())
      try {
        await step()
      } catch (e) {
        errors.push(e)
      }
    if (errors.length) throw new AggregateError(errors, 'Handoffice did not close cleanly.')
  }
  try {
    if (demo) undo.push(() => rmSync(home, { recursive: true, force: true, maxRetries: 5 }))
    undo.push(lock(home))
    const address = lan ? lanAddress() : null
    if (lan && !address) throw new Error('No local network found. Connect to Wi-Fi or start without --lan.')
    const s = await stores(home)
    const [{ createServer }, { Jobs }, { Access }, { Peers }, { SettingsStore }, { Plugins }] = await Promise.all([
      import('./server.js'),
      import('./jobs.js'),
      import('./access.js'),
      import('./peers.js'),
      import('./settings.js'),
      import('./plugins.js'),
    ])
    const settings = new SettingsStore(home)
    const jobs = new Jobs(home, { handoffs: s.handoffs, mcp: mcpCommand(home) })
    undo.push(() => jobs.close())
    const added = new Set()
    const plugins = new Plugins(home, {
      settings,
      onRunners(runners) {
        for (const id of added) {
          if (runners[id]) continue
          added.delete(id)
          delete jobs.runners[id]
          vendors.splice(vendors.indexOf(id), 1)
        }
        for (const [id, runner] of Object.entries(runners)) {
          if (vendors.includes(id)) continue // a plugin cannot replace a built-in agent
          added.add(id)
          jobs.runners[id] = runner
          labels[id] = runner.label
          vendors.push(id)
        }
      },
    })
    undo.push(() => plugins.close())
    let office, engine
    if (demo) {
      const { DemoOffice, DemoEngine } = await import('./demo.js')
      office = new DemoOffice()
      office.seed(s.handoffs, s.memory)
      engine = new DemoEngine(s)
    } else {
      await plugins.load()
      const [{ Office }, { ADAPTERS }, { Engine }] = await Promise.all([
        import('./office.js'),
        import('./adapters/index.js'),
        import('./engine.js'),
      ])
      office = new Office({ adapters: ADAPTERS, extra: plugins.adapters, locate: taskFolder(home, s.tasks, jobs) })
      engine = new Engine({ home, ...s, jobs, settings: () => settings.get() })
    }
    const token = pairingToken(home)
    const peers = new Peers(home)
    undo.push(() => peers.close())
    const server = createServer({
      office,
      ...s,
      jobs,
      engine,
      access: new Access(home, { token }),
      peers,
      settings,
      plugins,
      token,
      lan: address,
      port,
      demo,
      version: VERSION,
      tls,
    })
    const url = await server.listen()
    undo.push(() => server.close())
    atomic(join(home, 'office.json'), JSON.stringify({ url, pid: process.pid }))
    undo.push(() => rmSync(join(home, 'office.json'), { force: true }))
    engine.start()
    undo.push(() => engine.close())
    return { url, home, lan: address, close }
  } catch (e) {
    await close().catch(() => {})
    if (e.code === 'EADDRINUSE') throw Object.assign(new Error(`Port ${port} is taken. Pick another one with --port.`), { code: e.code })
    throw e
  }
}
