import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gameLink, readGameLink } from '../src/gameLink.ts'
import { quietAfter } from '../src/talkMode.ts'

test('gameLink: the assistant opens a game for the child who asked', () => {
  assert.equal(gameLink({ game: 'chess', memberId: 'm 1' }), '#/activities/games?game=chess&player=m+1')
  assert.equal(gameLink({ game: 'cards', memberId: null }), '#/activities/games?game=cards')
})

test('readGameLink: only a games link with a game it knows', () => {
  assert.deepEqual(readGameLink('#/activities/games?game=checkers&player=m1'), { game: 'checkers', memberId: 'm1' })
  assert.deepEqual(readGameLink(gameLink({ game: 'chess', memberId: 'm 1' })), { game: 'chess', memberId: 'm 1' })
  assert.deepEqual(readGameLink('#/activities/games?game=cards'), { game: 'cards', memberId: null })
  assert.equal(readGameLink('#/activities/games'), null)
  assert.equal(readGameLink('#/activities/games?game=poker&player=m1'), null)
  assert.equal(readGameLink('#/home?game=chess'), null)
})

test('quietAfter: a game it opened needs no more words, the screen shows it', () => {
  assert.equal(quietAfter('open_game', 'Opened chess for Maya on the screen.'), true)
  assert.equal(quietAfter('open_game', 'Opened the games on the screen: ask them to tap their name, then chess.'), false)
  assert.equal(quietAfter('open_game', 'Error: unknown game.'), false)
})
