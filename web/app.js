import { createScene } from './scene/scene.js';
import { openReplay } from './replay.js';
import * as api from './ui/api.js';
import * as dialogs from './ui/dialogs.js';
import { todayLocalISO } from './ui/dom.js';
import { createOfficeView } from './ui/office.js';
import { createHandoffsView } from './ui/handoffs.js';
import { createMemoryView } from './ui/memory.js';

const THEME_STORAGE_KEY = 'handoffice.theme';
const THEME_CYCLE = ['auto', 'light', 'dark'];

const stateStore = {
  data: null,
  view: 'office',
  selectedAgentId: null,
  pendingHandoffId: null,
  pendingNoteId: null,
  themePref: loadThemePref(),
  connStatus: 'connecting',
};

const elDemoBadge = document.getElementById('demo-badge');
const elConnBadge = document.getElementById('conn-badge');
const elRetryConn = document.getElementById('btn-retry-conn');
const elBtnReplay = document.getElementById('btn-replay');
const elBtnPair = document.getElementById('btn-pair');
const elBtnThemeMobile = document.getElementById('btn-theme-mobile');
const elToast = document.getElementById('toast-region');

const elNavHandoffsCount = document.getElementById('nav-handoffs-count');
const elNavMemoryCount = document.getElementById('nav-memory-count');
const elMobileHandoffsCount = document.getElementById('mobile-handoffs-count');
const elMobileMemoryCount = document.getElementById('mobile-memory-count');

const viewSections = {
  office: document.getElementById('view-office'),
  handoffs: document.getElementById('view-handoffs'),
  memory: document.getElementById('view-memory'),
};

const themeButtons = Array.from(document.querySelectorAll('.theme-opt'));
const navLinks = Array.from(document.querySelectorAll('[data-view]'));

const prefersDarkMedia = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
const reducedMotionMedia = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

let toastTimer = null;
let scene = null;
let stream = null;
let lastConnectedAnnounce = true;

function loadThemePref() {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'auto' || saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Ignore storage access errors in restricted browsing modes.
  }
  return 'auto';
}

function saveThemePref(pref) {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, pref);
  } catch {
    // Ignore storage access errors.
  }
}

function resolveEffectiveTheme(pref) {
  if (pref === 'light' || pref === 'dark') return pref;
  return prefersDarkMedia && prefersDarkMedia.matches ? 'dark' : 'light';
}

function applyTheme(pref) {
  stateStore.themePref = pref;
  const effective = resolveEffectiveTheme(pref);
  document.documentElement.dataset.theme = effective;
  document.documentElement.dataset.themePref = pref;

  for (const btn of themeButtons) {
    const active = btn.dataset.themeValue === pref;
    btn.setAttribute('aria-checked', active ? 'true' : 'false');
    btn.classList.toggle('is-active', active);
  }

  if (elBtnThemeMobile) {
    const label = pref === 'auto' ? 'Auto' : pref === 'light' ? 'Light' : 'Dark';
    elBtnThemeMobile.setAttribute('aria-label', `Theme: ${label}`);
    elBtnThemeMobile.setAttribute('title', `Theme: ${label}`);
  }

  if (scene) {
    scene.setTheme(effective);
  }
}

function announce(message) {
  if (!elToast || !message) return;
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
    toastTimer = null;
  }
  elToast.textContent = String(message);
  elToast.classList.add('is-visible');
  toastTimer = window.setTimeout(() => {
    elToast.classList.remove('is-visible');
    toastTimer = null;
  }, 3200);
}

function parseHash() {
  const raw = (window.location.hash || '').replace(/^#\/?/, '').trim();
  if (!raw) return { view: 'office', agentId: null };
  const parts = raw.split('/').filter(Boolean);
  const head = parts[0];
  if (head === 'office') {
    if (parts[1] === 'agent' && parts[2]) {
      return { view: 'office', agentId: decodeURIComponent(parts.slice(2).join('/')) };
    }
    return { view: 'office', agentId: null };
  }
  if (head === 'handoffs') {
    return { view: 'handoffs', handoffId: parts[1] ? decodeURIComponent(parts[1]) : null };
  }
  if (head === 'memory') {
    return { view: 'memory', noteId: parts[1] ? decodeURIComponent(parts[1]) : null };
  }
  return { view: 'office', agentId: null };
}

function setHash(hash) {
  if (window.location.hash !== hash) {
    window.location.hash = hash;
  } else {
    syncRoute();
  }
}

function updateCounts(state) {
  const openHandoffs = Array.isArray(state?.handoffs)
    ? state.handoffs.filter((h) => h.status === 'open' || h.status === 'accepted').length
    : 0;
  const memoryCount = Number.isFinite(state?.memoryCount) ? state.memoryCount : 0;

  for (const el of [elNavHandoffsCount, elMobileHandoffsCount]) {
    if (!el) continue;
    el.textContent = String(openHandoffs);
    el.hidden = openHandoffs <= 0;
  }
  for (const el of [elNavMemoryCount, elMobileMemoryCount]) {
    if (!el) continue;
    el.textContent = String(memoryCount);
    el.hidden = memoryCount <= 0;
  }
}

function updateConnectionUi(status) {
  stateStore.connStatus = status;
  if (status === 'reconnecting') {
    elConnBadge.hidden = false;
    if (lastConnectedAnnounce) {
      lastConnectedAnnounce = false;
      announce('Connection lost. Reconnecting…');
    }
  } else if (status === 'connected') {
    const wasReconnecting = !elConnBadge.hidden;
    elConnBadge.hidden = true;
    lastConnectedAnnounce = true;
    if (wasReconnecting) {
      announce('Reconnected.');
    }
  }
}

function handleSelectAgent(agentId) {
  stateStore.selectedAgentId = agentId || null;
  if (scene) {
    scene.select(stateStore.selectedAgentId);
  }
  if (stateStore.view === 'office') {
    const targetHash = stateStore.selectedAgentId
      ? `#office/agent/${encodeURIComponent(stateStore.selectedAgentId)}`
      : '#office';
    if (window.location.hash !== targetHash) {
      window.history.replaceState(null, '', targetHash);
    }
  }
  officeView.update(stateStore.data, stateStore.selectedAgentId);
}

function handleSelectHandoff(handoffId) {
  if (!handoffId) return;
  setHash(`#handoffs/${encodeURIComponent(handoffId)}`);
}

function findActiveParentHandoffForAgent(agent) {
  const handoffs = Array.isArray(stateStore.data?.handoffs) ? stateStore.data.handoffs : [];
  if (!agent) return null;
  return handoffs.find((h) => h.status === 'accepted' && agent.cwd && h.cwd === agent.cwd) || null;
}

function handleHandOffAgent(agent) {
  if (!agent) return;
  const parentHandoff = findActiveParentHandoffForAgent(agent);
  const defaultTo = agent.vendor === 'codex' ? 'claude' : 'codex';
  const doneParts = [];
  if (agent.report && agent.report.trim()) {
    doneParts.push(agent.report.trim().slice(0, 600));
  } else if (agent.now) {
    doneParts.push(agent.now);
  }

  dialogs.openHandoffFormDialog({
    state: stateStore.data,
    defaults: {
      title: agent.task ? agent.task.slice(0, 80) : '',
      to: defaultTo,
      cwd: agent.cwd || '',
      done: doneParts.join('\n'),
      fromNote: `Handing off from ${agent.name || agent.vendor}.`,
      parentHandoff,
    },
    onSubmit: async (payload) => {
      const created = await api.createHandoff(payload);
      announce(`Handoff "${created.title}" created.`);
      await refreshState();
      setHash(`#handoffs/${encodeURIComponent(created.id)}`);
    },
  });
}

const officeView = createOfficeView({
  root: viewSections.office,
  onSelectAgent: handleSelectAgent,
  onSelectHandoff: handleSelectHandoff,
  onHandOffAgent: handleHandOffAgent,
  onOpenHandoffs: () => setHash('#handoffs'),
});

const handoffsView = createHandoffsView({
  root: viewSections.handoffs,
  api,
  dialogs,
  onAnnounce: announce,
  onRefreshState: refreshState,
});

const memoryView = createMemoryView({
  root: viewSections.memory,
  api,
  dialogs,
  onAnnounce: announce,
});

function syncRoute() {
  const parsed = parseHash();
  stateStore.view = parsed.view;

  for (const [key, section] of Object.entries(viewSections)) {
    section.hidden = key !== parsed.view;
  }

  for (const link of navLinks) {
    const active = link.dataset.view === parsed.view;
    link.classList.toggle('is-active', active);
    if (active) {
      link.setAttribute('aria-current', 'page');
    } else {
      link.removeAttribute('aria-current');
    }
  }

  if (parsed.view === 'office') {
    stateStore.selectedAgentId = parsed.agentId || null;
    if (scene) {
      scene.select(stateStore.selectedAgentId);
      if (stateStore.data) scene.setState(stateStore.data);
    }
    officeView.update(stateStore.data, stateStore.selectedAgentId);
  } else if (parsed.view === 'handoffs') {
    stateStore.pendingHandoffId = parsed.handoffId || null;
    if (stateStore.data) {
      handoffsView.update(stateStore.data);
      if (stateStore.pendingHandoffId) {
        const targetId = stateStore.pendingHandoffId;
        stateStore.pendingHandoffId = null;
        window.requestAnimationFrame(() => {
          handoffsView.focusHandoff(targetId);
        });
      }
    }
  } else if (parsed.view === 'memory') {
    stateStore.pendingNoteId = parsed.noteId || null;
    memoryView.ensureLoaded();
    if (stateStore.pendingNoteId) {
      memoryView.selectNote(stateStore.pendingNoteId);
    }
  }
}

function applyState(nextState) {
  if (!nextState || typeof nextState !== 'object') return;
  stateStore.data = nextState;

  elDemoBadge.hidden = nextState.demo !== true;
  updateCounts(nextState);

  if (scene) {
    scene.setState(nextState);
  }

  officeView.update(nextState, stateStore.selectedAgentId);
  handoffsView.update(nextState);
  memoryView.updateFromState(nextState);

  if (stateStore.pendingHandoffId && stateStore.view === 'handoffs') {
    const id = stateStore.pendingHandoffId;
    stateStore.pendingHandoffId = null;
    window.requestAnimationFrame(() => handoffsView.focusHandoff(id));
  }
}

async function refreshState() {
  try {
    const fresh = await api.getState();
    updateConnectionUi('connected');
    applyState(fresh);
  } catch (error) {
    updateConnectionUi('reconnecting');
    throw error;
  }
}

function initScene() {
  const canvas = officeView.getCanvas();
  scene = createScene(canvas, {
    theme: resolveEffectiveTheme(stateStore.themePref),
    reducedMotion: Boolean(reducedMotionMedia && reducedMotionMedia.matches),
    onSelect(agentId) {
      handleSelectAgent(agentId);
    },
    onSelectHandoff(handoffId) {
      handleSelectHandoff(handoffId);
    },
  });
}

// Theme controls
for (const btn of themeButtons) {
  btn.addEventListener('click', () => {
    const nextPref = btn.dataset.themeValue;
    if (nextPref === 'auto' || nextPref === 'light' || nextPref === 'dark') {
      saveThemePref(nextPref);
      applyTheme(nextPref);
    }
  });
}

if (elBtnThemeMobile) {
  elBtnThemeMobile.addEventListener('click', () => {
    const idx = THEME_CYCLE.indexOf(stateStore.themePref);
    const nextPref = THEME_CYCLE[(idx + 1) % THEME_CYCLE.length];
    saveThemePref(nextPref);
    applyTheme(nextPref);
    announce(`Theme: ${nextPref}`);
  });
}

if (prefersDarkMedia) {
  const onSchemeChange = () => {
    if (stateStore.themePref === 'auto') {
      applyTheme('auto');
    }
  };
  if (typeof prefersDarkMedia.addEventListener === 'function') {
    prefersDarkMedia.addEventListener('change', onSchemeChange);
  }
}

elBtnReplay.addEventListener('click', () => {
  openReplay({
    date: todayLocalISO(),
    demo: Boolean(stateStore.data && stateStore.data.demo),
  });
});

elBtnPair.addEventListener('click', () => {
  dialogs.openPairDialog({
    getPairInfo: api.getPairInfo,
    onAnnounce: announce,
  });
});

elRetryConn.addEventListener('click', () => {
  refreshState().catch(() => {});
  if (stream) stream.reconnectNow();
});

window.addEventListener('hashchange', syncRoute);

window.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  const openModal = document.querySelector('dialog[open]');
  if (openModal) return;
  if (stateStore.view === 'office' && officeView.isPanelOpen()) {
    handleSelectAgent(null);
  }
});

window.addEventListener('beforeunload', () => {
  if (stream) stream.close();
  if (scene) scene.destroy();
});

// Boot sequence
applyTheme(stateStore.themePref);
initScene();
syncRoute();

api.getState()
  .then((initial) => {
    updateConnectionUi('connected');
    applyState(initial);
  })
  .catch(() => {
    updateConnectionUi('reconnecting');
  });

stream = api.connectStream({
  onState: applyState,
  onStatus: updateConnectionUi,
});
