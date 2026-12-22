import {
  el,
  clear,
  svgIcon,
  vendorLabel,
  vendorShort,
  vendorColorClass,
  STATUS_LABELS,
  HANDOFF_STATUS_LABELS,
  formatRelative,
  formatClock,
  withPreservedState,
} from './dom.js'
import { renderMarkdown } from './markdown.js'

const STEP_KIND_LABELS = {
  tool: 'Tool',
  say: 'Message',
  think: 'Thinking',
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
    { id: 'needs', title: 'Needs you', items: needsYou },
    { id: 'working', title: 'Working', items: working },
    { id: 'finished', title: 'Finished', items: finished },
  ]
}

function railFingerprint(state, selectedAgentId) {
  if (!state) return 'empty'
  const parts = (state.agents || []).map((a) =>
    [a.id, a.status, a.name, a.role, a.project, a.now, a.task, a.lastAt, Math.floor((state.now - (a.lastAt || state.now)) / 30000)].join(
      '|',
    ),
  )
  return `${selectedAgentId || ''}\n${parts.join('\n')}`
}

function panelFingerprint(state, agent) {
  if (!agent) return 'none'
  const lastStep = agent.steps && agent.steps.length ? agent.steps[agent.steps.length - 1] : null
  const related = (state.handoffs || []).filter((h) => h.fromAgentId === agent.id || (agent.cwd && h.cwd === agent.cwd))
  return JSON.stringify([
    agent.id,
    agent.status,
    agent.task,
    agent.now,
    agent.project,
    agent.cwd,
    agent.model,
    agent.startedAt,
    agent.lastAt,
    agent.steps?.length || 0,
    lastStep?.at || 0,
    lastStep?.text || '',
    agent.plan || [],
    agent.report || '',
    related.map((h) => `${h.id}:${h.status}:${h.rules?.length || 0}`),
    Math.floor((state.now - (agent.lastAt || state.now)) / 30000),
  ])
}

function buildEmptyOverlay(state) {
  const vendors = state?.vendors && typeof state.vendors === 'object' ? Object.entries(state.vendors) : []
  const detected = vendors.filter(([, info]) => info && info.found)

  return el(
    'div',
    { className: 'empty-card office-empty-card' },
    el('h2', { className: 'empty-title', textContent: 'No active coding agents yet' }),
    el('p', {
      className: 'empty-text',
      textContent: 'Handoffice watches local agent session logs read-only. Start an agent session, or try the demo office first.',
    }),
    el(
      'div',
      { className: 'empty-commands' },
      el(
        'div',
        { className: 'empty-command-row' },
        el('span', { className: 'empty-command-label', textContent: 'Preview with sample data' }),
        el('code', { className: 'inline-cmd mono', textContent: 'npx handoffice --demo' }),
      ),
      el(
        'div',
        { className: 'empty-command-row' },
        el('span', { className: 'empty-command-label', textContent: 'Connect agents via MCP' }),
        el('code', { className: 'inline-cmd mono', textContent: 'handoffice connect' }),
      ),
    ),
    detected.length > 0
      ? el('p', {
          className: 'empty-meta',
          textContent: `Detected on this machine: ${detected.map(([v]) => vendorLabel(v)).join(', ')}.`,
        })
      : el('p', {
          className: 'empty-meta',
          textContent:
            'No agent log directories found yet. Open Claude Code, Codex, Antigravity, Gemini CLI, or OpenCode to see them appear.',
        }),
  )
}

export function createOfficeView({ root, onSelectAgent, onSelectHandoff, onHandOffAgent, onOpenHandoffs }) {
  const canvas = el('canvas', {
    className: 'office-canvas',
    'aria-label': 'Live office floor plan',
  })

  const emptyOverlay = el('div', { className: 'office-empty', hidden: true })
  const stage = el('div', { className: 'office-stage' }, canvas, emptyOverlay)

  const railCount = el('span', { className: 'rail-count tabular', textContent: '0' })
  const railList = el('div', { className: 'office-rail-list' })
  const rail = el(
    'aside',
    { className: 'office-rail', 'aria-label': 'Agents' },
    el('div', { className: 'office-rail-header' }, el('h2', { className: 'rail-title', textContent: 'Agents' }), railCount),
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
      'aria-label': 'Close agent panel',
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
    'Office',
  )

  const panel = el(
    'aside',
    {
      className: 'agent-panel',
      'aria-label': 'Agent details',
      hidden: true,
    },
    el('div', { className: 'agent-panel-header' }, panelBackBtn, panelHeaderContent, panelCloseBtn),
    panelActionBar,
    panelBody,
  )

  root.replaceChildren(stage, rail, panel)

  let lastRailKey = ''
  let lastPanelKey = ''
  let lastEmptyVisible = null
  let currentPanelAgentId = null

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
            el('p', { textContent: 'No agents in the office right now.' }),
            el('p', { className: 'rail-empty-hint', textContent: 'Run handoffice connect to link your tools.' }),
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
          if (agent.role === 'Sub-agent') metaPieces.push('Sub-agent')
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
              el('span', { className: 'agent-row-name', textContent: agent.name || vendorLabel(agent.vendor) }),
              showSubStatus
                ? el('span', { className: `status-label status-${agent.status}`, textContent: STATUS_LABELS[agent.status] || agent.status })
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

    const scrollTargets = switchingAgent ? [] : [panelBody]
    withPreservedState(scrollTargets, panel, () => {
      clear(panelHeaderContent)
      clear(panelActionBar)
      clear(panelBody)

      panelHeaderContent.append(
        el(
          'div',
          { className: 'agent-panel-title-row' },
          el('span', { className: `vendor-dot ${vendorColorClass(agent.vendor)}`, 'aria-hidden': 'true' }),
          el('h2', { className: 'agent-panel-name', textContent: agent.name || vendorLabel(agent.vendor) }),
          el('span', {
            className: `status-label status-${agent.status}`,
            textContent: STATUS_LABELS[agent.status] || agent.status,
          }),
        ),
        el('p', {
          className: 'agent-panel-subtitle',
          textContent: [vendorLabel(agent.vendor), agent.role].filter(Boolean).join(' · '),
        }),
      )

      const handoffBtn = el(
        'button',
        {
          type: 'button',
          className: 'btn btn-handoff',
          dataset: { focusKey: 'panel-handoff' },
          onClick: () => onHandOffAgent(agent),
        },
        svgIcon('handoffs', 16),
        'Hand off this work',
      )

      panelActionBar.append(handoffBtn)

      if (agent.task || agent.now) {
        panelBody.appendChild(
          el(
            'section',
            { className: 'panel-section' },
            el('h3', { className: 'panel-section-title', textContent: 'Task' }),
            agent.task ? el('p', { className: 'panel-text', textContent: agent.task }) : null,
            agent.now && agent.now !== agent.task ? el('p', { className: 'panel-subtext', textContent: `Now: ${agent.now}` }) : null,
          ),
        )
      }

      const metaRows = []
      if (agent.project) metaRows.push(['Project', agent.project, false])
      if (agent.cwd) metaRows.push(['Folder', agent.cwd, true])
      if (agent.model) metaRows.push(['Model', agent.model, true])
      if (Number.isFinite(agent.startedAt)) metaRows.push(['Started', formatClock(agent.startedAt), true])
      if (Number.isFinite(agent.lastAt)) metaRows.push(['Last activity', formatRelative(agent.lastAt, state.now), true])

      if (metaRows.length > 0) {
        const dl = el('dl', { className: 'meta-grid' })
        for (const [term, value, isMono] of metaRows) {
          dl.append(el('dt', { textContent: term }), el('dd', { className: isMono ? 'mono tabular' : '', textContent: value }))
        }
        panelBody.appendChild(el('section', { className: 'panel-section' }, dl))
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
                  textContent: `${vendorShort(h.from)} to ${vendorShort(h.to)} · ${HANDOFF_STATUS_LABELS[h.status] || h.status}`,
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
              el('h3', { className: 'panel-section-title', textContent: 'Handoffs' }),
              el(
                'button',
                {
                  type: 'button',
                  className: 'link-btn',
                  onClick: () => onOpenHandoffs(),
                },
                'View all',
              ),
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
            const stateLabel = item.status === 'done' ? 'Done' : item.status === 'active' ? 'In progress' : 'Pending'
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
          el('section', { className: 'panel-section' }, el('h3', { className: 'panel-section-title', textContent: 'Plan' }), planList),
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
              el('span', { className: 'step-kind', textContent: STEP_KIND_LABELS[step.kind] || 'Step' }),
              el('span', { className: 'step-text', textContent: step.text || '' }),
            ),
          ),
        )
        panelBody.appendChild(
          el(
            'section',
            { className: 'panel-section' },
            el('h3', { className: 'panel-section-title', textContent: 'Live steps' }),
            stepList,
          ),
        )
      }

      // Report
      if (agent.report && agent.report.trim()) {
        const reportBox = el('div', { className: 'md-content' }, renderMarkdown(agent.report))
        panelBody.appendChild(
          el('section', { className: 'panel-section' }, el('h3', { className: 'panel-section-title', textContent: 'Report' }), reportBox),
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
      const nextPanelKey = panelFingerprint(state, selectedAgent)
      if (nextPanelKey !== lastPanelKey) {
        lastPanelKey = nextPanelKey
        renderPanel(state, selectedAgent)
      }
    },
  }
}
