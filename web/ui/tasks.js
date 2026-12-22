import { t, tn, tError, formatDuration, formatRelative, formatDateTime, formatNumber } from './i18n.js'
import {
  appendChildren,
  el,
  clear,
  svgIcon,
  vendorLabel,
  vendorShort,
  vendorColorClass,
  taskStatusLabel,
  jobStatusLabel,
  canWrite,
  isOwner,
  withPreservedState,
} from './dom.js'
import { renderDiffViewer } from './diff.js'
import { renderQuestionCard } from './questions.js'

const DONE_PAGE_SIZE = 20

/**
 * Buckets tasks into the 5 board columns defined in the command center spec.
 */
export function bucketTasks(tasks) {
  const buckets = {
    backlog: [],
    queue: [],
    working: [],
    needs: [],
    done: [],
  }
  if (!Array.isArray(tasks)) return buckets

  for (const task of tasks) {
    if (!task) continue
    switch (task.status) {
      case 'backlog':
        buckets.backlog.push(task)
        break
      case 'queued':
      case 'limited':
        buckets.queue.push(task)
        break
      case 'running':
      case 'checking':
        buckets.working.push(task)
        break
      case 'asking':
      case 'review':
      case 'failed':
        buckets.needs.push(task)
        break
      case 'done':
      case 'cancelled':
        buckets.done.push(task)
        break
      default:
        buckets.backlog.push(task)
    }
  }

  const byPriorityThenAge = (a, b) => (Number(b.priority) || 0) - (Number(a.priority) || 0) || (a.createdAt || 0) - (b.createdAt || 0)
  const byUpdatedDesc = (a, b) => (b.endedAt || b.updatedAt || b.createdAt || 0) - (a.endedAt || a.updatedAt || a.createdAt || 0)

  buckets.backlog.sort(byUpdatedDesc)
  buckets.queue.sort(byPriorityThenAge)
  buckets.working.sort((a, b) => (a.startedAt || a.createdAt || 0) - (b.startedAt || b.createdAt || 0))
  buckets.needs.sort(byUpdatedDesc)
  buckets.done.sort(byUpdatedDesc)
  return buckets
}

export function taskStatusSentence(task, state, now = Date.now()) {
  if (!task) return ''
  const agent = vendorShort(task.activeVendor || task.vendor, state)
  const elapsed = task.startedAt ? formatDuration(Math.max(0, (task.endedAt || now) - task.startedAt)) : ''
  switch (task.status) {
    case 'backlog':
      return t('Saved for later')
    case 'queued':
      return task.reason ? t('Waiting in queue: {reason}', { reason: task.reason }) : t('Waiting in queue')
    case 'limited':
      return task.limitedUntil
        ? t('Limit reached, retrying at {time}', { time: formatDateTime(task.limitedUntil) })
        : t('Limit reached, waiting to retry')
    case 'running':
      return elapsed ? t('{agent} is working, {time}', { agent, time: elapsed }) : t('{agent} is working', { agent })
    case 'checking':
      return t('Running checks')
    case 'asking':
      return t('Waiting for your answer')
    case 'review':
      return t('Ready for your review')
    case 'done':
      return task.mergedCommit ? t('Done and merged') : t('Done')
    case 'failed':
      return task.reason ? t('Failed: {reason}', { reason: task.reason }) : t('Failed')
    case 'cancelled':
      return t('Cancelled')
    default:
      return taskStatusLabel(task.status)
  }
}

function formatRepeat(repeat) {
  if (!repeat || typeof repeat !== 'object') return ''
  if (repeat.kind === 'hours') {
    return tn('Every hour', 'Every {n} hours', Number(repeat.every) || 1)
  }
  if (repeat.kind === 'daily') {
    return t('Daily at {time}', { time: repeat.time || '09:00' })
  }
  if (repeat.kind === 'weekly') {
    const names = [t('Sun'), t('Mon'), t('Tue'), t('Wed'), t('Thu'), t('Fri'), t('Sat')]
    const days = Array.isArray(repeat.days)
      ? repeat.days
          .map((d) => names[d] || '')
          .filter(Boolean)
          .join(', ')
      : ''
    return t('Weekly ({days}) at {time}', { days: days || t('Mon'), time: repeat.time || '09:00' })
  }
  return ''
}

function warningKindLabel(kind) {
  switch (kind) {
    case 'protected-file':
      return t('Protected file')
    case 'rule':
      return t('Rule check')
    case 'reviewer':
      return t('Second look')
    case 'no-undo':
      return t('No undo')
    default:
      return t('Warning')
  }
}

function runKindLabel(kind) {
  switch (kind) {
    case 'work':
      return t('Work')
    case 'fix':
      return t('Fix')
    case 'reply':
      return t('Reply')
    case 'review':
      return t('Second look')
    default:
      return String(kind || '')
  }
}

export function createTasksView({ root, api, dialogs, onAnnounce, onRefreshState, onNavigate, getComputerLabel }) {
  let state = null
  let activeTaskId = null
  let fullTask = null
  let taskDiff = null
  let taskLoading = false
  let taskError = ''
  let diffLoading = false
  let diffError = ''
  let detailLoadSeq = 0
  let diffLoadSeq = 0
  let lastSummaryKey = ''
  let lastBoardKey = ''
  let lastDetailKey = ''
  let projectFilter = ''
  let activeMobileColumn = 'needs'
  let doneLimit = DONE_PAGE_SIZE
  const cardErrors = new Map()
  const detailErrors = new Map()
  const busyIds = new Set()
  const scheduleErrors = new Map()
  const sayDrafts = new Map()

  // Persistent detail nodes so typing inside the message box survives 1.5 s SSE pushes.
  const detailHeaderEl = el('div', { className: 'task-detail-header' })
  const detailMainEl = el('div', { className: 'task-detail-sections' })
  const detailThreadEl = el('div', { className: 'task-thread-list' })
  const detailComposerError = el('div', { className: 'form-error', role: 'alert', hidden: true })
  const detailSayInput = el('textarea', {
    className: 'field-textarea task-say-input',
    rows: 2,
    placeholder: t('Message this agent…'),
    'aria-label': t('Message this agent'),
    dataset: { focusKey: 'task-say-input' },
  })
  const detailSayLaterBtn = el(
    'button',
    { type: 'button', className: 'btn btn-secondary btn-sm' },
    svgIcon('send', 14),
    t('Send when this step ends'),
  )
  const detailSayNowBtn = el(
    'button',
    { type: 'button', className: 'btn btn-primary btn-sm' },
    svgIcon('send', 14),
    t('Interrupt and send now'),
  )
  const detailSayForm = el(
    'div',
    { className: 'task-composer' },
    detailComposerError,
    detailSayInput,
    el('div', { className: 'task-composer-actions' }, detailSayLaterBtn, detailSayNowBtn),
  )
  const detailThreadTitle = el('h2', { className: 'section-title', textContent: t('Conversation') })
  const detailChangesTitle = el('h2', { className: 'section-title', textContent: t('Changes') })
  const detailThreadSection = el('section', { className: 'task-section' }, detailThreadTitle, detailThreadEl, detailSayForm)
  const detailDiffEl = el('div', { className: 'task-diff-wrap' })
  const detailExtrasEl = el('div', { className: 'task-detail-extras' })
  const detailWrap = el(
    'div',
    { className: 'task-detail-body' },
    detailHeaderEl,
    detailMainEl,
    detailThreadSection,
    el('section', { className: 'task-section' }, detailChangesTitle, detailDiffEl),
    detailExtrasEl,
  )

  detailSayInput.addEventListener('input', () => {
    if (activeTaskId) sayDrafts.set(activeTaskId, detailSayInput.value)
  })

  async function sendSay(now) {
    if (!activeTaskId) return
    const text = detailSayInput.value.trim()
    if (!text) {
      detailSayInput.focus()
      return
    }
    detailComposerError.hidden = true
    detailComposerError.textContent = ''
    detailSayLaterBtn.disabled = true
    detailSayNowBtn.disabled = true
    try {
      const updated = await api.sayTask(activeTaskId, { text, now })
      sayDrafts.delete(activeTaskId)
      detailSayInput.value = ''
      if (updated && updated.id === activeTaskId) fullTask = updated
      onAnnounce(now ? t('Message sent now.') : t('Message queued for next step.'))
      await onRefreshState()
      renderDetail()
    } catch (error) {
      detailComposerError.textContent = tError(error?.message || 'Could not send message.')
      detailComposerError.hidden = false
    } finally {
      detailSayLaterBtn.disabled = false
      detailSayNowBtn.disabled = false
    }
  }

  detailSayLaterBtn.addEventListener('click', () => sendSay(false))
  detailSayNowBtn.addEventListener('click', () => sendSay(true))

  // Board header & containers
  const projectSelect = el(
    'select',
    {
      className: 'field-select filter-select',
      'aria-label': t('Filter by project'),
      onChange: () => {
        projectFilter = projectSelect.value
        lastBoardKey = ''
        renderBoard()
      },
    },
    el('option', { value: '', textContent: t('All projects') }),
  )

  const newScheduleBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-secondary btn-sm',
      onClick: () => openScheduleDialog(),
    },
    svgIcon('clock', 14),
    t('New schedule'),
  )

  const newTaskBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-primary btn-sm',
      onClick: () => openNewTaskDialog(),
    },
    svgIcon('plus', 14),
    t('New task'),
  )

  const boardHeader = el(
    'div',
    { className: 'view-header' },
    el(
      'div',
      { className: 'view-header-title' },
      el('h1', { className: 'view-title', textContent: t('Tasks') }),
      el('p', { className: 'view-subtitle', textContent: t('Queue, supervise, and approve agent work.') }),
    ),
    el('div', { className: 'view-header-controls' }, projectSelect, newScheduleBtn, newTaskBtn),
  )

  const schedulesStrip = el('section', { className: 'schedules-strip', 'aria-label': t('Schedules'), hidden: true })
  const mobileSegBar = el('div', { className: 'tasks-segmented', role: 'tablist', 'aria-label': t('Task columns') })
  const boardGrid = el('div', { className: 'tasks-board' })
  const boardBody = el('div', { className: 'view-body tasks-body' }, schedulesStrip, mobileSegBar, boardGrid)
  const boardWrap = el('div', { className: 'tasks-board-wrap' }, boardHeader, boardBody)

  root.replaceChildren(boardWrap, detailWrap)
  detailWrap.hidden = true

  function openNewTaskDialog(defaults = {}) {
    dialogs.openTaskFormDialog({
      state,
      defaults,
      computerLabel: getComputerLabel?.() || '',
      onSubmitTask: async (payload) => {
        const created = await api.createTask(payload)
        onAnnounce(payload.queue ? t('Task started.') : t('Task saved for later.'))
        await onRefreshState()
        if (created?.id && payload.queue) onNavigate(`#tasks/${encodeURIComponent(created.id)}`)
      },
      onSubmitSchedule: async (schedulePayload, { runNow } = {}) => {
        const created = await api.createSchedule(schedulePayload)
        if (runNow && created?.id) {
          await api.runSchedule(created.id)
          onAnnounce(t('Schedule created and started.'))
        } else {
          onAnnounce(t('Schedule created.'))
        }
        await onRefreshState()
      },
    })
  }

  function openEditTaskDialog(task) {
    dialogs.openTaskFormDialog({
      state,
      task,
      computerLabel: getComputerLabel?.() || '',
      onSubmitTask: async (payload) => {
        const updated = await api.updateTask(task.id, payload)
        if (updated?.id === activeTaskId) fullTask = updated
        onAnnounce(t('Task updated.'))
        await onRefreshState()
        if (activeTaskId === task.id) renderDetail()
      },
    })
  }

  function openScheduleDialog(schedule = null) {
    dialogs.openScheduleFormDialog({
      state,
      schedule,
      computerLabel: getComputerLabel?.() || '',
      onSubmit: async (payload) => {
        if (schedule) {
          await api.updateSchedule(schedule.id, payload)
          onAnnounce(t('Schedule updated.'))
        } else {
          await api.createSchedule(payload)
          onAnnounce(t('Schedule created.'))
        }
        await onRefreshState()
      },
    })
  }

  async function runAction(errorMap, key, fn, { refreshDetail = false } = {}) {
    if (busyIds.has(key)) return
    busyIds.add(key)
    errorMap.delete(key)
    if (activeTaskId) renderDetail()
    else {
      lastBoardKey = ''
      renderBoard()
    }
    try {
      await fn()
      await onRefreshState()
      if (refreshDetail && activeTaskId) {
        await loadDetail(activeTaskId, { keepDiff: false })
      }
    } catch (error) {
      errorMap.set(key, error?.message || 'Action failed.')
    } finally {
      busyIds.delete(key)
      if (activeTaskId) renderDetail()
      else {
        lastBoardKey = ''
        renderBoard()
      }
    }
  }

  async function loadDiff(id) {
    const seq = ++diffLoadSeq
    diffLoading = true
    diffError = ''
    renderDiffSection()
    try {
      const nextDiff = await api.getTaskDiff(id)
      if (seq !== diffLoadSeq || activeTaskId !== id) return
      taskDiff = nextDiff
    } catch (error) {
      if (seq !== diffLoadSeq || activeTaskId !== id) return
      diffError = error?.message || 'Could not load diff.'
    } finally {
      if (seq === diffLoadSeq && activeTaskId === id) {
        diffLoading = false
        renderDiffSection()
      }
    }
  }

  async function loadDetail(id, { keepDiff = true } = {}) {
    const seq = ++detailLoadSeq
    taskLoading = true
    taskError = ''
    if (!fullTask || fullTask.id !== id) renderDetail()
    try {
      const next = await api.getTask(id)
      if (seq !== detailLoadSeq || activeTaskId !== id) return
      fullTask = next
      taskLoading = false
      renderDetail()
      if (!keepDiff || !taskDiff) {
        loadDiff(id)
      }
    } catch (error) {
      if (seq !== detailLoadSeq || activeTaskId !== id) return
      taskLoading = false
      taskError = error?.message || 'Could not load task.'
      renderDetail()
    }
  }

  function updateProjectOptions() {
    const projects = new Set()
    for (const tk of state?.tasks || []) {
      if (tk.project) projects.add(tk.project)
    }
    const sorted = Array.from(projects).sort((a, b) => a.localeCompare(b))
    clear(projectSelect)
    projectSelect.appendChild(el('option', { value: '', textContent: t('All projects'), selected: !projectFilter }))
    for (const p of sorted) {
      projectSelect.appendChild(el('option', { value: p, textContent: p, selected: p === projectFilter }))
    }
  }

  function renderSchedules() {
    const schedules = Array.isArray(state?.schedules) ? state.schedules : []
    const writable = canWrite(state)
    clear(schedulesStrip)
    if (schedules.length === 0) {
      schedulesStrip.hidden = true
      return
    }
    schedulesStrip.hidden = false
    const list = el('div', { className: 'schedules-list' })
    for (const sc of schedules) {
      const err = scheduleErrors.get(sc.id)
      const isEnabled = sc.enabled !== false
      const toggleKey = `sc-toggle:${sc.id}`
      const runKey = `sc-run:${sc.id}`
      list.appendChild(
        el(
          'div',
          { className: `schedule-row${isEnabled ? '' : ' is-disabled'}` },
          el(
            'div',
            { className: 'schedule-main' },
            el(
              'div',
              { className: 'schedule-title-row' },
              svgIcon('clock', 14),
              el('span', { className: 'schedule-title', textContent: sc.title || sc.id }),
              el('span', { className: 'schedule-repeat', textContent: formatRepeat(sc.repeat) }),
              !isEnabled ? el('span', { className: 'schedule-off', textContent: t('Off') }) : null,
            ),
            el(
              'div',
              { className: 'schedule-meta tabular' },
              sc.nextAt && isEnabled ? el('span', { textContent: t('Next run: {time}', { time: formatDateTime(sc.nextAt) }) }) : null,
              sc.template?.vendor ? el('span', { textContent: vendorShort(sc.template.vendor, state) }) : null,
              sc.lastTaskId
                ? el(
                    'button',
                    {
                      type: 'button',
                      className: 'link-btn mono',
                      onClick: () => onNavigate(`#tasks/${encodeURIComponent(sc.lastTaskId)}`),
                    },
                    t('Last task'),
                  )
                : null,
            ),
            err ? el('div', { className: 'form-error', role: 'alert', textContent: tError(err) }) : null,
          ),
          writable
            ? el(
                'div',
                { className: 'schedule-actions' },
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-quiet btn-sm',
                    role: 'switch',
                    'aria-checked': isEnabled ? 'true' : 'false',
                    disabled: busyIds.has(toggleKey),
                    onClick: () =>
                      runAction(scheduleErrors, toggleKey, async () => {
                        await api.updateSchedule(sc.id, { enabled: !isEnabled })
                        onAnnounce(isEnabled ? t('Schedule turned off.') : t('Schedule turned on.'))
                      }).catch(() => {}),
                  },
                  isEnabled ? t('On') : t('Off'),
                ),
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-secondary btn-sm',
                    disabled: busyIds.has(runKey),
                    onClick: () =>
                      runAction(scheduleErrors, runKey, async () => {
                        const created = await api.runSchedule(sc.id)
                        onAnnounce(t('Schedule started.'))
                        if (created?.id) onNavigate(`#tasks/${encodeURIComponent(created.id)}`)
                      }),
                  },
                  svgIcon('play', 12),
                  t('Run now'),
                ),
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-quiet btn-sm',
                    onClick: () => openScheduleDialog(sc),
                  },
                  t('Edit'),
                ),
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-quiet btn-sm btn-text-danger',
                    onClick: () => {
                      dialogs.openConfirmDialog({
                        title: t('Delete schedule'),
                        message: t('Delete schedule "{title}"? Tasks it already created will stay.', { title: sc.title || sc.id }),
                        confirmLabel: t('Delete'),
                        danger: true,
                        onConfirm: async () => {
                          await api.deleteSchedule(sc.id)
                          onAnnounce(t('Schedule deleted.'))
                          await onRefreshState()
                        },
                      })
                    },
                  },
                  t('Delete'),
                ),
              )
            : null,
        ),
      )
    }

    appendChildren(schedulesStrip, [
      el(
        'div',
        { className: 'section-header' },
        el('h2', { className: 'section-title', textContent: t('Schedules') }),
        el('span', { className: 'section-count tabular', textContent: String(schedules.length) }),
      ),
      list,
    ])
  }

  function renderTaskCard(task, allTasksById) {
    const writable = canWrite(state)
    const activeVendor = task.activeVendor || task.vendor
    const elapsed = task.startedAt ? formatDuration(Math.max(0, (task.endedAt || state?.now || Date.now()) - task.startedAt)) : ''
    const deps = Array.isArray(task.after) ? task.after : []
    const depNames = deps.map((id) => allTasksById.get(id)?.title || id)
    const warnCount = Array.isArray(task.warnings) ? task.warnings.length : 0
    const err = cardErrors.get(task.id)

    const actions = el('div', { className: 'task-card-actions' })
    actions.appendChild(
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-quiet btn-sm',
          dataset: { focusKey: `tk-open:${task.id}` },
          onClick: () => onNavigate(`#tasks/${encodeURIComponent(task.id)}`),
        },
        t('Open task'),
      ),
    )

    if (writable) {
      if (task.status === 'backlog') {
        const key = `tk-q:${task.id}`
        actions.appendChild(
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-primary btn-sm',
              dataset: { focusKey: key },
              disabled: busyIds.has(key),
              onClick: () =>
                runAction(cardErrors, key, async () => {
                  try {
                    await api.queueTask(task.id)
                    onAnnounce(t('Task queued.'))
                  } catch (e) {
                    cardErrors.set(task.id, e?.message || 'Could not queue task.')
                    throw e
                  }
                }),
            },
            t('Start'),
          ),
        )
      }
      if (task.status === 'failed') {
        const key = `tk-r:${task.id}`
        actions.appendChild(
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-secondary btn-sm',
              dataset: { focusKey: key },
              disabled: busyIds.has(key),
              onClick: () =>
                runAction(cardErrors, key, async () => {
                  try {
                    await api.retryTask(task.id)
                    onAnnounce(t('Task queued to retry.'))
                  } catch (e) {
                    cardErrors.set(task.id, e?.message || 'Could not retry task.')
                    throw e
                  }
                }),
            },
            t('Retry'),
          ),
        )
      }
      if (task.status === 'queued' || task.status === 'running' || task.status === 'checking' || task.status === 'limited') {
        const key = `tk-c:${task.id}`
        actions.appendChild(
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-quiet btn-sm',
              dataset: { focusKey: key },
              disabled: busyIds.has(key),
              onClick: () =>
                runAction(cardErrors, key, async () => {
                  try {
                    await api.cancelTask(task.id)
                    onAnnounce(t('Task cancelled.'))
                  } catch (e) {
                    cardErrors.set(task.id, e?.message || 'Could not cancel task.')
                    throw e
                  }
                }),
            },
            t('Cancel'),
          ),
        )
      }
    }

    return el(
      'article',
      { className: `task-card task-st-${task.status}`, dataset: { taskId: task.id } },
      el(
        'div',
        { className: 'task-card-top' },
        el('span', { className: `vendor-dot ${vendorColorClass(activeVendor)}`, 'aria-hidden': 'true' }),
        el('span', { className: 'task-card-vendor', textContent: vendorShort(activeVendor, state) }),
        el('span', { className: `task-status-label st-${task.status}`, textContent: taskStatusLabel(task.status) }),
        elapsed ? el('span', { className: 'task-card-time tabular', textContent: elapsed }) : null,
      ),
      el(
        'a',
        {
          className: 'task-card-title',
          href: `#tasks/${encodeURIComponent(task.id)}`,
        },
        task.title || task.prompt?.slice(0, 72) || task.id,
      ),
      el(
        'div',
        { className: 'task-card-meta tabular' },
        task.project ? el('span', { textContent: task.project }) : null,
        warnCount > 0 ? el('span', { className: 'task-warn-badge', textContent: tn('{n} warning', '{n} warnings', warnCount) }) : null,
        task.changes
          ? el(
              'span',
              { className: 'diff-counts' },
              el('span', { className: 'diff-count-add', textContent: `+${formatNumber(Number(task.changes.added) || 0)}` }),
              ' ',
              el('span', { className: 'diff-count-del', textContent: `−${formatNumber(Number(task.changes.removed) || 0)}` }),
            )
          : null,
      ),
      depNames.length > 0
        ? el('div', { className: 'task-card-dep', textContent: t('After: {deps}', { deps: depNames.join(', ') }) })
        : null,
      task.reason ? el('p', { className: 'task-card-reason', textContent: task.reason }) : null,
      err ? el('div', { className: 'form-error', role: 'alert', textContent: tError(err) }) : null,
      actions,
    )
  }

  function renderBoard() {
    if (!state) return
    const writable = canWrite(state)
    newTaskBtn.hidden = !writable
    newScheduleBtn.hidden = !writable
    updateProjectOptions()

    const allTasks = Array.isArray(state.tasks) ? state.tasks : []
    const allTasksById = new Map(allTasks.map((tk) => [tk.id, tk]))
    const filtered = projectFilter ? allTasks.filter((tk) => tk.project === projectFilter) : allTasks
    const buckets = bucketTasks(filtered)

    const columns = [
      { id: 'backlog', label: t('Backlog'), items: buckets.backlog },
      { id: 'queue', label: t('Queue'), items: buckets.queue },
      { id: 'working', label: t('Working'), items: buckets.working },
      { id: 'needs', label: t('Needs you'), items: buckets.needs },
      { id: 'done', label: t('Done'), items: buckets.done },
    ]

    withPreservedState([boardBody], boardWrap, () => {
      renderSchedules()
      clear(mobileSegBar)
      clear(boardGrid)

      for (const col of columns) {
        const isActive = col.id === activeMobileColumn
        mobileSegBar.appendChild(
          el(
            'button',
            {
              type: 'button',
              role: 'tab',
              className: `seg-tab${isActive ? ' is-active' : ''}`,
              'aria-selected': isActive ? 'true' : 'false',
              onClick: () => {
                activeMobileColumn = col.id
                lastBoardKey = ''
                renderBoard()
              },
            },
            el('span', { textContent: col.label }),
            el('span', { className: 'seg-count tabular', textContent: String(col.items.length) }),
          ),
        )
      }

      if (allTasks.length === 0) {
        boardGrid.appendChild(
          el(
            'div',
            { className: 'empty-card tasks-empty' },
            el('h2', { className: 'empty-title', textContent: t('No tasks yet') }),
            el('p', {
              className: 'empty-text',
              textContent: t('Create a task to run a coding agent in an isolated copy with checks, rules, and review before merging.'),
            }),
            writable
              ? el(
                  'div',
                  { className: 'inline-actions' },
                  el(
                    'button',
                    { type: 'button', className: 'btn btn-primary', onClick: () => openNewTaskDialog() },
                    svgIcon('plus', 15),
                    t('Create first task'),
                  ),
                )
              : null,
          ),
        )
        return
      }

      for (const col of columns) {
        const list = el('div', { className: 'task-col-list' })
        const isDone = col.id === 'done'
        const visible = isDone ? col.items.slice(0, doneLimit) : col.items

        if (visible.length === 0) {
          list.appendChild(el('p', { className: 'task-col-empty', textContent: t('Nothing here.') }))
        } else {
          for (const task of visible) {
            list.appendChild(renderTaskCard(task, allTasksById))
          }
          if (isDone && col.items.length > doneLimit) {
            list.appendChild(
              el(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-quiet btn-sm task-show-more',
                  onClick: () => {
                    doneLimit += DONE_PAGE_SIZE
                    lastBoardKey = ''
                    renderBoard()
                  },
                },
                t('Show more ({n} left)', { n: col.items.length - doneLimit }),
              ),
            )
          }
        }

        boardGrid.appendChild(
          el(
            'section',
            {
              className: `task-col${col.id === activeMobileColumn ? ' is-mobile-active' : ''}${col.id === 'needs' && col.items.length > 0 ? ' is-attention' : ''}`,
              'aria-label': col.label,
            },
            el(
              'div',
              { className: 'task-col-head' },
              el('h2', { className: 'task-col-title', textContent: col.label }),
              el('span', { className: 'task-col-count tabular', textContent: String(col.items.length) }),
            ),
            list,
          ),
        )
      }
    })
  }

  function renderDiffSection() {
    clear(detailDiffEl)
    if (diffLoading && !taskDiff) {
      detailDiffEl.appendChild(el('p', { className: 'muted', textContent: t('Loading changes…') }))
      return
    }
    if (diffError) {
      detailDiffEl.appendChild(
        el(
          'div',
          { className: 'stack-form' },
          el('div', { className: 'form-error', role: 'alert', textContent: tError(diffError) }),
          el(
            'button',
            { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => activeTaskId && loadDiff(activeTaskId) },
            t('Retry'),
          ),
        ),
      )
      return
    }
    detailDiffEl.appendChild(
      renderDiffViewer(taskDiff, {
        prefix: `task-${activeTaskId || 'x'}`,
        emptyText: t('No file changes recorded yet.'),
        onRefresh: () => activeTaskId && loadDiff(activeTaskId),
      }),
    )
  }

  function renderDetail() {
    if (!activeTaskId) return
    const task = fullTask && fullTask.id === activeTaskId ? fullTask : state?.tasks?.find((tk) => tk.id === activeTaskId) || null
    const writable = canWrite(state)
    const owner = isOwner(state)

    clear(detailHeaderEl)
    clear(detailMainEl)
    clear(detailThreadEl)
    clear(detailExtrasEl)

    const backBtn = el(
      'button',
      { type: 'button', className: 'btn btn-quiet btn-sm', onClick: () => onNavigate('#tasks') },
      svgIcon('chevron-left', 15),
      t('Back to tasks'),
    )

    if (!task) {
      detailThreadSection.hidden = true
      appendChildren(detailHeaderEl, [
        backBtn,
        taskError
          ? el('div', { className: 'form-error', role: 'alert', textContent: tError(taskError) })
          : el('p', { className: 'muted', textContent: taskLoading ? t('Loading task…') : t('Task not found.') }),
      ])
      return
    }

    const activeVendor = task.activeVendor || task.vendor
    const actionErr = detailErrors.get(task.id)
    const actions = el('div', { className: 'task-detail-actions' })

    if (writable) {
      if (task.status === 'review' || (task.status === 'failed' && task.changes?.files > 0)) {
        const approveKey = `approve:${task.id}`
        actions.appendChild(
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-primary btn-sm',
              disabled: busyIds.has(approveKey),
              onClick: () =>
                runAction(
                  detailErrors,
                  approveKey,
                  async () => {
                    try {
                      await api.approveTask(task.id, { force: false })
                      detailErrors.delete(task.id)
                      onAnnounce(t('Task approved and merged.'))
                    } catch (e) {
                      detailErrors.set(task.id, e?.message || 'Could not approve task.')
                      throw e
                    }
                  },
                  { refreshDetail: true },
                ),
            },
            svgIcon('check', 14),
            t('Approve'),
          ),
        )
        if (owner && task.checkRun && !task.checkRun.ok) {
          const forceKey = `force:${task.id}`
          actions.appendChild(
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-secondary btn-sm',
                disabled: busyIds.has(forceKey),
                onClick: () => {
                  dialogs.openConfirmDialog({
                    title: t('Force approve'),
                    message: t('The check command failed. Merge this task anyway?'),
                    confirmLabel: t('Force approve'),
                    danger: true,
                    onConfirm: async () => {
                      try {
                        await api.approveTask(task.id, { force: true })
                        detailErrors.delete(task.id)
                        onAnnounce(t('Task approved and merged.'))
                        await onRefreshState()
                        await loadDetail(task.id, { keepDiff: false })
                      } catch (e) {
                        detailErrors.set(task.id, e?.message || 'Could not approve task.')
                        renderDetail()
                        throw e
                      }
                    },
                  })
                },
              },
              t('Force approve'),
            ),
          )
        }
        actions.appendChild(
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-secondary btn-sm',
              onClick: () => {
                dialogs.openTextActionDialog({
                  title: t('Ask for changes'),
                  subtitle: task.title,
                  description: t('Your note is sent back to the agent so it can adjust the work.'),
                  label: t('What should change?'),
                  placeholder: t('Describe the requested changes…'),
                  submitLabel: t('Send back'),
                  required: true,
                  onSubmit: async (reason) => {
                    await api.rejectTask(task.id, { reason, again: true })
                    detailErrors.delete(task.id)
                    onAnnounce(t('Sent back to agent.'))
                    await onRefreshState()
                    await loadDetail(task.id, { keepDiff: false })
                  },
                })
              },
            },
            t('Ask for changes'),
          ),
        )
        actions.appendChild(
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-danger btn-sm',
              onClick: () => {
                const delParts = []
                if (task.branch) delParts.push(t('branch {branch}', { branch: task.branch }))
                if (task.worktree) delParts.push(t('separate copy at {path}', { path: task.worktree }))
                const msg = delParts.length
                  ? t('Discard all changes and delete {items}?', { items: delParts.join(', ') })
                  : t('Discard this task and cancel its changes?')
                dialogs.openConfirmDialog({
                  title: t('Discard changes'),
                  message: msg,
                  confirmLabel: t('Discard changes'),
                  danger: true,
                  onConfirm: async () => {
                    await api.rejectTask(task.id, { reason: '', again: false })
                    detailErrors.delete(task.id)
                    onAnnounce(t('Changes discarded.'))
                    await onRefreshState()
                    await loadDetail(task.id, { keepDiff: false })
                  },
                })
              },
            },
            t('Discard changes'),
          ),
        )
      }

      if (task.mergedCommit) {
        const undoKey = `undo:${task.id}`
        actions.appendChild(
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-danger btn-sm',
              disabled: busyIds.has(undoKey),
              onClick: () => {
                dialogs.openConfirmDialog({
                  title: t('Undo merge'),
                  message: t('Revert merged commit {commit} in your checkout?', { commit: task.mergedCommit.slice(0, 8) }),
                  confirmLabel: t('Undo merge'),
                  danger: true,
                  onConfirm: async () => {
                    try {
                      await api.undoTask(task.id)
                      detailErrors.delete(task.id)
                      onAnnounce(t('Merge reverted.'))
                      await onRefreshState()
                      await loadDetail(task.id, { keepDiff: false })
                    } catch (e) {
                      detailErrors.set(task.id, e?.message || 'Could not undo merge.')
                      renderDetail()
                      throw e
                    }
                  },
                })
              },
            },
            svgIcon('undo', 14),
            t('Undo merge'),
          ),
        )
      }

      if (task.status === 'backlog') {
        actions.appendChild(
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-primary btn-sm',
              onClick: () =>
                runAction(
                  detailErrors,
                  `queue:${task.id}`,
                  async () => {
                    try {
                      await api.queueTask(task.id)
                      detailErrors.delete(task.id)
                      onAnnounce(t('Task started.'))
                    } catch (e) {
                      detailErrors.set(task.id, e?.message || 'Could not queue task.')
                      throw e
                    }
                  },
                  { refreshDetail: true },
                ),
            },
            svgIcon('play', 13),
            t('Start'),
          ),
        )
      }

      if (task.status === 'failed' || task.status === 'cancelled') {
        actions.appendChild(
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-secondary btn-sm',
              onClick: () =>
                runAction(
                  detailErrors,
                  `retry:${task.id}`,
                  async () => {
                    try {
                      await api.retryTask(task.id)
                      detailErrors.delete(task.id)
                      onAnnounce(t('Task queued to retry.'))
                    } catch (e) {
                      detailErrors.set(task.id, e?.message || 'Could not retry task.')
                      throw e
                    }
                  },
                  { refreshDetail: true },
                ),
            },
            svgIcon('refresh', 13),
            t('Retry'),
          ),
        )
      }

      if (task.status === 'backlog' || task.status === 'queued' || task.status === 'failed') {
        actions.appendChild(
          el(
            'button',
            { type: 'button', className: 'btn btn-quiet btn-sm', onClick: () => openEditTaskDialog(task) },
            svgIcon('edit', 13),
            t('Edit'),
          ),
        )
      }

      if (task.status === 'queued' || task.status === 'running' || task.status === 'checking' || task.status === 'limited') {
        actions.appendChild(
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-quiet btn-sm',
              onClick: () =>
                runAction(
                  detailErrors,
                  `cancel:${task.id}`,
                  async () => {
                    try {
                      await api.cancelTask(task.id)
                      detailErrors.delete(task.id)
                      onAnnounce(t('Task cancelled.'))
                    } catch (e) {
                      detailErrors.set(task.id, e?.message || 'Could not cancel task.')
                      throw e
                    }
                  },
                  { refreshDetail: true },
                ),
            },
            t('Cancel'),
          ),
        )
      }

      if (task.status === 'backlog' || task.status === 'done' || task.status === 'cancelled' || task.status === 'failed') {
        actions.appendChild(
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-quiet btn-sm btn-text-danger',
              onClick: () => {
                dialogs.openConfirmDialog({
                  title: t('Delete task'),
                  message: t('Delete task "{title}"?', { title: task.title || task.id }),
                  confirmLabel: t('Delete'),
                  danger: true,
                  onConfirm: async () => {
                    await api.deleteTask(task.id)
                    onAnnounce(t('Task deleted.'))
                    await onRefreshState()
                    onNavigate('#tasks')
                  },
                })
              },
            },
            svgIcon('trash', 13),
            t('Delete'),
          ),
        )
      }
    }

    const metaParts = [vendorLabel(activeVendor, state)]
    if (task.project) metaParts.push(task.project)
    if (task.branch) metaParts.push(task.branch)
    if (task.isolate === false) metaParts.push(t('Direct folder'))

    appendChildren(detailHeaderEl, [
      el('div', { className: 'task-detail-nav' }, backBtn, el('span', { className: 'mono muted', textContent: task.id })),
      el(
        'div',
        { className: 'task-detail-title-row' },
        el('span', { className: `vendor-dot ${vendorColorClass(activeVendor)}`, 'aria-hidden': 'true' }),
        el('h1', { className: 'view-title', textContent: task.title || task.id }),
      ),
      el('p', { className: `task-status-sentence st-${task.status}`, textContent: taskStatusSentence(task, state, state?.now) }),
      el('p', { className: 'task-detail-meta mono tabular', textContent: metaParts.join(' · ') }),
      actions.childNodes.length > 0 ? actions : null,
      actionErr ? el('div', { className: 'form-error task-action-error', role: 'alert', textContent: tError(actionErr) }) : null,
    ])

    // Open question for this task
    const openQuestion = (state?.questions || []).find((q) => q.status === 'open' && q.taskId === task.id)
    if (openQuestion) {
      detailMainEl.appendChild(
        el(
          'section',
          { className: 'task-section' },
          el('h2', { className: 'section-title', textContent: t('Open question') }),
          renderQuestionCard(openQuestion, {
            state,
            api,
            showContext: false,
            focusPrefix: 'task-q',
            onAnswered: async () => {
              onAnnounce(t('Answer sent.'))
              await onRefreshState()
              await loadDetail(task.id)
            },
          }),
        ),
      )
    }

    // Warnings
    if (Array.isArray(task.warnings) && task.warnings.length > 0) {
      detailMainEl.appendChild(
        el(
          'section',
          { className: 'task-section warnings-band', 'aria-label': t('Warnings') },
          el(
            'div',
            { className: 'rules-stamp-header' },
            el('span', { className: 'rules-stamp-title', textContent: t('Warnings') }),
            el('span', { className: 'rules-stamp-count tabular', textContent: String(task.warnings.length) }),
          ),
          el(
            'ul',
            { className: 'warnings-list' },
            ...task.warnings.map((w) =>
              el(
                'li',
                { className: 'warning-item' },
                el('span', { className: 'warning-kind', textContent: warningKindLabel(w.kind) }),
                w.file ? el('span', { className: 'warning-file mono', textContent: w.file }) : null,
                el('span', { className: 'warning-text', textContent: w.text || '' }),
                w.ruleText ? el('p', { className: 'warning-rule mono', textContent: w.ruleText }) : null,
              ),
            ),
          ),
        ),
      )
    }

    // Rules
    if (Array.isArray(task.rules) && task.rules.length > 0) {
      detailMainEl.appendChild(
        el(
          'section',
          { className: 'task-section rules-stamp', 'aria-label': t('Rules') },
          el('div', { className: 'rules-stamp-header' }, el('span', { className: 'rules-stamp-title', textContent: t('Rules') })),
          el(
            'ul',
            { className: 'rules-list' },
            ...task.rules.map((r) => el('li', { className: 'rule-item' }, el('p', { className: 'rule-text', textContent: r }))),
          ),
        ),
      )
    }

    // Prompt & result
    if (task.prompt || task.result) {
      detailMainEl.appendChild(
        el(
          'section',
          { className: 'task-section' },
          task.prompt ? el('h2', { className: 'section-title', textContent: t('Instructions') }) : null,
          task.prompt ? el('p', { className: 'task-prompt-text', textContent: task.prompt }) : null,
          task.result ? el('h3', { className: 'task-subhead', textContent: t('Result') }) : null,
          task.result ? el('p', { className: 'task-prompt-text', textContent: task.result }) : null,
        ),
      )
    }

    // Thread (messages kept persistent)
    detailThreadSection.hidden = false
    const thread = Array.isArray(task.thread) ? task.thread : []
    if (thread.length === 0) {
      detailThreadEl.appendChild(el('p', { className: 'muted', textContent: t('No messages yet.') }))
    } else {
      for (const msg of thread) {
        const sender = msg.from === 'human' ? msg.by || t('You') : msg.from === 'system' ? t('System') : vendorShort(msg.from, state)
        detailThreadEl.appendChild(
          el(
            'div',
            { className: `thread-msg thread-${msg.from === 'human' ? 'human' : msg.from === 'system' ? 'system' : 'agent'}` },
            el(
              'div',
              { className: 'thread-msg-head' },
              el('span', { className: 'thread-sender', textContent: sender }),
              msg.state === 'waiting' ? el('span', { className: 'thread-waiting', textContent: t('Waiting for step end') }) : null,
              Number.isFinite(msg.at) ? el('span', { className: 'thread-time tabular', textContent: formatDateTime(msg.at) }) : null,
            ),
            el('p', { className: 'thread-text', textContent: msg.text || '' }),
          ),
        )
      }
    }

    const canSay = writable && ['running', 'checking', 'asking', 'review', 'failed', 'queued', 'limited'].includes(task.status)
    detailSayForm.hidden = !canSay
    if (canSay) {
      const running = task.status === 'running' || task.status === 'checking'
      detailSayNowBtn.hidden = !running
      detailSayLaterBtn.textContent = running ? t('Send when this step ends') : t('Send message')
      detailSayLaterBtn.className = running ? 'btn btn-secondary btn-sm' : 'btn btn-primary btn-sm'
      const saved = sayDrafts.get(task.id)
      if (saved !== undefined && detailSayInput.value !== saved) {
        detailSayInput.value = saved
      }
    }

    // Diff section
    renderDiffSection()

    // Check run
    if (task.checkRun) {
      detailExtrasEl.appendChild(
        el(
          'section',
          { className: `task-section check-section ${task.checkRun.ok ? 'check-ok' : 'check-fail'}` },
          el(
            'div',
            { className: 'section-header' },
            el('h2', { className: 'section-title', textContent: t('Check result') }),
            el('span', {
              className: `check-badge ${task.checkRun.ok ? 'is-ok' : 'is-fail'}`,
              textContent: task.checkRun.ok
                ? t('Passed')
                : task.checkRun.code !== null && task.checkRun.code !== undefined
                  ? t('Failed (exit {code})', { code: task.checkRun.code })
                  : t('Failed'),
            }),
          ),
          task.checkRun.output ? el('pre', { className: 'check-output mono', textContent: task.checkRun.output }) : null,
        ),
      )
    }

    // Runs
    const runs = Array.isArray(task.runs) ? task.runs : []
    if (runs.length > 0) {
      detailExtrasEl.appendChild(
        el(
          'section',
          { className: 'task-section' },
          el('h2', { className: 'section-title', textContent: t('Runs') }),
          el(
            'div',
            { className: 'runs-list' },
            ...runs.map((run) => {
              const dur = run.startedAt && run.endedAt ? formatDuration(run.endedAt - run.startedAt) : ''
              return el(
                'div',
                { className: 'run-row' },
                el('span', { className: `vendor-dot ${vendorColorClass(run.vendor)}`, 'aria-hidden': 'true' }),
                el('span', { className: 'run-vendor', textContent: vendorShort(run.vendor, state) }),
                el('span', { className: 'run-kind', textContent: runKindLabel(run.kind) }),
                el('span', { className: `job-status job-status-${run.status}`, textContent: jobStatusLabel(run.status) }),
                dur ? el('span', { className: 'run-dur tabular', textContent: dur }) : null,
                run.startedAt ? el('span', { className: 'run-time tabular', textContent: formatDateTime(run.startedAt) }) : null,
                writable && run.jobId
                  ? el(
                      'button',
                      {
                        type: 'button',
                        className: 'link-btn',
                        onClick: async () => {
                          try {
                            const data = await api.getJobLog(run.jobId)
                            dialogs.openLogDialog({ title: t('Log: {id}', { id: run.jobId }), text: data?.text || '' })
                          } catch (error) {
                            onAnnounce(tError(error?.message || 'Could not load log.'))
                          }
                        },
                      },
                      t('View log'),
                    )
                  : null,
              )
            }),
          ),
        ),
      )
    }
  }

  function boardKey(nextState) {
    return JSON.stringify([
      projectFilter,
      activeMobileColumn,
      doneLimit,
      nextState?.me?.role,
      (nextState?.tasks || []).map((tk) => [
        tk.id,
        tk.status,
        tk.title,
        tk.updatedAt,
        tk.reason,
        tk.warnings?.length || 0,
        tk.changes,
        tk.status === 'running' ? Math.floor((nextState.now - (tk.startedAt || 0)) / 10000) : 0,
      ]),
      (nextState?.schedules || []).map((sc) => [sc.id, sc.title, sc.enabled, sc.nextAt, sc.lastTaskId]),
      Array.from(cardErrors.entries()),
      Array.from(scheduleErrors.entries()),
      Array.from(busyIds),
    ])
  }

  return {
    update(nextState) {
      state = nextState
      if (activeTaskId) {
        const summary = (nextState?.tasks || []).find((tk) => tk.id === activeTaskId)
        const sKey = summary ? `${summary.updatedAt}:${summary.status}:${summary.runs?.length || 0}:${summary.reason || ''}` : 'none'
        const dKey = JSON.stringify([
          sKey,
          (nextState?.questions || []).filter((q) => q.taskId === activeTaskId).map((q) => q.id),
          nextState?.me?.role,
        ])
        if (sKey !== lastSummaryKey && summary) {
          const prev = lastSummaryKey
          lastSummaryKey = sKey
          if (prev) {
            loadDetail(activeTaskId, { keepDiff: summary.status === 'running' })
          }
        }
        if (dKey !== lastDetailKey) {
          lastDetailKey = dKey
          renderDetail()
        }
      } else {
        const key = boardKey(nextState)
        if (key !== lastBoardKey) {
          lastBoardKey = key
          renderBoard()
        }
      }
    },
    openTask(id) {
      const nextId = id || null
      const changed = nextId !== activeTaskId
      activeTaskId = nextId
      if (!activeTaskId) {
        boardWrap.hidden = false
        detailWrap.hidden = true
        fullTask = null
        taskDiff = null
        lastSummaryKey = ''
        lastBoardKey = ''
        if (state) renderBoard()
        return
      }
      boardWrap.hidden = true
      detailWrap.hidden = false
      if (changed) {
        fullTask = null
        taskDiff = null
        diffError = ''
        taskError = ''
        detailComposerError.hidden = true
        detailSayInput.value = sayDrafts.get(activeTaskId) || ''
        lastSummaryKey = ''
        lastDetailKey = ''
        loadDetail(activeTaskId, { keepDiff: false })
      } else {
        renderDetail()
      }
    },
    refresh() {
      lastBoardKey = ''
      lastDetailKey = ''
      if (activeTaskId) loadDetail(activeTaskId, { keepDiff: false })
      else if (state) renderBoard()
    },
    resetLocale() {
      detailSayInput.placeholder = t('Message this agent…')
      detailSayInput.setAttribute('aria-label', t('Message this agent'))
      projectSelect.setAttribute('aria-label', t('Filter by project'))
      boardHeader.querySelector('.view-title').textContent = t('Tasks')
      boardHeader.querySelector('.view-subtitle').textContent = t('Queue, supervise, and approve agent work.')
      newScheduleBtn.replaceChildren(svgIcon('clock', 14), t('New schedule'))
      newTaskBtn.replaceChildren(svgIcon('plus', 14), t('New task'))
      detailThreadTitle.textContent = t('Conversation')
      detailChangesTitle.textContent = t('Changes')
      schedulesStrip.setAttribute('aria-label', t('Schedules'))
      mobileSegBar.setAttribute('aria-label', t('Task columns'))
      detailSayNowBtn.replaceChildren(svgIcon('send', 14), t('Interrupt and send now'))
      lastBoardKey = ''
      lastDetailKey = ''
      if (activeTaskId) renderDetail()
      else if (state) renderBoard()
    },
  }
}
