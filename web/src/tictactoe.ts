// Tic-tac-toe ("tre i rad") for the Games activity: a 3×3 grid, X and O take turns, three in a row
// across, down or corner to corner wins, a full grid without one is a draw. The rules and a small bot,
// all on this screen. Squares are 0–8, row by row; a square holds the seat (0 or 1) that took it.

export type Cell = 0 | 1 | null
export type Grid = Cell[]
export type Level = 'easy' | 'medium' | 'hard'

export const LINES: number[][] = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]]

export const empty = (): Grid => Array.from({ length: 9 }, () => null)

/** The row that won, or null. */
export function winningLine(g: Grid): number[] | null {
  return LINES.find(([a, b, c]) => g[a] !== null && g[a] === g[b] && g[a] === g[c]) ?? null
}

/** The winning seat, 'draw' when the grid is full, else null. */
export function result(g: Grid): 0 | 1 | 'draw' | null {
  const l = winningLine(g)
  if (l) return g[l[0]] as 0 | 1
  return g.every(c => c !== null) ? 'draw' : null
}

/** Whose turn it is: `first` starts, then they take turns. */
export const turn = (g: Grid, first: 0 | 1): 0 | 1 => ((g.filter(c => c !== null).length + first) % 2) as 0 | 1

export const free = (g: Grid) => g.flatMap((c, i) => (c === null ? [i] : []))

export function play(g: Grid, i: number, who: 0 | 1): Grid | null {
  if (g[i] !== null || result(g) !== null) return null
  const next = g.slice()
  next[i] = who
  return next
}

/** A square that wins at once for `who`, or -1. */
function winningSquare(g: Grid, who: 0 | 1): number {
  return free(g).find(i => { const n = g.slice(); n[i] = who; return result(n) === who }) ?? -1
}

/** Perfect play: +10 for a win (sooner is better), −10 for a loss, 0 for a draw. */
function minimax(g: Grid, me: 0 | 1, toMove: 0 | 1, depth: number): number {
  const r = result(g)
  if (r === me) return 10 - depth
  if (r === 'draw') return 0
  if (r !== null) return depth - 10
  const scores = free(g).map(i => { const n = g.slice(); n[i] = toMove; return minimax(n, me, (1 - toMove) as 0 | 1, depth + 1) })
  return toMove === me ? Math.max(...scores) : Math.min(...scores)
}

/** The bot's square for seat `me`. Easy: wins when it sees it, else mostly random; medium: wins and
 * blocks, else random; hard: never loses. `rand` is for tests. */
export function botMove(g: Grid, me: 0 | 1, level: Level, rand: () => number = Math.random): number {
  const open = free(g)
  const pickAny = () => open[Math.floor(rand() * open.length)]
  const win = winningSquare(g, me)
  if (level === 'easy') return win >= 0 && rand() < 0.7 ? win : pickAny()
  if (win >= 0) return win
  const block = winningSquare(g, (1 - me) as 0 | 1)
  if (block >= 0) return block
  if (level === 'medium') return rand() < 0.3 ? best(g, me, rand) : pickAny()
  return best(g, me, rand)
}

function best(g: Grid, me: 0 | 1, rand: () => number): number {
  let top = -Infinity, picks: number[] = []
  for (const i of free(g)) {
    const n = g.slice(); n[i] = me
    const s = minimax(n, me, (1 - me) as 0 | 1, 1)
    if (s > top) { top = s; picks = [i] } else if (s === top) picks.push(i)
  }
  return picks[Math.floor(rand() * picks.length)]
}

/** Whether `who` just stopped the other side's three in a row with square `i` (for the bot's lines). */
export function blocked(before: Grid, i: number, who: 0 | 1): boolean {
  return winningSquare(before, (1 - who) as 0 | 1) === i
}
