import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { atomic, Documents, newId } from './stores/files.js'
import { check, required } from './errors.js'

const digest = (token) => createHash('sha256').update(token).digest()
const issue = () => randomBytes(32).toString('hex')
const roles = ['owner', 'member', 'viewer']
const person = ({ id, name, role, createdAt, lastSeenAt }) => ({ id, name, role, createdAt, lastSeenAt })

export class Access {
  #device
  #rows = []
  constructor(home, { token } = {}) {
    if (home) {
      this.file = join(home, 'people.json')
      this.lock = new Documents(home, '.', 'p')
    }
    this.#device = token && digest(token)
  }

  #read() {
    if (!this.file) return structuredClone(this.#rows)
    try {
      const rows = JSON.parse(readFileSync(this.file, 'utf8'))
      check(
        Array.isArray(rows) &&
          rows.every(
            (p) =>
              typeof p?.id === 'string' &&
              this.lock.pattern.test(p.id) &&
              roles.includes(p.role) &&
              typeof p.name === 'string' &&
              typeof p.hash === 'string' &&
              /^[a-f0-9]{64}$/.test(p.hash),
          ),
      )
      return rows
    } catch (e) {
      if (e.code === 'ENOENT') return []
      throw e
    }
  }

  #write(fn) {
    if (!this.file) return fn(this.#rows)
    return this.lock.write(() => {
      const rows = this.#read()
      const result = fn(rows)
      atomic(this.file, JSON.stringify(rows, null, 2))
      return result
    })
  }

  who({ headers = {} }, { local = false } = {}) {
    const cookie = /(?:^|;\s*)handoffice=([^;]*)/.exec(headers.cookie ?? '')
    if (!cookie && headers.authorization === undefined) {
      if (!local || Object.keys(headers).some((key) => /^(?:forwarded$|via$|x-forwarded-)/i.test(key))) return null
      return { id: 'local', name: 'you', role: 'owner', local: true }
    }
    try {
      const token =
        headers.authorization !== undefined ? /^Bearer +([^\s]+)$/i.exec(headers.authorization)?.[1] : decodeURIComponent(cookie[1])
      if (!token) return null
      const hash = digest(token)
      if (this.#device && timingSafeEqual(hash, this.#device)) return { id: 'device', name: 'you', role: 'owner', local: false }
      const matches = (p) => timingSafeEqual(hash, Buffer.from(p.hash, 'hex'))
      const row = this.#read().find(matches)
      if (!row) return null
      // Throttle disk writes and re-read under lock so revocations cannot be overwritten.
      if (Date.now() - row.lastSeenAt >= 60000 || !row.lastSeenAt) {
        this.#write((rows) => {
          const current = rows.find(matches)
          check(current && current.role === row.role)
          current.lastSeenAt = Date.now()
        })
      }
      return { id: row.id, name: row.name, role: row.role, local: false }
    } catch {
      return null
    }
  }

  people() {
    try {
      return this.#read().map(person)
    } catch {
      return []
    }
  }

  invite({ name, role }) {
    check(roles.includes(role), 'Invalid role')
    const token = issue()
    const row = { id: newId('p'), name: required(name).trim(), role, createdAt: Date.now(), lastSeenAt: null }
    this.#write((rows) => rows.push({ ...row, hash: digest(token).toString('hex') }))
    return { person: row, token }
  }

  #edit(id, fn) {
    return this.#write((rows) => {
      const index = rows.findIndex((p) => p.id === id)
      check(index >= 0, 'Person not found', 404)
      return fn(rows[index], () => rows.splice(index, 1))
    })
  }

  remove(id) {
    this.#edit(id, (_, remove) => remove())
  }

  setRole(id, role) {
    check(roles.includes(role), 'Invalid role')
    return this.#edit(id, (row) => {
      row.role = role
      return person(row)
    })
  }

  rotate(id) {
    const token = issue()
    this.#edit(id, (row) => {
      row.hash = digest(token).toString('hex')
    })
    return token
  }
}
