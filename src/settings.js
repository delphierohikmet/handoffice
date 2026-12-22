import { hostname } from 'node:os'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { atomic, Documents } from './stores/files.js'
import { check, required, optional, strings } from './errors.js'

const defaults = {
  name: hostname() || 'This computer',
  maxParallel: 3,
  lang: 'auto',
  prices: {},
  projects: {},
  plugins: {},
  notify: { url: '', details: false, on: { question: true, review: true, failed: true, limited: true } },
}

function object(value, allowed) {
  check(value && Object.getPrototypeOf(value) === Object.prototype, 'Expected settings object')
  for (const key of Object.keys(value)) {
    check(required(key) && !Object.hasOwn(Object.prototype, key) && (!allowed || Object.hasOwn(allowed, key)), 'Unknown settings field')
  }
  return value
}

function merge(old, patch) {
  const next = { ...old, ...object(patch, defaults) }
  required(next.name)
  required(next.lang)
  check(Number.isInteger(next.maxParallel) && next.maxParallel >= 1 && next.maxParallel <= 8, 'Expected maxParallel between 1 and 8')
  for (const price of Object.values(object(next.prices))) {
    object(price, { input: 0, cached: 0, output: 0 })
    for (const n of [price.input, price.cached, price.output]) check(Number.isFinite(n) && n >= 0, 'Invalid price')
  }
  for (const project of Object.values(object(next.projects))) {
    object(project, { setup: '', check: '', protect: [] })
    project.setup = optional(project.setup)
    project.check = optional(project.check)
    project.protect = strings(project.protect)
  }
  for (const hash of Object.values(object(next.plugins)))
    check(typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash), 'Invalid plugin hash')
  const notify = { ...old.notify, ...object(next.notify, defaults.notify) }
  notify.on = { ...old.notify.on, ...object(notify.on, defaults.notify.on) }
  check(
    [notify.details, ...Object.values(notify.on)].every((flag) => typeof flag === 'boolean'),
    'Expected notification flags',
  )
  if (optional(notify.url)) {
    const url = URL.parse(notify.url)
    check(url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password, 'Expected HTTP(S) notification URL')
  }
  return { ...next, notify }
}

export class SettingsStore {
  #value = defaults
  constructor(home) {
    if (home) {
      this.file = join(home, 'settings.json')
      this.lock = new Documents(home, '.', 's')
    }
  }

  #read() {
    if (!this.file) return structuredClone(this.#value)
    try {
      return merge(structuredClone(defaults), JSON.parse(readFileSync(this.file, 'utf8')))
    } catch (e) {
      if (e.code === 'ENOENT') return structuredClone(defaults)
      check(false, 'Cannot read settings.json', 409)
    }
  }

  get() {
    try {
      return this.#read()
    } catch {
      return structuredClone(defaults)
    }
  }

  patch(partial) {
    const write = () => {
      const next = merge(this.#read(), structuredClone(partial))
      if (this.file) atomic(this.file, JSON.stringify(next, null, 2))
      else this.#value = structuredClone(next)
      return next
    }
    return this.lock ? this.lock.write(write) : write()
  }
}
