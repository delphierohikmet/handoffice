/** "Replay the day": plays a whole day in about 20 seconds and records it as a video, entirely in the browser. */
import { OfficeScene, fit, wrap } from './scene/scene.js'
import { THEME, VENDOR_NAME } from './scene/palette.js'
import { locale, t as say, tn } from './scene/words.js'

const INTRO = 2200,
  PLAY = 14500,
  OUTRO = 4300,
  TOTAL = INTRO + PLAY + OUTRO
const SHAPES = { wide: [1280, 720], tall: [1080, 1350] }
const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif'
const MAX_CAST = 14
const FORMATS = [
  ['video/mp4;codecs=avc1.42E01F', 'mp4'],
  ['video/mp4', 'mp4'],
  ['video/webm;codecs=vp9', 'webm'],
  ['video/webm', 'webm'],
]

const localDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const ease = (x) => {
  x = Math.max(0, Math.min(1, x))
  return x * x * (3 - 2 * x)
}

export function duration(ms) {
  const m = Math.round(ms / 60000)
  if (m < 60) return say('{m} min', { m })
  return m % 60 ? say('{h} h {m} min', { h: Math.floor(m / 60), m: m % 60 }) : say('{h} h', { h: m / 60 })
}

/** Joins the busy parts of the day, so nobody watches a lunch break. */
export function busyTimes(day) {
  const spans = [
    ...day.agents.flatMap((a) => a.spans),
    ...day.handoffs.flatMap((h) =>
      [h.createdAt, h.acceptedAt, h.completedAt]
        .filter((t) => t >= day.from && t < day.to)
        .map((t) => ({ from: t - 30000, to: t + 60000 })),
    ),
  ].sort((a, b) => a.from - b.from)
  const out = []
  for (const s of spans) {
    const last = out.at(-1)
    if (last && s.from <= last.to + 60000) last.to = Math.max(last.to, s.to)
    else out.push({ from: s.from, to: Math.max(s.to, s.from + 1000) })
  }
  return out
}

/** Maps 0..1 of the film to a moment of the day. */
export function momentAt(busy, k) {
  if (!busy.length) return 0
  let left = busy.reduce((n, s) => n + s.to - s.from, 0) * Math.max(0, Math.min(1, k))
  for (const s of busy) {
    if (left <= s.to - s.from) return s.from + left
    left -= s.to - s.from
  }
  return busy.at(-1).to
}

/** The most active sessions, each sub-agent together with its main session. */
export function cast(agents, max = MAX_CAST) {
  const byId = new Map(agents.map((a) => [a.id, a])),
    chosen = new Set()
  for (const a of [...agents].sort((x, y) => y.steps - x.steps)) {
    const need = [a.id, a.parentId].filter((id) => byId.has(id) && !chosen.has(id))
    if (chosen.size + need.length <= max) need.forEach((id) => chosen.add(id))
  }
  return agents.filter((a) => chosen.has(a.id))
}

/** What the office looked like at one moment. With `hide`, no project, task or handoff text gets into the film. */
export function stateAt(day, people, at, hide) {
  const agents = people.map((a) => {
    const first = a.spans[0]?.from ?? Infinity,
      last = a.spans.at(-1)?.to ?? 0
    const status =
      at < first
        ? 'away'
        : a.spans.some((s) => at >= s.from && at <= s.to)
          ? 'working'
          : at > last
            ? a.outcome === 'error'
              ? 'error'
              : 'done'
            : 'quiet'
    return { ...a, status, lastAt: last, project: hide ? '' : a.project, now: hide ? '' : a.task }
  })
  const handoffs = day.handoffs
    .filter((h) => h.createdAt <= at)
    .map((h) => ({
      ...h,
      title: hide ? say('{name} hands over', { name: VENDOR_NAME[h.from] || say('A person') }) : h.title,
      status:
        h.completedAt && h.completedAt <= at
          ? h.status === 'declined'
            ? 'declined'
            : 'done'
          : h.acceptedAt && h.acceptedAt <= at
            ? 'accepted'
            : 'open',
    }))
  return { now: at, agents, handoffs, memoryCount: 6 }
}

class Film {
  constructor(day, { shape, theme, hide }) {
    Object.assign(this, {
      day,
      hide,
      theme,
      size: SHAPES[shape],
      people: cast(day.agents),
      busy: busyTimes(day),
      scene: new OfficeScene({ theme }),
      key: '',
    })
  }

  draw(c, t) {
    const [w, h] = this.size,
      T = THEME[this.theme],
      ink = this.theme === 'dark' ? '#f2f0e8' : T.ink,
      soft = this.theme === 'dark' ? '#a9b8b4' : T.soft
    const k = (t - INTRO) / PLAY,
      at = momentAt(this.busy, k)
    const state = stateAt(this.day, this.people, at, this.hide)
    const key = state.agents.map((a) => a.status).join() + state.handoffs.map((x) => x.id + x.status).join()
    if (key !== this.key) {
      this.key = key
      this.scene.setState(state)
    } else this.scene.state.now = at
    c.textBaseline = 'alphabetic'
    this.scene.draw(c, w, h, t, { inset: { top: 92, bottom: 70 } })
    const show = ease((t - INTRO + 500) / 500) * (1 - ease((t - INTRO - PLAY) / 500))
    c.globalAlpha = show
    c.textBaseline = 'alphabetic'
    c.textAlign = 'left'
    c.fillStyle = ink
    c.font = `750 40px ${FONT}`
    c.fillText(new Date(at).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' }), 40, 66)
    c.textAlign = 'right'
    c.font = `600 22px ${FONT}`
    c.fillStyle = soft
    const now = state.agents.filter((a) => a.status === 'working').length
    c.fillText(tn('{n} agent working', '{n} agents working', now), w - 40, 62)
    const y = h - 36
    c.fillStyle = this.theme === 'dark' ? '#33424a' : T.line
    c.fillRect(40, y, w - 80, 6)
    c.fillStyle = ink
    c.fillRect(40, y, (w - 80) * Math.max(0, Math.min(1, k)), 6)
    c.globalAlpha = 1
    if (t < INTRO) this.card(c, 1 - ease((t - INTRO + 450) / 450), T, (card) => this.intro(card, T))
    if (t > INTRO + PLAY) this.card(c, ease((t - INTRO - PLAY) / 500), T, (card) => this.outro(card, T))
  }

  card(c, alpha, T, fill) {
    const [w, h] = this.size
    c.globalAlpha = alpha
    c.fillStyle = this.theme === 'dark' ? 'rgba(20,27,30,.82)' : 'rgba(228,234,230,.82)'
    c.fillRect(0, 0, w, h)
    const cw = Math.min(820, w - 100),
      ch = 380,
      x = (w - cw) / 2,
      y = (h - ch) / 2
    c.fillStyle = T.folderDark
    c.beginPath()
    c.roundRect(x, y - 30, 230, 60, 10)
    c.fill()
    c.fillStyle = T.folder
    c.beginPath()
    c.roundRect(x, y - 4, cw, ch, 10)
    c.fill()
    c.fillStyle = T.paper
    c.fillRect(x + 22, y + 20, cw - 44, ch - 48)
    c.textAlign = 'left'
    fill({ c, x: x + 58, y: y + 20, w: cw - 116 })
    c.globalAlpha = 1
  }

  intro({ c, x, y, w }, T) {
    c.fillStyle = T.soft
    c.font = `600 26px ${FONT}`
    c.fillText(
      new Date(this.day.from + 43200000).toLocaleDateString(locale(), { weekday: 'long', month: 'long', day: 'numeric' }),
      x,
      y + 92,
    )
    c.fillStyle = T.ink
    c.font = `800 62px ${FONT}`
    wrap(c, say('A day at the office'), w, 2).forEach((r, i) => c.fillText(r, x, y + 172 + i * 68))
    c.fillStyle = T.soft
    c.font = `600 26px ${FONT}`
    c.fillText('Handoffice', x, y + 284)
  }

  outro({ c, x, y, w }, T) {
    const s = this.day.stats
    c.fillStyle = T.ink
    c.font = `800 46px ${FONT}`
    c.fillText(fit(c, `${tn('{n} agent', '{n} agents', s.agents)}, ${say('{time} of work', { time: duration(s.activeMs) })}`, w), x, y + 88)
    const rows = [
      tn('{n} step taken', '{n} steps taken', s.steps),
      tn('{n} handoff between agents', '{n} handoffs between agents', s.handoffs),
    ]
    c.font = `600 28px ${FONT}`
    c.fillStyle = T.soft
    rows.forEach((r, i) => c.fillText(r, x, y + 142 + i * 42))
    if (s.rulesCarried) {
      c.font = `700 26px ${FONT}`
      const text = tn('{n} rule carried, word for word', '{n} rules carried, word for word', s.rulesCarried)
      c.fillStyle = T.rule
      c.fillRect(x, y + 208, c.measureText(text).width + 28, 46)
      c.fillStyle = '#fff'
      c.fillText(text, x + 14, y + 240)
    }
    c.fillStyle = T.ink
    c.font = `650 24px ${FONT}`
    c.fillText('npx handoffice', x, y + 300)
  }
}

const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props)
  e.append(...kids)
  return e
}

let open = null

/** `base` is where the day is read from: this computer, or another one through it. */
export function openReplay({ date, base = '/api' } = {}) {
  open?.close()
  const canvas = el('canvas', { className: 'replay-canvas' })
  canvas.setAttribute('role', 'img')
  canvas.setAttribute('aria-label', say('Replay of the day in the office'))
  const when = el('input', { type: 'date', value: date || localDate(), max: localDate() })
  const shape = el(
    'select',
    {},
    el('option', { value: 'wide', textContent: say('Landscape') }),
    el('option', { value: 'tall', textContent: say('Portrait') }),
  )
  const hide = el('input', { type: 'checkbox', checked: true })
  const again = el('button', { type: 'button', textContent: say('Play again'), disabled: true })
  const save = el('button', { type: 'button', className: 'primary', textContent: say('Save video'), disabled: true })
  const close = el('button', { type: 'button', textContent: say('Close') })
  const note = el('p', { className: 'replay-note' })
  note.setAttribute('role', 'status')
  const dialog = el(
    'dialog',
    { className: 'replay' },
    el('header', {}, el('h2', { textContent: say('Replay the day'), id: 'replay-title' }), close),
    canvas,
    el(
      'div',
      { className: 'replay-controls' },
      el('label', {}, say('Day') + ' ', when),
      el('label', {}, say('Shape') + ' ', shape),
      el('label', { className: 'check' }, hide, ' ' + say('Hide project and task names')),
      el('span', { className: 'spacer' }),
      again,
      save,
    ),
    note,
  )
  dialog.setAttribute('aria-labelledby', 'replay-title')
  const c = canvas.getContext('2d')
  const dark =
    document.documentElement.dataset.theme === 'dark' ||
    (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches)
  let day = null,
    film = null,
    start = 0,
    raf = 0,
    recorder = null,
    asked = 0
  const format = globalThis.MediaRecorder && canvas.captureStream && FORMATS.find(([type]) => MediaRecorder.isTypeSupported(type))

  const buttons = () => {
    const ready = !!film,
      busy = !!recorder
    again.disabled = !ready || busy
    save.disabled = !ready || busy || !format
    when.disabled = shape.disabled = hide.disabled = busy
    save.textContent = busy ? say('Recording…') : say('Save video')
  }
  const frame = (now) => {
    const t = Math.min(TOTAL, now - start)
    film.draw(c, t)
    if (t < TOTAL) raf = requestAnimationFrame(frame)
    else if (recorder?.state === 'recording') setTimeout(() => recorder?.stop(), 120)
  }
  const play = () => {
    cancelAnimationFrame(raf)
    if (!day) return
    film = new Film(day, { shape: shape.value, theme: dark ? 'dark' : 'light', hide: hide.checked })
    ;[canvas.width, canvas.height] = film.size
    start = performance.now()
    raf = requestAnimationFrame(frame)
    buttons()
  }
  const load = async () => {
    const mine = ++asked
    cancelAnimationFrame(raf)
    day = film = null
    c.clearRect(0, 0, canvas.width, canvas.height)
    note.textContent = say('Reading that day…')
    buttons()
    try {
      const r = await fetch(`${base}/day?date=${encodeURIComponent(when.value)}`)
      const body = await r.json()
      if (mine !== asked) return
      if (!r.ok) throw new Error(body.error || say('The day could not be read.'))
      if (!body.agents.length) {
        note.textContent = say('Nobody worked on this day. Pick another one.')
        return
      }
      day = body
      note.textContent = format ? '' : say('This browser cannot record video. Chrome, Edge, Firefox and Safari can.')
      play()
    } catch (e) {
      if (mine === asked) note.textContent = e.message
    }
  }
  const record = () => {
    const [type, ext] = format,
      chunks = []
    try {
      recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: type, videoBitsPerSecond: 7_000_000 })
    } catch (e) {
      recorder = null
      note.textContent = say('Recording could not start: {error}', { error: e.message })
      return
    }
    const mine = recorder
    mine.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data)
    }
    mine.onstop = () => {
      const kept = recorder === mine
      if (kept) recorder = null
      buttons()
      if (!kept || !dialog.open) return
      const url = URL.createObjectURL(new Blob(chunks, { type }))
      el('a', { href: url, download: `handoffice-${day.date}.${ext}` }).click()
      setTimeout(() => URL.revokeObjectURL(url), 60000)
      note.textContent = say('Video saved to your downloads.')
    }
    note.textContent = say('Recording takes about 20 seconds. Keep this tab in front.')
    play()
    mine.start(500)
    buttons()
  }
  const hidden = () => {
    if (!document.hidden || !recorder) return
    const r = recorder
    recorder = null
    r.stop()
    cancelAnimationFrame(raf)
    note.textContent = say('Recording stopped because the tab was hidden. Try again and keep it in front.')
    buttons()
  }
  when.onchange = () => when.value && load()
  shape.onchange = hide.onchange = play
  again.onclick = play
  save.onclick = record
  close.onclick = () => dialog.close()
  document.addEventListener('visibilitychange', hidden)
  dialog.onclose = () => {
    asked++
    cancelAnimationFrame(raf)
    document.removeEventListener('visibilitychange', hidden)
    const r = recorder
    recorder = null
    if (r?.state === 'recording') r.stop()
    dialog.remove()
    open = null
  }
  document.body.append(dialog)
  open = dialog
  dialog.showModal()
  buttons()
  load()
}
