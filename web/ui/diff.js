import { t, tn, formatNumber } from './i18n.js'
import { appendChildren, el, svgIcon, cssEscape } from './dom.js'

const LARGE_LINE_THRESHOLD = 200
const LARGE_CHAR_THRESHOLD = 12000

/**
 * Parses a unified diff patch string into structured lines with old/new line numbers and signs.
 * Safe against empty, truncated, or malformed hunks.
 */
export function parseUnifiedDiff(patch) {
  if (typeof patch !== 'string' || !patch) return []
  const rawLines = patch.replace(/\r\n/g, '\n').split('\n')
  const out = []
  let oldNum = null
  let newNum = null

  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i]
    // Skip trailing empty line after final newline
    if (i === rawLines.length - 1 && line === '') continue

    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line)
    if (hunk) {
      oldNum = Number(hunk[1])
      newNum = Number(hunk[2])
      out.push({ type: 'hunk', oldNum: null, newNum: null, sign: '@@', text: line })
      continue
    }

    if (
      line.startsWith('diff --git ') ||
      line.startsWith('index ') ||
      line.startsWith('--- ') ||
      line.startsWith('+++ ') ||
      line.startsWith('new file mode ') ||
      line.startsWith('deleted file mode ') ||
      line.startsWith('rename from ') ||
      line.startsWith('rename to ') ||
      line.startsWith('similarity index ') ||
      line.startsWith('\\ No newline')
    ) {
      out.push({ type: 'meta', oldNum: null, newNum: null, sign: '', text: line })
      continue
    }

    if (oldNum !== null && line.startsWith('+')) {
      out.push({ type: 'add', oldNum: null, newNum, sign: '+', text: line.slice(1) })
      newNum += 1
      continue
    }

    if (oldNum !== null && line.startsWith('-')) {
      out.push({ type: 'del', oldNum, newNum: null, sign: '-', text: line.slice(1) })
      oldNum += 1
      continue
    }

    if (oldNum !== null && line.startsWith(' ')) {
      out.push({ type: 'ctx', oldNum, newNum, sign: ' ', text: line.slice(1) })
      oldNum += 1
      newNum += 1
      continue
    }

    out.push({ type: 'meta', oldNum: null, newNum: null, sign: '', text: line })
  }

  return out
}

function fileStatusInfo(status) {
  switch (status) {
    case 'added':
      return { code: 'A', label: t('Added'), cls: 'diff-st-added' }
    case 'deleted':
      return { code: 'D', label: t('Deleted'), cls: 'diff-st-deleted' }
    case 'renamed':
      return { code: 'R', label: t('Renamed'), cls: 'diff-st-renamed' }
    default:
      return { code: 'M', label: t('Modified'), cls: 'diff-st-modified' }
  }
}

export function renderDiffViewer(diff, { emptyText, onRefresh, prefix = 'diff' } = {}) {
  const wrap = el('div', { className: 'diff-viewer' })

  if (onRefresh) {
    wrap.appendChild(
      el(
        'div',
        { className: 'diff-toolbar' },
        diff?.base ? el('span', { className: 'diff-base mono', textContent: t('Base: {base}', { base: diff.base }) }) : el('span'),
        el(
          'button',
          {
            type: 'button',
            className: 'btn btn-quiet btn-sm',
            onClick: onRefresh,
          },
          svgIcon('refresh', 14),
          t('Refresh'),
        ),
      ),
    )
  }

  const files = Array.isArray(diff?.files) ? diff.files : []
  if (files.length === 0) {
    wrap.appendChild(el('p', { className: 'diff-empty', textContent: emptyText || t('No file changes.') }))
    return wrap
  }

  const totalAdded = files.reduce((sum, f) => sum + (Number(f.added) || 0), 0)
  const totalRemoved = files.reduce((sum, f) => sum + (Number(f.removed) || 0), 0)

  if (diff.truncated) {
    wrap.appendChild(
      el(
        'div',
        { className: 'diff-notice', role: 'note' },
        svgIcon('alert', 14),
        el('span', { textContent: t('Diff truncated to fit the display limit.') }),
      ),
    )
  }

  const fileList = el('ul', { className: 'diff-file-list', 'aria-label': t('Changed files') })
  const blocks = el('div', { className: 'diff-blocks' })

  files.forEach((file, index) => {
    const status = fileStatusInfo(file.status)
    const displayPath = file.oldPath && file.oldPath !== file.path ? `${file.oldPath} → ${file.path}` : file.path || ''
    const fileAnchor = `${prefix}-file-${index}`
    const parsed = file.binary ? [] : parseUnifiedDiff(file.patch || '')
    const isLarge = !file.binary && (parsed.length > LARGE_LINE_THRESHOLD || (file.patch?.length || 0) > LARGE_CHAR_THRESHOLD)

    const counts = el(
      'span',
      { className: 'diff-counts tabular' },
      file.binary
        ? el('span', { className: 'diff-binary-tag', textContent: t('Binary') })
        : [
            el('span', { className: 'diff-count-add', textContent: `+${formatNumber(Number(file.added) || 0)}` }),
            ' ',
            el('span', { className: 'diff-count-del', textContent: `−${formatNumber(Number(file.removed) || 0)}` }),
          ],
    )

    const details = el(
      'details',
      {
        id: fileAnchor,
        className: 'diff-file-block',
        open: !isLarge,
      },
      el(
        'summary',
        { className: 'diff-file-summary' },
        el('span', { className: `diff-st ${status.cls}`, title: status.label, 'aria-label': status.label, textContent: status.code }),
        el('span', { className: 'diff-file-path mono', textContent: displayPath }),
        isLarge ? el('span', { className: 'diff-large-note', textContent: t('Large file — expand diff') }) : null,
        counts,
      ),
    )

    if (file.binary) {
      details.appendChild(el('p', { className: 'diff-file-note', textContent: t('Binary file — diff not shown.') }))
    } else if (parsed.length === 0) {
      details.appendChild(el('p', { className: 'diff-file-note', textContent: t('No text diff available.') }))
    } else {
      const table = el('div', { className: 'diff-code', role: 'region', 'aria-label': displayPath })
      for (const line of parsed) {
        table.appendChild(
          el(
            'div',
            { className: `diff-line diff-line-${line.type}` },
            el('span', {
              className: 'diff-ln tabular',
              'aria-hidden': 'true',
              textContent: line.oldNum === null ? '' : String(line.oldNum),
            }),
            el('span', {
              className: 'diff-ln tabular',
              'aria-hidden': 'true',
              textContent: line.newNum === null ? '' : String(line.newNum),
            }),
            el('span', { className: 'diff-sign', 'aria-hidden': line.type === 'meta' ? 'true' : null, textContent: line.sign }),
            el('span', { className: 'diff-text mono', textContent: line.text }),
          ),
        )
      }
      details.appendChild(table)
    }

    blocks.appendChild(details)

    fileList.appendChild(
      el(
        'li',
        null,
        el(
          'button',
          {
            type: 'button',
            className: 'diff-file-jump',
            onClick: () => {
              details.open = true
              const target = wrap.querySelector(`#${cssEscape(fileAnchor)}`)
              if (target instanceof HTMLElement) {
                target.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
              }
            },
          },
          el('span', { className: `diff-st ${status.cls}`, title: status.label, 'aria-label': status.label, textContent: status.code }),
          el('span', { className: 'diff-file-jump-path mono', textContent: displayPath }),
          counts,
        ),
      ),
    )
  })

  appendChildren(wrap, [
    el(
      'div',
      { className: 'diff-summary tabular' },
      el('span', { textContent: tn('{n} file changed', '{n} files changed', files.length) }),
      el(
        'span',
        { className: 'diff-counts' },
        el('span', { className: 'diff-count-add', textContent: `+${formatNumber(totalAdded)}` }),
        ' ',
        el('span', { className: 'diff-count-del', textContent: `−${formatNumber(totalRemoved)}` }),
      ),
    ),
    fileList,
    blocks,
  ])

  return wrap
}
