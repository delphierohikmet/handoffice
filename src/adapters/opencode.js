import fs from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { createRequire } from 'node:module'
import { base, feed, parse, record, stamp, identify } from './events.js'

const env = process.env
const root = () => env.OPENCODE_DATA_DIR || env.OPENCODE_HOME || join(env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'opencode')
const database = () => env.OPENCODE_DB || join(root(), 'opencode.db')
let signature, cached

function session(s, messages) {
  const a = record('opencode', s.id, s.parent_id || s.parentID || null)
  a.cwd = s.directory || ''
  a.project = base(a.cwd)
  a.task = s.title || ''
  a.startedAt = s.time_created || s.time?.created || null
  for (const m of messages) {
    const timestamp = m.time?.created || m.time_created
    try {
      feed(a, { type: m.role, timestamp, message: { model: m.modelID, tokens: m.tokens, cost: m.cost, content: m.parts, error: m.error } })
    } catch {
      continue
    }
    if (m.time?.completed && !m.error && m.finish !== 'tool-calls') a.status = 'waiting'
    stamp(a, m.time?.completed)
  }
  stamp(a, s.time_updated || s.time?.updated)
  return a
}

let previous = new Map()
function sqlite(file) {
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    const messages = db.prepare('SELECT data,id,time_created FROM message WHERE session_id=? ORDER BY time_created DESC')
    const parts = db.prepare('SELECT data FROM part WHERE message_id=? ORDER BY time_created')
    const next = new Map()
    const rows = db
      .prepare('SELECT * FROM session')
      .all()
      .map((s) => {
        const key = JSON.stringify([file, s.id, s.time_updated])
        const prior = previous.get(key)
        const a =
          prior && prior.status !== 'working'
            ? prior
            : session(
                s,
                messages
                  .all(s.id)
                  .reverse()
                  .map((m, i, all) => ({
                    ...parse(m.data),
                    time_created: m.time_created,
                    parts: i < all.length - 100 ? [] : parts.all(m.id).map((p) => parse(p.data)),
                  })),
              )
        next.set(key, a)
        return a
      })
    previous = next
    return rows
  } finally {
    db.close()
  }
}

function docs(dir) {
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir)
    .filter((n) => n.endsWith('.json'))
    .map((n) => {
      try {
        return parse(fs.readFileSync(join(dir, n), 'utf8'))
      } catch {
        return {}
      }
    })
    .filter((doc) => typeof doc.id === 'string' && /^[\w-]+$/.test(doc.id))
}
function legacy() {
  const dir = join(root(), 'storage')
  return fs.readdirSync(join(dir, 'session')).flatMap((project) =>
    docs(join(dir, 'session', project)).map((s) =>
      session(
        s,
        docs(join(dir, 'message', s.id))
          .sort((a, b) => a.time?.created - b.time?.created)
          .map((m) => ({ ...m, parts: docs(join(dir, 'part', m.id)) })),
      ),
    ),
  )
}

export const openCode = {
  vendor: 'opencode',
  found: () => fs.existsSync(database()) || fs.existsSync(join(root(), 'storage')),
  scan(since = 0) {
    const file = database()
    try {
      if (!fs.existsSync(file)) return identify(legacy().filter((a) => a.lastAt >= since))
      const key =
        file +
        [file, file + '-wal']
          .map((f) => {
            const s = fs.statSync(f, { throwIfNoEntry: false })
            return s && [s.ino, s.size, s.mtimeMs].join('/')
          })
          .join(':')
      if (signature !== key) {
        cached = sqlite(file)
        signature = key
      }
      return identify(cached.filter((a) => a.lastAt >= since))
    } catch {
      return []
    }
  },
}
