const mask = '[redacted]'
const sensitive = /(?:^key$|api[_-]?key|private[_-]?key|access[_-]?key|token|password|passwd|secret|authorization|cookie|credential)$/i
const assignment =
  /(\b(?:[\w.-]{0,80}(?:api[_-]?key|access[_-]?key|private[_-]?key|token|password|passwd|secret|authorization|cookie|credential)|key)["']?\s*[:=]\s*)(?:(?:Bearer|Basic)\s+)?(?:"[^"]*"|'[^']*'|[^\s,;&}]+)/gi

export function redact(value) {
  if (Array.isArray(value)) return value.map(redact)
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, sensitive.test(key) ? mask : redact(v)]))
  if (typeof value !== 'string') return value
  return value
    .replace(/-----BEGIN [^\n]*PRIVATE KEY-----[\s\S]*?-----END [^\n]*PRIVATE KEY-----/g, mask)
    .replace(/(\/\/[^/\s:@]+:)[^@\s/]+@/g, '$1[redacted]@')
    .replace(assignment, '$1[redacted]')
    .replace(/(--(?:password|token|api-key|secret)\s+)(?:"[^"]*"|'[^']*'|\S+)/gi, '$1[redacted]')
    .replace(/\b(Bearer|Basic)\s+[\w+./=~-]+/gi, '$1 [redacted]')
    .replace(/\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AIza|AKIA|npm_)[\w-]{6,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, mask)
}
