import { aider } from './aider.js'
import { backfill } from './meter.js'
import fs from 'node:fs'
import path from 'node:path'
import { homedir } from 'node:os'
import { feed, parse, record, base, identify } from './events.js'
import { openCode } from './opencode.js'

const { join, dirname, basename } = path
const env = process.env
const home = (dir) => join(homedir(), dir)
const gemini = () => env.GEMINI_CONFIG_DIR || join(env.GEMINI_CLI_HOME || homedir(), '.gemini')
const limit = 4 * 1024 * 1024

function read(fd, offset, length) {
  const bytes = Buffer.allocUnsafe(length)
  return bytes.subarray(0, fs.readSync(fd, bytes, 0, length, offset))
}

function update(file, stat, vendor, prev) {
  const { size, ino, mtimeMs, birthtimeMs } = stat
  const sub = vendor === 'claude' && basename(dirname(file)) === 'subagents'
  const sidecar = sub && file.slice(0, -6) + '.meta.json'
  const metaTime = sub && fs.statSync(sidecar, { throwIfNoEntry: false })?.mtimeMs
  if (
    prev &&
    prev.ino === ino &&
    prev.birthtimeMs === birthtimeMs &&
    prev.size === size &&
    prev.mtimeMs === mtimeMs &&
    prev.metaTime === metaTime
  )
    return prev
  const fd = fs.openSync(file, 'r')
  try {
    const id =
      vendor === 'copilot'
        ? basename(dirname(file))
        : vendor === 'antigravity'
          ? basename(dirname(dirname(dirname(file))))
          : basename(file, path.extname(file))
    const append =
      prev &&
      prev.ino === ino &&
      prev.birthtimeMs === birthtimeMs &&
      size > prev.size &&
      !file.endsWith('.json') &&
      read(fd, prev.offset - prev.guard.length, prev.guard.length).equals(prev.guard)
    let a = append ? prev.a : record(vendor, id, sub ? basename(dirname(dirname(file))) : null)
    let offset = append ? prev.offset : 0
    const large = size - offset > limit && !file.endsWith('.json')
    const consume = (j) => {
      try {
        feed(a, j)
      } catch {
        /* A malformed event must not hide subsequent events. */
      }
    }
    if (file.endsWith('.json')) {
      const doc = parse(read(fd, 0, Math.min(size, 16 * 1024 * 1024)))
      consume(doc)
      if (Array.isArray(doc.messages)) doc.messages.forEach(consume)
      offset = size
    } else if (size - offset > limit) {
      if (!append) {
        const header = read(fd, 0, 65536).toString().split('\n')[0]
        consume(parse(header))
      }
      offset = size - limit
      const skip = read(fd, offset, limit).indexOf(10)
      offset = skip < 0 ? size : offset + skip + 1
    }
    const data = read(fd, offset, size - offset)
    let start = 0
    for (let end; (end = data.indexOf(10, start)) !== -1; start = end + 1) consume(parse(data.toString('utf8', start, end)))
    offset += start
    // Some writers close the file without a final newline. Retry incomplete JSON on append.
    if (start < data.length) {
      try {
        consume(JSON.parse(data.toString('utf8', start)))
        offset += data.length - start
      } catch {
        /* Keep the offset at the beginning of this line. */
      }
    }
    if ((large || (append && a.usagePending)) && offset) {
      a = { ...a }
      backfill(file, a, offset)
    }
    if (sub) {
      const meta = parseSafe(sidecar)
      if (typeof meta.description === 'string') a.task = meta.description.slice(0, 240)
      if (meta.finished === true) a.status = 'done'
    }
    a.project = base(a.cwd)
    return { size, ino, mtimeMs, birthtimeMs, offset, a, metaTime, guard: read(fd, Math.max(0, offset - 64), Math.min(offset, 64)) }
  } finally {
    fs.closeSync(fd)
  }
}

function parseSafe(file) {
  try {
    return parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return {}
  }
}

function adapter(vendor, root, patterns) {
  let cache = new Map()
  let files = [],
    directory,
    refreshAt = 0
  return {
    vendor,
    found: () => fs.existsSync(root()),
    scan(since = 0) {
      const next = new Map(),
        result = []
      function visit(dir, parts) {
        let entries
        try {
          entries = fs.readdirSync(dir, { withFileTypes: true })
        } catch {
          return
        }
        for (const entry of entries) {
          if (!parts[0].test(entry.name)) continue
          const file = join(dir, entry.name)
          if (parts.length > 1) {
            if (entry.isDirectory()) visit(file, parts.slice(1))
          } else if (entry.isFile()) files.push(file)
        }
      }
      if (directory !== root() || performance.now() >= refreshAt) {
        directory = root()
        files = []
        for (const pattern of patterns) visit(directory, pattern)
        refreshAt = performance.now() + 2000
      }
      for (const file of files) {
        try {
          const stat = fs.statSync(file)
          if (stat.mtimeMs < since) {
            if (cache.has(file)) next.set(file, cache.get(file))
            continue
          }
          const item = update(file, stat, vendor, cache.get(file))
          next.set(file, item)
          if (item.a.lastAt !== null && item.a.lastAt >= since) result.push(item.a)
        } catch {
          /* Files can disappear during enumeration. */
        }
      }
      cache = next
      return identify(result)
    },
  }
}

const any = /./
export const ADAPTERS = [
  adapter('claude', () => join(env.CLAUDE_CONFIG_DIR || home('.claude'), 'projects'), [
    [any, /\.jsonl$/],
    [any, any, /^subagents$/, /^agent-.*\.jsonl$/],
  ]),
  adapter('codex', () => join(env.CODEX_HOME || home('.codex'), 'sessions'), [[any, any, any, /^rollout-.*\.jsonl$/]]),
  adapter('antigravity', () => join(env.ANTIGRAVITY_HOME || env.ANTIGRAVITY_CONFIG_DIR || join(gemini(), 'antigravity-cli'), 'brain'), [
    [any, /^\.system_generated$/, /^logs$/, /^transcript\.jsonl$/],
  ]),
  adapter('gemini', () => join(gemini(), 'tmp'), [[any, /^chats$/, /\.jsonl?$/]]),
  adapter('copilot', () => join(env.COPILOT_HOME || home('.copilot'), 'session-state'), [[any, /^events\.jsonl$/]]),
  openCode,
  aider,
]
