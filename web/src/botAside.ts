// Asks the game bots for a move in a worker (botWorker.ts), so the page keeps moving while they think.
// Where a worker can't start or fails, the move is worked out here instead, as before.
import { think, type BotAnswer, type BotAsk } from './botThink.ts'

let worker: Worker | null = null
let broken = false
let asked = 0
const waiting = new Map<number, { ask: BotAsk; resolve: (m: unknown) => void }>()

/** Worked out on the page itself: no worker, or it failed. */
const here = (ask: BotAsk) => new Promise(resolve => setTimeout(() => resolve(think(ask)), 0))

function start(): Worker | null {
  if (worker || broken || typeof Worker === 'undefined') return worker
  try {
    const w = new Worker(new URL('./botWorker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (e: MessageEvent<{ id: number; move?: unknown; error?: string }>) => {
      const p = waiting.get(e.data.id)
      if (!p) return
      waiting.delete(e.data.id)
      if (e.data.error !== undefined) void here(p.ask).then(p.resolve)
      else p.resolve(e.data.move ?? null)
    }
    // A worker that doesn't start or breaks: every move waiting is worked out here, and so are later ones.
    w.onerror = () => {
      broken = true
      worker = null
      w.terminate()
      const left = [...waiting.values()]
      waiting.clear()
      for (const p of left) void here(p.ask).then(p.resolve)
    }
    worker = w
  } catch {
    broken = true
  }
  return worker
}

/** The bot's move, worked out beside the page. */
export function thinkAside<A extends BotAsk>(ask: A): Promise<BotAnswer<A>> {
  const w = start()
  if (!w) return here(ask) as Promise<BotAnswer<A>>
  const id = ++asked
  return new Promise(resolve => {
    waiting.set(id, { ask, resolve: resolve as (m: unknown) => void })
    w.postMessage({ id, ask })
  })
}
