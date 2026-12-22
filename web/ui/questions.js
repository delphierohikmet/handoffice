import { t, tError, formatRelative } from './i18n.js'
import { el, svgIcon, vendorLabel, vendorColorClass, canWrite } from './dom.js'

const drafts = new Map()
const pendingIds = new Set()
const cardErrors = new Map()

export function renderQuestionCard(question, { state, api, onAnswered, onOpenTask, showContext = true, focusPrefix = 'q' }) {
  const errorText = cardErrors.get(question.id) || ''
  const busy = pendingIds.has(question.id)
  const writable = canWrite(state)
  const options = Array.isArray(question.options) ? question.options.filter((o) => typeof o === 'string' && o.trim()) : []

  const errorBox = el('div', {
    className: 'form-error',
    role: 'alert',
    hidden: !errorText,
    textContent: errorText ? tError(errorText) : '',
  })

  const metaItems = []
  metaItems.push(
    el(
      'span',
      { className: `question-vendor ${vendorColorClass(question.vendor)}` },
      el('span', { className: `vendor-dot ${vendorColorClass(question.vendor)}`, 'aria-hidden': 'true' }),
      el('span', { textContent: vendorLabel(question.vendor, state) }),
    ),
  )
  if (showContext && question.project) {
    metaItems.push(el('span', { className: 'question-project', textContent: question.project }))
  }
  if (Number.isFinite(question.createdAt)) {
    metaItems.push(el('span', { className: 'question-time tabular', textContent: formatRelative(question.createdAt, state?.now) }))
  }

  const head = el(
    'div',
    { className: 'question-head' },
    el('div', { className: 'question-meta' }, metaItems),
    showContext && question.taskId && onOpenTask
      ? el(
          'button',
          {
            type: 'button',
            className: 'link-btn mono',
            onClick: () => onOpenTask(question.taskId),
          },
          t('Open task'),
        )
      : null,
  )

  const body = el('p', { className: 'question-text', textContent: question.text || '' })

  async function submitAnswer(text) {
    const clean = String(text || '').trim()
    if (!clean || pendingIds.has(question.id)) return
    pendingIds.add(question.id)
    cardErrors.delete(question.id)
    errorBox.hidden = true
    errorBox.textContent = ''
    setDisabled(true)
    try {
      await api.answerQuestion(question.id, { text: clean })
      drafts.delete(question.id)
      pendingIds.delete(question.id)
      if (typeof onAnswered === 'function') await onAnswered(question, clean)
    } catch (error) {
      pendingIds.delete(question.id)
      const msg = error?.message || 'Could not send answer.'
      cardErrors.set(question.id, msg)
      errorBox.textContent = tError(msg)
      errorBox.hidden = false
      setDisabled(false)
    }
  }

  const controls = []

  const optionBtns = options.map((opt, idx) => {
    const btn = el(
      'button',
      {
        type: 'button',
        className: 'btn btn-secondary btn-sm question-opt-btn',
        dataset: { focusKey: `${focusPrefix}:${question.id}:opt:${idx}` },
        disabled: busy,
        textContent: opt,
        onClick: () => submitAnswer(opt),
      },
    )
    controls.push(btn)
    return btn
  })

  let form = null
  if (writable) {
    const input = el('input', {
      type: 'text',
      className: 'field-input question-input',
      placeholder: options.length > 0 ? t('Or type your own answer…') : t('Type your answer…'),
      'aria-label': t('Answer'),
      dataset: { focusKey: `${focusPrefix}:${question.id}:input` },
      value: drafts.get(question.id) || '',
      disabled: busy,
      onInput: () => {
        drafts.set(question.id, input.value)
      },
    })
    const sendBtn = el(
      'button',
      {
        type: 'submit',
        className: 'btn btn-primary btn-sm',
        dataset: { focusKey: `${focusPrefix}:${question.id}:send` },
        disabled: busy,
      },
      svgIcon('send', 14),
      busy ? t('Sending…') : t('Send answer'),
    )
    controls.push(input, sendBtn)

    form = el(
      'form',
      {
        className: 'question-reply-form',
        onSubmit: (event) => {
          event.preventDefault()
          const val = input.value.trim()
          if (!val) {
            input.focus()
            return
          }
          submitAnswer(val)
        },
      },
      input,
      sendBtn,
    )
  }

  function setDisabled(flag) {
    for (const c of controls) c.disabled = flag
  }

  return el(
    'article',
    { className: 'question-card', dataset: { questionId: question.id } },
    head,
    body,
    errorBox,
    writable
      ? el(
          'div',
          { className: 'question-actions' },
          optionBtns.length > 0 ? el('div', { className: 'question-options' }, optionBtns) : null,
          form,
        )
      : el('p', { className: 'question-readonly-note', textContent: t('Waiting for an answer.') }),
  )
}
