// What the voice assistant's parts share (Assistant.tsx: the panel and its call; AskMode.tsx: one
// question at a time; useWakeWord.ts: listening for its name): the browser's speech recognition, the
// language it listens in, how far away it hears, and what a screen does when the assistant asks.
import { explainLink } from './explainers.ts'
import { makeExplainer } from './explainerMaking.ts'
import { planTimer, type TimerCommand } from './timerVoice.ts'
import { start as startTimerSound } from './Timers.tsx'
import { cancelTimer, getTimers, stopTimer } from './timers.ts'
import { lang } from './i18n.ts'
import { PITCHES, pickVoice, type Pitch } from './assistant.ts'

// The browser's speech recognition (Chrome and Edge, on Windows and Android). Not in TypeScript's DOM types.
export type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean; maxAlternatives: number
  start(): void; stop(): void; abort(): void
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string; confidence?: number }> & { isFinal: boolean }> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
  onaudiostart?: (() => void) | null
}
export type RecognitionCtor = new () => Recognition
export const Recognizer = (): RecognitionCtor | undefined => {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition
}
const SPEECH_LANG: Record<string, string> = { sv: 'sv-SE', en: 'en-US', de: 'de-DE', fr: 'fr-FR', es: 'es-ES' }
export const speechLang = () => SPEECH_LANG[lang()] ?? 'en-US'

export type Phase = 'ready' | 'listening' | 'thinking' | 'speaking'

export const HEARING_KEY = 'kinwall.assistantHearing' // how far away this screen listens: 'near' (default), 'normal' or 'room'
export type Hearing = 'near' | 'normal' | 'room'
export const savedHearing = (): Hearing => { const v = localStorage.getItem(HEARING_KEY); return v === 'normal' || v === 'room' ? v : 'near' }

/** '0': this device reads in the browser's voice, not the assistant's own (answers, timers). */
export const NATURAL_KEY = 'kinwall.assistantNaturalVoice'
export const naturalVoice = () => localStorage.getItem(NATURAL_KEY) !== '0'

/** This device's browser voice for the assistant: { name, pitch } (picked under ⚙ in one question at a time). */
export const VOICE_KEY = 'kinwall.assistantVoice'
export type VoicePick = { name: string | null; pitch: Pitch }
export function savedVoice(): VoicePick {
  try {
    const v = JSON.parse(localStorage.getItem(VOICE_KEY) ?? '{}') as Partial<VoicePick>
    return { name: typeof v.name === 'string' ? v.name : null, pitch: v.pitch && v.pitch in PITCHES ? v.pitch : 'deep' }
  } catch { return { name: null, pitch: 'deep' } }
}
/** The browser voice to read with now: the one picked, else the best for the language, at the picked pitch. */
export function browserVoice(): { name?: string; pitch: number } {
  const synth = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null
  const voices = synth ? synth.getVoices().map(v => ({ name: v.name, lang: v.lang, localService: v.localService })) : []
  const pick = savedVoice()
  return { name: pickVoice(voices, speechLang(), pick.name) ?? undefined, pitch: PITCHES[pick.pitch] }
}

/** "Hur funkar det att…": the assistant asked for an explanation. This screen has it made (a few
 *  minutes, carried on whatever page is showing) and opens it, where it shows how far it has come. */
export const openExplainer = (id: string) => {
  void makeExplainer(id).catch(() => { /* the page says so and offers to try again */ })
  location.hash = explainLink(id)
}

/** "Sätt en timer på tio minuter för pastan": starts, stops or reads this screen's timers for the
 *  assistant (timerVoice.ts). Its answer, in words for the model, replaces the server's. A running
 *  timer stopped by voice can still be brought back with the toast's Undo. */
export function runVoiceTimer(cmd: TimerCommand): string {
  const plan = planTimer(cmd, getTimers(), Date.now())
  if (plan.start) startTimerSound(plan.start)
  for (const id of plan.stop) { if (getTimers().find(x => x.id === id)?.done) stopTimer(id); else cancelTimer(id) }
  return plan.output
}
