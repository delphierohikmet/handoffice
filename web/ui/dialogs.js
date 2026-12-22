import { qr } from './qr.js'
import { el, clear, svgIcon, copyText, vendorLabel } from './dom.js'

let dialogRoot = null
let dialogCounter = 0

function getDialogRoot() {
  if (!dialogRoot) {
    dialogRoot = document.getElementById('dialog-root') || document.body
  }
  return dialogRoot
}

function nextDialogId(prefix) {
  dialogCounter += 1
  return `${prefix}-${dialogCounter}`
}

export function openDialog({ title, subtitle = '', body, footer = null, className = '', onClose = null }) {
  const root = getDialogRoot()
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const titleId = nextDialogId('dialog-title')

  let closed = false
  let dialog

  function finish() {
    if (closed) return
    closed = true
    dialog.remove()
    if (previousFocus && previousFocus.isConnected) {
      previousFocus.focus({ preventScroll: true })
    }
    if (typeof onClose === 'function') onClose()
  }

  function close() {
    if (closed) return
    if (dialog.open) {
      dialog.close()
    } else {
      finish()
    }
  }

  const closeBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-icon-only btn-quiet dialog-close',
      'aria-label': 'Close dialog',
      onClick: close,
    },
    svgIcon('x', 18),
  )

  const header = el(
    'div',
    { className: 'dialog-header' },
    el(
      'div',
      { className: 'dialog-heading' },
      el('h2', { id: titleId, className: 'dialog-title', textContent: title }),
      subtitle ? el('p', { className: 'dialog-subtitle', textContent: subtitle }) : null,
    ),
    closeBtn,
  )

  const bodyWrap = el('div', { className: 'dialog-body' }, body)
  const footerWrap = footer ? el('div', { className: 'dialog-footer' }, footer) : null

  dialog = el(
    'dialog',
    {
      className: className ? `modal-dialog ${className}` : 'modal-dialog',
      'aria-labelledby': titleId,
    },
    el('div', { className: 'dialog-surface' }, header, bodyWrap, footerWrap),
  )

  dialog.addEventListener('close', finish)
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault()
    close()
  })
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) {
      close()
    }
  })

  root.appendChild(dialog)
  if (typeof dialog.showModal === 'function') {
    dialog.showModal()
  } else {
    dialog.setAttribute('open', '')
  }

  return { dialog, close }
}

function makeErrorBox() {
  const box = el('div', {
    className: 'form-error',
    role: 'alert',
    hidden: true,
  })
  return {
    node: box,
    show(message) {
      box.textContent = String(message || 'Something went wrong.')
      box.hidden = false
    },
    clear() {
      box.textContent = ''
      box.hidden = true
    },
  }
}

function splitLines(value) {
  return String(value || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
}

export function openHandoffFormDialog({ state, defaults = {}, onSubmit }) {
  const parentHandoff = defaults.parentHandoff || null
  const folders = Array.isArray(state?.folders) ? state.folders : []
  const inheritedRules = parentHandoff && Array.isArray(parentHandoff.rules) ? parentHandoff.rules.filter((rule) => !rule.released) : []

  const errorBox = makeErrorBox()
  const titleId = nextDialogId('hf-title')
  const toId = nextDialogId('hf-to')
  const folderPickId = nextDialogId('hf-folder-pick')
  const cwdId = nextDialogId('hf-cwd')
  const doneId = nextDialogId('hf-done')
  const nextId = nextDialogId('hf-next')
  const decisionsId = nextDialogId('hf-decisions')
  const filesId = nextDialogId('hf-files')

  const titleInput = el('input', {
    id: titleId,
    type: 'text',
    className: 'field-input',
    placeholder: 'Short task title',
    required: true,
    value: defaults.title || '',
  })

  const toOptions = [
    ['codex', vendorLabel('codex')],
    ['claude', vendorLabel('claude')],
    ['antigravity', vendorLabel('antigravity')],
    ['gemini', vendorLabel('gemini')],
    ['opencode', vendorLabel('opencode')],
    ['any', vendorLabel('any')],
  ]
  const initialTo = defaults.to || 'codex'
  const toSelect = el(
    'select',
    { id: toId, className: 'field-select' },
    ...toOptions.map(([val, label]) => el('option', { value: val, textContent: label, selected: val === initialTo })),
  )

  const initialCwd = defaults.cwd || (folders[0] ? folders[0].path : '')
  const cwdInput = el('input', {
    id: cwdId,
    type: 'text',
    className: 'field-input mono',
    placeholder: 'Absolute folder path',
    required: true,
    value: initialCwd,
  })

  let folderSelect = null
  if (folders.length > 0) {
    const hasMatch = folders.some((f) => f.path === initialCwd)
    folderSelect = el(
      'select',
      {
        id: folderPickId,
        className: 'field-select',
        onChange: () => {
          if (folderSelect.value) {
            cwdInput.value = folderSelect.value
          }
        },
      },
      el('option', { value: '', textContent: 'Choose a detected folder…', selected: !hasMatch }),
      ...folders.map((folder) =>
        el('option', {
          value: folder.path,
          textContent: folder.name ? `${folder.name} (${folder.path})` : folder.path,
          selected: folder.path === initialCwd,
        }),
      ),
    )
  }

  const doneInput = el('textarea', {
    id: doneId,
    className: 'field-textarea',
    rows: 3,
    placeholder: 'What has already been completed',
    value: defaults.done || '',
  })

  const nextInput = el('textarea', {
    id: nextId,
    className: 'field-textarea',
    rows: 3,
    placeholder: 'What the next agent should do',
    value: defaults.next || '',
  })

  const decisionsInput = el('textarea', {
    id: decisionsId,
    className: 'field-textarea',
    rows: 2,
    placeholder: 'One decision per line',
    value: Array.isArray(defaults.decisions) ? defaults.decisions.join('\n') : '',
  })

  const filesInput = el('textarea', {
    id: filesId,
    className: 'field-textarea mono',
    rows: 2,
    placeholder: 'One file path per line',
    value: Array.isArray(defaults.files) ? defaults.files.join('\n') : '',
  })

  // Dynamic rule rows
  const rulesListEl = el('div', { className: 'rule-inputs' })
  const ruleInputs = []

  function addRuleRow(initialValue = '') {
    const input = el('input', {
      type: 'text',
      className: 'field-input',
      placeholder: 'Rule that must stay word for word',
      value: initialValue,
      'aria-label': `New rule ${ruleInputs.length + 1}`,
    })
    const entry = { input, row: null }
    const removeBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn btn-quiet btn-icon-only',
        'aria-label': 'Remove rule row',
        onClick: () => {
          const idx = ruleInputs.indexOf(entry)
          if (idx !== -1) ruleInputs.splice(idx, 1)
          entry.row.remove()
          if (ruleInputs.length === 0) addRuleRow('')
        },
      },
      svgIcon('x', 16),
    )

    entry.row = el('div', { className: 'rule-input-row' }, input, removeBtn)
    ruleInputs.push(entry)
    rulesListEl.appendChild(entry.row)
    return input
  }

  addRuleRow('')

  const addRuleBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-quiet btn-sm',
      onClick: () => {
        const nextRule = addRuleRow('')
        nextRule.focus()
      },
    },
    svgIcon('plus', 14),
    'Add another rule',
  )

  let inheritedBlock = null
  if (inheritedRules.length > 0) {
    inheritedBlock = el(
      'div',
      { className: 'rules-stamp' },
      el(
        'div',
        { className: 'rules-stamp-header' },
        el('span', { className: 'rules-stamp-title', textContent: `Rules carried from ${parentHandoff.id}` }),
        el('span', { className: 'rules-stamp-count tabular', textContent: `${inheritedRules.length} locked` }),
      ),
      el(
        'ul',
        { className: 'rules-stamp-preview' },
        ...inheritedRules.map((rule) =>
          el('li', { className: 'rules-preview-item' }, el('span', { className: 'rule-text', textContent: rule.text })),
        ),
      ),
      el('p', {
        className: 'rules-stamp-note',
        textContent: 'These rules copy automatically word for word into the new handoff.',
      }),
    )
  }

  const formId = nextDialogId('hf-form')
  const submitBtn = el(
    'button',
    {
      type: 'submit',
      form: formId,
      className: 'btn btn-handoff',
    },
    parentHandoff ? 'Create follow-up handoff' : 'Create handoff',
  )

  const cancelBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-quiet',
      onClick: () => handle.close(),
    },
    'Cancel',
  )

  const form = el(
    'form',
    { id: formId, className: 'stack-form', noValidate: true },
    errorBox.node,
    defaults.fromNote ? el('p', { className: 'dialog-note', textContent: defaults.fromNote }) : null,
    inheritedBlock,
    el('div', { className: 'field' }, el('label', { className: 'field-label', htmlFor: titleId, textContent: 'Title' }), titleInput),
    el(
      'div',
      { className: 'field-row' },
      el('div', { className: 'field' }, el('label', { className: 'field-label', htmlFor: toId, textContent: 'Hand to' }), toSelect),
      folderSelect
        ? el(
            'div',
            { className: 'field' },
            el('label', { className: 'field-label', htmlFor: folderPickId, textContent: 'Known folder' }),
            folderSelect,
          )
        : null,
    ),
    el(
      'div',
      { className: 'field' },
      el('label', { className: 'field-label', htmlFor: cwdId, textContent: 'Working folder path' }),
      cwdInput,
    ),
    el('div', { className: 'field' }, el('label', { className: 'field-label', htmlFor: doneId, textContent: 'What is done' }), doneInput),
    el('div', { className: 'field' }, el('label', { className: 'field-label', htmlFor: nextId, textContent: 'What is next' }), nextInput),
    el(
      'div',
      { className: 'field-row' },
      el(
        'div',
        { className: 'field' },
        el('label', { className: 'field-label', htmlFor: decisionsId, textContent: 'Decisions (one per line)' }),
        decisionsInput,
      ),
      el(
        'div',
        { className: 'field' },
        el('label', { className: 'field-label', htmlFor: filesId, textContent: 'Files (one per line)' }),
        filesInput,
      ),
    ),
    el(
      'div',
      { className: 'field' },
      el('span', { className: 'field-label', textContent: parentHandoff ? 'New rules to append' : 'Rules' }),
      el('p', {
        className: 'field-help',
        textContent: 'Rules travel verbatim through every later handoff. Only a human can release them.',
      }),
      rulesListEl,
      el('div', { className: 'rule-inputs-actions' }, addRuleBtn),
    ),
  )

  let submitting = false
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    if (submitting) return
    errorBox.clear()

    const title = titleInput.value.trim()
    const cwd = cwdInput.value.trim()
    if (!title) {
      errorBox.show('Enter a short title for this handoff.')
      titleInput.focus()
      return
    }
    if (!cwd) {
      errorBox.show('Enter a working folder path.')
      cwdInput.focus()
      return
    }

    const rules = ruleInputs.map((r) => r.input.value.trim()).filter(Boolean)
    const payload = {
      title,
      to: toSelect.value,
      cwd,
      done: doneInput.value.trim(),
      next: nextInput.value.trim(),
      decisions: splitLines(decisionsInput.value),
      files: splitLines(filesInput.value),
      rules,
    }
    if (parentHandoff) {
      payload.parentId = parentHandoff.id
    }

    submitting = true
    submitBtn.disabled = true
    const originalLabel = submitBtn.textContent
    submitBtn.textContent = 'Saving…'
    try {
      await onSubmit(payload)
      handle.close()
    } catch (error) {
      errorBox.show(error?.message || 'Could not create handoff.')
    } finally {
      submitting = false
      submitBtn.disabled = false
      submitBtn.textContent = originalLabel
    }
  })

  const handle = openDialog({
    title: parentHandoff ? 'Hand on this work' : 'New handoff',
    subtitle: parentHandoff ? `Continues chain from ${parentHandoff.title}` : 'Pass context and locked rules to the next agent.',
    body: form,
    footer: [cancelBtn, submitBtn],
    className: 'modal-wide',
  })

  titleInput.focus()
  return handle
}

export function openReleaseRuleDialog({ handoff, rule, onSubmit }) {
  const errorBox = makeErrorBox()
  const reasonId = nextDialogId('rel-reason')
  const formId = nextDialogId('rel-form')

  const reasonInput = el('input', {
    id: reasonId,
    type: 'text',
    className: 'field-input',
    placeholder: 'Why this rule is no longer needed',
    required: true,
  })

  const submitBtn = el(
    'button',
    {
      type: 'submit',
      form: formId,
      className: 'btn btn-danger',
    },
    'Release rule',
  )

  const cancelBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-quiet',
      onClick: () => handle.close(),
    },
    'Cancel',
  )

  const form = el(
    'form',
    { id: formId, className: 'stack-form', noValidate: true },
    errorBox.node,
    el(
      'div',
      { className: 'rules-stamp' },
      el(
        'div',
        { className: 'rules-stamp-header' },
        el('span', { className: 'rules-stamp-title', textContent: 'Rule to release' }),
        el('span', { className: 'rules-stamp-count mono', textContent: rule.id }),
      ),
      el('p', { className: 'rule-text rule-text-standalone', textContent: rule.text }),
    ),
    el('p', {
      className: 'dialog-note',
      textContent: `Releasing this rule records your reason on ${handoff.id} and any open or accepted follow-up handoffs. The rule stops travelling to future handoffs.`,
    }),
    el(
      'div',
      { className: 'field' },
      el('label', { className: 'field-label', htmlFor: reasonId, textContent: 'Reason (required)' }),
      reasonInput,
    ),
  )

  let submitting = false
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    if (submitting) return
    errorBox.clear()

    const reason = reasonInput.value.trim()
    if (!reason) {
      errorBox.show('Give a reason for releasing this rule.')
      reasonInput.focus()
      return
    }

    submitting = true
    submitBtn.disabled = true
    submitBtn.textContent = 'Releasing…'
    try {
      await onSubmit(reason)
      handle.close()
    } catch (error) {
      errorBox.show(error?.message || 'Could not release rule.')
    } finally {
      submitting = false
      submitBtn.disabled = false
      submitBtn.textContent = 'Release rule'
    }
  })

  const handle = openDialog({
    title: 'Release rule',
    subtitle: 'Only a human can lift a locked rule.',
    body: form,
    footer: [cancelBtn, submitBtn],
  })

  reasonInput.focus()
  return handle
}

export function openTextActionDialog({
  title,
  subtitle = '',
  description = '',
  label,
  placeholder = '',
  submitLabel = 'Save',
  required = false,
  multiline = true,
  danger = false,
  onSubmit,
}) {
  const errorBox = makeErrorBox()
  const fieldId = nextDialogId('ta-field')
  const formId = nextDialogId('ta-form')

  const input = multiline
    ? el('textarea', {
        id: fieldId,
        className: 'field-textarea',
        rows: 4,
        placeholder,
        required,
      })
    : el('input', {
        id: fieldId,
        type: 'text',
        className: 'field-input',
        placeholder,
        required,
      })

  const submitBtn = el(
    'button',
    {
      type: 'submit',
      form: formId,
      className: danger ? 'btn btn-danger' : 'btn btn-primary',
    },
    submitLabel,
  )

  const cancelBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-quiet',
      onClick: () => handle.close(),
    },
    'Cancel',
  )

  const form = el(
    'form',
    { id: formId, className: 'stack-form', noValidate: true },
    errorBox.node,
    description ? el('p', { className: 'dialog-note', textContent: description }) : null,
    el('div', { className: 'field' }, el('label', { className: 'field-label', htmlFor: fieldId, textContent: label }), input),
  )

  let submitting = false
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    if (submitting) return
    errorBox.clear()

    const value = input.value.trim()
    if (required && !value) {
      errorBox.show(`${label} is required.`)
      input.focus()
      return
    }

    submitting = true
    submitBtn.disabled = true
    submitBtn.textContent = 'Saving…'
    try {
      await onSubmit(value)
      handle.close()
    } catch (error) {
      errorBox.show(error?.message || 'Action failed.')
    } finally {
      submitting = false
      submitBtn.disabled = false
      submitBtn.textContent = submitLabel
    }
  })

  const handle = openDialog({
    title,
    subtitle,
    body: form,
    footer: [cancelBtn, submitBtn],
  })

  input.focus()
  return handle
}

export function openConfirmDialog({ title, message, confirmLabel = 'Confirm', danger = false, onConfirm }) {
  const errorBox = makeErrorBox()
  const confirmBtn = el(
    'button',
    {
      type: 'button',
      className: danger ? 'btn btn-danger' : 'btn btn-primary',
    },
    confirmLabel,
  )
  const cancelBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-quiet',
      onClick: () => handle.close(),
    },
    'Cancel',
  )

  let pending = false
  confirmBtn.addEventListener('click', async () => {
    if (pending) return
    errorBox.clear()
    pending = true
    confirmBtn.disabled = true
    try {
      await onConfirm()
      handle.close()
    } catch (error) {
      errorBox.show(error?.message || 'Action failed.')
    } finally {
      pending = false
      confirmBtn.disabled = false
    }
  })

  const body = el('div', { className: 'stack-form' }, errorBox.node, el('p', { className: 'dialog-note', textContent: message }))

  const handle = openDialog({
    title,
    body,
    footer: [cancelBtn, confirmBtn],
  })
  return handle
}

function pairCode(url) {
  const rows = qr(url)
  if (!rows) return null
  const cell = 6,
    quiet = 4,
    size = (rows.length + quiet * 2) * cell
  const canvas = el('canvas', {
    className: 'pair-code',
    width: size,
    height: size,
    role: 'img',
    'aria-label': 'QR code with the pairing link',
  })
  const c = canvas.getContext('2d')
  c.fillStyle = '#ffffff'
  c.fillRect(0, 0, size, size)
  c.fillStyle = '#000000'
  rows.forEach((row, y) => row.forEach((on, x) => on && c.fillRect((x + quiet) * cell, (y + quiet) * cell, cell, cell)))
  return canvas
}

export function openPairDialog({ getPairInfo, onAnnounce }) {
  const content = el(
    'div',
    { className: 'stack-form' },
    el('p', { className: 'dialog-note', textContent: 'Checking local pairing status…' }),
  )
  const closeBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-quiet',
      onClick: () => handle.close(),
    },
    'Close',
  )

  const handle = openDialog({
    title: 'Pair phone',
    subtitle: 'Open this office from your phone on the same local network.',
    body: content,
    footer: [closeBtn],
  })

  getPairInfo()
    .then((data) => {
      if (!content.isConnected) return
      clear(content)
      if (data && typeof data.url === 'string' && data.url) {
        const copyBtn = el(
          'button',
          {
            type: 'button',
            className: 'btn btn-primary',
            onClick: async () => {
              const ok = await copyText(data.url)
              if (ok) {
                copyBtn.textContent = 'Copied'
                onAnnounce?.('Pairing link copied.')
                window.setTimeout(() => {
                  if (copyBtn.isConnected) copyBtn.textContent = 'Copy link'
                }, 1600)
              } else {
                onAnnounce?.('Could not copy automatically. Select the link manually.')
              }
            },
          },
          'Copy link',
        )

        content.append(
          pairCode(data.url),
          el('p', {
            className: 'dialog-note',
            textContent: 'Scan this with your phone on the same Wi-Fi, or open the link. It works like a password, so do not share it.',
          }),
          el('div', { className: 'pair-url-box mono', textContent: data.url }),
          el('div', { className: 'inline-actions' }, copyBtn),
        )
      } else {
        content.append(
          el('p', {
            className: 'dialog-note',
            textContent: 'Handoffice is only open to this computer right now.',
          }),
          el('p', {
            className: 'dialog-note',
            textContent: 'To use it from your phone, start it like this:',
          }),
          el('pre', { className: 'md-code' }, el('code', { textContent: 'npx handoffice --lan' })),
        )
      }
    })
    .catch((error) => {
      if (!content.isConnected) return
      clear(content)
      content.append(
        el('div', { className: 'form-error', role: 'alert', textContent: error?.message || 'Could not load pairing details.' }),
      )
    })

  return handle
}

export function openBriefDialog({ title, text, onCopy }) {
  const copyBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-primary',
      onClick: async () => {
        const ok = await onCopy()
        if (ok && copyBtn.isConnected) {
          copyBtn.textContent = 'Copied'
          window.setTimeout(() => {
            if (copyBtn.isConnected) copyBtn.textContent = 'Copy brief'
          }, 1600)
        }
      },
    },
    'Copy brief',
  )

  const closeBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-quiet',
      onClick: () => handle.close(),
    },
    'Close',
  )

  const body = el('pre', { className: 'brief-pre mono', textContent: text })
  const handle = openDialog({
    title: `Brief: ${title}`,
    subtitle: 'Ready to paste into any agent.',
    body,
    footer: [closeBtn, copyBtn],
    className: 'modal-wide',
  })
  return handle
}
