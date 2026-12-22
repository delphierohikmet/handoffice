async function apiRequest(method, path, body, { signal } = {}) {
  const headers = { Accept: 'application/json' };
  const init = {
    method,
    headers,
    credentials: 'same-origin',
    signal,
  };

  if (method === 'POST' || method === 'PUT' || method === 'DELETE') {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body ?? {});
  }

  const response = await fetch(path, init);
  let payload = null;
  const text = await response.text();
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const message = payload && typeof payload.error === 'string' && payload.error.trim()
      ? payload.error.trim()
      : `Request failed (${response.status})`;
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }

  return payload;
}

export function getState({ signal } = {}) {
  return apiRequest('GET', '/api/state', undefined, { signal });
}

export function createHandoff(input) {
  const payload = {
    title: input.title,
    to: input.to,
    cwd: input.cwd,
  };
  if (input.parentId) payload.parentId = input.parentId;
  if (input.done !== undefined) payload.done = input.done;
  if (input.next !== undefined) payload.next = input.next;
  if (Array.isArray(input.decisions)) payload.decisions = input.decisions;
  if (Array.isArray(input.files)) payload.files = input.files;
  if (Array.isArray(input.rules)) payload.rules = input.rules;
  return apiRequest('POST', '/api/handoffs', payload);
}

export function acceptHandoff(id) {
  return apiRequest('POST', `/api/handoffs/${encodeURIComponent(id)}/accept`, {});
}

export function completeHandoff(id, result) {
  return apiRequest('POST', `/api/handoffs/${encodeURIComponent(id)}/complete`, { result: result ?? '' });
}

export function declineHandoff(id, reason) {
  return apiRequest('POST', `/api/handoffs/${encodeURIComponent(id)}/decline`, { reason: reason ?? '' });
}

export function addHandoffRule(id, text) {
  return apiRequest('POST', `/api/handoffs/${encodeURIComponent(id)}/rules`, { text });
}

export function releaseHandoffRule(id, ruleId, reason) {
  return apiRequest(
    'POST',
    `/api/handoffs/${encodeURIComponent(id)}/rules/${encodeURIComponent(ruleId)}/release`,
    { reason }
  );
}

export function getHandoffBrief(id) {
  return apiRequest('GET', `/api/handoffs/${encodeURIComponent(id)}/brief`);
}

export function listMemory({ q = '', project = '', signal } = {}) {
  const params = new URLSearchParams();
  params.set('q', q);
  if (project) params.set('project', project);
  return apiRequest('GET', `/api/memory?${params.toString()}`, undefined, { signal });
}

export function createMemory(input) {
  return apiRequest('POST', '/api/memory', {
    title: input.title,
    body: input.body ?? '',
    tags: Array.isArray(input.tags) ? input.tags : [],
    project: input.project ?? '',
  });
}

export function updateMemory(id, patch) {
  return apiRequest('PUT', `/api/memory/${encodeURIComponent(id)}`, {
    title: patch.title,
    body: patch.body ?? '',
    tags: Array.isArray(patch.tags) ? patch.tags : [],
    project: patch.project ?? '',
  });
}

export function deleteMemory(id) {
  return apiRequest('DELETE', `/api/memory/${encodeURIComponent(id)}`, {});
}

export function startJob(input) {
  const payload = {
    vendor: input.vendor,
    cwd: input.cwd,
  };
  if (input.prompt) payload.prompt = input.prompt;
  if (input.handoffId) payload.handoffId = input.handoffId;
  return apiRequest('POST', '/api/jobs', payload);
}

export function stopJob(id) {
  return apiRequest('POST', `/api/jobs/${encodeURIComponent(id)}/stop`, {});
}

export function getPairInfo() {
  return apiRequest('GET', '/api/pair');
}

export function connectStream({ onState, onStatus }) {
  let source = null;
  let timer = null;
  let closed = false;
  let attempt = 0;

  function clearTimer() {
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
  }

  function closeSource() {
    if (source) {
      source.close();
      source = null;
    }
  }

  function scheduleReconnect() {
    if (closed || timer !== null) return;
    const delay = Math.min(15000, 1000 * (2 ** Math.min(attempt, 4)));
    attempt += 1;
    timer = window.setTimeout(() => {
      timer = null;
      open();
    }, delay);
  }

  function open() {
    if (closed) return;
    clearTimer();
    closeSource();

    try {
      source = new EventSource('/api/stream');
    } catch {
      onStatus('reconnecting');
      scheduleReconnect();
      return;
    }

    source.addEventListener('open', () => {
      attempt = 0;
      onStatus('connected');
    });

    source.addEventListener('state', (event) => {
      attempt = 0;
      try {
        const nextState = JSON.parse(event.data);
        onStatus('connected');
        onState(nextState);
      } catch {
        // Ignore malformed event payloads so a single frame does not break the stream.
      }
    });

    source.addEventListener('error', () => {
      closeSource();
      if (closed) return;
      onStatus('reconnecting');
      scheduleReconnect();
    });
  }

  function handleOnline() {
    if (closed) return;
    attempt = 0;
    open();
  }

  window.addEventListener('online', handleOnline);
  open();

  return {
    reconnectNow() {
      if (closed) return;
      attempt = 0;
      open();
    },
    close() {
      closed = true;
      clearTimer();
      closeSource();
      window.removeEventListener('online', handleOnline);
    },
  };
}
