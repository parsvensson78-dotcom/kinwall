import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isOpen, onOpenChange, opened, whenAwake } from '../src/screenState.ts'

test('a sheet, the assistant and a screensaver count while open, each by itself', () => {
  assert.equal(isOpen('sheet'), false)
  const a = opened('sheet')
  const b = opened('sheet')
  assert.equal(isOpen('sheet'), true)
  assert.equal(isOpen('talk'), false)
  a()
  assert.equal(isOpen('sheet'), true, 'the other sheet is still open')
  b()
  assert.equal(isOpen('sheet'), false)
})

test('closing twice counts once', () => {
  const close = opened('talk')
  const other = opened('talk')
  close(); close()
  assert.equal(isOpen('talk'), true)
  other()
  assert.equal(isOpen('talk'), false)
})

test('listeners hear every change until they stop listening', () => {
  let heard = 0
  const stop = onOpenChange(() => { heard++ })
  const close = opened('sheet')
  close()
  assert.equal(heard, 2)
  stop()
  opened('sheet')()
  assert.equal(heard, 2)
})

test('what pauses behind a screensaver catches up the moment it goes', () => {
  let caught = 0
  const stop = whenAwake(() => { caught++ })
  const rest = opened('rest')
  opened('sheet')() // other changes while resting: nothing
  assert.equal(caught, 0)
  rest()
  assert.equal(caught, 1)
  opened('sheet')() // awake already: nothing
  assert.equal(caught, 1)
  stop()
})
