// The wall screen's hourly count of how its wake word went (useWakeWord.ts sends it to the assistant's
// log, POST /api/assistant/wake-report): woke, too unclear, name not heard (and how many of those came
// right after a hello, and how many had the name in them, so were likely meant for it), how many
// phrases it heard at all (whether the microphone heard the room), and how long each call took from the wake word
// to the assistant's first sound, in three steps: until the question was done, connecting, and the
// voice's own wait; how long until the lights, music or TV did what was asked; and how often a call
// that stayed silent was dialed again. Counts only, never
// words. Pure apart from the running tally (test/wakeStats.test.ts).

export type WakeResult = 'woke' | 'unclear' | 'missed'
export type CallSteps = { askMs: number; connectMs: number; answerMs: number }
export type WakeReport = { woke: number; unclear: number; missed: number; missedHello: number; missedName: number; phrases: number; own: OwnCounts; listened: number | null; firstSoundMs: number[]; stepsMs: CallSteps[]; redials: number; didMs: number[]; starts: CallStarts; ahead: SentAhead }

/** The screen's own listener beside the browser's (ownWakeEar.ts): how often it thought it heard the
 *  phrase, how many of those the browser also woke for, how many it heard alone, and how many wakes
 *  of the browser's it missed (only once it has learned the phrase). */
export type OwnCounts = { fired: number; agreed: number; alone: number; missed: number }
const noOwn = (): OwnCounts => ({ fired: 0, agreed: 0, alone: 0, missed: 0 })

/** How the calls the wake word started began: with only a hello, with a question, or with a request
 *  for the lights, music or TV (which the screen sends ahead while the call connects). */
export type CallStarts = { hello: number; question: number; action: number }
/** How what was sent ahead went: done, nothing for it to do, a tool that didn't work (`error`), or no
 *  answer from the server (`failed`). */
export type SentAhead = { did: number; nothing: number; error: number; failed: number }
const noStarts = (): CallStarts => ({ hello: 0, question: 0, action: 0 })
const noAhead = (): SentAhead => ({ did: 0, nothing: 0, error: 0, failed: 0 })

/** A tally kept while the page loads again (WakeTally.save). */
export type SavedTally = { since: number; counts: { woke: number; unclear: number; missed: number; missedHello: number; missedName: number }; phrases: number; own: OwnCounts; sounds: number[]; steps: CallSteps[]; redials: number; did: number[]; starts: CallStarts; ahead: SentAhead }
/** A saved tally older than this is left: its hour was long ago. */
export const KEEP_SAVED_MS = 2 * 60 * 60_000
/** When the kept tally's report is due after the page loaded again: an hour after the last one, but
 *  never at once (the page has only just begun to listen). */
export const nextReportIn = (since: number, now: number, everyMs: number) => Math.min(everyMs, Math.max(60_000, since + everyMs - now))
/** The saved tally when it's a recent one, else null. */
export function recentTally(raw: string | null, now: number): SavedTally | null {
  try {
    const s = JSON.parse(raw ?? 'null') as SavedTally | null
    return s && typeof s.since === 'number' && s.since <= now && now - s.since < KEEP_SAVED_MS ? s : null
  } catch { return null }
}

export class WakeTally {
  private own = noOwn()
  private starts = noStarts()
  private ahead = noAhead()
  private fresh = false // the wake word was heard and its call hasn't started yet
  private counts = { woke: 0, unclear: 0, missed: 0, missedHello: 0, missedName: 0 }
  private phrases = 0
  private sounds: number[] = []
  private steps: CallSteps[] = []
  private redials = 0
  private did_: number[] = []
  private doFrom = 0 // the wake word, until the first thing was done
  private heardAt = 0
  private askedAt = 0
  private connectedAt = 0
  private answered: (() => void) | null = null

  /** `fn` runs each time a call the wake word started is answered (useWakeWord.ts sends its line
   *  soon after, so a grown-up can look at one call without waiting for the hour). Returns a stop. */
  onAnswered(fn: () => void): () => void {
    this.answered = fn
    return () => { if (this.answered === fn) this.answered = null }
  }

  /** Something like the wake word was heard, and how it went. `afterHello`: a missed one came right
   *  after a hello ("Hej …"); `withName`: it had the name in it ("Konrad" in passing). */
  count(result: WakeResult, afterHello = false, withName = false) {
    this.counts[result]++
    if (result === 'missed' && afterHello) this.counts.missedHello++
    if (result === 'missed' && withName) this.counts.missedName++
  }

  /** The screen's own listener: `fired` it thought it heard the phrase (`agreed`: the browser woke too,
   *  or `alone`), or `missed` a wake of the browser's. */
  ownHeard(what: 'agreed' | 'alone' | 'missed') { if (what !== 'missed') this.own.fired++; this.own[what]++ }

  /** The browser wrote down a phrase, whatever it was: a microphone that hears the room hears many. */
  phrase() { this.phrases++ }

  /** The wake word was heard at `at` (ms): the clock to the first sound starts. */
  woke(at: number) { this.heardAt = this.doFrom = at; this.askedAt = 0; this.connectedAt = 0; this.fresh = true }

  /** A call started: counted once for each wake word, by how it began (a tapped call isn't counted). */
  started(how: keyof CallStarts) { if (this.fresh) { this.fresh = false; this.starts[how]++ } }

  /** What the screen sent ahead for the lights, music or TV came back like this. */
  sentAhead(how: keyof SentAhead) { this.ahead[how]++ }

  /** The question went to the call at `at`: they had finished saying it. */
  asked(at: number) { if (this.heardAt) this.askedAt = at }

  /** The call connected at `at` (the last time, when it was dialed again). */
  connected(at: number) { if (this.heardAt) this.connectedAt = at }

  /** A call that stayed silent was dialed again. */
  redialed() { this.redials++ }

  /** The assistant's voice was first heard at `at`, in a call the wake word started. */
  firstSound(at: number) {
    if (!this.heardAt) return
    const ms = Math.round(at - this.heardAt)
    // Dialed as the wake word is heard, the call may be there before they've finished asking: no wait then.
    const there = Math.max(this.connectedAt, this.askedAt)
    const steps = this.askedAt && this.connectedAt
      ? { askMs: Math.round(this.askedAt - this.heardAt), connectMs: Math.round(there - this.askedAt), answerMs: Math.round(at - there) }
      : null
    this.heardAt = this.askedAt = this.connectedAt = 0
    if (ms < 0 || ms > 120_000 || this.sounds.length >= 200) return
    this.sounds.push(ms)
    if (steps && steps.askMs >= 0 && steps.answerMs >= 0) this.steps.push(steps)
    this.answered?.()
  }

  /** The lights, music or TV did what was asked at `at`: the first time after a wake word counts. */
  did(at: number) {
    if (!this.doFrom) return
    const ms = Math.round(at - this.doFrom)
    this.doFrom = 0
    if (ms >= 0 && ms <= 120_000 && this.did_.length < 200) this.did_.push(ms)
  }

  /** The counts so far, to keep while the page loads again (a new version of the app): `since` is
   *  when the last report was taken. Not the clocks of a call under way. */
  save(since: number): SavedTally {
    return { since, counts: { ...this.counts }, phrases: this.phrases, own: { ...this.own }, sounds: [...this.sounds], steps: [...this.steps], redials: this.redials, did: [...this.did_], starts: { ...this.starts }, ahead: { ...this.ahead } }
  }

  /** Adds counts kept from before the page loaded again. Anything that isn't a saved tally is left out. */
  restore(saved: unknown) {
    const s = saved as Partial<SavedTally> | null
    if (!s || typeof s !== 'object') return
    const add = <T extends Record<string, number>>(to: T, from: unknown) => {
      for (const k of Object.keys(to) as (keyof T)[]) { const n = (from as Record<keyof T, unknown> | undefined)?.[k]; if (typeof n === 'number' && Number.isFinite(n) && n > 0) (to[k] as number) += Math.round(n) }
    }
    const times = (list: unknown) => Array.isArray(list) ? list.filter((n): n is number => typeof n === 'number' && n >= 0 && n <= 120_000).slice(0, 200) : []
    add(this.counts, s.counts); add(this.own, s.own); add(this.starts, s.starts); add(this.ahead, s.ahead)
    const more = { phrases: 0, redials: 0 }
    add(more, s)
    this.phrases += more.phrases
    this.redials += more.redials
    this.sounds = [...times(s.sounds), ...this.sounds].slice(0, 200)
    this.did_ = [...times(s.did), ...this.did_].slice(0, 200)
    const steps = Array.isArray(s.steps) ? s.steps.filter(x => x && [x.askMs, x.connectMs, x.answerMs].every(n => typeof n === 'number' && n >= 0 && n <= 120_000)).map(x => ({ askMs: x.askMs, connectMs: x.connectMs, answerMs: x.answerMs })) : []
    this.steps = [...steps, ...this.steps].slice(0, 200)
  }

  /** The report since the last one, and a fresh start. `listened`: the share of the time it listened. */
  take(listened: number | null): WakeReport {
    const report = { ...this.counts, phrases: this.phrases, own: this.own, listened: listened === null ? null : Math.min(1, Math.max(0, listened)), firstSoundMs: this.sounds, stepsMs: this.steps, redials: this.redials, didMs: this.did_, starts: this.starts, ahead: this.ahead }
    this.starts = noStarts()
    this.ahead = noAhead()
    this.counts = { woke: 0, unclear: 0, missed: 0, missedHello: 0, missedName: 0 }
    this.phrases = 0
    this.own = noOwn()
    this.sounds = []
    this.steps = []
    this.redials = 0
    this.did_ = []
    return report
  }
}

/** Whether a report says anything worth a line in the log. */
export const worthSending = (r: WakeReport) => r.woke + r.unclear + r.missed + r.own.fired + r.own.missed > 0 || r.firstSoundMs.length > 0 || r.didMs.length > 0 || r.redials > 0 || r.listened !== null
