// How well the wake-word listener keeps listening. Chrome's speech recognition ends a listening
// session every few seconds of quiet, or on a network hiccup, and the screen starts it again: the
// gaps in between are when a child's "Hej Konrad" goes unheard. Pure (test/wakeHealth.test.ts); the
// screen shows the share under ⚙ → What I heard just now.

/** A stretch of time; `to` null: still going. */
export type Span = { from: number; to: number | null }

/** How long to wait before listening again: at once after an ordinary end, a little longer after each
 *  failure in a row, but never long, since a screen that's deaf for half a minute misses children. */
export const restartDelay = (failures: number) => failures <= 0 ? 100 : Math.min(5000, 500 * 2 ** (failures - 1))

/** How much of [from, to] the spans cover, in ms (an open span runs to `to`). */
export function overlap(spans: Span[], from: number, to: number): number {
  let total = 0
  for (const s of spans) total += Math.max(0, Math.min(to, s.to ?? to) - Math.max(from, s.from))
  return total
}

/** The share (0 to 1, two decimals) of the time it meant to listen, in the last `windowMs`, that it
 *  really was listening; null when it didn't mean to listen at all. */
export function listenedShare(heard: Span[], wanted: Span[], now: number, windowMs: number): number | null {
  const want = overlap(wanted, now - windowMs, now)
  if (want <= 0) return null
  return Math.round(Math.min(1, overlap(heard, now - windowMs, now) / want) * 100) / 100
}

/** Opens a span now, unless one is open already; keeps the list short. */
export function openSpan(spans: Span[], now = Date.now()) {
  if (spans.at(-1)?.to === null) return
  spans.push({ from: now, to: null })
  if (spans.length > 4000) spans.splice(0, spans.length - 4000) // an hour of restarts every second or so
}

/** Closes the open span, if any. */
export function closeSpan(spans: Span[], now = Date.now()) {
  const last = spans.at(-1)
  if (last && last.to === null) last.to = now
}
