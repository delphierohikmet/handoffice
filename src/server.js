import http from 'node:http'
import { networkInterfaces } from 'node:os'
import { fileURLToPath } from 'node:url'
import { realpathSync, readFileSync } from 'node:fs'
import { join, sep, extname } from 'node:path'
import { redact } from './redact.js'
import { check, labels, UserError, vendors } from './errors.js'
import https from 'node:https'
import { Access } from './access.js'
import { SettingsStore } from './settings.js'
import { notifier } from './notify.js'
import { folder } from './engine.js'

const web = realpathSync(fileURLToPath(new URL('../web', import.meta.url)))
const types = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.webp': 'image/webp',
}
async function body(req) {
  check(/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? ''), 'Expected application/json', 415)
  const chunks = []
  let size = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    check(size <= 200 * 1024, 'Body too large', 413)
    chunks.push(chunk)
  }
  let data
  try {
    data = size ? JSON.parse(Buffer.concat(chunks).toString()) : {}
  } catch {
    throw new UserError('Invalid JSON')
  }
  check(data && typeof data === 'object' && !Array.isArray(data), 'Expected JSON object')
  return data
}

const roles = ['viewer', 'member', 'owner']
const template = 'title prompt cwd vendor fallback check protect rules reviewer autoApprove isolate retries priority'
const task = template + ' after handoffId'
const schedule = 'title enabled repeat template'
const note = 'title body tags project'
const restricted = ['check', 'protect', 'autoApprove', 'setup']

function fields(data, allowed, user) {
  check(data && typeof data === 'object' && !Array.isArray(data), 'Expected JSON object')
  const names = allowed.split(' ')
  for (const field of Object.keys(data)) {
    check(user.role === 'owner' || (!restricted.includes(field) && !(field === 'force' && data.force)), 'Owner required', 403)
    check(field && names.includes(field), 'Unknown field')
  }
  if (allowed === schedule) {
    if ('template' in data) fields(data.template, template, user)
    if ('repeat' in data) fields(data.repeat, 'kind every time days', user)
  }
}

function midnight(date) {
  check(
    /^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date),
    'Invalid date',
  )
  return new Date(date + 'T00:00:00')
}

// Usage row keys are display labels. Mask their contents without losing the entire label.
function report(value) {
  const result = redact(value)
  for (const group of ['byVendor', 'byProject', 'byModel', 'byDay']) {
    result[group]?.forEach((row, i) => {
      row.key = redact(value[group][i].key)
    })
  }
  if (result.total) result.total.key = redact(value.total.key)
  return result
}

export function createServer({
  office,
  handoffs: h,
  memory,
  jobs,
  engine,
  token,
  access = new Access(null, { token }),
  peers,
  settings = new SettingsStore(null),
  plugins,
  lan = false,
  port = 0,
  demo = false,
  version,
  tls,
  host = tls?.host,
}) {
  const hasEngine = !!engine,
    hasPeers = !!peers,
    hasPlugins = !!plugins
  engine ??= {}
  peers ??= {}
  plugins ??= {}
  const protocol = tls ? 'https:' : 'http:'
  const addresses = lan
    ? Object.values(networkInterfaces())
        .flat()
        .filter((n) => !n.internal && n.family === 'IPv4')
        .map((n) => n.address)
    : []
  const publicName = host || (typeof lan === 'string' ? lan : addresses[0])
  const hosts = ['localhost', '127.0.0.1', ...addresses]
  if (lan && publicName) hosts.push(publicName)
  const authority = (name) => new URL(protocol + '//' + name + ':' + port).host
  function link(secret) {
    return lan && publicName && secret ? protocol + '//' + authority(publicName) + '/?token=' + encodeURIComponent(secret) : null
  }
  function invite(secret) {
    const url = link(secret)
    return url ? { link: url } : { link: null, message: 'Enable LAN mode with a reachable address to share an invite link.' }
  }
  const notify = notifier({ settings })
  function event(value) {
    void notify(value)
    plugins.emit?.(value)
  }
  engine.on?.('event', event)
  const clients = new Map()
  let poll,
    ping,
    last = -Infinity,
    snapshot
  function usage(from, to, all, prices) {
    return (
      office.usage?.(from, to, { jobs: all, prices }) ?? {
        from,
        to,
        total: { key: 'total', usage: { input: 0, cached: 0, output: 0 }, activeMs: 0, sessions: 0, costUsd: null, costPartial: false },
        byVendor: [],
        byModel: [],
        byProject: [],
        byDay: [],
        limits: [],
      }
    )
  }
  function state() {
    if (snapshot && performance.now() - last < 1500) return snapshot
    const now = Date.now()
    const { name, maxParallel, lang, projects, notify, prices } = settings.get()
    const all = jobs.list(500)
    const agents = office.agents(now)
    const today = usage(new Date(now).setHours(0, 0, 0, 0), now, all, prices)
    const local = redact({
      now,
      version,
      demo,
      home: h.home,
      agents,
      handoffs: h.list().slice(0, 100),
      jobs: all.slice(0, 20),
      folders: office.folders(),
      vendors: Object.fromEntries(
        vendors.map((v) => {
          const runnable = jobs.runnable(v)
          return [v, { label: labels[v], found: !!office.adapters?.find((a) => a.vendor === v)?.found() || runnable, runnable }]
        }),
      ),
      memoryCount: memory.count(),
      computer: { name },
      settings: { name, maxParallel, lang, projects, notifyOn: !!notify.url },
      tasks: (engine.tasks?.list() ?? [])
        .toSorted((a, b) => b.createdAt - a.createdAt)
        .slice(0, 100)
        .map(({ thread, checkRun, ...rest }) => {
          if (!checkRun) return { ...rest, checkRun }
          const { output, ...summary } = checkRun
          return { ...rest, checkRun: summary }
        }),
      schedules: engine.schedules?.list() ?? [],
      questions: (engine.questions?.list() ?? []).filter((q) => q.status === 'open'),
      limits: office.limits?.({ jobs: all }) ?? today.limits,
      plugins: plugins.list?.() ?? [],
      computers: [],
    })
    local.usageToday = report({ total: today.total }).total
    const combined = {
      ...local,
      computers: redact(peers.list?.() ?? []),
      agents: local.agents.concat(redact((peers.states?.() ?? []).flatMap((p) => p.agents))),
    }
    snapshot = { local, combined }
    last = performance.now()
    return snapshot
  }
  function view(user, peer) {
    const base = peer ? state().local : state().combined
    return filterState({ ...base, me: redact(user) }, user)
  }
  function filterState(base, user) {
    const result = { ...base }
    if (user.role !== 'owner') {
      result.plugins = []
      delete result.home
      result.settings = { ...base.settings, projects: {} }
      result.computers = (base.computers ?? []).map(({ url, ...rest }) => rest)
    }
    return result
  }
  function broadcast() {
    for (const [res, c] of clients) {
      try {
        const user = identify(c.req)
        if (user?.id !== c.user.id || user.role !== c.user.role) {
          res.end()
          continue
        }
        if (res.writableNeedDrain) continue
        const data = view(user, c.peer)
        const key = JSON.stringify({ ...data, now: 0, computers: data.computers.map(({ lastSeenAt, ...rest }) => rest) })
        if (c.key !== key) {
          res.write('event: state\ndata: ' + JSON.stringify(data) + '\n\n')
          c.key = key
        }
      } catch {
        res.end()
      }
    }
  }
  function stream({ res, req, user, peer }) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
    res.flushHeaders()
    clients.set(res, { req, user, peer })
    if (clients.size === 1) {
      poll = setInterval(broadcast, 1501)
      ping = setInterval(() => {
        for (const c of clients.keys()) if (!c.writableNeedDrain) c.write(': ping\n\n')
      }, 15000)
    }
    res.on('close', () => {
      clients.delete(res)
      if (!clients.size) {
        clearInterval(poll)
        clearInterval(ping)
      }
    })
    broadcast()
  }
  function identify(req) {
    const local =
      req.socket.remoteAddress === '127.0.0.1' && !Object.keys(req.headers).some((k) => /^(forwarded$|via$|x-forwarded-)/i.test(k))
    const user = access.who(req, { local })
    const role = req.headers['x-handoffice-role']
    // Another office names the role of the person it speaks for. It can only lower what the link allows.
    return user && roles.includes(role) && roles.indexOf(role) < roles.indexOf(user.role) ? { ...user, role } : user
  }
  const failures = new Map()
  function authenticate(req, secret) {
    const address = req.socket.remoteAddress
    const now = Date.now()
    const record = failures.get(address)
    const active = record?.until > now
    const pairing = secret !== null
    const credentials = pairing || 'authorization' in req.headers || /(?:^|;\s*)handoffice=/.test(req.headers.cookie ?? '')
    if (credentials && active) check(record.count < 10, 'Too many failed tokens', 429)
    const user = pairing
      ? lan && secret && !/\s/.test(secret) && access.who({ headers: { authorization: 'Bearer ' + secret } }, { local: false })
      : identify(req)
    if (!user && credentials) {
      if (active) record.count++
      else {
        if (failures.size >= 4096) failures.delete(failures.keys().next().value)
        failures.set(address, { until: now + 60000, count: 1 })
      }
    }
    check(user, pairing ? 'Invalid token' : 'Pairing required', 403)
    return user
  }
  const routes = []
  function route(method, path, role, allowed, run) {
    if (!roles.includes(role)) throw new Error('Missing or invalid role for ' + path)
    const pattern = new RegExp('^/api/' + path.replace(/:\w+/g, '([^/]+)').replace('*', '(.+)') + '$')
    routes.push({ method, path, role, allowed, run, pattern })
  }
  const get = (path, role, run) => route('GET', path, role, '', run)
  const post = (path, role, allowed, run) => route('POST', path, role, allowed, run)
  const put = (path, role, allowed, run) => route('PUT', path, role, allowed, run)
  const del = (path, role, run) => route('DELETE', path, role, '', run)
  const v = 'viewer',
    m = 'member',
    o = 'owner'
  function localOnly(user) {
    check(user.local, 'Loopback only', 403)
  }
  function live() {
    check(!demo, 'The demo does not run real agents.', 409)
  }
  get('state', v, ({ user, peer }) => view(user, peer))
  get('stream', v, stream)
  get('day', v, ({ q }) => {
    const date = q.get('date')
    midnight(date)
    return office.day(date, h.list())
  })
  get('pair', o, ({ user }) => {
    localOnly(user)
    return { url: link(token) }
  })
  post('handoffs', m, 'title to cwd project fromAgentId parentId done next decisions files rules', ({ data, actor }) =>
    h.create(data, actor),
  )
  get('handoffs/:id/brief', v, ({ id }) => ({ text: h.brief(id) }))
  post('handoffs/:id/accept', m, '', ({ id, actor }) => h.accept(id, actor))
  post('handoffs/:id/complete', m, 'result', ({ id, data, actor }) => h.complete(id, data, actor))
  post('handoffs/:id/decline', m, 'reason', ({ id, data, actor }) => h.decline(id, data, actor))
  post('handoffs/:id/rules', m, 'text', ({ id, data, actor }) => h.addRule(id, data.text, actor))
  post('handoffs/:id/rules/:rid/release', m, 'reason', ({ id, rid, data, actor }) => h.releaseRule(id, rid, data.reason, actor))
  get('memory', v, ({ q }) => {
    const project = q.get('project')
    return { notes: q.get('q') ? memory.search(q.get('q'), { project }) : memory.list({ project }) }
  })
  post('memory', m, note, ({ data, actor }) => memory.add(data, actor))
  put('memory/:id', m, note, ({ id, data, actor }) => memory.update(id, data, actor))
  del('memory/:id', m, ({ id, actor }) => memory.remove(id, actor))
  post('jobs', m, 'vendor cwd prompt handoffId', ({ data }) => {
    live()
    return jobs.start(data, office.folders())
  })
  post('jobs/:id/stop', m, '', ({ id }) => {
    live()
    return jobs.stop(id)
  })
  get('jobs/:id/log', m, async ({ id }) => {
    check(jobs.log, 'Job logs unavailable', 503)
    return { text: await jobs.log(id, { bytes: 65536 }) }
  })
  get('usage', v, ({ q }) => {
    const from = midnight(q.get('from')),
      to = midnight(q.get('to'))
    check(from <= to, 'Invalid date range')
    return report(usage(+from, to.setDate(to.getDate() + 1), jobs.list(Infinity), settings.get().prices))
  })
  get('changes', v, ({ q }) => {
    const cwd = q.get('cwd')
    check(cwd && office.folders().some((f) => f.path === cwd), 'Folder not watched', 403)
    return engine.changes(cwd)
  })
  get('tasks/:id', v, ({ id }) => engine.tasks.get(id))
  // Members work where work already happens; only the owner opens new folders.
  function watched(user, cwd) {
    if (user.role === 'owner' || typeof cwd !== 'string') return
    check(
      office.folders().some((f) => folder(f.path) === folder(cwd)),
      'Folder not watched',
      403,
    )
  }
  post('tasks', m, task + ' queue', ({ data, user }) => {
    watched(user, data.cwd)
    return engine.create(data, user)
  })
  put('tasks/:id', m, task, ({ id, data, user }) => {
    watched(user, data.cwd)
    return engine.update(id, data, user)
  })
  del('tasks/:id', m, ({ id }) => engine.remove(id))
  for (const action of ['queue', 'cancel', 'retry']) post('tasks/:id/' + action, m, '', ({ id }) => engine[action](id))
  post('tasks/:id/say', m, 'text now', ({ id, data, user }) => engine.say(id, data, user))
  get('tasks/:id/diff', v, ({ id }) => engine.diff(id))
  post('tasks/:id/approve', m, 'force', ({ id, data, user }) => engine.approve(id, data, user))
  post('tasks/:id/undo', m, '', ({ id, user }) => engine.undo(id, user))
  post('tasks/:id/reject', m, 'reason again', ({ id, data, user }) => engine.rejectChanges(id, data, user))
  post('questions/:id/answer', m, 'text', ({ id, data, user }) => engine.answer(id, data, user))
  post('schedules', m, schedule, ({ data, user }) => {
    watched(user, data.template?.cwd)
    return engine.saveSchedule(data, user)
  })
  put('schedules/:id', m, schedule, ({ id, data, user }) => {
    watched(user, data.template?.cwd)
    return engine.saveSchedule({ ...data, id }, user)
  })
  del('schedules/:id', m, ({ id }) => engine.removeSchedule(id))
  post('schedules/:id/run', m, '', ({ id }) => engine.runSchedule(id))
  get('people', o, () => access.people())
  post('people', o, 'name role', ({ data }) => {
    const { person, token } = access.invite(data)
    return { person, ...invite(token) }
  })
  put('people/:id', o, 'role', ({ id, data }) => access.setRole(id, data.role))
  del('people/:id', o, ({ id }) => access.remove(id))
  post('people/:id/link', o, '', ({ id }) => invite(access.rotate(id)))
  post('computers', o, 'link name', ({ data }) => peers.add(data))
  del('computers/:id', o, ({ id }) => peers.remove(id))
  get('settings', o, () => settings.get())
  put('settings', o, 'name maxParallel lang prices projects notify', ({ data }) => {
    const updated = settings.patch(data)
    if ('maxParallel' in data) jobs.max = updated.maxParallel
    return updated
  })
  get('plugins', o, () => plugins.list?.() ?? [])
  for (const action of ['enable', 'disable'])
    post('plugins/:name/' + action, o, '', ({ id, user }) => {
      localOnly(user)
      return plugins[action](id)
    })
  function match(method, path, user, data) {
    for (const route of routes) {
      if (route.method !== method) continue
      const parts = route.pattern.exec(path)
      if (!parts) continue
      check(roles.indexOf(user.role) >= roles.indexOf(route.role), 'Forbidden', 403)
      if (data && route.allowed !== null) fields(data, route.allowed, user)
      return { route, id: parts[1], rid: parts[2] }
    }
    throw new UserError('Not found', 404)
  }
  for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
    route(method, 'computers/:id/api/*', method === 'GET' ? v : m, null, async ({ id, rid, user, data, url, json }) => {
      const path = '/api/' + rid
      check(/^\/api\/(state|day|handoffs|memory|tasks|schedules|questions|changes|usage|jobs)(\/|$)/.test(path), 'Forbidden', 403)
      match(method, path, user, data)
      const { status, data: result } = await peers.forward(id, {
        method,
        path: path + url.search,
        body: data ?? undefined,
        role: user.role,
      })
      if (path === '/api/state' && status === 200) {
        const remote = redact(result)
        remote.computers = []
        if (Array.isArray(remote.agents)) remote.agents = remote.agents.filter((a) => a && !a.computer)
        return json(filterState(remote, user))
      }
      if (path === '/api/usage' && status === 200) return json(report(result))
      json(path.startsWith('/api/memory') ? result : redact(result), status)
    })
  }
  const server = (tls ? https : http).createServer(tls ?? {}, async (req, res) => {
    if (peers.instance) res.setHeader('X-Handoffice-Instance', peers.instance)
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data: blob:; media-src blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
    )
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', 'no-store')
    const json = (data, status = 200) => {
      const payload = JSON.stringify(data)
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(payload)
    }
    try {
      const { host, origin } = req.headers
      check(
        hosts.some((name) => authority(name) === host) && (!Object.hasOwn(req.headers, 'origin') || origin === protocol + '//' + host),
        'Forbidden host or origin',
        403,
      )
      const raw = req.url.split('?')[0]
      check(raw.startsWith('/') && !raw.includes('//') && !raw.includes('\\'), 'Invalid URL')
      const url = new URL(req.url, protocol + '//' + host)
      const path = url.pathname,
        q = url.searchParams,
        method = req.method
      check(raw === path, 'Invalid path')
      if (path.startsWith('/api/')) check(!/%(?:2f|5c|25|00)/i.test(path), 'Invalid path')
      const secret = method === 'GET' && path === '/' ? q.get('token') : null
      let user = authenticate(req, secret)
      if (secret !== null) {
        res.writeHead(302, {
          Location: '/',
          'Set-Cookie': 'handoffice=' + encodeURIComponent(secret) + '; Path=/; HttpOnly; SameSite=Strict' + (tls ? '; Secure' : ''),
        })
        return res.end()
      }
      check(['GET', 'POST', 'PUT', 'DELETE'].includes(method), 'Method not allowed', 405)
      if (method === 'GET' && !path.startsWith('/api/')) {
        const name = decodeURIComponent(path.slice(1)) || 'index.html'
        check(!/[\\:\0]/.test(name) && !name.split('/').includes('..'), 'Invalid path')
        const file = realpathSync(join(web, name))
        check(file.startsWith(web + sep) && types[extname(file)], 'Not found', 404)
        const bytes = readFileSync(file)
        res.setHeader('Content-Type', types[extname(file)])
        return res.end(bytes)
      }

      const data = method === 'GET' ? null : await body(req)
      // Access may have changed while the client was uploading a write.
      if (data && !user.local) user = authenticate(req, null)
      const { route, id, rid } = match(method, path, user, data)
      if (/^(tasks|schedules|questions|changes)(\/|$)/.test(route.path)) check(hasEngine, 'Task engine unavailable', 503)
      if (route.path.startsWith('computers')) check(hasPeers, 'Computers unavailable', 503)
      if (route.path.startsWith('plugins/')) check(hasPlugins, 'Plugins unavailable', 503)
      const peer = req.headers['x-handoffice-peer'] === '1'
      const result = await route.run({ user, peer, actor: { kind: 'human', name: user.name }, id, rid, q, url, data, req, res, json })
      if (data) {
        snapshot = null
        if (path.startsWith('/api/people/')) broadcast()
      }
      if (res.headersSent) return
      // Notes must round-trip unchanged. Settings and invite secrets are owner-only.
      const plain = ['memory', 'settings', 'people', 'pair', 'state', 'usage'].includes(route.path.split('/')[0])
      json((plain ? result : redact(result)) ?? { ok: true })
    } catch (e) {
      if (e instanceof UserError) return json({ error: e.message }, e.httpStatus)
      if (e instanceof URIError) return json({ error: 'Invalid encoding' }, 400)
      if (['ENOENT', 'EISDIR', 'ENOTDIR'].includes(e.code)) return json({ error: 'Not found' }, 404)
      json({ error: 'Internal error' }, 500)
    }
  })
  return {
    listen: () =>
      new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(port, lan ? '0.0.0.0' : '127.0.0.1', () => {
          port = server.address().port
          peers.setLocal?.(port, hosts)
          resolve(protocol + '//127.0.0.1:' + port)
        })
      }),
    close() {
      engine.off?.('event', event)
      clearInterval(poll)
      clearInterval(ping)
      for (const res of clients.keys()) res.end()
      return new Promise((resolve) => {
        server.close(resolve)
        server.closeAllConnections()
      })
    },
  }
}
