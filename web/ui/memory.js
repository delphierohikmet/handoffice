import { el, clear, svgIcon, formatRelative, formatDateTime, withPreservedState } from './dom.js'
import { renderMarkdown } from './markdown.js'

function plainExcerpt(body) {
  const cleaned = String(body || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (cleaned.length <= 120) return cleaned
  return `${cleaned.slice(0, 117)}…`
}

function parseTags(raw) {
  return String(raw || '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
}

export function createMemoryView({ root, api, dialogs, onAnnounce }) {
  let state = null
  let notes = []
  let knownProjects = new Set()
  let selectedId = null
  let mode = 'read' // 'read' | 'edit' | 'create'
  let mobileDetailOpen = false
  let lastMemoryCount = null
  let loadedOnce = false
  let loading = false
  let searchTimer = null
  let requestSeq = 0
  let activeController = null
  let listError = ''

  const searchInput = el('input', {
    type: 'search',
    className: 'field-input memory-search-input',
    placeholder: 'Search notes…',
    'aria-label': 'Search memory notes',
    dataset: { focusKey: 'memory-search' },
  })

  const projectSelect = el(
    'select',
    {
      className: 'field-select memory-project-select',
      'aria-label': 'Filter notes by project',
      dataset: { focusKey: 'memory-project' },
    },
    el('option', { value: '', textContent: 'All projects' }),
  )

  const newBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-primary btn-sm',
      onClick: () => openEditor('create'),
    },
    svgIcon('plus', 14),
    'New note',
  )

  const listErrorBox = el('div', { className: 'form-error', role: 'alert', hidden: true })
  const listStatus = el('div', { className: 'memory-list-status', hidden: true })
  const noteList = el('div', { className: 'memory-list' })

  const sidebar = el(
    'aside',
    { className: 'memory-sidebar', 'aria-label': 'Memory notes' },
    el('div', { className: 'memory-sidebar-head' }, el('h1', { className: 'view-title', textContent: 'Memory' }), newBtn),
    el('div', { className: 'memory-filters' }, el('div', { className: 'search-wrap' }, svgIcon('search', 15), searchInput), projectSelect),
    listErrorBox,
    listStatus,
    noteList,
  )

  const detail = el('section', { className: 'memory-detail', 'aria-label': 'Note reader' })
  const projectDatalist = el('datalist', { id: 'memory-project-suggestions' })

  root.replaceChildren(sidebar, detail, projectDatalist)

  function syncMobileDetailClass() {
    root.classList.toggle('has-detail', mobileDetailOpen)
  }

  function updateProjectOptions() {
    const next = new Set(knownProjects)
    for (const f of state?.folders || []) {
      if (f.name) next.add(f.name)
    }
    for (const a of state?.agents || []) {
      if (a.project) next.add(a.project)
    }
    for (const n of notes) {
      if (n.project) next.add(n.project)
    }
    knownProjects = next

    const sorted = Array.from(next).sort((a, b) => a.localeCompare(b))
    const current = projectSelect.value

    clear(projectSelect)
    projectSelect.appendChild(el('option', { value: '', textContent: 'All projects', selected: !current }))
    for (const p of sorted) {
      projectSelect.appendChild(el('option', { value: p, textContent: p, selected: p === current }))
    }

    clear(projectDatalist)
    for (const p of sorted) {
      projectDatalist.appendChild(el('option', { value: p }))
    }
  }

  function renderList() {
    if (listError) {
      listErrorBox.textContent = listError
      listErrorBox.hidden = false
    } else {
      listErrorBox.textContent = ''
      listErrorBox.hidden = true
    }

    if (loading) {
      listStatus.textContent = 'Searching…'
      listStatus.hidden = false
    } else {
      listStatus.textContent = ''
      listStatus.hidden = true
    }

    withPreservedState([noteList], noteList, () => {
      clear(noteList)

      if (!loadedOnce && loading) {
        return
      }

      if (notes.length === 0) {
        const hasQuery = Boolean(searchInput.value.trim() || projectSelect.value)
        noteList.appendChild(
          el(
            'div',
            { className: 'memory-empty-list' },
            el('p', {
              textContent: hasQuery ? 'No notes match your search.' : 'No shared memory notes yet.',
            }),
            hasQuery
              ? el(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-quiet btn-sm',
                    onClick: () => {
                      searchInput.value = ''
                      projectSelect.value = ''
                      fetchNotes()
                    },
                  },
                  'Clear search',
                )
              : el('p', {
                  className: 'rail-empty-hint',
                  textContent: 'Create a note here or connect agents with handoffice connect.',
                }),
          ),
        )
        return
      }

      for (const note of notes) {
        const isSelected = mode === 'read' && note.id === selectedId
        const excerpt = plainExcerpt(note.body)

        noteList.appendChild(
          el(
            'button',
            {
              type: 'button',
              className: `note-row${isSelected ? ' is-selected' : ''}`,
              dataset: { focusKey: `note:${note.id}` },
              'aria-pressed': isSelected ? 'true' : 'false',
              onClick: () => {
                selectedId = note.id
                mode = 'read'
                mobileDetailOpen = true
                syncMobileDetailClass()
                renderList()
                renderDetail()
              },
            },
            el(
              'div',
              { className: 'note-row-top' },
              el('span', { className: 'note-row-title', textContent: note.title || 'Untitled note' }),
              el('span', {
                className: 'note-row-time tabular',
                textContent: formatRelative(note.updatedAt || note.createdAt, state?.now || Date.now()),
              }),
            ),
            note.project ? el('div', { className: 'note-row-project', textContent: note.project }) : null,
            excerpt ? el('div', { className: 'note-row-excerpt', textContent: excerpt }) : null,
          ),
        )
      }
    })
  }

  function renderReader(note) {
    clear(detail)
    syncMobileDetailClass()

    if (!note) {
      detail.appendChild(
        el(
          'div',
          { className: 'memory-empty-reader' },
          el('h2', { className: 'empty-title', textContent: notes.length > 0 ? 'Select a note' : 'Shared memory cabinet' }),
          el('p', {
            className: 'empty-text',
            textContent:
              notes.length > 0
                ? 'Choose a note from the list to read or edit it.'
                : 'Plain Markdown notes shared across every connected agent. Keep architecture decisions, constraints, and reminders in one place.',
          }),
          el(
            'div',
            { className: 'inline-actions' },
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-primary',
                onClick: () => openEditor('create'),
              },
              svgIcon('plus', 15),
              'New note',
            ),
          ),
        ),
      )
      return
    }

    const backBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn btn-quiet memory-back-btn',
        onClick: () => {
          mobileDetailOpen = false
          syncMobileDetailClass()
        },
      },
      svgIcon('chevron-left', 16),
      'Notes',
    )

    const editBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn btn-quiet btn-sm',
        onClick: () => openEditor('edit', note),
      },
      svgIcon('edit', 14),
      'Edit',
    )

    const deleteBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn btn-danger btn-sm',
        onClick: () => {
          dialogs.openConfirmDialog({
            title: 'Delete note',
            message: `Delete "${note.title}"? This removes the Markdown file from your memory cabinet.`,
            confirmLabel: 'Delete',
            danger: true,
            onConfirm: async () => {
              await api.deleteMemory(note.id)
              notes = notes.filter((n) => n.id !== note.id)
              if (selectedId === note.id) {
                selectedId = notes[0] ? notes[0].id : null
                mobileDetailOpen = false
              }
              onAnnounce('Note deleted.')
              renderList()
              renderDetail()
            },
          })
        },
      },
      svgIcon('trash', 14),
      'Delete',
    )

    const metaParts = []
    if (note.project) metaParts.push(note.project)
    if (note.author) metaParts.push(`by ${note.author}`)
    if (Number.isFinite(note.updatedAt)) metaParts.push(`Updated ${formatDateTime(note.updatedAt)}`)

    detail.append(
      el('div', { className: 'memory-detail-bar' }, backBtn, el('div', { className: 'memory-detail-actions' }, editBtn, deleteBtn)),
      el(
        'article',
        { className: 'note-reader' },
        el('h2', { className: 'note-reader-title', textContent: note.title || 'Untitled note' }),
        metaParts.length > 0 ? el('p', { className: 'note-reader-meta tabular', textContent: metaParts.join(' · ') }) : null,
        Array.isArray(note.tags) && note.tags.length > 0
          ? el(
              'ul',
              { className: 'tag-list', 'aria-label': 'Tags' },
              ...note.tags.map((tag) => el('li', { className: 'tag-item', textContent: tag })),
            )
          : null,
        el(
          'div',
          { className: 'md-content note-reader-body' },
          note.body && note.body.trim() ? renderMarkdown(note.body) : el('p', { className: 'muted', textContent: 'This note is empty.' }),
        ),
      ),
    )
  }

  function openEditor(nextMode, note = null) {
    mode = nextMode
    mobileDetailOpen = true
    syncMobileDetailClass()
    clear(detail)

    const isEdit = nextMode === 'edit' && note
    const errorBox = el('div', { className: 'form-error', role: 'alert', hidden: true })

    const titleInput = el('input', {
      id: 'mem-edit-title',
      type: 'text',
      className: 'field-input',
      placeholder: 'Note title',
      required: true,
      value: isEdit ? note.title || '' : '',
    })

    const projectInput = el('input', {
      id: 'mem-edit-project',
      type: 'text',
      className: 'field-input',
      placeholder: 'Optional project name',
      list: 'memory-project-suggestions',
      value: isEdit ? note.project || '' : projectSelect.value || '',
    })

    const tagsInput = el('input', {
      id: 'mem-edit-tags',
      type: 'text',
      className: 'field-input',
      placeholder: 'Comma-separated tags',
      value: isEdit && Array.isArray(note.tags) ? note.tags.join(', ') : '',
    })

    const bodyInput = el('textarea', {
      id: 'mem-edit-body',
      className: 'field-textarea mono memory-editor-body',
      rows: 14,
      placeholder: 'Write in Markdown…',
      value: isEdit ? note.body || '' : '',
    })

    const saveBtn = el('button', { type: 'submit', className: 'btn btn-primary' }, isEdit ? 'Save changes' : 'Create note')
    const cancelBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn btn-quiet',
        onClick: () => {
          mode = 'read'
          if (!selectedId) mobileDetailOpen = false
          syncMobileDetailClass()
          renderList()
          renderDetail()
        },
      },
      'Cancel',
    )

    const backBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn btn-quiet memory-back-btn',
        onClick: () => {
          mode = 'read'
          mobileDetailOpen = false
          syncMobileDetailClass()
          renderList()
          renderDetail()
        },
      },
      svgIcon('chevron-left', 16),
      'Notes',
    )

    const form = el(
      'form',
      { className: 'memory-editor-form', noValidate: true },
      el('div', { className: 'memory-detail-bar' }, backBtn, el('div', { className: 'memory-detail-actions' }, cancelBtn, saveBtn)),
      el(
        'div',
        { className: 'memory-editor-fields' },
        el('h2', { className: 'note-editor-heading', textContent: isEdit ? 'Edit note' : 'New note' }),
        errorBox,
        el(
          'div',
          { className: 'field' },
          el('label', { className: 'field-label', htmlFor: 'mem-edit-title', textContent: 'Title' }),
          titleInput,
        ),
        el(
          'div',
          { className: 'field-row' },
          el(
            'div',
            { className: 'field' },
            el('label', { className: 'field-label', htmlFor: 'mem-edit-project', textContent: 'Project' }),
            projectInput,
          ),
          el(
            'div',
            { className: 'field' },
            el('label', { className: 'field-label', htmlFor: 'mem-edit-tags', textContent: 'Tags' }),
            tagsInput,
          ),
        ),
        el(
          'div',
          { className: 'field field-grow' },
          el('label', { className: 'field-label', htmlFor: 'mem-edit-body', textContent: 'Content (Markdown)' }),
          bodyInput,
        ),
      ),
    )

    let saving = false
    form.addEventListener('submit', async (event) => {
      event.preventDefault()
      if (saving) return
      errorBox.hidden = true
      errorBox.textContent = ''

      const title = titleInput.value.trim()
      if (!title) {
        errorBox.textContent = 'Enter a title for this note.'
        errorBox.hidden = false
        titleInput.focus()
        return
      }

      const payload = {
        title,
        project: projectInput.value.trim(),
        tags: parseTags(tagsInput.value),
        body: bodyInput.value,
      }

      saving = true
      saveBtn.disabled = true
      const originalLabel = saveBtn.textContent
      saveBtn.textContent = 'Saving…'

      try {
        const saved = isEdit ? await api.updateMemory(note.id, payload) : await api.createMemory(payload)
        selectedId = saved.id
        mode = 'read'
        onAnnounce(isEdit ? 'Note updated.' : 'Note created.')
        await fetchNotes()
        if (mode === 'read' && !notes.some((n) => n.id === saved.id)) {
          renderReader(saved)
        } else {
          renderDetail()
        }
      } catch (error) {
        errorBox.textContent = error?.message || 'Could not save note.'
        errorBox.hidden = false
      } finally {
        saving = false
        saveBtn.disabled = false
        saveBtn.textContent = originalLabel
      }
    })

    detail.appendChild(form)
    titleInput.focus()
  }

  function renderDetail() {
    if (mode !== 'read') return
    const note = selectedId ? notes.find((n) => n.id === selectedId) || null : null
    renderReader(note)
  }

  async function fetchNotes() {
    if (activeController) {
      activeController.abort()
    }
    const controller = new AbortController()
    activeController = controller
    const seq = ++requestSeq
    loading = true
    listError = ''
    renderList()

    try {
      const data = await api.listMemory({
        q: searchInput.value.trim(),
        project: projectSelect.value,
        signal: controller.signal,
      })
      if (seq !== requestSeq) return
      loadedOnce = true
      loading = false
      notes = Array.isArray(data?.notes) ? data.notes : []
      if (selectedId && !notes.some((n) => n.id === selectedId)) {
        // Keep selection only if still present in current result set.
        if (mode === 'read') {
          selectedId = null
        }
      }
      updateProjectOptions()
      renderList()
      if (mode === 'read') {
        renderDetail()
      }
    } catch (error) {
      if (error?.name === 'AbortError' || seq !== requestSeq) return
      loadedOnce = true
      loading = false
      listError = error?.message || 'Could not load memory notes.'
      renderList()
    }
  }

  searchInput.addEventListener('input', () => {
    if (searchTimer !== null) window.clearTimeout(searchTimer)
    searchTimer = window.setTimeout(() => {
      searchTimer = null
      fetchNotes()
    }, 200)
  })

  projectSelect.addEventListener('change', () => {
    if (searchTimer !== null) {
      window.clearTimeout(searchTimer)
      searchTimer = null
    }
    fetchNotes()
  })

  renderDetail()

  return {
    ensureLoaded() {
      if (!loadedOnce) {
        fetchNotes()
      }
    },
    updateFromState(nextState) {
      state = nextState
      updateProjectOptions()
      const nextCount = Number.isFinite(nextState?.memoryCount) ? nextState.memoryCount : null
      if (loadedOnce && nextCount !== null && lastMemoryCount !== null && nextCount !== lastMemoryCount) {
        // Refresh list when another agent writes a note, without touching the editor or search input.
        fetchNotes()
      }
      lastMemoryCount = nextCount
    },
    selectNote(id) {
      if (!id) return
      selectedId = id
      mode = 'read'
      mobileDetailOpen = true
      syncMobileDetailClass()
      if (loadedOnce) {
        renderList()
        renderDetail()
      } else {
        fetchNotes()
      }
    },
  }
}
