export class UserError extends Error {
  constructor(message, httpStatus = 400) {
    super(message)
    this.httpStatus = this.status = httpStatus
  }
}
export function check(ok, message = 'Invalid input', status) {
  if (!ok) throw new UserError(message, status)
}
export function required(value) {
  check(typeof value === 'string' && value.trim(), 'Expected non-empty text')
  return value
}
export function strings(values = []) {
  check(Array.isArray(values), 'Expected an array')
  return values.map(required)
}
export function optional(value = '') {
  check(typeof value === 'string', 'Expected text')
  return value
}
export const labels = {
  claude: 'Claude Code',
  codex: 'Codex',
  antigravity: 'Antigravity',
  gemini: 'Gemini CLI',
  opencode: 'OpenCode',
  cursor: 'Cursor',
  copilot: 'Copilot CLI',
  aider: 'Aider',
}
export const names = labels
export const vendors = Object.keys(labels)
