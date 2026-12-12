// The chess bot for the Games activity: a small alpha-beta search over chess.js on this screen, so
// a game costs nothing per move. Its strength is set as a rough chess rating (ELO_STEPS), from one
// that blunders often enough for a beginner to beat, to one that looks four moves ahead.
import { Chess, type Move, type PieceSymbol, type Color } from 'chess.js'


export const VALUE: Record<PieceSymbol, number> = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 }

// Piece-square tables from white's side (row 0 = rank 8): knights and pawns toward the centre,
// the king tucked away. Small numbers next to the pieces' worth.
const PST: Partial<Record<PieceSymbol, number[]>> = {
  p: [0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 20, 30, 30, 20, 10, 10, 5, 5, 10, 25, 25, 10, 5, 5, 0, 0, 0, 20, 20, 0, 0, 0, 5, -5, -10, 0, 0, -10, -5, 5, 5, 10, 10, -20, -20, 10, 10, 5, 0, 0, 0, 0, 0, 0, 0, 0],
  n: [-50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40, -30, 0, 10, 15, 15, 10, 0, -30, -30, 5, 15, 20, 20, 15, 5, -30, -30, 0, 15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5, -30, -40, -20, 0, 5, 5, 0, -20, -40, -50, -40, -30, -30, -30, -30, -40, -50],
  b: [-20, -10, -10, -10, -10, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 10, 10, 5, 0, -10, -10, 5, 5, 10, 10, 5, 5, -10, -10, 0, 10, 10, 10, 10, 0, -10, -10, 10, 10, 10, 10, 10, 10, -10, -10, 5, 0, 0, 0, 0, 5, -10, -20, -10, -10, -10, -10, -10, -10, -20],
  k: [-30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -20, -30, -30, -40, -40, -30, -30, -20, -10, -20, -20, -20, -20, -20, -20, -10, 20, 20, 0, 0, 0, 0, 20, 20, 20, 30, 10, 0, 0, 10, 30, 20],
}

// chess.js's public moves() writes each move's notation, which checks for check and mate: far too
// slow to search with (~0.6 ms a call). Its own internal move list is ~50× faster, so the search uses
// that, typed here; chess.js is pinned, and test/games.test.ts fails if these ever go away.
type Inner = { color: Color; from: number; to: number; piece: PieceSymbol; captured?: PieceSymbol; promotion?: PieceSymbol; flags: number }
type Fast = {
  _moves(o: { legal: boolean }): Inner[]
  _makeMove(m: Inner): void
  _undoMove(): unknown
  _isKingAttacked(c: Color): boolean
  _board: ({ color: Color; type: PieceSymbol } | undefined)[]
  _turn: Color
}
const fast = (game: Chess) => game as unknown as Fast
const square = (i: number) => 'abcdefgh'[i & 15] + (8 - (i >> 4))

/** The position's worth for `side`, in centipawns. */
export function evaluate(game: Chess, side: Color): number {
  const board = fast(game)._board
  let s = 0
  for (let i = 0; i < 128; i++) {
    if (i & 0x88) { i += 7; continue }
    const sq = board[i]
    if (!sq) continue
    const r = i >> 4, c = i & 15
    const idx = sq.color === 'w' ? r * 8 + c : (7 - r) * 8 + c
    const v = VALUE[sq.type] + (PST[sq.type]?.[idx] ?? 0)
    s += sq.color === side ? v : -v
  }
  return s
}

// Captures and promotions first (most valuable victim, cheapest attacker), so alpha-beta cuts more.
const order = (moves: Inner[]) => moves.sort((a, b) => worth(b) - worth(a))
const worth = (m: Inner) => (m.captured ? 10 * VALUE[m.captured] - VALUE[m.piece] : 0) + (m.promotion ? 800 : 0)

const MATE = 100000
const flip = (c: Color): Color => (c === 'w' ? 'b' : 'w')

function negamax(game: Chess, depth: number, alpha: number, beta: number, side: Color): number {
  if (depth === 0) return quiet(game, alpha, beta, side, 2)
  const f = fast(game)
  const moves = f._moves({ legal: true })
  if (!moves.length) return f._isKingAttacked(f._turn) ? -MATE - depth : 0 // mated (sooner counts more), or stalemate
  let best = -Infinity
  for (const m of order(moves)) {
    f._makeMove(m)
    const s = -negamax(game, depth - 1, -beta, -alpha, flip(side))
    f._undoMove()
    if (s > best) best = s
    if (s > alpha) alpha = s
    if (alpha >= beta) break
  }
  return best
}

/** A short look at the captures left at the end, so the bot doesn't stop halfway through a trade. */
function quiet(game: Chess, alpha: number, beta: number, side: Color, depth: number): number {
  const stand = evaluate(game, side)
  if (depth === 0 || stand >= beta) return stand
  if (stand > alpha) alpha = stand
  const f = fast(game)
  for (const m of order(f._moves({ legal: true }).filter(x => x.captured))) {
    f._makeMove(m)
    const s = -quiet(game, -beta, -alpha, flip(side), depth - 1)
    f._undoMove()
    if (s >= beta) return s
    if (s > alpha) alpha = s
  }
  return alpha
}

/** How the bot plays at a rating: how many moves ahead it looks, how far from its best move it may
 * pick (centipawns), and how often it just plays any move. A rough match to chess ratings (Elo), for
 * picking an opponent near your own level, not a measured one. Above ~1600 it simply plays its best. */
export const ELO_STEPS = [400, 600, 800, 1000, 1200, 1400, 1600, 1800] as const
const STYLE: Record<number, { depth: number; slack: number; wild: number }> = {
  400: { depth: 1, slack: 400, wild: 0.35 },
  600: { depth: 1, slack: 200, wild: 0.15 },
  800: { depth: 2, slack: 120, wild: 0.08 },
  1000: { depth: 2, slack: 60, wild: 0.04 },
  1200: { depth: 3, slack: 35, wild: 0.02 },
  1400: { depth: 3, slack: 10, wild: 0 },
  1600: { depth: 4, slack: 5, wild: 0 },
  1800: { depth: 4, slack: 0, wild: 0 },
}
/** The nearest step's style for any rating. */
export function styleFor(elo: number) {
  const step = ELO_STEPS.reduce((best, e) => (Math.abs(e - elo) < Math.abs(best - elo) ? e : best), ELO_STEPS[0])
  return STYLE[step]
}

/** The bot's move for the side to move in `fen`, or null when the game is over. `rand` is for tests. */
export function chessBotMove(fen: string, elo: number, rand: () => number = Math.random): Move | null {
  const { depth, slack, wild } = styleFor(elo)
  const game = new Chess(fen)
  const f = fast(game)
  const side = game.turn()
  const moves = order(f._moves({ legal: true }))
  if (!moves.length) return null
  // Each move is searched only well enough to tell whether it's within the level's slack of the best.
  const scored: { m: Inner; s: number }[] = []
  let best = -Infinity
  for (const m of moves) {
    f._makeMove(m)
    const floor = best - slack - 1
    const mated = !f._moves({ legal: true }).length && f._isKingAttacked(f._turn)
    const s = mated ? MATE + 100 : -negamax(game, depth - 1, -Infinity, -floor, flip(side))
    f._undoMove()
    scored.push({ m, s })
    if (s > best) best = s
  }
  // Never pass up a mate, at any level; now and then (low ratings) any move at all.
  const pool = best >= MATE ? scored.filter(x => x.s === best) : rand() < wild ? scored : scored.filter(x => x.s >= best - slack)
  const pick = pool[Math.floor(rand() * pool.length)].m
  return game.moves({ verbose: true }).find(m => m.from === square(pick.from) && m.to === square(pick.to) && (m.promotion ?? null) === (pick.promotion ?? null)) ?? null
}
