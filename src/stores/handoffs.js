import { createHash } from 'node:crypto'
import { Documents, newId, writeDoc } from './files.js'
import { check, required, optional, strings, vendors } from '../errors.js'
import { basename, resolve } from 'node:path'
const hash = (text) => createHash('sha256').update(text).digest('hex')
const active = (h) => ['open', 'accepted'].includes(h.status)
const folder = (p) => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p))
function rule(text, actor, origin) {
  return {
    id: newId('r'),
    text,
    addedBy: actor.name,
    addedAt: Date.now(),
    origin,
    sha256: hash(required(text)),
    released: null,
  }
}
function brief(h) {
  return [
    'RULES (carried word for word; only a human can lift them)',
    ...h.rules.filter((r) => !r.released).map((r, i) => i + 1 + '. ' + r.text + (r.tampered ? ' [WARNING: altered on disk]' : '')),
    'Task: ' + h.title,
    'Done: ' + h.done,
    'Next: ' + h.next,
    'Decisions:',
    ...h.decisions,
    'Files:',
    ...h.files,
    `If you have the Handoffice tools, finish with complete_handoff (id ${h.id}) or hand on with create_handoff (parentId ${h.id}). If not, end with a short report.`,
  ].join('\n')
}
const RECENT = 12 * 3600000
/** @typedef {{kind: 'human'|'agent', name: string}} Actor */
export class HandoffStore extends Documents {
  constructor(home) {
    super(home, 'handoffs', 'h')
  }
  decode(h) {
    check(Array.isArray(h.rules) && typeof h.title === 'string', 'Damaged handoff file', 409)
    for (const r of h.rules) {
      delete r.tampered
      if (hash(r.text) !== r.sha256) r.tampered = true
    }
    return h
  }
  save(h) {
    writeDoc(this.path(h.id), h, brief(h))
    return h
  }
  list({ project, status, to } = {}) {
    return this.all()
      .filter((h) => (!project || project === h.project) && (!status || status === h.status) && (!to || to === h.to))
      .sort((a, b) => b.createdAt - a.createdAt)
  }
  brief(id) {
    return brief(this.get(id))
  }
  /** The handoff this agent is working on in a folder, or just finished there. */
  current(name, cwd) {
    const mine = this.list().filter((h) => h.acceptedBy === name && h.cwd && folder(h.cwd) === folder(cwd))
    const newest = (key, status) => mine.filter((h) => h.status === status).sort((a, b) => b[key] - a[key])[0]
    const done = newest('completedAt', 'done')
    return newest('acceptedAt', 'accepted') ?? (done && Date.now() - done.completedAt < RECENT ? done : undefined)
  }
  /** @param {object} input @param {Actor} actor */
  create(input, actor) {
    return this.write(() => {
      const { title, to = 'any', cwd = '', project = basename(optional(cwd)), fromAgentId = null } = input
      check(vendors.includes(to) || to === 'any', 'Unknown recipient')
      // An agent that names no parent, or the wrong one, still passes on the rules it is working under.
      const current = actor.kind === 'agent' && cwd ? this.current(actor.name, cwd) : undefined
      const parentId = input.parentId ?? current?.id
      const sources = [parentId == null ? undefined : this.get(parentId), current].filter(Boolean)
      const inherited = [...new Map(sources.flatMap((h) => h.rules.filter((r) => !r.released)).map((r) => [r.id, r])).values()]
      const carried = new Set(inherited.map((r) => r.text))
      const id = newId('h')
      return this.save({
        id,
        title: required(title),
        to,
        cwd,
        project: optional(project),
        fromAgentId: fromAgentId === null ? null : required(fromAgentId),
        from: actor.kind === 'human' ? 'human' : actor.name,
        parentId: parentId ?? null,
        rulesFrom: current && current.id !== parentId ? current.id : null,
        status: 'open',
        createdAt: Date.now(),
        acceptedAt: null,
        acceptedBy: null,
        completedAt: null,
        done: optional(input.done),
        next: optional(input.next),
        decisions: strings(input.decisions),
        files: strings(input.files),
        rules: [
          ...inherited,
          ...strings(input.rules)
            .filter((t) => !carried.has(t))
            .map((t) => rule(t, actor, id)),
        ],
        result: '',
      })
    })
  }
  change(id, fn) {
    return this.write(() => {
      const h = this.get(id)
      check(active(h), 'Handoff already closed', 409)
      fn(h)
      return this.save(h)
    })
  }
  accept(id, actor) {
    return this.change(id, (h) => {
      check(h.status === 'open' || h.acceptedBy === actor.name, 'Already accepted', 409)
      if (h.status === 'open') Object.assign(h, { status: 'accepted', acceptedAt: Date.now(), acceptedBy: actor.name })
    })
  }
  /** Put a handoff back on the desk when the run that took it did not finish. */
  reopen(id) {
    return this.change(id, (h) => Object.assign(h, { status: 'open', acceptedAt: null, acceptedBy: null }))
  }
  complete(id, { result }) {
    return this.change(id, (h) => Object.assign(h, { status: 'done', completedAt: Date.now(), result: optional(result) }))
  }
  decline(id, { reason }) {
    return this.change(id, (h) => Object.assign(h, { status: 'declined', completedAt: Date.now(), result: optional(reason) }))
  }
  addRule(id, text, actor) {
    return this.change(id, (h) => h.rules.push(rule(text, actor, id)))
  }
  releaseRule(id, rid, reason, actor) {
    check(actor?.kind === 'human', 'Human required', 403)
    return this.write(() => {
      const root = this.get(id),
        r = root.rules.find((r) => r.id === rid)
      check(r, 'Rule not found', 404)
      const released = r.released ?? { at: Date.now(), by: actor.name, reason: required(reason) }
      const all = this.list(),
        desc = new Set([id])
      let size
      do {
        size = desc.size
        for (const h of all) if (desc.has(h.parentId) || desc.has(h.rulesFrom)) desc.add(h.id)
      } while (size !== desc.size)
      for (const h of all)
        if (h.id !== id && desc.has(h.id) && active(h)) {
          const copy = h.rules.find((x) => x.id === rid && !x.released)
          if (copy) {
            copy.released = released
            this.save(h)
          }
        }
      r.released = released
      return this.save(root)
    })
  }
}
