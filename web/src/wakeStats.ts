// The wall screen's hourly count of how its wake word went (Assistant.tsx sends it to the assistant's
// log, POST /api/assistant/wake-report): woke, too unclear, name not heard (and how many of those came
// right after a hello, so were likely meant for it), and how long each call
// took from the wake word to the assistant's first sound. Counts only, never words. Pure apart from
// the running tally (test/wakeStats.test.ts).

export type WakeResult = 'woke' | 'unclear' | 'missed'
export type WakeReport = { woke: number; unclear: number; missed: number; missedHello: number; listened: number | null; firstSoundMs: number[] }

export class WakeTally {
  private counts = { woke: 0, unclear: 0, missed: 0, missedHello: 0 }
  private sounds: number[] = []
  private heardAt = 0

  /** Something like the wake word was heard, and how it went. `afterHello`: a missed one came right
   *  after a hello ("Hej …"). */
  count(result: WakeResult, afterHello = false) { this.counts[result]++; if (result === 'missed' && afterHello) this.counts.missedHello++ }

  /** The wake word was heard at `at` (ms): the clock to the first sound starts. */
  woke(at: number) { this.heardAt = at }

  /** The assistant's voice was first heard at `at`, in a call the wake word started. */
  firstSound(at: number) {
    if (!this.heardAt) return
    const ms = Math.round(at - this.heardAt)
    this.heardAt = 0
    if (ms >= 0 && ms <= 120_000 && this.sounds.length < 200) this.sounds.push(ms)
  }

  /** The report since the last one, and a fresh start. `listened`: the share of the time it listened. */
  take(listened: number | null): WakeReport {
    const report = { ...this.counts, listened: listened === null ? null : Math.min(1, Math.max(0, listened)), firstSoundMs: this.sounds }
    this.counts = { woke: 0, unclear: 0, missed: 0, missedHello: 0 }
    this.sounds = []
    return report
  }
}

/** Whether a report says anything worth a line in the log. */
export const worthSending = (r: WakeReport) => r.woke + r.unclear + r.missed > 0 || r.firstSoundMs.length > 0 || r.listened !== null
