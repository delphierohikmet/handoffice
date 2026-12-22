import { t, tn, tError, formatRelative } from './i18n.js'
import { el, clear, svgIcon, vendorLabel, vendorColorClass, canWrite, withPreservedState } from './dom.js'
import { renderQuestionCard } from './questions.js'

/**
 * Collects everything waiting for the person without double-counting tasks that
 * already have an open question attached.
 */
export function collectNeedsYou(state) {
  const questions = Array.isArray(state?.questions) ? state.questions.filter((q) => q && q.status === 'open') : []
  const questionTaskIds = new Set(questions.map((q) => q.taskId).filter(Boolean))
  const tasks = Array.isArray(state?.tasks) ? state.tasks : []

  const askingTasks = tasks.filter((task) => task && task.status === 'asking' && !questionTaskIds.has(task.id))
  const reviewTasks = tasks.filter((task) => task && task.status === 'review')
  const failedTasks = tasks.filter((task) => task && task.status === 'failed')

  return {
    questions,
    askingTasks,
    reviewTasks,
    failedTasks,
    total: questions.length + askingTasks.length + reviewTasks.length + failedTasks.length,
  }
}

export function createNeedsYouPanel({ api, onNavigate, onAnnounce, onRefreshState }) {
  let dialog = null
  let content = null
  let currentState = null
  let lastKey = ''
  let previousFocus = null
  const busyRetry = new Set()
  const itemErrors = new Map()

  function close() {
    if (!dialog) return
    if (dialog.open) {
      dialog.close()
    } else {
      cleanup()
    }
  }

  function cleanup() {
    if (dialog) {
      dialog.remove()
      dialog = null
      content = null
    }
    if (previousFocus && previousFocus.isConnected) {
      previousFocus.focus({ preventScroll: true })
    }
    previousFocus = null
  }

  function buildTaskRow(task, kind) {
    const writable = canWrite(currentState)
    const err = itemErrors.get(task.id)
    const isBusy = busyRetry.has(task.id)

    const actions = el(
      'div',
      { className: 'needs-item-actions' },
      el(
        'button',
        {
          type: 'button',
          className: kind === 'review' ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm',
          onClick: () => {
            close()
            onNavigate(`#tasks/${encodeURIComponent(task.id)}`)
          },
        },
        kind === 'review' ? t('Open review') : t('Open'),
      ),
      kind === 'failed' && writable
        ? el(
            'button',
            {
              type: 'button',
              className: 'btn btn-quiet btn-sm',
              disabled: isBusy,
              onClick: async () => {
                if (busyRetry.has(task.id)) return
                busyRetry.add(task.id)
                itemErrors.delete(task.id)
                lastKey = ''
                render(true)
                try {
                  await api.retryTask(task.id)
                  onAnnounce?.(t('Task queued to retry.'))
                  await onRefreshState?.()
                } catch (error) {
                  itemErrors.set(task.id, error?.message || 'Could not retry task.')
                } finally {
                  busyRetry.delete(task.id)
                  lastKey = ''
                  render(true)
                }
              },
            },
            isBusy ? t('Retrying…') : t('Retry'),
          )
        : null,
    )

    const metaParts = [vendorLabel(task.activeVendor || task.vendor, currentState)]
    if (task.project) metaParts.push(task.project)
    if (Number.isFinite(task.updatedAt)) metaParts.push(formatRelative(task.updatedAt, currentState?.now))

    return el(
      'div',
      { className: `needs-item needs-${kind}` },
      el(
        'div',
        { className: 'needs-item-main' },
        el(
          'div',
          { className: 'needs-item-title-row' },
          el('span', { className: `vendor-dot ${vendorColorClass(task.activeVendor || task.vendor)}`, 'aria-hidden': 'true' }),
          el('span', { className: 'needs-item-title', textContent: task.title || task.id }),
        ),
        el('div', { className: 'needs-item-meta tabular', textContent: metaParts.join(' · ') }),
        task.reason ? el('p', { className: 'needs-item-reason', textContent: task.reason }) : null,
        err ? el('div', { className: 'form-error', role: 'alert', textContent: tError(err) }) : null,
      ),
      actions,
    )
  }

  function stateKey(state) {
    const { questions, askingTasks, reviewTasks, failedTasks } = collectNeedsYou(state)
    return JSON.stringify([
      state?.me?.role,
      questions.map((q) => [q.id, q.text, q.options, q.createdAt]),
      askingTasks.map((x) => [x.id, x.title, x.updatedAt, x.reason]),
      reviewTasks.map((x) => [x.id, x.title, x.updatedAt, x.warnings?.length || 0, x.changes]),
      failedTasks.map((x) => [x.id, x.title, x.updatedAt, x.reason]),
      Array.from(busyRetry),
      Array.from(itemErrors.entries()),
    ])
  }

  function render(force = false) {
    if (!dialog || !content) return
    const key = stateKey(currentState)
    if (!force && key === lastKey) return
    lastKey = key

    const data = collectNeedsYou(currentState)

    withPreservedState([content], content, () => {
      clear(content)

      if (data.total === 0) {
        content.appendChild(
          el(
            'div',
            { className: 'needs-empty' },
            el('p', { className: 'empty-title', textContent: t('Nothing needs you right now') }),
            el('p', {
              className: 'empty-text',
              textContent: t('Open questions, tasks waiting for review, and failed tasks will appear here.'),
            }),
          ),
        )
        return
      }

      if (data.questions.length > 0 || data.askingTasks.length > 0) {
        const list = el('div', { className: 'needs-group-list' })
        for (const q of data.questions) {
          list.appendChild(
            renderQuestionCard(q, {
              state: currentState,
              api,
              focusPrefix: 'needs',
              onAnswered: async () => {
                onAnnounce?.(t('Answer sent.'))
                await onRefreshState?.()
              },
              onOpenTask: (taskId) => {
                close()
                onNavigate(`#tasks/${encodeURIComponent(taskId)}`)
              },
            }),
          )
        }
        for (const task of data.askingTasks) {
          list.appendChild(buildTaskRow(task, 'asking'))
        }
        content.appendChild(
          el(
            'section',
            { className: 'needs-group' },
            el(
              'h3',
              {
                className: 'needs-group-title',
                textContent: tn('{n} question waiting', '{n} questions waiting', data.questions.length + data.askingTasks.length),
              },
            ),
            list,
          ),
        )
      }

      if (data.reviewTasks.length > 0) {
        content.appendChild(
          el(
            'section',
            { className: 'needs-group' },
            el('h3', { className: 'needs-group-title', textContent: tn('{n} task in review', '{n} tasks in review', data.reviewTasks.length) }),
            el('div', { className: 'needs-group-list' }, ...data.reviewTasks.map((task) => buildTaskRow(task, 'review'))),
          ),
        )
      }

      if (data.failedTasks.length > 0) {
        content.appendChild(
          el(
            'section',
            { className: 'needs-group' },
            el('h3', { className: 'needs-group-title', textContent: tn('{n} failed task', '{n} failed tasks', data.failedTasks.length) }),
            el('div', { className: 'needs-group-list' }, ...data.failedTasks.map((task) => buildTaskRow(task, 'failed'))),
          ),
        )
      }
    })
  }

  return {
    open(state) {
      currentState = state
      if (dialog) {
        render(true)
        return
      }
      previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
      content = el('div', { className: 'dialog-body needs-body' })
      const closeBtn = el(
        'button',
        {
          type: 'button',
          className: 'btn btn-icon-only btn-quiet dialog-close',
          'aria-label': t('Close dialog'),
          onClick: close,
        },
        svgIcon('x', 18),
      )

      dialog = el(
        'dialog',
        {
          className: 'modal-dialog modal-wide needs-dialog',
          'aria-labelledby': 'needs-dialog-title',
        },
        el(
          'div',
          { className: 'dialog-surface' },
          el(
            'div',
            { className: 'dialog-header' },
            el(
              'div',
              { className: 'dialog-heading' },
              el('h2', { id: 'needs-dialog-title', className: 'dialog-title', textContent: t('Needs you') }),
              el('p', { className: 'dialog-subtitle', textContent: t('Questions, reviews, and failed tasks waiting for a decision.') }),
            ),
            closeBtn,
          ),
          content,
        ),
      )

      dialog.addEventListener('close', cleanup)
      dialog.addEventListener('cancel', (event) => {
        event.preventDefault()
        close()
      })
      dialog.addEventListener('click', (event) => {
        if (event.target === dialog) close()
      })

      const root = document.getElementById('dialog-root') || document.body
      root.appendChild(dialog)
      lastKey = ''
      render(true)
      if (typeof dialog.showModal === 'function') dialog.showModal()
      else dialog.setAttribute('open', '')
      closeBtn.focus()
    },
    update(state) {
      currentState = state
      if (dialog) render(false)
    },
    isOpen() {
      return Boolean(dialog && dialog.open)
    },
    close,
  }
}
