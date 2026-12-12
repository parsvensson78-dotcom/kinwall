// What's open on this screen, for the parts that must wait for it or pause under it: a sheet (the
// picture frame waits until it's closed: a half-filled form waits for Back to Home), the assistant's
// panel (a talk counts as a touch while it lasts) and a screensaver (the picture frame, its clock or
// the Night screen: what the board fetches now and then waits behind it, and catches up when it
// goes). Kept here, not read from the page's class names, so renaming a class can't quietly break
// the picture frame (PhotoFrame.tsx).
import { useSyncExternalStore } from 'react'

export type Opened = 'sheet' | 'talk' | 'rest'

const open: Record<Opened, number> = { sheet: 0, talk: 0, rest: 0 }
const listeners = new Set<() => void>()
const changed = () => { for (const fn of [...listeners]) fn() }

/** Marks one `what` open until the returned function is called (an effect's cleanup). */
export function opened(what: Opened): () => void {
  open[what]++
  changed()
  let closed = false
  return () => {
    if (closed) return
    closed = true
    open[what]--
    changed()
  }
}

export const isOpen = (what: Opened) => open[what] > 0
/** True while a screensaver covers the page: fetching now and then can wait. */
export const resting = () => isOpen('rest')

/** Calls `fn` on every open or close; returns the function that stops it. */
export function onOpenChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

/** Calls `fn` when the last screensaver goes, so what waited behind it catches up at once. */
export function whenAwake(fn: () => void): () => void {
  let was = resting()
  return onOpenChange(() => {
    const now = resting()
    if (was && !now) fn()
    was = now
  })
}

const snapshot = () => (isOpen('sheet') ? 1 : 0) | (isOpen('talk') ? 2 : 0) | (isOpen('rest') ? 4 : 0)
/** Re-renders when a sheet, the assistant's panel or a screensaver opens or closes. */
export function useOpenOnScreen(): { sheet: boolean; talk: boolean; rest: boolean } {
  const s = useSyncExternalStore(onOpenChange, snapshot)
  return { sheet: !!(s & 1), talk: !!(s & 2), rest: !!(s & 4) }
}
