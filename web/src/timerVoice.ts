// Timers by voice: "Konrad, sätt en timer på tio minuter för pastan", "hur länge är det kvar?",
// "stäng av timern". The server's timer tool says what was asked (start, stop or list); this works it
// out against the timers on this screen (timers.ts), and assistantShared.ts carries it out. Pure, so
// web/test/timerVoice.test.ts covers it. `output` is for the assistant (English, like every tool
// answer); the names are the family's own words.
import { durationLabel, isRunning, remaining, type Timer } from './timers.ts'

export type TimerCommand = { action: 'start' | 'stop' | 'list'; seconds?: number; label?: string }
export type TimerPlan = { start?: { label: string; seconds: number; key: string }; stop: number[]; output: string }

/** Marks a timer the assistant started, so the screen can say its name when it rings. */
export const VOICE_TIMER_KEY = 'voice'

const SEP = ' · '
/** "Pasta · 10 min", like a named timer from the Timers sheet; just "10 min" without a name. */
export function timerLabel(name: string, seconds: number) {
  const n = name.trim(), dur = durationLabel(seconds / 60)
  return n ? `${n[0].toLocaleUpperCase()}${n.slice(1)}${SEP}${dur}` : dur
}
/** The name a timer was given ("Pasta"), or '' for one that's just a time. */
export const ownName = (x: Pick<Timer, 'label'>) => x.label.includes(SEP) ? x.label.slice(0, x.label.lastIndexOf(SEP)) : ''

/** 570 000 ms -> "9 minutes 30 seconds". */
function words(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60
  const part = (n: number, one: string) => n ? `${n} ${one}${n === 1 ? '' : 's'}` : ''
  return [part(h, 'hour'), part(m, 'minute'), part(sec, 'second')].filter(Boolean).join(' ') || '0 seconds'
}
const called = (x: Timer) => ownName(x) || `a timer for ${words(x.seconds * 1000)}`
function state(x: Timer, now: number) {
  if (x.done) return `${called(x)}: done, ringing`
  if (!isRunning(x)) return `${called(x)}: paused, ${words(remaining(x, now))} left`
  return `${called(x)}: ${words(remaining(x, now))} left`
}
const onScreen = (ts: Timer[], now: number) => `On the screen: ${ts.map(x => state(x, now)).join('; ')}.`

/** Swedish says "pastan", "äggen", "bullarna" for "Pasta", "Ägg", "Bullar": one starts with the other. */
const norm = (s: string) => s.normalize('NFC').toLocaleLowerCase().trim()
const sameName = (a: string, b: string) => { const x = norm(a), y = norm(b); return !!x && !!y && (x.startsWith(y) || y.startsWith(x)) }
const ALL = new Set(['all', 'alla', 'allihop', 'everything'])

export function planTimer(cmd: TimerCommand, timers: Timer[], now: number): TimerPlan {
  if (cmd.action === 'start') {
    const seconds = Math.round(cmd.seconds ?? 0)
    if (!(seconds > 0)) return { stop: [], output: 'Error: say how long the timer should be.' }
    const label = timerLabel(cmd.label ?? '', seconds), name = ownName({ label })
    return { start: { label, seconds, key: VOICE_TIMER_KEY }, stop: [], output: `Started a timer on the screen: ${name ? `${name}, ` : ''}${words(seconds * 1000)}. It rings when it's done, until someone says stop or taps OK.` }
  }
  if (cmd.action === 'list') return { stop: [], output: timers.length ? onScreen(timers, now) : 'No timers are running on the screen.' }
  // Stop.
  if (!timers.length) return { stop: [], output: 'There are no timers on the screen, so there was nothing to stop.' }
  const said = (cmd.label ?? '').trim()
  if (ALL.has(norm(said))) return { stop: timers.map(x => x.id), output: `Stopped all the timers (${timers.length}).` }
  const ringing = timers.filter(x => x.done)
  const named = said ? timers.filter(x => sameName(ownName(x), said)) : []
  const pick = named.length ? named : !said && ringing.length ? ringing : timers.length === 1 ? timers : []
  if (!pick.length) return { stop: [], output: said ? `No timer called ${said}. ${onScreen(timers, now)} Ask which one, then stop it by name.` : `Which timer? ${onScreen(timers, now)} Ask which one, then stop it by name.` }
  const names = pick.map(x => ownName(x) || `the ${words(x.seconds * 1000)} timer`).join(', ')
  return { stop: pick.map(x => x.id), output: pick.every(x => x.done) ? `Turned off the alarm: ${names}.` : `Stopped the ${names} timer${pick.length > 1 ? 's' : ''}.` }
}
