export const VENDOR_COLOR = {
  claude: '#c8643c',
  codex: '#2f7d6b',
  antigravity: '#4a63c8',
  gemini: '#7a5bb0',
  opencode: '#5b6670',
  cursor: '#8a6d1f',
  copilot: '#a8487a',
  aider: '#3f7d3a',
}
export const VENDOR_NAME = {
  claude: 'Claude Code',
  codex: 'Codex',
  antigravity: 'Antigravity',
  gemini: 'Gemini CLI',
  opencode: 'OpenCode',
  cursor: 'Cursor',
  copilot: 'Copilot CLI',
  aider: 'Aider',
}

export const THEME = {
  light: {
    room: '#e4eae6',
    floor: '#d3dcd6',
    plank: '#c6d1ca',
    wallA: '#f1f4f1',
    wallB: '#e6ebe7',
    trim: '#b3c0b8',
    window: '#bcd9e6',
    frame: '#ffffff',
    deskTop: '#e8d3b0',
    deskA: '#c9ae84',
    deskB: '#b3976d',
    chair: '#56635d',
    metal: '#8d9a94',
    lid: '#39443f',
    cabinet: ['#8fa39a', '#7b9087', '#6b7f77'],
    paper: '#ffffff',
    ink: '#1d2523',
    soft: '#52605a',
    line: '#b7c3bc',
    shadow: 'rgba(29,37,35,.14)',
    leaf: '#4f8a5b',
    pot: '#b4683f',
    folder: '#e2a72e',
    folderDark: '#b98216',
    rule: '#a83a26',
    ok: '#2f7d4f',
    rug: 0.16,
  },
  dark: {
    room: '#141b1e',
    floor: '#222c30',
    plank: '#1c2529',
    wallA: '#2b373c',
    wallB: '#253035',
    trim: '#3d4c52',
    window: '#27405a',
    frame: '#46565c',
    deskTop: '#8d7450',
    deskA: '#6d583b',
    deskB: '#59472e',
    chair: '#4b5a60',
    metal: '#66767c',
    lid: '#0f1517',
    cabinet: ['#5c7178', '#4c6067', '#415359'],
    paper: '#f2f0e8',
    ink: '#1d2523',
    soft: '#4c5954',
    line: '#8f9a94',
    shadow: 'rgba(0,0,0,.32)',
    leaf: '#4b7f58',
    pot: '#8f5535',
    folder: '#e2a72e',
    folderDark: '#a87512',
    rule: '#a83a26',
    ok: '#2f7d4f',
    rug: 0.3,
  },
}

export const SKIN = ['#f3cfae', '#e2b08a', '#c98d67', '#a26b47', '#7b4d32', '#f7dcc5']
export const HAIR = ['#2a1f1a', '#5b3622', '#17181a', '#8c5c2e', '#b8b1a6', '#c79a55', '#7d2f22']

export function hash(s) {
  let h = 2166136261
  for (const c of String(s)) h = Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0
  return h
}

/** Multiply (f < 1) or lift (f > 1) a #rrggbb colour. */
export function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16)
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(f <= 1 ? v * f : v + (255 - v) * (f - 1)))
  return `rgb(${c.join(',')})`
}
