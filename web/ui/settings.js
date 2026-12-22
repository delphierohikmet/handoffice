import { t, tError, listLanguages, getLanguagePref, formatDateTime } from './i18n.js'
import { el, clear, svgIcon, isOwner, isLocalOwner } from './dom.js'

const SECTIONS = ['general', 'projects', 'prices', 'notifications', 'people', 'computers', 'plugins']

function sectionLabel(id) {
  switch (id) {
    case 'general':
      return t('General')
    case 'projects':
      return t('Projects')
    case 'prices':
      return t('Prices')
    case 'notifications':
      return t('Notifications')
    case 'people':
      return t('People')
    case 'computers':
      return t('Computers')
    case 'plugins':
      return t('Plugins')
    default:
      return id
  }
}

function roleLabel(role) {
  switch (role) {
    case 'owner':
      return t('Owner')
    case 'member':
      return t('Member')
    case 'viewer':
      return t('Viewer')
    default:
      return String(role || '')
  }
}

function computerStatusLabel(status) {
  switch (status) {
    case 'online':
      return t('Online')
    case 'offline':
      return t('Offline')
    case 'denied':
      return t('Access denied')
    default:
      return String(status || '')
  }
}

function splitLines(raw) {
  return String(raw || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
}

function makeFeedback() {
  const node = el('div', { className: 'settings-feedback', role: 'status', hidden: true })
  return {
    node,
    ok(msg) {
      node.className = 'settings-feedback is-ok'
      node.textContent = msg
      node.hidden = false
    },
    err(msg) {
      node.className = 'settings-feedback is-err'
      node.setAttribute('role', 'alert')
      node.textContent = tError(msg)
      node.hidden = false
    },
    clear() {
      node.textContent = ''
      node.hidden = true
    },
  }
}

export function createSettingsView({
  root,
  api,
  dialogs,
  onAnnounce,
  onRefreshState,
  onThemeChange,
  getThemePref,
  onLanguageChange,
  onBrowserNotifyChange,
  getBrowserNotify,
}) {
  let state = null
  let activeSection = 'general'
  let settingsData = null
  let peopleData = null
  let pluginsData = null
  let loadedSettings = false
  let loadError = ''

  const navEl = el('nav', { className: 'settings-nav', 'aria-label': t('Settings sections') })
  const paneEl = el('div', { className: 'settings-pane' })
  const layoutEl = el('div', { className: 'settings-layout' }, navEl, paneEl)

  const headerTitle = el('h1', { className: 'view-title', textContent: t('Settings') })
  const headerSub = el('p', { className: 'view-subtitle', textContent: t('Preferences for this computer and office.') })
  const headerEl = el('div', { className: 'view-header' }, el('div', { className: 'view-header-title' }, headerTitle, headerSub))

  root.replaceChildren(headerEl, layoutEl)

  function renderNav() {
    clear(navEl)
    if (!isOwner(state)) {
      navEl.hidden = true
      return
    }
    navEl.hidden = false
    for (const id of SECTIONS) {
      const active = id === activeSection
      navEl.appendChild(
        el(
          'a',
          {
            className: `settings-nav-item${active ? ' is-active' : ''}`,
            href: `#settings/${id}`,
            'aria-current': active ? 'page' : null,
          },
          sectionLabel(id),
        ),
      )
    }
  }

  function buildLanguageSelect(onChange) {
    const pref = getLanguagePref()
    const langs = listLanguages()
    return el(
      'select',
      {
        id: 'set-lang',
        className: 'field-select',
        onChange: (e) => onChange(e.target.value),
      },
      el('option', { value: 'auto', textContent: t('Auto (browser)'), selected: pref === 'auto' }),
      ...langs.map((l) => el('option', { value: l.code, textContent: l.name, selected: pref === l.code })),
    )
  }

  function buildThemeSelect(onChange) {
    const pref = getThemePref()
    return el(
      'select',
      {
        id: 'set-theme',
        className: 'field-select',
        onChange: (e) => onChange(e.target.value),
      },
      el('option', { value: 'auto', textContent: t('Auto'), selected: pref === 'auto' }),
      el('option', { value: 'light', textContent: t('Light'), selected: pref === 'light' }),
      el('option', { value: 'dark', textContent: t('Dark'), selected: pref === 'dark' }),
    )
  }

  function renderMemberPreferences() {
    clear(paneEl)
    const fb = makeFeedback()
    paneEl.appendChild(
      el(
        'section',
        { className: 'settings-card' },
        el('h2', { className: 'settings-card-title', textContent: t('Language and theme') }),
        fb.node,
        el(
          'div',
          { className: 'stack-form' },
          el(
            'div',
            { className: 'field' },
            el('label', { className: 'field-label', htmlFor: 'set-lang', textContent: t('Language') }),
            buildLanguageSelect(async (val) => {
              await onLanguageChange(val)
              fb.ok(t('Language updated.'))
            }),
          ),
          el(
            'div',
            { className: 'field' },
            el('label', { className: 'field-label', htmlFor: 'set-theme', textContent: t('Theme') }),
            buildThemeSelect((val) => {
              onThemeChange(val)
              fb.ok(t('Theme updated.'))
            }),
          ),
        ),
      ),
    )
  }

  function renderGeneral() {
    const fb = makeFeedback()
    const s = settingsData || state?.settings || {}
    const nameInput = el('input', { id: 'set-name', type: 'text', className: 'field-input', value: s.name || '' })
    const parallelInput = el('input', {
      id: 'set-parallel',
      type: 'number',
      className: 'field-input tabular',
      min: '1',
      max: '8',
      value: String(Number.isFinite(s.maxParallel) ? s.maxParallel : 3),
    })
    const langSelect = buildLanguageSelect(async (val) => {
      await onLanguageChange(val)
    })
    const themeSelect = buildThemeSelect((val) => onThemeChange(val))

    const saveBtn = el('button', { type: 'submit', className: 'btn btn-primary btn-sm' }, t('Save'))
    const form = el(
      'form',
      {
        className: 'stack-form',
        onSubmit: async (event) => {
          event.preventDefault()
          fb.clear()
          saveBtn.disabled = true
          try {
            const patch = {
              name: nameInput.value.trim(),
              lang: langSelect.value,
              maxParallel: Math.max(1, Math.min(8, Math.round(Number(parallelInput.value) || 3))),
            }
            const saved = await api.updateSettings(patch)
            settingsData = saved
            fb.ok(t('Settings saved.'))
            await onRefreshState()
          } catch (error) {
            fb.err(error?.message || 'Could not save settings.')
          } finally {
            saveBtn.disabled = false
          }
        },
      },
      fb.node,
      el(
        'div',
        { className: 'field' },
        el('label', { className: 'field-label', htmlFor: 'set-name', textContent: t('Computer name') }),
        nameInput,
      ),
      el(
        'div',
        { className: 'field-row' },
        el(
          'div',
          { className: 'field' },
          el('label', { className: 'field-label', htmlFor: 'set-lang', textContent: t('Language') }),
          langSelect,
        ),
        el(
          'div',
          { className: 'field' },
          el('label', { className: 'field-label', htmlFor: 'set-theme', textContent: t('Theme') }),
          themeSelect,
        ),
      ),
      el(
        'div',
        { className: 'field' },
        el('label', { className: 'field-label', htmlFor: 'set-parallel', textContent: t('Parallel runs (1–8)') }),
        parallelInput,
      ),
      el('div', { className: 'inline-actions' }, saveBtn),
    )

    paneEl.appendChild(
      el('section', { className: 'settings-card' }, el('h2', { className: 'settings-card-title', textContent: t('General') }), form),
    )
  }

  function renderProjects() {
    const fb = makeFeedback()
    const projects = { ...(settingsData?.projects || {}) }
    const listWrap = el('div', { className: 'settings-rows' })

    const entries = Object.entries(projects)
    const rows = entries.map(([cwd, cfg]) => {
      const setupInput = el('input', {
        type: 'text',
        className: 'field-input mono',
        value: cfg?.setup || '',
        placeholder: t('e.g. npm install'),
      })
      const checkInput = el('input', {
        type: 'text',
        className: 'field-input mono',
        value: cfg?.check || '',
        placeholder: t('e.g. npm test'),
      })
      const protectInput = el('textarea', {
        className: 'field-textarea mono',
        rows: 2,
        value: Array.isArray(cfg?.protect) ? cfg.protect.join('\n') : '',
        placeholder: t('One glob per line'),
      })
      return { cwd, setupInput, checkInput, protectInput }
    })

    for (const row of rows) {
      listWrap.appendChild(
        el(
          'div',
          { className: 'settings-entry' },
          el(
            'div',
            { className: 'settings-entry-head' },
            el('span', { className: 'mono settings-entry-key', textContent: row.cwd }),
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-quiet btn-sm btn-text-danger',
                onClick: async () => {
                  const next = { ...(settingsData?.projects || {}) }
                  delete next[row.cwd]
                  try {
                    settingsData = await api.updateSettings({ projects: next })
                    onAnnounce(t('Project removed.'))
                    renderSection()
                  } catch (error) {
                    fb.err(error?.message || 'Could not save settings.')
                  }
                },
              },
              t('Remove'),
            ),
          ),
          el('div', { className: 'field' }, el('label', { className: 'field-label', textContent: t('Setup command') }), row.setupInput),
          el('div', { className: 'field' }, el('label', { className: 'field-label', textContent: t('Check command') }), row.checkInput),
          el('div', { className: 'field' }, el('label', { className: 'field-label', textContent: t('Protected files') }), row.protectInput),
        ),
      )
    }

    const newCwdInput = el('input', { type: 'text', className: 'field-input mono', placeholder: t('Absolute folder path') })
    const saveProjectsBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn btn-primary btn-sm',
        onClick: async () => {
          fb.clear()
          saveProjectsBtn.disabled = true
          try {
            const next = {}
            for (const row of rows) {
              next[row.cwd] = {
                setup: row.setupInput.value.trim(),
                check: row.checkInput.value.trim(),
                protect: splitLines(row.protectInput.value),
              }
            }
            settingsData = await api.updateSettings({ projects: next })
            fb.ok(t('Projects saved.'))
            await onRefreshState()
          } catch (error) {
            fb.err(error?.message || 'Could not save projects.')
          } finally {
            saveProjectsBtn.disabled = false
          }
        },
      },
      t('Save projects'),
    )

    const addBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn btn-secondary btn-sm',
        onClick: async () => {
          const path = newCwdInput.value.trim()
          if (!path) return newCwdInput.focus()
          const next = { ...(settingsData?.projects || {}), [path]: { setup: '', check: '', protect: [] } }
          try {
            settingsData = await api.updateSettings({ projects: next })
            renderSection()
          } catch (error) {
            fb.err(error?.message || 'Could not add project.')
          }
        },
      },
      svgIcon('plus', 14),
      t('Add project'),
    )

    paneEl.appendChild(
      el(
        'section',
        { className: 'settings-card' },
        el('h2', { className: 'settings-card-title', textContent: t('Projects') }),
        el('p', { className: 'field-help', textContent: t('Default setup command, check command, and protected files per folder.') }),
        fb.node,
        rows.length > 0 ? listWrap : el('p', { className: 'muted', textContent: t('No project defaults configured yet.') }),
        rows.length > 0 ? el('div', { className: 'inline-actions' }, saveProjectsBtn) : null,
        el('div', { className: 'settings-add-row' }, newCwdInput, addBtn),
      ),
    )
  }

  function renderPrices() {
    const fb = makeFeedback()
    const prices = { ...(settingsData?.prices || {}) }
    const rows = Object.entries(prices).map(([model, vals]) => {
      const inputField = el('input', {
        type: 'number',
        step: 'any',
        min: '0',
        className: 'field-input tabular',
        value: String(vals?.input ?? 0),
      })
      const cachedField = el('input', {
        type: 'number',
        step: 'any',
        min: '0',
        className: 'field-input tabular',
        value: String(vals?.cached ?? 0),
      })
      const outputField = el('input', {
        type: 'number',
        step: 'any',
        min: '0',
        className: 'field-input tabular',
        value: String(vals?.output ?? 0),
      })
      return { model, inputField, cachedField, outputField }
    })

    const tableBody = el('tbody')
    for (const row of rows) {
      tableBody.appendChild(
        el(
          'tr',
          null,
          el('td', { className: 'mono', textContent: row.model }),
          el('td', null, row.inputField),
          el('td', null, row.cachedField),
          el('td', null, row.outputField),
          el(
            'td',
            null,
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-quiet btn-sm btn-text-danger',
                onClick: async () => {
                  const next = { ...(settingsData?.prices || {}) }
                  delete next[row.model]
                  try {
                    settingsData = await api.updateSettings({ prices: next })
                    renderSection()
                  } catch (error) {
                    fb.err(error?.message || 'Could not remove price.')
                  }
                },
              },
              t('Remove'),
            ),
          ),
        ),
      )
    }

    const newModelInput = el('input', { type: 'text', className: 'field-input mono', placeholder: t('Model id') })
    const saveBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn btn-primary btn-sm',
        onClick: async () => {
          fb.clear()
          saveBtn.disabled = true
          try {
            const next = {}
            for (const row of rows) {
              next[row.model] = {
                input: Number(row.inputField.value) || 0,
                cached: Number(row.cachedField.value) || 0,
                output: Number(row.outputField.value) || 0,
              }
            }
            settingsData = await api.updateSettings({ prices: next })
            fb.ok(t('Prices saved.'))
          } catch (error) {
            fb.err(error?.message || 'Could not save prices.')
          } finally {
            saveBtn.disabled = false
          }
        },
      },
      t('Save prices'),
    )
    const addBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn btn-secondary btn-sm',
        onClick: async () => {
          const model = newModelInput.value.trim()
          if (!model) return newModelInput.focus()
          const next = { ...(settingsData?.prices || {}), [model]: { input: 0, cached: 0, output: 0 } }
          try {
            settingsData = await api.updateSettings({ prices: next })
            renderSection()
          } catch (error) {
            fb.err(error?.message || 'Could not add model price.')
          }
        },
      },
      svgIcon('plus', 14),
      t('Add model'),
    )

    paneEl.appendChild(
      el(
        'section',
        { className: 'settings-card' },
        el('h2', { className: 'settings-card-title', textContent: t('Prices') }),
        el('p', { className: 'field-help', textContent: t('USD per million tokens. Models without a price are shown as "No price set".') }),
        fb.node,
        rows.length > 0
          ? el(
              'div',
              { className: 'table-scroll' },
              el(
                'table',
                { className: 'data-table' },
                el(
                  'thead',
                  null,
                  el(
                    'tr',
                    null,
                    el('th', { scope: 'col', textContent: t('Model') }),
                    el('th', { scope: 'col', textContent: t('Input') }),
                    el('th', { scope: 'col', textContent: t('Cached') }),
                    el('th', { scope: 'col', textContent: t('Output') }),
                    el('th', { scope: 'col' }),
                  ),
                ),
                tableBody,
              ),
            )
          : el('p', { className: 'muted', textContent: t('No model prices set yet.') }),
        rows.length > 0 ? el('div', { className: 'inline-actions' }, saveBtn) : null,
        el('div', { className: 'settings-add-row' }, newModelInput, addBtn),
      ),
    )
  }

  function renderNotifications() {
    const fb = makeFeedback()
    const notify = settingsData?.notify || { url: '', details: false, on: { question: true, review: true, failed: true, limited: true } }
    const urlInput = el('input', {
      id: 'set-notify-url',
      type: 'url',
      className: 'field-input mono',
      placeholder: t('https://ntfy.sh/your-topic'),
      value: notify.url || '',
    })
    const detailsCb = el('input', { type: 'checkbox', checked: Boolean(notify.details) })
    const onQuestion = el('input', { type: 'checkbox', checked: notify.on?.question !== false })
    const onReview = el('input', { type: 'checkbox', checked: notify.on?.review !== false })
    const onFailed = el('input', { type: 'checkbox', checked: notify.on?.failed !== false })
    const onLimited = el('input', { type: 'checkbox', checked: notify.on?.limited !== false })

    const secureBrowserNotify = typeof window !== 'undefined' && window.isSecureContext && typeof Notification !== 'undefined'
    const browserCb = secureBrowserNotify ? el('input', { type: 'checkbox', checked: Boolean(getBrowserNotify?.()) }) : null
    if (browserCb) {
      browserCb.addEventListener('change', async () => {
        const ok = await onBrowserNotifyChange?.(browserCb.checked)
        browserCb.checked = Boolean(ok)
      })
    }

    const saveBtn = el('button', { type: 'submit', className: 'btn btn-primary btn-sm' }, t('Save notifications'))
    const form = el(
      'form',
      {
        className: 'stack-form',
        onSubmit: async (event) => {
          event.preventDefault()
          fb.clear()
          saveBtn.disabled = true
          try {
            settingsData = await api.updateSettings({
              notify: {
                url: urlInput.value.trim(),
                details: detailsCb.checked,
                on: {
                  question: onQuestion.checked,
                  review: onReview.checked,
                  failed: onFailed.checked,
                  limited: onLimited.checked,
                },
              },
            })
            fb.ok(t('Notification settings saved.'))
            await onRefreshState()
          } catch (error) {
            fb.err(error?.message || 'Could not save notifications.')
          } finally {
            saveBtn.disabled = false
          }
        },
      },
      fb.node,
      el(
        'div',
        { className: 'field' },
        el('label', { className: 'field-label', htmlFor: 'set-notify-url', textContent: t('Notification address') }),
        urlInput,
      ),
      el('p', { className: 'field-help', textContent: t('Compatible with ntfy-style HTTP endpoints. Leave blank to turn off.') }),
      el(
        'div',
        { className: 'field' },
        el('span', { className: 'field-label', textContent: t('Send when') }),
        el(
          'div',
          { className: 'check-grid' },
          el('label', { className: 'check-inline' }, onQuestion, el('span', { textContent: t('Question asked') })),
          el('label', { className: 'check-inline' }, onReview, el('span', { textContent: t('Ready for review') })),
          el('label', { className: 'check-inline' }, onFailed, el('span', { textContent: t('Task failed') })),
          el('label', { className: 'check-inline' }, onLimited, el('span', { textContent: t('Limit reached') })),
        ),
      ),
      el('label', { className: 'check-inline' }, detailsCb, el('span', { textContent: t('Include task details in messages') })),
      secureBrowserNotify
        ? el('label', { className: 'check-inline' }, browserCb, el('span', { textContent: t('Browser notifications on this device') }))
        : null,
      el('div', { className: 'inline-actions' }, saveBtn),
    )

    paneEl.appendChild(
      el('section', { className: 'settings-card' }, el('h2', { className: 'settings-card-title', textContent: t('Notifications') }), form),
    )
  }

  function renderPeople() {
    const fb = makeFeedback()
    const list = Array.isArray(peopleData) ? peopleData : []
    const rowsWrap = el('div', { className: 'settings-rows' })

    if (list.length === 0) {
      rowsWrap.appendChild(el('p', { className: 'muted', textContent: t('No other people added yet.') }))
    } else {
      for (const person of list) {
        const roleSelect = el(
          'select',
          {
            className: 'field-select role-select',
            'aria-label': t('Role for {name}', { name: person.name }),
            onChange: async () => {
              try {
                await api.updatePersonRole(person.id, { role: roleSelect.value })
                fb.ok(t('Role updated.'))
                await loadPeople()
              } catch (error) {
                fb.err(error?.message || 'Could not update role.')
              }
            },
          },
          el('option', { value: 'viewer', textContent: roleLabel('viewer'), selected: person.role === 'viewer' }),
          el('option', { value: 'member', textContent: roleLabel('member'), selected: person.role === 'member' }),
          el('option', { value: 'owner', textContent: roleLabel('owner'), selected: person.role === 'owner' }),
        )

        rowsWrap.appendChild(
          el(
            'div',
            { className: 'settings-person-row' },
            el(
              'div',
              { className: 'settings-person-main' },
              el('span', { className: 'settings-person-name', textContent: person.name || person.id }),
              el('span', {
                className: 'settings-person-meta tabular',
                textContent: person.lastSeenAt ? t('Last seen {time}', { time: formatDateTime(person.lastSeenAt) }) : t('Never connected'),
              }),
            ),
            el(
              'div',
              { className: 'settings-person-actions' },
              roleSelect,
              el(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-secondary btn-sm',
                  onClick: async () => {
                    try {
                      const data = await api.createPersonLink(person.id)
                      if (data?.link) {
                        dialogs.openInviteLinkDialog({
                          title: t('New access link'),
                          subtitle: person.name,
                          link: data.link,
                          note: t('The previous link for this person no longer works. Share this new link privately.'),
                          onAnnounce,
                        })
                      }
                    } catch (error) {
                      fb.err(error?.message || 'Could not create link.')
                    }
                  },
                },
                svgIcon('link', 13),
                t('New link'),
              ),
              el(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-quiet btn-sm btn-text-danger',
                  onClick: () => {
                    dialogs.openConfirmDialog({
                      title: t('Remove person'),
                      message: t('Remove {name} and revoke their access?', { name: person.name }),
                      confirmLabel: t('Remove'),
                      danger: true,
                      onConfirm: async () => {
                        await api.removePerson(person.id)
                        onAnnounce(t('Person removed.'))
                        await loadPeople()
                      },
                    })
                  },
                },
                t('Remove'),
              ),
            ),
          ),
        )
      }
    }

    const nameInput = el('input', { type: 'text', className: 'field-input', placeholder: t('Name') })
    const newRoleSelect = el(
      'select',
      { className: 'field-select role-select' },
      el('option', { value: 'viewer', textContent: roleLabel('viewer') }),
      el('option', { value: 'member', textContent: roleLabel('member'), selected: true }),
      el('option', { value: 'owner', textContent: roleLabel('owner') }),
    )
    const addBtn = el(
      'button',
      {
        type: 'submit',
        className: 'btn btn-primary btn-sm',
      },
      svgIcon('plus', 14),
      t('Add person'),
    )

    const addForm = el(
      'form',
      {
        className: 'settings-add-row',
        onSubmit: async (event) => {
          event.preventDefault()
          fb.clear()
          const name = nameInput.value.trim()
          if (!name) return nameInput.focus()
          addBtn.disabled = true
          try {
            const data = await api.invitePerson({ name, role: newRoleSelect.value })
            nameInput.value = ''
            await loadPeople()
            if (data?.link) {
              dialogs.openInviteLinkDialog({
                title: t('Invite link'),
                subtitle: name,
                link: data.link,
                note: t('Scan this QR code or copy the link. It works like a password.'),
                onAnnounce,
              })
            }
          } catch (error) {
            fb.err(error?.message || 'Could not add person.')
          } finally {
            addBtn.disabled = false
          }
        },
      },
      nameInput,
      newRoleSelect,
      addBtn,
    )

    paneEl.appendChild(
      el(
        'section',
        { className: 'settings-card' },
        el('h2', { className: 'settings-card-title', textContent: t('People') }),
        el('p', { className: 'field-help', textContent: t('Viewers read only. Members run and approve tasks. Owners manage settings.') }),
        fb.node,
        rowsWrap,
        addForm,
      ),
    )
  }

  function renderComputers() {
    const fb = makeFeedback()
    const list = Array.isArray(state?.computers) ? state.computers : []
    const rowsWrap = el('div', { className: 'settings-rows' })

    if (list.length === 0) {
      rowsWrap.appendChild(el('p', { className: 'muted', textContent: t('No other computers connected yet.') }))
    } else {
      for (const comp of list) {
        rowsWrap.appendChild(
          el(
            'div',
            { className: 'settings-person-row' },
            el(
              'div',
              { className: 'settings-person-main' },
              el('span', { className: 'settings-person-name' }, svgIcon('computer', 14), ' ', comp.name || comp.id),
              el('span', {
                className: 'settings-person-meta tabular',
                textContent: [
                  computerStatusLabel(comp.status),
                  roleLabel(comp.role),
                  comp.version ? `v${comp.version}` : '',
                  comp.lastSeenAt ? formatDateTime(comp.lastSeenAt) : '',
                ]
                  .filter(Boolean)
                  .join(' · '),
              }),
            ),
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-quiet btn-sm btn-text-danger',
                onClick: () => {
                  dialogs.openConfirmDialog({
                    title: t('Remove computer'),
                    message: t('Disconnect {name} from this office?', { name: comp.name || comp.id }),
                    confirmLabel: t('Remove'),
                    danger: true,
                    onConfirm: async () => {
                      await api.removeComputer(comp.id)
                      onAnnounce(t('Computer removed.'))
                      await onRefreshState()
                      renderSection()
                    },
                  })
                },
              },
              t('Remove'),
            ),
          ),
        )
      }
    }

    const nameInput = el('input', { type: 'text', className: 'field-input', placeholder: t('Computer name') })
    const linkInput = el('input', { type: 'text', className: 'field-input mono', placeholder: t('Invite link from that computer') })
    const addBtn = el('button', { type: 'submit', className: 'btn btn-primary btn-sm' }, svgIcon('plus', 14), t('Add computer'))

    const addForm = el(
      'form',
      {
        className: 'stack-form',
        onSubmit: async (event) => {
          event.preventDefault()
          fb.clear()
          const name = nameInput.value.trim()
          const link = linkInput.value.trim()
          if (!link) return linkInput.focus()
          addBtn.disabled = true
          try {
            await api.addComputer({ name: name || t('Remote computer'), link })
            nameInput.value = ''
            linkInput.value = ''
            fb.ok(t('Computer added.'))
            await onRefreshState()
            renderSection()
          } catch (error) {
            fb.err(error?.message || 'Could not add computer.')
          } finally {
            addBtn.disabled = false
          }
        },
      },
      el('div', { className: 'field-row' }, nameInput, linkInput),
      el('div', { className: 'inline-actions' }, addBtn),
    )

    paneEl.appendChild(
      el(
        'section',
        { className: 'settings-card' },
        el('h2', { className: 'settings-card-title', textContent: t('Computers') }),
        el('p', { className: 'field-help', textContent: t('Connect another Handoffice instance using its invite link.') }),
        fb.node,
        rowsWrap,
        addForm,
      ),
    )
  }

  function renderPlugins() {
    const fb = makeFeedback()
    const localOwner = isLocalOwner(state)
    const list = Array.isArray(pluginsData) ? pluginsData : Array.isArray(state?.plugins) ? state.plugins : []
    const rowsWrap = el('div', { className: 'settings-rows' })

    if (list.length === 0) {
      rowsWrap.appendChild(el('p', { className: 'muted', textContent: t('No plugins found in the plugins folder.') }))
    } else {
      for (const pl of list) {
        rowsWrap.appendChild(
          el(
            'div',
            { className: 'settings-person-row' },
            el(
              'div',
              { className: 'settings-person-main' },
              el('span', {
                className: 'settings-person-name',
                textContent: `${pl.title || pl.name}${pl.version ? ` v${pl.version}` : ''}`,
              }),
              el('span', {
                className: 'settings-person-meta',
                textContent: [pl.name, pl.enabled ? t('Enabled') : t('Disabled'), pl.changed ? t('Files changed since enabling') : '']
                  .filter(Boolean)
                  .join(' · '),
              }),
              pl.error ? el('div', { className: 'form-error', role: 'alert', textContent: pl.error }) : null,
            ),
            el(
              'div',
              { className: 'settings-person-actions' },
              pl.enabled && !pl.changed
                ? el(
                    'button',
                    {
                      type: 'button',
                      className: 'btn btn-secondary btn-sm',
                      disabled: !localOwner,
                      onClick: async () => {
                        try {
                          await api.disablePlugin(pl.name)
                          fb.ok(t('Plugin disabled.'))
                          await loadPlugins()
                          await onRefreshState()
                        } catch (error) {
                          fb.err(error?.message || 'Could not disable plugin.')
                        }
                      },
                    },
                    t('Disable'),
                  )
                : el(
                    'button',
                    {
                      type: 'button',
                      className: 'btn btn-danger btn-sm',
                      disabled: !localOwner,
                      onClick: () => {
                        dialogs.openConfirmDialog({
                          title: t('Enable plugin'),
                          message: t('Enable "{name}"? A plugin runs inside Handoffice and can do everything this app can.', {
                            name: pl.title || pl.name,
                          }),
                          confirmLabel: t('Enable'),
                          danger: true,
                          onConfirm: async () => {
                            await api.enablePlugin(pl.name)
                            onAnnounce(t('Plugin enabled.'))
                            await loadPlugins()
                            await onRefreshState()
                          },
                        })
                      },
                    },
                    pl.changed ? t('Re-enable') : t('Enable'),
                  ),
            ),
          ),
        )
      }
    }

    paneEl.appendChild(
      el(
        'section',
        { className: 'settings-card' },
        el('h2', { className: 'settings-card-title', textContent: t('Plugins') }),
        el(
          'div',
          { className: 'rules-stamp plugin-warning', role: 'note' },
          el(
            'div',
            { className: 'rules-stamp-header' },
            el('span', { className: 'rules-stamp-title', textContent: t('Security warning') }),
          ),
          el('p', {
            className: 'rule-text',
            textContent: t(
              'A plugin can do everything this app can, including reading files and running commands. Only enable plugins you wrote or trust.',
            ),
          }),
        ),
        !localOwner
          ? el('p', { className: 'field-help', textContent: t('Plugins can only be changed by the owner directly on this computer.') })
          : null,
        fb.node,
        rowsWrap,
      ),
    )
  }

  function renderSection() {
    renderNav()
    clear(paneEl)
    if (!isOwner(state)) {
      renderMemberPreferences()
      return
    }
    if (loadError) {
      paneEl.appendChild(
        el(
          'div',
          { className: 'stack-form' },
          el('div', { className: 'form-error', role: 'alert', textContent: tError(loadError) }),
          el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => loadSettings() }, t('Retry')),
        ),
      )
      return
    }
    if (!loadedSettings && ['general', 'projects', 'prices', 'notifications'].includes(activeSection)) {
      paneEl.appendChild(el('p', { className: 'muted', textContent: t('Loading settings…') }))
      return
    }
    switch (activeSection) {
      case 'projects':
        renderProjects()
        break
      case 'prices':
        renderPrices()
        break
      case 'notifications':
        renderNotifications()
        break
      case 'people':
        renderPeople()
        break
      case 'computers':
        renderComputers()
        break
      case 'plugins':
        renderPlugins()
        break
      default:
        renderGeneral()
    }
  }

  async function loadSettings() {
    if (!isOwner(state)) return
    loadError = ''
    try {
      settingsData = await api.getSettings()
      loadedSettings = true
      renderSection()
    } catch (error) {
      loadError = error?.message || 'Could not load settings.'
      renderSection()
    }
  }

  async function loadPeople() {
    if (!isOwner(state)) return
    try {
      const data = await api.listPeople()
      peopleData = Array.isArray(data?.people) ? data.people : Array.isArray(data) ? data : []
      renderSection()
    } catch (error) {
      loadError = error?.message || 'Could not load people.'
      renderSection()
    }
  }

  async function loadPlugins() {
    if (!isOwner(state)) return
    try {
      const data = await api.listPlugins()
      pluginsData = Array.isArray(data?.plugins) ? data.plugins : Array.isArray(data) ? data : []
      renderSection()
    } catch (error) {
      loadError = error?.message || 'Could not load plugins.'
      renderSection()
    }
  }

  return {
    openSection(section) {
      activeSection = SECTIONS.includes(section) ? section : 'general'
      renderSection()
      if (!isOwner(state)) return
      if (!loadedSettings) loadSettings()
      if (activeSection === 'people') loadPeople()
      if (activeSection === 'plugins') loadPlugins()
    },
    updateFromState(nextState) {
      const prevOwner = state ? isOwner(state) : null
      state = nextState
      if (prevOwner !== isOwner(state)) {
        renderSection()
      }
    },
    resetLocale() {
      headerTitle.textContent = t('Settings')
      headerSub.textContent = t('Preferences for this computer and office.')
      navEl.setAttribute('aria-label', t('Settings sections'))
      renderSection()
    },
  }
}
