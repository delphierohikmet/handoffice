/** Everything that is drawn, in floor units (x, y) and pixels of height (z). */
import { HAIR, SKIN, VENDOR_COLOR, hash, shade } from './palette.js'

export const U = 40
export const iso = (x, y, z = 0) => [(x - y) * U, ((x + y) * U) / 2 - z]
const DESK = 25

export function poly(c, points, fill) {
  c.beginPath()
  points.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])))
  c.closePath()
  c.fillStyle = fill
  c.fill()
}

export function box(c, x0, y0, x1, y1, z0, z1, [top, left, right]) {
  poly(c, [iso(x0, y1, z0), iso(x1, y1, z0), iso(x1, y1, z1), iso(x0, y1, z1)], left)
  poly(c, [iso(x1, y0, z0), iso(x1, y1, z0), iso(x1, y1, z1), iso(x1, y0, z1)], right)
  poly(c, [iso(x0, y0, z1), iso(x1, y0, z1), iso(x1, y1, z1), iso(x0, y1, z1)], top)
}

const oval = (c, x, y, rx, ry, fill) => {
  c.beginPath()
  c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2)
  c.fillStyle = fill
  c.fill()
}
const line = (c, pts, w, color) => {
  c.beginPath()
  pts.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])))
  Object.assign(c, { lineWidth: w, strokeStyle: color, lineCap: 'round', lineJoin: 'round' })
  c.stroke()
}

/** Text lying on the floor along the x axis. */
function floorText(c, text, x, y, size, color) {
  const [sx, sy] = iso(x, y)
  c.save()
  c.transform(1, 0.5, -1, 0.5, sx, sy)
  c.font = `700 ${size}px system-ui, sans-serif`
  c.textAlign = 'left'
  c.textBaseline = 'alphabetic'
  c.fillStyle = color
  c.fillText(text, 0, 0)
  c.restore()
}

export function room(c, plan, T, { clock, notes, dark }) {
  const { w, h } = plan,
    H = 104
  poly(c, [iso(0, 0), iso(w, 0), iso(w, h), iso(0, h)], T.floor)
  for (let y = 1; y < h; y++) line(c, [iso(0, y), iso(w, y)], 1, T.plank)
  poly(c, [iso(0, 0), iso(0, h), iso(0, h, H), iso(0, 0, H)], T.wallB)
  poly(c, [iso(0, 0), iso(w, 0), iso(w, 0, H), iso(0, 0, H)], T.wallA)
  for (const [a, b] of [
    [
      [0, h],
      [0, 0],
    ],
    [
      [0, 0],
      [w, 0],
    ],
  ]) {
    line(c, [iso(...a, H), iso(...b, H)], 5, T.trim)
    line(c, [iso(...a, 3), iso(...b, 3)], 3, T.trim)
  }
  for (let y = 1.4; y + 1.6 < h - 0.4; y += 2.6) wallPane(c, 0, y, 0, y + 1.6, T)
  for (let x = 4.2; x + 1.6 < w - 0.4; x += 2.6) wallPane(c, x, 0, x + 1.6, 0, T)
  wallClock(c, 3.4, T, clock)
  for (const p of plan.pods) {
    c.globalAlpha = T.rug
    poly(c, [iso(p.x, p.y), iso(p.x + p.w, p.y), iso(p.x + p.w, p.y + p.h), iso(p.x, p.y + p.h)], VENDOR_COLOR[p.vendor] || T.soft)
    c.globalAlpha = 1
    if (p.project) {
      const max = Math.floor((p.w * U) / 11)
      const label = p.project.length > max ? p.project.slice(0, max - 1) + '…' : p.project
      floorText(c, label, p.x + 0.15, p.y + p.h - 0.16, 17, dark ? 'rgba(255,255,255,.55)' : shadeOf(p.vendor))
    }
  }
  cabinet(c, 1.1, T, notes)
}

const shadeOf = (v) => shade(VENDOR_COLOR[v] || '#5b6670', 0.8)

function wallPane(c, x0, y0, x1, y1, T) {
  const q = (z0, z1, i, fill) => {
    const dx = (x1 - x0) * i,
      dy = (y1 - y0) * i
    poly(c, [iso(x0 + dx, y0 + dy, z0), iso(x1 - dx, y1 - dy, z0), iso(x1 - dx, y1 - dy, z1), iso(x0 + dx, y0 + dy, z1)], fill)
  }
  q(36, 86, 0, T.frame)
  q(40, 82, 0.06, T.window)
  const mx = (x0 + x1) / 2,
    my = (y0 + y1) / 2
  line(c, [iso(mx, my, 40), iso(mx, my, 82)], 2.5, T.frame)
}

function wallClock(c, x, T, at) {
  const [sx, sy] = iso(x, 0, 74),
    d = new Date(at)
  c.save()
  c.transform(1, 0.5, 0, 1, sx, sy)
  oval(c, 0, 0, 13, 13, T.trim)
  oval(c, 0, 0, 10.5, 10.5, T.paper)
  const hand = (turn, len, w) =>
    line(
      c,
      [
        [0, 0],
        [Math.sin(turn * 2 * Math.PI) * len, -Math.cos(turn * 2 * Math.PI) * len],
      ],
      w,
      T.ink,
    )
  hand(((d.getHours() % 12) + d.getMinutes() / 60) / 12, 5.5, 2)
  hand(d.getMinutes() / 60, 8, 1.4)
  c.restore()
}

/** The memory cabinet. Its drawers fill up with labels as notes are saved. */
function cabinet(c, x, T, notes) {
  const w = 1.5,
    d = 0.55,
    H = 72
  box(c, x, 0.05, x + w, 0.05 + d, 0, H, T.cabinet)
  for (let i = 0; i < 3; i++) {
    const z = 8 + i * 21,
      y = 0.05 + d
    poly(
      c,
      [iso(x + 0.08, y, z), iso(x + w - 0.08, y, z), iso(x + w - 0.08, y, z + 17), iso(x + 0.08, y, z + 17)],
      shade(T.cabinet[1], 1.12),
    )
    if (notes > i * 5) poly(c, [iso(x + 0.5, y, z + 8), iso(x + 1, y, z + 8), iso(x + 1, y, z + 14), iso(x + 0.5, y, z + 14)], T.paper)
    line(c, [iso(x + 0.62, y, z + 4), iso(x + 0.88, y, z + 4)], 2, T.metal)
  }
}

export function plant(c, x, y, T, t) {
  const [sx, sy] = iso(x, y)
  oval(c, sx, sy, 15, 7, T.shadow)
  for (const [i, a] of [-0.9, -0.45, 0, 0.4, 0.85].entries()) {
    const sway = Math.sin(t / 1900 + i) * 0.03,
      len = 32 + (i % 2) * 9
    c.save()
    c.translate(sx, sy - 17)
    c.rotate(a + sway)
    oval(c, 0, -len / 2, 5.5, len / 2, i % 2 ? T.leaf : shade(T.leaf, 0.84))
    c.restore()
  }
  poly(
    c,
    [
      [sx - 10, sy - 20],
      [sx + 10, sy - 20],
      [sx + 7, sy + 1],
      [sx - 7, sy + 1],
    ],
    T.pot,
  )
}

export function folder(c, sx, sy, T, { rules = 0, done = false, size = 1 } = {}) {
  c.save()
  c.translate(sx, sy)
  c.scale(size, size)
  poly(
    c,
    [
      [-13, -3],
      [-5, -7],
      [-1, -5],
      [13, 2],
      [1, 9],
      [-13, 2],
    ],
    T.folderDark,
  )
  poly(
    c,
    [
      [-13, 0],
      [1, -7],
      [14, 0],
      [0, 7],
    ],
    T.paper,
  )
  poly(
    c,
    [
      [-13, -2],
      [1, -9],
      [14, -2],
      [0, 5],
    ],
    T.folder,
  )
  if (done)
    line(
      c,
      [
        [-5, -2],
        [-1, 0],
        [6, -5],
      ],
      2.4,
      T.ok,
    )
  else if (rules)
    poly(
      c,
      [
        [-6, -2],
        [1, -5.5],
        [6, -3],
        [-1, 0.5],
      ],
      T.rule,
    )
  c.restore()
}

/** Appearance comes from the id, so the same agent always looks the same. */
export function look(agent) {
  const n = hash(agent.id)
  const base = VENDOR_COLOR[agent.vendor] || '#5b6670'
  return {
    shirt: agent.parentId ? shade(base, 1.22 + (n % 3) * 0.12) : base,
    dark: shade(base, 0.72),
    skin: SKIN[(n >>> 3) % SKIN.length],
    hair: HAIR[(n >>> 7) % HAIR.length],
    style: (n >>> 11) % 6,
    glasses: (n >>> 15) % 4 === 0,
    beard: (n >>> 18) % 5 === 0,
    phase: n % 5000,
  }
}

function head(c, x, y, L, { t, lookX = 0, lookY = 0, mood = 'calm' }) {
  if (L.style === 1) {
    oval(c, x, y + 4, 13.5, 15, L.hair)
  }
  if (L.style === 4) oval(c, x + 8, y - 11, 5.5, 5.5, L.hair)
  c.fillStyle = shade(L.skin, 0.84)
  c.fillRect(x - 3.5, y + 7, 7, 8)
  oval(c, x, y, 11, 12, L.skin)
  oval(c, x + 10.6, y + 1, 2.2, 3, L.skin)
  c.save()
  c.beginPath()
  c.rect(x - 16, y - 20, 32, L.style === 2 ? 13.5 : 16)
  c.clip()
  oval(c, x + 0.8, y - 1.5, 12.2, 12.6, L.hair)
  c.restore()
  if (L.style === 3)
    for (const [dx, dy, r] of [
      [-9, -5, 5],
      [-5, -10, 5.5],
      [1, -12, 6],
      [7, -10, 5.5],
      [10.5, -5, 5],
    ])
      oval(c, x + dx, y + dy, r, r, L.hair)
  if (L.style === 5)
    poly(
      c,
      [
        [x - 12, y - 4],
        [x - 9, y - 13],
        [x + 6, y - 13],
        [x + 2, y - 5],
        [x - 6, y - 2],
      ],
      L.hair,
    )
  else if (L.style !== 3) oval(c, x - 1.5, y - 3.2, 8.5, 3.6, L.skin)
  if (L.beard) {
    c.save()
    c.beginPath()
    c.rect(x - 14, y + 4, 28, 12)
    c.clip()
    oval(c, x, y + 0.5, 11, 12.2, L.hair)
    c.restore()
    oval(c, x - 1.5, y + 5, 4.5, 2.6, L.skin)
  }
  const blink = (t + L.phase) % 4300 < 120,
    ex = x - 1.6 + lookX,
    ey = y + 0.6 + lookY
  for (const dx of [-4.2, 4.2])
    blink
      ? line(
          c,
          [
            [ex + dx - 1.4, ey],
            [ex + dx + 1.4, ey],
          ],
          1.2,
          '#1d1a18',
        )
      : oval(c, ex + dx, ey, 1.35, 1.7, '#1d1a18')
  if (L.glasses)
    for (const dx of [-4.2, 4.2]) {
      c.beginPath()
      c.arc(ex + dx, ey, 3.5, 0, 7)
      c.lineWidth = 1.1
      c.strokeStyle = '#1d1a18'
      c.stroke()
    }
  c.beginPath()
  c.lineWidth = 1.3
  c.strokeStyle = shade(L.skin, 0.5)
  if (mood === 'happy') c.arc(x - 1.6, y + 4, 3, 0.25, Math.PI - 0.25)
  else if (mood === 'sad') c.arc(x - 1.6, y + 8, 2.8, Math.PI + 0.4, -0.4)
  else {
    c.moveTo(x - 3.6, y + 6)
    c.lineTo(x + 0.6, y + 6)
  }
  c.stroke()
}

export function chair(c, x, y, T) {
  const [sx, sy] = iso(x, y - 0.42)
  oval(c, sx, sy + 1, 17, 8, T.shadow)
  line(
    c,
    [
      [sx, sy],
      [sx, sy - 14],
    ],
    4,
    T.metal,
  )
  c.beginPath()
  c.roundRect(sx - 13, sy - 44, 26, 30, 7)
  c.fillStyle = T.chair
  c.fill()
}

export function sitting(c, x, y, L, status, t) {
  const [sx, sy] = iso(x, y - 0.32)
  const p = t + L.phase,
    working = status === 'working'
  const breathe = Math.sin(p / 720) * 0.7,
    lean = status === 'stalled' ? 5 : 0
  const top = sy - 45 + breathe + lean
  c.beginPath()
  c.roundRect(sx - 13, top, 26, 40, [11, 11, 5, 5])
  c.fillStyle = L.shirt
  c.fill()
  const tap = working ? Math.sin(p / 62) * 2 : 0,
    tap2 = working ? Math.sin(p / 62 + 2.2) * 2 : 0
  const [hx, hy] = iso(x - 0.02, y + 0.2, DESK + 1)
  if (status === 'waiting') {
    const wave = Math.sin(p / 260) * 3
    line(
      c,
      [
        [sx + 11, top + 9],
        [sx + 19, top - 4],
        [sx + 19 + wave, top - 21],
      ],
      7,
      L.shirt,
    )
    oval(c, sx + 19 + wave, top - 24, 4.2, 4.6, L.skin)
  } else {
    line(
      c,
      [
        [sx + 11, top + 10],
        [sx + 15, top + 22],
        [hx + 9, hy - 3 + tap],
      ],
      7,
      L.dark,
    )
    oval(c, hx + 8, hy - 2 + tap, 3.8, 3.2, L.skin)
  }
  line(
    c,
    [
      [sx - 11, top + 10],
      [sx - 15, top + 21],
      [hx - 8, hy - 3 + tap2],
    ],
    7,
    L.dark,
  )
  oval(c, hx - 7, hy - 2 + tap2, 3.8, 3.2, L.skin)
  const glance = working && p % 6200 > 5200
  head(c, sx - 0.5, top - 11 + lean * 0.8, L, {
    t,
    lookX: status === 'waiting' ? 0.4 : glance ? 2 : -0.6,
    lookY: working && !glance ? 1.6 : status === 'stalled' ? 2.2 : 0,
    mood: status === 'done' || status === 'waiting' ? 'happy' : status === 'error' || status === 'stalled' ? 'sad' : 'calm',
  })
}

export function desk(c, x, y, agent, T, t, folders) {
  const x0 = x - 0.88,
    x1 = x + 0.88,
    y1 = y + 0.74
  poly(c, [iso(x0, y), iso(x1 + 0.12, y), iso(x1 + 0.12, y1 + 0.12), iso(x0, y1 + 0.12)], T.shadow)
  box(c, x0, y, x1, y1, 0, DESK, [T.deskTop, T.deskA, T.deskB])
  poly(c, [iso(x0 + 0.12, y1, 5), iso(x1 - 0.12, y1, 5), iso(x1 - 0.12, y1, DESK - 5), iso(x0 + 0.12, y1, DESK - 5)], shade(T.deskA, 0.93))
  const accent = VENDOR_COLOR[agent.vendor] || '#5b6670',
    off = agent.status === 'away'
  const ly = y + 0.42
  poly(
    c,
    [iso(x - 0.3, ly - 0.3, DESK + 1), iso(x + 0.3, ly - 0.3, DESK + 1), iso(x + 0.3, ly, DESK + 1), iso(x - 0.3, ly, DESK + 1)],
    T.metal,
  )
  if (!off) {
    poly(
      c,
      [
        iso(x - 0.32, ly + 0.04, DESK + 1),
        iso(x + 0.32, ly + 0.04, DESK + 1),
        iso(x + 0.32, ly + 0.12, DESK + 20),
        iso(x - 0.32, ly + 0.12, DESK + 20),
      ],
      T.lid,
    )
    const [mx, my] = iso(x, ly + 0.08, DESK + 10.5)
    oval(c, mx, my, 3.2, 3.2, agent.status === 'error' ? '#e0513a' : accent)
  }
  if (agent.status === 'done') {
    const [cx, cy] = iso(x - 0.62, y + 0.5, DESK)
    poly(
      c,
      [
        [cx - 4, cy - 9],
        [cx + 4, cy - 9],
        [cx + 3, cy],
        [cx - 3, cy],
      ],
      T.paper,
    )
    oval(c, cx, cy - 9, 4, 1.8, '#6b4a33')
    for (let i = 0; i < 2; i++) {
      const k = (t / 1600 + i * 0.5) % 1
      c.globalAlpha = 0.4 * (1 - k)
      oval(c, cx + Math.sin(k * 6 + i) * 2, cy - 13 - k * 12, 1.8, 2.6, T.soft)
      c.globalAlpha = 1
    }
  }
  folders.slice(0, 3).forEach((f, i) => {
    const [fx, fy] = iso(x + 0.6, y + 0.4, DESK + 3 + i * 5)
    folder(c, fx, fy, T, f)
  })
}

export function walking(c, p, L, T, t, carrying) {
  const [sx, sy] = iso(p.x, p.y),
    step = Math.sin(t / 95),
    bob = Math.abs(Math.cos(t / 95)) * 2.2
  oval(c, sx, sy, 12, 5.5, T.shadow)
  line(
    c,
    [
      [sx - 4, sy - 21],
      [sx - 4 + step * 5, sy - 2 - Math.max(0, step) * 3],
    ],
    7,
    '#38434a',
  )
  line(
    c,
    [
      [sx + 4, sy - 21],
      [sx + 4 - step * 5, sy - 2 - Math.max(0, -step) * 3],
    ],
    7,
    '#2d373d',
  )
  const top = sy - 53 - bob
  c.beginPath()
  c.roundRect(sx - 12, top, 24, 36, [11, 11, 6, 6])
  c.fillStyle = L.shirt
  c.fill()
  const side = p.dx - p.dy < 0 ? -1 : 1
  head(c, sx, top - 11, L, { t, lookX: side * 1.8, mood: 'happy' })
  if (carrying) {
    folder(c, sx + side * 6, top + 21, T, { ...carrying, size: 1.25 })
    line(
      c,
      [
        [sx - 11, top + 10],
        [sx - 12, top + 20],
        [sx + side * 6 - 9, top + 23],
      ],
      6.5,
      L.dark,
    )
    line(
      c,
      [
        [sx + 11, top + 10],
        [sx + 13, top + 20],
        [sx + side * 6 + 10, top + 23],
      ],
      6.5,
      L.dark,
    )
  } else {
    line(
      c,
      [
        [sx - 11, top + 10],
        [sx - 14 - step * 4, top + 27],
      ],
      6.5,
      L.dark,
    )
    line(
      c,
      [
        [sx + 11, top + 10],
        [sx + 14 - step * 4, top + 27],
      ],
      6.5,
      L.dark,
    )
  }
}

/** The handoff table: folders for "anyone", or for a colleague who is not in the office. */
export function table(c, x, y, T, folders) {
  poly(c, [iso(x - 0.7, y - 0.5), iso(x + 0.8, y - 0.5), iso(x + 0.8, y + 0.65), iso(x - 0.7, y + 0.65)], T.shadow)
  box(c, x - 0.7, y - 0.5, x + 0.7, y + 0.5, 0, 22, [T.deskTop, T.deskA, T.deskB])
  folders.slice(0, 6).forEach((f, i) => {
    const [fx, fy] = iso(x + (i % 2 ? 0.3 : -0.3), y, 25 + Math.floor(i / 2) * 5)
    folder(c, fx, fy, T, f)
  })
}
