// node --test test/ (npm test). Vändtia's rules and bot (the Games activity).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deal, play, playBlind, pickUp, tryLuck, swap, doneSwapping, normalize, botTurn, playable, source, fits, cardsLeft, type State, type Card, type Seat } from '../src/vandtia.ts'

const c = (r: number, s = 0): Card => ({ r, s })
const seat = (hand: Card[] = [], up: Card[] = [], down: Card[] = []): Seat => ({ hand, up: up.map(x => [x]), down })
const table = (seats: Seat[], over: Partial<State> = {}): State => ({ deck: [], pile: [], burned: 0, seats, turn: 0, winner: null, last: null, ...over })

test('vändtia: the deal gives everyone three of each, for two to four players, and the people swap first', () => {
  for (const n of [2, 3, 4]) {
    const s = deal(n)
    assert.equal(s.seats.length, n)
    for (const p of s.seats) assert.deepEqual([p.hand.length, p.up.length, p.up.flat().length, p.down.length], [3, 3, 3, 3])
    assert.equal(s.deck.length, 52 - 9 * n)
    assert.equal(s.turn, 0)
    assert.equal(s.swapping, true)
  }
  assert.equal(deal(7).seats.length, 4)
  const botFirst = deal(3, [0], 'medium')
  assert.equal(botFirst.turn, 1) // the bot has swapped already
  assert.equal(deal(2, [0, 1]).swapping, false)
})

test('vändtia: before the game, swap a hand card for a stack or stack the same rank, and draw back up', () => {
  const s = table([seat([c(5), c(9), c(4)], [c(9, 1), c(12), c(3)]), seat([c(6)])], { swapping: true, deck: [c(7), c(8)] })
  const stacked = swap(s, 0, c(9), 0)!
  assert.deepEqual(stacked.seats[0].up[0].map(x => x.r), [9, 9])
  assert.equal(stacked.seats[0].hand.length, 3) // drew a 7
  const up = swap(stacked, 0, c(4), 0)! // the pair of 9s up into the hand
  assert.deepEqual(up.seats[0].up[0], [c(4)])
  assert.equal(up.seats[0].hand.length, 4)
  assert.equal(play(up, 0, [c(5)]), null) // not while swapping
  assert.equal(swap(up, 1, c(6), 0), null) // not their turn
  const second = doneSwapping(up, 0)!
  assert.deepEqual([second.swapping, second.turn], [true, 1])
  const playing = doneSwapping(second, 1)!
  assert.equal(playing.swapping, false)
  assert.equal(playing.turn, 0)
  assert.equal(normalize({ ...s, seats: [{ hand: [], up: [c(5)] as unknown as Card[][], down: [] }] }).seats[0].up[0][0].r, 5)
})

test('vändtia: equal or higher fits; 2 and 10 fit on anything, and anything fits on a 2', () => {
  assert.ok(fits(7, [c(7)]))
  assert.ok(!fits(6, [c(7)]))
  assert.ok(fits(2, [c(14)]))
  assert.ok(fits(10, [c(14)]))
  assert.ok(fits(3, [c(9), c(2)]))
})

test('vändtia: playing draws back up to three and passes the turn round the table', () => {
  const s = table([seat([c(6), c(6, 1), c(9)], [c(13)], [c(8)]), seat([c(4)]), seat([c(5)])], { deck: [c(4), c(5)], pile: [c(3)] })
  const next = play(s, 0, [c(6), c(6, 1)])!
  assert.equal(next.pile.length, 3)
  assert.equal(next.seats[0].hand.length, 3)
  assert.equal(next.deck.length, 0)
  assert.equal(next.turn, 1)
  assert.equal(play(s, 0, [c(6), c(9)]), null) // two ranks at once
  assert.equal(play(s, 1, [c(4)]), null) // not their turn
  const third = table([seat([c(3)]), seat([c(4)]), seat([c(9), c(9, 1)])], { turn: 2 })
  assert.equal(play(third, 2, [c(9)])!.turn, 0)
})

test('vändtia: after a 2 the same player goes again', () => {
  const s = table([seat([c(2), c(3)], [], [c(4)]), seat([c(4)])], { pile: [c(13)] })
  const next = play(s, 0, [c(2)])!
  assert.equal(next.last?.kind, 'two')
  assert.equal(next.turn, 0)
  assert.equal(play(next, 0, [c(3)])!.turn, 1)
})

test('vändtia: a 10 or four of a kind turns the pile away and the same player goes again', () => {
  const s = table([seat([c(10), c(3)], [], [c(4)]), seat([c(4)])], { pile: [c(5), c(8)] })
  const burned = play(s, 0, [c(10)])!
  assert.equal(burned.pile.length, 0)
  assert.equal(burned.burned, 3)
  assert.equal(burned.turn, 0)
  const four = table([seat([c(8, 2), c(8, 3), c(3)]), seat([c(4)])], { pile: [c(8, 0), c(8, 1)] })
  const after = play(four, 0, [c(8, 2), c(8, 3)])!
  assert.equal(after.last?.kind, 'burn')
  assert.equal(after.turn, 0)
})

test('vändtia: nothing fits: try the top of the deck, played if it fits, else taken with the pile', () => {
  const s = table([seat([c(5)]), seat([c(4)])], { pile: [c(13)], deck: [c(14), c(3)] })
  const lucky = tryLuck(s, 0)!
  assert.equal(lucky.last?.kind, 'lucky')
  assert.equal(lucky.pile.length, 2)
  assert.equal(lucky.turn, 1)
  const unlucky = tryLuck({ ...s, deck: [c(3)] }, 0)!
  assert.equal(unlucky.last?.kind, 'unlucky')
  assert.equal(unlucky.seats[0].hand.length, 3) // the 5, the king and the 3
  assert.equal(unlucky.turn, 1)
  assert.equal(tryLuck({ ...s, deck: [] }, 0), null)
  assert.equal(tryLuck(table([seat([c(5)]), seat()], { pile: [c(3)], deck: [c(4)] }), 0), null) // the 5 fits
})

test('vändtia: take the pile only when nothing fits', () => {
  const s = table([seat([c(5)]), seat([c(4)])], { pile: [c(13)] })
  assert.deepEqual(playable(s, 0), [])
  const next = pickUp(s, 0)!
  assert.equal(next.seats[0].hand.length, 2)
  assert.equal(next.turn, 1)
  assert.equal(pickUp(table([seat([c(5)]), seat()], { pile: [c(3)] }), 0), null)
})

test('vändtia: face-up after the hand, then blind; a blind miss takes the pile; no cards left wins', () => {
  const s = table([seat([], [], [c(4), c(12)]), seat([c(3)])], { pile: [c(9)] })
  assert.equal(source(s, 0), 'down')
  const miss = playBlind(s, 0, 0)!
  assert.equal(miss.last?.kind, 'blindMiss')
  assert.equal(miss.seats[0].hand.length, 2)
  const hit = playBlind(table([seat([], [], [c(12)]), seat([c(3)])], { pile: [c(9)] }), 0, 0)!
  assert.equal(hit.winner, 0)
})

test('vändtia: the bot plays its lowest rank and saves 2s and 10s; whole games always end', () => {
  const s = table([seat([c(3)]), seat([c(2), c(10), c(6), c(6, 1), c(9)])], { turn: 1, pile: [c(4)] })
  const next = botTurn(s, 'medium')
  assert.deepEqual(next.pile.slice(-2).map(x => x.r), [6, 6])
  for (const n of [2, 3, 4]) {
    for (const level of ['medium', 'hard'] as const) {
      let g = deal(n, Array.from({ length: n }, (_, i) => i), level)
      let turns = 0
      while (g.winner === null && turns < 5000) { g = botTurn(g, level); turns++ }
      assert.ok(turns < 5000, `${n} players, ${level}: never ended`)
      assert.equal(cardsLeft(g, g.winner!), 0)
    }
  }
})
