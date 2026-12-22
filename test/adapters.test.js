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
