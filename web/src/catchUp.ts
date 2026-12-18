// What's said while a call is still connecting isn't lost. The microphone goes to the call through a
// delay (talkMode.ts): until the call is there the delay just keeps the sound, and once it connects it
// is set to how long that took, so the call hears everything from the first moment, a little late.
// In the first pause long enough that nothing said is skipped, the delay drops to zero and the call
// is live again. This decides when; pure, so web/test/catchUp.test.ts covers it.

/** At most this much is kept for the call (seconds); a slower start loses only the beginning. */
export const MAX_REPLAY_S = 6
/** Quiet is the room's own sound: at most this much above the softest moment of the last few seconds. */
const ROOM_WINDOW_MS = 5000
const QUIET_FLOOR = 0.006
const QUIET_OVER_ROOM = 2
/** The pause must outlast the delay, plus a little, so the end of the sentence has reached the call. */
const MARGIN_MS = 300
/** Talking on and on: after this long, the next breath will do. */
const GIVE_UP_MS = 15_000

export class CatchUp {
  /** How far behind the call hears, in seconds (0: live). */
  lag = 0
  private connectedAt = 0
  private quietSince: number | null = null
  private levels: { at: number; rms: number }[] = []
  private readonly startedAt: number
  constructor(startedAt: number) { this.startedAt = startedAt }

  /** The call is there at `at` (ms): it hears from the start, this many seconds late. `replay` false:
   *  what was asked already went to the call as text (said with the wake word), so the call is live at
   *  once rather than hearing the kitchen of a few seconds ago. */
  connected(at: number, replay = true): number {
    this.connectedAt = at
    this.lag = replay ? Math.min(MAX_REPLAY_S, Math.max(0, at - this.startedAt) / 1000) : 0
    return this.lag
  }

  /** The microphone's level (RMS, 0–1) at `at`; true when the delay should drop to zero now. */
  level(rms: number, at: number): boolean {
    this.levels.push({ at, rms })
    while (this.levels.length && this.levels[0].at < at - ROOM_WINDOW_MS) this.levels.shift()
    const room = Math.min(...this.levels.map(l => l.rms))
    const quiet = rms <= Math.max(QUIET_FLOOR, room * QUIET_OVER_ROOM)
    if (!quiet) { this.quietSince = null; return false }
    this.quietSince ??= at
    if (!this.lag || !this.connectedAt) return false
    const quietFor = at - this.quietSince
    if (quietFor < this.lag * 1000 + MARGIN_MS && at - this.connectedAt < GIVE_UP_MS) return false
    this.lag = 0
    return true
  }
}
