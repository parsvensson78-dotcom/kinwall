// Surprises from the voice assistant (Surprise.tsx): right after a kid ticks off a chore on a wall
// screen, the server now and then offers a quick game for one bonus point, or their favorite song
// (server/src/surprise.ts decides, at random and capped). The games' rules and the assistant's lines
// are here, pure (test/surprise.test.ts). Fitted to age: the youngest get the easiest games, and
// everything is said aloud and shown as pictures, for kids who can't read yet.
import { msg, tm } from './i18n.ts'
import type { Level } from './tictactoe.ts'

/** Sent on window by api.ts when this screen ticks off a chore: { choreId, date }. */
export const CHORE_DONE_EVENT = 'kinwall:chore-done'
export type ChoreDone = { choreId: string; date: string }

export type SurpriseKind = 'rps' | 'ttt' | 'song'
export type AgeGroup = 'young' | 'middle' | 'older'
export type SurpriseOffer = { id: string; kind: SurpriseKind; memberId: string; age: AgeGroup }

// ---------- Rock, paper, scissors: best of three ----------

export type Hand = 'rock' | 'scissors' | 'paper'
export const HANDS: Hand[] = ['rock', 'scissors', 'paper']
export const HAND_EMOJI: Record<Hand, string> = { rock: '✊', scissors: '✌️', paper: '✋' }
export const HAND_NAME: Record<Hand, string> = { rock: msg('Rock'), scissors: msg('Scissors'), paper: msg('Paper') }
const BEATS: Record<Hand, Hand> = { rock: 'scissors', scissors: 'paper', paper: 'rock' }
/** First to this many rounds wins (best of three). */
export const RPS_TO = 2

export type Round = 'you' | 'me' | 'tie'
export const roundOf = (you: Hand, me: Hand): Round => (you === me ? 'tie' : BEATS[you] === me ? 'you' : 'me')

/** The assistant's hand. Against the youngest he's a little clumsy: half the time he picks the hand that loses. */
export function myHand(you: Hand, age: AgeGroup, rand: () => number = Math.random): Hand {
  if (age === 'young' && rand() < 0.5) return HANDS.find(h => BEATS[you] === h)!
  return HANDS[Math.min(2, Math.floor(rand() * 3))]
}

export type Score = { you: number; me: number }
export const scoreAfter = (s: Score, r: Round): Score => (r === 'you' ? { ...s, you: s.you + 1 } : r === 'me' ? { ...s, me: s.me + 1 } : s)
/** Who won the match, or null while it's still on. */
export const matchWinner = (s: Score): 'you' | 'me' | null => (s.you >= RPS_TO ? 'you' : s.me >= RPS_TO ? 'me' : null)

// ---------- Tic-tac-toe ----------

/** How hard he plays, and who starts: the youngest get the easy bot, the oldest let him start. */
export const tttSetup = (age: AgeGroup): { level: Level; first: 0 | 1 } =>
  age === 'young' ? { level: 'easy', first: 0 } : age === 'middle' ? { level: 'medium', first: 0 } : { level: 'medium', first: 1 }
/** Games before he calls it a day when they keep ending in a draw. */
export const TTT_GAMES = 3

// ---------- What he says ----------

export type SurpriseLine = 'goRps' | 'goTtt' | 'askRps' | 'askTtt' | 'askSong' | 'roundYou' | 'roundMe' | 'tie' | 'youWin' | 'iWin' | 'draw' | 'drawEnd' | 'declined' | 'already'

const LINES: Record<SurpriseLine, { young: string[]; big: string[] }> = {
  askRps: {
    young: [msg('{name}, you’re working so hard! Rock, paper, scissors with me? Win and you get an extra point!')],
    big: [msg('{name}, nice points! I challenge you to rock, paper, scissors, best of three. Win and you get a bonus point.'), msg('Hey {name}! Best of three in rock, paper, scissors? A bonus point if you beat me.')],
  },
  askTtt: {
    young: [msg('{name}, you’re so good at chores! Tic-tac-toe with me? Win and you get an extra point!')],
    big: [msg('{name}, I challenge you to tic-tac-toe! Beat me and you get a bonus point.'), msg('Nice work, {name}! One game of tic-tac-toe for a bonus point?')],
  },
  askSong: {
    young: [msg('{name}, you’re doing great! Do you want me to play your favorite song?')],
    big: [msg('{name}, great job today! Tell me your favorite song and I’ll play it.'), msg('Hey {name}, you’ve earned a song! Want me to play your favorite?')],
  },
  goRps: { young: [msg('Pick rock, scissors or paper!')], big: [msg('Rock, scissors, paper… pick one!')] },
  goTtt: { young: [msg('You are the red cross. Tap a square!')], big: [msg('You’re the red cross. Your move!')] },
  roundYou: { young: [msg('You win that one!')], big: [msg('Your round!'), msg('Ouch, you got me.')] },
  roundMe: { young: [msg('I got that one!')], big: [msg('My round!'), msg('Ha, got you!')] },
  tie: { young: [msg('Same! Again!')], big: [msg('Same! Go again.')] },
  youWin: { young: [msg('You won! Here’s your extra point. Hooray!')], big: [msg('You beat me! Here’s your bonus point.'), msg('You win! One bonus point for you.')] },
  iWin: { young: [msg('I won this time! Good try. Keep doing chores and I’ll challenge you again.')], big: [msg('I won this time! Keep earning points and I’ll challenge you again.')] },
  draw: { young: [msg('Nobody won! Let’s play one more.')], big: [msg('A draw! One more.')] },
  drawEnd: { young: [msg('Nobody won again! We’re just as good. I’ll challenge you another time.')], big: [msg('Draw again! We’re just as good. Keep earning points and I’ll challenge you again.')] },
  declined: { young: [msg('Okay! Another time.')], big: [msg('Okay! Another time.')] },
  already: { young: [msg('You won! You already got today’s extra point, but that was great!')], big: [msg('You win! You already got today’s bonus point, but well played.')] },
}

/** A line for `name` in the family's language: the youngest get the simplest words. */
export function surpriseLine(key: SurpriseLine, age: AgeGroup, name: string, rand: () => number = Math.random): string {
  const pick = LINES[key][age === 'young' ? 'young' : 'big']
  return tm(pick[Math.min(pick.length - 1, Math.floor(rand() * pick.length))], { name })
}

/** Every line an offer can say, the opening first, for fetching them in his voice ahead of time. */
export function surpriseLines(kind: SurpriseKind, age: AgeGroup, name: string): string[] {
  const group = age === 'young' ? 'young' : 'big'
  const keys: SurpriseLine[] = kind === 'song' ? ['askSong', 'declined']
    : [kind === 'rps' ? 'askRps' : 'askTtt', kind === 'rps' ? 'goRps' : 'goTtt', 'declined', ...(kind === 'rps' ? ['roundYou', 'roundMe', 'tie'] as const : ['draw', 'drawEnd'] as const), 'youWin', 'iWin', 'already']
  return [...new Set(keys.flatMap(k => LINES[k][group].map(l => tm(l, { name }))))]
}

/** How a kid plays, from their birthday (YYYY-MM-DD; --MM-DD has no year: the middle group), as the
 *  server works it out (server/src/surprise.ts). */
export function ageGroupOf(birthday: string | null | undefined, today: string): AgeGroup {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthday ?? '')
  if (!m) return 'middle'
  const age = Number(today.slice(0, 4)) - Number(m[1]) - (today.slice(5) < `${m[2]}-${m[3]}` ? 1 : 0)
  return age <= 7 ? 'young' : age <= 10 ? 'middle' : 'older'
}

/** Every line any surprise can say to these kids, each kid's openings first: fetched in his voice
 *  ahead of time, so a surprise starts at once in his own voice instead of after a new session. */
export function familyLines(kids: { name: string; age: AgeGroup }[], song: boolean): string[] {
  const kinds: SurpriseKind[] = song ? ['rps', 'ttt', 'song'] : ['rps', 'ttt']
  const all = kids.flatMap(k => kinds.map(kind => surpriseLines(kind, k.age, k.name)))
  const openings = kids.flatMap(k => kinds.flatMap(kind => LINES[kind === 'rps' ? 'askRps' : kind === 'ttt' ? 'askTtt' : 'askSong'][k.age === 'young' ? 'young' : 'big'].map(l => tm(l, { name: k.name }))))
  return [...new Set([...openings, ...all.flat()])]
}
