// node --test test/ (npm test). Vändtia's rules and bot (the Games activity).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deal, play, playBlind, pickUp, botTurn, playable, source, fits, cardsLeft, type State, type Card } from '../src/vandtia.ts'

const c = (r: number, s = 0): Card => ({ r, s })
const table = (over: Partial<State> = {}): State => ({ deck: [], pile: [], burned: 0, you: { hand: [], up: [], down: [] }, bot: { hand: [], up: [], down: [] }, turn: 'you', winner: null, last: null, ...over })

test('vändtia: the deal gives three of each and keeps 34 in the deck', () => {
  const s = deal()
  for (const w of ['you', 'bot'] as const) assert.deepEqual([s[w].hand.length, s[w].up.length, s[w].down.length], [3, 3, 3])
  assert.equal(s.deck.length, 34)
  assert.equal(s.turn, 'you')
})

test('vändtia: equal or higher fits; 2 and 10 fit on anything, and anything fits on a 2', () => {
  assert.ok(fits(7, [c(7)]))
  assert.ok(!fits(6, [c(7)]))
  assert.ok(fits(2, [c(14)]))
  assert.ok(fits(10, [c(14)]))
  assert.ok(fits(3, [c(9), c(2)]))
})

test('vändtia: playing draws back up to three and passes the turn', () => {
  const s = table({ deck: [c(4), c(5)], pile: [c(3)], you: { hand: [c(6), c(6, 1), c(9)], up: [c(13)], down: [c(8)] }, bot: { hand: [c(4)], up: [], down: [] } })
  const next = play(s, 'you', [c(6), c(6, 1)])!
  assert.equal(next.pile.length, 3)
  assert.equal(next.you.hand.length, 3)
  assert.equal(next.deck.length, 0)
  assert.equal(next.turn, 'bot')
  assert.equal(play(s, 'you', [c(6), c(9)]), null) // two ranks at once
  assert.equal(play(s, 'bot', [c(4)]), null) // not its turn
})

test('vändtia: a 10 or four of a kind turns the pile away and the same player goes again', () => {
  const s = table({ pile: [c(5), c(8)], you: { hand: [c(10), c(3)], up: [], down: [c(4)] }, bot: { hand: [c(4)], up: [], down: [] } })
  const burned = play(s, 'you', [c(10)])!
  assert.equal(burned.pile.length, 0)
  assert.equal(burned.burned, 3)
  assert.equal(burned.turn, 'you')
  const four = table({ pile: [c(8, 0), c(8, 1)], you: { hand: [c(8, 2), c(8, 3), c(3)], up: [], down: [] }, bot: { hand: [c(4)], up: [], down: [] } })
  const after = play(four, 'you', [c(8, 2), c(8, 3)])!
  assert.equal(after.last?.kind, 'burn')
  assert.equal(after.turn, 'you')
})

test('vändtia: take the pile only when nothing fits', () => {
  const s = table({ pile: [c(13)], you: { hand: [c(5)], up: [], down: [] }, bot: { hand: [c(4)], up: [], down: [] } })
  assert.deepEqual(playable(s, 'you'), [])
  const next = pickUp(s, 'you')!
  assert.equal(next.you.hand.length, 2)
  assert.equal(next.turn, 'bot')
  assert.equal(pickUp(table({ pile: [c(3)], you: { hand: [c(5)], up: [], down: [] } }), 'you'), null)
})

test('vändtia: face-up after the hand, then blind; a blind miss takes the pile; no cards left wins', () => {
  const s = table({ pile: [c(9)], you: { hand: [], up: [], down: [c(4), c(12)] }, bot: { hand: [c(3)], up: [], down: [] } })
  assert.equal(source(s, 'you'), 'down')
  const miss = playBlind(s, 'you', 0)!
  assert.equal(miss.last?.kind, 'blindMiss')
  assert.equal(miss.you.hand.length, 2)
  const hit = playBlind(table({ pile: [c(9)], you: { hand: [], up: [], down: [c(12)] }, bot: { hand: [c(3)], up: [], down: [] } }), 'you', 0)!
  assert.equal(hit.winner, 'you')
})

test('vändtia: the bot plays its lowest rank and saves 2s and 10s; a whole game always ends', () => {
  const s = table({ turn: 'bot', pile: [c(4)], bot: { hand: [c(2), c(10), c(6), c(6, 1), c(9)], up: [], down: [] }, you: { hand: [c(3)], up: [], down: [] } })
  const next = botTurn(s, 'medium')
  assert.deepEqual(next.pile.slice(-2).map(x => x.r), [6, 6])
  for (const level of ['easy', 'medium', 'hard'] as const) {
    let g = deal(level)
    let turns = 0
    while (!g.winner && turns < 2000) {
      // The player's turns are played by the medium bot from the other side of the table.
      g = g.turn === 'bot' ? botTurn(g, level) : swap(botTurn(swap(g), 'medium'))
      turns++
    }
    assert.ok(turns < 2000, `${level} never ended`)
    assert.equal(cardsLeft(g, g.winner!), 0)
  }
})

/** The table seen from the other side (so the bot's rules can play the player's turns too). */
function swap(g: State): State {
  return { ...g, you: g.bot, bot: g.you, turn: g.turn === 'bot' ? 'you' : 'bot', winner: g.winner ? (g.winner === 'bot' ? 'you' : 'bot') : null, last: null }
}
