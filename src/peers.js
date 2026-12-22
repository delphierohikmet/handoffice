import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { hostname, networkInterfaces } from 'node:os'
import { dirname, join } from 'node:path'
import { check, UserError } from './errors.js'
import { atomic, newId } from './stores/files.js'

const limit = 2 * 1024 * 1024
const clip = (s, n = 256) => (typeof s === 'string' ? s.slice(0, n) : '')
const count = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : null)
const tail = (a) => (Array.isArray(a) ? a.slice(-40) : [])

function agents(rows, computer) {
  check(Array.isArray(rows), 'Invalid computer state', 502)
  const seen = new Set()
  const valid = (id) => typeof id === 'string' && id.length <= 256 && id.trim()
  const result = []
  for (const a of rows.slice(0, 200)) {
    if (!a || a.computer || !valid(a.id) || seen.has(a.id) || !/^[a-z0-9_-]{1,64}$/i.test(clip(a.vendor))) continue
    if (!['working', 'waiting', 'quiet', 'done', 'stalled', 'error'].includes(a.status)) continue
    seen.add(a.id)
    result.push({
      id: computer + ':' + a.id,
      computer,
      vendor: a.vendor,
      status: a.status,
      parentId: valid(a.parentId) ? computer + ':' + a.parentId : null,
      name: clip(a.name),
      role: clip(a.role),
      model: clip(a.model),
      project: clip(a.project),
      cwd: clip(a.cwd, 1024),
      task: clip(a.task, 1024),
      now: clip(a.now, 1024),
      report: clip(a.report, 4096),
      startedAt: count(a.startedAt),
      lastAt: count(a.lastAt),
      usage: { input: count(a.usage?.input) ?? 0, cached: count(a.usage?.cached) ?? 0, output: count(a.usage?.output) ?? 0 },
      contextLimitHit: a.contextLimitHit === true,
      steps: tail(a.steps)
        .filter((s) => count(s?.at) !== null && ['tool', 'say', 'think'].includes(s.kind))
        .map((s) => ({ at: s.at, kind: s.kind, text: clip(s.text, 1024) })),
      plan: tail(a.plan)
        .filter((p) => ['pending', 'active', 'done'].includes(p?.status))
        .map((p) => ({ status: p.status, text: clip(p.text, 512) })),
    })
  }
  return result
}

function parse(link) {
  const u = typeof link === 'string' && /^https?:\/\/[^\\/@?#\s]+\/?\?token=[^#\s]+$/i.test(link) && URL.parse(link)
  const token = u?.searchParams?.get('token')
  check(
    u &&
      ['http:', 'https:'].includes(u.protocol) &&
      !u.username &&
      !u.password &&
      u.pathname === '/' &&
      !u.hash &&
      u.searchParams.size === 1 &&
      /^[a-zA-Z0-9._~-]{1,512}$/.test(token || ''),
    'Invalid computer invite link',
  )
  return { url: u.origin, token }
}

function target(path) {
  check(typeof path === 'string' && !/[#\\\s]/.test(path), 'Invalid peer path')
  const [raw] = path.split('?')
  let decoded
  try {
    decoded = decodeURIComponent(raw)
  } catch {
    throw new UserError('Invalid peer path')
  }
  check(
    !/%2f/i.test(raw) &&
      /^\/api\/(state|day|handoffs|memory|tasks|schedules|questions|changes|usage|jobs)(\/[\w-]+)*$/.test(decoded) &&
      new URL(path, 'http://localhost').pathname === raw,
    'Invalid peer path',
  )
  return decoded + path.slice(raw.length)
}

async function read(response, token) {
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    check(size <= limit, 'Computer response too large', 502)
    chunks.push(chunk)
  }
  const data = JSON.parse(Buffer.concat(chunks).toString())
  // Do not expose an echoed bearer credential, even in escaped JSON.
  check(!JSON.stringify(data).includes(token.length < 12 ? JSON.stringify(token) : token), 'Computer echoed a credential', 502)
  return data
}

export class Peers {
  instance = randomUUID()
  #entries = []
  #hosts = new Set()
  #port
  #fetch
  #file
  #timer
  constructor(home, { fetch = globalThis.fetch } = {}) {
    this.#fetch = fetch
    this.#file = join(home, 'computers.json')
    let saved
    try {
      saved = JSON.parse(readFileSync(this.#file, 'utf8'))
    } catch {}
    if (Array.isArray(saved))
      for (const item of saved) {
        try {
          const { id, name, url, token } = item
          if (
            !/^c_[a-z0-9]{10}$/.test(id) ||
            typeof name !== 'string' ||
            typeof token !== 'string' ||
            this.#entries.some((p) => p.id === id)
          )
            continue
          const parsed = parse(url + '/?token=' + encodeURIComponent(token))
          if (parsed.url === url) this.#entries.push(this.#entry(id, clip(name), parsed))
        } catch {}
      }
    this.#timer = setInterval(() => this.#entries.forEach((p) => this.#poll(p)), 3000).unref()
    const restored = this.#entries
    setImmediate(() => restored.forEach((p) => this.#poll(p))).unref()
  }
  #entry(id, name, { url, token }) {
    return { id, name, url, token, status: 'offline', lastSeenAt: null, version: null, role: null, controller: new AbortController() }
  }
  setLocal(port, hosts = []) {
    this.#port = Number(port)
    this.#hosts = new Set([
      'localhost',
      hostname().toLowerCase(),
      '[::1]',
      '[::]',
      '0.0.0.0',
      ...hosts.map((host) => host.toLowerCase().replace(/\.$/, '')),
      ...Object.values(networkInterfaces())
        .flat()
        .map((a) => a.address),
    ])
  }
  #check(url) {
    const u = new URL(url)
    const host = u.hostname.replace(/\.$/, '')
    check(
      Number(u.port || (u.protocol === 'https:' ? 443 : 80)) !== this.#port ||
        !(this.#hosts.has(host) || /^127\./.test(host) || /^\[::ffff:7f/i.test(host)),
      'Cannot connect this computer to itself',
    )
  }
  #save(entries) {
    atomic(this.#file, JSON.stringify(entries.map(({ id, name, url, token }) => ({ id, name, url, token }))))
    this.#entries = entries
  }
  list() {
    return this.#entries.map(({ id, name, url, status, lastSeenAt, version, role }) => ({
      id,
      name,
      url,
      status,
      lastSeenAt,
      version,
      role,
    }))
  }
  add({ link, name }) {
    const invite = parse(link)
    this.#check(invite.url)
    check(name === undefined || typeof name === 'string', 'Invalid computer name')
    const p = this.#entry(newId('c'), clip(name).trim() || new URL(invite.url).hostname, invite)
    mkdirSync(dirname(this.#file), { recursive: true })
    this.#save([...this.#entries, p])
    this.#poll(p)
    return this.list().at(-1)
  }
  #get(id) {
    const p = this.#entries.find((p) => p.id === id)
    check(p, 'Unknown computer', 404)
    return p
  }
  remove(id) {
    const p = this.#get(id)
    this.#save(this.#entries.filter((item) => item !== p))
    p.controller.abort()
    return { ok: true }
  }
  states() {
    return this.#entries.filter((p) => p.state).map((p) => p.state)
  }
  async #poll(p) {
    if (p.busy || p.controller.signal.aborted) return
    p.busy = true
    try {
      const { status, data } = await this.forward(p.id, { method: 'GET', path: '/api/state' })
      check(status === 200, 'Unavailable', status)
      p.state = { agents: agents(data.agents, p.id) }
      p.version = clip(data.version, 64)
      p.role = ['owner', 'member', 'viewer'].includes(data.me?.role) ? data.me.role : null
      p.lastSeenAt = Date.now()
      p.status = 'online'
    } catch (e) {
      p.status = [401, 403].includes(e.status) ? 'denied' : 'offline'
      p.state = null
    } finally {
      p.busy = false
    }
  }
  async forward(id, { method, path, body, role }) {
    const p = this.#get(id)
    this.#check(p.url)
    check(['GET', 'POST', 'PUT', 'DELETE', 'PATCH'].includes(method), 'Invalid method')
    const url = p.url + target(path)
    const controller = new AbortController()
    try {
      const response = await this.#fetch(url, {
        method,
        headers: {
          Authorization: 'Bearer ' + p.token,
          'Content-Type': 'application/json',
          'X-Handoffice-Peer': '1',
          // The link may be an owner's; the person asking may not be.
          ...(role && { 'X-Handoffice-Role': role }),
        },
        body: method === 'GET' ? undefined : JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.any([controller.signal, p.controller.signal, AbortSignal.timeout(5000)]),
      })
      check(response.headers.get('X-Handoffice-Instance') !== this.instance, 'Cannot connect this computer to itself')
      const status = response.status
      if ([401, 403].includes(status)) return { status, data: { error: 'Access denied' } }
      return { status, data: status === 204 ? null : await read(response, p.token) }
    } catch (e) {
      if (e instanceof UserError) throw e
      throw new UserError('Computer unavailable', 502)
    } finally {
      controller.abort()
    }
  }
  close() {
    clearInterval(this.#timer)
    for (const p of this.#entries) p.controller.abort()
  }
}
