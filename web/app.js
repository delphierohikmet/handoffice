import { createScene } from './scene/scene.js'
import { openReplay } from './replay.js'
import * as api from './ui/api.js'
import * as dialogs from './ui/dialogs.js'
import { setWords } from './scene/words.js'
import { t, tn, getLanguage, initI18n, setLanguage, onLanguage, applyStaticTranslations, loadStoredLanguagePref } from './ui/i18n.js'
import { todayLocalISO, clear, el, canWrite } from './ui/dom.js'
import { createNeedsYouPanel, collectNeedsYou } from './ui/needs.js'
import { createOfficeView } from './ui/office.js'
import { createTasksView } from './ui/tasks.js'
import { createHandoffsView } from './ui/handoffs.js'
import { createMemoryView } from './ui/memory.js'
import { createUsageView } from './ui/usage.js'
import { createSettingsView } from './ui/settings.js'

setWords({ t, tn, locale: getLanguage })

const THEME_STORAGE_KEY = 'handoffice.theme'
const NOTIFY_STORAGE_KEY = 'handoffice.browserNotify'

const stateStore = {
  localData: null,
  remoteData: null,
  selectedComputer: 'all', // 'all' | 'local' | peerId
  view: 'office',
  selectedAgentId: null,
  pendingHandoffId: null,
  pendingNoteId: null,
  pendingTaskId: null,
  pendingSettingsSection: 'general',
  themePref: loadThemePref(),
  browserNotify: loadBrowserNotifyPref(),
  connStatus: 'connecting',
}

const elDemoBadge = document.getElementById('demo-badge')
const elConnBadge = document.getElementById('conn-badge')
const elRetryConn = document.getElementById('btn-retry-conn')
const elComputerSwitch = document.getElementById('computer-switch')
const elBtnNeeds = document.getElementById('btn-needs-you')
const elNeedsCount = document.getElementById('needs-count')
const elBtnMenu = document.getElementById('btn-topbar-menu')
const elBtnMobileMore = document.getElementById('btn-mobile-more')
const elMenu = document.getElementById('topbar-menu')
const elBtnReplay = document.getElementById('btn-replay')
const elBtnPair = document.getElementById('btn-pair')
const elRemoteBanner = document.getElementById('remote-banner')
const elRemoteBannerText = document.getElementById('remote-banner-text')
const elBtnRemoteLocal = document.getElementById('btn-remote-local')
const elToast = document.getElementById('toast-region')

const elNavTasksCount = document.getElementById('nav-tasks-count')
const elNavHandoffsCount = document.getElementById('nav-handoffs-count')
const elNavMemoryCount = document.getElementById('nav-memory-count')
const elMobileTasksCount = document.getElementById('mobile-tasks-count')
const elMobileHandoffsCount = document.getElementById('mobile-handoffs-count')
const elMobileMemoryCount = document.getElementById('mobile-memory-count')

const viewSections = {
  office: document.getElementById('view-office'),
  tasks: document.getElementById('view-tasks'),
  handoffs: document.getElementById('view-handoffs'),
  memory: document.getElementById('view-memory'),
  usage: document.getElementById('view-usage'),
  settings: document.getElementById('view-settings'),
}

const themeButtons = Array.from(document.querySelectorAll('.theme-opt[data-theme-value]'))
const navLinks = Array.from(document.querySelectorAll('[data-view]'))

const prefersDarkMedia = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null
const reducedMotionMedia = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null

let toastTimer = null
let scene = null
let stream = null
let remoteTimer = null
let lastConnectedAnnounce = true
let menuOpen = false
let menuTrigger = null
let appliedServerLang = false
let seenNotifyIds = null

function loadThemePref() {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY)
    if (saved === 'auto' || saved === 'light' || saved === 'dark') return saved
  } catch {
    // Ignore storage errors.
  }
  return 'auto'
}

function saveThemePref(pref) {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, pref)
  } catch {
    // Ignore storage errors.
  }
}

function loadBrowserNotifyPref() {
  try {
    return window.localStorage.getItem(NOTIFY_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

function saveBrowserNotifyPref(flag) {
  try {
    window.localStorage.setItem(NOTIFY_STORAGE_KEY, flag ? '1' : '0')
  } catch {
    // Ignore storage errors.
  }
}

function resolveEffectiveTheme(pref) {
  if (pref === 'light' || pref === 'dark') return pref
  return prefersDarkMedia && prefersDarkMedia.matches ? 'dark' : 'light'
}

function applyTheme(pref) {
  stateStore.themePref = pref
  const effective = resolveEffectiveTheme(pref)
  document.documentElement.dataset.theme = effective
  document.documentElement.dataset.themePref = pref

  for (const btn of themeButtons) {
    const active = btn.dataset.themeValue === pref
    btn.setAttribute('aria-checked', active ? 'true' : 'false')
    btn.classList.toggle('is-active', active)
  }
  if (scene) scene.setTheme(effective)
}

function announce(message) {
  if (!elToast || !message) return
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer)
    toastTimer = null
  }
  elToast.textContent = String(message)
  elToast.classList.add('is-visible')
  toastTimer = window.setTimeout(() => {
    elToast.classList.remove('is-visible')
    toastTimer = null
  }, 3200)
}

function isRemoteSelected() {
  return stateStore.selectedComputer !== 'all' && stateStore.selectedComputer !== 'local'
}

function activeComputerName() {
  if (!isRemoteSelected()) return ''
  const comp = (stateStore.localData?.computers || []).find((c) => c.id === stateStore.selectedComputer)
  return comp?.name || stateStore.selectedComputer
}

function activeData() {
  if (isRemoteSelected() && stateStore.remoteData) {
    return {
      ...stateStore.remoteData,
      computers: stateStore.localData?.computers || [],
      computer: stateStore.remoteData.computer || { name: activeComputerName() },
    }
  }
  return stateStore.localData
}

function officeDataForScene() {
  const base = stateStore.localData
  if (!base) return null
  if (stateStore.selectedComputer === 'all') return base
  const agents = Array.isArray(base.agents) ? base.agents : []
  const filtered =
    stateStore.selectedComputer === 'local'
      ? agents.filter((a) => !a.computer)
      : agents.filter((a) => a.computer === stateStore.selectedComputer)
  return { ...base, agents: filtered }
}

function updateRemoteBanner() {
  const remote = isRemoteSelected()
  elRemoteBanner.hidden = !remote || stateStore.view === 'settings'
  if (remote) {
    elRemoteBannerText.textContent = t('Acting on: {name}', { name: activeComputerName() })
  }
}

function updateComputerSwitcher(state) {
  const computers = Array.isArray(state?.computers) ? state.computers : []
  if (computers.length === 0) {
    elComputerSwitch.hidden = true
    if (stateStore.selectedComputer !== 'all') {
      selectComputer('all')
    }
    return
  }

  elComputerSwitch.hidden = false
  const localName = state?.computer?.name || t('This computer')
  const key = JSON.stringify([localName, stateStore.selectedComputer, computers.map((c) => [c.id, c.name, c.status])])
  if (elComputerSwitch.dataset.key === key) return
  elComputerSwitch.dataset.key = key

  clear(elComputerSwitch)
  elComputerSwitch.append(
    el('option', { value: 'all', textContent: t('All computers'), selected: stateStore.selectedComputer === 'all' }),
    el('option', { value: 'local', textContent: localName, selected: stateStore.selectedComputer === 'local' }),
    ...computers.map((c) =>
      el('option', {
        value: c.id,
        textContent: c.status && c.status !== 'online' ? `${c.name || c.id} (${c.status})` : c.name || c.id,
        selected: stateStore.selectedComputer === c.id,
      }),
    ),
  )
}

function stopRemotePolling() {
  if (remoteTimer !== null) {
    window.clearInterval(remoteTimer)
    remoteTimer = null
  }
}

function startRemotePolling() {
  stopRemotePolling()
  if (!isRemoteSelected()) return
  remoteTimer = window.setInterval(() => {
    if (isRemoteSelected() && !document.hidden) {
      fetchRemoteState().catch(() => {})
    }
  }, 3000)
}

async function fetchRemoteState() {
  if (!isRemoteSelected()) return
  const target = stateStore.selectedComputer
  const data = await api.getState()
  if (stateStore.selectedComputer !== target) return
  stateStore.remoteData = data
  applyActiveDataToViews()
}

function selectComputer(id) {
  const next = id || 'all'
  stateStore.selectedComputer = next
  stateStore.remoteData = null
  if (next === 'all' || next === 'local') {
    api.setBase('')
    stopRemotePolling()
    applyActiveDataToViews()
    if (stateStore.view === 'memory') memoryView.reload()
    if (stateStore.view === 'usage') usageView.reload()
  } else {
    api.setBase(`/api/computers/${encodeURIComponent(next)}`)
    updateRemoteBanner()
    startRemotePolling()
    fetchRemoteState()
      .then(() => {
        if (stateStore.view === 'memory') memoryView.reload()
        if (stateStore.view === 'usage') usageView.reload()
      })
      .catch((error) => {
        announce(error?.message || t('Computer is offline.'))
      })
  }
  updateRemoteBanner()
  if (elComputerSwitch.value !== next) elComputerSwitch.value = next
}

function parseHash() {
  const raw = (window.location.hash || '').replace(/^#\/?/, '').trim()
  if (!raw) return { view: 'office', agentId: null }
  const parts = raw.split('/').filter(Boolean)
  const head = parts[0]
  if (head === 'office') {
    if (parts[1] === 'agent' && parts[2]) {
      return { view: 'office', agentId: decodeURIComponent(parts.slice(2).join('/')) }
    }
    return { view: 'office', agentId: null }
  }
  if (head === 'tasks') {
    return { view: 'tasks', taskId: parts[1] ? decodeURIComponent(parts[1]) : null }
  }
  if (head === 'handoffs') {
    return { view: 'handoffs', handoffId: parts[1] ? decodeURIComponent(parts[1]) : null }
  }
  if (head === 'memory') {
    return { view: 'memory', noteId: parts[1] ? decodeURIComponent(parts[1]) : null }
  }
  if (head === 'usage') {
    return { view: 'usage' }
  }
  if (head === 'settings') {
    return { view: 'settings', section: parts[1] ? decodeURIComponent(parts[1]) : 'general' }
  }
  return { view: 'office', agentId: null }
}

function setHash(hash) {
  if (window.location.hash !== hash) {
    window.location.hash = hash
  } else {
    syncRoute()
  }
}

function updateCounts(state) {
  const openHandoffs = Array.isArray(state?.handoffs)
    ? state.handoffs.filter((h) => h.status === 'open' || h.status === 'accepted').length
    : 0
  const activeTasks = Array.isArray(state?.tasks) ? state.tasks.filter((tk) => tk.status !== 'done' && tk.status !== 'cancelled').length : 0
  const memoryCount = Number.isFinite(state?.memoryCount) ? state.memoryCount : 0
  const needs = collectNeedsYou(state).total

  for (const elNode of [elNavTasksCount, elMobileTasksCount]) {
    if (!elNode) continue
    elNode.textContent = String(activeTasks)
    elNode.hidden = activeTasks <= 0
  }
  for (const elNode of [elNavHandoffsCount, elMobileHandoffsCount]) {
    if (!elNode) continue
    elNode.textContent = String(openHandoffs)
    elNode.hidden = openHandoffs <= 0
  }
  for (const elNode of [elNavMemoryCount, elMobileMemoryCount]) {
    if (!elNode) continue
    elNode.textContent = String(memoryCount)
    elNode.hidden = memoryCount <= 0
  }
  if (elNeedsCount) {
    elNeedsCount.textContent = String(needs)
    elNeedsCount.hidden = needs <= 0
  }
  if (elBtnNeeds) {
    elBtnNeeds.classList.toggle('has-items', needs > 0)
  }
}

function maybeBrowserNotify(state) {
  if (
    !stateStore.browserNotify ||
    !window.isSecureContext ||
    typeof Notification === 'undefined' ||
    Notification.permission !== 'granted'
  ) {
    return
  }
  const needs = collectNeedsYou(state)
  const current = new Set([
    ...needs.questions.map((q) => `q:${q.id}`),
    ...needs.reviewTasks.map((tk) => `r:${tk.id}`),
    ...needs.failedTasks.map((tk) => `f:${tk.id}`),
  ])
  if (!seenNotifyIds) {
    seenNotifyIds = current
    return
  }
  for (const id of current) {
    if (seenNotifyIds.has(id)) continue
    const title = id.startsWith('q:')
      ? t('A question needs your answer')
      : id.startsWith('r:')
        ? t('A task is ready for review')
        : t('A task failed')
    try {
      new Notification('Handoffice', { body: title })
    } catch {
      // Ignore notification errors in restricted contexts.
    }
    break
  }
  seenNotifyIds = current
}

function updateConnectionUi(status) {
  stateStore.connStatus = status
  if (status === 'reconnecting') {
    elConnBadge.hidden = false
    if (lastConnectedAnnounce) {
      lastConnectedAnnounce = false
      announce(t('Connection lost. Reconnecting…'))
    }
  } else if (status === 'connected') {
    const wasReconnecting = !elConnBadge.hidden
    elConnBadge.hidden = true
    lastConnectedAnnounce = true
    if (wasReconnecting) announce(t('Reconnected.'))
  }
}

function openMenu(trigger) {
  menuOpen = true
  menuTrigger = trigger || elBtnMenu
  elMenu.hidden = false
  elBtnMenu.setAttribute('aria-expanded', 'true')
  if (elBtnMobileMore) elBtnMobileMore.setAttribute('aria-expanded', 'true')
  const firstItem = elMenu.querySelector('a, button')
  if (firstItem instanceof HTMLElement) firstItem.focus({ preventScroll: true })
}

function closeMenu(restoreFocus = false) {
  if (!menuOpen) return
  menuOpen = false
  elMenu.hidden = true
  elBtnMenu.setAttribute('aria-expanded', 'false')
  if (elBtnMobileMore) elBtnMobileMore.setAttribute('aria-expanded', 'false')
  if (restoreFocus && menuTrigger && menuTrigger.isConnected) {
    menuTrigger.focus({ preventScroll: true })
  }
}

function handleSelectAgent(agentId) {
  stateStore.selectedAgentId = agentId || null
  if (scene) scene.select(stateStore.selectedAgentId)
  if (stateStore.view === 'office') {
    const targetHash = stateStore.selectedAgentId ? `#office/agent/${encodeURIComponent(stateStore.selectedAgentId)}` : '#office'
    if (window.location.hash !== targetHash) {
      window.history.replaceState(null, '', targetHash)
    }
  }
  officeView.update(officeDataForScene(), stateStore.selectedAgentId)
}

function handleSelectHandoff(handoffId) {
  if (!handoffId) return
  setHash(`#handoffs/${encodeURIComponent(handoffId)}`)
}

function findActiveParentHandoffForAgent(agent) {
  const handoffs = Array.isArray(activeData()?.handoffs) ? activeData().handoffs : []
  if (!agent) return null
  return handoffs.find((h) => h.status === 'accepted' && h.acceptedBy === agent.vendor && agent.cwd && h.cwd === agent.cwd) || null
}

function handleHandOffAgent(agent) {
  if (!agent || !canWrite(activeData())) return
  const parentHandoff = findActiveParentHandoffForAgent(agent)
  const defaultTo = agent.vendor === 'codex' ? 'claude' : 'codex'
  const doneParts = []
  if (agent.report && agent.report.trim()) doneParts.push(agent.report.trim().slice(0, 600))

  dialogs.openHandoffFormDialog({
    state: activeData(),
    defaults: {
      title: agent.task ? agent.task.slice(0, 80) : '',
      to: defaultTo,
      cwd: agent.cwd || '',
      done: doneParts.join('\n'),
      fromNote: t('Handing off from {name}.', { name: agent.name || agent.vendor }),
      parentHandoff,
    },
    onSubmit: async (payload) => {
      const created = await api.createHandoff(payload)
      announce(t('Handoff "{title}" created.', { title: created.title }))
      await refreshState()
      setHash(`#handoffs/${encodeURIComponent(created.id)}`)
    },
  })
}

function openTaskDialogWithDefaults(defaults = {}) {
  const data = activeData()
  if (!data || !canWrite(data)) return
  dialogs.openTaskFormDialog({
    state: data,
    defaults,
    computerLabel: activeComputerName(),
    onSubmitTask: async (payload) => {
      const created = await api.createTask(payload)
      announce(payload.queue ? t('Task started.') : t('Task saved for later.'))
      await refreshState()
      if (created?.id) setHash(`#tasks/${encodeURIComponent(created.id)}`)
    },
    onSubmitSchedule: async (schedulePayload, { runNow } = {}) => {
      const created = await api.createSchedule(schedulePayload)
      if (runNow && created?.id) {
        await api.runSchedule(created.id)
        announce(t('Schedule created and started.'))
      } else {
        announce(t('Schedule created.'))
      }
      await refreshState()
    },
  })
}

const needsPanel = createNeedsYouPanel({
  api,
  onNavigate: setHash,
  onAnnounce: announce,
  onRefreshState: refreshState,
})

const officeView = createOfficeView({
  root: viewSections.office,
  api,
  onSelectAgent: handleSelectAgent,
  onSelectHandoff: handleSelectHandoff,
  onHandOffAgent: handleHandOffAgent,
  onNewTaskForAgent: (agent) =>
    openTaskDialogWithDefaults({
      cwd: agent.cwd || '',
      vendor: agent.vendor,
      title: agent.task ? agent.task.slice(0, 72) : '',
      prompt: agent.task || '',
    }),
  onOpenHandoffs: () => setHash('#handoffs'),
  onOpenTask: (taskId) => setHash(`#tasks/${encodeURIComponent(taskId)}`),
  onAnnounce: announce,
  onRefreshState: refreshState,
})

const tasksView = createTasksView({
  root: viewSections.tasks,
  api,
  dialogs,
  onAnnounce: announce,
  onRefreshState: refreshState,
  onNavigate: setHash,
  getComputerLabel: activeComputerName,
})

const handoffsView = createHandoffsView({
  root: viewSections.handoffs,
  api,
  dialogs,
  onAnnounce: announce,
  onRefreshState: refreshState,
  onNewTaskForHandoff: (h) =>
    openTaskDialogWithDefaults({
      title: h.title || '',
      prompt: [h.next || '', h.done ? `${t('Done')}: ${h.done}` : ''].filter(Boolean).join('\n\n'),
      cwd: h.cwd || '',
      vendor: h.to && h.to !== 'any' ? h.to : undefined,
      handoffId: h.id,
      rules: Array.isArray(h.rules) ? h.rules.filter((r) => !r.released).map((r) => r.text) : [],
    }),
})

const memoryView = createMemoryView({
  root: viewSections.memory,
  api,
  dialogs,
  onAnnounce: announce,
})

const usageView = createUsageView({
  root: viewSections.usage,
  api,
  onNavigate: setHash,
  getComputerLabel: activeComputerName,
})

const settingsView = createSettingsView({
  root: viewSections.settings,
  api,
  dialogs,
  onAnnounce: announce,
  onRefreshState: refreshState,
  onThemeChange: (pref) => {
    saveThemePref(pref)
    applyTheme(pref)
  },
  getThemePref: () => stateStore.themePref,
  onLanguageChange: async (pref) => {
    await setLanguage(pref)
    announce(t('Language updated.'))
  },
  getBrowserNotify: () => stateStore.browserNotify,
  onBrowserNotifyChange: async (enable) => {
    if (!enable) {
      stateStore.browserNotify = false
      saveBrowserNotifyPref(false)
      return false
    }
    if (!window.isSecureContext || typeof Notification === 'undefined') return false
    const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
    const ok = perm === 'granted'
    stateStore.browserNotify = ok
    saveBrowserNotifyPref(ok)
    if (!ok) announce(t('Browser notifications were blocked.'))
    return ok
  },
})

function syncRoute() {
  const parsed = parseHash()
  stateStore.view = parsed.view
  closeMenu(false)

  for (const [key, section] of Object.entries(viewSections)) {
    section.hidden = key !== parsed.view
  }

  for (const link of navLinks) {
    const active = link.dataset.view === parsed.view
    link.classList.toggle('is-active', active)
    if (active) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
  }

  updateRemoteBanner()

  if (parsed.view === 'office') {
    stateStore.selectedAgentId = parsed.agentId || null
    const officeData = officeDataForScene()
    if (scene) {
      scene.select(stateStore.selectedAgentId)
      if (officeData) scene.setState(officeData)
    }
    officeView.update(officeData, stateStore.selectedAgentId)
  } else if (parsed.view === 'tasks') {
    tasksView.openTask(parsed.taskId || null)
    const d = activeData()
    if (d) tasksView.update(d)
  } else if (parsed.view === 'handoffs') {
    stateStore.pendingHandoffId = parsed.handoffId || null
    const d = activeData()
    if (d) {
      handoffsView.update(d)
      if (stateStore.pendingHandoffId) {
        const targetId = stateStore.pendingHandoffId
        stateStore.pendingHandoffId = null
        window.requestAnimationFrame(() => handoffsView.focusHandoff(targetId))
      }
    }
  } else if (parsed.view === 'memory') {
    stateStore.pendingNoteId = parsed.noteId || null
    memoryView.ensureLoaded()
    if (stateStore.pendingNoteId) memoryView.selectNote(stateStore.pendingNoteId)
  } else if (parsed.view === 'usage') {
    usageView.ensureLoaded()
  } else if (parsed.view === 'settings') {
    stateStore.pendingSettingsSection = parsed.section || 'general'
    settingsView.openSection(stateStore.pendingSettingsSection)
  }
}

function applyActiveDataToViews() {
  const data = activeData()
  if (!data) return
  elDemoBadge.hidden = data.demo !== true
  updateCounts(data)
  needsPanel.update(data)

  const officeData = officeDataForScene()
  if (scene && officeData) scene.setState(officeData)
  if (officeData) officeView.update(officeData, stateStore.selectedAgentId)

  tasksView.update(data)
  handoffsView.update(data)
  memoryView.updateFromState(data)
  usageView.updateFromState(data)
  if (stateStore.localData) settingsView.updateFromState(stateStore.localData)

  if (stateStore.pendingHandoffId && stateStore.view === 'handoffs') {
    const id = stateStore.pendingHandoffId
    stateStore.pendingHandoffId = null
    window.requestAnimationFrame(() => handoffsView.focusHandoff(id))
  }
}

function applyLocalState(nextState) {
  if (!nextState || typeof nextState !== 'object') return
  stateStore.localData = nextState

  // Sync server language once if user has no explicit local preference stored.
  if (!appliedServerLang && nextState.settings?.lang && !loadStoredLanguagePref()) {
    appliedServerLang = true
    setLanguage(nextState.settings.lang, { persist: false })
  }

  updateComputerSwitcher(nextState)
  maybeBrowserNotify(nextState)
  applyActiveDataToViews()
}

async function refreshState() {
  try {
    const freshLocal = await api.getLocalState()
    updateConnectionUi('connected')
    applyLocalState(freshLocal)
    if (isRemoteSelected()) {
      await fetchRemoteState()
    }
  } catch (error) {
    if (!isRemoteSelected()) updateConnectionUi('reconnecting')
    throw error
  }
}

function initScene() {
  const canvas = officeView.getCanvas()
  scene = createScene(canvas, {
    theme: resolveEffectiveTheme(stateStore.themePref),
    reducedMotion: Boolean(reducedMotionMedia && reducedMotionMedia.matches),
    onSelect: handleSelectAgent,
    onSelectHandoff: handleSelectHandoff,
  })
}

// Event listeners
elComputerSwitch.addEventListener('change', () => selectComputer(elComputerSwitch.value))
elBtnRemoteLocal.addEventListener('click', () => selectComputer('local'))
elBtnNeeds.addEventListener('click', () => needsPanel.open(activeData()))

elBtnMenu.addEventListener('click', (event) => {
  event.stopPropagation()
  if (menuOpen) closeMenu(false)
  else openMenu(elBtnMenu)
})

if (elBtnMobileMore) {
  elBtnMobileMore.addEventListener('click', (event) => {
    event.stopPropagation()
    if (menuOpen) closeMenu(false)
    else openMenu(elBtnMobileMore)
  })
}

document.addEventListener('click', (event) => {
  if (!menuOpen) return
  if (elMenu.contains(event.target) || elBtnMenu.contains(event.target) || elBtnMobileMore?.contains(event.target)) return
  closeMenu(false)
})

elMenu.addEventListener('click', (event) => {
  const target = event.target
  if (target instanceof Element && target.closest('a.menu-item')) {
    closeMenu(false)
  }
})

for (const btn of themeButtons) {
  btn.addEventListener('click', () => {
    const nextPref = btn.dataset.themeValue
    if (nextPref === 'auto' || nextPref === 'light' || nextPref === 'dark') {
      saveThemePref(nextPref)
      applyTheme(nextPref)
    }
  })
}

if (prefersDarkMedia) {
  const onSchemeChange = () => {
    if (stateStore.themePref === 'auto') applyTheme('auto')
  }
  if (typeof prefersDarkMedia.addEventListener === 'function') {
    prefersDarkMedia.addEventListener('change', onSchemeChange)
  }
}

elBtnReplay.addEventListener('click', () => {
  closeMenu(false)
  openReplay({
    date: todayLocalISO(),
    base: isRemoteSelected() ? `/api/computers/${encodeURIComponent(stateStore.selectedComputer)}` : '/api',
  })
})

elBtnPair.addEventListener('click', () => {
  closeMenu(false)
  dialogs.openPairDialog({
    getPairInfo: api.getPairInfo,
    onAnnounce: announce,
  })
})

elRetryConn.addEventListener('click', () => {
  refreshState().catch(() => {})
  if (stream) stream.reconnectNow()
})

window.addEventListener('hashchange', syncRoute)

window.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return
  if (menuOpen) {
    closeMenu(true)
    return
  }
  const openModal = document.querySelector('dialog[open]')
  if (openModal) return
  if (stateStore.view === 'office' && officeView.isPanelOpen()) {
    handleSelectAgent(null)
  }
})

window.addEventListener('beforeunload', () => {
  stopRemotePolling()
  if (stream) stream.close()
  if (scene) scene.destroy()
})

onLanguage(() => {
  applyStaticTranslations(document)
  updateRemoteBanner()
  officeView.resetLocale()
  tasksView.resetLocale()
  handoffsView.resetLocale()
  memoryView.resetLocale()
  usageView.resetLocale()
  settingsView.resetLocale()
  if (stateStore.localData) updateComputerSwitcher(stateStore.localData)
})

// Boot sequence
async function boot() {
  applyTheme(stateStore.themePref)
  await initI18n()
  applyStaticTranslations(document)
  initScene()
  syncRoute()

  api
    .getLocalState()
    .then((initial) => {
      updateConnectionUi('connected')
      applyLocalState(initial)
    })
    .catch(() => {
      updateConnectionUi('reconnecting')
    })

  stream = api.connectStream({
    onState: applyLocalState,
    onStatus: updateConnectionUi,
  })
}

boot()
