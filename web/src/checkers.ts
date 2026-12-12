// Checkers (dam) for the Games activity: the rules and a small bot, all on this screen (no server,
// nothing to pay per move). Plain rules a small child can follow: an 8×8 board, pieces on the dark
// squares, a piece steps one square diagonally forward and jumps an opponent's piece to take it
// (forward only), taking is a must and a jump goes on while it can, and a piece that reaches the far
// side becomes a king, which steps and jumps both ways. No moves left = that side has lost.
//
// The board is 64 squares, index = row * 8 + col, row 0 at the top. The player ('p') starts at the
// bottom and moves up; the bot ('k', for Konrad) starts at the top and moves down.

export type Side = 'p' | 'k'
export type Piece = { side: Side; king: boolean }
export type Board = (Piece | null)[]
/** One whole turn: from a square through each landing square, with the pieces it takes. */
export type Move = { from: number; path: number[]; taken: number[]; crowned: boolean }
export type Level = 'easy' | 'medium' | 'hard'

const row = (i: number) => Math.floor(i / 8)
const col = (i: number) => i % 8
const at = (r: number, c: number) => (r >= 0 && r < 8 && c >= 0 && c < 8 ? r * 8 + c : -1)
export const isDark = (i: number) => (row(i) + col(i)) % 2 === 1
export const other = (s: Side): Side => (s === 'p' ? 'k' : 'p')

/** The opening position: three rows of pieces each, on the dark squares. */
export function startBoard(): Board {
  return Array.from({ length: 64 }, (_, i) => !isDark(i) ? null : row(i) < 3 ? { side: 'k', king: false } : row(i) > 4 ? { side: 'p', king: false } : null)
}

function dirs(p: Piece): [number, number][] {
  const fwd = p.side === 'p' ? -1 : 1
  return p.king ? [[-1, -1], [-1, 1], [1, -1], [1, 1]] : [[fwd, -1], [fwd, 1]]
}
const lastRow = (s: Side) => (s === 'p' ? 0 : 7)

/** Every jump sequence from `from`, each to its end (a jump that crowns a piece ends the turn). */
function jumps(b: Board, from: number, p: Piece, start: number, path: number[], taken: number[], out: Move[]) {
  let more = false
  for (const [dr, dc] of dirs(p)) {
    const over = at(row(from) + dr, col(from) + dc)
    const land = at(row(from) + 2 * dr, col(from) + 2 * dc)
    if (over < 0 || land < 0) continue
    const victim = b[over]
    if (!victim || victim.side === p.side || taken.includes(over)) continue
    if (b[land] && land !== start) continue
    more = true
    const crowned = !p.king && row(land) === lastRow(p.side)
    if (crowned) out.push({ from: start, path: [...path, land], taken: [...taken, over], crowned })
    else jumps(b, land, p, start, [...path, land], [...taken, over], out)
  }
  if (!more && taken.length) out.push({ from: start, path, taken, crowned: false })
}

/** The legal moves for `side`: only jumps when any piece can jump. */
export function legalMoves(b: Board, side: Side): Move[] {
  const takes: Move[] = []
  const steps: Move[] = []
  for (let i = 0; i < 64; i++) {
    const p = b[i]
    if (!p || p.side !== side) continue
    jumps(b, i, p, i, [], [], takes)
    for (const [dr, dc] of dirs(p)) {
      const to = at(row(i) + dr, col(i) + dc)
      if (to >= 0 && !b[to]) steps.push({ from: i, path: [to], taken: [], crowned: !p.king && row(to) === lastRow(side) })
    }
  }
  return takes.length ? takes : steps
}

/** The board after `m` (a new board; `b` is left as it was). */
export function play(b: Board, m: Move): Board {
  const next = b.slice()
  const p = next[m.from]!
  next[m.from] = null
  for (const i of m.taken) next[i] = null
  next[m.path[m.path.length - 1]] = m.crowned ? { side: p.side, king: true } : p
  return next
}

export const target = (m: Move) => m.path[m.path.length - 1]

/** Who has won: the side whose opponent can't move (or has no pieces), else null. */
export function winner(b: Board, toMove: Side): Side | null {
  return legalMoves(b, toMove).length ? null : other(toMove)
}

/** How good the board is for the bot: pieces (a king is worth more), and men further along. */
function score(b: Board): number {
  let s = 0
  for (let i = 0; i < 64; i++) {
    const p = b[i]
    if (!p) continue
    const advance = p.king ? 0 : (p.side === 'k' ? row(i) : 7 - row(i)) * 0.04
    const centre = col(i) > 1 && col(i) < 6 ? 0.03 : 0
    const v = (p.king ? 1.7 : 1) + advance + centre
    s += p.side === 'k' ? v : -v
  }
  return s
}

function search(b: Board, side: Side, depth: number, alpha: number, beta: number): number {
  const moves = legalMoves(b, side)
  if (!moves.length) return side === 'k' ? -100 - depth : 100 + depth // sooner wins count more
  if (depth === 0) return score(b)
  if (side === 'k') {
    let best = -Infinity
    for (const m of moves) {
      best = Math.max(best, search(play(b, m), 'p', depth - 1, alpha, beta))
      alpha = Math.max(alpha, best)
      if (alpha >= beta) break
    }
    return best
  }
  let best = Infinity
  for (const m of moves) {
    best = Math.min(best, search(play(b, m), 'k', depth - 1, alpha, beta))
    beta = Math.min(beta, best)
    if (alpha >= beta) break
  }
  return best
}

const DEPTH: Record<Level, number> = { easy: 1, medium: 3, hard: 6 }
// Easy plays a random move about half the time, so a small child can win; medium now and then.
const RANDOM: Record<Level, number> = { easy: 0.55, medium: 0.12, hard: 0 }

/** The bot's move at this level, or null when it has none. `rand` is for tests. */
export function botMove(b: Board, level: Level, rand: () => number = Math.random): Move | null {
  const moves = legalMoves(b, 'k')
  if (!moves.length) return null
  if (moves.length === 1) return moves[0]
  if (rand() < RANDOM[level]) return moves[Math.floor(rand() * moves.length)]
  let best: Move[] = []
  let bestScore = -Infinity
  for (const m of moves) {
    const s = search(play(b, m), 'p', DEPTH[level] - 1, -Infinity, Infinity)
    if (s > bestScore + 1e-9) { bestScore = s; best = [m] } else if (Math.abs(s - bestScore) <= 1e-9) best.push(m)
  }
  return best[Math.floor(rand() * best.length)]
}

/** How many pieces each side has left. */
export function count(b: Board): Record<Side, number> {
  const n = { p: 0, k: 0 }
  for (const p of b) if (p) n[p.side]++
  return n
}
