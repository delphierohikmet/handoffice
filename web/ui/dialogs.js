import { qr } from './qr.js'
import { t, tError } from './i18n.js'
import { appendChildren, el, clear, svgIcon, copyText, vendorLabel, listAllVendors, isOwner } from './dom.js'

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
      'aria-label': t('Close dialog'),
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
      box.textContent = tError(message || 'Something went wrong.')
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

function buildRuleInputs(initialRules = []) {
  const listEl = el('div', { className: 'rule-inputs' })
  const entries = []

  function addRow(initialValue = '') {
    const input = el('input', {
      type: 'text',
      className: 'field-input',
      placeholder: t('Rule that must stay word for word'),
      value: initialValue,
      'aria-label': t('New rule {n}', { n: entries.length + 1 }),
    })
    const entry = { input, row: null }
    const removeBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn btn-quiet btn-icon-only',
        'aria-label': t('Remove rule row'),
        onClick: () => {
          const idx = entries.indexOf(entry)
          if (idx !== -1) entries.splice(idx, 1)
          entry.row.remove()
          if (entries.length === 0) addRow('')
        },
      },
      svgIcon('x', 16),
    )
    entry.row = el('div', { className: 'rule-input-row' }, input, removeBtn)
    entries.push(entry)
    listEl.appendChild(entry.row)
    return input
  }

  if (Array.isArray(initialRules) && initialRules.length > 0) {
    for (const r of initialRules) addRow(r)
  } else {
    addRow('')
  }

  const addBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-quiet btn-sm',
      onClick: () => addRow('').focus(),
    },
    svgIcon('plus', 14),
    t('Add another rule'),
  )

  return {
    listEl,
    addBtn,
    values: () => entries.map((e) => e.input.value.trim()).filter(Boolean),
  }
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
    placeholder: t('Short task title'),
    required: true,
    value: defaults.title || '',
  })

  const vendorIds = [...listAllVendors(state), 'any']
  const initialTo = defaults.to || 'codex'
  const toSelect = el(
    'select',
    { id: toId, className: 'field-select' },
    ...vendorIds.map((val) => el('option', { value: val, textContent: vendorLabel(val, state), selected: val === initialTo })),
  )

  const initialCwd = defaults.cwd || (folders[0] ? folders[0].path : '')
  const cwdInput = el('input', {
    id: cwdId,
    type: 'text',
    className: 'field-input mono',
    placeholder: t('Absolute folder path'),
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
      el('option', { value: '', textContent: t('Choose a detected folder…'), selected: !hasMatch }),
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
    placeholder: t('What has already been completed'),
    value: defaults.done || '',
  })

  const nextInput = el('textarea', {
    id: nextId,
    className: 'field-textarea',
    rows: 3,
    placeholder: t('What the next agent should do'),
    value: defaults.next || '',
  })

  const decisionsInput = el('textarea', {
    id: decisionsId,
    className: 'field-textarea',
    rows: 2,
    placeholder: t('One decision per line'),
    value: Array.isArray(defaults.decisions) ? defaults.decisions.join('\n') : '',
  })

  const filesInput = el('textarea', {
    id: filesId,
    className: 'field-textarea mono',
    rows: 2,
    placeholder: t('One file path per line'),
    value: Array.isArray(defaults.files) ? defaults.files.join('\n') : '',
  })

  const rulesControl = buildRuleInputs()

  let inheritedBlock = null
  if (inheritedRules.length > 0) {
    inheritedBlock = el(
      'div',
      { className: 'rules-stamp' },
      el(
        'div',
        { className: 'rules-stamp-header' },
        el('span', { className: 'rules-stamp-title', textContent: t('Rules carried from {id}', { id: parentHandoff.id }) }),
        el('span', { className: 'rules-stamp-count tabular', textContent: t('{n} locked', { n: inheritedRules.length }) }),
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
        textContent: t('These rules copy automatically word for word into the new handoff.'),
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
    parentHandoff ? t('Create follow-up handoff') : t('Create handoff'),
  )

  const cancelBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-quiet',
      onClick: () => handle.close(),
    },
    t('Cancel'),
  )

  const form = el(
    'form',
    { id: formId, className: 'stack-form', noValidate: true },
    errorBox.node,
    defaults.fromNote ? el('p', { className: 'dialog-note', textContent: defaults.fromNote }) : null,
    inheritedBlock,
    el('div', { className: 'field' }, el('label', { className: 'field-label', htmlFor: titleId, textContent: t('Title') }), titleInput),
    el(
      'div',
      { className: 'field-row' },
      el('div', { className: 'field' }, el('label', { className: 'field-label', htmlFor: toId, textContent: t('Hand to') }), toSelect),
      folderSelect
        ? el(
            'div',
            { className: 'field' },
            el('label', { className: 'field-label', htmlFor: folderPickId, textContent: t('Known folder') }),
            folderSelect,
          )
        : null,
    ),
    el(
      'div',
      { className: 'field' },
      el('label', { className: 'field-label', htmlFor: cwdId, textContent: t('Working folder path') }),
      cwdInput,
    ),
    el(
      'div',
      { className: 'field' },
      el('label', { className: 'field-label', htmlFor: doneId, textContent: t('What is done') }),
      doneInput,
    ),
    el(
      'div',
      { className: 'field' },
      el('label', { className: 'field-label', htmlFor: nextId, textContent: t('What is next') }),
      nextInput,
    ),
    el(
      'div',
      { className: 'field-row' },
      el(
        'div',
        { className: 'field' },
        el('label', { className: 'field-label', htmlFor: decisionsId, textContent: t('Decisions (one per line)') }),
        decisionsInput,
      ),
      el(
        'div',
        { className: 'field' },
        el('label', { className: 'field-label', htmlFor: filesId, textContent: t('Files (one per line)') }),
        filesInput,
      ),
    ),
    el(
      'div',
      { className: 'field' },
      el('span', { className: 'field-label', textContent: parentHandoff ? t('New rules to append') : t('Rules') }),
      el('p', {
        className: 'field-help',
        textContent: t('Rules travel verbatim through every later handoff. Only a human can release them.'),
      }),
      rulesControl.listEl,
      el('div', { className: 'rule-inputs-actions' }, rulesControl.addBtn),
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
      errorBox.show(t('Enter a short title for this handoff.'))
      titleInput.focus()
      return
    }
    if (!cwd) {
      errorBox.show(t('Enter a working folder path.'))
      cwdInput.focus()
      return
    }

    const payload = {
      title,
      to: toSelect.value,
      cwd,
      done: doneInput.value.trim(),
      next: nextInput.value.trim(),
      decisions: splitLines(decisionsInput.value),
      files: splitLines(filesInput.value),
      rules: rulesControl.values(),
    }
    if (parentHandoff) {
      payload.parentId = parentHandoff.id
    }

    submitting = true
    submitBtn.disabled = true
    const originalLabel = submitBtn.textContent
    submitBtn.textContent = t('Saving…')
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
    title: parentHandoff ? t('Hand on this work') : t('New handoff'),
    subtitle: parentHandoff
      ? t('Continues chain from {title}', { title: parentHandoff.title })
      : t('Pass context and locked rules to the next agent.'),
    body: form,
    footer: [cancelBtn, submitBtn],
    className: 'modal-wide',
  })

  titleInput.focus()
  return handle
}

function buildRepeatEditor(initial = null) {
  const kindId = nextDialogId('rep-kind')
  const everyId = nextDialogId('rep-every')
  const timeId = nextDialogId('rep-time')

  const kindSelect = el(
    'select',
    { id: kindId, className: 'field-select' },
    el('option', { value: 'none', textContent: t('Does not repeat'), selected: !initial }),
    el('option', { value: 'hours', textContent: t('Every few hours'), selected: initial?.kind === 'hours' }),
    el('option', { value: 'daily', textContent: t('Daily'), selected: initial?.kind === 'daily' }),
    el('option', { value: 'weekly', textContent: t('Weekly'), selected: initial?.kind === 'weekly' }),
  )

  const everyInput = el('input', {
    id: everyId,
    type: 'number',
    className: 'field-input tabular',
    min: '1',
    max: '168',
    value: String(initial?.kind === 'hours' ? initial.every || 6 : 6),
  })

  const timeInput = el('input', {
    id: timeId,
    type: 'time',
    className: 'field-input tabular',
    value: initial?.time || '09:00',
  })

  const dayNames = [
    [0, t('Sun')],
    [1, t('Mon')],
    [2, t('Tue')],
    [3, t('Wed')],
    [4, t('Thu')],
    [5, t('Fri')],
    [6, t('Sat')],
  ]
  const selectedDays = new Set(initial?.kind === 'weekly' && Array.isArray(initial.days) ? initial.days : [1, 2, 3, 4, 5])
  const dayChecks = dayNames.map(([num, label]) => {
    const cb = el('input', { type: 'checkbox', value: String(num), checked: selectedDays.has(num) })
    return { num, cb, wrap: el('label', { className: 'check-inline' }, cb, el('span', { textContent: label })) }
  })

  const hoursRow = el(
    'div',
    { className: 'field' },
    el('label', { className: 'field-label', htmlFor: everyId, textContent: t('Every N hours (1–168)') }),
    everyInput,
  )
  const timeRow = el(
    'div',
    { className: 'field' },
    el('label', { className: 'field-label', htmlFor: timeId, textContent: t('Time') }),
    timeInput,
  )
  const daysRow = el(
    'div',
    { className: 'field' },
    el('span', { className: 'field-label', textContent: t('Days') }),
    el('div', { className: 'check-grid' }, ...dayChecks.map((d) => d.wrap)),
  )

  const wrap = el(
    'div',
    { className: 'repeat-editor' },
    el('div', { className: 'field' }, el('label', { className: 'field-label', htmlFor: kindId, textContent: t('Repeat') }), kindSelect),
    hoursRow,
    timeRow,
    daysRow,
  )

  function sync() {
    const k = kindSelect.value
    hoursRow.hidden = k !== 'hours'
    timeRow.hidden = k !== 'daily' && k !== 'weekly'
    daysRow.hidden = k !== 'weekly'
  }
  kindSelect.addEventListener('change', sync)
  sync()

  return {
    node: wrap,
    onChange(fn) {
      kindSelect.addEventListener('change', fn)
    },
    isEnabled() {
      return kindSelect.value !== 'none'
    },
    getValue() {
      const k = kindSelect.value
      if (k === 'none') return null
      if (k === 'hours') {
        const every = Math.max(1, Math.min(168, Math.round(Number(everyInput.value) || 1)))
        return { kind: 'hours', every }
      }
      if (k === 'daily') {
        return { kind: 'daily', time: timeInput.value || '09:00' }
      }
      const days = dayChecks.filter((d) => d.cb.checked).map((d) => d.num)
      return { kind: 'weekly', days: days.length > 0 ? days : [1], time: timeInput.value || '09:00' }
    },
  }
}

export function openTaskFormDialog({ state, task = null, defaults = {}, computerLabel = '', onSubmitTask, onSubmitSchedule = null }) {
  const isEdit = Boolean(task)
  const owner = isOwner(state)
  const folders = Array.isArray(state?.folders) ? state.folders : []
  const projectDefaults = state?.settings?.projects && typeof state.settings.projects === 'object' ? state.settings.projects : {}
  const vendorsMeta = state?.vendors && typeof state.vendors === 'object' ? state.vendors : {}
  const allVendors = listAllVendors(state)
  const runnableVendors = allVendors.filter((v) => vendorsMeta[v]?.runnable)
  const existingTasks = (Array.isArray(state?.tasks) ? state.tasks : []).filter((item) => !task || item.id !== task.id)
  const src = task || defaults

  const errorBox = makeErrorBox()
  const promptId = nextDialogId('tk-prompt')
  const titleId = nextDialogId('tk-title')
  const folderPickId = nextDialogId('tk-folder-pick')
  const cwdId = nextDialogId('tk-cwd')
  const vendorId = nextDialogId('tk-vendor')
  const priorityId = nextDialogId('tk-prio')
  const checkId = nextDialogId('tk-check')
  const protectId = nextDialogId('tk-protect')
  const reviewerId = nextDialogId('tk-reviewer')
  const retriesId = nextDialogId('tk-retries')
  const isolateId = nextDialogId('tk-isolate')
  const autoApproveId = nextDialogId('tk-auto')

  const promptInput = el('textarea', {
    id: promptId,
    className: 'field-textarea task-prompt-input',
    rows: 5,
    placeholder: t('Describe what the agent should do…'),
    required: true,
    value: src.prompt || '',
  })

  const titleInput = el('input', {
    id: titleId,
    type: 'text',
    className: 'field-input',
    placeholder: t('Short title (optional)'),
    value: src.title || '',
  })

  const initialCwd = src.cwd || (folders[0] ? folders[0].path : '')
  const cwdInput = el('input', {
    id: cwdId,
    type: 'text',
    className: 'field-input mono',
    placeholder: t('Absolute folder path'),
    required: true,
    value: initialCwd,
  })

  let checkDirty = Boolean(src.check)
  let protectDirty = Array.isArray(src.protect) && src.protect.length > 0

  const checkInput = owner
    ? el('input', {
        id: checkId,
        type: 'text',
        className: 'field-input mono',
        placeholder: t('e.g. npm test'),
        value: src.check ?? projectDefaults[initialCwd]?.check ?? '',
        onInput: () => {
          checkDirty = true
        },
      })
    : null

  const protectInput = owner
    ? el('textarea', {
        id: protectId,
        className: 'field-textarea mono',
        rows: 2,
        placeholder: t('One glob per line, e.g. db/schema.sql'),
        value: Array.isArray(src.protect)
          ? src.protect.join('\n')
          : Array.isArray(projectDefaults[initialCwd]?.protect)
            ? projectDefaults[initialCwd].protect.join('\n')
            : '',
        onInput: () => {
          protectDirty = true
        },
      })
    : null

  const autoApproveCheck = owner
    ? el('input', {
        id: autoApproveId,
        type: 'checkbox',
        checked: Boolean(src.autoApprove),
      })
    : null

  function applyProjectDefaultsForCwd(cwd) {
    if (!owner) return
    const p = projectDefaults[cwd]
    if (!p) return
    if (checkInput && !checkDirty && typeof p.check === 'string') checkInput.value = p.check
    if (protectInput && !protectDirty && Array.isArray(p.protect)) protectInput.value = p.protect.join('\n')
  }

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
            applyProjectDefaultsForCwd(folderSelect.value)
          }
        },
      },
      el('option', { value: '', textContent: t('Choose a folder…'), selected: !hasMatch }),
      ...folders.map((folder) =>
        el('option', {
          value: folder.path,
          textContent: folder.name ? `${folder.name} (${folder.path})` : folder.path,
          selected: folder.path === initialCwd,
        }),
      ),
    )
  }

  cwdInput.addEventListener('change', () => applyProjectDefaultsForCwd(cwdInput.value.trim()))

  const preferredVendor = src.vendor && vendorsMeta[src.vendor]?.runnable ? src.vendor : runnableVendors[0] || allVendors[0]
  const vendorSelect = el(
    'select',
    { id: vendorId, className: 'field-select' },
    ...allVendors.map((v) => {
      const info = vendorsMeta[v]
      const runnable = Boolean(info?.runnable)
      const found = Boolean(info?.found)
      const label = runnable
        ? vendorLabel(v, state)
        : found
          ? t('{name} (cannot be started automatically)', { name: vendorLabel(v, state) })
          : t('{name} (not installed)', { name: vendorLabel(v, state) })
      return el('option', {
        value: v,
        textContent: label,
        disabled: !runnable,
        selected: v === preferredVendor && runnable,
      })
    }),
  )

  if (runnableVendors.length === 0) {
    vendorSelect.disabled = true
  }

  const afterSelected = new Set(Array.isArray(src.after) ? src.after : [])
  const afterChecks = existingTasks.slice(0, 40).map((item) => {
    const cb = el('input', { type: 'checkbox', value: item.id, checked: afterSelected.has(item.id) })
    return {
      id: item.id,
      cb,
      wrap: el('label', { className: 'check-list-row' }, cb, el('span', { textContent: item.title || item.id })),
    }
  })

  const fallbackSelected = new Set(Array.isArray(src.fallback) ? src.fallback : [])
  const fallbackChecks = runnableVendors.map((v) => {
    const cb = el('input', { type: 'checkbox', value: v, checked: fallbackSelected.has(v) })
    return {
      vendor: v,
      cb,
      wrap: el('label', { className: 'check-inline' }, cb, el('span', { textContent: vendorLabel(v, state) })),
    }
  })

  const prioritySelect = el(
    'select',
    { id: priorityId, className: 'field-select' },
    el('option', { value: '-1', textContent: t('Low'), selected: Number(src.priority) === -1 }),
    el('option', { value: '0', textContent: t('Normal'), selected: !src.priority || Number(src.priority) === 0 }),
    el('option', { value: '1', textContent: t('High'), selected: Number(src.priority) === 1 }),
  )

  const reviewerSelect = el(
    'select',
    { id: reviewerId, className: 'field-select' },
    el('option', { value: '', textContent: t('None'), selected: !src.reviewer }),
    ...runnableVendors.map((v) => el('option', { value: v, textContent: vendorLabel(v, state), selected: src.reviewer === v })),
  )

  const isolateCheck = el('input', {
    id: isolateId,
    type: 'checkbox',
    checked: src.isolate !== undefined ? Boolean(src.isolate) : true,
  })

  const retriesInput = el('input', {
    id: retriesId,
    type: 'number',
    className: 'field-input tabular',
    min: '0',
    max: '3',
    value: String(Number.isFinite(src.retries) ? src.retries : 1),
  })

  const rulesControl = buildRuleInputs(Array.isArray(src.rules) ? src.rules : [])
  const repeatEditor = !isEdit && onSubmitSchedule ? buildRepeatEditor(null) : null

  const handoffNotice = src.handoffId
    ? el(
        'div',
        { className: 'rules-stamp' },
        el(
          'div',
          { className: 'rules-stamp-header' },
          el('span', { className: 'rules-stamp-title', textContent: t('Linked handoff {id}', { id: src.handoffId }) }),
        ),
        el('p', {
          className: 'rules-stamp-note',
          textContent: t('Rules from this handoff are attached automatically when the task runs.'),
        }),
      )
    : null

  const moreDetails = el(
    'details',
    { className: 'more-section', open: isEdit },
    el('summary', { className: 'more-summary', textContent: t('More options') }),
    el(
      'div',
      { className: 'more-body stack-form' },
      el('div', { className: 'field' }, el('label', { className: 'field-label', htmlFor: titleId, textContent: t('Title') }), titleInput),
      afterChecks.length > 0
        ? el(
            'div',
            { className: 'field' },
            el('span', { className: 'field-label', textContent: t('Start after') }),
            el('div', { className: 'check-list-box' }, ...afterChecks.map((x) => x.wrap)),
          )
        : null,
      fallbackChecks.length > 0
        ? el(
            'div',
            { className: 'field' },
            el('span', { className: 'field-label', textContent: t('If limit is reached, continue with') }),
            el('div', { className: 'check-grid' }, ...fallbackChecks.map((x) => x.wrap)),
          )
        : null,
      el(
        'div',
        { className: 'field-row' },
        el(
          'div',
          { className: 'field' },
          el('label', { className: 'field-label', htmlFor: priorityId, textContent: t('Priority') }),
          prioritySelect,
        ),
        el(
          'div',
          { className: 'field' },
          el('label', { className: 'field-label', htmlFor: reviewerId, textContent: t('Second look by') }),
          reviewerSelect,
        ),
      ),
      owner
        ? el(
            'div',
            { className: 'field' },
            el('label', { className: 'field-label', htmlFor: checkId, textContent: t('Check command') }),
            checkInput,
          )
        : null,
      owner
        ? el(
            'div',
            { className: 'field' },
            el('label', { className: 'field-label', htmlFor: protectId, textContent: t('Protected files') }),
            protectInput,
          )
        : null,
      el(
        'div',
        { className: 'field' },
        el('span', { className: 'field-label', textContent: t('Rules') }),
        el('p', { className: 'field-help', textContent: t('Rules are placed first in the prompt word for word.') }),
        rulesControl.listEl,
        el('div', { className: 'rule-inputs-actions' }, rulesControl.addBtn),
      ),
      el(
        'div',
        { className: 'field-row' },
        el(
          'div',
          { className: 'field' },
          el('label', { className: 'field-label', htmlFor: retriesId, textContent: t('Retries on failed check (0–3)') }),
          retriesInput,
        ),
        el(
          'div',
          { className: 'field' },
          el('span', { className: 'field-label', textContent: t('Isolation') }),
          el('label', { className: 'check-inline' }, isolateCheck, el('span', { textContent: t('Work in a separate copy') })),
        ),
      ),
      owner
        ? el(
            'label',
            { className: 'check-inline' },
            autoApproveCheck,
            el('span', { textContent: t('Approve automatically when checks pass') }),
          )
        : null,
      repeatEditor ? repeatEditor.node : null,
    ),
  )

  const computerBanner = computerLabel
    ? el(
        'div',
        { className: 'target-banner' },
        svgIcon('computer', 14),
        el('span', { textContent: t('Target computer: {name}', { name: computerLabel }) }),
      )
    : null

  const form = el(
    'form',
    { className: 'stack-form', noValidate: true },
    computerBanner,
    errorBox.node,
    handoffNotice,
    runnableVendors.length === 0
      ? el('div', { className: 'form-error', role: 'note', textContent: t('No runnable agent CLI was found on this computer.') })
      : null,
    el(
      'div',
      { className: 'field' },
      el('label', { className: 'field-label', htmlFor: promptId, textContent: t('What to do') }),
      promptInput,
    ),
    el(
      'div',
      { className: 'field-row' },
      folderSelect
        ? el(
            'div',
            { className: 'field' },
            el('label', { className: 'field-label', htmlFor: folderPickId, textContent: t('Folder') }),
            folderSelect,
          )
        : null,
      el(
        'div',
        { className: 'field' },
        el('label', { className: 'field-label', htmlFor: vendorId, textContent: t('Agent') }),
        vendorSelect,
      ),
    ),
    el(
      'div',
      { className: 'field' },
      el('label', { className: 'field-label', htmlFor: cwdId, textContent: t('Working folder path') }),
      cwdInput,
    ),
    moreDetails,
  )

  function collectPayload() {
    const prompt = promptInput.value.trim()
    const cwd = cwdInput.value.trim()
    if (!prompt) {
      errorBox.show(t('Describe what the agent should do.'))
      promptInput.focus()
      return null
    }
    if (!cwd) {
      errorBox.show(t('Enter a working folder path.'))
      cwdInput.focus()
      return null
    }
    if (runnableVendors.length === 0 || !vendorSelect.value) {
      errorBox.show(t('Select a runnable agent.'))
      vendorSelect.focus()
      return null
    }
    const derivedTitle = titleInput.value.trim() || prompt.split(/\r?\n/)[0].slice(0, 72)
    const payload = {
      title: derivedTitle,
      prompt,
      cwd,
      vendor: vendorSelect.value,
      fallback: fallbackChecks.filter((x) => x.cb.checked && x.vendor !== vendorSelect.value).map((x) => x.vendor),
      after: afterChecks.filter((x) => x.cb.checked).map((x) => x.id),
      priority: Number(prioritySelect.value) || 0,
      rules: rulesControl.values(),
      reviewer: reviewerSelect.value || null,
      isolate: isolateCheck.checked,
      retries: Math.max(0, Math.min(3, Math.round(Number(retriesInput.value) || 0))),
    }
    if (src.handoffId) payload.handoffId = src.handoffId
    if (owner) {
      payload.check = checkInput ? checkInput.value.trim() : ''
      payload.protect = protectInput ? splitLines(protectInput.value) : []
      payload.autoApprove = Boolean(autoApproveCheck?.checked)
    }
    return payload
  }

  let submitting = false
  async function submitWith(queue) {
    if (submitting) return
    errorBox.clear()
    const payload = collectPayload()
    if (!payload) return

    submitting = true
    setButtonsDisabled(true)
    try {
      if (repeatEditor && repeatEditor.isEnabled() && onSubmitSchedule) {
        const repeat = repeatEditor.getValue()
        const { after, handoffId, ...template } = payload
        await onSubmitSchedule({ title: payload.title, enabled: true, repeat, template }, { runNow: queue })
      } else {
        await onSubmitTask(isEdit ? payload : { ...payload, queue })
      }
      handle.close()
    } catch (error) {
      errorBox.show(error?.message || 'Could not save task.')
    } finally {
      submitting = false
      setButtonsDisabled(false)
    }
  }

  const cancelBtn = el('button', { type: 'button', className: 'btn btn-quiet', onClick: () => handle.close() }, t('Cancel'))
  const saveLaterBtn = el(
    'button',
    { type: 'button', className: 'btn btn-secondary', disabled: runnableVendors.length === 0, onClick: () => submitWith(false) },
    isEdit ? t('Save changes') : t('Save for later'),
  )
  const startBtn = isEdit
    ? null
    : el(
        'button',
        { type: 'button', className: 'btn btn-primary', disabled: runnableVendors.length === 0, onClick: () => submitWith(true) },
        t('Start'),
      )

  function setButtonsDisabled(flag) {
    saveLaterBtn.disabled = flag || runnableVendors.length === 0
    if (startBtn) startBtn.disabled = flag || runnableVendors.length === 0
  }

  if (repeatEditor) {
    repeatEditor.onChange(() => {
      if (repeatEditor.isEnabled()) {
        saveLaterBtn.textContent = t('Save schedule')
        if (startBtn) startBtn.textContent = t('Save and run now')
      } else {
        saveLaterBtn.textContent = t('Save for later')
        if (startBtn) startBtn.textContent = t('Start')
      }
    })
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault()
    submitWith(!isEdit)
  })

  const footer = startBtn ? [cancelBtn, saveLaterBtn, startBtn] : [cancelBtn, saveLaterBtn]
  const handle = openDialog({
    title: isEdit ? t('Edit task') : t('New task'),
    subtitle: isEdit ? task.id : t('Run an agent with checks, rules, and an optional separate copy.'),
    body: form,
    footer,
    className: 'modal-wide',
  })

  promptInput.focus()
  return handle
}

export function openScheduleFormDialog({ state, schedule = null, computerLabel = '', onSubmit }) {
  const isEdit = Boolean(schedule)
  const owner = isOwner(state)
  const folders = Array.isArray(state?.folders) ? state.folders : []
  const vendorsMeta = state?.vendors && typeof state.vendors === 'object' ? state.vendors : {}
  const allVendors = listAllVendors(state)
  const runnableVendors = allVendors.filter((v) => vendorsMeta[v]?.runnable)
  const tpl = schedule?.template || {}

  const errorBox = makeErrorBox()
  const titleId = nextDialogId('sc-title')
  const promptId = nextDialogId('sc-prompt')
  const cwdId = nextDialogId('sc-cwd')
  const vendorId = nextDialogId('sc-vendor')
  const checkId = nextDialogId('sc-check')
  const protectId = nextDialogId('sc-protect')
  const enabledId = nextDialogId('sc-enabled')

  const titleInput = el('input', {
    id: titleId,
    type: 'text',
    className: 'field-input',
    required: true,
    value: schedule?.title || tpl.title || '',
    placeholder: t('Short schedule name'),
  })
  const promptInput = el('textarea', {
    id: promptId,
    className: 'field-textarea',
    rows: 4,
    required: true,
    value: tpl.prompt || '',
    placeholder: t('What the scheduled task should do'),
  })
  const cwdInput = el('input', {
    id: cwdId,
    type: 'text',
    className: 'field-input mono',
    required: true,
    value: tpl.cwd || folders[0]?.path || '',
    placeholder: t('Absolute folder path'),
  })
  const preferredVendor = tpl.vendor && vendorsMeta[tpl.vendor]?.runnable ? tpl.vendor : runnableVendors[0] || allVendors[0]
  const vendorSelect = el(
    'select',
    { id: vendorId, className: 'field-select' },
    ...allVendors.map((v) => {
      const info = vendorsMeta[v]
      const runnable = Boolean(info?.runnable)
      const found = Boolean(info?.found)
      const label = runnable
        ? vendorLabel(v, state)
        : found
          ? t('{name} (cannot be started automatically)', { name: vendorLabel(v, state) })
          : t('{name} (not installed)', { name: vendorLabel(v, state) })
      return el('option', { value: v, textContent: label, disabled: !runnable, selected: v === preferredVendor && runnable })
    }),
  )
  const repeatEditor = buildRepeatEditor(schedule?.repeat || { kind: 'daily', time: '09:00' })
  const enabledCheck = el('input', { id: enabledId, type: 'checkbox', checked: schedule ? schedule.enabled !== false : true })
  const checkInput = owner ? el('input', { id: checkId, type: 'text', className: 'field-input mono', value: tpl.check || '' }) : null
  const protectInput = owner
    ? el('textarea', {
        id: protectId,
        className: 'field-textarea mono',
        rows: 2,
        value: Array.isArray(tpl.protect) ? tpl.protect.join('\n') : '',
      })
    : null
  const rulesControl = buildRuleInputs(Array.isArray(tpl.rules) ? tpl.rules : [])

  const formId = nextDialogId('sc-form')
  const submitBtn = el(
    'button',
    { type: 'submit', form: formId, className: 'btn btn-primary' },
    isEdit ? t('Save schedule') : t('Create schedule'),
  )
  const cancelBtn = el('button', { type: 'button', className: 'btn btn-quiet', onClick: () => handle.close() }, t('Cancel'))

  const form = el(
    'form',
    { id: formId, className: 'stack-form', noValidate: true },
    computerLabel
      ? el(
          'div',
          { className: 'target-banner' },
          svgIcon('computer', 14),
          el('span', { textContent: t('Target computer: {name}', { name: computerLabel }) }),
        )
      : null,
    errorBox.node,
    el('div', { className: 'field' }, el('label', { className: 'field-label', htmlFor: titleId, textContent: t('Title') }), titleInput),
    el(
      'div',
      { className: 'field' },
      el('label', { className: 'field-label', htmlFor: promptId, textContent: t('What to do') }),
      promptInput,
    ),
    el(
      'div',
      { className: 'field-row' },
      el(
        'div',
        { className: 'field' },
        el('label', { className: 'field-label', htmlFor: cwdId, textContent: t('Working folder path') }),
        cwdInput,
      ),
      el(
        'div',
        { className: 'field' },
        el('label', { className: 'field-label', htmlFor: vendorId, textContent: t('Agent') }),
        vendorSelect,
      ),
    ),
    repeatEditor.node,
    el('label', { className: 'check-inline' }, enabledCheck, el('span', { textContent: t('Schedule enabled') })),
    owner
      ? el(
          'div',
          { className: 'field' },
          el('label', { className: 'field-label', htmlFor: checkId, textContent: t('Check command') }),
          checkInput,
        )
      : null,
    owner
      ? el(
          'div',
          { className: 'field' },
          el('label', { className: 'field-label', htmlFor: protectId, textContent: t('Protected files') }),
          protectInput,
        )
      : null,
    el(
      'div',
      { className: 'field' },
      el('span', { className: 'field-label', textContent: t('Rules') }),
      rulesControl.listEl,
      el('div', { className: 'rule-inputs-actions' }, rulesControl.addBtn),
    ),
  )

  let submitting = false
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    if (submitting) return
    errorBox.clear()
    const title = titleInput.value.trim()
    const prompt = promptInput.value.trim()
    const cwd = cwdInput.value.trim()
    const repeat = repeatEditor.getValue()
    if (!title) {
      errorBox.show(t('Enter a title for this schedule.'))
      return titleInput.focus()
    }
    if (!prompt) {
      errorBox.show(t('Describe what the agent should do.'))
      return promptInput.focus()
    }
    if (!cwd) {
      errorBox.show(t('Enter a working folder path.'))
      return cwdInput.focus()
    }
    if (!repeat) {
      errorBox.show(t('Choose how often this schedule repeats.'))
      return
    }
    const template = {
      title,
      prompt,
      cwd,
      vendor: vendorSelect.value,
      fallback: Array.isArray(tpl.fallback) ? tpl.fallback : [],
      rules: rulesControl.values(),
      reviewer: tpl.reviewer || null,
      isolate: tpl.isolate !== undefined ? Boolean(tpl.isolate) : true,
      retries: Number.isFinite(tpl.retries) ? tpl.retries : 1,
      priority: Number.isFinite(tpl.priority) ? tpl.priority : 0,
    }
    if (owner) {
      template.check = checkInput ? checkInput.value.trim() : ''
      template.protect = protectInput ? splitLines(protectInput.value) : []
      template.autoApprove = Boolean(tpl.autoApprove)
    }
    submitting = true
    submitBtn.disabled = true
    try {
      await onSubmit({ title, enabled: enabledCheck.checked, repeat, template })
      handle.close()
    } catch (error) {
      errorBox.show(error?.message || 'Could not save schedule.')
    } finally {
      submitting = false
      submitBtn.disabled = false
    }
  })

  const handle = openDialog({
    title: isEdit ? t('Edit schedule') : t('New schedule'),
    subtitle: t('Create tasks automatically on a repeating schedule.'),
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
    placeholder: t('Why this rule is no longer needed'),
    required: true,
  })

  const submitBtn = el('button', { type: 'submit', form: formId, className: 'btn btn-danger' }, t('Release rule'))
  const cancelBtn = el('button', { type: 'button', className: 'btn btn-quiet', onClick: () => handle.close() }, t('Cancel'))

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
        el('span', { className: 'rules-stamp-title', textContent: t('Rule to release') }),
        el('span', { className: 'rules-stamp-count mono', textContent: rule.id }),
      ),
      el('p', { className: 'rule-text rule-text-standalone', textContent: rule.text }),
    ),
    el('p', {
      className: 'dialog-note',
      textContent: t(
        'Releasing this rule records your reason on {id} and any open or accepted follow-up handoffs. The rule stops travelling to future handoffs.',
        {
          id: handoff.id,
        },
      ),
    }),
    el(
      'div',
      { className: 'field' },
      el('label', { className: 'field-label', htmlFor: reasonId, textContent: t('Reason (required)') }),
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
      errorBox.show(t('Give a reason for releasing this rule.'))
      reasonInput.focus()
      return
    }
    submitting = true
    submitBtn.disabled = true
    submitBtn.textContent = t('Releasing…')
    try {
      await onSubmit(reason)
      handle.close()
    } catch (error) {
      errorBox.show(error?.message || 'Could not release rule.')
    } finally {
      submitting = false
      submitBtn.disabled = false
      submitBtn.textContent = t('Release rule')
    }
  })

  const handle = openDialog({
    title: t('Release rule'),
    subtitle: t('Only a human can lift a locked rule.'),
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
  submitLabel,
  required = false,
  multiline = true,
  danger = false,
  onSubmit,
}) {
  const errorBox = makeErrorBox()
  const fieldId = nextDialogId('ta-field')
  const formId = nextDialogId('ta-form')
  const finalSubmitLabel = submitLabel || t('Save')

  const input = multiline
    ? el('textarea', { id: fieldId, className: 'field-textarea', rows: 4, placeholder, required })
    : el('input', { id: fieldId, type: 'text', className: 'field-input', placeholder, required })

  const submitBtn = el(
    'button',
    { type: 'submit', form: formId, className: danger ? 'btn btn-danger' : 'btn btn-primary' },
    finalSubmitLabel,
  )
  const cancelBtn = el('button', { type: 'button', className: 'btn btn-quiet', onClick: () => handle.close() }, t('Cancel'))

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
      errorBox.show(t('{label} is required.', { label }))
      input.focus()
      return
    }
    submitting = true
    submitBtn.disabled = true
    submitBtn.textContent = t('Saving…')
    try {
      await onSubmit(value)
      handle.close()
    } catch (error) {
      errorBox.show(error?.message || 'Action failed.')
    } finally {
      submitting = false
      submitBtn.disabled = false
      submitBtn.textContent = finalSubmitLabel
    }
  })

  const handle = openDialog({ title, subtitle, body: form, footer: [cancelBtn, submitBtn] })
  input.focus()
  return handle
}

export function openConfirmDialog({ title, message, confirmLabel, danger = false, onConfirm }) {
  const errorBox = makeErrorBox()
  const finalLabel = confirmLabel || t('Confirm')
  const confirmBtn = el('button', { type: 'button', className: danger ? 'btn btn-danger' : 'btn btn-primary' }, finalLabel)
  const cancelBtn = el('button', { type: 'button', className: 'btn btn-quiet', onClick: () => handle.close() }, t('Cancel'))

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
  const handle = openDialog({ title, body, footer: [cancelBtn, confirmBtn] })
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
    'aria-label': t('QR code with the pairing link'),
  })
  const c = canvas.getContext('2d')
  c.fillStyle = '#ffffff'
  c.fillRect(0, 0, size, size)
  c.fillStyle = '#000000'
  rows.forEach((row, y) => row.forEach((on, x) => on && c.fillRect((x + quiet) * cell, (y + quiet) * cell, cell, cell)))
  return canvas
}

export function openInviteLinkDialog({ title, subtitle = '', link, note = '', onAnnounce }) {
  const copyBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-primary',
      onClick: async () => {
        const ok = await copyText(link)
        if (ok) {
          copyBtn.textContent = t('Copied')
          onAnnounce?.(t('Link copied.'))
          window.setTimeout(() => {
            if (copyBtn.isConnected) copyBtn.textContent = t('Copy link')
          }, 1600)
        } else {
          onAnnounce?.(t('Could not copy automatically. Select the link manually.'))
        }
      },
    },
    t('Copy link'),
  )
  const closeBtn = el('button', { type: 'button', className: 'btn btn-quiet', onClick: () => handle.close() }, t('Close'))
  const qrCanvas = pairCode(link)

  const body = el(
    'div',
    { className: 'stack-form' },
    qrCanvas,
    note ? el('p', { className: 'dialog-note', textContent: note }) : null,
    el('div', { className: 'pair-url-box mono', textContent: link }),
    el('div', { className: 'inline-actions' }, copyBtn),
  )

  const handle = openDialog({ title, subtitle, body, footer: [closeBtn] })
  return handle
}

export function openPairDialog({ getPairInfo, onAnnounce }) {
  const content = el(
    'div',
    { className: 'stack-form' },
    el('p', { className: 'dialog-note', textContent: t('Checking local pairing status…') }),
  )
  const closeBtn = el('button', { type: 'button', className: 'btn btn-quiet', onClick: () => handle.close() }, t('Close'))

  const handle = openDialog({
    title: t('Pair phone'),
    subtitle: t('Open this office from your phone on the same local network.'),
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
                copyBtn.textContent = t('Copied')
                onAnnounce?.(t('Pairing link copied.'))
                window.setTimeout(() => {
                  if (copyBtn.isConnected) copyBtn.textContent = t('Copy link')
                }, 1600)
              } else {
                onAnnounce?.(t('Could not copy automatically. Select the link manually.'))
              }
            },
          },
          t('Copy link'),
        )

        appendChildren(content, [
          pairCode(data.url),
          el('p', {
            className: 'dialog-note',
            textContent: t('Scan this with your phone on the same Wi-Fi, or open the link. It works like a password, so do not share it.'),
          }),
          el('div', { className: 'pair-url-box mono', textContent: data.url }),
          el('div', { className: 'inline-actions' }, copyBtn),
        ])
      } else {
        appendChildren(content, [
          el('p', { className: 'dialog-note', textContent: t('Handoffice is only open to this computer right now.') }),
          el('p', { className: 'dialog-note', textContent: t('To use it from your phone, start it like this:') }),
          el('pre', { className: 'md-code' }, el('code', { textContent: 'npx handoffice --lan' })),
        ])
      }
    })
    .catch((error) => {
      if (!content.isConnected) return
      clear(content)
      appendChildren(content, [
        el('div', { className: 'form-error', role: 'alert', textContent: tError(error?.message || 'Could not load pairing details.') }),
      ])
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
          copyBtn.textContent = t('Copied')
          window.setTimeout(() => {
            if (copyBtn.isConnected) copyBtn.textContent = t('Copy brief')
          }, 1600)
        }
      },
    },
    t('Copy brief'),
  )
  const closeBtn = el('button', { type: 'button', className: 'btn btn-quiet', onClick: () => handle.close() }, t('Close'))
  const body = el('pre', { className: 'brief-pre mono', textContent: text })
  return openDialog({
    title: t('Brief: {title}', { title }),
    subtitle: t('Ready to paste into any agent.'),
    body,
    footer: [closeBtn, copyBtn],
    className: 'modal-wide',
  })
}

export function openLogDialog({ title, text }) {
  const closeBtn = el('button', { type: 'button', className: 'btn btn-quiet', onClick: () => handle.close() }, t('Close'))
  const body = text
    ? el('pre', { className: 'brief-pre mono', textContent: text })
    : el('p', { className: 'dialog-note', textContent: t('No log output recorded.') })
  const handle = openDialog({ title, body, footer: [closeBtn], className: 'modal-wide' })
  return handle
}
