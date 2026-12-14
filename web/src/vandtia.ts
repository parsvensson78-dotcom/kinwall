// Vändtia (a Swedish card game) for the Games activity: the rules and a small bot, all on this
// screen, by the family's own rules. Each player gets three cards face down, three face up on them
// and three in hand; the rest is the deck. Before the game, each in turn may swap: a hand card for a
// face-up stack, or a hand card onto a face-up card of the same rank (a stack). A hand left with
// fewer than three draws back up from the deck, so swapping a stack up starts you with more than
// three. Then play one card, or several of the same rank, at least as high as the pile's top card
// (ace is high), and draw back up to three while the deck lasts. A 2 goes on anything and starts the
// pile over; a 10 goes on anything and turns the pile away ("vänder"), and so do four of the same
// rank in a row; after a 2 or a 10 (or four in a row) the same player goes again. Nothing fits: try
// your luck with the deck's top card (played if it fits, else taken with the pile) or take the
// whole pile. With an empty hand and deck, play from the face-up cards, then the face-down ones
// blind (a blind card that doesn't fit is taken with the pile). First with no cards left wins.
// Two to four players, any of them the bot; seats are numbered from 0 and take turns in that order.

export type Card = { r: number; s: number } // r 2..14 (11 jack, 12 queen, 13 king, 14 ace), s 0..3 (♠ ♥ ♦ ♣)
export type Who = number // a seat
/** `up` is three face-up stacks (one per face-down card; a stack holds one rank, empty once played). */
export type Seat = { hand: Card[]; up: Card[][]; down: Card[] }
export type Source = 'hand' | 'up' | 'down'
/** What just happened, for the screen and the assistant's lines. */
export type Happened = { who: Who; kind: 'play' | 'burn' | 'two' | 'pickup' | 'blindMiss' | 'lucky' | 'unlucky' | 'swap'; cards: Card[] }
/** `swapping`: before the game, while each player in turn swaps cards with the table (`turn` is whose). */
export type State = { deck: Card[]; pile: Card[]; burned: number; seats: Seat[]; turn: Who; winner: Who | null; last: Happened | null; swapping?: boolean }
export type Level = 'easy' | 'medium' | 'hard'

const next = (s: State, w: Who): Who => (w + 1) % s.seats.length
const HAND = 3

function shuffle<T>(xs: T[], rand: () => number): T[] {
  const a = xs.slice()
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] }
  return a
}

/** Worth for the bot when choosing what to keep: 2s and 10s count as the best cards. */
const keepWorth = (c: Card) => (c.r === 10 ? 16 : c.r === 2 ? 15 : c.r)

const upCards = (seat: Seat) => seat.up.flat()

/** A game saved before face-up stacks (one card per place) in today's shape. */
export function normalize(s: State): State {
  return { ...s, seats: s.seats.map(seat => ({ ...seat, up: (seat.up as unknown as (Card | Card[])[]).map(x => (Array.isArray(x) ? x : [x])) })) }
}

/** A new game for `players` (2–4) seats: dealt, the bot seats' swaps made (above easy), then the
 * people swap in seat order before seat 0 starts. */
export function deal(players: number, bots: Who[] = [], level: Level = 'medium', rand: () => number = Math.random): State {
  const deck = shuffle(Array.from({ length: 52 }, (_, i) => ({ r: (i % 13) + 2, s: Math.floor(i / 13) })), rand)
  const take = (n: number) => deck.splice(0, n)
  const seats: Seat[] = Array.from({ length: Math.min(4, Math.max(2, players)) }, () => ({ down: take(3), up: take(3).map(c => [c]), hand: take(3) }))
  let s: State = { deck, pile: [], burned: 0, seats, turn: 0, winner: null, last: null, swapping: true }
  if (level !== 'easy') for (const b of bots) if (seats[b]) s = botSwap(s, b)
  const people = seats.map((_, i) => i).filter(i => !bots.includes(i))
  return people.length ? { ...s, turn: people[0] } : { ...s, swapping: false, turn: 0 }
}

/** Before the game: `who` puts hand card `card` on face-up place `slot`. Same rank: it goes on the
 * stack; otherwise it trades places with the whole stack, which goes to the hand. A hand of fewer
 * than three draws back up from the deck. */
export function swap(state: State, who: Who, card: Card, slot: number): State | null {
  if (!state.swapping || state.turn !== who) return null
  const s = clone(state)
  const seat = s.seats[who]
  const i = seat.hand.findIndex(x => same(x, card))
  const stack = seat.up[slot]
  if (i < 0 || !stack) return null
  const [c] = seat.hand.splice(i, 1)
  if (stack.length && stack[0].r === c.r) stack.push(c)
  else { seat.hand.push(...stack); seat.up[slot] = [c] }
  while (seat.hand.length < HAND && s.deck.length) seat.hand.push(s.deck.shift()!)
  s.last = { who, kind: 'swap', cards: [c] }
  return s
}

/** `who` is done swapping: the next person swaps, or the game starts with seat 0. */
export function doneSwapping(state: State, who: Who, bots: Who[] = []): State | null {
  if (!state.swapping || state.turn !== who) return null
  const next = state.seats.map((_, i) => i).find(i => i > who && !bots.includes(i))
  return next === undefined ? { ...state, swapping: false, turn: 0, last: null } : { ...state, turn: next }
}

/** The bot's swaps: its best cards face up (2s and 10s count as best), then same ranks stacked. */
function botSwap(state: State, who: Who): State {
  const s = clone(state)
  const seat = s.seats[who]
  const all = [...seat.hand, ...upCards(seat)].sort((x, y) => keepWorth(y) - keepWorth(x))
  seat.up = all.slice(0, 3).map(c => [c])
  seat.hand = all.slice(3)
  for (let n = 0; n < 8; n++) {
    const c = seat.hand.find(h => seat.up.some(st => st[0]?.r === h.r))
    if (!c) break
    seat.hand.splice(seat.hand.indexOf(c), 1)
    seat.up.find(st => st[0]?.r === c.r)!.push(c)
    while (seat.hand.length < HAND && s.deck.length) seat.hand.push(s.deck.shift()!)
  }
  return s
}

/** Where `who` plays from now: the hand, then the face-up cards, then the face-down ones. */
export function source(s: State, who: Who): Source | null {
  const seat = s.seats[who]
  return seat.hand.length ? 'hand' : upCards(seat).length ? 'up' : seat.down.length ? 'down' : null
}

/** Whether a card of rank `r` may go on the pile. */
export function fits(r: number, pile: Card[]): boolean {
  const top = pile[pile.length - 1]
  return !top || r === 2 || r === 10 || top.r === 2 || r >= top.r
}

/** The ranks `who` can play from their current source (not face-down: those are played blind). */
export function playable(s: State, who: Who): number[] {
  const src = source(s, who)
  if (src !== 'hand' && src !== 'up') return []
  const cards = src === 'hand' ? s.seats[who].hand : upCards(s.seats[who])
  return [...new Set(cards.filter(c => fits(c.r, s.pile)).map(c => c.r))].sort((a, b) => a - b)
}

const same = (a: Card, b: Card) => a.r === b.r && a.s === b.s
const clone = (s: State): State => JSON.parse(JSON.stringify(s)) as State

function afterPlay(s: State, who: Who, cards: Card[]): State {
  const seat = s.seats[who]
  while (seat.hand.length < HAND && s.deck.length) seat.hand.push(s.deck.shift()!)
  const p = s.pile
  const four = p.length >= 4 && p.slice(-4).every(c => c.r === p[p.length - 1].r)
  if (cards[0].r === 10 || four) {
    s.burned += p.length
    s.pile = []
    s.last = { who, kind: 'burn', cards }
  } else {
    s.last = { who, kind: cards[0].r === 2 ? 'two' : 'play', cards }
  }
  if (!seat.hand.length && !upCards(seat).length && !seat.down.length) { s.winner = who; return s }
  // After a 2, a 10 or four in a row, the same player goes again.
  if (s.last.kind === 'play') s.turn = next(s, who)
  return s
}

/** `who` plays `cards` (all one rank, from their hand or face-up cards); null when that isn't allowed. */
export function play(state: State, who: Who, cards: Card[]): State | null {
  const src = source(state, who)
  if (state.swapping || state.winner !== null || state.turn !== who || !cards.length || (src !== 'hand' && src !== 'up')) return null
  if (!cards.every(c => c.r === cards[0].r) || !fits(cards[0].r, state.pile)) return null
  const s = clone(state)
  const seat = s.seats[who]
  for (const c of cards) {
    const from = src === 'hand' ? seat.hand : seat.up.find(st => st.some(x => same(x, c)))
    const i = from ? from.findIndex(x => same(x, c)) : -1
    if (!from || i < 0) return null
    from.splice(i, 1)
  }
  s.pile.push(...cards)
  return afterPlay(s, who, cards)
}

/** `who` turns over face-down card `index`: played if it fits, else taken with the pile. */
export function playBlind(state: State, who: Who, index: number): State | null {
  if (state.swapping || state.winner !== null || state.turn !== who || source(state, who) !== 'down') return null
  const s = clone(state)
  const [card] = s.seats[who].down.splice(index, 1)
  if (!card) return null
  if (fits(card.r, s.pile)) { s.pile.push(card); return afterPlay(s, who, [card]) }
  s.seats[who].hand.push(...s.pile, card)
  s.pile = []
  s.last = { who, kind: 'blindMiss', cards: [card] }
  s.turn = next(s, who)
  return s
}

/** Nothing fits: `who` tries the deck's top card, played if it fits, else taken with the pile. */
export function tryLuck(state: State, who: Who): State | null {
  if (state.swapping || state.winner !== null || state.turn !== who || !state.deck.length || playable(state, who).length || source(state, who) === 'down') return null
  const s = clone(state)
  const card = s.deck.shift()!
  if (fits(card.r, s.pile)) {
    s.pile.push(card)
    const after = afterPlay(s, who, [card])
    if (after.last?.kind === 'play') after.last = { who, kind: 'lucky', cards: [card] }
    return after
  }
  s.seats[who].hand.push(...s.pile, card)
  s.pile = []
  s.last = { who, kind: 'unlucky', cards: [card] }
  s.turn = next(s, who)
  return s
}

/** `who` takes the whole pile, which they may only do when nothing fits. */
export function pickUp(state: State, who: Who): State | null {
  if (state.swapping || state.winner !== null || state.turn !== who || playable(state, who).length || source(state, who) === 'down') return null
  const s = clone(state)
  s.seats[who].hand.push(...s.pile)
  const taken = s.pile
  s.pile = []
  s.last = { who, kind: 'pickup', cards: taken }
  s.turn = next(s, who)
  return s
}

/** The turn of the seat to move, played by the bot's rules, whatever it has to do (it tries its luck with the deck before taking the pile). Above easy: its lowest cards first (all of a rank), 2s and
 * 10s kept for when nothing else fits, and on hard a 10 to turn away a big pile. */
export function botTurn(state: State, level: Level, rand: () => number = Math.random): State {
  const me = state.turn
  const src = source(state, me)
  if (src === 'down') return playBlind(state, me, Math.floor(rand() * state.seats[me].down.length))!
  const ranks = playable(state, me)
  if (!ranks.length) return tryLuck(state, me) ?? pickUp(state, me)!
  const cards = src === 'hand' ? state.seats[me].hand : upCards(state.seats[me])
  let rank: number
  if (level === 'easy') rank = ranks[Math.floor(rand() * ranks.length)]
  else {
    const plain = ranks.filter(r => r !== 2 && r !== 10)
    const burn = level === 'hard' && ranks.includes(10) && state.pile.length >= 5
    rank = burn ? 10 : plain.length ? plain[0] : ranks.includes(2) ? 2 : 10
  }
  const all = cards.filter(c => c.r === rank)
  return play(state, me, all)!
}

/** How many cards `who` has left in all. */
export const cardsLeft = (s: State, who: Who) => s.seats[who].hand.length + upCards(s.seats[who]).length + s.seats[who].down.length
