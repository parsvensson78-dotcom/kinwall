// node --test test/ (npm test). Othello's rules and bot (Activities → Games).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startBoard, legalMoves, play, flips, count, nextTurn, result, botMove, type Board } from '../src/othello.ts'

const empty = (): Board => Array.from({ length: 64 }, () => null)
const sq = (r: number, c: number) => r * 8 + c

test('othello: the opening has two discs each and four moves for black', () => {
  const b = startBoard()
  assert.deepEqual(count(b), [2, 2])
  assert.deepEqual(legalMoves(b, 0).sort((x, y) => x - y), [sq(2, 3), sq(3, 2), sq(4, 5), sq(5, 4)])
})

test('othello: a move flips every line it shuts, in all directions', () => {
  const b = empty()
  b[sq(3, 3)] = 0
  b[sq(3, 4)] = 1; b[sq(3, 5)] = 1 // a row of two to the right
  b[sq(4, 4)] = 1 // a diagonal
  b[sq(5, 5)] = 0
  b[sq(3, 6)] = null
  const at = sq(3, 6)
  assert.deepEqual(flips(b, at, 0).sort(), [sq(3, 4), sq(3, 5)].sort())
  const after = play(b, at, 0)!
  assert.deepEqual(count(after), [5, 1])
  assert.equal(play(b, sq(0, 0), 0), null) // flips nothing
  assert.equal(play(after, at, 1), null) // taken
})

test('othello: a side with no move passes, and the game ends when neither can move', () => {
  const b = empty()
  b[sq(0, 0)] = 0; b[sq(0, 1)] = 1 // black could play (0,2); white has nothing
  assert.equal(nextTurn(b, 0), 0) // white passes back to black
  const over = play(b, sq(0, 2), 0)!
  assert.equal(nextTurn(over, 0), null)
  assert.equal(result(over), 0)
})

test('othello: the bot takes a corner when it can, and stays legal and quick at every level', () => {
  const b = empty()
  b[sq(0, 1)] = 0; b[sq(0, 2)] = 1; b[sq(1, 1)] = 0; b[sq(2, 2)] = 1 // white can take a1 (0,0)
  b[sq(3, 4)] = 0; b[sq(3, 5)] = 1 // and something worse
  assert.equal(botMove(b, 1, 'hard', () => 0.99), sq(0, 0))
  for (const level of ['easy', 'medium', 'hard'] as const) {
    let board = startBoard()
    let who: 0 | 1 | null = 0
    let worst = 0
    while (who !== null) {
      const t0 = Date.now()
      const m = botMove(board, who, level)
      worst = Math.max(worst, Date.now() - t0)
      assert.ok(legalMoves(board, who).includes(m))
      board = play(board, m, who)!
      who = nextTurn(board, who)
    }
    assert.ok(worst < 3000, `${level}: ${worst} ms`)
    const [black, white] = count(board)
    assert.ok(black + white <= 64)
  }
})
