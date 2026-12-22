import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, networkInterfaces, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
const PORT = 4747
const HUMAN = { kind: 'human', name: 'you' }

const HELP = `Handoffice ${VERSION}
A live office for your coding agents, where work changes hands without losing the rules.

  handoffice                       Open the office
  handoffice --demo                Open it with a made-up team
  handoffice --lan                 Also reachable from your phone on the same network
  handoffice connect [agent]       Show how to connect claude, codex, antigravity, gemini or opencode
  handoffice connect claude --run  Connect it for you
  handoffice handoffs              List handoffs
  handoffice brief <id>            Print a handoff the way an agent receives it
  handoffice release <id> <rule> --reason "..."   Lift a rule. Only people can do this
  handoffice search <words>        Search the shared memory
  handoffice doctor                Check what Handoffice can see on this computer
  handoffice mcp                   MCP server over stdio, started by your agents

Options
  --port <n>     Port (default ${PORT})
  --no-open      Do not open the browser
  --home <dir>   Data folder (default ~/.handoffice, or HANDOFFICE_HOME)
  -v, --version  -h, --help`

const OPTIONS = {
  demo: { type: 'boolean' },
  lan: { type: 'boolean' },
  port: { type: 'string' },
  open: { type: 'boolean' },
  home: { type: 'string' },
  client: { type: 'string' },
  reason: { type: 'string' },
  run: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
}

/** How each agent registers an MCP server. `argv` can be run as is; `file` has to be edited by hand. */
export function connection(agent, home) {
  // From a git checkout, agents must start this copy; an installed package is started by name.
  const here = fileURLToPath(new URL('../bin/handoffice.js', import.meta.url))
  const serve = [
    ...(/[\\/]node_modules[\\/]/.test(here) ? ['npx', '-y', 'handoffice'] : ['node', here]),
    'mcp',
    '--client',
    agent,
    ...(home ? ['--home', home] : []),
  ]
  const json = (key) => JSON.stringify({ [key]: { handoffice: { command: serve[0], args: serve.slice(1) } } }, null, 2)
  return {
    claude: { argv: ['claude', 'mcp', 'add', '--scope', 'user', 'handoffice', '--', ...serve] },
    codex: { argv: ['codex', 'mcp', 'add', 'handoffice', '--', ...serve] },
    antigravity: { argv: ['agy', 'mcp', 'add', 'handoffice', '--', ...serve] },
    gemini: { argv: ['gemini', 'mcp', 'add', '--scope', 'user', 'handoffice', serve[0], '--', ...serve.slice(1)] },
    opencode: {
      file: '~/.config/opencode/opencode.json',
      text: JSON.stringify({ mcp: { handoffice: { type: 'local', command: serve } } }, null, 2),
    },
    other: { file: "your agent's MCP settings", text: json('mcpServers') },
  }[agent]
}

const quote = (a) => (/^[\w@./\\:-]+$/.test(a) ? a : `"${a}"`)

export function lanAddress(nets = networkInterfaces()) {
  const all = Object.entries(nets).flatMap(([name, list]) =>
    (list || []).filter((n) => n.family === 'IPv4' && !n.internal).map((n) => ({ name, ip: n.address })),
  )
  const real = all.filter((n) => !/vEthernet|docker|br-|veth|vmnet|virtualbox|wsl|tailscale|utun/i.test(n.name))
  const home = real.find((n) => /^(192\.168|10|172\.(1[6-9]|2\d|3[01]))\./.test(n.ip))
  return (home || real[0] || all[0])?.ip || null
}

function token(home) {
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

function browse(url) {
  const [cmd, args] =
    process.platform === 'win32'
      ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]]
  const p = spawn(cmd, args, { stdio: 'ignore', detached: true })
  p.on('error', () => {}) // no browser here, the address is on screen
  p.unref()
}

async function stores(home) {
  const [{ HandoffStore }, { MemoryStore }] = await Promise.all([import('./stores/handoffs.js'), import('./stores/memory.js')])
  return { handoffs: new HandoffStore(home), memory: new MemoryStore(home) }
}

async function serve(opts, home) {
  const port = opts.port === undefined ? PORT : Number(opts.port)
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('--port must be a number from 0 to 65535.')
  const demo = !!opts.demo
  if (demo) home = mkdtempSync(join(tmpdir(), 'handoffice-demo-'))
  const { handoffs, memory } = await stores(home)
  const [{ createServer }, { Jobs }] = await Promise.all([import('./server.js'), import('./jobs.js')])
  let office
  if (demo) {
    office = new (await import('./demo.js')).DemoOffice()
    await office.seed(handoffs, memory)
  } else {
    const [{ Office }, { ADAPTERS }] = await Promise.all([import('./office.js'), import('./adapters/index.js')])
    office = new Office({ adapters: ADAPTERS })
  }
  const jobs = new Jobs(home, { handoffs })
  const lan = opts.lan ? lanAddress() : null
  if (opts.lan && !lan) throw new Error('No local network found. Connect to Wi-Fi or start without --lan.')
  const server = createServer({ office, handoffs, memory, jobs, token: token(home), lan, port, demo, version: VERSION })
  let url
  try {
    url = await server.listen()
  } catch (e) {
    if (e.code === 'EADDRINUSE')
      throw new Error(
        `Port ${port} is taken. Handoffice may already be open at http://127.0.0.1:${port}, or pick another port with --port.`,
      )
    throw e
  }
  console.log(`Handoffice is open at ${url}${demo ? '  (demo data)' : ''}`)
  if (lan) console.log('On your phone: open "Phone" in the top bar and scan or copy the link.')
  console.log('Press Ctrl+C to close it.')
  if (opts.open !== false) browse(url)
  let closing = false
  const stop = async () => {
    if (closing) process.exit(1)
    closing = true
    await jobs.close?.()
    await server.close()
    if (demo) rmSync(home, { recursive: true, force: true })
    process.exit(0)
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
}

async function connect(agent, opts) {
  const names = ['claude', 'codex', 'antigravity', 'gemini', 'opencode', 'other']
  if (agent && !names.includes(agent)) throw new Error(`Unknown agent "${agent}". Choose one of: ${names.join(', ')}.`)
  const home = opts.home && resolve(opts.home)
  if (opts.run) {
    const how = agent && connection(agent, home)
    if (!how) throw new Error('Say which agent to connect, for example: handoffice connect claude --run')
    if (!how.argv) throw new Error(`${agent} has no command for this. Add the settings by hand: handoffice connect ${agent}`)
    const line = how.argv.map(quote).join(' ')
    console.log(line)
    // The agents are .cmd shims on Windows, which only a shell can start. Every part is fixed text or a quoted path.
    const p =
      process.platform === 'win32'
        ? spawn(line, { stdio: 'inherit', shell: true })
        : spawn(how.argv[0], how.argv.slice(1), { stdio: 'inherit' })
    const code = await new Promise((ok, no) => {
      p.on('error', no)
      p.on('exit', ok)
    })
    if (code) throw new Error(`${how.argv[0]} did not accept it (exit code ${code}).`)
    return
  }
  for (const n of agent ? [agent] : names) {
    const how = connection(n, home)
    console.log(
      how.argv ? `${n}\n  ${how.argv.map(quote).join(' ')}\n` : `${n}: add this to ${how.file}\n${how.text.replace(/^/gm, '  ')}\n`,
    )
  }
}

async function doctor(home) {
  const [{ ADAPTERS }, { Jobs }, { handoffs, memory }] = await Promise.all([
    import('./adapters/index.js'),
    import('./jobs.js'),
    stores(home),
  ])
  const jobs = new Jobs(home, { handoffs })
  console.log(`Handoffice ${VERSION}, Node ${process.versions.node}\nData folder: ${home}\n`)
  for (const a of ADAPTERS) {
    const seen = a.found() ? a.scan(Date.now() - 86400000).length : -1
    const run = ['claude', 'codex', 'antigravity'].includes(a.vendor)
      ? jobs.runnable(a.vendor)
        ? 'can start jobs'
        : 'command not found, cannot start jobs'
      : 'view only'
    console.log(
      `${a.vendor.padEnd(12)} ${seen < 0 ? 'no sessions on this computer' : `${seen} session${seen === 1 ? '' : 's'} in the last 24 hours, ${run}`}`,
    )
  }
  console.log(`\n${handoffs.list().length} handoffs, ${memory.count()} notes`)
  await jobs.close?.()
}

export async function main(argv) {
  const {
    values: opts,
    positionals: [cmd, ...rest],
  } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, allowNegative: true })
  if (opts.help || cmd === 'help') return console.log(HELP)
  if (opts.version) return console.log(VERSION)
  const home = resolve(opts.home || process.env.HANDOFFICE_HOME || join(homedir(), '.handoffice'))
  if (cmd === 'connect') return connect(rest[0], opts)
  if (cmd && !['mcp', 'handoffs', 'brief', 'release', 'search', 'doctor'].includes(cmd))
    throw new Error(`Unknown command "${cmd}". See: handoffice --help`)
  if (!opts.demo) mkdirSync(home, { recursive: true, mode: 0o700 })
  if (!cmd) return serve(opts, home)
  if (cmd === 'doctor') return doctor(home)
  const { handoffs, memory } = await stores(home)
  if (cmd === 'mcp')
    return (await import('./mcp.js')).runMcp({ handoffs, memory, client: opts.client, input: process.stdin, output: process.stdout })
  if (cmd === 'handoffs') {
    const all = handoffs.list()
    if (!all.length) return console.log('No handoffs yet.')
    for (const h of all)
      console.log(
        `${h.id}  ${h.status.padEnd(9)} ${`${h.from} to ${h.to}`.padEnd(24)} ${h.title}  (${h.rules.filter((r) => !r.released).length} rules)`,
      )
  } else if (cmd === 'brief') {
    if (!rest[0]) throw new Error('Which handoff? For example: handoffice brief h_1234567890')
    console.log(handoffs.brief(rest[0]))
  } else if (cmd === 'release') {
    if (!rest[1] || !opts.reason) throw new Error('Usage: handoffice release <handoff id> <rule id> --reason "why"')
    if (!process.stdin.isTTY) throw new Error('Rules can only be lifted by a person at a terminal, or in the web app.')
    handoffs.releaseRule(rest[0], rest[1], opts.reason, HUMAN)
    console.log('Rule lifted. It stays visible on this handoff and will not travel further.')
  } else if (cmd === 'search') {
    const found = memory.search(rest.join(' '), {})
    if (!found.length) return console.log('Nothing found.')
    for (const n of found) console.log(`${n.id}  ${n.title}${n.project ? `  (${n.project})` : ''}`)
  }
}
