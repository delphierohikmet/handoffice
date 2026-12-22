import { redact } from './redact.js'

const messages = new Map([
  ['question', 'A task needs your answer'],
  ['review', 'A task is ready for review'],
  ['failed', 'A task failed'],
  ['limited', 'A task reached a usage limit'],
])

export function notifier({ settings, fetch = globalThis.fetch }) {
  return async (event) => {
    try {
      const config = (typeof settings === 'function' ? settings() : settings?.get())?.notify
      const message = messages.get(event.type)
      if (!message || !config?.url || !config.on?.[event.type]) return
      const url = new URL(config.url)
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error()
      const details = config.details ? [event.task?.title, event.question?.text].filter(Boolean).join('\n') : ''
      const response = await fetch(config.url, {
        method: 'POST',
        headers: { Title: 'Handoffice', 'Content-Type': 'text/plain; charset=utf-8' },
        body: details ? message + '\n' + redact(details).slice(0, 3000) : message,
        signal: AbortSignal.timeout(5000),
        redirect: 'error',
      })
      await response.body?.cancel()
      if (!response.ok) throw new Error()
    } catch {
      // Fetch errors can contain the secret destination URL.
      console.warn('Handoffice notification failed')
    }
  }
}
