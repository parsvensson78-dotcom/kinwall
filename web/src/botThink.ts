// The game bots' thinking (chessBot.ts, checkers.ts, othello.ts), as one question and answer, so it can run in a
// worker of its own (botWorker.ts, botAside.ts): a hard chess move takes up to a second or more on
// the wall screen, and on the page itself that froze the screen, a speed game's clock and Konrad's line.
import { chessBotMove } from './chessBot.ts'
import { botMove, type Board, type Level, type Move } from './checkers.ts'
import * as oth from './othello.ts'

export type BotAsk =
  | { game: 'chess'; fen: string; elo: number }
  | { game: 'checkers'; board: Board; level: Level }
  | { game: 'othello'; board: oth.Board; me: oth.Seat; level: Level }

/** A chess move as chess.js's move() takes it. */
export type ChessPick = { from: string; to: string; promotion?: string }

export type BotAnswer<A extends BotAsk> = A extends { game: 'chess' } ? ChessPick | null : A extends { game: 'othello' } ? number : Move | null

/** The bot's move, or null when it has none (the game is over). `rand` is for tests. */
export function think<A extends BotAsk>(ask: A, rand: () => number = Math.random): BotAnswer<A> {
  if (ask.game === 'chess') {
    const m = chessBotMove(ask.fen, ask.elo, rand)
    return (m ? { from: m.from, to: m.to, ...(m.promotion ? { promotion: m.promotion } : {}) } : null) as BotAnswer<A>
  }
  if (ask.game === 'othello') return oth.botMove(ask.board, ask.me, ask.level, rand) as BotAnswer<A>
  return botMove(ask.board, ask.level, rand) as BotAnswer<A>
}
