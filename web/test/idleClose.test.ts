import { test } from 'node:test'
import assert from 'node:assert/strict'
import { idleCloser } from '../src/idleClose.ts'

test('idleClose: closes once nobody has touched it for the wait', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let closed = 0
  idleCloser(5000, () => closed++)
  t.mock.timers.tick(4999)
  assert.equal(closed, 0)
  t.mock.timers.tick(1)
  assert.equal(closed, 1)
})

test('idleClose: every tap starts the wait again, so it stays open while someone is using it', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let closed = 0
  const c = idleCloser(5000, () => closed++)
  for (let i = 0; i < 5; i++) { t.mock.timers.tick(4000); c.poke() }
  assert.equal(closed, 0)
  t.mock.timers.tick(5000)
  assert.equal(closed, 1)
})

test('idleClose: stopped, it never closes', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let closed = 0
  const c = idleCloser(5000, () => closed++)
  c.stop()
  c.poke()
  t.mock.timers.tick(10000)
  assert.equal(closed, 0)
})
