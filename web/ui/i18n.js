const LANG_STORAGE_KEY = 'handoffice.lang'

export const SERVER_MESSAGES = [
  'Agent unavailable',
  'Already accepted',
  'Cannot connect this computer to itself',
  'Commit or move your local changes first.',
  'Computer unavailable',
  'Document not found',
  'Expected HTTP(S) notification URL',
  'Expected an absolute folder path',
  'Expected maxParallel between 1 and 8',
  'Finish the current Git operation first.',
  'Folder not watched',
  'Force approval required',
  'Handoff already closed',
  'Invalid computer invite link',
  'Invalid computer name',
  'Invalid date range',
  'Invalid interval',
  'Invalid model',
  'Invalid price',
  'Invalid repeat',
  'Invalid role',
  'Job capacity reached',
  'Job is not running',
  'Job not found',
  'Member required',
  'Move untracked or ignored files out of the way first.',
  'No completed work to approve',
  'No merge to undo.',
  'Owner required to change this task',
  'Person not found',
  'Plugin not found',
  'Question already closed',
  'Rule not found',
  'Switch to a branch before starting this task.',
  'Task already done',
  'Task already started',
  'Task commit changed after review.',
  'Task files changed after review.',
  'Task worktree is missing.',
  'Task is in use',
  'The agent changed the task branch.',
  'The second look failed.',
  'Unknown computer',
  'Unknown folder',
  'Unknown recipient',
  'The demo does not run real agents.',
  'Expected application/json',
  'Body too large',
  'Invalid JSON',
  'Expected JSON object',
  'Forbidden host or origin',
  'Invalid URL',
  'Invalid token',
  'Pairing required',
  'Method not allowed',
  'Invalid date',
  'Loopback only',
  'Invalid path',
  'Not found',
  'Invalid encoding',
  'Internal error',
  'Expected non-empty text',
  'Expected an array',
  'Expected text',
  'Invalid input',
  'Forbidden',
  'Unauthorized',
  'Owner required',
  'Only an owner at this computer can change plugins.',
  'Only a human can release a rule.',
  'Merge conflict',
  'Working tree has uncommitted changes.',
  'Dependency cycle detected.',
  'Computer is offline.',
]

let availableLanguages = [
  { code: 'en', name: 'English' },
  { code: 'tr', name: 'Türkçe' },
]
let langPref = 'auto'
let currentLang = 'en'
let activeDict = {}
const dictCache = new Map([['en', {}]])
const listeners = new Set()

function getStorage() {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null
  } catch {
    return null
  }
}

export function loadStoredLanguagePref() {
  const storage = getStorage()
  if (!storage) return null
  try {
    const saved = storage.getItem(LANG_STORAGE_KEY)
    return saved && typeof saved === 'string' ? saved : null
  } catch {
    return null
  }
}

function saveLanguagePref(pref) {
  const storage = getStorage()
  if (!storage) return
  try {
    storage.setItem(LANG_STORAGE_KEY, pref)
  } catch {
    // Ignore storage access errors in restricted modes.
  }
}

function resolveAutoLanguage(available) {
  const codes = new Set(available.map((item) => item.code))
  const browserLangs =
    typeof navigator !== 'undefined'
      ? Array.isArray(navigator.languages) && navigator.languages.length
        ? navigator.languages
        : navigator.language
          ? [navigator.language]
          : []
      : []
  for (const raw of browserLangs) {
    const norm = String(raw || '').toLowerCase()
    if (codes.has(norm)) return norm
    const base = norm.split('-')[0]
    if (codes.has(base)) return base
  }
  return codes.has('en') ? 'en' : available[0]?.code || 'en'
}

function resolveLanguage(pref, available) {
  const codes = new Set(available.map((item) => item.code))
  if (!pref || pref === 'auto') return resolveAutoLanguage(available)
  const norm = String(pref).toLowerCase()
  if (codes.has(norm)) return norm
  const base = norm.split('-')[0]
  if (codes.has(base)) return base
  return resolveAutoLanguage(available)
}

function interpolate(text, vars) {
  if (!vars || typeof vars !== 'object') return text
  return text.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name) =>
    Object.hasOwn(vars, name) && vars[name] !== undefined ? String(vars[name]) : match,
  )
}

async function defaultLoader(code) {
  if (code === 'en') return {}
  if (typeof fetch !== 'function') return {}
  const response = await fetch(`./lang/${encodeURIComponent(code)}.json`, { cache: 'no-cache' })
  if (!response.ok) return {}
  const data = await response.json()
  return data && typeof data === 'object' && !Array.isArray(data) ? data : {}
}

function applyHtmlLang(code) {
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = code
  }
}

function notifyListeners(code) {
  for (const fn of Array.from(listeners)) {
    try {
      fn(code)
    } catch {
      // One listener error must not stop other listeners.
    }
  }
}

export function t(key, vars) {
  const raw = typeof activeDict[key] === 'string' ? activeDict[key] : String(key ?? '')
  return interpolate(raw, vars)
}

export function tn(one, many, n, vars) {
  const count = Number.isFinite(n) ? n : 0
  const selected = count === 1 ? one : many
  return t(selected, { n: count, ...vars })
}

export function tError(message) {
  if (typeof message !== 'string') return t('Something went wrong.')
  const trimmed = message.trim()
  if (!trimmed) return t('Something went wrong.')
  return typeof activeDict[trimmed] === 'string' ? activeDict[trimmed] : trimmed
}

export function onLanguage(fn) {
  if (typeof fn !== 'function') return () => {}
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export function getLanguage() {
  return currentLang
}

export function getLanguagePref() {
  return langPref
}

export function listLanguages() {
  return availableLanguages.slice()
}

export async function setLanguage(pref = 'auto', { persist = true, loader = defaultLoader, dict = null } = {}) {
  const nextPref = pref && typeof pref === 'string' ? pref : 'auto'
  const resolved = resolveLanguage(nextPref, availableLanguages)
  let nextDict = dict
  if (!nextDict) {
    if (dictCache.has(resolved)) {
      nextDict = dictCache.get(resolved)
    } else {
      try {
        nextDict = (await loader(resolved)) || {}
      } catch {
        nextDict = {}
      }
      dictCache.set(resolved, nextDict)
    }
  } else {
    dictCache.set(resolved, nextDict)
  }

  langPref = nextPref
  currentLang = resolved
  activeDict = nextDict && typeof nextDict === 'object' ? nextDict : {}
  if (persist) saveLanguagePref(nextPref)
  applyHtmlLang(currentLang)
  if (typeof document !== 'undefined') applyStaticTranslations(document)
  notifyListeners(currentLang)
  return currentLang
}

export async function initI18n({ pref, loader = defaultLoader, available } = {}) {
  if (Array.isArray(available) && available.length > 0) {
    availableLanguages = available.filter((x) => x && typeof x.code === 'string' && typeof x.name === 'string')
  } else if (typeof fetch === 'function') {
    try {
      const response = await fetch('./lang/index.json', { cache: 'no-cache' })
      if (response.ok) {
        const list = await response.json()
        if (Array.isArray(list) && list.length > 0) {
          availableLanguages = list.filter((x) => x && typeof x.code === 'string' && typeof x.name === 'string')
        }
      }
    } catch {
      // Keep built-in language list if index.json cannot be fetched.
    }
  }
  const initialPref = pref || loadStoredLanguagePref() || 'auto'
  return setLanguage(initialPref, { persist: false, loader })
}

export function applyStaticTranslations(root) {
  if (!root || typeof root.querySelectorAll !== 'function') return
  for (const node of root.querySelectorAll('[data-i18n]')) {
    const key = node.getAttribute('data-i18n')
    if (key) node.textContent = t(key)
  }
  for (const node of root.querySelectorAll('[data-i18n-aria]')) {
    const key = node.getAttribute('data-i18n-aria')
    if (key) node.setAttribute('aria-label', t(key))
  }
  for (const node of root.querySelectorAll('[data-i18n-title]')) {
    const key = node.getAttribute('data-i18n-title')
    if (key) node.setAttribute('title', t(key))
  }
  for (const node of root.querySelectorAll('[data-i18n-placeholder]')) {
    const key = node.getAttribute('data-i18n-placeholder')
    if (key) node.setAttribute('placeholder', t(key))
  }
}

export function formatNumber(n, opts) {
  if (!Number.isFinite(n)) return ''
  try {
    return new Intl.NumberFormat(currentLang, opts).format(n)
  } catch {
    return String(n)
  }
}

export function formatTokens(n) {
  if (!Number.isFinite(n)) return '0'
  if (Math.abs(n) < 1000) return formatNumber(Math.round(n))
  try {
    return new Intl.NumberFormat(currentLang, { notation: 'compact', maximumFractionDigits: 1 }).format(n)
  } catch {
    return String(Math.round(n))
  }
}

export function formatCurrency(amount) {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return null
  const abs = Math.abs(amount)
  const digits = abs > 0 && abs < 0.1 ? 4 : 2
  try {
    return new Intl.NumberFormat(currentLang, {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(amount)
  } catch {
    return `$${amount.toFixed(digits)}`
  }
}

export function formatRelative(ms, now = Date.now()) {
  if (!Number.isFinite(ms)) return ''
  const diffSec = Math.round((ms - now) / 1000)
  if (Math.abs(diffSec) < 10) return t('just now')
  try {
    const rtf = new Intl.RelativeTimeFormat(currentLang, { numeric: 'auto', style: 'short' })
    const abs = Math.abs(diffSec)
    if (abs < 60) return rtf.format(diffSec, 'second')
    const diffMin = Math.round(diffSec / 60)
    if (Math.abs(diffMin) < 60) return rtf.format(diffMin, 'minute')
    const diffHr = Math.round(diffMin / 60)
    if (Math.abs(diffHr) < 24) return rtf.format(diffHr, 'hour')
    const diffDay = Math.round(diffHr / 24)
    return rtf.format(diffDay, 'day')
  } catch {
    const abs = Math.abs(diffSec)
    if (abs < 60) return t('{s} s', { s: abs })
    const m = Math.floor(abs / 60)
    if (m < 60) return t('{m} min', { m })
    const h = Math.floor(m / 60)
    if (h < 24) return t('{h} h', { h })
    return t('{n} d', { n: Math.floor(h / 24) })
  }
}

export function formatClock(ms) {
  if (!Number.isFinite(ms)) return ''
  try {
    return new Intl.DateTimeFormat(currentLang, { hour: '2-digit', minute: '2-digit' }).format(new Date(ms))
  } catch {
    const d = new Date(ms)
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }
}

export function formatDate(ms, opts) {
  if (!Number.isFinite(ms)) return ''
  try {
    return new Intl.DateTimeFormat(currentLang, opts || { year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(ms))
  } catch {
    return new Date(ms).toISOString().slice(0, 10)
  }
}

export function formatDateTime(ms) {
  if (!Number.isFinite(ms)) return ''
  try {
    return new Intl.DateTimeFormat(currentLang, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms))
  } catch {
    const d = new Date(ms)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${formatClock(ms)}`
  }
}

export function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return ''
  const totalSec = Math.floor(ms / 1000)
  if (totalSec < 60) return t('{s} s', { s: totalSec })
  const totalMin = Math.floor(totalSec / 60)
  if (totalMin < 60) return t('{m} min', { m: totalMin })
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  return m ? t('{h} h {m} min', { h, m }) : t('{h} h', { h })
}
