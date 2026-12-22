const SVG_NS = 'http://www.w3.org/2000/svg';

const ICON_PATHS = {
  folder: [
    ['path', { d: 'M3 7a1.5 1.5 0 0 1 1.5-1.5H10l2 2h7.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5V7Z' }],
  ],
  office: [
    ['rect', { x: '3', y: '4', width: '18', height: '16', rx: '1.5' }],
    ['line', { x1: '3', y1: '10', x2: '21', y2: '10' }],
    ['line', { x1: '10', y1: '10', x2: '10', y2: '20' }],
  ],
  handoffs: [
    ['path', { d: 'M3 7a1.5 1.5 0 0 1 1.5-1.5H10l2 2h7.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5V7Z' }],
    ['path', { d: 'M9 13.5h6' }],
    ['path', { d: 'm13 11.5 2 2-2 2' }],
  ],
  memory: [
    ['path', { d: 'M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 0-3 3V4Z' }],
    ['line', { x1: '9', y1: '9', x2: '15', y2: '9' }],
    ['line', { x1: '9', y1: '13', x2: '15', y2: '13' }],
  ],
  replay: [
    ['polygon', { points: '6 4 20 12 6 20 6 4' }],
  ],
  phone: [
    ['rect', { x: '7', y: '2.5', width: '10', height: '19', rx: '2' }],
    ['line', { x1: '12', y1: '18', x2: '12', y2: '18.01' }],
  ],
  sun: [
    ['circle', { cx: '12', cy: '12', r: '4' }],
    ['path', { d: 'M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41' }],
  ],
  moon: [
    ['path', { d: 'M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a7 7 0 0 0 11 11Z' }],
  ],
  monitor: [
    ['rect', { x: '3', y: '4', width: '18', height: '12', rx: '1.5' }],
    ['line', { x1: '8', y1: '20', x2: '16', y2: '20' }],
    ['line', { x1: '12', y1: '16', x2: '12', y2: '20' }],
  ],
  plus: [
    ['line', { x1: '12', y1: '5', x2: '12', y2: '19' }],
    ['line', { x1: '5', y1: '12', x2: '19', y2: '12' }],
  ],
  check: [
    ['polyline', { points: '5 12.5 10 17.5 19 7.5' }],
  ],
  x: [
    ['line', { x1: '6', y1: '6', x2: '18', y2: '18' }],
    ['line', { x1: '18', y1: '6', x2: '6', y2: '18' }],
  ],
  'arrow-right': [
    ['line', { x1: '4', y1: '12', x2: '20', y2: '12' }],
    ['polyline', { points: '14 6 20 12 14 18' }],
  ],
  copy: [
    ['rect', { x: '9', y: '9', width: '11', height: '11', rx: '1.5' }],
    ['path', { d: 'M5 15H4a1.5 1.5 0 0 1-1.5-1.5V4A1.5 1.5 0 0 1 4 2.5h9.5A1.5 1.5 0 0 1 15 4v1' }],
  ],
  play: [
    ['polygon', { points: '7 4 19 12 7 20 7 4' }],
  ],
  stop: [
    ['rect', { x: '6', y: '6', width: '12', height: '12', rx: '1' }],
  ],
  alert: [
    ['path', { d: 'M12 3.5 21 19.5H3L12 3.5Z' }],
    ['line', { x1: '12', y1: '10', x2: '12', y2: '14' }],
    ['line', { x1: '12', y1: '17', x2: '12', y2: '17.01' }],
  ],
  search: [
    ['circle', { cx: '11', cy: '11', r: '7' }],
    ['line', { x1: '16.5', y1: '16.5', x2: '21', y2: '21' }],
  ],
  edit: [
    ['path', { d: 'M12 20h9' }],
    ['path', { d: 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z' }],
  ],
  trash: [
    ['polyline', { points: '3 6 5 6 21 6' }],
    ['path', { d: 'M8 6V4.5A1.5 1.5 0 0 1 9.5 3h5A1.5 1.5 0 0 1 16 4.5V6' }],
    ['path', { d: 'M6.5 6 7.5 20h9l1-14' }],
  ],
  'chevron-left': [
    ['polyline', { points: '15 6 9 12 15 18' }],
  ],
  refresh: [
    ['path', { d: 'M20 12a8 8 0 1 1-2.34-5.66' }],
    ['polyline', { points: '20 4 20 8.5 15.5 8.5' }],
  ],
  link: [
    ['path', { d: 'M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1.5 1.5' }],
    ['path', { d: 'M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1.5-1.5' }],
  ],
};

const BOOLEAN_PROPS = new Set([
  'disabled',
  'hidden',
  'checked',
  'selected',
  'required',
  'readOnly',
  'autofocus',
  'open',
  'noValidate',
]);

export const VENDOR_LABELS = {
  claude: 'Claude Code',
  codex: 'Codex',
  antigravity: 'Antigravity',
  gemini: 'Gemini CLI',
  opencode: 'OpenCode',
  human: 'Human',
  any: 'Any agent',
};

export const VENDOR_SHORT = {
  claude: 'Claude',
  codex: 'Codex',
  antigravity: 'Antigravity',
  gemini: 'Gemini',
  opencode: 'OpenCode',
  human: 'Human',
  any: 'Any',
};

export const STATUS_LABELS = {
  working: 'Working',
  waiting: 'Needs you',
  quiet: 'Quiet',
  done: 'Finished',
  stalled: 'Stalled',
  error: 'Error',
};

export const HANDOFF_STATUS_LABELS = {
  open: 'Open',
  accepted: 'Accepted',
  done: 'Done',
  declined: 'Declined',
};

export const JOB_STATUS_LABELS = {
  running: 'Running',
  done: 'Done',
  error: 'Error',
  stopped: 'Stopped',
  lost: 'Lost',
};

export function vendorLabel(vendor) {
  return VENDOR_LABELS[vendor] || (vendor ? String(vendor) : 'Unknown');
}

export function vendorShort(vendor) {
  return VENDOR_SHORT[vendor] || (vendor ? String(vendor) : 'Unknown');
}

export function vendorColorClass(vendor) {
  if (vendor === 'claude' || vendor === 'codex' || vendor === 'antigravity' || vendor === 'gemini' || vendor === 'opencode' || vendor === 'human') {
    return `vendor-${vendor}`;
  }
  return 'vendor-any';
}

export function clear(node) {
  node.replaceChildren();
}

function appendChildren(parent, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) {
      appendChildren(parent, child);
    } else if (child instanceof Node) {
      parent.appendChild(child);
    } else {
      parent.appendChild(document.createTextNode(String(child)));
    }
  }
}

export function el(tag, props, ...children) {
  const node = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined || value === false) continue;
      if (key === 'className' || key === 'class') {
        node.className = String(value);
      } else if (key === 'textContent') {
        node.textContent = String(value);
      } else if (key === 'dataset' && typeof value === 'object') {
        for (const [dataKey, dataVal] of Object.entries(value)) {
          if (dataVal !== null && dataVal !== undefined && dataVal !== false) {
            node.dataset[dataKey] = String(dataVal);
          }
        }
      } else if (key === 'style' && typeof value === 'object') {
        for (const [styleKey, styleVal] of Object.entries(value)) {
          if (styleVal !== null && styleVal !== undefined) {
            node.style.setProperty(styleKey, String(styleVal));
          }
        }
      } else if (key.startsWith('on') && typeof value === 'function') {
        const eventName = key.slice(2).toLowerCase();
        node.addEventListener(eventName, value);
      } else if (key === 'htmlFor' || key === 'for') {
        node.setAttribute('for', String(value));
      } else if (key === 'value' && (tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'option')) {
        node.value = String(value);
      } else if (BOOLEAN_PROPS.has(key)) {
        node[key] = Boolean(value);
      } else {
        node.setAttribute(key, String(value));
      }
    }
  }
  appendChildren(node, children);
  return node;
}

export function svgIcon(name, size = 16) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('icon');

  const shapes = ICON_PATHS[name] || [];
  for (const [tag, attrs] of shapes) {
    const shape = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      shape.setAttribute(k, v);
    }
    svg.appendChild(shape);
  }
  return svg;
}

export function formatRelative(ms, now = Date.now()) {
  if (!Number.isFinite(ms)) return '';
  const diffSec = Math.round((now - ms) / 1000);
  if (diffSec < 10) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays === 1) return '1d ago';
  return `${diffDays}d ago`;
}

export function formatClock(ms) {
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatDateTime(ms) {
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day} ${formatClock(ms)}`;
}

export function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const totalSec = Math.floor(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const totalMin = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (totalMin < 60) return `${totalMin}m ${String(sec).padStart(2, '0')}s`;
  const hr = Math.floor(totalMin / 60);
  const min = totalMin % 60;
  return `${hr}h ${String(min).padStart(2, '0')}m`;
}

export function todayLocalISO() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Preserves scroll offsets and focused element (via data-focus-key) across
 * full DOM re-renders triggered by live SSE updates.
 */
export function withPreservedState(scrollTargets, scopeRoot, renderFn) {
  const savedScroll = scrollTargets
    .filter((node) => node instanceof Element)
    .map((node) => ({ node, top: node.scrollTop, left: node.scrollLeft }));

  const active = document.activeElement;
  let focusKey = null;
  if (active instanceof HTMLElement && scopeRoot && scopeRoot.contains(active) && active.dataset.focusKey) {
    focusKey = active.dataset.focusKey;
  }

  renderFn();

  for (const item of savedScroll) {
    if (item.node.isConnected) {
      item.node.scrollTop = item.top;
      item.node.scrollLeft = item.left;
    }
  }

  if (focusKey && scopeRoot) {
    const escaped = typeof CSS !== 'undefined' && CSS.escape
      ? CSS.escape(focusKey)
      : focusKey.replace(/["\\]/g, '\\$&');
    const next = scopeRoot.querySelector(`[data-focus-key="${escaped}"]`);
    if (next instanceof HTMLElement && !next.hidden) {
      next.focus({ preventScroll: true });
    }
  }
}

export async function copyText(text) {
  const value = String(text ?? '');
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // Fall through to execCommand fallback for non-secure local LAN contexts.
    }
  }
  const area = document.createElement('textarea');
  area.value = value;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  area.style.left = '-9999px';
  document.body.appendChild(area);
  area.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  area.remove();
  return copied;
}
