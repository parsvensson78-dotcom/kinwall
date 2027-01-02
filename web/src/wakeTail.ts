// What's said between the wake word and the call's tone. The call only hears the room once it's
// connected, a second or two after the wake word, so the browser's speech recognition that heard the
// wake word goes on writing down what follows until then (useWakeWord.ts). The call gets it as text as
// it opens (talkMode.ts before), so nothing said to the assistant before the tone is lost.
import { saidBeforeTone } from './assistant.ts'
import type { Recognition } from './assistantShared.ts'

/** How long the browser may take to write down the last words once it's asked to stop. */
export const LAST_WORDS_MS = 1200
/** A call that never connects doesn't keep it listening longer than this. */
export const LONGEST_TAIL_MS = 20_000

export type WakeTail = {
  /** The call hears the room now: stops listening and gives what it hasn't been told, if anything.
   *  `untold`: the call hasn't been told any of it, so it's all given, as the browser wrote it down in
   *  the end (its first guesses, which started the call, are often wrong). */
  finish: (untold?: boolean) => Promise<string | undefined>
  /** The call won't happen: stops listening at once. */
  cancel: () => void
  /** Told what's been said beyond what was sent, as it's written down, to show it. */
  onHeard: ((text: string) => void) | null
}

/** Goes on listening with `rec`. `read` gives everything said since the wake word after each result;
 *  `sent` is what the call was started with; `done` lets go of what the listening used. */
export function wakeTail(rec: Recognition, o: { sent: string | undefined; said: string; greeted: () => boolean; read: (e: Parameters<NonNullable<Recognition['onresult']>>[0]) => string; done?: () => void }): WakeTail {
  let said = o.said
  let over = false
  let ended: () => void = () => {}
  const end = new Promise<void>(resolve => { ended = resolve })
  const stop = () => {
    if (over) return
    over = true
    clearTimeout(longest)
    rec.onresult = rec.onend = rec.onerror = null
    try { rec.abort() } catch { /* already stopped */ }
    o.done?.()
    ended()
  }
  const longest = setTimeout(stop, LONGEST_TAIL_MS)
  const tail: WakeTail = {
    onHeard: null,
    cancel: () => { said = ''; stop() },
    finish: async (untold = false) => {
      if (!over) {
        // stop(), not abort(): the browser still writes down the sound it has.
        const late = setTimeout(stop, LAST_WORDS_MS)
        try { rec.stop() } catch { stop() }
        await end
        clearTimeout(late)
      }
      return saidBeforeTone(untold ? undefined : o.sent, said, o.greeted())
    },
  }
  rec.onresult = e => { said = o.read(e); const text = saidBeforeTone(o.sent, said, o.greeted()); if (text) tail.onHeard?.(text) }
  rec.onerror = () => {}
  rec.onend = stop
  return tail
}
