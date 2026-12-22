import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RUNNERS } from '../src/runners.js'

const modes = {
  claude: 'plan',
  codex: 'read-only',
  antigravity: 'plan',
  gemini: 'plan',
  opencode: 'plan',
  cursor: 'ask',
  copilot: '--plan',
  aider: 'ask',
}
const output = {
  claude:
    '{"type":"result","result":"done","session_id":"id","total_cost_usd":0.02,"usage":{"input_tokens":3,"cache_read_input_tokens":2,"output_tokens":4}}',
  codex:
    '{"type":"thread.started","thread_id":"id"}\n{"type":"item.completed","item":{"type":"agent_message","text":"done"}}\n{"type":"turn.completed","usage":{"input_tokens":5,"cached_input_tokens":2,"output_tokens":4}}',
  antigravity:
    '{"status":"SUCCESS","response":"done","conversation_id":"id","usage":{"input_tokens":3,"cache_read_tokens":2,"output_tokens":4}}',
  gemini:
    '{"response":"done","session_id":"id","stats":{"models":{"flash":{"tokens":{"prompt":5,"cached":2,"candidates":3,"thoughts":1}}}}}',
  opencode:
    '{"type":"text","sessionID":"id","part":{"text":"done"}}\n{"type":"step_finish","part":{"cost":0.02,"tokens":{"input":3,"output":4,"cache":{"read":2}}}}',
  cursor: 'done',
  copilot: 'done\nResume with copilot --resume=id',
  aider: 'done',
}
for (const [name, runner] of Object.entries(RUNNERS)) {
  test(name + ' builds safe arguments and parses output', (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'runner-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const options = { dir, cwd: dir, report: join(dir, 'report.md'), prompt: '--bad' + 'x'.repeat(40000), mode: 'read' }
    const { args, stdin } = runner.build(options)
    assert.ok(args.includes(modes[name]))
    assert.ok(args.join(' ').length < 6000)
    assert.ok(stdin === options.prompt || args.some((a) => a.includes('brief.md')))
    if (runner.canResume) assert.ok(runner.build({ ...options, resume: 'id' }).args.some((a) => a === 'id' || a === '--resume=id'))
    const parsed = runner.parse({ code: 0, stdout: output[name], stderr: 'rate limit reached' })
    assert.equal(parsed.ok, true)
    assert.match(parsed.result, /^done/)
    assert.equal(parsed.limit, null)
    if (runner.canResume) assert.equal(parsed.sessionId, 'id')
    if (!['cursor', 'copilot', 'aider'].includes(name)) assert.deepEqual(parsed.usage, { input: 3, cached: 2, output: 4 })
    assert.equal(parsed.costUsd, ['claude', 'opencode'].includes(name) ? 0.02 : null)
    const failure = runner.parse({ code: 1, stderr: 'Quota exceeded. Resets at 2030-04-10T00:00:00Z' })
    assert.equal(failure.limit.resetsAt, Date.UTC(2030, 3, 10))
  })
}
test('structured failures override successful exit', () => {
  const refused = RUNNERS.antigravity.parse({ code: 0, stdout: '{"response":"","denied_actions":[{"display_name":"Shell"}]}' })
  assert.equal(refused.ok, false)
  assert.match(refused.result, /permission for Shell/)
  const limited = RUNNERS.codex.parse({
    code: 1,
    stdout: '{"type":"turn.failed","error":{"message":"Usage limit reached, retry in 1h 20m"}}',
  })
  assert.ok(limited.limit.resetsAt > Date.now() + 4700000)
})
test('MCP passes structured settings and resume uses supported flags', () => {
  const mcp = { command: 'node', args: ['a b', '--client', 'codex'], env: { HANDOFFICE_TASK: 'task' } }
  const options = { prompt: '-task', resume: 'id', report: 'file', mcp }
  const { args } = RUNNERS.codex.build(options)
  assert.ok(!args.includes('--sandbox') && !args.includes('-C'))
  assert.ok(args.includes('mcp_servers.handoffice.env.HANDOFFICE_TASK="task"'))
  const claude = RUNNERS.claude.build(options)
  assert.deepEqual(JSON.parse(claude.args.at(-3)).mcpServers.handoffice, mcp)
  assert.equal(claude.stdin, '-task')
})
