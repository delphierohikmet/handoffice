import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { along, length, plan, pods, route, seated } from '../web/scene/layout.js'
import { busyTimes, cast, duration, momentAt, stateAt } from '../web/replay.js'
import { SERVER_MESSAGES, t, tn, tError, setLanguage, onLanguage, formatCurrency } from '../web/ui/i18n.js'
import { setBase, getBase, getState, getSettings, listPeople, createTask } from '../web/ui/api.js'
import { parseUnifiedDiff } from '../web/ui/diff.js'
import { bucketTasks, taskStatusSentence } from '../web/ui/tasks.js'
import { collectNeedsYou } from '../web/ui/needs.js'
import { formatCostLabel } from '../web/ui/usage.js'
import { isOwner, canWrite, isLocalOwner, vendorLabel, vendorColorClass } from '../web/ui/dom.js'

const webRoot = fileURLToPath(new URL('../web', import.meta.url))

const agent = (id, extra = {}) => ({
  id,
  vendor: 'claude',
  name: id,
  parentId: null,
  status: 'working',
  project: 'p',
  lastAt: 1,
  spans: [],
  steps: 1,
  ...extra,
})

test('sub-agents sit with their main session', () => {
  const list = pods([agent('kid', { parentId: 'main' }), agent('main'), agent('orphan', { parentId: 'gone' })])
  assert.deepEqual(
    list.map((p) => p.map((a) => a.id)),
    [['main', 'kid'], ['orphan']],
  )
})

test('a parent loop in the data does not hang the layout', () => {
  assert.equal(pods([agent('a', { parentId: 'b' }), agent('b', { parentId: 'a' })]).flat().length, 2)
})

test('everyone gets their own desk inside the room', () => {
  const people = Array.from({ length: 18 }, (_, i) => agent(`a${i}`, { parentId: i % 4 ? `a${i - (i % 4)}` : null }))
  const p = plan(people),
    spots = [...p.desks.values()]
  assert.equal(spots.length, 18)
  assert.equal(new Set(spots.map((s) => `${s.x},${s.y}`)).size, 18)
  for (const s of spots) assert.ok(s.x > 0.9 && s.x < p.w - 0.9 && s.y > 0.9 && s.y < p.h - 0.9)
})

test('an empty office still has a room', () => {
  const p = plan([])
  assert.ok(p.w > 5 && p.h > 4 && p.desks.size === 0)
})

test('active people keep their seats when the office is full', () => {
  const people = [...Array.from({ length: 30 }, (_, i) => agent(`old${i}`, { status: 'done' })), agent('busy')]
  const ids = seated(people).map((a) => a.id)
  assert.equal(ids.length, 18)
  assert.ok(ids.includes('busy'))
})

test('people go home two hours after their last work, but the office is never empty', () => {
  const now = 1e9,
    old = agent('old', { status: 'done', lastAt: now - 3 * 3600000 })
  assert.deepEqual(
    seated([old, agent('new', { status: 'done', lastAt: now })], { now }).map((a) => a.id),
    ['new'],
  )
  assert.deepEqual(
    seated([old], { now }).map((a) => a.id),
    ['old'],
  )
})

test('a walk starts and ends at the right desks', () => {
  const path = route({ x: 2, y: 2 }, { x: 8, y: 5 }),
    end = along(path, length(path))
  assert.deepEqual([along(path, 0).x, along(path, 0).y], [2, 1.65])
  assert.ok(Math.abs(end.x - 9.2) < 1e-9 && Math.abs(end.y - 5.45) < 1e-9)
})

test('replay skips idle time', () => {
  const day = {
    from: 0,
    to: 86400000,
    handoffs: [],
    agents: [
      agent('a', {
        spans: [
          { from: 1000000, to: 2000000 },
          { from: 50000000, to: 51000000 },
        ],
      }),
    ],
  }
  const busy = busyTimes(day)
  assert.equal(busy.length, 2)
  assert.equal(momentAt(busy, 0), 1000000)
  assert.equal(momentAt(busy, 0.75), 50500000)
  assert.equal(momentAt(busy, 1), 51000000)
})

test('hidden names never reach the film', () => {
  const day = {
    from: 0,
    to: 100,
    agents: [agent('a', { project: 'SECRET', task: 'SECRET', spans: [{ from: 0, to: 50 }] })],
    handoffs: [{ id: 'h', from: 'claude', to: 'codex', title: 'SECRET', createdAt: 1, rules: [] }],
  }
  const s = stateAt(day, day.agents, 10, true)
  assert.ok(![s.agents[0].project, s.agents[0].now, s.handoffs[0].title].includes('SECRET'))
  assert.equal(stateAt(day, day.agents, 10, false).handoffs[0].title, 'SECRET')
})

test('the cast keeps sub-agents together with their main session', () => {
  const people = [agent('main', { steps: 0 }), agent('kid', { parentId: 'main', steps: 99 }), agent('x', { steps: 5 })]
  assert.deepEqual(
    cast(people, 2).map((a) => a.id),
    ['main', 'kid'],
  )
})

test('durations read naturally', () => {
  assert.equal(duration(59 * 60000), '59 min')
  assert.equal(duration(120 * 60000), '2 h')
  assert.equal(duration(125 * 60000), '2 h 5 min')
})

function unescapeJsString(raw, quote) {
  return raw.replace(new RegExp(`\\\\${quote}`, 'g'), quote).replace(/\\\\/g, '\\')
}

function collectTranslationKeys() {
  const keys = new Set(SERVER_MESSAGES)
  const files = [
    join(webRoot, 'app.js'),
    join(webRoot, 'replay.js'),
    join(webRoot, 'scene', 'scene.js'),
    ...readdirSync(join(webRoot, 'ui'))
      .filter((f) => f.endsWith('.js'))
      .map((f) => join(webRoot, 'ui', f)),
  ]

  const tCall = /\b(?:t|say)\(\s*(['"])((?:\\.|(?!\1).)*)\1/g
  const tnCall = /\btn\(\s*(['"])((?:\\.|(?!\1).)*)\1\s*,\s*(['"])((?:\\.|(?!\3).)*)\3/g

  for (const file of files) {
    const src = readFileSync(file, 'utf8')
    let match
    while ((match = tCall.exec(src))) keys.add(unescapeJsString(match[2], match[1]))
    while ((match = tnCall.exec(src))) {
      keys.add(unescapeJsString(match[2], match[1]))
      keys.add(unescapeJsString(match[4], match[3]))
    }
  }

  const html = readFileSync(join(webRoot, 'index.html'), 'utf8')
  const attrRe = /data-i18n(?:-(?:aria|title|placeholder))?="([^"]+)"/g
  let attr
  while ((attr = attrRe.exec(html))) keys.add(attr[1])
  return keys
}

function placeholders(str) {
  return [...String(str).matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).sort()
}

test('Turkish translation covers every key with no unused keys and matching placeholders', () => {
  const index = JSON.parse(readFileSync(join(webRoot, 'lang', 'index.json'), 'utf8'))
  assert.ok(Array.isArray(index) && index.some((l) => l.code === 'en') && index.some((l) => l.code === 'tr'))

  const tr = JSON.parse(readFileSync(join(webRoot, 'lang', 'tr.json'), 'utf8'))
  const used = collectTranslationKeys()

  const missing = [...used].filter((k) => !Object.hasOwn(tr, k)).sort()
  const unused = Object.keys(tr)
    .filter((k) => !used.has(k))
    .sort()
  assert.deepEqual(missing, [], `Missing keys in tr.json: ${missing.join(', ')}`)
  assert.deepEqual(unused, [], `Unused keys in tr.json: ${unused.join(', ')}`)

  for (const [en, translated] of Object.entries(tr)) {
    assert.deepEqual(placeholders(translated), placeholders(en), `Placeholder mismatch for "${en}"`)
  }
})

test('i18n switches languages, interpolates, pluralizes, and translates known server errors only', async () => {
  const tr = JSON.parse(readFileSync(join(webRoot, 'lang', 'tr.json'), 'utf8'))
  const seen = []
  const off = onLanguage((lang) => seen.push(lang))
  try {
    await setLanguage('tr', { persist: false, dict: tr })
    assert.equal(t('Handoffs'), 'Devirler')
    assert.equal(t('{agent} is working, {time}', { agent: 'Codex', time: '4 dk' }), 'Codex çalışıyor, 4 dk')
    assert.equal(tn('{n} warning', '{n} warnings', 1), '1 uyarı')
    assert.equal(tn('{n} warning', '{n} warnings', 3), '3 uyarı')
    assert.equal(tError('The demo does not run real agents.'), 'Demo gerçek ajan çalıştırmaz.')
    assert.equal(tError('Custom branch mismatch on feature/x'), 'Custom branch mismatch on feature/x')
    assert.equal(seen.at(-1), 'tr')
  } finally {
    off()
    await setLanguage('en', { persist: false, dict: {} })
  }
})

test('api base prefix applies only to forwardable endpoints and preserves 409 error text', async () => {
  const calls = []
  const prevFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    calls.push({ url, method: init.method })
    if (String(url).includes('/api/tasks')) {
      return new Response(JSON.stringify({ error: 'Switch to branch main first.' }), {
        status: 409,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }
  try {
    setBase('/api/computers/c_abc/')
    assert.equal(getBase(), '/api/computers/c_abc')
    await getState()
    await getSettings()
    await listPeople()
    assert.deepEqual(
      calls.map((c) => c.url),
      ['/api/computers/c_abc/api/state', '/api/settings', '/api/people'],
    )
    await assert.rejects(
      () => createTask({ title: 'x' }),
      (err) => err.status === 409 && err.message === 'Switch to branch main first.',
    )
  } finally {
    setBase('')
    globalThis.fetch = prevFetch
  }
})

test('parseUnifiedDiff tracks line numbers and signs safely', () => {
  const patch = ['@@ -10,2 +10,3 @@', ' keep', '-old line', '+new line', '+added'].join('\n')
  const lines = parseUnifiedDiff(patch)
  assert.equal(lines[0].type, 'hunk')
  assert.deepEqual(
    lines.slice(1).map((l) => [l.type, l.oldNum, l.newNum, l.sign]),
    [
      ['ctx', 10, 10, ' '],
      ['del', 11, null, '-'],
      ['add', null, 11, '+'],
      ['add', null, 12, '+'],
    ],
  )
  assert.deepEqual(parseUnifiedDiff(''), [])
})

test('bucketTasks, collectNeedsYou, roles, cost formatting, and plugin vendor fallback', () => {
  const buckets = bucketTasks([
    { id: '1', status: 'backlog' },
    { id: '2', status: 'queued' },
    { id: '3', status: 'limited' },
    { id: '4', status: 'running' },
    { id: '5', status: 'checking' },
    { id: '6', status: 'asking' },
    { id: '7', status: 'review' },
    { id: '8', status: 'failed' },
    { id: '9', status: 'done' },
    { id: '10', status: 'cancelled' },
  ])
  assert.deepEqual(
    {
      backlog: buckets.backlog.length,
      queue: buckets.queue.length,
      working: buckets.working.length,
      needs: buckets.needs.length,
      done: buckets.done.length,
    },
    { backlog: 1, queue: 2, working: 2, needs: 3, done: 2 },
  )

  const needs = collectNeedsYou({
    questions: [{ id: 'q1', taskId: 't1', status: 'open' }],
    tasks: [
      { id: 't1', status: 'asking' },
      { id: 't2', status: 'asking' },
      { id: 't3', status: 'review' },
      { id: 't4', status: 'failed' },
    ],
  })
  assert.equal(needs.total, 4)
  assert.equal(needs.askingTasks.length, 1)

  assert.equal(taskStatusSentence({ status: 'asking' }, {}), 'Waiting for your answer')
  assert.equal(formatCurrency(null), null)
  assert.equal(formatCostLabel(null).text, 'No price set')
  assert.equal(formatCostLabel(null).missing, true)

  assert.equal(isOwner({ me: { role: 'owner', local: true } }), true)
  assert.equal(canWrite({ me: { role: 'member' } }), true)
  assert.equal(isOwner({ me: { role: 'member' } }), false)
  assert.equal(canWrite({ me: { role: 'viewer' } }), false)
  assert.equal(isLocalOwner({ me: { role: 'owner', local: false } }), false)

  assert.equal(vendorLabel('cursor'), 'Cursor')
  assert.equal(vendorLabel('copilot'), 'Copilot CLI')
  assert.equal(vendorLabel('aider'), 'Aider')
  assert.equal(vendorLabel('my-plugin'), 'my-plugin')
  assert.equal(vendorColorClass('my-plugin'), 'vendor-any')
})

test('web UI never uses innerHTML', () => {
  const files = [
    join(webRoot, 'app.js'),
    ...readdirSync(join(webRoot, 'ui'))
      .filter((f) => f.endsWith('.js'))
      .map((f) => join(webRoot, 'ui', f)),
  ]
  for (const file of files) {
    const src = readFileSync(file, 'utf8')
    assert.ok(!/\.innerHTML\s*=/.test(src), `innerHTML found in ${file}`)
  }
})
