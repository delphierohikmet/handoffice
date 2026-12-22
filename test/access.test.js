import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Access } from '../src/access.js'

test('credential or proxy always takes precedence over loopback', () => {
  const access = new Access(null, { token: 'device' })
  const who = (headers) => access.who({ headers }, { local: true })
  assert.deepEqual(who({}), { id: 'local', name: 'you', role: 'owner', local: true })
  for (const header of ['forwarded', 'via', 'x-forwarded-port']) assert.equal(who({ [header]: '' }), null)
  for (const cookie of ['handoffice=', 'handoffice=%', 'handoffice=unknown']) assert.equal(who({ cookie }), null)
  assert.equal(who({ cookie: 'handoffice=device' }).local, false)
  assert.equal(who({ authorization: 'bad', cookie: 'handoffice=device' }), null)
  const { token } = access.invite({ name: 'Alex', role: 'viewer' })
  assert.equal(who({ cookie: 'a=b; handoffice=' + token }).role, 'viewer')
})

test('hashed invites persist, rotate and revoke across instances', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'people-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const access = new Access(home)
  const other = new Access(home)
  const who = (token) => other.who({ headers: { authorization: 'Bearer ' + token } })
  const { person, token } = access.invite({ name: 'Alex', role: 'member' })
  assert.deepEqual(other.people(), [person])
  const file = join(home, 'people.json')
  assert.equal(readFileSync(file, 'utf8').includes(token), false)
  assert.equal(who(token).name, 'Alex')
  assert.ok(access.people()[0].lastSeenAt)
  assert.throws(() => access.setRole(person.id, 'admin'))
  access.setRole(person.id, 'owner')
  const replacement = access.rotate(person.id)
  assert.equal(who(token), null)
  assert.equal(who(replacement).role, 'owner')
  access.remove(person.id)
  assert.equal(who(replacement), null)
  writeFileSync(file, '{')
  assert.equal(who(token), null)
  assert.deepEqual(other.people(), [])
})
