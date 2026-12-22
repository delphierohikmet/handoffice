import { t, formatRelative, formatClock, formatDate, formatDateTime, formatDuration } from './i18n.js'

export { formatRelative, formatClock, formatDate, formatDateTime, formatDuration }

const SVG_NS = 'http://www.w3.org/2000/svg'

const ICON_PATHS = {
  folder: [
    ['path', { d: 'M3 7a1.5 1.5 0 0 1 1.5-1.5H10l2 2h7.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5V7Z' }],
  ],
  office: [
    ['rect', { x: '3', y: '4', width: '18', height: '16', rx: '1.5' }],
    ['line', { x1: '3', y1: '10', x2: '21', y2: '10' }],
    ['line', { x1: '10', y1: '10', x2: '10', y2: '20' }],
  ],
  tasks: [
    ['rect', { x: '3', y: '4', width: '18', height: '16', rx: '1.5' }],
    ['polyline', { points: '7 10 9 12 12 8.5' }],
    ['line', { x1: '14.5', y1: '10', x2: '18', y2: '10' }],
    ['line', { x1: '7', y1: '15.5', x2: '18', y2: '15.5' }],
  ],
  handoffs: [
    ['path', { d: 'M3 7a1.5 1.5 0 0 1 1.5-1.5H10l2 2h7.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5V7Z' }],
    ['path', { d: 'M9 13.5h6' }],
    ['path', { d: 'm13 11.5 2 2-2 2' }],
  ],
  memory: [
    ['path', { d: 'M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 0-3 3V4Z' }],
    ['line', { x1: '9', y1: '9', x2: '15', y2: '9' }],
    ['line', { x1: '9', y1: '13', x2: '15', y2: '13' }],
  ],
  usage: [
    ['line', { x1: '5', y1: '20', x2: '19', y2: '20' }],
    ['rect', { x: '6', y: '12', width: '3', height: '8', rx: '0.5' }],
    ['rect', { x: '10.5', y: '7', width: '3', height: '13', rx: '0.5' }],
    ['rect', { x: '15', y: '10', width: '3', height: '10', rx: '0.5' }],
  ],
  settings: [
    ['line', { x1: '4', y1: '7', x2: '20', y2: '7' }],
    ['circle', { cx: '9', cy: '7', r: '2' }],
    ['line', { x1: '4', y1: '12', x2: '20', y2: '12' }],
    ['circle', { cx: '15', cy: '12', r: '2' }],
    ['line', { x1: '4', y1: '17', x2: '20', y2: '17' }],
    ['circle', { cx: '11', cy: '17', r: '2' }],
  ],
  bell: [
    ['path', { d: 'M6 9a6 6 0 0 1 12 0c0 6 2.5 7 2.5 7h-17S6 15 6 9Z' }],
    ['path', { d: 'M10 19a2 2 0 0 0 4 0' }],
  ],
  menu: [
    ['line', { x1: '4', y1: '7', x2: '20', y2: '7' }],
    ['line', { x1: '4', y1: '12', x2: '20', y2: '12' }],
    ['line', { x1: '4', y1: '17', x2: '20', y2: '17' }],
  ],
  computer: [
    ['rect', { x: '3', y: '4', width: '18', height: '12', rx: '1.5' }],
    ['line', { x1: '2', y1: '19', x2: '22', y2: '19' }],
  ],
  clock: [
    ['circle', { cx: '12', cy: '12', r: '8.5' }],
    ['polyline', { points: '12 7.5 12 12 15.5 13.5' }],
  ],
  replay: [['polygon', { points: '6 4 20 12 6 20 6 4' }]],
  phone: [
    ['rect', { x: '7', y: '2.5', width: '10', height: '19', rx: '2' }],
    ['line', { x1: '12', y1: '18', x2: '12', y2: '18.01' }],
  ],
  sun: [
    ['circle', { cx: '12', cy: '12', r: '4' }],
    ['path', { d: 'M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41' }],
  ],
  moon: [['path', { d: 'M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a7 7 0 0 0 11 11Z' }]],
  monitor: [
    ['rect', { x: '3', y: '4', width: '18', height: '12', rx: '1.5' }],
    ['line', { x1: '8', y1: '20', x2: '16', y2: '20' }],
    ['line', { x1: '12', y1: '16', x2: '12', y2: '20' }],
  ],
  plus: [
    ['line', { x1: '12', y1: '5', x2: '12', y2: '19' }],
    ['line', { x1: '5', y1: '12', x2: '19', y2: '12' }],
  ],
  check: [['polyline', { points: '5 12.5 10 17.5 19 7.5' }]],
  x: [
    ['line', { x1: '6', y1: '6', x2: '18', y2: '18' }],
    ['line', { x1: '18', y1: '6', x2: '6', y2: '18' }],
  ],
  'arrow-right': [
    ['line', { x1: '4', y1: '12', x2: '20', y2: '12' }],
    ['polyline', { points: '14 6 20 12 14 18' }],
  ],
  copy: [
    ['rect', { x: '9', y: '9', width: '11', height: '11', rx: '1.5' }],
    ['path', { d: 'M5 15H4a1.5 1.5 0 0 1-1.5-1.5V4A1.5 1.5 0 0 1 4 2.5h9.5A1.5 1.5 0 0 1 15 4v1' }],
  ],
  play: [['polygon', { points: '7 4 19 12 7 20 7 4' }]],
  stop: [['rect', { x: '6', y: '6', width: '12', height: '12', rx: '1' }]],
  alert: [
    ['path', { d: 'M12 3.5 21 19.5H3L12 3.5Z' }],
    ['line', { x1: '12', y1: '10', x2: '12', y2: '14' }],
    ['line', { x1: '12', y1: '17', x2: '12', y2: '17.01' }],
  ],
  search: [
    ['circle', { cx: '11', cy: '11', r: '7' }],
    ['line', { x1: '16.5', y1: '16.5', x2: '21', y2: '21' }],
  ],
  edit: [
    ['path', { d: 'M12 20h9' }],
    ['path', { d: 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z' }],
  ],
  trash: [
    ['polyline', { points: '3 6 5 6 21 6' }],
    ['path', { d: 'M8 6V4.5A1.5 1.5 0 0 1 9.5 3h5A1.5 1.5 0 0 1 16 4.5V6' }],
    ['path', { d: 'M6.5 6 7.5 20h9l1-14' }],
  ],
  'chevron-left': [['polyline', { points: '15 6 9 12 15 18' }]],
  'chevron-right': [['polyline', { points: '9 6 15 12 9 18' }]],
  'chevron-down': [['polyline', { points: '6 9 12 15 18 9' }]],
  refresh: [
    ['path', { d: 'M20 12a8 8 0 1 1-2.34-5.66' }],
    ['polyline', { points: '20 4 20 8.5 15.5 8.5' }],
  ],
  undo: [
    ['polyline', { points: '8 7 3 12 8 17' }],
    ['path', { d: 'M3 12h11a6 6 0 0 1 0 12' }],
  ],
  diff: [
    ['line', { x1: '12', y1: '5', x2: '12', y2: '13' }],
    ['line', { x1: '8', y1: '9', x2: '16', y2: '9' }],
    ['line', { x1: '8', y1: '17', x2: '16', y2: '17' }],
  ],
  send: [
    ['line', { x1: '21', y1: '3', x2: '10', y2: '14' }],
    ['polygon', { points: '21 3 14 21 10 14 3 10 21 3' }],
  ],
  plugin: [
    ['path', { d: 'M12 3v5' }],
    ['path', { d: 'M8 8h8v4a4 4 0 0 1-8 0V8Z' }],
    ['line', { x1: '12', y1: '16', x2: '12', y2: '21' }],
  ],
  users: [
    ['circle', { cx: '9', cy: '8', r: '3' }],
    ['path', { d: 'M3.5 19a5.5 5.5 0 0 1 11 0' }],
    ['circle', { cx: '17', cy: '9.5', r: '2.5' }],
    ['path', { d: 'M16 14.5a4.5 4.5 0 0 1 4.5 4.5' }],
  ],
  shield: [['path', { d: 'M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6l-7-3Z' }]],
  link: [
    ['path', { d: 'M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1.5 1.5' }],
    ['path', { d: 'M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1.5-1.5' }],
  ],
  external: [
    ['path', { d: 'M14 4h6v6' }],
    ['line', { x1: '20', y1: '4', x2: '11', y2: '13' }],
    ['path', { d: 'M19 13v5.5a1.5 1.5 0 0 1-1.5 1.5H5.5A1.5 1.5 0 0 1 4 18.5v-12A1.5 1.5 0 0 1 5.5 5H11' }],
  ],
}

const BOOLEAN_PROPS = new Set(['disabled', 'hidden', 'checked', 'selected', 'required', 'readOnly', 'autofocus', 'open', 'noValidate'])

export const ALL_VENDORS = ['claude', 'codex', 'antigravity', 'gemini', 'opencode', 'cursor', 'copilot', 'aider']

const KNOWN_VENDOR_CLASSES = new Set([...ALL_VENDORS, 'human'])

export const VENDOR_LABELS = {
  claude: 'Claude Code',
  codex: 'Codex',
  antigravity: 'Antigravity',
  gemini: 'Gemini CLI',
  opencode: 'OpenCode',
  cursor: 'Cursor',
  copilot: 'Copilot CLI',
  aider: 'Aider',
}

export const VENDOR_SHORT = {
  claude: 'Claude',
  codex: 'Codex',
  antigravity: 'Antigravity',
  gemini: 'Gemini',
  opencode: 'OpenCode',
  cursor: 'Cursor',
  copilot: 'Copilot',
  aider: 'Aider',
}

export function vendorLabel(vendor, state) {
  if (vendor === 'human') return t('You')
  if (vendor === 'any') return t('Any agent')
  if (!vendor) return t('Unknown')
  if (VENDOR_LABELS[vendor]) return VENDOR_LABELS[vendor]
  const custom = state?.vendors?.[vendor]?.label
  if (typeof custom === 'string' && custom.trim()) return custom.trim()
  return String(vendor)
}

export function vendorShort(vendor, state) {
  if (vendor === 'human') return t('You')
  if (vendor === 'any') return t('Any')
  if (!vendor) return t('Unknown')
  if (VENDOR_SHORT[vendor]) return VENDOR_SHORT[vendor]
  const custom = state?.vendors?.[vendor]?.label
  if (typeof custom === 'string' && custom.trim()) return custom.trim()
  return String(vendor)
}

export function vendorColorClass(vendor) {
  return KNOWN_VENDOR_CLASSES.has(vendor) ? `vendor-${vendor}` : 'vendor-any'
}

export function listAllVendors(state) {
  const seen = new Set(ALL_VENDORS)
  const list = [...ALL_VENDORS]
  if (state?.vendors && typeof state.vendors === 'object') {
    for (const v of Object.keys(state.vendors)) {
      if (!seen.has(v)) {
        seen.add(v)
        list.push(v)
      }
    }
  }
  return list
}

export function agentStatusLabel(status) {
  switch (status) {
    case 'working':
      return t('Working')
    case 'waiting':
      return t('Needs you')
    case 'quiet':
      return t('Quiet')
    case 'done':
      return t('Finished')
    case 'stalled':
      return t('Stalled')
    case 'error':
      return t('Error')
    default:
      return String(status || '')
  }
}

export function handoffStatusLabel(status) {
  switch (status) {
    case 'open':
      return t('Open')
    case 'accepted':
      return t('Accepted')
    case 'done':
      return t('Done')
    case 'declined':
      return t('Declined')
    default:
      return String(status || '')
  }
}

export function jobStatusLabel(status) {
  switch (status) {
    case 'running':
      return t('Running')
    case 'done':
      return t('Done')
    case 'error':
      return t('Error')
    case 'stopped':
      return t('Stopped')
    case 'lost':
      return t('Lost')
    default:
      return String(status || '')
  }
}

export function taskStatusLabel(status) {
  switch (status) {
    case 'backlog':
      return t('Backlog')
    case 'queued':
      return t('Queued')
    case 'running':
      return t('Running')
    case 'checking':
      return t('Checking')
    case 'asking':
      return t('Asking')
    case 'limited':
      return t('Limited')
    case 'review':
      return t('In review')
    case 'done':
      return t('Done')
    case 'failed':
      return t('Failed')
    case 'cancelled':
      return t('Cancelled')
    default:
      return String(status || '')
  }
}

export function getRole(state) {
  const role = state?.me?.role
  if (role === 'owner' || role === 'member' || role === 'viewer') return role
  return 'owner'
}

export function isOwner(state) {
  return getRole(state) === 'owner'
}

export function canWrite(state) {
  const role = getRole(state)
  return role === 'owner' || role === 'member'
}

export function isLocalOwner(state) {
  return isOwner(state) && state?.me?.local !== false
}

export function clear(node) {
  node.replaceChildren()
}

export function appendChildren(parent, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue
    if (Array.isArray(child)) {
      appendChildren(parent, child)
    } else if (child instanceof Node) {
      parent.appendChild(child)
    } else {
      parent.appendChild(document.createTextNode(String(child)))
    }
  }
}

export function el(tag, props, ...children) {
  const node = document.createElement(tag)
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined || value === false) continue
      if (key === 'className' || key === 'class') {
        node.className = String(value)
      } else if (key === 'textContent') {
        node.textContent = String(value)
      } else if (key === 'dataset' && typeof value === 'object') {
        for (const [dataKey, dataVal] of Object.entries(value)) {
          if (dataVal !== null && dataVal !== undefined && dataVal !== false) {
            node.dataset[dataKey] = String(dataVal)
          }
        }
      } else if (key === 'style' && typeof value === 'object') {
        for (const [styleKey, styleVal] of Object.entries(value)) {
          if (styleVal !== null && styleVal !== undefined) {
            node.style.setProperty(styleKey, String(styleVal))
          }
        }
      } else if (key.startsWith('on') && typeof value === 'function') {
        const eventName = key.slice(2).toLowerCase()
        node.addEventListener(eventName, value)
      } else if (key === 'htmlFor' || key === 'for') {
        node.setAttribute('for', String(value))
      } else if (key === 'value' && (tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'option')) {
        node.value = String(value)
      } else if (BOOLEAN_PROPS.has(key)) {
        node[key] = Boolean(value)
      } else {
        node.setAttribute(key, String(value))
      }
    }
  }
  appendChildren(node, children)
  return node
}

export function svgIcon(name, size = 16) {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.75')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  svg.classList.add('icon')

  const shapes = ICON_PATHS[name] || []
  for (const [tag, attrs] of shapes) {
    const shape = document.createElementNS(SVG_NS, tag)
    for (const [k, v] of Object.entries(attrs)) {
      shape.setAttribute(k, v)
    }
    svg.appendChild(shape)
  }
  return svg
}

export function todayLocalISO(date = new Date()) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function daysAgoLocalISO(days) {
  const d = new Date()
  d.setDate(d.getDate() - days)
  return todayLocalISO(d)
}

export function cssEscape(value) {
  const raw = String(value ?? '')
  return typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(raw) : raw.replace(/["\\]/g, '\\$&')
}

/**
 * Preserves scroll offsets and focused element (via data-focus-key) across
 * DOM re-renders triggered by live SSE updates.
 */
export function withPreservedState(scrollTargets, scopeRoot, renderFn) {
  const savedScroll = scrollTargets
    .filter((node) => typeof Element !== 'undefined' && node instanceof Element)
    .map((node) => ({ node, top: node.scrollTop, left: node.scrollLeft }))

  const active = typeof document !== 'undefined' ? document.activeElement : null
  let focusKey = null
  if (
    typeof HTMLElement !== 'undefined' &&
    active instanceof HTMLElement &&
    scopeRoot &&
    scopeRoot.contains(active) &&
    active.dataset.focusKey
  ) {
    focusKey = active.dataset.focusKey
  }

  renderFn()

  for (const item of savedScroll) {
    if (item.node.isConnected) {
      item.node.scrollTop = item.top
      item.node.scrollLeft = item.left
    }
  }

  if (focusKey && scopeRoot) {
    const next = scopeRoot.querySelector(`[data-focus-key="${cssEscape(focusKey)}"]`)
    if (typeof HTMLElement !== 'undefined' && next instanceof HTMLElement && !next.hidden) {
      next.focus({ preventScroll: true })
    }
  }
}

export async function copyText(text) {
  const value = String(text ?? '')
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(value)
      return true
    } catch {
      // Fall through to execCommand fallback for non-secure local LAN contexts.
    }
  }
  if (typeof document === 'undefined') return false
  const area = document.createElement('textarea')
  area.value = value
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  area.style.left = '-9999px'
  document.body.appendChild(area)
  area.select()
  let copied = false
  try {
    copied = document.execCommand('copy')
  } catch {
    copied = false
  }
  area.remove()
  return copied
}
