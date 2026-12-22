import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, renameSync, symlinkSync } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { merge, merged, prepare, runDir, snapshot, discard, diff, undo, root } from '../src/git.js'

function repo(t, empty = false) {
  const home = mkdtempSync(path.join(tmpdir(), 'git é '))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const cwd = path.join(home, 'project')
  const dir = path.join(home, 't_test')
  mkdirSync(cwd)
  function git(...args) {
    return execFileSync('git', ['-c', 'user.name=User', '-c', 'user.email=user@example.org', ...args], { cwd, encoding: 'utf8' }).trim()
  }
  git('init', '-q', '-b', 'main')
  const task = { cwd, id: 't_test', isolate: true }
  if (!empty) {
    mkdirSync(path.join(cwd, 'sub'))
    writeFileSync(path.join(cwd, 'sub', 'file'), 'original')
    git('add', '.')
    git('commit', '-qm', 'init')
  }
  return { task, git, dir, cwd }
}

test('empty repo runs in place, detached HEAD refuses to prepare', (t) => {
  const { task, git, dir, cwd } = repo(t, true)
  assert.equal(root(path.dirname(cwd)), null)
  assert.equal(prepare(task, dir), null)
  assert.equal(runDir(task), cwd)
  git('commit', '--allow-empty', '-qm', 'init')
  git('switch', '-q', '--detach')
  assert.throws(() => prepare(task, dir), /branch/)
})

test('dirty subfolder isolation, agent commit, snapshot, branch guard, recovery, cleanup and undo', (t) => {
  const { task, git, dir, cwd } = repo(t)
  task.cwd = path.join(cwd, 'sub')
  writeFileSync(path.join(task.cwd, 'file'), 'personal')
  writeFileSync(path.join(cwd, 'mine'), 'mine')
  Object.assign(task, prepare(task, dir))
  const sub = runDir(task)
  assert.equal(readFileSync(path.join(sub, 'file'), 'utf8'), 'original')
  writeFileSync(path.join(sub, 'file'), 'agent')
  git('-C', dir, 'commit', '-qam', 'agent')
  writeFileSync(path.join(dir, 'new'), 'new')
  task.snapshotCommit = snapshot(task)
  assert.equal(diff({ task }).files.length, 2)
  assert.throws(() => merge(task), /local changes/)
  assert.equal(readFileSync(path.join(task.cwd, 'file'), 'utf8'), 'personal')
  git('restore', '.')
  git('switch', '-qc', 'other')
  assert.throws(() => merge(task), /main/)
  git('switch', '-q', 'main')
  writeFileSync(path.join(cwd, 'new'), 'mine')
  assert.throws(() => merge(task), /untracked/)
  assert.equal(readFileSync(path.join(cwd, 'new'), 'utf8'), 'mine')
  rmSync(path.join(cwd, 'new'))
  task.mergedCommit = merge(task)
  assert.ok(task.mergedCommit)
  assert.equal(merged(task), task.mergedCommit)
  discard(task)
  assert.equal(diff({ task }).files.length, 2)
  undo(task)
  assert.equal(readFileSync(path.join(task.cwd, 'file'), 'utf8'), 'original')
  assert.equal(readFileSync(path.join(cwd, 'mine'), 'utf8'), 'mine')
})

test('hooks, external diff and textconv stay disabled, changed review is refused', (t) => {
  const { task, git, dir, cwd } = repo(t)
  const hook = path.join(cwd, '.git', 'hooks', 'pre-commit')
  writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  git('config', 'diff.test.textconv', 'does-not-exist')
  git('config', 'diff.external', 'does-not-exist')
  Object.assign(task, prepare(task, dir))
  writeFileSync(path.join(dir, '.gitattributes'), 'file diff=test')
  writeFileSync(path.join(dir, 'file'), 'new')
  task.snapshotCommit = snapshot(task)
  assert.equal(diff({ task }).files.length, 2)
  writeFileSync(path.join(dir, 'file'), 'unreviewed')
  assert.throws(() => merge(task), /changed/)
  snapshot(task)
  assert.throws(() => merge(task), /changed/)
})

test('conflicting merge aborts, switched task branch and missing tree fail safely', (t) => {
  const { task, git, dir, cwd } = repo(t)
  Object.assign(task, prepare(task, dir))
  for (const folder of [cwd, dir]) writeFileSync(path.join(folder, 'sub', 'file'), folder)
  git('commit', '-qam', 'local')
  snapshot(task)
  assert.throws(() => merge(task), /conflict/)
  assert.equal(git('status', '--porcelain'), '')
  git('-C', dir, 'switch', '-qc', 'other')
  assert.throws(() => snapshot(task), /branch/)
  discard(task)
  assert.equal(existsSync(dir), false)
  assert.equal(git('branch', '--list', task.branch), '')

  Object.assign(task, prepare(task, dir))
  rmSync(dir, { recursive: true })
  assert.throws(() => runDir(task), /missing/)
  discard(task)
  discard(task)
})

test('changes preserves index, parses renames and binary, caps patches and retains every path', (t) => {
  const { cwd, git } = repo(t)
  const index = path.join(cwd, '.git', 'index')
  const before = readFileSync(index)
  renameSync(path.join(cwd, 'sub', 'file'), path.join(cwd, 'é space'))
  for (let i = 0; i < 9; i++) writeFileSync(path.join(cwd, String(i)), 'x'.repeat(80000))
  writeFileSync(path.join(cwd, 'binary'), Buffer.from([0, 1]))
  git('config', 'diff.external', 'does-not-exist')
  git('config', 'core.fsmonitor', 'does-not-exist')
  const { files, truncated } = diff({ cwd })
  assert.equal(files.length, 11)
  assert.equal(files.find((f) => f.path === 'é space').oldPath, 'sub/file')
  assert.ok(files.find((f) => f.path === 'binary').binary)
  assert.ok(truncated && files.every((f) => Buffer.byteLength(f.patch) <= 60 * 1024))
  assert.ok(files.reduce((n, f) => n + Buffer.byteLength(f.patch), 0) <= 400 * 1024)
  assert.deepEqual(readFileSync(index), before)
})

test('symlink diff contains only the link target path', (t) => {
  const { cwd, dir, task, git } = repo(t)
  const target = path.join(cwd, 'private')
  writeFileSync(target, 'outside content')
  Object.assign(task, prepare(task, dir))
  try {
    symlinkSync(target, path.join(dir, 'link'))
    git('-C', dir, 'add', 'link')
  } catch (error) {
    if (error.code !== 'EPERM') throw error
    // Windows without Developer Mode can still store a symlink in a commit.
    writeFileSync(path.join(dir, 'link'), target)
    const blob = git('-C', dir, 'hash-object', '-w', 'link')
    git('-C', dir, 'update-index', '--add', '--cacheinfo', '120000,' + blob + ',link')
  }
  git('-C', dir, 'commit', '-qm', 'link')
  const patch = diff({ task }).files[0].patch
  assert.ok(patch.includes('120000') && !patch.includes('outside content'))
})

test('undo aborts a conflict and preserves later commits', (t) => {
  const { task, cwd, dir, git } = repo(t)
  Object.assign(task, prepare(task, dir))
  writeFileSync(path.join(dir, 'sub', 'file'), 'agent')
  task.snapshotCommit = snapshot(task)
  task.mergedCommit = merge(task)
  discard(task)
  const file = path.join(cwd, 'sub', 'file')
  writeFileSync(file, 'later')
  git('commit', '-qam', 'later')
  const before = git('rev-parse', 'HEAD')
  assert.throws(() => undo(task), { status: 409 })
  assert.equal(git('rev-parse', 'HEAD'), before)
  assert.equal(git('status', '--porcelain'), '')
  assert.equal(readFileSync(file, 'utf8'), 'later')
})

test('undo never deletes ignored files inside a folder that becomes a file again', (t) => {
  const { task, cwd, dir, git } = repo(t)
  writeFileSync(path.join(cwd, 'foo'), 'file')
  writeFileSync(path.join(cwd, '.gitignore'), '*.env')
  git('add', '.')
  git('commit', '-qm', 'foo')
  Object.assign(task, prepare(task, dir))
  rmSync(path.join(dir, 'foo'))
  mkdirSync(path.join(dir, 'foo'))
  writeFileSync(path.join(dir, 'foo', 'bar'), 'agent')
  task.snapshotCommit = snapshot(task)
  task.mergedCommit = merge(task)
  const secret = path.join(cwd, 'foo', 'local.env')
  writeFileSync(secret, 'mine')
  assert.throws(() => undo(task), /ignored files/)
  assert.equal(readFileSync(secret, 'utf8'), 'mine')
  rmSync(secret)
  undo(task)
  assert.equal(readFileSync(path.join(cwd, 'foo'), 'utf8'), 'file')
})
