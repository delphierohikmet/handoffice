import { t, tError, formatRelative, formatClock, formatTokens } from './i18n.js'
import {
  appendChildren,
  el,
  clear,
  svgIcon,
  vendorLabel,
  vendorShort,
  vendorColorClass,
  agentStatusLabel,
  handoffStatusLabel,
  canWrite,
  withPreservedState,
} from './dom.js'
import { renderMarkdown } from './markdown.js'
import { renderDiffViewer } from './diff.js'
import { renderQuestionCard } from './questions.js'

function stepKindLabel(kind) {
  switch (kind) {
    case 'tool':
      return t('Tool')
    case 'say':
      return t('Message')
    case 'think':
      return t('Thinking')
    default:
      return t('Step')
  }
}

function groupAgents(agents) {
  const needsYou = []
  const working = []
  const finished = []

  for (const agent of agents) {
    if (agent.status === 'waiting' || agent.status === 'error' || agent.status === 'stalled') {
      needsYou.push(agent)
    } else if (agent.status === 'done') {
      finished.push(agent)
    } else {
      working.push(agent)
    }
  }

  const byLast = (a, b) => (b.lastAt || 0) - (a.lastAt || 0)
  needsYou.sort(byLast)
  working.sort(byLast)
  finished.sort(byLast)

  return [
    { id: 'needs', title: t('Needs you'), items: needsYou },
    { id: 'working', title: t('Working'), items: working },
    { id: 'finished', title: t('Finished'), items: finished },
  ]
}

function railFingerprint(state, selectedAgentId) {
  if (!state) return 'empty'
  const parts = (state.agents || []).map((a) =>
    [
      a.id,
      a.status,
      a.name,
      a.role,
      a.project,
      a.now,
      a.task,
      a.computer || '',
      a.lastAt,
      Math.floor((state.now - (a.lastAt || state.now)) / 30000),
    ].join('|'),
  )
  return `${selectedAgentId || ''}\n${parts.join('\n')}`
}

function panelFingerprint(state, agent, changesState) {
  if (!agent) return 'none'
  const lastStep = agent.steps && agent.steps.length ? agent.steps[agent.steps.length - 1] : null
  const related = (state.handoffs || []).filter((h) => h.fromAgentId === agent.id || (agent.cwd && h.cwd === agent.cwd))
  const openQs = (state.questions || []).filter(
    (q) => q.status === 'open' && q.vendor === agent.vendor && (!agent.cwd || q.cwd === agent.cwd),
  )
  return JSON.stringify([
    state?.me?.role,
    agent.id,
    agent.status,
    agent.task,
    agent.now,
    agent.project,
    agent.cwd,
    agent.model,
    agent.computer || '',
    agent.usage || null,
    agent.startedAt,
    agent.lastAt,
    agent.steps?.length || 0,
    lastStep?.at || 0,
    lastStep?.text || '',
    agent.plan || [],
    agent.report || '',
    related.map((h) => `${h.id}:${h.status}:${h.rules?.length || 0}`),
    openQs.map((q) => `${q.id}:${q.text}`),
    changesState ? [changesState.status, changesState.error, changesState.diff?.files?.length || 0] : null,
    Math.floor((state.now - (agent.lastAt || state.now)) / 30000),
  ])
}

function buildEmptyOverlay(state) {
  const vendors = state?.vendors && typeof state.vendors === 'object' ? Object.entries(state.vendors) : []
  const detected = vendors.filter(([, info]) => info && info.found)

  return el(
    'div',
    { className: 'empty-card office-empty-card' },
    el('h2', { className: 'empty-title', textContent: t('No active coding agents yet') }),
    el('p', {
      className: 'empty-text',
      textContent: t('Handoffice watches local agent session logs read-only. Start an agent session, or try the demo office first.'),
    }),
    el(
      'div',
      { className: 'empty-commands' },
      el(
        'div',
        { className: 'empty-command-row' },
        el('span', { className: 'empty-command-label', textContent: t('Preview with sample data') }),
        el('code', { className: 'inline-cmd mono', textContent: 'npx handoffice --demo' }),
      ),
      el(
        'div',
        { className: 'empty-command-row' },
        el('span', { className: 'empty-command-label', textContent: t('Connect agents via MCP') }),
        el('code', { className: 'inline-cmd mono', textContent: 'handoffice connect' }),
      ),
    ),
    detected.length > 0
      ? el('p', {
          className: 'empty-meta',
          textContent: t('Detected on this machine: {list}.', { list: detected.map(([v]) => vendorLabel(v, state)).join(', ') }),
        })
      : el('p', {
          className: 'empty-meta',
          textContent: t('No agent log directories found yet. Open a supported coding agent to see it appear.'),
        }),
  )
}

export function createOfficeView({
  root,
  api,
  onSelectAgent,
  onSelectHandoff,
  onHandOffAgent,
  onNewTaskForAgent,
  onOpenHandoffs,
  onOpenTask,
  onAnnounce,
  onRefreshState,
}) {
  const canvas = el('canvas', {
    className: 'office-canvas',
    'aria-label': t('Live office floor plan'),
  })

  const emptyOverlay = el('div', { className: 'office-empty', hidden: true })
  const stage = el('div', { className: 'office-stage' }, canvas, emptyOverlay)

  const railTitle = el('h2', { className: 'rail-title', textContent: t('Agents') })
  const railCount = el('span', { className: 'rail-count tabular', textContent: '0' })
  const railList = el('div', { className: 'office-rail-list' })
  const rail = el(
    'aside',
    { className: 'office-rail', 'aria-label': t('Agents') },
    el('div', { className: 'office-rail-header' }, railTitle, railCount),
    railList,
  )

  const panelBody = el('div', { className: 'agent-panel-body' })
  const panelHeaderContent = el('div', { className: 'agent-panel-heading' })
  const panelActionBar = el('div', { className: 'agent-panel-actions' })
  const panelCloseBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-quiet btn-icon-only panel-close-btn',
      dataset: { focusKey: 'panel-close' },
      'aria-label': t('Close agent panel'),
      onClick: () => onSelectAgent(null),
    },
    svgIcon('x', 18),
  )

  const panelBackBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-quiet panel-back-btn',
      dataset: { focusKey: 'panel-back' },
      onClick: () => onSelectAgent(null),
    },
    svgIcon('chevron-left', 16),
    t('Office'),
  )

  const panel = el(
    'aside',
    {
      className: 'agent-panel',
      'aria-label': t('Agent details'),
      hidden: true,
    },
    el('div', { className: 'agent-panel-header' }, panelBackBtn, panelHeaderContent, panelCloseBtn),
    panelActionBar,
    panelBody,
  )

  root.replaceChildren(stage, rail, panel)

  let lastState = null
  let lastSelectedId = null
  let lastRailKey = ''
  let lastPanelKey = ''
  let lastEmptyVisible = null
  let currentPanelAgentId = null
  const changesByAgent = new Map() // agentId -> { status: 'loading'|'loaded'|'error', diff, error }

  function findComputerName(state, computerId) {
    if (!computerId) return ''
    const match = (state?.computers || []).find((c) => c.id === computerId)
    return match?.name || computerId
  }

  async function loadChanges(agent) {
    if (!agent || !agent.cwd || !api?.getChanges) return
    changesByAgent.set(agent.id, { status: 'loading', diff: null, error: '' })
    lastPanelKey = ''
    renderPanel(lastState, agent)
    try {
      const diff = await api.getChanges(agent.cwd)
      changesByAgent.set(agent.id, { status: 'loaded', diff, error: '' })
    } catch (error) {
      changesByAgent.set(agent.id, { status: 'error', diff: null, error: error?.message || 'Could not load changes.' })
    }
    lastPanelKey = ''
    const current = lastSelectedId ? (lastState?.agents || []).find((a) => a.id === lastSelectedId) : null
    if (current && current.id === agent.id) {
      renderPanel(lastState, current)
    }
  }

  function renderRail(state, selectedAgentId) {
    const agents = Array.isArray(state?.agents) ? state.agents : []
    railCount.textContent = String(agents.length)

    withPreservedState([railList], railList, () => {
      clear(railList)

      if (agents.length === 0) {
        railList.appendChild(
          el(
            'div',
            { className: 'rail-empty' },
            el('p', { textContent: t('No agents in the office right now.') }),
            el('p', { className: 'rail-empty-hint', textContent: t('Run handoffice connect to link your tools.') }),
          ),
        )
        return
      }

      const groups = groupAgents(agents)
      for (const group of groups) {
        if (group.items.length === 0) continue
        const list = el('div', { className: 'agent-group-list' })
        for (const agent of group.items) {
          const isSelected = agent.id === selectedAgentId
          const showSubStatus = (group.id === 'needs' && agent.status !== 'waiting') || (group.id === 'working' && agent.status === 'quiet')
          const summary = agent.now || agent.task || ''
          const metaPieces = []
          if (agent.role === 'Sub-agent') metaPieces.push(t('Sub-agent'))
          if (agent.computer) metaPieces.push(findComputerName(state, agent.computer))
          if (agent.project) metaPieces.push(agent.project)

          const row = el(
            'button',
            {
              type: 'button',
              className: `agent-row ${vendorColorClass(agent.vendor)}${isSelected ? ' is-selected' : ''}`,
              dataset: { focusKey: `agent:${agent.id}` },
              'aria-pressed': isSelected ? 'true' : 'false',
              onClick: () => onSelectAgent(isSelected ? null : agent.id),
            },
            el(
              'div',
              { className: 'agent-row-top' },
              el('span', { className: `vendor-dot ${vendorColorClass(agent.vendor)}`, 'aria-hidden': 'true' }),
              el('span', { className: 'agent-row-name', textContent: agent.name || vendorLabel(agent.vendor, state) }),
              showSubStatus
                ? el('span', { className: `status-label status-${agent.status}`, textContent: agentStatusLabel(agent.status) })
                : null,
              el('span', { className: 'agent-row-time tabular', textContent: formatRelative(agent.lastAt, state.now) }),
            ),
            metaPieces.length > 0 ? el('div', { className: 'agent-row-meta', textContent: metaPieces.join(' · ') }) : null,
            summary ? el('div', { className: 'agent-row-summary', textContent: summary }) : null,
          )
          list.appendChild(row)
        }

        railList.appendChild(
          el(
            'section',
            { className: 'agent-group', 'aria-label': group.title },
            el(
              'div',
              { className: 'agent-group-header' },
              el('h3', { className: 'agent-group-title', textContent: group.title }),
              el('span', { className: 'agent-group-count tabular', textContent: String(group.items.length) }),
            ),
            list,
          ),
        )
      }
    })
  }

  function renderPanel(state, agent) {
    if (!agent) {
      panel.hidden = true
      root.classList.remove('has-panel')
      currentPanelAgentId = null
      return
    }

    const switchingAgent = currentPanelAgentId !== agent.id
    currentPanelAgentId = agent.id
    panel.hidden = false
    root.classList.add('has-panel')
    const writable = canWrite(state)

    const scrollTargets = switchingAgent ? [] : [panelBody]
    withPreservedState(scrollTargets, panel, () => {
      clear(panelHeaderContent)
      clear(panelActionBar)
      clear(panelBody)

      appendChildren(panelHeaderContent, [
        el(
          'div',
          { className: 'agent-panel-title-row' },
          el('span', { className: `vendor-dot ${vendorColorClass(agent.vendor)}`, 'aria-hidden': 'true' }),
          el('h2', { className: 'agent-panel-name', textContent: agent.name || vendorLabel(agent.vendor, state) }),
          el('span', {
            className: `status-label status-${agent.status}`,
            textContent: agentStatusLabel(agent.status),
          }),
        ),
        el('p', {
          className: 'agent-panel-subtitle',
          textContent: [
            vendorLabel(agent.vendor, state),
            agent.role === 'Sub-agent' ? t('Sub-agent') : agent.role === 'Main session' ? t('Main session') : agent.role,
            agent.computer ? findComputerName(state, agent.computer) : '',
          ]
            .filter(Boolean)
            .join(' · '),
        }),
      ])

      if (writable) {
        panelActionBar.hidden = false
        if (onNewTaskForAgent) {
          panelActionBar.appendChild(
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-primary btn-sm',
                dataset: { focusKey: 'panel-new-task' },
                onClick: () => onNewTaskForAgent(agent),
              },
              svgIcon('plus', 15),
              t('New task'),
            ),
          )
        }
        panelActionBar.appendChild(
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-handoff btn-sm',
              dataset: { focusKey: 'panel-handoff' },
              onClick: () => onHandOffAgent(agent),
            },
            svgIcon('handoffs', 15),
            t('Hand off this work'),
          ),
        )
      } else {
        panelActionBar.hidden = true
      }

      // Open questions matching this agent (including outside tasks)
      const openQuestions = (state?.questions || []).filter(
        (q) => q.status === 'open' && q.vendor === agent.vendor && (!agent.cwd || !q.cwd || q.cwd === agent.cwd),
      )
      if (openQuestions.length > 0) {
        panelBody.appendChild(
          el(
            'section',
            { className: 'panel-section' },
            el('h3', { className: 'panel-section-title', textContent: t('Open question') }),
            ...openQuestions.map((q) =>
              renderQuestionCard(q, {
                state,
                api,
                showContext: Boolean(q.taskId),
                focusPrefix: 'panel-q',
                onOpenTask,
                onAnswered: async () => {
                  onAnnounce?.(t('Answer sent.'))
                  await onRefreshState?.()
                },
              }),
            ),
          ),
        )
      }

      if (agent.task || agent.now) {
        panelBody.appendChild(
          el(
            'section',
            { className: 'panel-section' },
            el('h3', { className: 'panel-section-title', textContent: t('Task') }),
            agent.task ? el('p', { className: 'panel-text', textContent: agent.task }) : null,
            agent.now && agent.now !== agent.task
              ? el('p', { className: 'panel-subtext', textContent: t('Now: {text}', { text: agent.now }) })
              : null,
          ),
        )
      }

      const metaRows = []
      if (agent.project) metaRows.push([t('Project'), agent.project, false])
      if (agent.cwd) metaRows.push([t('Folder'), agent.cwd, true])
      if (agent.model) metaRows.push([t('Model'), agent.model, true])
      if (agent.usage && typeof agent.usage === 'object') {
        const inp = Number(agent.usage.input) || 0
        const cached = Number(agent.usage.cached) || 0
        const out = Number(agent.usage.output) || 0
        if (inp || cached || out) {
          metaRows.push([
            t('Tokens'),
            t('In {in} · Cached {cached} · Out {out}', { in: formatTokens(inp), cached: formatTokens(cached), out: formatTokens(out) }),
            true,
          ])
        }
      }
      if (Number.isFinite(agent.startedAt)) metaRows.push([t('Started'), formatClock(agent.startedAt), true])
      if (Number.isFinite(agent.lastAt)) metaRows.push([t('Last activity'), formatRelative(agent.lastAt, state.now), true])

      if (metaRows.length > 0) {
        const dl = el('dl', { className: 'meta-grid' })
        for (const [term, value, isMono] of metaRows) {
          dl.append(el('dt', { textContent: term }), el('dd', { className: isMono ? 'mono tabular' : '', textContent: value }))
        }
        panelBody.appendChild(el('section', { className: 'panel-section' }, dl))
      }

      // Changes in this folder (on demand)
      if (agent.cwd && api?.getChanges && !agent.computer) {
        const cs = changesByAgent.get(agent.id)
        const changesSection = el('section', { className: 'panel-section' })
        const head = el(
          'div',
          { className: 'panel-section-head' },
          el('h3', { className: 'panel-section-title', textContent: t('Changes in this folder') }),
          cs && cs.status === 'loaded'
            ? el(
                'button',
                {
                  type: 'button',
                  className: 'link-btn',
                  onClick: () => {
                    changesByAgent.delete(agent.id)
                    lastPanelKey = ''
                    renderPanel(state, agent)
                  },
                },
                t('Hide'),
              )
            : null,
        )
        changesSection.appendChild(head)

        if (!cs) {
          changesSection.appendChild(
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-secondary btn-sm',
                onClick: () => loadChanges(agent),
              },
              svgIcon('diff', 14),
              t('Load changes'),
            ),
          )
        } else if (cs.status === 'loading') {
          changesSection.appendChild(el('p', { className: 'muted', textContent: t('Loading changes…') }))
        } else if (cs.status === 'error') {
          appendChildren(changesSection, [
            el('div', { className: 'form-error', role: 'alert', textContent: tError(cs.error) }),
            el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => loadChanges(agent) }, t('Retry')),
          ])
        } else {
          changesSection.appendChild(
            renderDiffViewer(cs.diff, {
              prefix: `agent-${agent.id}`,
              emptyText: t('No uncommitted changes in this folder.'),
              onRefresh: () => loadChanges(agent),
            }),
          )
        }
        panelBody.appendChild(changesSection)
      }

      // Related handoffs
      const related = (state.handoffs || []).filter((h) => h.fromAgentId === agent.id || (agent.cwd && h.cwd === agent.cwd))
      if (related.length > 0) {
        const relatedList = el(
          'ul',
          { className: 'panel-handoffs-list' },
          ...related.slice(0, 5).map((h) =>
            el(
              'li',
              null,
              el(
                'button',
                {
                  type: 'button',
                  className: 'panel-handoff-link',
                  onClick: () => onSelectHandoff(h.id),
                },
                el('span', { className: 'panel-handoff-title', textContent: h.title }),
                el('span', {
                  className: 'panel-handoff-meta tabular',
                  textContent: t('{from} to {to} · {status}', {
                    from: vendorShort(h.from, state),
                    to: vendorShort(h.to, state),
                    status: handoffStatusLabel(h.status),
                  }),
                }),
              ),
            ),
          ),
        )
        panelBody.appendChild(
          el(
            'section',
            { className: 'panel-section' },
            el(
              'div',
              { className: 'panel-section-head' },
              el('h3', { className: 'panel-section-title', textContent: t('Handoffs') }),
              el('button', { type: 'button', className: 'link-btn', onClick: () => onOpenHandoffs() }, t('View all')),
            ),
            relatedList,
          ),
        )
      }

      // Plan
      if (Array.isArray(agent.plan) && agent.plan.length > 0) {
        const planList = el(
          'ul',
          { className: 'plan-list' },
          ...agent.plan.map((item) => {
            const stateLabel = item.status === 'done' ? t('Done') : item.status === 'active' ? t('In progress') : t('Pending')
            return el(
              'li',
              { className: `plan-item plan-${item.status}` },
              el('span', { className: 'plan-marker', 'aria-hidden': 'true' }),
              el('span', { className: 'plan-text', textContent: item.text }),
              el('span', { className: 'sr-only', textContent: ` (${stateLabel})` }),
            )
          }),
        )
        panelBody.appendChild(
          el('section', { className: 'panel-section' }, el('h3', { className: 'panel-section-title', textContent: t('Plan') }), planList),
        )
      }

      // Live steps (newest first)
      if (Array.isArray(agent.steps) && agent.steps.length > 0) {
        const ordered = agent.steps.slice().reverse()
        const stepList = el(
          'ol',
          { className: 'steps-list' },
          ...ordered.map((step) =>
            el(
              'li',
              { className: `step-item step-${step.kind || 'tool'}` },
              el('span', { className: 'step-time tabular', textContent: formatClock(step.at) }),
              el('span', { className: 'step-kind', textContent: stepKindLabel(step.kind) }),
              el('span', { className: 'step-text', textContent: step.text || '' }),
            ),
          ),
        )
        panelBody.appendChild(
          el(
            'section',
            { className: 'panel-section' },
            el('h3', { className: 'panel-section-title', textContent: t('Live steps') }),
            stepList,
          ),
        )
      }

      // Report
      if (agent.report && agent.report.trim()) {
        const reportBox = el('div', { className: 'md-content' }, renderMarkdown(agent.report))
        panelBody.appendChild(
          el(
            'section',
            { className: 'panel-section' },
            el('h3', { className: 'panel-section-title', textContent: t('Report') }),
            reportBox,
          ),
        )
      }
    })

    if (switchingAgent) {
      panelBody.scrollTop = 0
    }
  }

  return {
    getCanvas() {
      return canvas
    },
    isPanelOpen() {
      return !panel.hidden
    },
    update(state, selectedAgentId) {
      lastState = state
      lastSelectedId = selectedAgentId
      const agents = Array.isArray(state?.agents) ? state.agents : []
      const showEmpty = Boolean(state) && agents.length === 0
      if (showEmpty !== lastEmptyVisible) {
        lastEmptyVisible = showEmpty
        emptyOverlay.hidden = !showEmpty
        clear(emptyOverlay)
        if (showEmpty) {
          emptyOverlay.appendChild(buildEmptyOverlay(state))
        }
      }

      const nextRailKey = railFingerprint(state, selectedAgentId)
      if (nextRailKey !== lastRailKey) {
        lastRailKey = nextRailKey
        renderRail(state, selectedAgentId)
      }

      const selectedAgent = selectedAgentId ? agents.find((a) => a.id === selectedAgentId) || null : null
      const nextPanelKey = panelFingerprint(state, selectedAgent, selectedAgent ? changesByAgent.get(selectedAgent.id) : null)
      if (nextPanelKey !== lastPanelKey) {
        lastPanelKey = nextPanelKey
        renderPanel(state, selectedAgent)
      }
    },
    resetLocale() {
      canvas.setAttribute('aria-label', t('Live office floor plan'))
      rail.setAttribute('aria-label', t('Agents'))
      railTitle.textContent = t('Agents')
      panel.setAttribute('aria-label', t('Agent details'))
      panelCloseBtn.setAttribute('aria-label', t('Close agent panel'))
      panelBackBtn.replaceChildren(svgIcon('chevron-left', 16), t('Office'))
      lastEmptyVisible = null
      lastRailKey = ''
      lastPanelKey = ''
      if (lastState) {
        this.update(lastState, lastSelectedId)
      }
    },
  }
}
