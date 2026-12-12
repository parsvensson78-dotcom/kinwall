// node --test test/ (npm test). Vändtia's rules and bot (the Games activity).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deal, play, playBlind, pickUp, botTurn, playable, source, fits, cardsLeft, type State, type Card, type Seat } from '../src/vandtia.ts'

const c = (r: number, s = 0): Card => ({ r, s })
const seat = (hand: Card[] = [], up: Card[] = [], down: Card[] = []): Seat => ({ hand, up, down })
const table = (seats: Seat[], over: Partial<State> = {}): State => ({ deck: [], pile: [], burned: 0, seats, turn: 0, winner: null, last: null, ...over })

test('vändtia: the deal gives everyone three of each, for two to four players', () => {
  for (const n of [2, 3, 4]) {
    const s = deal(n)
    assert.equal(s.seats.length, n)
    for (const p of s.seats) assert.deepEqual([p.hand.length, p.up.length, p.down.length], [3, 3, 3])
    assert.equal(s.deck.length, 52 - 9 * n)
    assert.equal(s.turn, 0)
  }
  assert.equal(deal(7).seats.length, 4)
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
      let g = deal(n, [n - 1], level)
      let turns = 0
      while (g.winner === null && turns < 5000) { g = botTurn(g, level); turns++ }
      assert.ok(turns < 5000, `${n} players, ${level}: never ended`)
      assert.equal(cardsLeft(g, g.winner!), 0)
    }
  }
})
