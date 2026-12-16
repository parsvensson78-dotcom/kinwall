// Making a "Hur funkar det?" explanation (Explainers.tsx) takes a few minutes, so it's kept going here,
// outside any screen: it carries on when someone leaves the page or the voice assistant asked for it,
// and whoever shows the list hears when it's done.
import { api, type Explainer } from './api.ts'

// Making: one request per explanation on this screen, however often it's asked.
const making = new Map<string, Promise<Explainer>>()
const listeners = new Set<(e: Explainer) => void>()
/** Hears each explanation this screen finished making (or failed to). */
export function onExplainerMade(l: (e: Explainer) => void): () => void {
  listeners.add(l)
  return () => { listeners.delete(l) }
}
/** Whether this screen is making it right now. */
export const isMaking = (id: string) => making.has(id)
/** Has the server make it (a few minutes), once per screen. Rejects when it couldn't even start. */
export function makeExplainer(id: string): Promise<Explainer> {
  const going = making.get(id)
  if (going) return going
  const p = api.makeExplainer(id).then(e => { listeners.forEach(l => l(e)); return e }).finally(() => { making.delete(id) })
  making.set(id, p)
  return p
}
