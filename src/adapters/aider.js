import fs from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { base, record, stamp } from './events.js'

// Aider records a start header but no timestamps for individual messages.
// Report only the most recent chat and never infer uninterrupted activity.
let found = false
export const aider = {
  vendor: 'aider',
  found: () => found,
  scan(since = 0, folders = []) {
    const result = []
    for (const folder of folders) {
      const cwd = folder.path || folder
      try {
        const file = join(cwd, '.aider.chat.history.md')
        const stat = fs.lstatSync(file)
        if (!stat.isFile()) continue
        found = true
        if (stat.mtimeMs < since) continue
        const fd = fs.openSync(file, 'r')
        let tail
        try {
          const bytes = Buffer.alloc(Math.min(stat.size, 1024 * 1024))
          tail = bytes.toString('utf8', 0, fs.readSync(fd, bytes, 0, bytes.length, stat.size - bytes.length))
        } finally {
          fs.closeSync(fd)
        }
        const header = [...tail.matchAll(/^# aider chat started at (\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)\r?$/gm)].at(-1)
        if (!header) continue
        const started = Date.parse(header[1].replace(' ', 'T'))
        if (!Number.isFinite(started)) continue
        const a = record(
          'aider',
          createHash('sha256')
            .update(file + header[1])
            .digest('hex'),
        )
        a.startedAt = started
        a.cwd = cwd
        a.project = base(cwd)
        a.status = 'waiting'
        stamp(a, stat.mtimeMs)
        result.push(a)
      } catch {
        // Most known folders have no Aider history.
      }
    }
    return result
  },
}
