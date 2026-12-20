// Who sits where in a game (Activities → Games): the people picked, in the order they were tapped,
// and the voice assistant. Pure (test/gameSeats.test.ts).

export type GameKind = 'chess' | 'checkers' | 'cards' | 'ttt' | 'othello'
/** A member's id, 'guest' for someone not picked, or BOT for the assistant. */
export const BOT = 'bot'
export const GUEST = 'guest'

/** The seats for a game: chess, checkers and tic-tac-toe have two (the first moves first), vändtia two to four.
 * Two people picked play those against each other; one (or none) plays the assistant.
 * In vändtia the assistant plays when picked, or when only one person is. */
export function seatsFor(game: GameKind, people: string[], withBot: boolean): string[] {
  const unique = [...new Set(people.filter(p => p && p !== BOT && p !== GUEST))]
  if (game !== 'cards') return unique.length >= 2 ? unique.slice(0, 2) : [unique[0] ?? GUEST, BOT]
  const bot = withBot || unique.length < 2
  const humans = unique.slice(0, bot ? 3 : 4)
  return [...(humans.length ? humans : [GUEST]), ...(bot ? [BOT] : [])]
}

/** Where this line-up's game of this kind is kept, so each group carries on with their own. */
export const seatsKey = (game: GameKind, seats: string[]) => `${seats.join('+')}:${game}`
