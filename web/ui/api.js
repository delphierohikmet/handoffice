let apiBase = ''

export function setBase(prefix = '') {
  const raw = String(prefix || '').trim()
  apiBase = raw.endsWith('/') ? raw.slice(0, -1) : raw
}

export function getBase() {
  return apiBase
}

async function apiRequest(method, path, body, { signal, local = false } = {}) {
  const url = `${local ? '' : apiBase}${path}`
  const headers = { Accept: 'application/json' }
  const init = {
    method,
    headers,
    credentials: 'same-origin',
    signal,
  }

  if (method === 'POST' || method === 'PUT' || method === 'DELETE') {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(body ?? {})
  }

  const response = await fetch(url, init)
  let payload = null
  const text = await response.text()
  if (text) {
    try {
      payload = JSON.parse(text)
    } catch {
      payload = null
    }
  }

  if (!response.ok) {
    const message =
      payload && typeof payload.error === 'string' && payload.error.trim() ? payload.error.trim() : `Request failed (${response.status})`
    const error = new Error(message)
    error.status = response.status
    throw error
  }

  return payload
}

// State
export function getState({ signal } = {}) {
  return apiRequest('GET', '/api/state', undefined, { signal })
}

export function getLocalState({ signal } = {}) {
  return apiRequest('GET', '/api/state', undefined, { signal, local: true })
}

// Handoffs
export function createHandoff(input) {
  const payload = {
    title: input.title,
    to: input.to,
    cwd: input.cwd,
  }
  if (input.parentId) payload.parentId = input.parentId
  if (input.done !== undefined) payload.done = input.done
  if (input.next !== undefined) payload.next = input.next
  if (Array.isArray(input.decisions)) payload.decisions = input.decisions
  if (Array.isArray(input.files)) payload.files = input.files
  if (Array.isArray(input.rules)) payload.rules = input.rules
  return apiRequest('POST', '/api/handoffs', payload)
}

export function acceptHandoff(id) {
  return apiRequest('POST', `/api/handoffs/${encodeURIComponent(id)}/accept`, {})
}

export function completeHandoff(id, result) {
  return apiRequest('POST', `/api/handoffs/${encodeURIComponent(id)}/complete`, { result: result ?? '' })
}

export function declineHandoff(id, reason) {
  return apiRequest('POST', `/api/handoffs/${encodeURIComponent(id)}/decline`, { reason: reason ?? '' })
}

export function addHandoffRule(id, text) {
  return apiRequest('POST', `/api/handoffs/${encodeURIComponent(id)}/rules`, { text })
}

export function releaseHandoffRule(id, ruleId, reason) {
  return apiRequest('POST', `/api/handoffs/${encodeURIComponent(id)}/rules/${encodeURIComponent(ruleId)}/release`, { reason })
}

export function getHandoffBrief(id) {
  return apiRequest('GET', `/api/handoffs/${encodeURIComponent(id)}/brief`)
}

// Memory
export function listMemory({ q = '', project = '', signal } = {}) {
  const params = new URLSearchParams()
  params.set('q', q)
  if (project) params.set('project', project)
  return apiRequest('GET', `/api/memory?${params.toString()}`, undefined, { signal })
}

export function createMemory(input) {
  return apiRequest('POST', '/api/memory', {
    title: input.title,
    body: input.body ?? '',
    tags: Array.isArray(input.tags) ? input.tags : [],
    project: input.project ?? '',
  })
}

export function updateMemory(id, patch) {
  return apiRequest('PUT', `/api/memory/${encodeURIComponent(id)}`, {
    title: patch.title,
    body: patch.body ?? '',
    tags: Array.isArray(patch.tags) ? patch.tags : [],
    project: patch.project ?? '',
  })
}

export function deleteMemory(id) {
  return apiRequest('DELETE', `/api/memory/${encodeURIComponent(id)}`, {})
}

// Tasks
export function getTask(id, { signal } = {}) {
  return apiRequest('GET', `/api/tasks/${encodeURIComponent(id)}`, undefined, { signal })
}

export function createTask(input) {
  return apiRequest('POST', '/api/tasks', input)
}

export function updateTask(id, patch) {
  return apiRequest('PUT', `/api/tasks/${encodeURIComponent(id)}`, patch)
}

export function deleteTask(id) {
  return apiRequest('DELETE', `/api/tasks/${encodeURIComponent(id)}`, {})
}

export function queueTask(id) {
  return apiRequest('POST', `/api/tasks/${encodeURIComponent(id)}/queue`, {})
}

export function cancelTask(id) {
  return apiRequest('POST', `/api/tasks/${encodeURIComponent(id)}/cancel`, {})
}

export function retryTask(id) {
  return apiRequest('POST', `/api/tasks/${encodeURIComponent(id)}/retry`, {})
}

export function sayTask(id, { text, now = false }) {
  return apiRequest('POST', `/api/tasks/${encodeURIComponent(id)}/say`, { text, now: Boolean(now) })
}

export function getTaskDiff(id, { signal } = {}) {
  return apiRequest('GET', `/api/tasks/${encodeURIComponent(id)}/diff`, undefined, { signal })
}

export function approveTask(id, { force = false } = {}) {
  const payload = force ? { force: true } : {}
  return apiRequest('POST', `/api/tasks/${encodeURIComponent(id)}/approve`, payload)
}

export function undoTask(id) {
  return apiRequest('POST', `/api/tasks/${encodeURIComponent(id)}/undo`, {})
}

export function rejectTask(id, { reason = '', again = false } = {}) {
  return apiRequest('POST', `/api/tasks/${encodeURIComponent(id)}/reject`, { reason, again: Boolean(again) })
}

// Changes & Jobs
export function getChanges(cwd, { signal } = {}) {
  const params = new URLSearchParams()
  params.set('cwd', cwd)
  return apiRequest('GET', `/api/changes?${params.toString()}`, undefined, { signal })
}

export function startJob(input) {
  const payload = {
    vendor: input.vendor,
    cwd: input.cwd,
  }
  if (input.prompt) payload.prompt = input.prompt
  if (input.handoffId) payload.handoffId = input.handoffId
  return apiRequest('POST', '/api/jobs', payload)
}

export function stopJob(id) {
  return apiRequest('POST', `/api/jobs/${encodeURIComponent(id)}/stop`, {})
}

export function getJobLog(id, { signal } = {}) {
  return apiRequest('GET', `/api/jobs/${encodeURIComponent(id)}/log`, undefined, { signal })
}

// Questions
export function answerQuestion(id, { text }) {
  return apiRequest('POST', `/api/questions/${encodeURIComponent(id)}/answer`, { text })
}

// Schedules
export function createSchedule(input) {
  return apiRequest('POST', '/api/schedules', input)
}

export function updateSchedule(id, patch) {
  return apiRequest('PUT', `/api/schedules/${encodeURIComponent(id)}`, patch)
}

export function deleteSchedule(id) {
  return apiRequest('DELETE', `/api/schedules/${encodeURIComponent(id)}`, {})
}

export function runSchedule(id) {
  return apiRequest('POST', `/api/schedules/${encodeURIComponent(id)}/run`, {})
}

// Usage
export function getUsage({ from, to, signal } = {}) {
  const params = new URLSearchParams()
  if (from) params.set('from', from)
  if (to) params.set('to', to)
  return apiRequest('GET', `/api/usage?${params.toString()}`, undefined, { signal })
}

// Local-only endpoints (never prefixed by remote computer base)
export function getPairInfo() {
  return apiRequest('GET', '/api/pair', undefined, { local: true })
}

export function getSettings({ signal } = {}) {
  return apiRequest('GET', '/api/settings', undefined, { signal, local: true })
}

export function updateSettings(patch) {
  return apiRequest('PUT', '/api/settings', patch, { local: true })
}

export function listPeople({ signal } = {}) {
  return apiRequest('GET', '/api/people', undefined, { signal, local: true })
}

export function invitePerson({ name, role }) {
  return apiRequest('POST', '/api/people', { name, role }, { local: true })
}

export function updatePersonRole(id, { role }) {
  return apiRequest('PUT', `/api/people/${encodeURIComponent(id)}`, { role }, { local: true })
}

export function createPersonLink(id) {
  return apiRequest('POST', `/api/people/${encodeURIComponent(id)}/link`, {}, { local: true })
}

export function removePerson(id) {
  return apiRequest('DELETE', `/api/people/${encodeURIComponent(id)}`, {}, { local: true })
}

export function addComputer({ link, name }) {
  return apiRequest('POST', '/api/computers', { link, name }, { local: true })
}

export function removeComputer(id) {
  return apiRequest('DELETE', `/api/computers/${encodeURIComponent(id)}`, {}, { local: true })
}

export function listPlugins({ signal } = {}) {
  return apiRequest('GET', '/api/plugins', undefined, { signal, local: true })
}

export function enablePlugin(name) {
  return apiRequest('POST', `/api/plugins/${encodeURIComponent(name)}/enable`, {}, { local: true })
}

export function disablePlugin(name) {
  return apiRequest('POST', `/api/plugins/${encodeURIComponent(name)}/disable`, {}, { local: true })
}

export function connectStream({ onState, onStatus }) {
  let source = null
  let timer = null
  let closed = false
  let attempt = 0

  function clearTimer() {
    if (timer !== null) {
      window.clearTimeout(timer)
      timer = null
    }
  }

  function closeSource() {
    if (source) {
      source.close()
      source = null
    }
  }

  function scheduleReconnect() {
    if (closed || timer !== null) return
    const delay = Math.min(15000, 1000 * 2 ** Math.min(attempt, 4))
    attempt += 1
    timer = window.setTimeout(() => {
      timer = null
      open()
    }, delay)
  }

  function open() {
    if (closed) return
    clearTimer()
    closeSource()

    try {
      source = new EventSource('/api/stream')
    } catch {
      onStatus('reconnecting')
      scheduleReconnect()
      return
    }

    source.addEventListener('open', () => {
      attempt = 0
      onStatus('connected')
    })

    source.addEventListener('state', (event) => {
      attempt = 0
      try {
        const nextState = JSON.parse(event.data)
        onStatus('connected')
        onState(nextState)
      } catch {
        // Ignore malformed event payloads so a single frame does not break the stream.
      }
    })

    source.addEventListener('error', () => {
      closeSource()
      if (closed) return
      onStatus('reconnecting')
      scheduleReconnect()
    })
  }

  function handleOnline() {
    if (closed) return
    attempt = 0
    open()
  }

  window.addEventListener('online', handleOnline)
  open()

  return {
    reconnectNow() {
      if (closed) return
      attempt = 0
      open()
    },
    close() {
      closed = true
      clearTimer()
      closeSource()
      window.removeEventListener('online', handleOnline)
    },
  }
}
