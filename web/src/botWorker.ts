// The game bots think here, beside the page (botAside.ts), so the screen never stands still while
// they do. Messages: { id, ask } → { id, move } or { id, error }.
import { think, type BotAsk } from './botThink.ts'

self.onmessage = (e: MessageEvent<{ id: number; ask: BotAsk }>) => {
  const { id, ask } = e.data
  try {
    postMessage({ id, move: think(ask) })
  } catch (err) {
    postMessage({ id, error: err instanceof Error ? err.message : String(err) })
  }
}
