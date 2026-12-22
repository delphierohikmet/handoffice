import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { PORT, VERSION, openOffice, startOffice, stores } from './app.js'

export { lanAddress } from './app.js'
const HUMAN = { kind: 'human', name: 'you' }

const HELP = `Handoffice ${VERSION}
A live office for your coding agents, where work changes hands without losing the rules.

  handoffice                       Open the office
  handoffice --demo                Open it with a made-up team
  handoffice --lan                 Also reachable from your phone on the same network
  handoffice connect [agent]       Show how to connect claude, codex, antigravity, gemini, opencode, cursor or copilot
  handoffice connect claude --run  Connect it for you
  handoffice tasks                 List tasks
  handoffice add "<what to do>" --agent codex [--cwd <dir>] [--check "npm test"] [--hold]
                                   Give an agent a task. It works in its own copy; you approve the result
  handoffice handoffs              List handoffs
  handoffice brief <id>            Print a handoff the way an agent receives it
  handoffice release <id> <rule> --reason "..."   Lift a rule. Only people can do this
  handoffice search <words>        Search the shared memory
  handoffice doctor                Check what Handoffice can see on this computer
  handoffice mcp                   MCP server over stdio, started by your agents

Options
  --port <n>     Port (default ${PORT})
  --no-open      Do not open the browser
  --cert <file> --key <file>   Use https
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
  agent: { type: 'string' },
  cwd: { type: 'string' },
  check: { type: 'string' },
  hold: { type: 'boolean' },
  cert: { type: 'string' },
  key: { type: 'string' },
  attached: { type: 'boolean' }, // started by the desktop app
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
    cursor: { file: '~/.cursor/mcp.json', text: json('mcpServers') },
    copilot: { file: '~/.copilot/mcp-config.json', text: json('mcpServers') },
    other: { file: "your agent's MCP settings", text: json('mcpServers') },
  }[agent]
}

const quote = (a) => (/^[\w@./\\:-]+$/.test(a) ? a : `"${a}"`)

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

async function serve(opts, home) {
  const port = opts.port === undefined ? PORT : Number(opts.port)
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('--port must be a number from 0 to 65535.')
  if (!opts.cert !== !opts.key) throw new Error('https needs both --cert and --key.')
  const tls = opts.cert ? { cert: readFileSync(opts.cert), key: readFileSync(opts.key) } : undefined
  let office
  try {
    office = await startOffice({ home, port, lan: !!opts.lan, demo: !!opts.demo, tls })
  } catch (e) {
    if (e.code !== 'OFFICE_OPEN' || !e.url) throw e
    console.log(e.message)
    if (opts.open !== false) browse(e.url)
    return
  }
  console.log(`Handoffice is open at ${office.url}${opts.demo ? '  (demo data)' : ''}`)
  if (office.lan) console.log('On your phone: choose "Pair phone" in the menu and scan the code.')
  console.log('Press Ctrl+C to close it.')
  if (opts.open !== false) browse(office.url)
  let closing = false
  const stop = async () => {
    if (closing) process.exit(1)
    closing = true
    try {
      await office.close()
      process.exit(0)
    } catch (e) {
      console.error(e.message)
      process.exit(1)
    }
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  // The desktop app closes the office by closing its input; Windows has no polite signal.
  if (opts.attached) process.stdin.on('end', stop).resume()
}

/** Tasks are run by the open office, so the command hands them over instead of starting a second queue. */
async function addTask(words, opts, home) {
  const prompt = words.join(' ').trim()
  if (!prompt || !opts.agent) throw new Error('Usage: handoffice add "what to do" --agent codex')
  const url = openOffice(home)
  if (!url) throw new Error('Open the office first: handoffice')
  let r
  try {
    r = await fetch(url + '/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: prompt.split('\n')[0].slice(0, 80),
        prompt,
        vendor: opts.agent,
        cwd: resolve(opts.cwd || '.'),
        ...(opts.check ? { check: opts.check } : {}),
        queue: !opts.hold,
      }),
    })
  } catch {
    throw new Error(`The office at ${url} does not answer. Open it again: handoffice`)
  }
  const task = await r.json()
  if (!r.ok) throw new Error(task.error)
  console.log(`${task.id}  ${task.status}  ${url}/#tasks/${task.id}`)
}

async function connect(agent, opts) {
  const names = ['claude', 'codex', 'antigravity', 'gemini', 'opencode', 'cursor', 'copilot', 'other']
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
  const [{ ADAPTERS }, { Jobs }, { vendors }, s] = await Promise.all([
    import('./adapters/index.js'),
    import('./jobs.js'),
    import('./errors.js'),
    stores(home),
  ])
  // Opening the real job list would declare the runs of an open office lost.
  const scratch = mkdtempSync(join(tmpdir(), 'handoffice-doctor-'))
  const jobs = new Jobs(scratch, { handoffs: s.handoffs })
  console.log(`Handoffice ${VERSION}, Node ${process.versions.node}\nData folder: ${home}\nOffice: ${openOffice(home) || 'closed'}\n`)
  for (const v of vendors) {
    const a = ADAPTERS.find((a) => a.vendor === v)
    const seen = a?.found() ? a.scan(Date.now() - 86400000).length : -1
    const sessions = !a ? 'sessions cannot be shown' : seen < 0 ? 'no sessions here' : `${seen} session${seen === 1 ? '' : 's'} in 24 hours`
    const run = !jobs.runners[v] ? 'view only' : jobs.runnable(v) ? 'can be started' : 'command not found'
    console.log(`${v.padEnd(12)} ${run.padEnd(18)} ${sessions}`)
  }
  console.log(`\n${s.tasks.list().length} tasks, ${s.handoffs.list().length} handoffs, ${s.memory.count()} notes`)
  await jobs.close()
  rmSync(scratch, { recursive: true, force: true })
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
  if (cmd && !['mcp', 'tasks', 'add', 'handoffs', 'brief', 'release', 'search', 'doctor'].includes(cmd))
    throw new Error(`Unknown command "${cmd}". See: handoffice --help`)
  if (!opts.demo) mkdirSync(home, { recursive: true, mode: 0o700 })
  if (!cmd) return serve(opts, home)
  if (cmd === 'doctor') return doctor(home)
  if (cmd === 'add') return addTask(rest, opts, home)
  const { handoffs, memory, tasks, questions } = await stores(home)
  if (cmd === 'mcp')
    return (await import('./mcp.js')).runMcp({
      handoffs,
      memory,
      tasks,
      questions,
      client: opts.client,
      input: process.stdin,
      output: process.stdout,
    })
  if (cmd === 'tasks') {
    const all = tasks.list()
    if (!all.length) return console.log('No tasks yet.')
    for (const t of all) console.log(`${t.id}  ${t.status.padEnd(9)} ${t.vendor.padEnd(12)} ${t.title}`)
  } else if (cmd === 'handoffs') {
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
