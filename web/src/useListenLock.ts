// One page of this browser listens for the assistant's name and talks: a forgotten tab or a second
// window would otherwise both hear "Hej Konrad" and both answer, or keep cutting each other's
// listening short. The page in view takes over and keeps it through a whole conversation; a page
// that's taken over from waits its turn, which comes when the other one is hidden or closed.
import { useEffect, useState } from 'react'

const WAKE_LOCK = 'kinwall.wakeWord' // held by the one page of this browser that listens for the wake word

/** Whether this page is the one that listens and talks. Without Web Locks every page is. */
export function useListenLock(wanted: boolean): boolean {
  const [holder, setHolder] = useState(() => typeof navigator === 'undefined' || !navigator.locks)
  useEffect(() => {
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
    if (!locks || !wanted) return
    let stopped = false
    let turn = 0 // which request is current, so an older one granted late changes nothing
    let letGo: (() => void) | undefined
    const take = (steal: boolean) => {
      if (stopped || document.hidden) return
      const mine = ++turn
      void locks.request(WAKE_LOCK, { steal }, () => {
        if (mine !== turn || stopped || document.hidden) return // not wanted any more: let go at once
        setHolder(true)
        return new Promise<void>(r => { letGo = r })
      }).catch(() => {
        if (mine !== turn) return
        setHolder(false)
        take(false) // taken over: wait for the other page to let go
      })
    }
    const release = () => { turn++; letGo?.(); letGo = undefined; setHolder(false) }
    const onVisible = () => { if (stopped) return; if (document.hidden) release(); else take(true) }
    document.addEventListener('visibilitychange', onVisible)
    take(true)
    return () => { stopped = true; document.removeEventListener('visibilitychange', onVisible); release() }
  }, [wanted])
  return holder
}
