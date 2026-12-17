// The hook that closes the wall screen's quick sheets (music, lights, fireplace) on their own.
import { useEffect, useRef } from 'react'
import { idleCloser, SHEET_IDLE_MS } from './idleClose.ts'

/** Closes a sheet once nobody has tapped, scrolled or typed for a few seconds (anywhere, so a
 * picker opened from it counts too); every touch starts the wait again. `open` false waits. */
export function useCloseWhenIdle(onClose: () => void, open = true) {
  const close = useRef(onClose)
  useEffect(() => { close.current = onClose })
  useEffect(() => {
    if (!open) return
    const closer = idleCloser(SHEET_IDLE_MS, () => close.current())
    const events = ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const
    const poke = () => closer.poke()
    for (const e of events) document.addEventListener(e, poke, { capture: true, passive: true })
    return () => {
      closer.stop()
      for (const e of events) document.removeEventListener(e, poke, { capture: true })
    }
  }, [open])
}
