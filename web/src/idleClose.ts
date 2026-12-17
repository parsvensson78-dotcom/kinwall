// Sheets that close themselves once nobody has touched them for a while (the music, lights and
// fireplace sheets on the wall screen): every tap starts the wait again, so it never closes under someone's finger.

/** How long those sheets wait after the last tap before it closes itself. */
export const SHEET_IDLE_MS = 5000

/** Calls `onIdle` once `ms` pass without a `poke()`. `stop()` cancels it for good. */
export function idleCloser(ms: number, onIdle: () => void) {
  let stopped = false
  let timer = setTimeout(onIdle, ms)
  return {
    poke() {
      if (stopped) return
      clearTimeout(timer)
      timer = setTimeout(onIdle, ms)
    },
    stop() {
      stopped = true
      clearTimeout(timer)
    },
  }
}
