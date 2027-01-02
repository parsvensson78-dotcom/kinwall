// Finding faults in talks with the assistant (⚙ → More settings → Save what is said, to find faults):
// while a grown-up has it on for this screen, each talk's words and times are gathered here, from the
// wake word to the last answer, and sent to the server once it's over (server/src/assistant-trace.ts).
// Off, nothing is gathered. It turns itself off after a week, so it's never left on by mistake.
import { wavOf } from './ownWake.ts'

const KEY = 'kinwall.assistantTrace' // on until this time (ms)
export const TRACE_FOR_MS = 7 * 24 * 60 * 60_000
/** After the call ends it may be dialed again (a silent one): the trace waits this long for that. */
const SETTLE_MS = 4_000
const MAX_EVENTS = 380
const MISSED_EVERY_MS = 60_000

export type TraceEvent = { t: number; k: string } & Record<string, unknown>

export function traceOn(now = Date.now()): boolean {
  try { const until = Number(localStorage.getItem(KEY)); return until > now && until <= now + TRACE_FOR_MS } catch { return false }
}
export function setTrace(on: boolean, now = Date.now()): void {
  if (on) localStorage.setItem(KEY, String(now + TRACE_FOR_MS))
  else { localStorage.removeItem(KEY); trace = null }
}

type Trace = { from: number; events: TraceEvent[]; clip?: Float32Array; ending?: ReturnType<typeof setTimeout> }
let trace: Trace | null = null
let missedAt = -Infinity

/** A talk starts: the wake word was heard (`woke`), or the panda was tapped. One under way goes on. */
export function traceStart(k: string, more: Record<string, unknown> = {}): void {
  if (!traceOn()) return
  if (trace && k === 'call') { clearTimeout(trace.ending); note(k, more); return }
  if (trace) send()
  trace = { from: Date.now(), events: [{ t: 0, k, ...more }] }
}

/** One thing that happened. Pieces of the same kind with a `text` in a row are joined. */
export function note(k: string, more: Record<string, unknown> = {}): void {
  if (!trace || trace.events.length >= MAX_EVENTS) return
  trace.events.push({ t: Date.now() - trace.from, k, ...more })
}

/** A piece of what the call heard or said: joined to the piece just before it. */
export function notePiece(k: string, text: string, more: Record<string, unknown> = {}): void {
  const last = trace?.events.at(-1)
  if (trace && last?.k === k) { last.text = String(last.text) + text; last.until = Date.now() - trace.from }
  else note(k, { text, ...more })
}

/** The sound around the wake word, for the server to have written down once more. */
export function traceClip(pcm: Float32Array): void { if (trace) trace.clip = pcm }

/** The talk is over, unless it's dialed again in a moment. */
export function traceEnd(k: string, more: Record<string, unknown> = {}): void {
  if (!trace) return
  note(k, more)
  clearTimeout(trace.ending)
  trace.ending = setTimeout(send, SETTLE_MS)
}

/** A hello that woke nobody, with its sound: at most one a minute, and never in a talk. */
export function traceMissed(guesses: string[], clip?: Float32Array): void {
  const now = Date.now()
  if (!traceOn(now) || trace || now - missedAt < MISSED_EVERY_MS) return
  missedAt = now
  traceSender.post('missed', [{ t: 0, k: 'missed', guesses }], clip)
}

function send(): void {
  const done = trace
  trace = null
  if (!done) return
  clearTimeout(done.ending)
  traceSender.post('talk', done.events, done.clip)
}

/** How a trace is sent; replaced in the tests. The API is loaded only when there's something to send, so
 *  the call's own code (talkMode.ts) stays free of it. */
export const traceSender = {
  post: (kind: 'talk' | 'missed', events: TraceEvent[], clip?: Float32Array): void =>
    void import('./api.ts').then(({ api }) => api.assistantTrace(kind, events, clip && base64(wavOf(clip)))).catch(() => {}),
}

/** In steps, as a whole clip is too many arguments for one call. */
export function base64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  let s = ''
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(s)
}

/** The browser's guesses for one phrase, as the trace keeps them: the words and how sure it was. */
export const guessesOf = (res: ArrayLike<{ transcript: string; confidence?: number }>, most = 3) =>
  Array.from({ length: Math.min(most, res.length) }, (_, i) => `${res[i].transcript.trim()} (${Math.round((res[i].confidence ?? 0) * 100)})`)
