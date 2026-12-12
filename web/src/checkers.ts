// Checkers (dam) for the Games activity: the rules and a small bot, all on this screen (no server,
// nothing to pay per move). The rules are dam as it's played in Sweden and the rest of the Nordics:
// an 8×8 board with the pieces on the dark squares; a piece steps one square diagonally forward, but
// takes by jumping an opponent's piece forward or backward; taking is a must, a jump goes on while
// it can, and you must take as many pieces as you can. A piece whose move ends on the far side
// becomes a dam (a king), which flies: it moves any number of empty squares diagonally, and takes a
// piece at any distance along a diagonal, landing on any empty square beyond it. Pieces taken stay
// on the board until the move ends (they can't be jumped twice). No moves left = that side has lost.
//
// The board is 64 squares, index = row * 8 + col, row 0 at the top. The player ('p') starts at the
// bottom and moves up; the bot ('k', for Konrad) starts at the top and moves down.

export type Side = 'p' | 'k'
export type Piece = { side: Side; king: boolean }
export type Board = (Piece | null)[]
/** One whole turn: from a square through each landing square, with the pieces it takes. */
export type Move = { from: number; path: number[]; taken: number[]; crowned: boolean }
export type Level = 'easy' | 'medium' | 'hard'

export const target = (m: Move) => m.path[m.path.length - 1]

const row = (i: number) => Math.floor(i / 8)
const col = (i: number) => i % 8
const at = (r: number, c: number) => (r >= 0 && r < 8 && c >= 0 && c < 8 ? r * 8 + c : -1)
export const isDark = (i: number) => (row(i) + col(i)) % 2 === 1
export const other = (s: Side): Side => (s === 'p' ? 'k' : 'p')

/** The opening position: three rows of pieces each, on the dark squares. */
export function startBoard(): Board {
  return Array.from({ length: 64 }, (_, i) => !isDark(i) ? null : row(i) < 3 ? { side: 'k', king: false } : row(i) > 4 ? { side: 'p', king: false } : null)
}

const ALL: [number, number][] = [[-1, -1], [-1, 1], [1, -1], [1, 1]]
const lastRow = (s: Side) => (s === 'p' ? 0 : 7)

/** Every jump sequence from `from` to its end. The moving piece has left `start`, and pieces taken
 * so far stay where they are (they block) until the move is over. */
function jumps(b: Board, from: number, p: Piece, start: number, path: number[], taken: number[], out: Move[]) {
  let more = false
  const free = (i: number) => i >= 0 && (i === start || !b[i])
  for (const [dr, dc] of ALL) {
    let r = row(from) + dr, c = col(from) + dc
    if (p.king) while (free(at(r, c))) { r += dr; c += dc } // fly up to the first piece
    const over = at(r, c)
    if (over < 0 || over === start) continue
    const victim = b[over]
    if (!victim || victim.side === p.side || taken.includes(over)) continue
    for (let k = 1; ; k++) {
      const land = at(r + k * dr, c + k * dc)
      if (!free(land)) break
      more = true
      jumps(b, land, p, start, [...path, land], [...taken, over], out)
      if (!p.king) break // a plain piece lands right behind
    }
  }
  if (!more && taken.length) out.push({ from: start, path, taken, crowned: !p.king && row(from) === lastRow(p.side) })
}

/** The legal moves for `side`: when any piece can take, only the takes that take the most. */
export function legalMoves(b: Board, side: Side): Move[] {
  let takes: Move[] = []
  const steps: Move[] = []
  for (let i = 0; i < 64; i++) {
    const p = b[i]
    if (!p || p.side !== side) continue
    jumps(b, i, p, i, [], [], takes)
    const fwd = side === 'p' ? -1 : 1
    for (const [dr, dc] of p.king ? ALL : [[fwd, -1], [fwd, 1]]) {
      for (let k = 1; ; k++) {
        const to = at(row(i) + k * dr, col(i) + k * dc)
        if (to < 0 || b[to]) break
        steps.push({ from: i, path: [to], taken: [], crowned: !p.king && row(to) === lastRow(side) })
        if (!p.king) break
      }
    }
  }
  if (!takes.length) return steps
  const most = Math.max(...takes.map(m => m.taken.length))
  takes = takes.filter(m => m.taken.length === most)
  // The same piece taking the same pieces to the same square by another route is one move.
  const seen = new Set<string>()
  return takes.filter(m => { const k = `${m.from}>${target(m)}:${[...m.taken].sort((x, y) => x - y).join(',')}`; return !seen.has(k) && seen.add(k) })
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
    const v = (p.king ? 3 : 1) + advance + centre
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
