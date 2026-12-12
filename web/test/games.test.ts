// node --test test/ (npm test). The Games activity's checkers rules and both bots.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Chess } from 'chess.js'
import { startBoard, legalMoves, play, botMove, winner, target, count, type Board, type Piece } from '../src/checkers.ts'
import { chessBotMove, styleFor } from '../src/chessBot.ts'

const empty = (): Board => Array.from({ length: 64 }, () => null)
const P = (king = false): Piece => ({ side: 'p', king })
const K = (king = false): Piece => ({ side: 'k', king })
const sq = (r: number, c: number) => r * 8 + c

test('checkers: the opening has 12 pieces each and 7 moves for the player', () => {
  const b = startBoard()
  assert.deepEqual(count(b), { p: 12, k: 12 })
  assert.equal(legalMoves(b, 'p').length, 7)
  assert.ok(legalMoves(b, 'p').every(m => Math.floor(target(m) / 8) === 4)) // one step up
})

test('checkers: taking is a must, and a jump goes on while it can', () => {
  const b = empty()
  b[sq(6, 1)] = P(); b[sq(5, 2)] = K(); b[sq(3, 4)] = K(); b[sq(7, 6)] = P()
  const moves = legalMoves(b, 'p')
  assert.equal(moves.length, 1) // the plain step with the other piece isn't allowed
  assert.deepEqual(moves[0].path, [sq(4, 3), sq(2, 5)])
  assert.deepEqual(moves[0].taken, [sq(5, 2), sq(3, 4)])
  const after = play(b, moves[0])
  assert.deepEqual(count(after), { p: 2, k: 0 })
  assert.equal(winner(after, 'k'), 'p')
})

test('checkers: men only move and take forward; reaching the far row crowns, and a king goes both ways', () => {
  const b = empty()
  b[sq(1, 2)] = P(); b[sq(2, 3)] = K() // a bot piece behind the player's: can't be taken backward
  const moves = legalMoves(b, 'p')
  assert.ok(moves.every(m => m.taken.length === 0))
  const crown = moves.find(m => target(m) === sq(0, 1))!
  assert.ok(crown.crowned)
  const kinged = play(b, crown)
  assert.equal(kinged[sq(0, 1)]?.king, true)
  const king = empty(); king[sq(3, 3)] = P(true)
  assert.equal(legalMoves(king, 'p').length, 4)
})

test('checkers: the bot takes a free piece and stays legal at every level', () => {
  const b = empty()
  b[sq(2, 1)] = K(); b[sq(3, 2)] = P(); b[sq(7, 0)] = P()
  for (const level of ['easy', 'medium', 'hard'] as const) {
    const m = botMove(b, level, () => 0.99)!
    assert.deepEqual(m.taken, [sq(3, 2)])
  }
  let board = startBoard()
  for (let i = 0; i < 20; i++) {
    const m = botMove(board, 'hard')
    if (!m) break
    assert.ok(legalMoves(board, 'k').some(x => x.from === m.from && target(x) === target(m)))
    board = play(board, m)
    const reply = legalMoves(board, 'p')[0]
    if (!reply) break
    board = play(board, reply)
  }
})

test('chess bot: mates in one when it can, at every level', () => {
  // Black to move, Qh4# is there (fool's mate).
  const fen = 'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2'
  for (const elo of [400, 1000, 1800]) assert.equal(chessBotMove(fen, elo, () => 0.5)?.san, 'Qh4#')
})

test('chess bot: from 1000 up it takes a hanging queen', () => {
  const fen = 'rnb1kbnr/pppp1ppp/8/4p3/4P2q/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3' // Nf3xh4
  for (const elo of [1000, 1400, 1800]) assert.equal(chessBotMove(fen, elo, () => 0.99)?.to, 'h4')
})

test('chess bot: a move from the opening is legal and quick at the hardest level', () => {
  const game = new Chess()
  game.move('e4')
  const t0 = Date.now()
  const m = chessBotMove(game.fen(), 1800)!
  assert.ok(Date.now() - t0 < 4000, `took ${Date.now() - t0} ms`)
  assert.ok(game.moves().includes(m.san))
})

test('chess bot: a rating picks the nearest step, and higher looks further ahead', () => {
  assert.equal(styleFor(1000).depth, 2)
  assert.deepEqual(styleFor(1090), styleFor(1000))
  assert.ok(styleFor(1800).depth > styleFor(400).depth)
  assert.equal(styleFor(5000).slack, 0)
})
