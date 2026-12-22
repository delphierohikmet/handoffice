import { THEME, VENDOR_COLOR, VENDOR_NAME } from './palette.js'
import { along, length, plan as makePlan, route, seated } from './layout.js'
import { t as say, tn } from './words.js'
import { U, chair, desk, iso, look, plant, room, sitting, table, walking } from './draw.js'

const SPEED = 3.4 // floor units per second
const PAUSE = 900 // ms at the other desk
const FRAME = 1000 / 32
const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif'
const OPEN = new Set(['open', 'accepted'])
const live = (h) => (h.rules || []).filter((r) => !r.released).length

/** The office itself. Time is passed in, so the same code draws the live view and the replay video. */
export class OfficeScene {
  constructor({ theme = 'light', reducedMotion = false } = {}) {
    Object.assign(this, {
      theme,
      reducedMotion,
      state: null,
      plan: null,
      walks: [],
      selected: null,
      hits: [],
      born: new Map(),
      looks: new Map(),
      at: 0,
    })
  }

  setState(state) {
    const first = !this.state
    const before = new Map((this.state?.handoffs || []).map((h) => [h.id, h]))
    this.state = state
    this.people = seated(state.agents, { now: state.now })
    const key = this.people.map((a) => `${a.id}:${a.parentId}:${a.project}`).join('|')
    if (key !== this.key || !this.plan) {
      this.key = key
      this.plan = makePlan(this.people)
      this.tablePos = { x: this.plan.w - 1.3, y: 0.9 }
    }
    const ids = new Set(this.people.map((a) => a.id))
    for (const id of this.born.keys()) if (!ids.has(id)) this.born.delete(id)
    for (const a of this.people) {
      if (!this.born.has(a.id)) this.born.set(a.id, first ? -1e6 : this.at)
      if (!this.looks.has(a.id)) this.looks.set(a.id, look(a))
    }
    this.walks = this.walks.filter((w) => ids.has(w.who))
    if (first || this.reducedMotion) return
    for (const h of state.handoffs || []) {
      const old = before.get(h.id)
      if (!old && h.status !== 'done' && h.status !== 'declined') this.walk(h, this.sender(h), this.home(h))
      else if (old?.status === 'open' && h.status === 'accepted') {
        const was = this.home({ ...h, status: 'open' }),
          now = this.home(h)
        if (was === 'table' && now !== 'table') this.walk(h, now, 'table', true)
      }
    }
  }

  main(vendor, cwd) {
    const all = this.people.filter((a) => a.vendor === vendor && !a.computer && a.status !== 'away') // handoffs belong to this computer
    const mains = all.filter((a) => !a.parentId)
    return (mains.find((a) => a.cwd && a.cwd === cwd) || mains[0] || all[0])?.id
  }

  sender(h) {
    return this.people.some((a) => a.id === h.fromAgentId) ? h.fromAgentId : this.main(h.from, h.cwd)
  }

  /** Where a handoff lies: on the desk of whoever has it, else on the table. */
  home(h) {
    const by = h.status === 'open' ? h.to : h.acceptedBy || h.to
    return this.main(by, h.cwd) || 'table'
  }

  walk(h, who, to, fetch = false) {
    const a = this.plan.desks.get(who),
      b = to === 'table' ? this.tablePos : this.plan.desks.get(to)
    if (!a || !b || who === to || this.walks.some((w) => w.who === who)) return
    const path = route(a, b)
    this.walks.push({
      id: h.id,
      who,
      to,
      fetch,
      path,
      start: this.at,
      time: (length(path) / SPEED) * 1000,
      title: h.title,
      rules: live(h),
      toName: to === 'table' ? say('the handoff table') : VENDOR_NAME[h.to] || say('a colleague'),
    })
  }

  /** Advance to time `t` (ms) and draw into a w by h box of CSS pixels. */
  draw(c, w, h, t, { inset = {} } = {}) {
    this.at = t
    const T = THEME[this.theme] || THEME.light
    c.fillStyle = T.room
    c.fillRect(0, 0, w, h)
    this.hits = []
    if (!this.state) return
    this.walks = this.walks.filter((k) => t - k.start < k.time * 2 + PAUSE)
    const P = this.plan,
      pad = 14,
      top = (inset.top || 0) + 6,
      bottom = (inset.bottom || 0) + 12
    const W = (P.w + P.h) * U,
      H = ((P.w + P.h) * U) / 2 + 112
    const s = Math.min((w - pad * 2) / W, (h - top - bottom) / H, 1.9)
    const ox = w / 2 - (((P.w - P.h) * U) / 2) * s,
      oy = top + (h - top - bottom - H * s) / 2 + 110 * s
    const screen = (x, y, z) => {
      const p = iso(x, y, z)
      return [ox + p[0] * s, oy + p[1] * s]
    }
    c.save()
    c.translate(ox, oy)
    c.scale(s, s)
    room(c, P, T, { clock: this.state.now, notes: this.state.memoryCount || 0, dark: this.theme === 'dark' })
    const lying = this.folders()
    const items = [
      { d: this.tablePos.x + this.tablePos.y, go: () => table(c, this.tablePos.x, this.tablePos.y, T, lying.get('table') || []) },
      { d: 0.7 + P.h - 0.6, go: () => plant(c, 0.7, P.h - 0.6, T, t) },
      { d: P.w - 0.5 + 2.6, go: () => plant(c, P.w - 0.5, 2.6, T, t + 700) },
    ]
    const bubbles = []
    for (const a of this.people) {
      const p = P.desks.get(a.id),
        L = this.looks.get(a.id),
        away = this.walks.some((k) => k.who === a.id) || a.status === 'away'
      items.push({
        d: p.x + p.y,
        go: () => {
          const k = Math.min(1, (t - this.born.get(a.id)) / 450)
          c.globalAlpha = Math.max(0, k)
          chair(c, p.x, p.y, T)
          if (!away) sitting(c, p.x, p.y, L, a.status, this.reducedMotion ? 1000 : t)
          desk(c, p.x, p.y, a, T, t, lying.get(a.id) || [])
          c.globalAlpha = 1
        },
      })
    }
    for (const k of this.walks) {
      const pos = this.position(k, t),
        L = this.looks.get(k.who)
      items.push({ d: pos.x + pos.y + 0.05, go: () => walking(c, pos, L, T, pos.moving ? t : 0, pos.carrying && { rules: k.rules }) })
      if (pos.carrying)
        bubbles.push({
          at: screen(pos.x, pos.y, 84),
          text: k.title,
          sub: k.rules ? tn('{n} rule carried', '{n} rules carried', k.rules) : say('For {name}', { name: k.toName }),
          rule: !!k.rules,
          key: 'handoff',
        })
    }
    for (const i of items.sort((a, b) => a.d - b.d)) i.go()
    c.restore()
    this.labels(c, T, s, screen, w, h, bubbles, lying)
  }

  position(k, t) {
    const e = t - k.start,
      L = length(k.path)
    if (e < k.time) return { ...along(k.path, (L * e) / k.time), moving: true, carrying: !k.fetch }
    if (e < k.time + PAUSE) return { ...k.path.at(-1), dx: -1, dy: 0, moving: false, carrying: e < k.time + PAUSE / 2 ? !k.fetch : k.fetch }
    const back = along([...k.path].reverse(), (L * (e - k.time - PAUSE)) / k.time)
    return { ...back, moving: true, carrying: k.fetch }
  }

  folders() {
    const out = new Map(),
      moving = new Set(this.walks.filter((k) => k.fetch || this.at - k.start < k.time + PAUSE / 2).map((k) => k.id))
    for (const h of this.state.handoffs || []) {
      if (!OPEN.has(h.status) || moving.has(h.id)) continue
      const at = this.home(h)
      if (!out.has(at)) out.set(at, [])
      out.get(at).push({ id: h.id, rules: live(h) })
    }
    return out
  }

  labels(c, T, s, screen, w, h, bubbles, lying) {
    const small = Math.max(11, Math.min(14, 13 * s)),
      placed = []
    for (const [at, list] of lying) {
      const p = at === 'table' ? this.tablePos : this.plan.desks.get(at)
      if (!p) continue
      const [x, y] = screen(p.x + (at === 'table' ? 0 : 0.6), p.y + (at === 'table' ? 0 : 0.4), 28)
      this.hits.push({ handoff: list[0].id, x: x - 16, y: y - 16, w: 32, h: 28 })
    }
    c.textBaseline = 'middle'
    for (const a of this.people) {
      const p = this.plan.desks.get(a.id),
        [x, y] = screen(p.x + 0.95, p.y + 0.55, 0),
        on = a.id === this.selected
      c.font = `650 ${small}px ${FONT}`
      const name = fit(c, a.name, 3 * U * s),
        tw = c.measureText(name).width + 24
      c.globalAlpha = a.status === 'away' ? 0.5 : 1
      plate(c, x - tw / 2, y - 1, tw, small + 9, 4, on ? T.ink : T.paper)
      placed.push({ x: x - tw / 2, y: y - 1, w: tw, h: small + 9 })
      c.beginPath()
      c.arc(x - tw / 2 + 9, y + small / 2 + 3.5, 3.4, 0, 7)
      c.fillStyle = VENDOR_COLOR[a.vendor] || T.soft
      c.fill()
      c.textAlign = 'left'
      c.fillStyle = on ? T.paper : T.ink
      c.fillText(name, x - tw / 2 + 17, y + small / 2 + 4)
      c.globalAlpha = 1
      const [bx, by] = screen(p.x, p.y - 0.3, 0)
      this.hits.push({ agent: a.id, x: bx - 34 * s, y: by - 82 * s, w: 68 * s, h: y + small + 10 - (by - 82 * s) })
      if (a.status === 'away' || this.walks.some((k) => k.who === a.id)) continue
      const text =
        { waiting: say('Your turn'), stalled: say('Stopped midway'), error: say('Hit an error') }[a.status] ||
        (a.status === 'working' ? a.now : '')
      if (text) bubbles.push({ at: screen(p.x, p.y - 0.32, 74), text, key: a.status, bold: a.status !== 'working' })
    }
    const order = { handoff: 0, waiting: 1, error: 2, working: 3, stalled: 4 }
    for (const b of bubbles.sort((m, n) => order[m.key] - order[n.key])) {
      c.font = `${b.bold || b.sub ? 650 : 450} ${small}px ${FONT}`
      const rows = wrap(c, b.text, Math.max(118, 128 * s), 2)
      let bw = Math.max(...rows.map((r) => c.measureText(r).width))
      c.font = `650 ${small - 1}px ${FONT}`
      if (b.sub) bw = Math.max(bw, c.measureText(b.sub).width + (b.rule ? 10 : 0))
      bw += 18
      const lh = small + 4,
        bh = rows.length * lh + (b.sub ? lh + 5 : 0) + 9
      const y = Math.max(4, b.at[1] - bh - 7)
      const clear = (x) => !placed.some((q) => x < q.x + q.w + 3 && x + bw + 3 > q.x && y < q.y + q.h + 3 && y + bh + 3 > q.y)
      const x = [0.5, 0.2, 0.8].map((k) => Math.max(4, Math.min(w - bw - 4, b.at[0] - bw * k))).find(clear)
      if (x === undefined) continue
      placed.push({ x, y, w: bw, h: bh })
      plate(c, x, y, bw, bh, 6, T.paper)
      c.beginPath()
      c.moveTo(b.at[0] - 5, y + bh - 0.5)
      c.lineTo(b.at[0] + 5, y + bh - 0.5)
      c.lineTo(b.at[0], y + bh + 6)
      c.fillStyle = T.paper
      c.fill()
      c.textAlign = 'left'
      c.fillStyle = b.key === 'error' ? T.rule : T.ink
      c.font = `${b.bold || b.sub ? 650 : 450} ${small}px ${FONT}`
      rows.forEach((r, i) => c.fillText(r, x + 9, y + 5 + lh * (i + 0.5)))
      if (b.sub) {
        c.font = `650 ${small - 1}px ${FONT}`
        const ty = y + 7 + lh * rows.length
        if (b.rule) plate(c, x + 7, ty, c.measureText(b.sub).width + 10, lh + 2, 2, T.rule)
        c.fillStyle = b.rule ? '#fff' : T.soft
        c.fillText(b.sub, x + (b.rule ? 12 : 9), ty + lh / 2 + 1.5)
      }
    }
  }

  hit(x, y) {
    const inside = (q) => x >= q.x && x <= q.x + q.w && y >= q.y && y <= q.y + q.h
    return this.hits.find((q) => q.handoff && inside(q)) || this.hits.filter((q) => q.agent && inside(q)).at(-1) || null
  }
}

function plate(c, x, y, w, h, r, fill) {
  c.beginPath()
  c.roundRect(x, y, w, h, r)
  c.fillStyle = fill
  c.fill()
}

export function fit(c, text, max) {
  text = String(text || '')
  if (c.measureText(text).width <= max) return text
  const chars = [...text]
  while (chars.length > 1 && c.measureText(chars.join('') + '…').width > max) chars.pop()
  return chars.join('').trimEnd() + '…'
}

export function wrap(c, text, max, rows) {
  const out = []
  let row = ''
  for (const word of String(text || '').split(/\s+/)) {
    const next = row ? `${row} ${word}` : word
    if (!row || c.measureText(next).width <= max) row = next
    else {
      out.push(row)
      row = word
    }
  }
  if (row) out.push(row)
  if (out.length > rows) out.splice(rows - 1, out.length, out.slice(rows - 1).join(' '))
  return out.map((r) => fit(c, r, max))
}

export function createScene(canvas, { theme = 'light', reducedMotion = false, onSelect = () => {}, onSelectHandoff = () => {} } = {}) {
  const c = canvas.getContext('2d'),
    office = new OfficeScene({ theme, reducedMotion })
  let raf = 0,
    last = 0,
    gone = false
  const paint = (t) => {
    const w = canvas.clientWidth,
      h = canvas.clientHeight,
      dpr = Math.min(devicePixelRatio || 1, 2)
    if (!w || !h) return
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
    }
    c.setTransform(dpr, 0, 0, dpr, 0, 0)
    office.draw(c, w, h, t)
  }
  const loop = (t) => {
    if (gone) return
    raf = requestAnimationFrame(loop)
    if (t - last < FRAME - 2) return
    last = t
    paint(t)
  }
  const still = () => {
    if (reducedMotion && !gone) paint(performance.now())
  }
  const spot = (e) => {
    const r = canvas.getBoundingClientRect()
    return office.hit(e.clientX - r.left, e.clientY - r.top)
  }
  const click = (e) => {
    const q = spot(e)
    q?.handoff ? onSelectHandoff(q.handoff) : onSelect(q?.agent || null)
  }
  const move = (e) => {
    canvas.style.cursor = spot(e) ? 'pointer' : ''
  }
  canvas.addEventListener('click', click)
  canvas.addEventListener('pointermove', move)
  const watch = new ResizeObserver(still)
  watch.observe(canvas)
  if (!reducedMotion) raf = requestAnimationFrame(loop)
  return {
    setState(s) {
      office.setState(s)
      still()
    },
    setTheme(v) {
      office.theme = v
      still()
    },
    select(id) {
      office.selected = id
      still()
    },
    destroy() {
      gone = true
      cancelAnimationFrame(raf)
      watch.disconnect()
      canvas.removeEventListener('click', click)
      canvas.removeEventListener('pointermove', move)
    },
  }
}
