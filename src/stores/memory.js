import { DatabaseSync } from 'node:sqlite'
import { unlinkSync, lstatSync } from 'node:fs'
import { Documents, newId, writeDoc } from './files.js'
import { required, optional, strings, check } from '../errors.js'

function words(text) {
  return (
    text
      .normalize('NFKC')
      .toLowerCase()
      .replaceAll('\u0131', 'i')
      .replaceAll('ß', 'ss')
      .replaceAll('ς', 'σ')
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .normalize('NFC')
      .match(/[\p{L}\p{N}]+/gu) ?? []
  )
}
// Encode tokens before building MATCH expressions so punctuation and operators cannot enter FTS.
const token = (w) => 'w' + Buffer.from(w).toString('hex')
function grams(w) {
  const chars = Array.from(w)
  return chars.length === 1 ? [token(w)] : chars.slice(1).map((c, i) => token(chars[i] + c))
}
function fields(text) {
  const list = words(text)
  return [list.map(token).join(' '), list.flatMap((w) => [...grams(w), ...Array.from(w, token)]).join(' ')]
}
export class MemoryStore extends Documents {
  constructor(home) {
    super(home, 'memory', 'm')
    this.db = new DatabaseSync(':memory:')
    this.db.exec('CREATE VIRTUAL TABLE notes USING fts5(id UNINDEXED,title,tg,body,bg)')
    this.cache = new Map()
  }
  decode(meta, body) {
    return { ...meta, body }
  }
  save({ body, ...meta }) {
    writeDoc(this.path(meta.id), meta, body)
    return { ...meta, body }
  }
  add(input, actor) {
    return this.write(() => {
      const now = Date.now()
      return this.save({
        id: newId('m'),
        title: required(input.title),
        body: optional(input.body),
        tags: strings(input.tags),
        project: optional(input.project),
        author: actor.name,
        createdAt: now,
        updatedAt: now,
      })
    })
  }
  update(id, patch) {
    return this.write(() => {
      const n = this.get(id)
      for (const [k, validate] of Object.entries({
        title: required,
        body: optional,
        tags: strings,
        project: optional,
      }))
        if (Object.hasOwn(patch, k)) n[k] = validate(patch[k])
      n.updatedAt = Math.max(Date.now(), n.updatedAt + 1)
      return this.save(n)
    })
  }
  remove(id) {
    return this.write(() => {
      const n = this.get(id)
      unlinkSync(this.path(id))
      return n
    })
  }
  refresh() {
    const ids = new Set(this.ids())
    for (const id of this.cache.keys())
      if (!ids.has(id)) {
        this.db.prepare('DELETE FROM notes WHERE id=?').run(id)
        this.cache.delete(id)
      }
    for (const id of ids) {
      const stat = lstatSync(this.path(id), { bigint: true, throwIfNoEntry: false })
      if (!stat?.isFile()) {
        this.cache.delete(id)
        continue
      }
      const stamp = [stat.mtimeNs, stat.ctimeNs, stat.size, stat.ino].join('/')
      if (this.cache.get(id)?.stamp === stamp) continue
      let note
      try {
        note = this.get(id)
        fields([note.title, note.body, ...note.tags].join(' '))
      } catch {
        continue
      }
      this.db.prepare('DELETE FROM notes WHERE id=?').run(id)
      this.db
        .prepare('INSERT INTO notes VALUES(?,?,?,?,?)')
        .run(id, ...fields(note.title), ...fields([note.body, ...note.tags, note.project].join(' ')))
      this.cache.set(id, { stamp, note })
    }
  }
  count() {
    this.refresh()
    return this.cache.size
  }
  list({ project } = {}) {
    this.refresh()
    return Array.from(this.cache.values(), (e) => structuredClone(e.note))
      .filter((n) => !project || project === n.project)
      .sort((a, b) => b.updatedAt - a.updatedAt)
  }
  search(q = '', { project, limit = 100 } = {}) {
    check(Number.isSafeInteger(limit) && limit >= 0 && optional(q).length <= 2048, 'Invalid search')
    const notes = this.list({ project }),
      terms = [...new Set(words(q))]
    if (!terms.length) return q.trim() ? [] : notes.slice(0, limit)
    const query = this.db.prepare('SELECT id FROM notes WHERE notes MATCH ?')
    const scores = new Map(notes.map((n) => [n.id, 0]))
    for (const w of terms) {
      const t = token(w),
        g = '"' + grams(w).join(' ') + '"',
        hits = new Map()
      for (const [i, expr] of [
        'bg:(' + g + ')',
        'tg:(' + g + ')',
        'body:' + t + '*',
        'title:' + t + '*',
        'body:' + t,
        'title:' + t,
      ].entries()) {
        for (const { id } of query.all(expr)) hits.set(id, i + 1)
      }
      for (const [id, score] of scores)
        if (hits.has(id)) scores.set(id, score + hits.get(id))
        else scores.delete(id)
    }
    return notes
      .filter((n) => scores.has(n.id))
      .sort((a, b) => scores.get(b.id) - scores.get(a.id))
      .slice(0, limit)
  }
}
