import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Chess } from 'chess.js'
import { think } from '../src/botThink.ts'
import { thinkAside } from '../src/botAside.ts'
import { legalMoves, startBoard } from '../src/checkers.ts'

test('a chess move comes back as chess.js takes it, and is legal', () => {
  const game = new Chess()
  const m = think({ game: 'chess', fen: game.fen(), elo: 800 }, () => 0.5)
  assert.ok(m)
  assert.deepEqual(Object.keys(m).sort(), ['from', 'to'])
  assert.ok(game.move(m), 'chess.js plays it')
})

test('a pawn reaching the end comes back with its promotion', () => {
  const m = think({ game: 'chess', fen: '8/P6k/8/8/8/8/8/K7 w - - 0 1', elo: 1800 }, () => 0) // promoting is the first of its best moves
  assert.equal(m?.promotion, 'q')
})

test('no move when the game is over', () => {
  // Black is mated.
  assert.equal(think({ game: 'chess', fen: 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3', elo: 1200 }), null)
})

test('a checkers move is one of the legal ones', () => {
  const board = startBoard()
  const m = think({ game: 'checkers', board, level: 'medium' }, () => 0.5)
  assert.ok(m)
  assert.ok(legalMoves(board, 'k').some(x => JSON.stringify(x) === JSON.stringify(m)))
})

test('without a worker (here, in Node) the move is worked out on the page, as before', async () => {
  const m = await thinkAside({ game: 'checkers', board: startBoard(), level: 'easy' })
  assert.ok(m)
})
