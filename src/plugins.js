import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import { check, required } from './errors.js'
import { redact } from './redact.js'

function valid(name) {
  check(
    typeof name === 'string' && /^[a-zA-Z0-9][\w.-]{0,99}$/.test(name) && !name.endsWith('.') && !(name in Object.prototype),
    'Invalid plugin name',
  )
}

function inspect(root, name) {
  valid(name)
  check(fs.lstatSync(root).isDirectory(), 'Invalid plugins directory')
  const base = path.join(root, name)
  const hash = createHash('sha256')
  const files = new Set()
  let manifest,
    bytes = 0
  function walk(file) {
    const stat = fs.lstatSync(file)
    if (stat.isDirectory()) {
      for (const child of fs.readdirSync(file).sort()) walk(path.join(file, child))
      return
    }
    check(stat.isFile(), 'Only regular files are allowed in plugins')
    bytes += stat.size
    check(bytes <= 32 * 1024 * 1024 && files.size < 4096, 'Plugin exceeds 32 MiB or 4096 files')
    const key = path.relative(base, file).split(path.sep).join('/')
    const data = fs.readFileSync(file)
    files.add(key)
    hash.update(JSON.stringify([key, data.length])).update(data)
    if (key === 'plugin.json') manifest = JSON.parse(data.toString())
  }
  walk(base)
  check(manifest?.name === name, 'Plugin name must match its folder')
  const { main, title, version } = manifest
  const entry = required(main).replace(/^\.\//, '')
  check(files.has(entry) && /\.(m?js)$/.test(entry), 'Invalid plugin entry')
  const digest = hash.digest('hex')
  const url = pathToFileURL(path.join(base, entry))
  url.searchParams.set('hash', digest)
  return { title: required(title), version: required(version), digest, url }
}

function message(error) {
  return redact(String(error?.message || error || 'Plugin failed')).slice(0, 500)
}

export class Plugins {
  active = new Map()
  errors = new Map()
  adapters = []
  runners = {}

  /** `onRunners` hears about every change, because the job list keeps its own runners. */
  constructor(home, { settings, onRunners = () => {} }) {
    this.onRunners = onRunners
    this.root = path.join(home, 'plugins')
    this.settings = settings
  }

  names() {
    try {
      if (fs.lstatSync(this.root).isDirectory())
        return fs
          .readdirSync(this.root, { withFileTypes: true })
          .filter((d) => d.isDirectory() || d.isSymbolicLink())
          .map((d) => d.name)
    } catch {
      // No plugin directory yet.
    }
    return []
  }

  describe(name) {
    const grant = this.settings.get().plugins?.[name]
    try {
      const { title, version, digest } = inspect(this.root, name)
      const error = this.errors.get(name) || null
      return { name, title, version, enabled: grant === digest && !error, changed: !!grant && grant !== digest, error }
    } catch (error) {
      return { name, title: name, version: '', enabled: false, changed: !!grant, error: message(error) }
    }
  }

  list() {
    return this.names().map((name) => this.describe(name))
  }

  async enable(name) {
    valid(name)
    check(this.names().includes(name), 'Plugin not found', 404)
    let plugin
    try {
      plugin = inspect(this.root, name)
    } catch (error) {
      check(false, message(error))
    }
    this.settings.patch({ plugins: { ...this.settings.get().plugins, [name]: plugin.digest } })
    this.stop(name)
    this.errors.delete(name)
    await this.start(name, plugin)
    return this.describe(name)
  }

  disable(name) {
    valid(name)
    const plugins = { ...this.settings.get().plugins }
    check(Object.hasOwn(plugins, name) || this.names().includes(name), 'Plugin not found', 404)
    delete plugins[name]
    this.settings.patch({ plugins })
    this.stop(name)
    this.errors.delete(name)
    return this.describe(name)
  }

  stop(name) {
    const slot = this.active.get(name)
    if (!slot) return
    this.active.delete(name)
    for (const adapter of slot.adapters) if (this.adapters.includes(adapter)) this.adapters.splice(this.adapters.indexOf(adapter), 1)
    for (const id of Object.keys(slot.runners)) if (this.runners[id] === slot.runners[id]) delete this.runners[id]
    this.onRunners(this.runners)
  }

  async load() {
    this.close()
    for (const name of this.names()) {
      const grant = this.settings.get().plugins?.[name]
      if (!grant || this.errors.has(name)) continue
      try {
        const plugin = inspect(this.root, name)
        if (plugin.digest === grant) await this.start(name, plugin)
      } catch (error) {
        this.errors.set(name, message(error))
      }
    }
    return { adapters: this.adapters, runners: this.runners }
  }

  async start(name, { url }) {
    const slot = { adapters: [], runners: {}, listeners: [] }
    this.active.set(name, slot)
    const live = () => this.active.get(name) === slot
    const fail = (error) => {
      if (!live()) return
      this.errors.set(name, message(error))
      this.stop(name)
    }
    function guard(obj, key, fallback) {
      check(typeof obj[key] === 'function', 'Missing plugin method ' + key)
      return (...args) => {
        if (live()) {
          try {
            const result = obj[key](...args)
            if (typeof result?.then !== 'function') return result
            Promise.resolve(result).catch(fail)
            fail(new Error(key + ' must be synchronous'))
          } catch (error) {
            fail(error)
          }
        }
        if (fallback) return fallback()
        throw new Error('Plugin runner disabled')
      }
    }
    try {
      const module = await import(url.href)
      if (!live()) return
      await module.default({
        addAdapter(adapter) {
          valid(adapter.vendor)
          slot.adapters.push({
            vendor: adapter.vendor,
            found: guard(adapter, 'found', () => false),
            scan: guard(adapter, 'scan', () => []),
          })
        },
        addRunner(id, runner, { label = id } = {}) {
          valid(id)
          check(!(id in slot.runners), 'Duplicate runner')
          slot.runners[id] = {
            command: required(runner.command),
            label: required(label),
            canResume: !!runner.canResume,
            build: guard(runner, 'build'),
            parse: guard(runner, 'parse'),
          }
        },
        on(type, fn) {
          check(typeof fn === 'function', 'Invalid plugin listener')
          slot.listeners.push(async (event) => {
            if (live() && event.type === type) {
              try {
                await fn(event)
              } catch (error) {
                fail(error)
              }
            }
          })
        },
        log: (...args) => console.log('[' + name + ']', ...redact(args)),
      })
      if (!live()) return
      for (const id of Object.keys(slot.runners)) check(!(id in this.runners), 'Duplicate runner')
      this.adapters.push(...slot.adapters)
      Object.assign(this.runners, slot.runners)
      this.onRunners(this.runners)
    } catch (error) {
      fail(error)
    }
  }

  async emit(event) {
    await Promise.all([...this.active.values()].flatMap((slot) => slot.listeners.map((fn) => fn(event))))
  }

  close() {
    for (const name of this.active.keys()) this.stop(name)
  }
}
