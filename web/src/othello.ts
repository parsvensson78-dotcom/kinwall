// Othello (reversi) for the Games activity: an 8×8 board starting with two discs each in the
// middle. Black (seat 0) starts. Put a disc where it shuts one or more lines of the other side's
// discs between it and one of yours (across, down or diagonally); those discs flip to your color.
// No such square: you pass. Neither side can move: the game is over and most discs wins. The rules
// and a small bot, all on this screen. Squares are 0–63, row by row; a square holds the seat (0 or 1).

export type Cell = 0 | 1 | null
export type Board = Cell[]
export type Seat = 0 | 1
export type Level = 'easy' | 'medium' | 'hard'

const DIRS: [number, number][] = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]]
const other = (s: Seat): Seat => (1 - s) as Seat

/** The opening: white on d4 and e5, black on e4 and d5. */
export function startBoard(): Board {
  const b: Board = Array.from({ length: 64 }, () => null)
  b[27] = 1; b[36] = 1; b[28] = 0; b[35] = 0
  return b
}

/** The discs `who` would flip by playing square `i` (empty when the move isn't allowed). */
export function flips(b: Board, i: number, who: Seat): number[] {
  if (b[i] !== null) return []
  const r0 = Math.floor(i / 8), c0 = i % 8
  const out: number[] = []
  for (const [dr, dc] of DIRS) {
    const line: number[] = []
    let r = r0 + dr, c = c0 + dc
    while (r >= 0 && r < 8 && c >= 0 && c < 8 && b[r * 8 + c] === other(who)) { line.push(r * 8 + c); r += dr; c += dc }
    if (line.length && r >= 0 && r < 8 && c >= 0 && c < 8 && b[r * 8 + c] === who) out.push(...line)
  }
  return out
}

/** The squares `who` may play. */
export function legalMoves(b: Board, who: Seat): number[] {
  const out: number[] = []
  for (let i = 0; i < 64; i++) if (b[i] === null && flips(b, i, who).length) out.push(i)
  return out
}

/** The board after `who` plays `i`, or null when that isn't allowed. */
export function play(b: Board, i: number, who: Seat): Board | null {
  const f = flips(b, i, who)
  if (!f.length) return null
  const next = b.slice()
  next[i] = who
  for (const j of f) next[j] = who
  return next
}

export function count(b: Board): [number, number] {
  let black = 0, white = 0
  for (const c of b) { if (c === 0) black++; else if (c === 1) white++ }
  return [black, white]
}

/** Who moves after `who` just moved: the other side, or `who` again when the other must pass;
 * null when neither can move (the game is over). */
export function nextTurn(b: Board, who: Seat): Seat | null {
  if (legalMoves(b, other(who)).length) return other(who)
  if (legalMoves(b, who).length) return who
  return null
}

/** The winner once the game is over: the seat with more discs, or 'draw'. */
export function result(b: Board): Seat | 'draw' {
  const [black, white] = count(b)
  return black === white ? 'draw' : black > white ? 0 : 1
}

// Corners are worth the most; the squares next to them give corners away.
const WEIGHT = [
  100, -20, 10, 5, 5, 10, -20, 100,
  -20, -50, -2, -2, -2, -2, -50, -20,
  10, -2, 1, 1, 1, 1, -2, 10,
  5, -2, 1, 0, 0, 1, -2, 5,
  5, -2, 1, 0, 0, 1, -2, 5,
  10, -2, 1, 1, 1, 1, -2, 10,
  -20, -50, -2, -2, -2, -2, -50, -20,
  100, -20, 10, 5, 5, 10, -20, 100,
]

function score(b: Board, me: Seat): number {
  let s = 0, empty = 0
  for (let i = 0; i < 64; i++) {
    if (b[i] === null) { empty++; continue }
    s += b[i] === me ? WEIGHT[i] : -WEIGHT[i]
  }
  const mobility = legalMoves(b, me).length - legalMoves(b, other(me)).length
  const [black, white] = count(b)
  const discs = me === 0 ? black - white : white - black
  return s + mobility * 5 + (empty < 12 ? discs * 4 : 0)
}

function search(b: Board, me: Seat, toMove: Seat, depth: number, alpha: number, beta: number): number {
  const moves = legalMoves(b, toMove)
  if (!moves.length) {
    if (!legalMoves(b, other(toMove)).length) {
      const r = result(b)
      return r === 'draw' ? 0 : r === me ? 10000 : -10000
    }
    return search(b, me, other(toMove), depth, alpha, beta)
  }
  if (depth === 0) return score(b, me)
  // Best-looking squares first, so more is cut off.
  moves.sort((x, y) => WEIGHT[y] - WEIGHT[x])
  if (toMove === me) {
    let best = -Infinity
    for (const m of moves) {
      best = Math.max(best, search(play(b, m, toMove)!, me, other(toMove), depth - 1, alpha, beta))
      alpha = Math.max(alpha, best)
      if (alpha >= beta) break
    }
    return best
  }
  let best = Infinity
  for (const m of moves) {
    best = Math.min(best, search(play(b, m, toMove)!, me, other(toMove), depth - 1, alpha, beta))
    beta = Math.min(beta, best)
    if (alpha >= beta) break
  }
  return best
}

const DEPTH: Record<Level, number> = { easy: 1, medium: 2, hard: 5 }
// Easy plays a random square half the time, so a small child can win; medium now and then.
const RANDOM: Record<Level, number> = { easy: 0.5, medium: 0.15, hard: 0 }

/** The bot's square for seat `me`, or -1 when it has to pass. `rand` is for tests. */
export function botMove(b: Board, me: Seat, level: Level, rand: () => number = Math.random): number {
  const moves = legalMoves(b, me)
  if (!moves.length) return -1
  if (moves.length === 1) return moves[0]
  if (rand() < RANDOM[level]) return moves[Math.floor(rand() * moves.length)]
  let top = -Infinity, picks: number[] = []
  for (const m of moves) {
    const s = search(play(b, m, me)!, me, other(me), DEPTH[level] - 1, -Infinity, Infinity)
    if (s > top) { top = s; picks = [m] } else if (s === top) picks.push(m)
  }
  return picks[Math.floor(rand() * picks.length)]
}
