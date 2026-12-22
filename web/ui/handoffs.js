import {
  el,
  clear,
  svgIcon,
  vendorLabel,
  vendorShort,
  vendorColorClass,
  HANDOFF_STATUS_LABELS,
  JOB_STATUS_LABELS,
  formatRelative,
  formatDateTime,
  formatDuration,
  copyText,
  withPreservedState,
} from './dom.js'

function countRuleCarry(handoff, rule, byId) {
  if (rule.origin === handoff.id) return 0
  let count = 0
  let current = handoff
  const seen = new Set([current.id])
  while (current && current.id !== rule.origin && current.parentId) {
    if (seen.has(current.parentId)) break
    const parent = byId.get(current.parentId)
    if (!parent) break
    seen.add(parent.id)
    const hasRule = Array.isArray(parent.rules) && parent.rules.some((r) => r.id === rule.id)
    if (!hasRule) break
    count += 1
    current = parent
  }
  return Math.max(1, count)
}

function buildChains(handoffs) {
  const byId = new Map()
  for (const h of handoffs) {
    byId.set(h.id, h)
  }

  const childrenMap = new Map()
  const roots = []

  for (const h of handoffs) {
    const parent = h.parentId && h.parentId !== h.id ? byId.get(h.parentId) : null
    if (parent) {
      let kids = childrenMap.get(parent.id)
      if (!kids) {
        kids = []
        childrenMap.set(parent.id, kids)
      }
      kids.push(h)
    } else {
      roots.push(h)
    }
  }

  const visited = new Set()
  const chains = []

  function flatten(root) {
    const items = []
    const stack = [root]
    while (stack.length > 0) {
      const node = stack.shift()
      if (!node || visited.has(node.id)) continue
      visited.add(node.id)
      items.push(node)
      const kids = childrenMap.get(node.id)
      if (kids && kids.length > 0) {
        const sorted = kids.slice().sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
        stack.unshift(...sorted)
      }
    }
    return items
  }

  for (const root of roots) {
    const items = flatten(root)
    if (items.length > 0) chains.push(items)
  }

  // Include any handoffs involved in an unexpected cycle.
  for (const h of handoffs) {
    if (!visited.has(h.id)) {
      const items = flatten(h)
      if (items.length > 0) chains.push(items)
    }
  }

  chains.sort((a, b) => {
    const maxA = Math.max(...a.map((x) => x.completedAt || x.acceptedAt || x.createdAt || 0))
    const maxB = Math.max(...b.map((x) => x.completedAt || x.acceptedAt || x.createdAt || 0))
    return maxB - maxA
  })

  return { chains, byId }
}

function projectNameFromHandoff(h) {
  if (h.project) return h.project
  if (!h.cwd) return ''
  const parts = String(h.cwd)
    .split(/[\\/]+/)
    .filter(Boolean)
  return parts.length ? parts[parts.length - 1] : h.cwd
}

export function createHandoffsView({ root, api, dialogs, onAnnounce, onRefreshState }) {
  let state = null
  let statusFilter = 'all'
  let projectFilter = ''
  let lastRenderKey = ''
  const cardErrors = new Map()
  const jobErrors = new Map()
  const busyCards = new Set()
  const busyJobs = new Set()

  const statusSelect = el(
    'select',
    {
      className: 'field-select filter-select',
      'aria-label': 'Filter by status',
      onChange: () => {
        statusFilter = statusSelect.value
        lastRenderKey = ''
        render()
      },
    },
    el('option', { value: 'all', textContent: 'All statuses' }),
    el('option', { value: 'open', textContent: 'Open' }),
    el('option', { value: 'accepted', textContent: 'Accepted' }),
    el('option', { value: 'done', textContent: 'Done' }),
    el('option', { value: 'declined', textContent: 'Declined' }),
  )

  const projectSelect = el(
    'select',
    {
      className: 'field-select filter-select',
      'aria-label': 'Filter by project',
      onChange: () => {
        projectFilter = projectSelect.value
        lastRenderKey = ''
        render()
      },
    },
    el('option', { value: '', textContent: 'All projects' }),
  )

  const newBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-handoff',
      onClick: () => openCreateDialog(),
    },
    svgIcon('plus', 15),
    'New handoff',
  )

  const header = el(
    'div',
    { className: 'view-header' },
    el(
      'div',
      { className: 'view-header-title' },
      el('h1', { className: 'view-title', textContent: 'Handoffs' }),
      el('p', { className: 'view-subtitle', textContent: 'Work moves between desks. Rules travel word for word.' }),
    ),
    el('div', { className: 'view-header-controls' }, statusSelect, projectSelect, newBtn),
  )

  const jobsSection = el('section', { className: 'jobs-section', 'aria-label': 'Agent jobs', hidden: true })
  const chainsList = el('div', { className: 'chains-list' })
  const body = el('div', { className: 'view-body handoffs-body' }, jobsSection, chainsList)

  root.replaceChildren(header, body)

  function openCreateDialog(parentHandoff = null) {
    dialogs.openHandoffFormDialog({
      state,
      defaults: parentHandoff
        ? {
            parentHandoff,
            cwd: parentHandoff.cwd,
            to: parentHandoff.to === 'any' ? 'codex' : parentHandoff.to,
          }
        : {},
      onSubmit: async (payload) => {
        const created = await api.createHandoff(payload)
        onAnnounce(`Handoff "${created.title}" created.`)
        await onRefreshState()
      },
    })
  }

  async function runCardAction(handoffId, key, fn, { refresh = true } = {}) {
    if (busyCards.has(key)) return
    busyCards.add(key)
    cardErrors.delete(handoffId)
    lastRenderKey = ''
    render()
    try {
      await fn()
      if (refresh) {
        await onRefreshState()
      }
    } catch (error) {
      cardErrors.set(handoffId, error?.message || 'Action failed.')
    } finally {
      busyCards.delete(key)
      lastRenderKey = ''
      render()
    }
  }

  async function runStopJob(jobId) {
    if (busyJobs.has(jobId)) return
    busyJobs.add(jobId)
    jobErrors.delete(jobId)
    lastRenderKey = ''
    render()
    try {
      await api.stopJob(jobId)
      onAnnounce('Job stopped.')
      await onRefreshState()
    } catch (error) {
      jobErrors.set(jobId, error?.message || 'Could not stop job.')
    } finally {
      busyJobs.delete(jobId)
      lastRenderKey = ''
      render()
    }
  }

  function updateProjectOptions() {
    const projects = new Set()
    for (const h of state?.handoffs || []) {
      const p = projectNameFromHandoff(h)
      if (p) projects.add(p)
    }
    const sorted = Array.from(projects).sort((a, b) => a.localeCompare(b))
    const current = projectFilter
    clear(projectSelect)
    projectSelect.appendChild(el('option', { value: '', textContent: 'All projects', selected: !current }))
    for (const p of sorted) {
      projectSelect.appendChild(el('option', { value: p, textContent: p, selected: p === current }))
    }
  }

  function renderJobs() {
    const jobs = Array.isArray(state?.jobs) ? state.jobs : []
    const activeJobs = jobs.filter((j) => j.status === 'running')
    const recentJobs = jobs.filter((j) => j.status !== 'running').slice(0, 5)
    const display = activeJobs.concat(recentJobs)

    clear(jobsSection)
    if (display.length === 0) {
      jobsSection.hidden = true
      return
    }

    jobsSection.hidden = false
    const list = el('div', { className: 'jobs-list' })
    for (const job of display) {
      const isRunning = job.status === 'running'
      const elapsed = isRunning
        ? formatDuration((state.now || Date.now()) - (job.startedAt || Date.now()))
        : job.endedAt && job.startedAt
          ? formatDuration(job.endedAt - job.startedAt)
          : ''
      const errorText = jobErrors.get(job.id)
      const isBusy = busyJobs.has(job.id)

      const stopBtn = isRunning
        ? el(
            'button',
            {
              type: 'button',
              className: 'btn btn-danger btn-sm',
              dataset: { focusKey: `stop-job:${job.id}` },
              disabled: isBusy,
              onClick: () => runStopJob(job.id),
            },
            svgIcon('stop', 13),
            isBusy ? 'Stopping…' : 'Stop',
          )
        : null

      list.appendChild(
        el(
          'div',
          { className: `job-row job-${job.status}` },
          el(
            'div',
            { className: 'job-row-main' },
            el(
              'div',
              { className: 'job-row-title' },
              el('span', { className: `vendor-dot ${vendorColorClass(job.vendor)}`, 'aria-hidden': 'true' }),
              el('span', { className: 'job-vendor', textContent: vendorLabel(job.vendor) }),
              el('span', { className: `job-status job-status-${job.status}`, textContent: JOB_STATUS_LABELS[job.status] || job.status }),
              elapsed ? el('span', { className: 'job-time tabular', textContent: elapsed }) : null,
            ),
            el(
              'div',
              { className: 'job-row-meta' },
              job.cwd ? el('span', { className: 'mono', textContent: job.cwd }) : null,
              job.handoffId
                ? el(
                    'button',
                    {
                      type: 'button',
                      className: 'link-btn mono',
                      onClick: () => focusHandoff(job.handoffId),
                    },
                    job.handoffId,
                  )
                : null,
            ),
            job.result ? el('p', { className: 'job-result', textContent: job.result }) : null,
            errorText ? el('div', { className: 'form-error', role: 'alert', textContent: errorText }) : null,
          ),
          stopBtn ? el('div', { className: 'job-row-actions' }, stopBtn) : null,
        ),
      )
    }

    jobsSection.append(
      el(
        'div',
        { className: 'section-header' },
        el('h2', { className: 'section-title', textContent: activeJobs.length > 0 ? 'Running jobs' : 'Recent jobs' }),
        el('span', { className: 'section-count tabular', textContent: String(display.length) }),
      ),
      list,
    )
  }

  function renderRuleItem(handoff, rule, byId) {
    const carryCount = countRuleCarry(handoff, rule, byId)
    const isReleased = Boolean(rule.released)
    const isTampered = rule.tampered === true

    const metaParts = [carryCount > 0 ? `Carried through ${carryCount} handoff${carryCount === 1 ? '' : 's'}` : 'New on this card']
    if (rule.addedBy) metaParts.push(`Added by ${rule.addedBy}`)
    if (Number.isFinite(rule.addedAt)) metaParts.push(formatDateTime(rule.addedAt))

    const releaseBtn = !isReleased
      ? el(
          'button',
          {
            type: 'button',
            className: 'btn btn-quiet btn-sm rule-release-btn',
            dataset: { focusKey: `release:${handoff.id}:${rule.id}` },
            onClick: () => {
              dialogs.openReleaseRuleDialog({
                handoff,
                rule,
                onSubmit: async (reason) => {
                  await api.releaseHandoffRule(handoff.id, rule.id, reason)
                  onAnnounce('Rule released.')
                  await onRefreshState()
                },
              })
            },
          },
          'Release rule',
        )
      : null

    return el(
      'li',
      {
        className: `rule-item${isReleased ? ' is-released' : ''}${isTampered ? ' is-tampered' : ''}`,
      },
      isTampered
        ? el(
            'div',
            { className: 'rule-tampered-warning', role: 'alert' },
            svgIcon('alert', 15),
            el('span', { textContent: 'Warning: this rule text was changed on disk and no longer matches its checksum.' }),
          )
        : null,
      el(
        'div',
        { className: 'rule-row' },
        el(
          'div',
          { className: 'rule-content' },
          el('p', { className: 'rule-text', textContent: rule.text }),
          el('p', { className: 'rule-meta tabular', textContent: metaParts.join(' · ') }),
          isReleased
            ? el('p', {
                className: 'rule-released-note',
                textContent: `Released by ${rule.released.by || 'human'} · ${formatDateTime(rule.released.at)}. Reason: ${rule.released.reason || 'none given'}`,
              })
            : null,
        ),
        releaseBtn,
      ),
    )
  }

  function renderHandoffCard(h, byId, stepIndex, chainLength) {
    const project = projectNameFromHandoff(h)
    const rules = Array.isArray(h.rules) ? h.rules : []
    const errorMsg = cardErrors.get(h.id)
    const activeJob = (state?.jobs || []).find((j) => j.handoffId === h.id && j.status === 'running')

    const head = el(
      'div',
      { className: 'handoff-card-head' },
      el(
        'div',
        { className: 'handoff-route' },
        el('span', { className: `vendor-dot ${vendorColorClass(h.from)}`, 'aria-hidden': 'true' }),
        el('span', { className: 'handoff-party', textContent: vendorShort(h.from) }),
        svgIcon('arrow-right', 14),
        el('span', { className: `vendor-dot ${vendorColorClass(h.to)}`, 'aria-hidden': 'true' }),
        el('span', { className: 'handoff-party', textContent: vendorShort(h.to) }),
      ),
      el(
        'div',
        { className: 'handoff-head-meta' },
        el('span', { className: `handoff-status status-${h.status}`, textContent: HANDOFF_STATUS_LABELS[h.status] || h.status }),
        project ? el('span', { className: 'handoff-project', textContent: project }) : null,
        chainLength > 1 ? el('span', { className: 'handoff-step tabular', textContent: `${stepIndex + 1} of ${chainLength}` }) : null,
        el('span', { className: 'handoff-time tabular', textContent: formatRelative(h.createdAt, state.now) }),
        el('span', { className: 'handoff-id mono', textContent: h.id }),
      ),
    )

    const rulesBlock =
      rules.length > 0
        ? el(
            'div',
            { className: 'rules-stamp', 'aria-label': 'Rules' },
            el(
              'div',
              { className: 'rules-stamp-header' },
              el('span', { className: 'rules-stamp-title', textContent: 'Rules' }),
              el('span', {
                className: 'rules-stamp-count tabular',
                textContent: rules.some((r) => r.tampered) ? 'Checksum mismatch' : `${rules.filter((r) => !r.released).length} active`,
              }),
            ),
            el('ul', { className: 'rules-list' }, ...rules.map((rule) => renderRuleItem(h, rule, byId))),
          )
        : null

    const details = el('div', { className: 'handoff-details' })
    if (h.done && h.done.trim()) {
      details.appendChild(
        el(
          'div',
          { className: 'handoff-field' },
          el('h4', { className: 'handoff-field-label', textContent: 'Done' }),
          el('p', { className: 'handoff-field-text', textContent: h.done }),
        ),
      )
    }
    if (h.next && h.next.trim()) {
      details.appendChild(
        el(
          'div',
          { className: 'handoff-field' },
          el('h4', { className: 'handoff-field-label', textContent: 'Next' }),
          el('p', { className: 'handoff-field-text', textContent: h.next }),
        ),
      )
    }
    if (Array.isArray(h.decisions) && h.decisions.length > 0) {
      details.appendChild(
        el(
          'div',
          { className: 'handoff-field' },
          el('h4', { className: 'handoff-field-label', textContent: 'Decisions' }),
          el('ul', { className: 'plain-list' }, ...h.decisions.map((d) => el('li', { textContent: d }))),
        ),
      )
    }
    if (Array.isArray(h.files) && h.files.length > 0) {
      details.appendChild(
        el(
          'div',
          { className: 'handoff-field' },
          el('h4', { className: 'handoff-field-label', textContent: 'Files' }),
          el('ul', { className: 'plain-list mono' }, ...h.files.map((f) => el('li', { textContent: f }))),
        ),
      )
    }
    if (h.result && h.result.trim()) {
      details.appendChild(
        el(
          'div',
          { className: 'handoff-field' },
          el('h4', { className: 'handoff-field-label', textContent: h.status === 'declined' ? 'Decline reason' : 'Result' }),
          el('p', { className: 'handoff-field-text', textContent: h.result }),
        ),
      )
    }

    // Actions
    const actions = el('div', { className: 'handoff-actions' })

    if (h.status === 'open') {
      const acceptKey = `accept:${h.id}`
      actions.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: 'btn btn-primary btn-sm',
            dataset: { focusKey: acceptKey },
            disabled: busyCards.has(acceptKey),
            onClick: () =>
              runCardAction(h.id, acceptKey, async () => {
                await api.acceptHandoff(h.id)
                onAnnounce(`Accepted "${h.title}".`)
              }),
          },
          svgIcon('check', 14),
          'Accept',
        ),
      )
    }

    if (h.status === 'accepted') {
      actions.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: 'btn btn-primary btn-sm',
            dataset: { focusKey: `complete:${h.id}` },
            onClick: () =>
              dialogs.openTextActionDialog({
                title: 'Complete handoff',
                subtitle: h.title,
                label: 'Result summary',
                placeholder: 'What was finished or changed',
                submitLabel: 'Mark complete',
                required: false,
                multiline: true,
                onSubmit: async (result) => {
                  await api.completeHandoff(h.id, result)
                  onAnnounce(`Completed "${h.title}".`)
                  await onRefreshState()
                },
              }),
          },
          svgIcon('check', 14),
          'Complete',
        ),
      )
    }

    if (h.status === 'accepted' || h.status === 'done') {
      actions.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: 'btn btn-handoff btn-sm',
            dataset: { focusKey: `handon:${h.id}` },
            onClick: () => openCreateDialog(h),
          },
          svgIcon('handoffs', 14),
          'Hand on',
        ),
      )
    }

    if (h.status === 'open' || h.status === 'accepted') {
      // The agent it is addressed to, or a choice when it is for anyone. Agents that cannot be started here get no button.
      const startable = ['claude', 'codex', 'antigravity'].filter((v) => state.vendors?.[v]?.runnable && (h.to === v || h.to === 'any'))
      for (const vendor of startable) {
        const key = `start-${vendor}:${h.id}`
        actions.appendChild(
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-secondary btn-sm',
              dataset: { focusKey: key },
              disabled: busyCards.has(key) || Boolean(activeJob),
              onClick: () =>
                runCardAction(h.id, key, async () => {
                  await api.startJob({ vendor, cwd: h.cwd, handoffId: h.id })
                  onAnnounce(`Started ${vendorShort(vendor)} on "${h.title}".`)
                }),
            },
            svgIcon('play', 13),
            activeJob ? 'Job running' : `Start ${vendorShort(vendor)}`,
          ),
        )
        if (activeJob) break
      }

      actions.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: 'btn btn-quiet btn-sm',
            dataset: { focusKey: `add-rule:${h.id}` },
            onClick: () =>
              dialogs.openTextActionDialog({
                title: 'Add rule',
                subtitle: h.title,
                description: 'This rule stays word for word on this handoff and every follow-up card until a human releases it.',
                label: 'Rule text',
                placeholder: 'For example: Never touch the billing table',
                submitLabel: 'Add rule',
                required: true,
                multiline: true,
                onSubmit: async (text) => {
                  await api.addHandoffRule(h.id, text)
                  onAnnounce('Rule added.')
                  await onRefreshState()
                },
              }),
          },
          svgIcon('plus', 14),
          'Add rule',
        ),
      )

      actions.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: 'btn btn-quiet btn-sm',
            dataset: { focusKey: `decline:${h.id}` },
            onClick: () =>
              dialogs.openTextActionDialog({
                title: 'Decline handoff',
                subtitle: h.title,
                label: 'Reason',
                placeholder: 'Why this handoff is being declined',
                submitLabel: 'Decline',
                required: false,
                multiline: true,
                danger: true,
                onSubmit: async (reason) => {
                  await api.declineHandoff(h.id, reason)
                  onAnnounce(`Declined "${h.title}".`)
                  await onRefreshState()
                },
              }),
          },
          'Decline',
        ),
      )
    }

    const briefKey = `brief:${h.id}`
    actions.appendChild(
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-quiet btn-sm',
          dataset: { focusKey: briefKey },
          disabled: busyCards.has(briefKey),
          onClick: () =>
            runCardAction(
              h.id,
              briefKey,
              async () => {
                const data = await api.getHandoffBrief(h.id)
                const text = data && typeof data.text === 'string' ? data.text : ''
                const ok = await copyText(text)
                if (ok) {
                  onAnnounce('Brief copied to clipboard.')
                } else {
                  dialogs.openBriefDialog({
                    title: h.title,
                    text,
                    onCopy: async () => {
                      const retryOk = await copyText(text)
                      if (retryOk) onAnnounce('Brief copied to clipboard.')
                      return retryOk
                    },
                  })
                }
              },
              { refresh: false },
            ),
        },
        svgIcon('copy', 14),
        'Copy brief',
      ),
    )

    return el(
      'article',
      {
        id: `handoff-${h.id}`,
        className: `handoff-card is-${h.status}`,
        dataset: { handoffId: h.id },
        tabIndex: -1,
      },
      head,
      el('h3', { className: 'handoff-title', textContent: h.title }),
      rulesBlock,
      details.childNodes.length > 0 ? details : null,
      errorMsg ? el('div', { className: 'form-error', role: 'alert', textContent: errorMsg }) : null,
      actions,
    )
  }

  function render() {
    if (!state) return
    updateProjectOptions()

    withPreservedState([body], root, () => {
      renderJobs()
      clear(chainsList)

      const allHandoffs = Array.isArray(state.handoffs) ? state.handoffs : []
      if (allHandoffs.length === 0) {
        chainsList.appendChild(
          el(
            'div',
            { className: 'empty-card' },
            el('h2', { className: 'empty-title', textContent: 'No handoffs yet' }),
            el('p', {
              className: 'empty-text',
              textContent:
                'Create a handoff to pass context, files, and locked rules from one agent to another. Rules stay word for word until a human releases them.',
            }),
            el(
              'div',
              { className: 'inline-actions' },
              el(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-handoff',
                  onClick: () => openCreateDialog(),
                },
                svgIcon('plus', 15),
                'Create first handoff',
              ),
            ),
            el(
              'div',
              { className: 'empty-commands' },
              el(
                'div',
                { className: 'empty-command-row' },
                el('span', { className: 'empty-command-label', textContent: 'Explore sample chains' }),
                el('code', { className: 'inline-cmd mono', textContent: 'npx handoffice --demo' }),
              ),
              el(
                'div',
                { className: 'empty-command-row' },
                el('span', { className: 'empty-command-label', textContent: 'Connect agents via MCP' }),
                el('code', { className: 'inline-cmd mono', textContent: 'handoffice connect' }),
              ),
            ),
          ),
        )
        return
      }

      const { chains, byId } = buildChains(allHandoffs)
      const filteredChains = chains.filter((chain) =>
        chain.some((h) => {
          const statusOk = statusFilter === 'all' || h.status === statusFilter
          const projectOk = !projectFilter || projectNameFromHandoff(h) === projectFilter
          return statusOk && projectOk
        }),
      )

      if (filteredChains.length === 0) {
        chainsList.appendChild(
          el(
            'div',
            { className: 'empty-card' },
            el('h2', { className: 'empty-title', textContent: 'No matching handoffs' }),
            el('p', { className: 'empty-text', textContent: 'Try clearing the status or project filter.' }),
            el(
              'div',
              { className: 'inline-actions' },
              el(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-quiet',
                  onClick: () => {
                    statusFilter = 'all'
                    projectFilter = ''
                    statusSelect.value = 'all'
                    projectSelect.value = ''
                    lastRenderKey = ''
                    render()
                  },
                },
                'Clear filters',
              ),
            ),
          ),
        )
        return
      }

      for (const chain of filteredChains) {
        const chainEl = el('section', {
          className: 'handoff-chain',
          'aria-label': `Handoff chain: ${chain[0].title}`,
        })
        chain.forEach((h, idx) => {
          if (idx > 0) {
            chainEl.appendChild(el('div', { className: 'chain-connector', 'aria-hidden': 'true' }))
          }
          chainEl.appendChild(renderHandoffCard(h, byId, idx, chain.length))
        })
        chainsList.appendChild(chainEl)
      }
    })
  }

  function stateFingerprint(nextState) {
    if (!nextState) return 'empty'
    return JSON.stringify([
      statusFilter,
      projectFilter,
      nextState.handoffs || [],
      (nextState.jobs || []).map((j) => [
        j.id,
        j.status,
        j.result,
        j.startedAt,
        j.endedAt,
        j.status === 'running' ? Math.floor((nextState.now - (j.startedAt || 0)) / 5000) : 0,
      ]),
      Array.from(cardErrors.entries()),
      Array.from(jobErrors.entries()),
      Array.from(busyCards),
      Array.from(busyJobs),
    ])
  }

  function focusHandoff(id) {
    if (!id) return
    if (statusFilter !== 'all' || projectFilter) {
      statusFilter = 'all'
      projectFilter = ''
      statusSelect.value = 'all'
      projectSelect.value = ''
      lastRenderKey = ''
      render()
    }
    const target = root.querySelector(`[data-handoff-id="${typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(id) : id}"]`)
    if (target instanceof HTMLElement) {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' })
      target.classList.add('is-highlighted')
      target.focus({ preventScroll: true })
      window.setTimeout(() => target.classList.remove('is-highlighted'), 2200)
    }
  }

  return {
    update(nextState) {
      state = nextState
      const key = stateFingerprint(nextState)
      if (key !== lastRenderKey) {
        lastRenderKey = key
        render()
      }
    },
    focusHandoff,
    openCreateDialog,
  }
}
