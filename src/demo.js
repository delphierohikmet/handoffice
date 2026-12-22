import { EventEmitter } from 'node:events'
import { unlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { identify } from './adapters/events.js'
import { check } from './errors.js'
import { bounds, replay } from './office.js'

const project = 'Paper Lantern'
const cwd = resolve('/demo/paper-lantern')
const story = [
  ['claude', 'Build the storefront', 'Sketch product cards', 'Connect the catalog', 'Review the mobile layout'],
  ['codex', 'Make checkout reliable', 'Validate cart quantities', 'Reserve inventory', 'Test duplicate payments'],
  ['antigravity', 'Prepare the shop for launch', 'Trace the order flow', 'Check receipt emails', 'Run the launch checklist'],
  ['claude', 'Polish the product gallery', 'Crop lantern photos', 'Add image captions', 'Verify keyboard navigation'],
  ['codex', 'Protect the last item in stock', 'Model two shoppers', 'Race the reservations', 'Verify one order wins'],
  ['antigravity', 'Audit accessibility', 'Check color contrast', 'Label checkout fields', 'Test screen reader order'],
]
const notes = [
  ['Store palette', 'Use warm ivory for the page and dark plum for text.'],
  ['Inventory', 'Hold a reservation for ten minutes while payment is pending.'],
  ['Product photos', 'Use square crops and describe each lantern when lit.'],
  ['Payment retries', 'Reuse the order ID on every retry to prevent duplicate charges.'],
  ['Receipts', 'Include the delivery estimate and a link to order tracking.'],
  ['Launch checks', 'Place a sandbox order and verify the confirmation email.'],
]
const actor = (name) => ({ kind: 'agent', name })
const idFor = (i) => 'paper-' + i
const roster = identify(
  story.map(([vendor, task], i) => ({
    id: idFor(i),
    vendor,
    task,
    project,
    parentId: i < 3 ? null : idFor(i - 3),
  })),
)

// Work that keeps changing hands while the demo is open.
const errands = [
  ['claude', 'codex', 'Finish the checkout form', 'The form and its styles.', 'Connect it to the payment test account.'],
  ['codex', 'antigravity', 'Check the receipt emails', 'Payments work with test cards.', 'Read every receipt on a small screen.'],
  [
    'antigravity',
    'claude',
    'Fix the gallery captions',
    'All pages checked with a screen reader.',
    'Rewrite the four captions that are unclear.',
  ],
]
const turn = 14000
const models = { claude: 'demo-large', codex: 'demo-code', antigravity: 'demo-fast' }

export class DemoOffice {
  /** Moves the handoffs forward: one is created every other turn and picked up a turn later. */
  advance(now) {
    const store = this.store
    if (!store) return
    this.began ??= now - turn / 2
    const due = Math.floor((now - this.began) / turn)
    if (due <= (this.turns ?? 0)) return
    this.turns = due
    if (this.open) {
      store.accept(this.open.id, actor(this.open.to))
      this.taken = this.open
      this.open = null
      return
    }
    if (this.taken) store.complete(this.taken.id, { result: 'Done and checked.' }, actor(this.taken.to))
    const n = (this.errand = ((this.errand ?? -1) + 1) % errands.length)
    const [from, to, title, done, next] = errands[n]
    this.open = store.create(
      {
        title,
        to,
        done,
        next,
        project,
        cwd,
        fromAgentId: idFor(roster.findIndex((a) => a.vendor === from && !a.parentId)),
        parentId: n ? this.taken.id : this.root,
        rules: n === 1 ? ['Do not send email to real customers.'] : [],
      },
      actor(from),
    )
    for (const old of store.list({ project }).slice(12)) if (old.id !== this.root) unlinkSync(store.path(old.id))
  }

  agents(now = Date.now()) {
    this.advance(now)
    return roster.map((agent, i) => {
      const elapsed = (((now + i * 13000) % 90000) + 90000) % 90000
      const startedAt = now - elapsed
      const phase = Math.floor(elapsed / 25000)
      const plan = story[i].slice(2).map((text, n) => ({
        text,
        status: n < phase ? 'done' : n === phase ? 'active' : 'pending',
      }))
      const steps = []
      for (let n = 0; n <= elapsed && n < 75000; n += 5000) {
        const text = [
          plan[Math.floor(n / 25000)].text,
          'Searching files',
          'Editing ' + ['store.css', 'cart.js', 'receipt.html', 'gallery.js', 'stock.test.js', 'checkout.html'][i],
          'Running a command: run the tests',
          'Checks passed',
        ][(n / 5000) % 5]
        steps.push({ at: startedAt + n, text, kind: n % 25000 === 20000 ? 'say' : 'tool' })
      }
      const report = phase === 3 ? plan[2].text + ': done.' : ''
      if (report) steps.push({ at: startedAt + 75000, text: report, kind: 'say' })
      return {
        ...agent,
        cwd,
        model: models[agent.vendor],
        usage: { input: 18000 + i * 5200 + elapsed, cached: 240000 + i * 61000, output: 5200 + i * 900 + Math.floor(elapsed / 9) },
        startedAt,
        steps,
        plan,
        report,
        lastAt: steps.at(-1).at,
        now: steps.at(-1).text,
        status: report ? (agent.parentId ? 'done' : 'waiting') : 'working',
      }
    })
  }

  folders() {
    return [{ path: cwd, name: project }]
  }

  seed(handoffs, memory) {
    const human = { kind: 'human', name: 'Shop owner' }
    if (!handoffs.list({ project }).length) {
      let parentId = null
      for (let i = 0; i < 3; i++) {
        const [vendor, title, next] = story[i]
        const card = handoffs.create(
          {
            title,
            project,
            cwd,
            parentId,
            to: vendor,
            next,
            fromAgentId: i ? idFor(i - 1) : null,
            done: i ? story[i - 1][1] + ': done.' : 'Approved the lantern collection.',
            rules: i ? [] : ['Never run migrations against the production database.', 'Keep the gallery hidden.'],
          },
          i ? actor(story[i - 1][0]) : human,
        )
        if (!i) handoffs.releaseRule(card.id, card.rules[1].id, 'The photos are approved.', human)
        if (i < 2) {
          handoffs.accept(card.id, actor(vendor))
          handoffs.complete(card.id, { result: i ? 'Checkout tests passed.' : 'Catalog is ready.' }, actor(vendor))
        }
        parentId = card.id
        this.root ??= card.id
      }
    }
    const existing = new Set(memory.list({ project }).map((n) => n.title))
    for (const [title, body] of notes) if (!existing.has(title)) memory.add({ title, body, project, tags: ['shop'] }, human)
    this.store = handoffs
  }

  /** Made-up but steady numbers, so the usage page has something to show. No prices: the demo does not invent money. */
  usage(from, to) {
    const row = (key) => ({ key, usage: { input: 0, cached: 0, output: 0 }, activeMs: 0, sessions: 0, costUsd: null, costPartial: false })
    const total = row('total')
    const groups = { byVendor: new Map(), byProject: new Map(), byModel: new Map(), byDay: new Map() }
    for (const day = new Date(new Date(from).setHours(0, 0, 0, 0)); +day < to; day.setDate(day.getDate() + 1)) {
      const date = [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((n) => String(n).padStart(2, '0')).join('-')
      const pace = 0.5 + ((day.getDate() * 7) % 10) / 12
      for (const [i, vendor] of ['claude', 'codex', 'antigravity'].entries()) {
        const keys = { byVendor: vendor, byProject: project, byModel: models[vendor], byDay: date }
        const rows = Object.entries(keys).map(([g, k]) => groups[g].get(k) ?? groups[g].set(k, row(k)).get(k))
        for (const r of [total, ...rows]) {
          r.usage.input += Math.round(pace * (210000 - i * 48000))
          r.usage.cached += Math.round(pace * (1900000 - i * 420000))
          r.usage.output += Math.round(pace * (61000 - i * 13000))
          r.activeMs += Math.round(pace * (3 - i * 0.6) * 3600000)
          r.sessions += 2
        }
      }
    }
    return { from, to, total, ...Object.fromEntries(Object.entries(groups).map(([k, m]) => [k, [...m.values()]])), limits: this.limits() }
  }

  limits() {
    const now = Date.now()
    return [
      { vendor: 'claude', window: '5h', usedPercent: 42, resetsAt: now + 2.4 * 3600000, seenAt: now },
      { vendor: 'codex', window: '5h', usedPercent: 88, resetsAt: now + 0.7 * 3600000, seenAt: now },
      { vendor: 'codex', window: 'weekly', usedPercent: 63, resetsAt: now + 3 * 86400000, seenAt: now },
    ]
  }

  day(date, handoffs = this.store?.list({ project }) || []) {
    const range = bounds(date)
    const time = (minutes) => new Date(range.from).setMinutes(minutes)
    const agents = roster.map((agent, i) => {
      const spans = Array.from({ length: 9 }, (_, n) => {
        const start = 480 + i * 8 + n * 57 + (n >= 4 ? 45 : 0)
        return { from: time(start), to: time(start + 24 + ((i * 7 + n * 5) % 29)) }
      })
      return { ...agent, spans, steps: 218 + i * 37, outcome: i < 3 ? 'waiting' : 'done' }
    })
    const cards = handoffs
      .slice()
      .sort((a, b) => a.createdAt - b.createdAt || Number(!!a.parentId) - Number(!!b.parentId))
      .map((h, i) => {
        const createdAt = time(510 + Math.floor((500 * i) / Math.max(1, handoffs.length)))
        return {
          ...h,
          createdAt,
          acceptedAt: h.acceptedAt ? createdAt + 60000 : null,
          completedAt: h.completedAt ? createdAt + 7200000 : null,
        }
      })
    return replay(range, agents, cards)
  }
}

const file = (path, status, lines) => ({
  path,
  status,
  binary: false,
  added: lines.filter((l) => l[0] === '+').length,
  removed: lines.filter((l) => l[0] === '-').length,
  patch: [
    `diff --git a/${path} b/${path}`,
    status === 'added' ? '--- /dev/null' : `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -${status === 'added' ? '0,0' : `12,${lines.filter((l) => l[0] !== '+').length}`} +${status === 'added' ? 1 : 12},${lines.filter((l) => l[0] !== '-').length} @@`,
    ...lines,
    '',
  ].join('\n'),
})
const diffs = {
  stock: [
    file('src/stock.js', 'modified', [
      ' export async function reserve(db, sku, order) {',
      "-  const item = await db.get('stock', sku)",
      '-  if (item.left < 1) return false',
      "-  await db.set('stock', sku, { left: item.left - 1 })",
      '-  return true',
      '+  // One statement, so two shoppers cannot both take the last lantern.',
      '+  const taken = await db.run(',
      "+    'UPDATE stock SET left = left - 1 WHERE sku = ? AND left > 0',",
      '+    sku,',
      '+  )',
      '+  return taken.changes === 1',
      ' }',
    ]),
    file('test/stock.test.js', 'added', [
      "+test('two shoppers, one lantern', async () => {",
      '+  const db = await shop({ moon: 1 })',
      "+  const won = await Promise.all([reserve(db, 'moon', 'a'), reserve(db, 'moon', 'b')])",
      '+  assert.deepEqual(won.sort(), [false, true])',
      '+})',
    ]),
  ],
  captions: [
    file('src/gallery.html', 'modified', [
      ' <figure>',
      '-  <img src="moon.webp" alt="image1">',
      '+  <img src="moon.webp" alt="Round paper lantern, lit from inside, on a dark table">',
      ' </figure>',
    ]),
  ],
}

/** The task board of the demo. A person can click through it; nothing here starts a program. */
export class DemoEngine extends EventEmitter {
  constructor({ tasks, schedules, questions }) {
    super()
    Object.assign(this, { tasks, schedules, questions, diffs: new Map() })
  }
  start() {
    if (this.tasks.list().length) return
    const owner = { role: 'owner', name: 'you' }
    const minute = 60000
    const now = Date.now()
    const add = (input, state = {}) => {
      const t = this.tasks.create({ cwd, project, prompt: input.title, ...input }, owner, now - (state.age ?? 60) * minute)
      const { age, diff, ...rest } = state
      if (diff) {
        this.diffs.set(t.id, diff)
        rest.changes = diff.reduce((c, f) => ({ files: c.files + 1, added: c.added + f.added, removed: c.removed + f.removed }), {
          files: 0,
          added: 0,
          removed: 0,
        })
      }
      return this.tasks.save({ ...t, activeVendor: state.status && state.status !== 'queued' ? t.vendor : null, ...rest })
    }
    const said = (from, text, ago) => ({
      id: 'm_' + ago,
      at: now - ago * minute,
      from,
      by: from === 'human' ? 'you' : from,
      text,
      state: 'sent',
    })
    const rule = 'Never run migrations against the production database.'
    const review = add(
      {
        title: 'Stop two shoppers buying the last lantern',
        prompt: 'When two people pay at the same moment, both can get the last item in stock. Fix it and add a test.',
        vendor: 'codex',
        check: 'npm test',
        rules: [rule],
        fallback: ['claude'],
      },
      {
        status: 'review',
        age: 48,
        startedAt: now - 46 * minute,
        diff: diffs.stock,
        checkRun: { ok: true, code: 0, output: '# tests 41\n# pass 41\n# fail 0', at: now - 6 * minute },
        thread: [
          said('codex', 'The stock is read and written in two steps. I will make it one statement and test two orders at once.', 31),
          said('human', 'Good. Keep the function name as it is.', 28),
          said('codex', 'Done. One order wins, the other sees "sold out". All 41 tests pass.', 7),
        ],
        result: 'One order wins, the other sees "sold out". All 41 tests pass.',
      },
    )
    add(
      {
        title: 'Describe the gallery photos',
        prompt: 'Write alt texts that say what is in each photo.',
        vendor: 'claude',
        protect: ['src/checkout/**'],
      },
      {
        status: 'running',
        age: 12,
        startedAt: now - 9 * minute,
        diff: diffs.captions,
        thread: [said('claude', 'Four photos have no useful text. Starting with the lanterns.', 8)],
      },
    )
    const asking = add(
      {
        title: 'Clean up old test orders',
        prompt: 'Remove the orders we made while testing the checkout.',
        vendor: 'antigravity',
        rules: [rule],
      },
      { status: 'asking', age: 25, startedAt: now - 22 * minute },
    )
    this.questions.create(
      {
        taskId: asking.id,
        vendor: 'antigravity',
        cwd,
        project,
        text: 'Two orders from last week look like tests but were paid. Delete them as well?',
        options: ['Keep them', 'Delete them', 'Show me first'],
      },
      now - 5 * minute,
    )
    add({ title: 'Read every receipt on a small screen', vendor: 'antigravity', after: [review.id] }, { status: 'queued', age: 40 })
    add({ title: 'Make the product pages load faster', vendor: 'claude' })
    add(
      { title: 'Add the winter collection', vendor: 'codex' },
      { status: 'done', age: 200, startedAt: now - 195 * minute, endedAt: now - 170 * minute },
    )
    this.schedules.saveSchedule(
      {
        title: 'Check for broken links',
        repeat: { kind: 'daily', time: '09:00' },
        template: {
          title: 'Check for broken links',
          prompt: 'Follow every link in the shop and report the broken ones.',
          cwd,
          vendor: 'antigravity',
        },
      },
      owner,
      now,
    )
  }
  refuse() {
    check(false, 'The demo does not run real agents.', 409)
  }
  create(input, user) {
    check(!input.queue, 'The demo does not run real agents.', 409)
    return this.tasks.create(input, user)
  }
  update(id, patch, user) {
    return this.tasks.update(id, patch, user)
  }
  move(id, from, status, reason = '') {
    const t = this.tasks.get(id)
    check(from.includes(t.status), 'Task is ' + t.status, 409)
    return this.tasks.save({ ...t, status, reason, updatedAt: Date.now(), endedAt: Date.now() })
  }
  approve(id) {
    return this.move(id, ['review'], 'done')
  }
  cancel(id) {
    return this.move(id, ['backlog', 'queued', 'running', 'asking', 'review'], 'cancelled')
  }
  rejectChanges(id, { reason, again }) {
    if (again) this.refuse()
    return this.move(id, ['review'], 'cancelled', reason)
  }
  answer(id, { text }, user) {
    const q = this.questions.answer(id, text, user)
    const t = this.tasks.get(q.taskId)
    const message = { id: q.id, at: Date.now(), from: 'human', by: user.name, text, state: 'sent' }
    this.tasks.save({ ...t, status: 'running', thread: [...t.thread, message] })
    return q
  }
  diff(id) {
    this.tasks.get(id)
    return { files: this.diffs.get(id) ?? [], truncated: false, base: null }
  }
  changes() {
    return { files: diffs.captions, truncated: false, base: null }
  }
  remove(id) {
    return this.tasks.remove(id)
  }
  saveSchedule(input, user) {
    return this.schedules.saveSchedule(input, user)
  }
  removeSchedule(id) {
    return this.schedules.remove(id)
  }
  close() {}
}
for (const method of ['queue', 'retry', 'undo', 'say', 'runSchedule']) DemoEngine.prototype[method] = DemoEngine.prototype.refuse
