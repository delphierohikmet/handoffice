import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { ADAPTERS } from '../src/adapters/index.js'

const timestamp = '2025-01-02T10:00:00Z'
const line = (obj) => JSON.stringify({ timestamp, ...obj }) + '\n'
function fixture(t, key, vendor) {
  const root = fs.mkdtempSync(join(tmpdir(), 'office-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const old = process.env[key]
  process.env[key] = root
  t.after(() => {
    if (old === undefined) delete process.env[key]
    else process.env[key] = old
  })
  function write(name, body) {
    const file = join(root, name)
    fs.mkdirSync(dirname(file), { recursive: true })
    fs.writeFileSync(file, body)
    return file
  }
  return { write, scan: () => ADAPTERS.find((a) => a.vendor === vendor).scan(0) }
}

test('Claude handles sidecars, partial lines, tools and rotation', (t) => {
  const { write, scan } = fixture(t, 'CLAUDE_CONFIG_DIR', 'claude')
  const prefix = 'projects/shop/main/subagents/agent-a'
  write(prefix + '.meta.json', JSON.stringify({ description: 'Check prices' }))
  const tool = (name) =>
    line({
      type: 'assistant',
      message: { content: [{ type: 'tool_use', name, input: { file_path: 'src/server.js', command: 'npm test --hidden' } }] },
    })
  const file = write(prefix + '.jsonl', 'invalid\n' + tool('Edit') + tool('Bash').slice(0, -2))
  const [a] = scan()
  assert.equal(a.parentId, 'main')
  assert.equal(a.task, 'Check prices')
  assert.equal(a.now, 'Editing server.js')
  fs.appendFileSync(file, '}\n')
  assert.equal(scan()[0].now, 'Running a command: run the tests')
  assert.equal(scan()[0].stepCount, 2)
  fs.writeFileSync(file, tool('Glob'))
  assert.equal(scan()[0].now, 'Searching files')
  assert.equal(scan()[0].stepCount, 1)
  write(prefix + '.meta.json', JSON.stringify({ description: 'Check prices', finished: true }))
  assert.equal(scan()[0].status, 'done')
})

test('Codex keeps spawn metadata and reads the tail of a sparse rollout', (t) => {
  const { write, scan } = fixture(t, 'CODEX_HOME', 'codex')
  const file = write(
    'sessions/2025/01/02/rollout-a.jsonl',
    line({ type: 'session_meta', payload: { id: 'child', source: { subagent: { thread_spawn: { parent_thread_id: 'main' } } } } }),
  )
  fs.truncateSync(file, 105 * 1024 * 1024)
  fs.appendFileSync(
    file,
    '\n' +
      line({
        type: 'response_item',
        payload: {
          type: 'function_call',
          name: 'update_plan',
          arguments: JSON.stringify({ plan: [{ step: 'Test', status: 'in_progress' }] }),
        },
      }),
  )
  const [a] = scan()
  assert.equal(a.parentId, 'main')
  assert.equal(a.plan[0].status, 'active')
})

test('Antigravity planner and web tools', (t) => {
  const { write, scan } = fixture(t, 'ANTIGRAVITY_HOME', 'antigravity')
  write(
    'brain/a/.system_generated/logs/transcript.jsonl',
    line({ type: 'PLANNER_RESPONSE', created_at: timestamp, tool_calls: [{ name: 'read_url_content' }] }),
  )
  assert.equal(scan()[0].now, 'Reading the web')
})

test('Gemini chat formats', (t) => {
  const { write, scan } = fixture(t, 'GEMINI_CONFIG_DIR', 'gemini')
  const message = { timestamp, type: 'gemini', content: 'Ready' }
  write('tmp/shop/chats/session-a.json', JSON.stringify({ messages: [message] }))
  write('tmp/shop/chats/session-b.jsonl', line(message).trimEnd())
  assert.deepEqual(
    scan().map((a) => a.report),
    ['Ready', 'Ready'],
  )
})

test('OpenCode storage and read-only database', (t) => {
  const { write, scan } = fixture(t, 'OPENCODE_DATA_DIR', 'opencode')
  write('storage/session/project/a.json', JSON.stringify({ id: 'a', time: { updated: 42 } }))
  assert.equal(scan()[0].id, 'a')
  const file = write('opencode.db', '')
  const db = new DatabaseSync(file)
  db.exec(
    'CREATE TABLE session(id,time_updated); INSERT INTO session VALUES(\'b\',43); CREATE TABLE message(id,session_id,time_created,data); CREATE TABLE part(message_id,time_created,data); INSERT INTO message VALUES(\'m\',\'b\',42,\'{"role":"assistant"}\'); INSERT INTO part VALUES(\'m\',42,\'{"type":"text","text":"Reviewed"}\')',
  )
  db.close()
  const before = fs.readFileSync(file)
  assert.equal(scan()[0].now, 'Reviewed')
  assert.deepEqual(fs.readFileSync(file), before)
})

test('Claude backfills older tokens and deduplicates repeated ids across appends', async (t) => {
  const { write, scan } = fixture(t, 'CLAUDE_CONFIG_DIR', 'claude')
  const msg = (id) =>
    line({
      type: 'assistant',
      message: {
        id,
        model: 'small',
        usage: { input_tokens: 10, cache_creation_input_tokens: 2, cache_read_input_tokens: 5, output_tokens: 4 },
      },
    })
  const file = write('projects/shop/a.jsonl', line({ type: 'user' }) + msg('a') + 'x'.repeat(4200000) + '\n' + msg('b'))
  const end = Date.now() + 3000
  while (scan()[0].usagePending && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 10))
  fs.appendFileSync(file, msg('a') + msg('c'))
  const a = scan()[0]
  assert.deepEqual(a.usage, { input: 36, cached: 15, output: 12 })
  assert.deepEqual(a.usageDaily[new Date(timestamp).setHours(0, 0, 0, 0)].small, a.usage)
})

test('Codex cumulative tokens split by model with current quota', (t) => {
  const { write, scan } = fixture(t, 'CODEX_HOME', 'codex')
  const turn = (model, n) =>
    line({ type: 'turn_context', payload: { model } }) +
    line({
      type: 'event_msg',
      payload: {
        type: 'token_count',
        info: { total_token_usage: { input_tokens: n, cached_input_tokens: 3, output_tokens: 2 } },
        rate_limits: { primary: { window_minutes: 300, used_percent: n, resets_at: 1234 } },
      },
    })
  write('sessions/2025/01/02/rollout-a.jsonl', turn('a', 10) + turn('b', 15))
  const [a] = scan()
  assert.deepEqual(a.usage, { input: 12, cached: 3, output: 2 })
  assert.equal(Object.values(a.usageDaily)[0].b.input, 5)
  assert.deepEqual(a.limits, [{ vendor: 'codex', window: '5h', usedPercent: 15, resetsAt: 1234000, seenAt: Date.parse(timestamp) }])
})

test('Copilot journal metadata and project-local Aider headers', (t) => {
  const { write, scan } = fixture(t, 'COPILOT_HOME', 'copilot')
  const file = write('.aider.chat.history.md', '# aider chat started at 2025-02-03 12:30:12\n')
  const cwd = dirname(file)
  write(
    'session-state/a/events.jsonl',
    line({ type: 'session.start', data: { context: { cwd } } }) +
      line({ type: 'assistant.usage', data: { inputTokens: 11, cacheReadTokens: 5, outputTokens: 3 } }),
  )
  assert.deepEqual(scan()[0].usage, { input: 6, cached: 5, output: 3 })
  assert.equal(ADAPTERS.find((a) => a.vendor === 'aider').scan(0, [{ path: cwd }])[0].cwd, cwd)
})
