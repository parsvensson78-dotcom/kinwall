// node --test test/ (npm test). Tic-tac-toe's rules and bot (Activities → Games).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { empty, play, result, turn, botMove, winningLine, blocked, free, type Grid } from '../src/tictactoe.ts'

const grid = (s: string): Grid => [...s].map(c => (c === 'X' ? 0 : c === 'O' ? 1 : null))

test('tic-tac-toe: three in a row wins, a full grid without one is a draw', () => {
  assert.equal(result(grid('XXXOO....')), 0)
  assert.deepEqual(winningLine(grid('O.XO.XO..')), [0, 3, 6])
  assert.equal(result(grid('X...X...X')), 0)
  assert.equal(result(grid('XOXXOOOXX')), 'draw')
  assert.equal(result(empty()), null)
})

test('tic-tac-toe: turns alternate from whoever starts, and a taken square stays taken', () => {
  assert.equal(turn(empty(), 0), 0)
  assert.equal(turn(empty(), 1), 1)
  const g = play(empty(), 4, 0)!
  assert.equal(turn(g, 0), 1)
  assert.equal(play(g, 4, 1), null)
  assert.equal(play(grid('XXXOO....'), 8, 1), null) // over
})

test('tic-tac-toe: the bot wins when it can and blocks above easy', () => {
  for (const level of ['medium', 'hard'] as const) {
    assert.equal(botMove(grid('OO.XX....'), 1, level, () => 0.99), 2) // win beats block
    assert.equal(botMove(grid('XX..O....'), 1, level, () => 0.99), 2) // block
  }
  assert.ok(blocked(grid('XX..O....'), 2, 1))
})

test('tic-tac-toe: hard never loses, whoever starts', () => {
  // Every line of play by the other side against the hard bot.
  const explore = (g: Grid, bot: 0 | 1, first: 0 | 1): void => {
    const r = result(g)
    if (r !== null) { assert.notEqual(r, 1 - bot, g.join(',')); return }
    const who = turn(g, first)
    if (who === bot) explore(play(g, botMove(g, bot, 'hard', () => 0), bot)!, bot, first)
    else for (const i of free(g)) explore(play(g, i, who)!, bot, first)
  }
  explore(empty(), 1, 0)
  explore(empty(), 1, 1)
})
