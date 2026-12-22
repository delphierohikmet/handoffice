import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { Plugins } from '../src/plugins.js'

function setup(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'office #'))
  const data = { plugins: {} }
  const plugins = new Plugins(home, { settings: { get: () => data, patch: (p) => Object.assign(data, p) } })
  t.after(() => {
    plugins.close()
    fs.rmSync(home, { force: true, recursive: true })
  })
  const dir = path.join(home, 'plugins', 'example')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ name: 'example', title: 'Example', version: '1', main: 'index.js' }))
  const write = (code) => fs.writeFileSync(path.join(dir, 'index.js'), code)
  write("export default api=>api.addAdapter({vendor:'first',found:()=>true,scan:()=>[]})")
  return { plugins, dir, write, home }
}

test('approval covers contents and names, re-enable imports new code', async (t) => {
  const { plugins, dir, write } = setup(t)
  const { adapters, runners } = await plugins.load()
  assert.deepEqual(adapters, [])
  fs.writeFileSync(path.join(dir, 'one'), 'data')
  await plugins.enable('example')
  assert.equal(adapters[0].vendor, 'first')
  fs.renameSync(path.join(dir, 'one'), path.join(dir, 'two'))
  assert.equal(plugins.list()[0].changed, true)
  await plugins.load()
  assert.deepEqual(adapters, [])
  await plugins.enable('example')
  write("export default api=>api.addRunner('second',{command:'example',build(){},parse(){return 1}},{label:'Second'})")
  await plugins.load()
  assert.deepEqual(runners, {})
  await plugins.enable('example')
  assert.equal(runners.second.parse(), 1)
  plugins.disable('example')
  assert.deepEqual(runners, {})
  await assert.rejects(plugins.enable('../example'))
})

test('throwing plugins lose registrations until explicitly enabled again', async (t) => {
  const { plugins, write } = setup(t)
  write("export default api=>{api.on('done',async()=>{throw Error('oops')});api.addAdapter({vendor:'example',found:()=>true,scan:()=>[]})}")
  await plugins.enable('example')
  await plugins.emit({ type: 'done' })
  assert.equal(plugins.list()[0].error, 'oops')
  assert.deepEqual((await plugins.load()).adapters, [])
  write("export default ()=>{throw Error('bad init')}")
  assert.equal((await plugins.enable('example')).error, 'bad init')
})

test('plugins cannot include symbolic links or junctions', async (t) => {
  const { plugins, dir, home } = setup(t)
  fs.symlinkSync(home, path.join(dir, 'outside'), 'junction')
  await assert.rejects(plugins.enable('example'))
  assert.ok(plugins.list()[0].error)
})
