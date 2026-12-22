import { unlinkSync } from 'node:fs'
import { identify } from './adapters/events.js'
import { bounds, replay } from './office.js'

const project = 'Paper Lantern'
const cwd = '/demo/paper-lantern'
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
        model: '',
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
