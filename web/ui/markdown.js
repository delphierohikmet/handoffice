// Safe Markdown-to-DOM renderer. Builds nodes directly; never uses innerHTML.

function isSafeUrl(raw) {
  const value = String(raw || '').trim();
  if (!value) return false;
  if (value.startsWith('#') || value.startsWith('/')) {
    return !value.startsWith('//');
  }
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}

function appendInline(parent, text) {
  const src = String(text ?? '');
  let i = 0;
  let buffer = '';

  function flushBuffer() {
    if (buffer) {
      parent.appendChild(document.createTextNode(buffer));
      buffer = '';
    }
  }

  while (i < src.length) {
    const ch = src[i];

    // Inline code span: `...`
    if (ch === '`') {
      const end = src.indexOf('`', i + 1);
      if (end !== -1 && end > i + 1) {
        flushBuffer();
        const code = document.createElement('code');
        code.textContent = src.slice(i + 1, end);
        parent.appendChild(code);
        i = end + 1;
        continue;
      }
    }

    // Link: [label](url)
    if (ch === '[') {
      const closeBracket = src.indexOf(']', i + 1);
      if (closeBracket !== -1 && src[closeBracket + 1] === '(') {
        const closeParen = src.indexOf(')', closeBracket + 2);
        if (closeParen !== -1) {
          const label = src.slice(i + 1, closeBracket);
          const href = src.slice(closeBracket + 2, closeParen).trim();
          if (label && isSafeUrl(href)) {
            flushBuffer();
            const link = document.createElement('a');
            link.href = href;
            if (!href.startsWith('#') && !href.startsWith('/')) {
              link.target = '_blank';
              link.rel = 'noopener noreferrer';
            }
            appendInline(link, label);
            parent.appendChild(link);
            i = closeParen + 1;
            continue;
          }
        }
      }
    }

    // Strong: **...**
    if (ch === '*' && src[i + 1] === '*') {
      const end = src.indexOf('**', i + 2);
      if (end !== -1 && end > i + 2) {
        flushBuffer();
        const strong = document.createElement('strong');
        appendInline(strong, src.slice(i + 2, end));
        parent.appendChild(strong);
        i = end + 2;
        continue;
      }
    }

    // Emphasis: *...*
    if (ch === '*' && src[i + 1] !== ' ' && src[i + 1] !== '*') {
      const end = src.indexOf('*', i + 1);
      if (end !== -1 && end > i + 1 && src[end - 1] !== ' ') {
        flushBuffer();
        const em = document.createElement('em');
        appendInline(em, src.slice(i + 1, end));
        parent.appendChild(em);
        i = end + 1;
        continue;
      }
    }

    buffer += ch;
    i += 1;
  }

  flushBuffer();
}

function isHorizontalRule(line) {
  const trimmed = line.trim();
  if (trimmed.length < 3) return false;
  return /^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed);
}

function isBlockStart(line) {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (/^```/.test(trimmed)) return true;
  if (/^#{1,4}\s+/.test(trimmed)) return true;
  if (isHorizontalRule(trimmed)) return true;
  if (/^>\s?/.test(trimmed)) return true;
  if (/^[-*+]\s+/.test(trimmed)) return true;
  if (/^\d+\.\s+/.test(trimmed)) return true;
  return false;
}

export function renderMarkdown(source) {
  const fragment = document.createDocumentFragment();
  const normalized = String(source ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!normalized.trim()) return fragment;

  const lines = normalized.split('\n');
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const codeLines = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      const pre = document.createElement('pre');
      pre.className = 'md-code';
      const code = document.createElement('code');
      code.textContent = codeLines.join('\n');
      pre.appendChild(code);
      fragment.appendChild(pre);
      continue;
    }

    // Headings (clamped to h3..h6 to preserve outer page heading hierarchy)
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.*)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const tag = `h${Math.min(6, level + 2)}`;
      const heading = document.createElement(tag);
      heading.className = `md-heading md-h${level}`;
      appendInline(heading, headingMatch[2]);
      fragment.appendChild(heading);
      i += 1;
      continue;
    }

    // Horizontal rule
    if (isHorizontalRule(trimmed)) {
      fragment.appendChild(document.createElement('hr'));
      i += 1;
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(trimmed)) {
      const quoteLines = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      const quote = document.createElement('blockquote');
      const inner = renderMarkdown(quoteLines.join('\n'));
      quote.appendChild(inner);
      fragment.appendChild(quote);
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const ul = document.createElement('ul');
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        const li = document.createElement('li');
        appendInline(li, lines[i].trim().replace(/^[-*+]\s+/, ''));
        ul.appendChild(li);
        i += 1;
      }
      fragment.appendChild(ul);
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const ol = document.createElement('ol');
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        const li = document.createElement('li');
        appendInline(li, lines[i].trim().replace(/^\d+\.\s+/, ''));
        ol.appendChild(li);
        i += 1;
      }
      fragment.appendChild(ol);
      continue;
    }

    // Paragraph
    const paraLines = [];
    while (i < lines.length && !isBlockStart(lines[i])) {
      paraLines.push(lines[i]);
      i += 1;
    }
    const p = document.createElement('p');
    paraLines.forEach((line, idx) => {
      if (idx > 0) p.appendChild(document.createElement('br'));
      appendInline(p, line);
    });
    fragment.appendChild(p);
  }

  return fragment;
}
