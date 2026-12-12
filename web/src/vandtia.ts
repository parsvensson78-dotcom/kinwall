// Vändtia (a Swedish card game) for the Games activity: the rules and a small bot, all on this
// screen. Each player has three cards face down, three face up on them and three in hand; the rest
// is the deck. Play one card, or several of the same rank, at least as high as the pile's top card
// (ace is high), then draw back up to three while the deck lasts. A 2 goes on anything and starts
// the pile over; a 10 goes on anything and turns the pile away ("vänder"), and so do four of the
// same rank in a row; whoever turned it plays again. Can't play: take the whole pile. With an empty
// hand and deck, play from the face-up cards, then the face-down ones blind (a blind card that
// doesn't fit is taken with the pile). First with no cards left wins.

export type Card = { r: number; s: number } // r 2..14 (11 jack, 12 queen, 13 king, 14 ace), s 0..3 (♠ ♥ ♦ ♣)
export type Who = 'you' | 'bot'
export type Seat = { hand: Card[]; up: Card[]; down: Card[] }
export type Source = 'hand' | 'up' | 'down'
/** What just happened, for the screen and the assistant's lines. */
export type Happened = { who: Who; kind: 'play' | 'burn' | 'two' | 'pickup' | 'blindMiss'; cards: Card[] }
export type State = { deck: Card[]; pile: Card[]; burned: number; you: Seat; bot: Seat; turn: Who; winner: Who | null; last: Happened | null }
export type Level = 'easy' | 'medium' | 'hard'

export const other = (w: Who): Who => (w === 'you' ? 'bot' : 'you')
const HAND = 3

function shuffle<T>(xs: T[], rand: () => number): T[] {
  const a = xs.slice()
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] }
  return a
}

/** Worth for the bot when choosing what to keep: 2s and 10s count as the best cards. */
const keepWorth = (c: Card) => (c.r === 10 ? 16 : c.r === 2 ? 15 : c.r)

/** A new game: dealt, the bot's best cards put face up (above easy), and the player starts. */
export function deal(level: Level = 'medium', rand: () => number = Math.random): State {
  const deck = shuffle(Array.from({ length: 52 }, (_, i) => ({ r: (i % 13) + 2, s: Math.floor(i / 13) })), rand)
  const take = (n: number) => deck.splice(0, n)
  const you: Seat = { down: take(3), up: take(3), hand: take(3) }
  const bot: Seat = { down: take(3), up: take(3), hand: take(3) }
  if (level !== 'easy') {
    const all = [...bot.hand, ...bot.up].sort((a, b) => keepWorth(b) - keepWorth(a))
    bot.up = all.slice(0, 3)
    bot.hand = all.slice(3)
  }
  return { deck, pile: [], burned: 0, you, bot, turn: 'you', winner: null, last: null }
}

/** Where `who` plays from now: the hand, then the face-up cards, then the face-down ones. */
export function source(s: State, who: Who): Source | null {
  const seat = s[who]
  return seat.hand.length ? 'hand' : seat.up.length ? 'up' : seat.down.length ? 'down' : null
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
  return [...new Set(s[who][src].filter(c => fits(c.r, s.pile)).map(c => c.r))].sort((a, b) => a - b)
}

const same = (a: Card, b: Card) => a.r === b.r && a.s === b.s
const clone = (s: State): State => JSON.parse(JSON.stringify(s)) as State

function afterPlay(s: State, who: Who, cards: Card[]): State {
  const seat = s[who]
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
  if (!seat.hand.length && !seat.up.length && !seat.down.length) { s.winner = who; return s }
  if (s.last.kind !== 'burn') s.turn = other(who)
  return s
}

/** `who` plays `cards` (all one rank, from their hand or face-up cards); null when that isn't allowed. */
export function play(state: State, who: Who, cards: Card[]): State | null {
  const src = source(state, who)
  if (state.winner || state.turn !== who || !cards.length || (src !== 'hand' && src !== 'up')) return null
  if (!cards.every(c => c.r === cards[0].r) || !fits(cards[0].r, state.pile)) return null
  const s = clone(state)
  const from = s[who][src]
  for (const c of cards) {
    const i = from.findIndex(x => same(x, c))
    if (i < 0) return null
    from.splice(i, 1)
  }
  s.pile.push(...cards)
  return afterPlay(s, who, cards)
}

/** `who` turns over face-down card `index`: played if it fits, else taken with the pile. */
export function playBlind(state: State, who: Who, index: number): State | null {
  if (state.winner || state.turn !== who || source(state, who) !== 'down') return null
  const s = clone(state)
  const [card] = s[who].down.splice(index, 1)
  if (!card) return null
  if (fits(card.r, s.pile)) { s.pile.push(card); return afterPlay(s, who, [card]) }
  s[who].hand.push(...s.pile, card)
  s.pile = []
  s.last = { who, kind: 'blindMiss', cards: [card] }
  s.turn = other(who)
  return s
}

/** `who` takes the whole pile, which they may only do when nothing fits. */
export function pickUp(state: State, who: Who): State | null {
  if (state.winner || state.turn !== who || playable(state, who).length || source(state, who) === 'down') return null
  const s = clone(state)
  s[who].hand.push(...s.pile)
  const taken = s.pile
  s.pile = []
  s.last = { who, kind: 'pickup', cards: taken }
  s.turn = other(who)
  return s
}

/** The bot's turn, whatever it has to do. Above easy: its lowest cards first (all of a rank), 2s and
 * 10s kept for when nothing else fits, and on hard a 10 to turn away a big pile. */
export function botTurn(state: State, level: Level, rand: () => number = Math.random): State {
  const src = source(state, 'bot')
  if (src === 'down') return playBlind(state, 'bot', Math.floor(rand() * state.bot.down.length))!
  const ranks = playable(state, 'bot')
  if (!ranks.length) return pickUp(state, 'bot')!
  const cards = state.bot[src!]
  let rank: number
  if (level === 'easy') rank = ranks[Math.floor(rand() * ranks.length)]
  else {
    const plain = ranks.filter(r => r !== 2 && r !== 10)
    const burn = level === 'hard' && ranks.includes(10) && state.pile.length >= 5
    rank = burn ? 10 : plain.length ? plain[0] : ranks.includes(2) ? 2 : 10
  }
  const all = cards.filter(c => c.r === rank)
  return play(state, 'bot', all)!
}

/** How many cards `who` has left in all. */
export const cardsLeft = (s: State, who: Who) => s[who].hand.length + s[who].up.length + s[who].down.length
