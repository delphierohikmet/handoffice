import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { atomic } from './stores/files.js'

function json(text) {
  try {
    return JSON.parse(text) ?? {}
  } catch {
    return {}
  }
}

function reset(text) {
  const when = text.match(
    /(?:reset(?:s)?|retry|try again)\s*(?:at|after|in|on|:)?\s*(\d{4}-\d\d-\d\d[T ][\d:.]+(?:Z|[+-]\d\d:?\d\d)?|\d{10,13}\b)/i,
  )?.[1]
  if (when) return /^\d+$/.test(when) ? Number(when) * (when.length === 10 ? 1000 : 1) : Date.parse(when) || null
  const delay = text.match(/(?:retry|reset(?:s)?|try again)\s+(?:after|in)\s+((?:\d+(?:\.\d+)?\s*(?:hours?|minutes?|seconds?|h|m|s)\s*)+)/i)
  if (delay)
    return (
      Date.now() +
      Array.from(
        delay[1].toLowerCase().matchAll(/([\d.]+)\s*([hms])/g),
        ([, n, u]) => Number(n) * { h: 3600000, m: 60000, s: 1000 }[u],
      ).reduce((a, b) => a + b, 0)
    )
  const clock = text.match(/(?:resets?|try again)(?: at)?\s+(\d{1,2})(?::(\d\d))?\s*(am|pm)\b(?:\s*\(([^)]+)\))?/i)
  if (clock && Number(clock[1]) <= 12 && Number(clock[2] ?? 0) < 60) {
    const now = new Date()
    try {
      const local = new Intl.DateTimeFormat('en-GB', { timeZone: clock[4], hour: '2-digit', minute: '2-digit' }).format(now)
      const [hour, minute] = local.split(':').map(Number)
      const target = (Number(clock[1]) % 12) + (clock[3].toLowerCase() === 'pm' ? 12 : 0)
      const delta = ((target - hour) * 60 + Number(clock[2] ?? 0) - minute + 1440) % 1440
      return (Math.floor(now.getTime() / 60000) + delta) * 60000
    } catch {}
  }
  return null
}

function parse(vendor, { code, stdout = '', stderr = '', report = '' }) {
  const data = ['claude', 'antigravity', 'gemini'].includes(vendor) ? json(stdout) : {}
  let result = data.result ?? data.response ?? stdout.trim()
  let sessionId = data.session_id ?? data.conversation_id ?? null
  let costUsd = data.total_cost_usd ?? null,
    usage = null
  let error = data.error?.message ?? data.error ?? (data.is_error || data.status === 'ERROR' ? result || 'Agent failed' : '')
  function add(input = 0, cached = 0, output = 0) {
    usage ??= { input: 0, cached: 0, output: 0 }
    usage.input += Math.max(0, input)
    usage.cached += cached
    usage.output += output
  }
  const u = data.usage
  if (u)
    add(
      (u.input_tokens ?? u.prompt_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
      u.cache_read_input_tokens ?? u.cache_read_tokens ?? u.cached_tokens,
      u.output_tokens ?? u.completion_tokens,
    )
  for (const { tokens: t } of Object.values(data.stats?.models ?? {})) {
    if (t) add((t.prompt ?? t.input ?? 0) - (t.cached ?? 0), t.cached, (t.candidates ?? 0) + (t.thoughts ?? 0))
  }
  if (vendor === 'antigravity' && !String(result).trim() && data.denied_actions?.length) {
    const names = [...new Set(data.denied_actions.map((a) => a.display_name ?? a.action))].join(', ')
    error = 'Stopped without finishing: it needed permission for ' + names + ', and nobody can approve that in a background run.'
  }
  if (vendor === 'codex' || vendor === 'opencode') {
    result = report.trim()
    for (const line of stdout.split('\n')) {
      const e = json(line),
        p = e.part
      sessionId ??= e.thread_id ?? e.sessionID
      if (e.type === 'turn.failed' || e.type === 'error') error = e.error?.data?.message ?? e.error?.message ?? e.message ?? 'Agent failed'
      if (e.type === 'turn.completed') {
        error = ''
        const t = e.usage
        if (t) add(t.input_tokens - (t.cached_input_tokens ?? 0), t.cached_input_tokens, t.output_tokens)
      }
      if (e.item?.type === 'agent_message' && !report.trim()) result = e.item.text
      if (e.type === 'text' && p?.text) result += p.text
      if (e.type === 'step_finish' && p) {
        if (Number.isFinite(p.cost)) costUsd = (costUsd ?? 0) + p.cost
        if (p.tokens)
          add(
            (p.tokens.input ?? 0) + (p.tokens.cache?.write ?? 0),
            p.tokens.cache?.read,
            (p.tokens.output ?? 0) + (p.tokens.reasoning ?? 0),
          )
      }
    }
  }
  if (vendor === 'copilot') sessionId ??= (stdout + '\n' + stderr).match(/copilot --resume[= ]([\w-]+)/)?.[1]
  if (['claude', 'gemini', 'antigravity'].includes(vendor) && stdout.includes('\n[output clipped]\n'))
    error = 'Agent JSON exceeded the capture limit. See output.log for the complete response.'
  if (!error && code === 0 && !String(result).trim()) error = stderr.trim() || 'Agent returned no result'
  const ok = code === 0 && !error
  const diagnostic = [error, stderr, result].join('\n')
  if (!ok) result = String(error || stderr.trim() || result || stdout.trim() || 'Exit code ' + code)
  const limited =
    !ok &&
    /quota|rate[ _-]?limit|too many requests|resource_exhausted|(?:usage |request |spending |session |credit )?limit (?:reached|exceeded)|(?:hit|reached|exceeded) (?:your |the )?(?:\w+ ){0,2}limit\b|\b429\b/i.test(
      diagnostic,
    )
  return {
    ok,
    result: String(result),
    sessionId: sessionId ?? null,
    costUsd,
    usage,
    limit: limited ? { resetsAt: reset(diagnostic) } : null,
  }
}

function runner(command, build, canResume = true) {
  return {
    command,
    canResume,
    build(options) {
      const job = build({ ...options, read: options.mode === 'read' })
      if (options.model)
        job.args.splice(job.args[0] === 'run' ? 1 : job.args[0] === 'exec' ? job.args.length - 1 : 0, 0, '--model', options.model)
      return job
    },
  }
}
function session(args, resume, stdin) {
  if (resume) return { args: [...args, '--resume', resume], stdin }
  const newSessionId = randomUUID()
  return { args: [...args, '--session-id', newSessionId], stdin, newSessionId }
}
function brief(prompt, dir) {
  return Buffer.byteLength(prompt) > 6000 || prompt.startsWith('-') ? 'Read and follow the task in ' + join(dir, 'brief.md') : prompt
}

export const RUNNERS = {
  claude: runner('claude', ({ prompt, read, mcp, resume }) => {
    const job = session(['-p', '--permission-mode', read ? 'plan' : 'acceptEdits', '--output-format', 'json'], resume, prompt)
    if (mcp) job.args.push('--mcp-config', JSON.stringify({ mcpServers: { handoffice: mcp } }), '--allowedTools', 'mcp__handoffice')
    return job
  }),
  codex: runner('codex', ({ prompt, read, mcp, resume, report, cwd }) => {
    const sandbox = read ? 'read-only' : 'workspace-write'
    // exec resume lacks --sandbox and -C. Jobs already starts the process in cwd.
    const args = resume
      ? ['exec', 'resume', resume, '-c', 'sandbox_mode=' + JSON.stringify(sandbox)]
      : ['exec', '--sandbox', sandbox, '-C', cwd]
    if (mcp) {
      for (const [key, value] of [
        ['command', mcp.command],
        ['args', mcp.args],
        ...Object.entries(mcp.env ?? {}).map(([k, v]) => ['env.' + k, v]),
      ])
        args.push('-c', 'mcp_servers.handoffice.' + key + '=' + JSON.stringify(value))
    }
    args.push('--json', '--skip-git-repo-check', '-o', report, '-')
    return { args, stdin: prompt }
  }),
  antigravity: runner('agy', ({ prompt, read, dir, resume }) => {
    prompt += '\n\nThis is a background run: use your file tools. Shell commands are refused here, so list any that a person should run.'
    atomic(join(dir, 'brief.md'), prompt)
    const task = brief(prompt, dir)
    const args = ['-p', task, '--mode', read ? 'plan' : 'accept-edits', '--output-format', 'json']
    if (resume) args.push('--conversation', resume)
    if (task !== prompt) args.push('--add-dir', dir)
    return { args, stdin: '' }
  }),
  // Gemini's session selector checks exact UUID before trying a numeric index.
  gemini: runner('gemini', ({ prompt, read, resume }) =>
    session(
      ['-p', 'Follow the instructions above.', '--approval-mode', read ? 'plan' : 'auto_edit', '--output-format', 'json'],
      resume,
      prompt,
    ),
  ),
  opencode: runner('opencode', ({ prompt, read, resume }) => {
    const args = ['run', '--format', 'json']
    if (read) args.push('--agent', 'plan')
    if (resume) args.push('--session', resume)
    return { args, stdin: prompt }
  }),
  // Ask only: Cursor print mode alone does not guarantee read-only access.
  cursor: runner('cursor-agent', ({ prompt, dir }) => ({ args: ['--mode', 'ask', '-p', brief(prompt, dir)], stdin: '' }), false),
  // Leave tool approval to the CLI. Unapproved actions can be refused headless.
  copilot: runner('copilot', ({ prompt, dir, resume, read }) => {
    const args = ['--prompt=' + brief(prompt, dir)]
    if (resume) args.push('--resume=' + resume)
    if (read) args.push('--plan')
    return { args, stdin: '' }
  }),
  // No blanket yes: permission prompts may prevent completion.
  aider: runner(
    'aider',
    ({ dir, read }) => ({
      args: ['--message-file', join(dir, 'brief.md'), '--no-auto-commits', ...(read ? ['--chat-mode', 'ask'] : [])],
      stdin: '',
    }),
    false,
  ),
}
for (const [vendor, entry] of Object.entries(RUNNERS)) entry.parse = (output) => parse(vendor, output)
RUNNERS.codex.sessionId = (line) => json(line).thread_id
RUNNERS.opencode.sessionId = (line) => json(line).sessionID
