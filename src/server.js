import http from 'node:http'
import { networkInterfaces } from 'node:os'
import { timingSafeEqual } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { realpathSync, readFileSync } from 'node:fs'
import { join, sep, extname } from 'node:path'
import { redact } from './redact.js'
import { check, UserError, vendors } from './errors.js'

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
const actor = { kind: 'human', name: 'human' }
async function body(req) {
  check(
    /^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? ''),
    'Expected application/json',
    415,
  )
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
export function createServer({
  office,
  handoffs: h,
  memory,
  jobs,
  token,
  lan = false,
  port = 0,
  demo = false,
  version,
}) {
  const addresses = lan
    ? Object.values(networkInterfaces())
        .flat()
        .filter((n) => !n.internal && n.family === 'IPv4')
        .map((n) => n.address)
    : []
  const clients = new Map()
  let poll,
    ping,
    last = -Infinity,
    snapshot,
    key
  function state() {
    const now = Date.now()
    return redact({
      now,
      version,
      demo,
      home: h.home,
      agents: office.agents(now),
      handoffs: h.list().slice(0, 100),
      jobs: jobs.list().slice(0, 20),
      folders: office.folders(),
      vendors: Object.fromEntries(
        vendors.map((v) => {
          const runnable = jobs.runnable(v)
          return [
            v,
            { found: !!office.adapters?.find((a) => a.vendor === v)?.found() || runnable, runnable },
          ]
        }),
      ),
      memoryCount: memory.count(),
    })
  }
  function broadcast() {
    if (!clients.size) return
    if (performance.now() - last >= 1500) {
      last = performance.now()
      try {
        snapshot = state()
        key = JSON.stringify({ ...snapshot, now: 0 })
      } catch {
        return
      }
    }
    for (const [res, prev] of clients)
      if (snapshot && prev !== key && !res.writableNeedDrain) {
        res.write('event: state\ndata: ' + JSON.stringify(snapshot) + '\n\n')
        clients.set(res, key)
      }
  }
  function stream(res) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
    res.flushHeaders()
    clients.set(res, null)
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
  const secret = Buffer.from(token || '')
  function authorized(value) {
    const candidate = Buffer.from(value ?? '')
    return secret.length > 0 && candidate.length === secret.length && timingSafeEqual(secret, candidate)
  }
  const server = http.createServer(async (req, res) => {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data: blob:; media-src blob:; style-src 'self' 'unsafe-inline'",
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
      const local = req.socket.remoteAddress === '127.0.0.1'
      const hosts = ['localhost', '127.0.0.1', ...addresses].map((a) => a + ':' + port)
      check(
        hosts.includes(host) && (!Object.hasOwn(req.headers, 'origin') || origin === 'http://' + host),
        'Forbidden host or origin',
        403,
      )
      check(req.url.startsWith('/') && !req.url.startsWith('//'), 'Invalid URL')
      const url = new URL(req.url, 'http://' + host),
        q = url.searchParams,
        path = url.pathname
      const method = req.method
      if (lan && path === '/' && method === 'GET' && q.has('token')) {
        check(authorized(q.get('token')), 'Invalid token', 403)
        res.writeHead(302, {
          Location: '/',
          'Set-Cookie':
            'handoffice=' + encodeURIComponent(token) + '; Path=/; HttpOnly; SameSite=Strict',
        })
        return res.end()
      }
      if (!local) {
        const cookie = /(?:^|;\s*)handoffice=([^;]*)/.exec(req.headers.cookie ?? '')
        check(lan && cookie && authorized(decodeURIComponent(cookie[1])), 'Pairing required', 403)
      }
      check(['GET', 'POST', 'PUT', 'DELETE'].includes(method), 'Method not allowed', 405)
      const data = method === 'GET' ? null : await body(req)
      const route = method + ' ' + path
      const send = (value) => json(redact(value))
      if (route === 'GET /api/state') return json(state())
      if (route === 'GET /api/stream') return stream(res)
      if (route === 'GET /api/day') {
        const date = q.get('date')
        check(
          /^\d{4}-\d\d-\d\d$/.test(date) &&
            Number.isFinite(Date.parse(date)) &&
            new Date(date).toISOString().startsWith(date),
          'Invalid date',
        )
        return send(office.day(date, h.list()))
      }
      if (route === 'GET /api/pair') {
        check(local, 'Loopback only', 403)
        return json({
          url:
            lan && addresses.length && secret.length
              ? 'http://' + addresses[0] + ':' + port + '/?token=' + encodeURIComponent(token)
              : null,
        })
      }
      if (route === 'POST /api/handoffs') return send(h.create(data, actor))
      const card = /^\/api\/handoffs\/([^/]+)\/(.+)$/.exec(path)
      if (card) {
        const [, id, action] = card
        if (method === 'GET' && action === 'brief') return send({ text: h.brief(id) })
        if (method === 'POST') {
          if (action === 'accept') return send(h.accept(id, actor))
          if (['complete', 'decline'].includes(action)) return send(h[action](id, data, actor))
          if (action === 'rules') return send(h.addRule(id, data.text, actor))
          const release = /^rules\/([^/]+)\/release$/.exec(action)
          if (release) return send(h.releaseRule(id, release[1], data.reason, actor))
        }
      }
      if (route === 'GET /api/memory') {
        const project = q.get('project')
        return send({
          notes: q.get('q') ? memory.search(q.get('q'), { project }) : memory.list({ project }),
        })
      }
      if (route === 'POST /api/memory') return send(memory.add(data, actor))
      const note = /^\/api\/memory\/([^/]+)$/.exec(path)
      if (note && method === 'PUT') return send(memory.update(note[1], data, actor))
      if (note && method === 'DELETE') return send(memory.remove(note[1]))
      const stop = /^POST \/api\/jobs\/([^/]+)\/stop$/.exec(route)
      if (stop || route === 'POST /api/jobs') {
        check(!demo, 'The demo does not run real agents.', 409)
        return send(stop ? jobs.stop(stop[1]) : jobs.start(data, office.folders()))
      }
      if (method === 'GET' && !path.startsWith('/api/')) {
        const name = decodeURIComponent(path.slice(1)) || 'index.html'
        check(!/[\\:\0]/.test(name) && !name.split('/').includes('..'), 'Invalid path')
        const file = realpathSync(join(web, name))
        check(file.startsWith(web + sep) && types[extname(file)], 'Not found', 404)
        const bytes = readFileSync(file)
        res.setHeader('Content-Type', types[extname(file)])
        return res.end(bytes)
      }
      throw new UserError('Not found', 404)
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
          resolve('http://127.0.0.1:' + port)
        })
      }),
    close() {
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
