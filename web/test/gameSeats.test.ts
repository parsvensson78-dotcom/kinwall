// node --test test/ (npm test). Who sits where in the Games activity.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seatsFor, seatsKey, BOT, GUEST } from '../src/gameSeats.ts'

test('seats: chess and checkers are two people against each other, else one against the assistant', () => {
  assert.deepEqual(seatsFor('chess', ['sam', 'leo'], true), ['sam', 'leo'])
  assert.deepEqual(seatsFor('checkers', ['maya'], false), ['maya', BOT])
  assert.deepEqual(seatsFor('chess', [], true), [GUEST, BOT])
  assert.deepEqual(seatsFor('chess', ['a', 'b', 'c'], false), ['a', 'b']) // the first two picked
})

test('seats: vändtia has two to four, with the assistant when picked or when only one person plays', () => {
  assert.deepEqual(seatsFor('cards', ['leo'], false), ['leo', BOT])
  assert.deepEqual(seatsFor('cards', ['a', 'b'], false), ['a', 'b'])
  assert.deepEqual(seatsFor('cards', ['a', 'b', 'c'], true), ['a', 'b', 'c', BOT])
  assert.deepEqual(seatsFor('cards', ['a', 'b', 'c', 'd'], true), ['a', 'b', 'c', BOT]) // four at most
  assert.deepEqual(seatsFor('cards', ['a', 'b', 'c', 'd', 'e'], false), ['a', 'b', 'c', 'd'])
  assert.deepEqual(seatsFor('cards', ['a', 'a'], false), ['a', BOT])
})

test('seats: each line-up keeps its own game', () => {
  assert.equal(seatsKey('chess', ['sam', BOT]), 'sam+bot:chess')
  assert.notEqual(seatsKey('cards', ['a', 'b']), seatsKey('cards', ['b', 'a']))
})
