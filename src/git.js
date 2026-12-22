import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { check, UserError } from './errors.js'

const options = [
  'core.hooksPath=/dev/null',
  'core.fsmonitor=false',
  'commit.gpgSign=false',
  'merge.autoStash=false',
  'submodule.recurse=false',
  'diff.relative=false',
  'color.ui=false',
  'diff.noprefix=false',
  'core.quotePath=false',
  'rerere.enabled=false',
].flatMap((value) => ['-c', value])

// A parent Git process can export paths to the person's checkout or index.
// Never inherit those overrides when switching between worktrees.
const gitEnv = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) =>
      !/^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|CONFIG_COUNT|CONFIG_PARAMETERS)$/i.test(
        key,
      ),
  ),
)

function git(cwd, args, env = {}, optional = false) {
  try {
    // Resolve git before entering agent-controlled directories on Windows.
    return execFileSync('git', ['-C', cwd, ...options, ...args], {
      windowsHide: true,
      timeout: 60000,
      maxBuffer: 64 * 1024 ** 2,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
      env: { ...gitEnv, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', ...env },
    })
  } catch (error) {
    if (optional && error.status && (optional === true || optional.test(error.stderr))) return null
    throw new UserError(error.stderr?.trim() || error.message, 409)
  }
}

function identity(cwd) {
  const config = git(cwd, ['config', '--get-regexp', '^user[.](name|email)$'], {}, true) || ''
  return [
    ...(!/^user.name /m.test(config) ? ['-c', 'user.name=Handoffice'] : []),
    ...(!/^user.email /m.test(config) ? ['-c', 'user.email=handoffice@localhost'] : []),
  ]
}

export function root(cwd) {
  return git(cwd, ['rev-parse', '--show-toplevel'], {}, /not a git repository \(or any of the parent directories\)/)?.trimEnd() || null
}

function head(cwd) {
  return git(cwd, ['rev-parse', '--verify', '--quiet', 'HEAD'], {}, /^$/)?.trim() || null
}

function branch(cwd) {
  return git(cwd, ['branch', '--show-current']).trim()
}

export function prepare(task, dir) {
  if (!task.isolate || !root(task.cwd)) return null
  const commit = head(task.cwd)
  if (!commit) return null
  const base = { branch: branch(task.cwd), commit }
  check(base.branch, 'Switch to a branch before starting this task.', 409)
  const name = 'handoffice/' + task.id
  git(task.cwd, ['worktree', 'add', '-b', name, dir, commit])
  return { worktree: dir, branch: name, base }
}

function verify(task) {
  const dir = task.worktree
  check(dir && existsSync(dir) && !lstatSync(dir).isSymbolicLink(), 'Task worktree is missing.', 409)
  const file = path.join(dir, '.git')
  check(lstatSync(file, { throwIfNoEntry: false })?.isFile(), 'Task Git metadata is missing.', 409)
  const pointer = readFileSync(file, 'utf8').trim().slice('gitdir: '.length)
  const common = git(task.cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']).trimEnd()
  const metadata = realpathSync.native(path.resolve(dir, pointer))
  check(path.dirname(metadata) === realpathSync.native(path.join(common, 'worktrees')), 'Task Git metadata changed.', 409)
  const back = readFileSync(path.join(metadata, 'gitdir'), 'utf8').trimEnd()
  check(realpathSync.native(path.resolve(metadata, back)) === realpathSync.native(file), 'Task worktree changed.', 409)
  check(branch(dir) === task.branch, 'The agent changed the task branch.', 409)
  return dir
}

export function runDir(task) {
  if (!task.worktree) return task.cwd
  const dir = verify(task)
  const sub = path.relative(realpathSync.native(root(task.cwd)), realpathSync.native(task.cwd))
  const target = path.join(dir, sub)
  check(path.relative(realpathSync.native(dir), realpathSync.native(target)) === sub, 'Task folder moved outside its worktree.', 409)
  return target
}

export function snapshot(task) {
  if (!task.worktree) return
  const dir = verify(task)
  git(dir, ['add', '-A'])
  if (git(dir, ['diff-index', '--cached', '--raw', 'HEAD', '--'])) {
    git(dir, [...identity(dir), 'commit', '-m', task.title, '-m', 'Handoffice task ' + task.id])
  }
  return head(dir)
}

function parse(output, base) {
  const fields = output.split('\0')
  const files = []
  let i = 0
  while (fields[i]?.startsWith(':')) {
    const code = fields[i++].split(' ').at(-1)[0]
    const from = code === 'R' ? { oldPath: fields[i++] } : {}
    files.push({ ...from, path: fields[i++], status: { A: 'added', D: 'deleted', R: 'renamed' }[code] || 'modified' })
  }
  for (const file of files) {
    const [added, removed] = fields[i++].split('\t')
    Object.assign(file, { added: Number(added) || 0, removed: Number(removed) || 0, binary: added === '-' })
    if (file.oldPath) i += 2
  }
  const patches = (fields[i + 1] || '').split(/^(?=diff --git )/m)
  let remaining = 400 * 1024
  let truncated = false
  for (const [index, file] of files.entries()) {
    const bytes = Buffer.from(patches[index] || '')
    const size = Math.min(60 * 1024, remaining, bytes.length)
    file.patch = bytes
      .subarray(0, size)
      .toString()
      .replace(/\uFFFD$/, '')
    remaining -= size
    if (size < bytes.length) truncated = true
  }
  return { files, truncated, base }
}

export function diff({ cwd, task }) {
  const args = ['diff', '--no-ext-diff', '--no-textconv', '--raw', '--numstat', '-z', '-p', '-M', '--ignore-submodules=dirty']
  if (task?.mergedCommit) {
    const base = git(task.cwd, ['rev-parse', '--verify', '--end-of-options', task.mergedCommit + '^1']).trim()
    return parse(git(task.cwd, [...args, base, task.mergedCommit, '--']), base)
  }
  if (task?.worktree) {
    const base = task.base.commit
    return parse(git(verify(task), [...args, base, 'HEAD', '--']), base)
  }
  const dir = root(cwd || task.cwd)
  if (!dir) return { files: [], truncated: false, base: null }
  const base = head(dir)
  const temp = mkdtempSync(path.join(tmpdir(), 'handoffice-index-'))
  const env = { GIT_INDEX_FILE: path.join(temp, 'index') }
  try {
    if (base) git(dir, ['read-tree', base], env)
    git(dir, ['add', '-A'], env)
    return parse(git(dir, [...args, '--cached', ...(base ? [base] : []), '--'], env), base)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

const message = (task) => 'Merge Handoffice task ' + task.id

export function merged(task) {
  if (!task.base) return null
  const range = task.base.commit + '..refs/heads/' + task.base.branch
  return (
    git(task.cwd, [
      'log',
      '-1',
      '--first-parent',
      '--merges',
      '--format=%H',
      '--fixed-strings',
      '--grep=' + message(task),
      range,
      '--',
    ]).trim() || null
  )
}

// Revert has no --no-overwrite-ignore. Include ignored files without walking
// entire untracked directories, and guard both file/directory swaps.
function guardLocalFiles(dir, from, to) {
  const others = git(dir, ['ls-files', '--others', '--directory', '-z'])
  if (!others) return
  const paths = new Set(
    others
      .split('\0')
      .filter(Boolean)
      .map((p) => p.replace(/\/$/, '').toLowerCase()),
  )
  const changes = git(dir, ['diff', '--no-textconv', '--no-ext-diff', '--no-renames', '--name-only', '-z', from, to, '--'])
  const changed = new Set(changes.toLowerCase().split('\0').filter(Boolean))
  for (const [from, blocked] of [
    [changed, paths],
    [paths, changed],
  ])
    for (const file of from)
      for (let p = file; p && p !== '.'; p = path.posix.dirname(p))
        check(!blocked.has(p), 'Move untracked or ignored files out of the way first.', 409)
}

function apply(task, action, args, from, to) {
  const { cwd, base } = task
  check(branch(cwd) === base.branch, 'Switch to branch ' + base.branch + ' first.', 409)
  const dir = root(cwd)
  const states = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'sequencer']
  for (const file of git(dir, ['rev-parse', ...states.flatMap((state) => ['--git-path', state])])
    .trimEnd()
    .split('\n')) {
    check(!existsSync(path.resolve(dir, file)), 'Finish the current Git operation first.', 409)
  }
  check(!git(dir, ['status', '--porcelain', '-uno']), 'Commit or move your local changes first.', 409)
  guardLocalFiles(dir, from, to)
  const before = head(dir)
  try {
    git(dir, [...identity(dir), action, ...args])
  } catch {
    git(dir, [action, '--abort'], {}, true)
    throw new UserError('Git could not ' + action + '. Check for conflicts or local files in the way.', 409)
  }
  const after = head(dir)
  return before === after ? null : after
}

export function merge(task) {
  const tip = head(verify(task))
  check(!task.snapshotCommit || task.snapshotCommit === tip, 'Task commit changed after review.', 409)
  check(!git(task.worktree, ['status', '--porcelain']), 'Task files changed after review.', 409)
  check(tip && git(task.cwd, ['merge-base', task.base.commit, tip]).trim() === task.base.commit, 'Task history changed.', 409)
  return apply(task, 'merge', ['--no-ff', '--no-overwrite-ignore', '-m', task.title, '-m', message(task), tip], task.base.commit, tip)
}

export function undo(task) {
  check(/^[a-f0-9]{40,64}$/.test(task.mergedCommit), 'No merge to undo.', 409)
  return apply(task, 'revert', ['--no-edit', '-m', '1', task.mergedCommit], task.mergedCommit, task.mergedCommit + '^1')
}

export function discard(task) {
  if (!task.worktree) return
  check(task.branch === 'handoffice/' + task.id, 'Unexpected task branch.', 409)
  // The agent may have switched branches or broken the metadata; neither may keep a task from being thrown away.
  if (existsSync(task.worktree)) {
    check(!lstatSync(task.worktree).isSymbolicLink(), 'Task worktree changed.', 409)
    try {
      verify(task)
      git(task.cwd, ['worktree', 'remove', '--force', task.worktree])
    } catch (e) {
      if (path.basename(task.worktree) !== task.id) throw e
      rmSync(task.worktree, { recursive: true, force: true, maxRetries: 3 })
    }
  }
  git(task.cwd, ['worktree', 'prune'])
  git(task.cwd, ['branch', '-D', task.branch], {}, /not found/)
}
