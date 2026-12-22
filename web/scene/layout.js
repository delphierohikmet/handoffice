/** Floor plan: pure functions, no canvas. Units are floor units; one desk cell is CELL_X by CELL_Y. */
export const CELL_X = 3
export const CELL_Y = 2.9
const GAP = 0.7
const STRIP = 0.55 // front edge of the rug, where the project name is written
const MARGIN = 1.1
const MAX_PEOPLE = 18

const STAY = 2 * 3600000 // how long someone keeps their desk after the last sign of work

const LIVE = new Set(['working', 'waiting', 'quiet'])
const weight = (a) => (LIVE.has(a.status) ? 2 : a.status === 'away' ? 1 : 0)

/** Who gets a desk: everyone active first, then the most recent of the rest. */
export function seated(agents, { max = MAX_PEOPLE, now = 0 } = {}) {
  const here = agents.filter((a) => weight(a) || !(now - a.lastAt > STAY))
  agents = here.length ? here : [...agents].sort((a, b) => b.lastAt - a.lastAt).slice(0, 3)
  const byId = new Map(agents.map((a) => [a.id, a]))
  const ranked = [...agents].sort((a, b) => weight(b) - weight(a) || (b.lastAt || 0) - (a.lastAt || 0))
  const chosen = new Set()
  for (const a of ranked) {
    const need = [a, byId.get(a.parentId)].filter((x) => x && !chosen.has(x.id))
    if (chosen.size + need.length > max) continue
    for (const x of need) chosen.add(x.id)
  }
  return agents.filter((a) => chosen.has(a.id))
}

/** Main session first, its sub-agents beside it. A sub-agent whose parent is not here gets its own pod. */
export function pods(agents) {
  const ids = new Set(agents.map((a) => a.id))
  const root = (a) => {
    const seen = new Set()
    while (a.parentId && ids.has(a.parentId) && !seen.has(a.id)) {
      seen.add(a.id)
      a = agents.find((x) => x.id === a.parentId)
    }
    return a.id
  }
  const map = new Map()
  for (const a of agents) {
    const r = root(a)
    if (!map.has(r)) map.set(r, [])
    if (a.id === r) map.get(r).unshift(a)
    else map.get(r).push(a)
  }
  return [...map.values()]
}

const columns = (n) => (n <= 1 ? 1 : n <= 4 ? 2 : n <= 9 ? 3 : 4)

function pack(list, limit) {
  let x = 0,
    y = 0,
    rowH = 0,
    w = 0
  const out = []
  for (const people of list) {
    const cols = columns(people.length)
    const pw = cols * CELL_X,
      ph = Math.ceil(people.length / cols) * CELL_Y + STRIP
    if (x && x + pw > limit) {
      x = 0
      y += rowH + GAP
      rowH = 0
    }
    out.push({ people, cols, x, y, w: pw, h: ph })
    x += pw + GAP
    rowH = Math.max(rowH, ph)
    w = Math.max(w, x - GAP)
  }
  return { pods: out, w, h: y + rowH }
}

/** Returns {w, h, pods:[{x,y,w,h,project,vendor}], desks:Map(id -> {x,y})} with the origin at the back corner of the room. */
export function plan(agents) {
  const list = pods(agents)
  let best = null
  for (let limit = CELL_X; limit <= CELL_X * 9; limit += CELL_X) {
    const p = pack(list, limit)
    // An isometric floor is as wide on screen as w + h, so the smallest sum gives the biggest people.
    const score = p.w + p.h + Math.abs(p.w - p.h) * 0.12
    if (!best || score < best.score) best = { ...p, score }
  }
  const desks = new Map()
  const placed = (best?.pods || []).map((p) => {
    const px = p.x + MARGIN,
      py = p.y + MARGIN + 0.5
    p.people.forEach((a, i) =>
      desks.set(a.id, {
        x: px + ((i % p.cols) + 0.5) * CELL_X,
        y: py + (Math.floor(i / p.cols) + 0.45) * CELL_Y,
      }),
    )
    return { x: px, y: py, w: p.w, h: p.h, project: p.people[0].project, vendor: p.people[0].vendor }
  })
  return {
    w: Math.max(best?.w || 0, 6) + MARGIN * 2,
    h: Math.max(best?.h || 0, 5) + MARGIN * 2 + 0.5,
    pods: placed,
    desks,
  }
}

/** Walking route between two desks that keeps to the aisles. */
export function route(a, b) {
  const lane = b.y + 1.45
  return [
    { x: a.x, y: a.y - 0.35 },
    { x: a.x + 1.35, y: a.y - 0.35 },
    { x: a.x + 1.35, y: lane },
    { x: b.x + 1.35, y: lane },
    { x: b.x + 1.2, y: b.y + 0.45 },
  ]
}

export function along(points, dist) {
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1],
      q = points[i],
      d = Math.hypot(q.x - p.x, q.y - p.y)
    if (dist <= d && d > 0) return { x: p.x + ((q.x - p.x) * dist) / d, y: p.y + ((q.y - p.y) * dist) / d, dx: q.x - p.x, dy: q.y - p.y }
    dist -= d
  }
  const last = points.at(-1)
  return { x: last.x, y: last.y, dx: 0, dy: 0 }
}

export const length = (points) => points.reduce((s, p, i) => s + (i ? Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y) : 0), 0)
