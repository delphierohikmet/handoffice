import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync, readdirSync, lstatSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { check } from '../errors.js'

export const newId = (prefix) => prefix.replace(/_$/, '') + '_' + randomBytes(5).toString('hex')
export function atomic(path, data) {
  const tmp = path + '.' + newId('tmp')
  writeFileSync(tmp, data, { flag: 'wx', mode: 0o600 })
  try {
    renameSync(tmp, path)
  } finally {
    try {
      unlinkSync(tmp)
    } catch (e) {
      if (e.code !== 'ENOENT') throw e
    }
  }
}
export function writeDoc(path, meta, body = '') {
  atomic(path, ['---', ...Object.entries(meta).map(([k, v]) => k + ': ' + JSON.stringify(v)), '---', body].join('\n'))
}
export function readDoc(path) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(readFileSync(path, 'utf8'))
  check(match, 'Invalid front matter', 409)
  const meta = Object.fromEntries(
    match[1].split(/\r?\n/).map((line) => {
      const i = line.indexOf(':')
      return [line.slice(0, i), JSON.parse(line.slice(i + 1))]
    }),
  )
  return { meta, body: match.input.slice(match[0].length) }
}
// SQLite serializes read-modify-write across processes and releases locks on crashes.
export class Documents {
  constructor(home, folder, prefix) {
    this.home = home
    this.dir = join(home, folder)
    mkdirSync(this.dir, { recursive: true })
    this.pattern = new RegExp('^' + prefix + '_[a-z0-9]{10}$')
  }
  write(fn) {
    const lock = new DatabaseSync(join(this.dir, '.lock'))
    try {
      lock.exec('PRAGMA busy_timeout=5000; BEGIN IMMEDIATE')
      return fn()
    } finally {
      lock.close()
    }
  }
  path(id) {
    check(typeof id === 'string' && this.pattern.test(id), 'Invalid id')
    return join(this.dir, id + '.md')
  }
  ids() {
    return readdirSync(this.dir)
      .filter((f) => f.endsWith('.md') && this.pattern.test(f.slice(0, -3)))
      .map((f) => f.slice(0, -3))
  }
  /** Every readable document. One file broken by hand or by a git merge must not take the others down. */
  all() {
    return this.ids().flatMap((id) => {
      try {
        return [this.get(id)]
      } catch {
        return []
      }
    })
  }
  get(id) {
    const path = this.path(id)
    check(lstatSync(path, { throwIfNoEntry: false })?.isFile(), 'Document not found', 404)
    const { meta, body } = readDoc(path)
    return this.decode({ ...meta, id }, body)
  }
}
