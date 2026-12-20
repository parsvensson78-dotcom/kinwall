// A link that opens a game (Activities, Games) for one player: the voice assistant sends the screen
// there when a child asks to play ("Konrad, jag vill spela schack"). Pure (test/gameLink.test.ts).
import { hashPath, hashQuery } from './hashQuery.ts'

export const GAME_NAMES = ['chess', 'checkers', 'cards', 'ttt', 'othello'] as const
export type GameName = (typeof GAME_NAMES)[number]
/** The game, and who plays (a member id; null: the games page asks who is playing). */
export type GameLink = { game: GameName; memberId: string | null }

export const gameLink = ({ game, memberId }: GameLink) =>
  `#/activities/games?${new URLSearchParams(memberId ? { game, player: memberId } : { game }).toString()}`

/** The game a link asks for, or null when it isn't a games link with a game this app has. */
export function readGameLink(hash: string): GameLink | null {
  if (hashPath(hash) !== '#/activities/games') return null
  const q = hashQuery(hash)
  const game = GAME_NAMES.find(g => g === q.get('game'))
  return game ? { game, memberId: q.get('player') || null } : null
}
