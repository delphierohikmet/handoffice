import { t, tError, formatNumber, formatTokens, formatCurrency, formatDuration, formatDateTime, formatDate } from './i18n.js'
import { appendChildren, el, clear, svgIcon, vendorLabel, vendorColorClass, daysAgoLocalISO, todayLocalISO, isOwner } from './dom.js'

const SVG_NS = 'http://www.w3.org/2000/svg'

/**
 * Formats a usage cost value without ever inventing 0 USD for unknown prices.
 */
export function formatCostLabel(costUsd, costPartial = false) {
  const formatted = formatCurrency(costUsd)
  if (formatted === null) {
    return { text: t('No price set'), missing: true, partial: false }
  }
  return {
    text: costPartial ? t('{cost} (partial)', { cost: formatted }) : formatted,
    missing: false,
    partial: Boolean(costPartial),
  }
}

function sumTokens(usage) {
  if (!usage || typeof usage !== 'object') return 0
  return (Number(usage.input) || 0) + (Number(usage.cached) || 0) + (Number(usage.output) || 0)
}

function buildBarChart(rows, metric) {
  const safeRows = Array.isArray(rows) ? rows : []
  if (safeRows.length === 0) {
    return el('p', { className: 'muted', textContent: t('No daily usage data in this range.') })
  }

  const values = safeRows.map((row) => (metric === 'time' ? Number(row.activeMs) || 0 : sumTokens(row.usage)))
  const maxVal = Math.max(1, ...values)
  const width = Math.max(320, safeRows.length * 36 + 24)
  const height = 160
  const padTop = 14
  const padBottom = 26
  const chartH = height - padTop - padBottom
  const slotW = (width - 24) / safeRows.length
  const barW = Math.max(8, Math.min(28, slotW - 8))

  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
  svg.setAttribute('class', 'usage-chart-svg')
  svg.setAttribute('role', 'img')
  svg.setAttribute('aria-label', metric === 'time' ? t('Active time by day') : t('Tokens by day'))

  const baseLine = document.createElementNS(SVG_NS, 'line')
  baseLine.setAttribute('x1', '12')
  baseLine.setAttribute('x2', String(width - 12))
  baseLine.setAttribute('y1', String(padTop + chartH))
  baseLine.setAttribute('y2', String(padTop + chartH))
  baseLine.setAttribute('class', 'chart-axis')
  svg.appendChild(baseLine)

  safeRows.forEach((row, idx) => {
    const val = values[idx]
    const h = val > 0 ? Math.max(3, (val / maxVal) * chartH) : 0
    const x = 12 + idx * slotW + (slotW - barW) / 2
    const y = padTop + chartH - h
    const displayLabel = row.key || ''
    const valueLabel = metric === 'time' ? formatDuration(val) : formatTokens(val)

    const g = document.createElementNS(SVG_NS, 'g')
    const title = document.createElementNS(SVG_NS, 'title')
    title.textContent = `${displayLabel}: ${valueLabel}`
    g.appendChild(title)

    const rect = document.createElementNS(SVG_NS, 'rect')
    rect.setAttribute('x', String(x))
    rect.setAttribute('y', String(y))
    rect.setAttribute('width', String(barW))
    rect.setAttribute('height', String(h))
    rect.setAttribute('rx', '2')
    rect.setAttribute('class', 'chart-bar')
    g.appendChild(rect)

    const showLabel = safeRows.length <= 10 || idx === 0 || idx === safeRows.length - 1 || idx % Math.ceil(safeRows.length / 8) === 0
    if (showLabel) {
      const txt = document.createElementNS(SVG_NS, 'text')
      txt.setAttribute('x', String(x + barW / 2))
      txt.setAttribute('y', String(height - 8))
      txt.setAttribute('text-anchor', 'middle')
      txt.setAttribute('class', 'chart-label')
      txt.textContent = displayLabel.length >= 10 ? displayLabel.slice(5) : displayLabel
      g.appendChild(txt)
    }

    svg.appendChild(g)
  })

  return el('div', { className: 'usage-chart-scroll' }, svg)
}

export function createUsageView({ root, api, onNavigate, getComputerLabel }) {
  let state = null
  let rangeDays = 7
  let chartMetric = 'tokens' // 'tokens' | 'time'
  let report = null
  let loading = false
  let errorText = ''
  let loadedOnce = false
  let reqSeq = 0
  let controller = null

  const headerTitle = el('h1', { className: 'view-title', textContent: t('Usage') })
  const headerSub = el('p', { className: 'view-subtitle', textContent: t('Tokens, active time, limits, and reported cost.') })
  const rangeBar = el('div', { className: 'range-switch', role: 'group', 'aria-label': t('Date range') })
  const refreshBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-quiet btn-sm',
      onClick: () => fetchReport(),
    },
    svgIcon('refresh', 14),
    t('Refresh'),
  )
  const header = el(
    'div',
    { className: 'view-header' },
    el('div', { className: 'view-header-title' }, headerTitle, headerSub),
    el('div', { className: 'view-header-controls' }, rangeBar, refreshBtn),
  )
  const body = el('div', { className: 'view-body usage-body' })
  root.replaceChildren(header, body)

  function rangeBounds() {
    const to = todayLocalISO()
    const from = rangeDays === 1 ? to : daysAgoLocalISO(rangeDays - 1)
    return { from, to }
  }

  function renderRangeButtons() {
    clear(rangeBar)
    const opts = [
      [1, t('Today')],
      [7, t('7 days')],
      [30, t('30 days')],
    ]
    for (const [days, label] of opts) {
      const active = rangeDays === days
      rangeBar.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: `theme-opt${active ? ' is-active' : ''}`,
            'aria-pressed': active ? 'true' : 'false',
            onClick: () => {
              if (rangeDays === days) return
              rangeDays = days
              renderRangeButtons()
              fetchReport()
            },
          },
          label,
        ),
      )
    }
  }

  function renderCostCell(costUsd, costPartial) {
    const info = formatCostLabel(costUsd, costPartial)
    if (info.missing) {
      return isOwner(state)
        ? el(
            'button',
            {
              type: 'button',
              className: 'link-btn',
              onClick: () => onNavigate('#settings/prices'),
            },
            info.text,
          )
        : el('span', { className: 'muted', textContent: info.text })
    }
    return el('span', { className: 'tabular', textContent: info.text })
  }

  function renderTable(title, rows, keyFormatter) {
    const list = Array.isArray(rows) ? rows : []
    const thead = el(
      'thead',
      null,
      el(
        'tr',
        null,
        el('th', { scope: 'col', textContent: title }),
        el('th', { scope: 'col', className: 'num', textContent: t('Input') }),
        el('th', { scope: 'col', className: 'num', textContent: t('Cached') }),
        el('th', { scope: 'col', className: 'num', textContent: t('Output') }),
        el('th', { scope: 'col', className: 'num', textContent: t('Time') }),
        el('th', { scope: 'col', className: 'num', textContent: t('Sessions') }),
        el('th', { scope: 'col', className: 'num', textContent: t('Cost') }),
      ),
    )

    const tbody = el('tbody')
    if (list.length === 0) {
      tbody.appendChild(el('tr', null, el('td', { colSpan: '7', className: 'muted', textContent: t('No data yet.') })))
    } else {
      for (const row of list) {
        const usage = row.usage || {}
        tbody.appendChild(
          el(
            'tr',
            null,
            el('td', null, keyFormatter ? keyFormatter(row.key) : String(row.key || '')),
            el('td', { className: 'num tabular', textContent: formatTokens(Number(usage.input) || 0) }),
            el('td', { className: 'num tabular', textContent: formatTokens(Number(usage.cached) || 0) }),
            el('td', { className: 'num tabular', textContent: formatTokens(Number(usage.output) || 0) }),
            el('td', { className: 'num tabular', textContent: formatDuration(Number(row.activeMs) || 0) || '0' }),
            el('td', { className: 'num tabular', textContent: formatNumber(Number(row.sessions) || 0) }),
            el('td', { className: 'num' }, renderCostCell(row.costUsd, row.costPartial)),
          ),
        )
      }
    }

    return el(
      'section',
      { className: 'usage-section' },
      el('h2', { className: 'section-title', textContent: title }),
      el('div', { className: 'table-scroll' }, el('table', { className: 'data-table' }, thead, tbody)),
    )
  }

  function render() {
    clear(body)

    const computerLabel = getComputerLabel?.() || ''
    if (computerLabel) {
      body.appendChild(
        el(
          'div',
          { className: 'target-banner' },
          svgIcon('computer', 14),
          el('span', { textContent: t('Showing usage for: {name}', { name: computerLabel }) }),
        ),
      )
    }

    if (errorText) {
      body.appendChild(
        el(
          'div',
          { className: 'stack-form' },
          el('div', { className: 'form-error', role: 'alert', textContent: tError(errorText) }),
          el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => fetchReport() }, t('Retry')),
        ),
      )
      return
    }

    if (loading && !report) {
      body.appendChild(el('p', { className: 'muted', textContent: t('Loading usage…') }))
      return
    }

    if (!report) {
      body.appendChild(
        el(
          'div',
          { className: 'empty-card' },
          el('h2', { className: 'empty-title', textContent: t('No usage recorded yet') }),
          el('p', { className: 'empty-text', textContent: t('Token counts, active time, and limits appear here as agents work.') }),
        ),
      )
      return
    }

    const total = report.total || { usage: {}, activeMs: 0, sessions: 0, costUsd: null, costPartial: false }
    const totalTokens = sumTokens(total.usage)
    const costInfo = formatCostLabel(total.costUsd, total.costPartial)

    body.appendChild(
      el(
        'div',
        { className: 'usage-totals' },
        el(
          'div',
          { className: 'usage-stat' },
          el('span', { className: 'usage-stat-label', textContent: t('Total tokens') }),
          el('span', { className: 'usage-stat-val tabular', textContent: formatTokens(totalTokens) }),
          el('span', {
            className: 'usage-stat-sub tabular',
            textContent: t('In {in} · Cached {cached} · Out {out}', {
              in: formatTokens(Number(total.usage?.input) || 0),
              cached: formatTokens(Number(total.usage?.cached) || 0),
              out: formatTokens(Number(total.usage?.output) || 0),
            }),
          }),
        ),
        el(
          'div',
          { className: 'usage-stat' },
          el('span', { className: 'usage-stat-label', textContent: t('Active time') }),
          el('span', { className: 'usage-stat-val tabular', textContent: formatDuration(Number(total.activeMs) || 0) || '0' }),
        ),
        el(
          'div',
          { className: 'usage-stat' },
          el('span', { className: 'usage-stat-label', textContent: t('Sessions') }),
          el('span', { className: 'usage-stat-val tabular', textContent: formatNumber(Number(total.sessions) || 0) }),
        ),
        el(
          'div',
          { className: 'usage-stat' },
          el('span', { className: 'usage-stat-label', textContent: t('Estimated cost') }),
          el('span', { className: `usage-stat-val tabular${costInfo.missing ? ' is-missing' : ''}`, textContent: costInfo.text }),
          costInfo.missing && isOwner(state)
            ? el(
                'button',
                {
                  type: 'button',
                  className: 'link-btn',
                  onClick: () => onNavigate('#settings/prices'),
                },
                t('Set prices in Settings'),
              )
            : null,
        ),
      ),
    )

    // Limits meters
    const limits = Array.isArray(report.limits) ? report.limits : Array.isArray(state?.limits) ? state.limits : []
    if (limits.length > 0) {
      const meters = limits.map((lim) => {
        const pct = Number.isFinite(lim.usedPercent) ? Math.max(0, Math.min(100, Math.round(lim.usedPercent))) : null
        const label = `${vendorLabel(lim.vendor, state)} · ${lim.window || ''}`
        return el(
          'div',
          { className: 'limit-row' },
          el(
            'div',
            { className: 'limit-head' },
            el(
              'span',
              { className: 'limit-name' },
              el('span', { className: `vendor-dot ${vendorColorClass(lim.vendor)}`, 'aria-hidden': 'true' }),
              el('span', { textContent: label }),
            ),
            el(
              'span',
              { className: 'limit-meta tabular' },
              pct !== null ? t('{pct}% used', { pct }) : t('Limit active'),
              lim.resetsAt ? ` · ${t('Resets {time}', { time: formatDateTime(lim.resetsAt) })}` : '',
            ),
          ),
          el(
            'div',
            {
              className: 'limit-meter',
              role: 'meter',
              'aria-label': label,
              'aria-valuemin': '0',
              'aria-valuemax': '100',
              'aria-valuenow': pct !== null ? String(pct) : '0',
            },
            el('div', {
              className: `limit-meter-fill${pct !== null && pct >= 90 ? ' is-high' : ''}`,
              style: { width: `${pct !== null ? pct : 100}%` },
            }),
          ),
        )
      })
      body.appendChild(
        el(
          'section',
          { className: 'usage-section' },
          el('h2', { className: 'section-title', textContent: t('Limits') }),
          el('div', { className: 'limits-list' }, meters),
        ),
      )
    }

    // Daily bar chart
    const chartToggle = el(
      'div',
      { className: 'range-switch', role: 'group', 'aria-label': t('Chart metric') },
      el(
        'button',
        {
          type: 'button',
          className: `theme-opt${chartMetric === 'tokens' ? ' is-active' : ''}`,
          'aria-pressed': chartMetric === 'tokens' ? 'true' : 'false',
          onClick: () => {
            chartMetric = 'tokens'
            render()
          },
        },
        t('Tokens'),
      ),
      el(
        'button',
        {
          type: 'button',
          className: `theme-opt${chartMetric === 'time' ? ' is-active' : ''}`,
          'aria-pressed': chartMetric === 'time' ? 'true' : 'false',
          onClick: () => {
            chartMetric = 'time'
            render()
          },
        },
        t('Active time'),
      ),
    )

    body.appendChild(
      el(
        'section',
        { className: 'usage-section' },
        el('div', { className: 'section-header' }, el('h2', { className: 'section-title', textContent: t('By day') }), chartToggle),
        buildBarChart(report.byDay, chartMetric),
      ),
    )

    appendChildren(body, [
      renderTable(t('By agent'), report.byVendor, (key) =>
        el(
          'span',
          { className: 'table-vendor' },
          el('span', { className: `vendor-dot ${vendorColorClass(key)}`, 'aria-hidden': 'true' }),
          vendorLabel(key, state),
        ),
      ),
      renderTable(t('By project'), report.byProject, (key) => el('span', { textContent: key || t('Unknown') })),
      renderTable(t('By model'), report.byModel, (key) => el('span', { className: 'mono', textContent: key || t('Unknown') })),
      renderTable(t('By day'), report.byDay, (key) => {
        const ms = key ? Date.parse(`${key}T12:00:00`) : NaN
        return el('span', { className: 'tabular', textContent: Number.isFinite(ms) ? formatDate(ms) : String(key || '') })
      }),
    ])
  }

  async function fetchReport() {
    if (controller) controller.abort()
    controller = new AbortController()
    const seq = ++reqSeq
    loading = true
    errorText = ''
    if (!report) render()

    const { from, to } = rangeBounds()
    try {
      const data = await api.getUsage({ from, to, signal: controller.signal })
      if (seq !== reqSeq) return
      loadedOnce = true
      loading = false
      report = data
      render()
    } catch (error) {
      if (error?.name === 'AbortError' || seq !== reqSeq) return
      loadedOnce = true
      loading = false
      errorText = error?.message || 'Could not load usage.'
      render()
    }
  }

  renderRangeButtons()
  render()

  return {
    ensureLoaded() {
      if (!loadedOnce) fetchReport()
    },
    reload() {
      report = null
      loadedOnce = false
      fetchReport()
    },
    updateFromState(nextState) {
      state = nextState
    },
    resetLocale() {
      headerTitle.textContent = t('Usage')
      headerSub.textContent = t('Tokens, active time, limits, and reported cost.')
      rangeBar.setAttribute('aria-label', t('Date range'))
      refreshBtn.replaceChildren(svgIcon('refresh', 14), t('Refresh'))
      renderRangeButtons()
      render()
    },
  }
}
