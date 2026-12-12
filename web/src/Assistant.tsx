// The voice assistant (docs/using/assistant.md): a microphone button on every screen while the
// server has a Claude key. Tap it, or say the wake word on a screen that listens for it, ask out
// loud, and the answer is shown and read aloud. "It's Maya, I made my bed" ticks the chore off.
// Logic in assistant.ts; the server side is server/src/routes/assistant.ts.
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { api, type AssistantLogEntry, type AssistantNote, type AssistantStatus, type TalkLine } from './api.ts'
import { useDialog } from './dialog.tsx'
import { gameLink } from './gameLink.ts'
import { VOICE_TIMER_KEY, ownName, planTimer, type TimerCommand } from './timerVoice.ts'
import { say as sayLine } from './gameTalk.ts'
import { start as startTimerSound } from './Timers.tsx'
import { cancelTimer, getTimers, stopTimer, subscribeTimers } from './timers.ts'
import { useApp } from './AppContext.tsx'
import Sheet from './Sheet.tsx'
import { ApiError } from './apiError.ts'
import { formatDate, lang, msg, t, tm, tn } from './i18n.ts'
import { SettingsIcon, XIcon } from './icons.tsx'
import { Panda } from './Panda.tsx'
import { Segmented, Switch } from './a11y.tsx'
import { Choose } from './PickField.tsx'
import { speak, stopSpeaking } from './pluginSpeech.ts'
import { FRAME_WAKE_EVENT } from './PhotoFrame.tsx'
import { canTalk, quietAfter, warmMic, startTalk, warmTalk, type TalkCall } from './talkMode.ts'
import { NO_HELPER, castAtHome, homeRooms, playAtHome } from './homeSonos.ts'
import VoiceLearn from './VoiceLearn.tsx'
import { voiceCheckWords } from './voiceCheck.ts'
import { speakerNote } from './talkPrompts.ts'
import { VoiceEar, lastVoiceCheck, loadVoiceModel, voiceprints, whoIsTalking, type Voiceprint } from './voiceId.ts'
import { closeSpan, listenedShare, openSpan, restartDelay, type Span } from './wakeHealth.ts'
import { WakeTally, worthSending } from './wakeStats.ts'
import { WAKE_BOOST_KEY, boostedMic, type BoostedMic } from './wakeEar.ts'
import { PITCHES, waitAfterWake, nextHistory, pickVoice, speechChunks, voicesFor, wakeHow, wakeish, interruptedBy, sentenceSplitter, speakable, type Pitch, type Turn, type VoiceInfo } from './assistant.ts'

// The browser's speech recognition (Chrome and Edge, on Windows and Android). Not in TypeScript's DOM types.
type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean; maxAlternatives: number
  start(): void; stop(): void; abort(): void
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string; confidence?: number }> & { isFinal: boolean }> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
  onaudiostart?: (() => void) | null
}
type RecognitionCtor = new () => Recognition
/** Chrome 135+ on a computer hears a given track instead of the default microphone (wakeEar.ts). */
const startOn = (r: Recognition, track: MediaStreamTrack | null) => { if (track) (r.start as (t?: MediaStreamTrack) => void)(track); else r.start() }
const Recognizer = (): RecognitionCtor | undefined => {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition
}
const SPEECH_LANG: Record<string, string> = { sv: 'sv-SE', en: 'en-US', de: 'de-DE', fr: 'fr-FR', es: 'es-ES' }
const speechLang = () => SPEECH_LANG[lang()] ?? 'en-US'

/** While a call connects, the browser's own speech recognition shows what's said straight away (the
 *  call hears it too, a moment later: catchUp.ts). Returns how to stop it. */
function earlyEar(onText: (text: string) => void): () => void {
  const Ctor = Recognizer()
  if (!Ctor) return () => {}
  let stopped = false
  let r: Recognition | null = null
  // A moment after the wake-word listener has let go of the microphone (the panel opening stops it),
  // and never for long: the call's own words take over within seconds.
  const begin = setTimeout(() => { if (!stopped) r = hear(Ctor, onText) }, 150)
  const done = setTimeout(() => stop(), 15_000)
  const stop = () => {
    if (stopped) return
    stopped = true
    clearTimeout(begin)
    clearTimeout(done)
    if (r) { r.onresult = null; try { r.abort() } catch { /* already stopped */ } }
  }
  return stop
}
function hear(Ctor: RecognitionCtor, onText: (text: string) => void): Recognition | null {
  const r = new Ctor()
  r.lang = speechLang()
  r.continuous = true
  r.interimResults = true
  r.maxAlternatives = 1
  let final = ''
  r.onresult = (e) => {
    let interim = ''
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const res = e.results[i]
      if (res.isFinal) final += res[0].transcript + ' '
      else interim += res[0].transcript
    }
    onText((final + interim).trim())
  }
  r.onerror = () => {}
  r.onend = null
  try { r.start() } catch { return null }
  return r
}

const WAKE_KEY = 'kinwall.assistantWake' // this device listens for the wake word: '1'
const NATURAL_KEY = 'kinwall.assistantNaturalVoice' // '0': this device reads answers in the browser's voice, not the assistant's own
const BARGE_KEY = 'kinwall.assistantBargeIn' // on this device, saying "stopp" or the name stops an answer: '1'
const TWO_HELPERS_KEY = 'kinwall.assistantTwoHelpers' // '1': this device also shows the question-at-a-time assistant; otherwise the one you call is the only one
const ENGINE_KEY = 'kinwall.assistantEngine' // 'realtime': this screen's live call uses the older voice model; else GPT-Live
const CALL_VOICE_KEY = 'kinwall.assistantCallVoice' // this screen's OpenAI voice for live calls ('' = the server's)
// OpenAI's realtime voices, as a family hears them. Ash is the default man's voice for the live call.
const CALL_VOICES = [
  { value: 'ash', man: true }, { value: 'ballad', man: true }, { value: 'cedar', man: true }, { value: 'echo', man: true }, { value: 'verse', man: true },
  { value: 'coral', man: false }, { value: 'marin', man: false }, { value: 'sage', man: false }, { value: 'shimmer', man: false },
] as const
const HEARING_KEY = 'kinwall.assistantHearing' // how far away this screen listens: 'near' (default), 'normal' or 'room'
type Hearing = 'near' | 'normal' | 'room'
const savedHearing = (): Hearing => { const v = localStorage.getItem(HEARING_KEY); return v === 'normal' || v === 'room' ? v : 'near' }
// How sure the browser must be of what it heard before the wake word or "stopp" counts: a TV or
// people across the room are heard less clearly than someone at the screen.
const MIN_CONFIDENCE: Record<Hearing, number> = { near: 0.8, normal: 0.6, room: 0 }
/** Whether a final result was heard clearly enough for this screen (Chrome gives 0 when it can't say). */
const clearEnough = (alt: { confidence?: number }, hearing: Hearing) => !alt.confidence || alt.confidence >= MIN_CONFIDENCE[hearing]
// The wake word needs a greeting and a name, which a TV rarely says, and a short name like "Göta" is
// heard with low confidence even close by: so it asks for less than "stopp" does.
const WAKE_CONFIDENCE: Record<Hearing, number> = { near: 0.2, normal: 0.1, room: 0 } // low: Chrome is less sure of children's voices
const wakeClear = (alt: { confidence?: number }, hearing: Hearing) => !alt.confidence || alt.confidence >= WAKE_CONFIDENCE[hearing]
// What the wake-word listener heard lately (only what might have been meant for the assistant: a
// greeting, or a word like its name), kept in this page for a while, never sent anywhere, so a
// grown-up can see in the settings why a child wasn't heard.
type HeardNote = { at: number; text: string; sure: number; result: 'woke' | 'unclear' | 'missed' }
const HEARD_KEEP_MS = 15 * 60_000
const heardNotes: HeardNote[] = []
let listenTrouble: { at: number; error: string } | null = null
// When it meant to listen for its name, and when it really was (wakeHealth.ts): shown with heardNotes.
const listenWanted: Span[] = []
const listenHeard: Span[] = []
const noteHeard = (n: Omit<HeardNote, 'at'>) => { heardNotes.unshift({ ...n, at: Date.now() }); heardNotes.splice(8); wakeTally.count(n.result) }
// The hourly count for the assistant's log (wakeStats.ts), sent by the page that listens.
const wakeTally = new WakeTally()
const REPORT_EVERY_MS = 60 * 60_000
const WAKE_LOCK = 'kinwall.wakeWord' // held by the one page of this browser that listens for the wake word
const TIMER_SAY_LOCK = 'kinwall.timerSaid.' // + the timer's id: held by the one page that says a timer is done
const VOICE_KEY = 'kinwall.assistantVoice' // this device's voice for it: { name, pitch }
type VoicePick = { name: string | null; pitch: Pitch }
function savedVoice(): VoicePick {
  try {
    const v = JSON.parse(localStorage.getItem(VOICE_KEY) ?? '{}') as Partial<VoicePick>
    return { name: typeof v.name === 'string' ? v.name : null, pitch: v.pitch && v.pitch in PITCHES ? v.pitch : 'deep' }
  } catch { return { name: null, pitch: 'deep' } }
}
/** The browser's voices; they arrive a moment after the page loads in Chrome. */
function useVoices(): VoiceInfo[] {
  const [voices, setVoices] = useState<VoiceInfo[]>([])
  useEffect(() => {
    const synth = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null
    if (!synth) return
    const load = () => setVoices(synth.getVoices().map(v => ({ name: v.name, lang: v.lang, localService: v.localService })))
    load()
    synth.addEventListener('voiceschanged', load)
    return () => synth.removeEventListener('voiceschanged', load)
  }, [])
  return voices
}
const REST_AFTER_MS = 30_000 // the round button's panda rests after this long without a touch
const CLOSE_AFTER_MS = 45_000 // an open conversation nobody uses closes, and the wake word listens again

type Phase = 'ready' | 'listening' | 'thinking' | 'speaking'

/** "Sätt en timer på tio minuter för pastan": starts, stops or reads this screen's timers for the
 *  assistant (timerVoice.ts). Its answer, in words for the model, replaces the server's. A running
 *  timer stopped by voice can still be brought back with the toast's Undo. */
function runVoiceTimer(cmd: TimerCommand): string {
  const plan = planTimer(cmd, getTimers(), Date.now())
  if (plan.start) startTimerSound(plan.start)
  for (const id of plan.stop) { if (getTimers().find(x => x.id === id)?.done) stopTimer(id); else cancelTimer(id) }
  return plan.output
}

export default function Assistant() {
  const [status, setStatus] = useState<AssistantStatus | null>(null)
  const [open, setOpen] = useState(false)
  // A family member is teaching it their voice (VoiceLearn): no call, no listening for its name, so
  // it doesn't answer the sentences they repeat.
  const [learning, setLearning] = useState(false)
  const learningRef = useRef(false)
  // This page is the one in this browser that listens and talks (see the lock below).
  const [holder, setHolder] = useState(() => typeof navigator === 'undefined' || !navigator.locks)
  const [phase, setPhase] = useState<Phase>('ready')
  const [heard, setHeard] = useState('') // what the microphone is hearing right now
  const [turns, setTurns] = useState<Turn[]>([])
  const [note, setNote] = useState('') // a problem, said plainly
  const { parentDevice } = useApp()
  const [showLog, setShowLog] = useState(false)
  const [showMemory, setShowMemory] = useState(false)
  const [homeSpeakers, setHomeSpeakers] = useState<string | null>(null) // what the home speaker check found, said plainly
  const [showSettings, setShowSettings] = useState(false) // this screen's voice settings, folded away by default
  const [showEarlier, setShowEarlier] = useState(false) // earlier turns of the conversation, folded away by default
  const [typed, setTyped] = useState('')
  const [wakeOn, setWakeOn] = useState(() => localStorage.getItem(WAKE_KEY) === '1')
  const [woke, setWoke] = useState(false) // the wake word was heard; the rest of the sentence is coming
  const [bargeOn, setBargeOn] = useState(() => localStorage.getItem(BARGE_KEY) === '1')
  const [boostOn, setBoostOn] = useState(() => localStorage.getItem(WAKE_BOOST_KEY) === '1')
  const [hearing, setHearing] = useState<Hearing>(savedHearing)
  const hearingRef = useRef<Hearing>(hearing)
  const [liveOn, setLiveOn] = useState(() => localStorage.getItem(ENGINE_KEY) !== 'realtime')
  const liveRef = useRef(liveOn)
  useEffect(() => { liveRef.current = liveOn }, [liveOn])
  const [callVoice, setCallVoice] = useState(() => localStorage.getItem(CALL_VOICE_KEY) ?? '')
  const callVoiceRef = useRef(callVoice)
  useEffect(() => { callVoiceRef.current = callVoice }, [callVoice])
  useEffect(() => { hearingRef.current = hearing }, [hearing])
  const [who, setWho] = useState<'ask' | 'voice'>('ask') // who the panel is talking to: the usual assistant, or the one you call (talking mode)
  const [inCall, setInCall] = useState(false)
  const [twoHelpers, setTwoHelpers] = useState(() => localStorage.getItem(TWO_HELPERS_KEY) === '1')
  const [natural, setNatural] = useState(() => localStorage.getItem(NATURAL_KEY) !== '0')
  const naturalRef = useRef(false) // read aloud in the assistant's own voice (OpenAI), when the server can
  const playing = useRef<HTMLAudioElement | null>(null)
  const callRef = useRef<TalkCall | null>(null)
  const [lastUse, setLastUse] = useState(0)
  const [voicePick, setVoicePick] = useState<VoicePick>(savedVoice)
  const voices = useVoices()
  const voiceName = pickVoice(voices, speechLang(), voicePick.name)
  const voiceRef = useRef({ name: voiceName ?? undefined, pitch: PITCHES[voicePick.pitch] })
  useEffect(() => { voiceRef.current = { name: voiceName ?? undefined, pitch: PITCHES[voicePick.pitch] } }, [voiceName, voicePick.pitch])
  const changeVoice = (v: Partial<VoicePick>) => {
    const next = { ...voicePick, ...v }
    setVoicePick(next)
    localStorage.setItem(VOICE_KEY, JSON.stringify(next))
    stopSpeaking()
    void speak(t('Hi! This is how I sound.'), 1, speechLang(), { name: (next.name ? next.name : voiceName) ?? undefined, pitch: PITCHES[next.pitch] })
  }
  const rec = useRef<Recognition | null>(null)
  const wakeRec = useRef<Recognition | null>(null)
  const turnsRef = useRef<Turn[]>([])
  const openRef = useRef(false)
  const talkRun = useRef(0) // bumped to stop an answer being read aloud, its later sentences too
  const saying = useRef('') // the answer being read aloud, so its echo in the microphone isn't taken as someone talking
  const canHear = typeof window !== 'undefined' && !!Recognizer()
  const callable = !!status?.voice && canTalk()
  // The one you call is the family's only assistant on this screen (always, when the server has no Claude key).
  const onlyCall = callable && (!twoHelpers || status?.ask === false)
  const talkMode = (who === 'voice' || onlyCall) && callable

  useEffect(() => { api.getAssistant().then(setStatus).catch(() => setStatus(null)) }, [])
  // The round button's panda stops moving after a while without a touch (styles.css), so the wall
  // screen isn't redrawn all day for nobody.
  const [resting, setResting] = useState(false)
  useEffect(() => {
    let id = setTimeout(() => setResting(true), REST_AFTER_MS)
    const wake = () => { setResting(false); clearTimeout(id); id = setTimeout(() => setResting(true), REST_AFTER_MS) }
    window.addEventListener('pointerdown', wake, true)
    window.addEventListener('keydown', wake, true)
    return () => { clearTimeout(id); window.removeEventListener('pointerdown', wake, true); window.removeEventListener('keydown', wake, true) }
  }, [])
  useEffect(() => { turnsRef.current = turns }, [turns])
  useEffect(() => { openRef.current = open }, [open])

  useEffect(() => { naturalRef.current = natural && !!status?.speech }, [natural, status])
  // A timer the assistant started says its name when it rings, once ("Timern för pastan är klar!"),
  // so the kitchen hears which one; the beeps keep going until someone says stop or taps OK. Not
  // in the middle of a call, which would talk over it.
  useEffect(() => {
    const told = new Set(getTimers().filter(x => x.done).map(x => x.id))
    return subscribeTimers(() => {
      for (const x of getTimers()) {
        if (!x.done || told.has(x.id) || x.key !== VOICE_TIMER_KEY) continue
        told.add(x.id)
        if (callRef.current) continue
        const name = ownName(x)
        const line = name ? t('The {name} timer is done!', { name }) : t('The timer is done!')
        const say = () => sayLine(line, speechLang(), naturalRef.current).catch(() => {})
        // Every open window of the app sees the timer ring: only the first to get here says it.
        const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
        if (!locks) { void say(); continue }
        void locks.request(TIMER_SAY_LOCK + x.id, { ifAvailable: true }, async lock => {
          if (!lock) return
          await say()
          await new Promise(r => setTimeout(r, 10_000)) // a window that's late still finds it taken
        }).catch(() => {})
      }
    })
  }, [])
  /** Stops whatever is being read aloud, in either voice. */
  const hush = useCallback(() => {
    stopSpeaking()
    const a = playing.current
    playing.current = null
    if (a) { a.pause(); a.removeAttribute('src'); a.load() }
  }, [])
  /** Plays one piece of the assistant's own voice; true once it has played to the end (or was
   *  stopped on purpose), false when no sound came: blocked, broken, or silent for too long. */
  const playPiece = useCallback((audio: Blob, run: number) => new Promise<boolean>(resolve => {
    const url = URL.createObjectURL(audio)
    const a = new Audio(url)
    a.playbackRate = 1.1 // a touch quicker than the voice reads: everyday pace, the pitch kept
    playing.current = a
    let started = false
    const done = (ok: boolean) => { clearTimeout(wait); URL.revokeObjectURL(url); a.onended = a.onerror = a.onpause = a.onplaying = null; resolve(ok) }
    // No sound within a few seconds (autoplay blocked, a stuck device): the browser's voice takes over.
    const wait = setTimeout(() => { if (!started) { a.pause(); done(false) } }, 4000)
    a.onplaying = () => { started = true; if (run === talkRun.current) setPhase('speaking') }
    a.onended = () => done(true)
    a.onpause = () => done(run !== talkRun.current || started)
    a.onerror = () => done(false)
    a.play().catch(err => { console.warn('assistant voice: could not play', err); done(false) })
  }), [])
  /** Reads an answer aloud sentence by sentence while it is still arriving: each sentence's sound
   *  is fetched as soon as the sentence is complete and played in turn. A sentence without sound
   *  (no OpenAI voice, blocked, too slow) is read in the browser's voice instead. */
  const voiceQueue = useCallback((run: number) => {
    const texts: string[] = []
    const sounds: Promise<Blob | null>[] = []
    let ended = false
    let wake: (() => void) | null = null
    const nudge = () => { const w = wake; wake = null; w?.() }
    const live = () => run === talkRun.current && openRef.current
    const done = (async () => {
      for (let i = 0; ; i++) {
        while (i >= texts.length && !ended) await new Promise<void>(r => { wake = r })
        if (i >= texts.length || !live()) return
        saying.current = texts.slice(0, i + 1).join(' ')
        const audio = await sounds[i]
        if (!live()) return
        if (audio && await playPiece(audio, run)) continue
        if (!live()) return
        setPhase('speaking')
        for (const chunk of speechChunks(texts[i])) {
          if (!live()) return
          await speak(chunk, 1, speechLang(), voiceRef.current)
        }
      }
    })()
    return {
      push(text: string) {
        texts.push(text)
        sounds.push(naturalRef.current ? api.assistantSpeech(text).catch(err => { console.warn('assistant voice: no audio', err); return null }) : Promise.resolve(null))
        nudge()
      },
      end() { ended = true; nudge() },
      done,
    }
  }, [playPiece])

  const stopListening = useCallback(() => {
    const r = rec.current
    rec.current = null
    if (r) { r.onend = null; r.onresult = null; r.onerror = null; try { r.abort() } catch { /* already stopped */ } }
  }, [])

  const ask = useCallback(async (question: string) => {
    const q = question.trim()
    if (!q) return
    stopListening()
    setHeard('')
    setNote('')
    setPhase('thinking')
    setLastUse(Date.now())
    const prior = turnsRef.current
    const run = ++talkRun.current
    setTurns(ts => [...ts, { role: 'user', text: q }])
    // The answer shows and is read aloud while it is still being written.
    const voice = voiceQueue(run)
    const split = sentenceSplitter()
    let written = ''
    try {
      const res = await api.askAssistantStream(q, prior, piece => {
        if (run !== talkRun.current || !openRef.current) return
        written += piece
        const shown = speakable(written)
        if (shown) setTurns(nextHistory(prior, q, shown, 12))
        for (const sentence of split.push(piece)) voice.push(sentence)
      })
      api.getAssistant().then(setStatus).catch(() => {})
      if (!openRef.current || run !== talkRun.current) { voice.end(); return }
      setTurns(nextHistory(prior, q, res.answer, 12))
      if (res.open) location.hash = gameLink(res.open)
      if (res.timer) runVoiceTimer(res.timer)
      // Pieces the stream didn't carry (a refusal, or "Sorry, I didn't get that") are said whole.
      const left = written.trim() ? split.end() : [res.answer]
      for (const sentence of left) voice.push(sentence)
      voice.end()
      await voice.done
      if (!openRef.current || run !== talkRun.current) return // stopped: whatever stopped it carries on
      setLastUse(Date.now())
      listenRef.current(true) // a follow-up ("and tomorrow?") without tapping again
    } catch (e) {
      voice.end()
      if (run !== talkRun.current) return
      setTurns(prior)
      setNote(e instanceof ApiError ? e.message : t("I can't reach the internet right now. Try again soon."))
      setPhase('ready')
    }
  }, [stopListening, voiceQueue])

  /** Listens for one question. `followUp`: after an answer, silence just ends the conversation's turn. */
  const listen = useCallback((followUp = false) => {
    const Ctor = Recognizer()
    stopListening()
    talkRun.current++
    hush()
    if (!Ctor || learningRef.current) { setPhase('ready'); return }
    const r = new Ctor()
    r.lang = speechLang()
    r.continuous = false
    r.interimResults = true
    r.maxAlternatives = 1
    let final = ''
    r.onresult = (e) => {
      let interim = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i]
        if (res.isFinal) final += res[0].transcript
        else interim += res[0].transcript
      }
      setHeard((final + ' ' + interim).trim())
    }
    r.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') setNote(t('The microphone is blocked. Allow it in the browser to talk to me.'))
      else if (e.error === 'network') setNote(t("I can't reach the internet right now. Try again soon."))
    }
    r.onend = () => {
      if (rec.current !== r) return
      rec.current = null
      if (final.trim()) void ask(final)
      else { setHeard(''); setPhase('ready'); if (!followUp) setLastUse(Date.now()) }
    }
    rec.current = r
    setPhase('listening')
    setNote('')
    try { r.start() } catch { setPhase('ready') }
  }, [ask, stopListening, hush])
  const listenRef = useRef(listen)
  useEffect(() => { listenRef.current = listen }, [listen])

  const earRef = useRef<() => void>(() => {}) // the early words while a call connects (earlyEar)
  const hangUp = useCallback(() => {
    earRef.current()
    const call = callRef.current
    callRef.current = null
    call?.hangUp()
    setInCall(false)
  }, [])

  /** Talking mode: a live call with the assistant's voice. `first`: what was said after the wake word. */
  const closeRef = useRef<() => void>(() => {}) // close(), for the call's end (close is defined below)
  // What was said with the wake word, to tell whose voice it is (voiceId.ts). Worked out only once the
  // call is connected: the voice model holds up the whole page for a second or more on the wall screen.
  const speakerRef = useRef<Float32Array | null>(null)
  const talk = useCallback(async (first?: string, retry = false) => {
    if (learningRef.current) return
    hangUp()
    stopListening()
    talkRun.current++
    hush()
    setNote('')
    setHeard('')
    // Listening from the first moment, never "thinking" while it connects: what's said meanwhile
    // shows at once, and the call hears it as soon as it's there (catchUp.ts).
    setPhase('listening')
    setInCall(true)
    let early = ''
    const stopEar = earlyEar(text => { early = text; if (openRef.current) setHeard(text) })
    earRef.current = stopEar
    // Everything said in this call, for the assistant to note what's worth remembering when it ends.
    const talkLog: TalkLine[] = []
    const add = (role: Turn['role'], text: string) => {
      talkLog.push({ role, text })
      setTurns(ts => [...ts, { role, text }].slice(-12))
    }
    const speaker = speakerRef.current
    speakerRef.current = null
    let told = false
    let toldName: string | undefined // who the screen thinks is talking, by voice
    // Not known from the wake word (said alone, or too short to tell): what's said in the call tells,
    // the first two things said, until one of them is sure.
    let callEar: VoiceEar | null = null
    let tries = 0
    const tellWho = (who: Voiceprint | null, call: TalkCall | null) => {
      if (!who || told || !call || callRef.current !== call) return
      told = true
      toldName = who.name
      setNote(t('Sounds like {name}.', { name: who.name }))
      call.tell(speakerNote(who.name))
    }
    // What was said with the wake word goes to the call as text, so it never comes back as heard speech.
    if (first?.trim() && !retry) add('user', first.trim())
    try {
      const call = await startTalk({
        mood: m => {
          if (m === 'speaking') { stopEar(); wakeTally.firstSound(Date.now()) } // its own voice isn't the person talking
          if (openRef.current) setPhase(m === 'ready' ? 'listening' : m)
        },
        // What it hears shows while the person talks, then becomes their turn: never only "listening".
        // The call's own words take over from the early ones, without showing less than was already there.
        hearing: text => { stopEar(); if (openRef.current) setHeard(early.length > text.length ? early : text) },
        heard: text => {
          stopEar()
          early = ''
          setHeard('')
          add('user', text)
          if (!callEar) return
          const clip = callEar.last(4000)
          if (told || ++tries >= 2) { callEar.stop(); callEar = null }
          if (told) return
          void whoIsTalking(clip).catch(() => null).then(who => {
            tellWho(who, callRef.current)
            if (told && callEar) { callEar.stop(); callEar = null }
          })
        },
        mic: stream => {
          // Even when the wake word's clip is being checked: if it can't tell, this one can.
          if (!voiceprints().length) return
          callEar = new VoiceEar(6000)
          void callEar.start(stream).catch(() => {})
        },
        said: text => add('assistant', text),
        // Music Spotify can't start on a Sonos speaker: this screen starts it through the home network if it can.
        lasted: seconds => { api.voiceEnd(seconds, onlyCall ? talkLog : undefined, toldName).catch(() => {}) },
        tool: async (name, input) => {
          const r = await api.voiceTool(name, input)
          if (r.open) location.hash = gameLink(r.open) // "jag vill spela schack": the game opens on this screen
          if (r.timer) return runVoiceTimer(r.timer) // the timers are on this screen: it answers
          if (!r.home && !r.cast) return r.output
          const done = r.home ? await playAtHome(r.home) : await castAtHome(r.cast!)
          // Into the log, so a grown-up can see why music or the TV didn't start. Model-facing English.
          void api.voiceHome(done ?? NO_HELPER).catch(() => {})
          return done ?? r.output
        },
        // The voice said it's doing something and handed nothing over: this screen has it done.
        task: async request => {
          const r = await api.voiceTask(request)
          if (r.open) location.hash = gameLink(r.open)
          let output = r.timer ? runVoiceTimer(r.timer) : r.output
          if (r.home || r.cast) {
            const done = r.home ? await playAtHome(r.home) : await castAtHome(r.cast!)
            void api.voiceHome(done ?? NO_HELPER).catch(() => {})
            output = done ?? r.output
          }
          return { output, done: r.done, quiet: r.done.length > 0 && r.done.every(name => quietAfter(name, output)) }
        },
        blocked: () => setNote(t('The sound is blocked. Tap the screen so I can talk.')),
        ended: (why, detail, asked) => {
          stopEar()
          setHeard('')
          callEar?.stop()
          callEar = null
          // The only assistant: a call that went quiet closes the panel at once, so "Hej Konrad" is heard again.
          if (why === 'quiet' && onlyCall) { closeRef.current(); return }
          callRef.current = null
          setInCall(false)
          setPhase('ready')
          setLastUse(Date.now())
          if (why === 'time') setNote(t('That call is over. Tap me to talk again.'))
          else if (why === 'error') setNote(t("I can't reach the internet right now. Try again soon."))
          else if (why === 'silent' && !retry && openRef.current) {
            // Not a word from the voice: the call starts once more, with what was asked, before giving up.
            setTimeout(() => { if (openRef.current && !callRef.current) void talkRef.current(asked ?? first, true) }, 300)
          }
          else if (why === 'silent') {
            // Never just gone: it says, in the browser's own voice, that the answer didn't come.
            const sorry = t("Sorry, I heard you but my voice didn't answer. Say it again, or tap me.")
            setNote(detail ? `${sorry} (${detail})` : sorry)
            void speak(sorry, 1, speechLang(), voiceRef.current).catch(() => {})
          }
        },
      }, sdp => api.startVoiceCall(sdp, hearingRef.current, onlyCall ? 'main' : 'call', callVoiceRef.current || (onlyCall ? 'ash' : undefined), onlyCall && liveRef.current ? 'live' : 'realtime', first), first)
      if (!openRef.current || learningRef.current) { call.hangUp(); return }
      callRef.current = call
      // Whose voice it was is told mid-call, once it's worked out: the call never waits for it.
      if (speaker) void whoIsTalking(speaker).catch(() => null).then(who => tellWho(who, call))
    } catch (e) {
      const ear = callEar as VoiceEar | null // set by the call's handlers
      ear?.stop()
      stopEar()
      setInCall(false)
      setPhase('ready')
      console.warn('talking mode:', e)
      setNote(e instanceof ApiError ? e.message
        : e instanceof DOMException && e.name === 'NotAllowedError' ? t('The microphone is blocked. Allow it in the browser to talk to me.')
        : t("The call couldn't start: {reason}", { reason: e instanceof Error ? e.message : String(e) }))
    }
  }, [hangUp, stopListening, hush, onlyCall])

  const talkRef = useRef(talk)
  useEffect(() => { talkRef.current = talk }, [talk])

  /** Opens the panel: `as` 'voice' calls the talking-mode assistant (its own name and wake word). */
  const openPanel = useCallback((question?: string, as: 'ask' | 'voice' = 'ask') => {
    window.dispatchEvent(new Event(FRAME_WAKE_EVENT)) // the picture frame steps aside, like a tap
    setOpen(true)
    openRef.current = true
    setLastUse(Date.now())
    if (onlyCall) as = 'voice'
    setWho(as)
    if (as === 'voice' && callable) void talk(question)
    else if (question?.trim()) void ask(question)
    else if (canHear) listen()
  }, [ask, listen, canHear, callable, onlyCall, talk])

  const close = useCallback(() => {
    openRef.current = false
    setOpen(false)
    setWoke(false)
    hangUp()
    stopListening()
    talkRun.current++
    hush()
    setPhase('ready')
    setHeard('')
    setNote('')
    setTurns([])
    setShowEarlier(false)
    setShowSettings(false)
  }, [stopListening, hangUp, hush])

  useEffect(() => { closeRef.current = close }, [close])
  // A conversation left alone closes by itself.
  useEffect(() => {
    if (!open || phase !== 'ready' || learning) return
    const id = setTimeout(close, Math.max(1000, lastUse + CLOSE_AFTER_MS - Date.now()))
    return () => clearTimeout(id)
  }, [open, phase, lastUse, close, learning])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, close])

  // Talking over an answer: on a screen that allows it, the microphone listens for "stopp" or the
  // name while the answer is read aloud, and then listens for the next question.
  useEffect(() => {
    const Ctor = Recognizer()
    if (!open || phase !== 'speaking' || !bargeOn || inCall || !Ctor || !status) return
    let stopped = false
    let r: Recognition | null = null
    const begin = () => {
      if (stopped) return
      const next = new Ctor()
      next.lang = speechLang()
      next.continuous = true
      next.interimResults = true
      next.maxAlternatives = 1
      next.onresult = (e) => {
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const heardIt = e.results[i]
          // Near the screen only: wait for the whole phrase, and only when it was heard clearly.
          if (hearingRef.current === 'near' && !heardIt.isFinal) continue
          if (heardIt.isFinal && !clearEnough(heardIt[0], hearingRef.current)) continue
          if (!interruptedBy(heardIt[0].transcript, saying.current, status.wakeWords)) continue
          stopped = true
          next.onend = null
          try { next.abort() } catch { /* already stopped */ }
          talkRun.current++
          hush()
          setTimeout(() => { if (openRef.current) listenRef.current(true) }, 150) // the microphone needs a moment to be free
          return
        }
      }
      next.onend = () => { if (!stopped) setTimeout(begin, 300) }
      r = next
      try { next.start() } catch { /* the microphone is busy: no talking over this answer */ }
    }
    begin()
    return () => {
      stopped = true
      if (r) { r.onend = null; r.onresult = null; try { r.abort() } catch { /* already stopped */ } }
    }
  }, [open, phase, bargeOn, inCall, status, hush])

  // One page of this browser listens for its name and talks: a forgotten tab or a second window would
  // otherwise both hear "Hej Konrad" and both answer, or keep cutting each other's listening short.
  // The page in view takes over and keeps it through a whole conversation; a page that's taken over
  // from waits its turn, which comes when the other one is hidden or closed.
  useEffect(() => {
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
    if (!locks || !status?.enabled || !wakeOn) return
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
  }, [status?.enabled, wakeOn])

  // Teaching it a voice: the call hangs up and nothing listens until it's done.
  const learnVoice = useCallback((busy: boolean) => {
    learningRef.current = busy
    setLearning(busy)
    if (!busy) return
    hangUp()
    stopListening()
    talkRun.current++
    hush()
    setPhase('ready')
  }, [hangUp, stopListening, hush])

  // The wake word: while this screen listens for it and nothing else is using the microphone.
  useEffect(() => {
    const Ctor = Recognizer()
    if (!status?.enabled || !wakeOn || open || !holder || learning || !Ctor) return
    let stopped = false
    let failures = 0
    let restart: ReturnType<typeof setTimeout> | undefined
    let giveUp: ReturnType<typeof setTimeout> | undefined
    // After the wake word: which result held it, what was said since (one piece per result), and which
    // assistant it was for. The panel shows while the rest of the sentence is heard.
    // With voices learned on this screen: once the wake word is heard, what's said next is kept from
    // the call's microphone (never a microphone of its own while waiting), to tell whose voice it is.
    const knowsVoices = voiceprints().length > 0
    if (knowsVoices) void loadVoiceModel().catch(() => {})
    // "Hear children better": the microphone through a compressor and gain of its own (wakeEar.ts).
    let boosted: BoostedMic | null = null
    const boosting = boostOn ? boostedMic().then(b => { if (stopped) b?.stop(); else boosted = b; return b }) : null
    let ear: VoiceEar | null = null
    const stopEar = () => { ear?.stop(); ear = null }
    const quiet = () => {
      clearTimeout(restart)
      restart = undefined
      closeSpan(listenWanted)
      closeSpan(listenHeard)
      const r = wakeRec.current
      wakeRec.current = null
      if (r) { r.onend = null; try { r.abort() } catch { /* already stopped */ } }
    }
    let wakeAt = -1
    let parts: string[] = []
    let asCall = false
    let greeted = false // a hello or goodbye said in its own right, answered as said
    let onlyHello = false // nothing but the wake phrase so far, and it ended: a short wait for more
    const heardSince = () => parts.filter(Boolean).join(' ').trim()
    const go = () => {
      stopped = true
      clearTimeout(giveUp)
      quiet()
      if (ear) { speakerRef.current = ear.last(4000); stopEar() }
      const said = heardSince()
      openPanel(greeted || said.split(' ').length >= 2 ? said : undefined, asCall ? 'voice' : 'ask')
      setWoke(false)
    }
    let lastEvent = Date.now() // anything from the listening session: one that goes silent for good is stuck
    let startedAt = 0
    const begin = () => {
      restart = undefined
      if (stopped || document.hidden) return
      openSpan(listenWanted)
      const r = new Ctor()
      lastEvent = Date.now()
      startedAt = 0
      wakeAt = -1 // result numbers start again with each listening session
      parts = []
      greeted = false
      onlyHello = false
      r.lang = speechLang()
      r.continuous = true
      r.interimResults = true
      r.maxAlternatives = 5
      r.onaudiostart = () => { lastEvent = startedAt = Date.now(); openSpan(listenHeard) }
      r.onresult = (e) => {
        failures = 0
        lastEvent = Date.now()
        listenTrouble = null
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const res = e.results[i]
          if (wakeAt < 0 || i === wakeAt) {
            // The browser's best guess, or one of its next guesses: a child's "Konrad" is often only
            // second or third best.
            let forCall: ReturnType<typeof wakeHow> = null
            let woken: ReturnType<typeof wakeHow> = null
            let alt = res[0]
            for (let k = 0; k < res.length && !woken; k++) {
              forCall = status.voice && canTalk() && !onlyCall ? wakeHow(res[k].transcript, status.voiceWakeWords ?? []) : null
              woken = forCall ?? wakeHow(res[k].transcript, status.wakeWords) // with only one assistant, its own wake word starts the call
              if (woken) alt = res[k]
            }
            const clear = woken !== null && (woken.hello || wakeClear(res[0], hearingRef.current))
            if (res.isFinal && (woken !== null || wakeish(res[0].transcript, [...status.wakeWords, ...(status.voiceWakeWords ?? [])]))) {
              noteHeard({ text: alt.transcript.trim(), sure: res[0].confidence ?? 0, result: clear ? 'woke' : woken ? 'unclear' : 'missed' })
            }
            if (woken === null) continue
            if (!clear) { // a TV or someone across the room
              if (res.isFinal && wakeAt >= 0) { wakeAt = -1; parts = []; clearTimeout(giveUp); stopEar(); setHeard(''); setWoke(false) }
              continue
            }
            if (wakeAt < 0) {
              // Heard the name: show the panel at once, with the words as they come, so it's clear
              // it's listening.
              wakeAt = i
              wakeTally.woke(Date.now())
              if (canTalk() && (onlyCall || forCall)) warmTalk() // the microphone gets ready while they finish
              const mic = knowsVoices ? warmMic() : null
              if (mic) { const e = new VoiceEar(6000); ear = e; void mic.then(m => ear === e ? e.start(m) : undefined).catch(() => {}) }
              window.dispatchEvent(new Event(FRAME_WAKE_EVENT))
              setPhase('listening')
              setWoke(true)
            }
            asCall = forCall !== null
            // "God morgon Konrad!" goes to him as said, so he answers in kind.
            const name = (asCall ? status.voiceName : status.name) || status.name
            greeted = !!woken.greeting
            parts[0] = woken.greeting ? woken.greeting[0].toUpperCase() + woken.greeting.slice(1) + ' ' + name + (woken.rest ? ', ' + woken.rest : '!') : woken.rest
            // Only the name or a hello, and the browser says that phrase ended: the question usually
            // follows in the same breath, so it waits a moment for it rather than saying hello first.
            onlyHello = res.isFinal && !woken.rest
          } else if (i > wakeAt) parts[i - wakeAt] = res[0].transcript.trim()
        }
        if (wakeAt < 0) return
        setHeard(heardSince())
        // It starts after a short pause, so "Hej Konrad, … vad blir det för mat?" is one question and
        // goes to the call whole (waitAfterWake).
        clearTimeout(giveUp)
        giveUp = setTimeout(() => { if (!stopped) go() }, waitAfterWake(onlyHello && !parts.slice(1).some(Boolean)))
      }
      r.onerror = (e) => {
        lastEvent = Date.now()
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { stopped = true; setNote(t('The microphone is blocked. Allow it in the browser to talk to me.')) }
        else if (e.error !== 'no-speech' && e.error !== 'aborted') { failures++; listenTrouble = { at: Date.now(), error: e.error } }
      }
      r.onend = () => {
        closeSpan(listenHeard)
        if (stopped) return
        if (wakeAt >= 0) { go(); return } // the browser stopped listening mid-question: ask what it has
        if (wakeRec.current === r) wakeRec.current = null
        // Chrome ends a listening session after a few seconds of quiet, a minute of talk or a network
        // hiccup: start again at once. Only failures in a row (short sessions) wait a little longer.
        if (startedAt && Date.now() - startedAt >= 5000) failures = 0
        restart = setTimeout(begin, restartDelay(failures))
      }
      wakeRec.current = r
      try { startOn(r, boosted?.track.readyState === 'live' ? boosted.track : null) } catch { restart = setTimeout(begin, 1000) }
    }
    const onVisible = () => {
      if (stopped) return
      if (document.hidden) quiet()
      else if (!wakeRec.current) begin()
    }
    document.addEventListener('visibilitychange', onVisible)
    // A watchdog: a screen in view that should be listening and isn't (a session that went quiet for
    // good, a restart that never came) starts listening again.
    const watch = setInterval(() => {
      if (stopped || document.hidden) return
      const r = wakeRec.current
      if (r && Date.now() - lastEvent > 75_000) { r.abort(); return } // its onend starts a new one
      if (!r && restart === undefined) begin()
    }, 10_000)
    // With the boost, listening starts once the boosted microphone is there (or isn't to be had).
    if (boosting) void boosting.then(() => { if (!stopped && !wakeRec.current) begin() })
    else begin()
    return () => {
      stopped = true
      boosted?.stop()
      boosted = null
      clearInterval(watch)
      clearTimeout(giveUp)
      stopEar()
      document.removeEventListener('visibilitychange', onVisible)
      quiet()
    }
  }, [status, wakeOn, open, holder, learning, openPanel, onlyCall, boostOn])

  // Once an hour, the page that listens tells the assistant's log how the wake word went (counts only),
  // so a grown-up can see whether children go unheard because it wasn't listening or misheard them.
  useEffect(() => {
    if (!status?.enabled || !wakeOn || !holder) return
    const id = setInterval(() => {
      const report = wakeTally.take(listenedShare(listenHeard, listenWanted, Date.now(), REPORT_EVERY_MS))
      if (worthSending(report)) void api.wakeReport(report).catch(() => {})
    }, REPORT_EVERY_MS)
    return () => clearInterval(id)
  }, [status?.enabled, wakeOn, holder])

  useEffect(() => () => { stopListening(); hush(); callRef.current?.hangUp() }, [stopListening, hush])

  if (!status?.enabled) return null
  const mainName = status.name
  const callName = onlyCall ? mainName : status.voiceName ?? '' // with only one assistant, the call is that one
  const name = talkMode ? callName : mainName
  const otherName = status.voiceName ?? ''
  const wakeWord = status.wakeWords[0] ?? t('Hi {name}', { name: mainName })
  const callWake = status.voiceWakeWords?.[0] ?? t('Hi {name}', { name: callName })
  // Only the latest question and answer show; earlier turns fold away so the panel stays calm.
  const lastQuestion = turns.map(x => x.role).lastIndexOf('user')
  const latest = lastQuestion >= 0 ? turns.slice(lastQuestion) : turns
  const earlier = lastQuestion > 0 ? turns.slice(0, lastQuestion) : []
  const submitTyped = (e: FormEvent) => { e.preventDefault(); const q = typed; setTyped(''); hangUp(); void ask(q) }
  const phaseText = phase === 'listening' ? t("I'm listening…") : phase === 'thinking' ? t('Let me think…') : phase === 'speaking' ? '' : turns.length || heard ? '' : talkMode ? (inCall ? '' : t('Tap the panda to call me.')) : canHear ? t('Tap the microphone and ask me something.') : t('Type a question below.')

  return <>
    {!open && !woke && (
      <button type="button" className={`assistant-fab${resting ? ' resting' : ''}`} onClick={() => openPanel()} aria-label={t('Ask {name}', { name: mainName })}>
        <Panda />
        <span className="assistant-fab-name" aria-hidden="true">{mainName}</span>
      </button>
    )}
    {(open || woke) && (
      <div className="assistant-backdrop" onClick={e => { if (e.target === e.currentTarget) close() }}>
        <div className="assistant-panel" role="dialog" aria-modal="true" aria-label={name}>
          <div className="assistant-head">
            <h2>{name}</h2>
            <button type="button" className="icon-btn" onClick={() => setShowSettings(v => !v)} aria-pressed={showSettings} aria-label={t('Settings for {name} on this screen', { name })}><SettingsIcon /></button>
            <button type="button" className="icon-btn" onClick={close} aria-label={t('Close')}><XIcon /></button>
          </div>
          <div className="assistant-main">
            <div className="assistant-side">
              {!canHear && !talkMode && <div className="assistant-face"><Panda mood={phase} /></div>}
              {talkMode && (
                <button type="button" className={`assistant-orb ${inCall ? 'in-call' : ''} ${phase}`} onClick={() => (inCall ? (hangUp(), setPhase('ready')) : void talk())}
                  aria-label={inCall ? t('End the call with {name}', { name }) : t('Call {name}', { name })} aria-pressed={inCall}>
                  <Panda mood={phase} auntie={!onlyCall} />
                  <span className="assistant-orb-word">{inCall ? t('End call') : t('Call')}</span>
                </button>
              )}
              {canHear && !talkMode && (
                <button type="button" className={`assistant-orb ${phase}`} onClick={() => (phase === 'listening' ? stopListening() : listen())}
                  aria-label={phase === 'listening' ? t('Stop listening') : t('Talk to {name}', { name })} aria-pressed={phase === 'listening'}>
                  <Panda mood={phase} />
                  <span className="assistant-orb-word">{phase === 'listening' ? t('Listening') : phase === 'thinking' ? t('Thinking') : phase === 'speaking' ? t('Talking') : t('Talk')}</span>
                </button>
              )}
              {talkMode && !onlyCall && (
                <button type="button" className="btn assistant-switch" onClick={() => { hangUp(); setWho('ask'); setPhase('ready'); setNote('') }}>
                  {t('Back to {name}', { name: mainName })}
                </button>
              )}
              {callable && !talkMode && (
                <button type="button" className="btn assistant-switch" onClick={() => { stopListening(); setWho('voice'); void talk() }}>
                  {t('📞 Call {name}', { name: callName })}
                </button>
              )}
            </div>
            {showSettings ? (
              <div className="assistant-settings">
                {canHear && (
                  <Switch checked={wakeOn} onChange={on => { setWakeOn(on); localStorage.setItem(WAKE_KEY, on ? '1' : '0') }}
                    label={onlyCall ? t('Wake me with “{wake}” on this screen', { wake: wakeWord }) : callable ? t('Wake us with “{wake}” or “{call}” on this screen', { wake: wakeWord, call: callWake }) : t('Wake me with “{wake}” on this screen', { wake: wakeWord })}
                    hint={onlyCall ? t('The microphone stays on while the screen is awake, and the browser’s speech service listens for my name.') : callable ? t('The microphone stays on while the screen is awake, and the browser’s speech service listens for our names.') : t('The microphone stays on while the screen is awake, and the browser’s speech service listens for my name.')} />
                )}
                {canHear && wakeOn && (
                  <Switch checked={boostOn} onChange={on => { setBoostOn(on); localStorage.setItem(WAKE_BOOST_KEY, on ? '1' : '0') }}
                    label={t('Hear children better (test)')}
                    hint={t('Turns the microphone up before I listen for my name, so a child a few steps away is heard. Try it if children aren’t heard; turn it off if it gets worse.')} />
                )}
                {canHear && !onlyCall && (
                  <Switch checked={bargeOn} onChange={on => { setBargeOn(on); localStorage.setItem(BARGE_KEY, on ? '1' : '0') }}
                    label={t('Stop me by saying “stop” or “{name}”', { name: mainName })}
                    hint={t('While I talk, I listen for that. Best on a screen with good speakers and microphone; on a phone on speaker I might stop myself.')} />
                )}
                {(canHear || callable) && <>
                  <div className="settings-row-label" aria-hidden="true">{t('How far away I hear people')}</div>
                  <Segmented label={t('How far away I hear people')} value={hearing} onChange={h => { setHearing(h); localStorage.setItem(HEARING_KEY, h) }}
                    options={[{ key: 'near', label: t('Close by') }, { key: 'normal', label: t('Normal') }, { key: 'room', label: t('Whole room') }]} />
                  <p className="settings-row-sub">{t('Close by: only someone at the screen, so a TV or people talking further away don’t wake or stop me.')}</p>
                </>}
                {status.speech && !onlyCall && (
                  <Switch checked={natural} onChange={on => { hush(); setNatural(on); localStorage.setItem(NATURAL_KEY, on ? '1' : '0') }}
                    label={t('Use {name}’s own voice', { name: mainName })}
                    hint={t('A natural voice through OpenAI. Off: the browser’s voice reads the answers.')} />
                )}
                {!(natural && status.speech) && !onlyCall && <div className="assistant-voice">
                  {voices.length > 0 && (
                    <Choose label={t('Voice')} sheet value={voiceName ?? ''} onChange={name => changeVoice({ name: String(name) })}
                      options={voicesFor(voices, speechLang()).map(v => ({ value: v.name, label: v.name }))} />
                  )}
                  <div className="settings-row-label" aria-hidden="true">{t('Voice pitch')}</div>
                  <Segmented label={t('Voice pitch')} value={voicePick.pitch} onChange={pitch => changeVoice({ pitch })}
                    options={[{ key: 'light', label: t('Light') }, { key: 'normal', label: t('Normal') }, { key: 'deep', label: t('Deep') }]} />
                </div>}
                {callable && status.ask !== false && (
                  <Switch checked={twoHelpers} onChange={on => { hangUp(); setTwoHelpers(on); localStorage.setItem(TWO_HELPERS_KEY, on ? '1' : '0'); if (!on) setWho('voice') }}
                    label={t('Two helpers: {name} and {other}', { name: mainName, other: otherName })}
                    hint={t('{name} answers one question at a time, and you call {other} for a conversation. Off: {name} talks with you live, which is the fastest.', { name: mainName, other: otherName })} />
                )}
                {onlyCall && (
                  <Switch checked={liveOn} onChange={on => { hangUp(); setLiveOn(on); localStorage.setItem(ENGINE_KEY, on ? 'live' : 'realtime') }}
                    label={t('Swedish voice (GPT-Live)')}
                    hint={t('OpenAI’s newer voice, made for {name} as a Swedish grandpa. Off: the older voices below.', { name: mainName })} />
                )}
                {onlyCall && !liveOn && (
                  <Choose label={t('Voice')} sheet value={callVoice || 'ash'} hint={t('Pick one, then call me to hear it. It’s saved on this screen.')}
                    onChange={v => { hangUp(); setCallVoice(String(v)); localStorage.setItem(CALL_VOICE_KEY, String(v)) }}
                    options={CALL_VOICES.map(v => ({ value: v.value, label: v.man ? t('{voice}, a man’s voice', { voice: v.value[0].toUpperCase() + v.value.slice(1) }) : t('{voice}, a woman’s voice', { voice: v.value[0].toUpperCase() + v.value.slice(1) }) }))} />
                )}
                {callable && <>
                  <button type="button" className="btn assistant-switch" onClick={() => { setHomeSpeakers(t('Looking…')); void homeRooms().then(rooms => setHomeSpeakers(rooms?.length ? t('Speakers on this home network: {rooms}', { rooms: rooms.map(r => r.name).join(', ') }) : t('No speaker helper found on this computer.'))) }}>
                    {t('Find speakers on the home network')}
                  </button>
                  {homeSpeakers && <p className="settings-row-sub" role="status">{homeSpeakers}</p>}
                </>}
                {wakeOn && <HeardJustNow listening={holder} />}
                {onlyCall && canTalk() && <VoiceLearn assistant={mainName} onBusy={learnVoice} />}
                {parentDevice && <button type="button" className="link-btn" onClick={() => setShowLog(true)}>{callable && !onlyCall ? t('What {name} and {other} have done', { name: mainName, other: callName }) : t('What {name} has done', { name: mainName })}</button>}
                {parentDevice && onlyCall && <button type="button" className="link-btn" onClick={() => setShowMemory(true)}>{t('What {name} remembers', { name: mainName })}</button>}
                {!onlyCall && <p className="assistant-foot">{tn(status.left, '{n} question left today', '{n} questions left today')}</p>}
                <button type="button" className="btn assistant-switch" onClick={() => setShowSettings(false)}>{t('Done')}</button>
              </div>
            ) : (
              <div className="assistant-chat">
                <div className="assistant-talk" aria-live="polite">
                  {earlier.length > 0 && (
                    <button type="button" className="link-btn assistant-earlier" aria-expanded={showEarlier} onClick={() => setShowEarlier(v => !v)}>
                      {showEarlier ? t('Hide earlier') : tn(earlier.length, 'Show {n} earlier message', 'Show {n} earlier messages')}
                    </button>
                  )}
                  {(showEarlier ? turns : latest).map((turn, i) => <p key={i} className={`assistant-bubble ${turn.role === 'user' ? 'from-you' : 'from-assistant'}`}>{turn.text}</p>)}
                  {heard && <p className="assistant-bubble from-you hearing">{heard}</p>}
                  {phaseText && <p className="assistant-phase">{phaseText}</p>}
                  {note && <p className="assistant-note" role="alert">{note}</p>}
                </div>
                {!talkMode && <form className="assistant-type" onSubmit={submitTyped}>
                  <input className="field" value={typed} onChange={e => setTyped(e.target.value)} maxLength={500} placeholder={t('Or type a question…')} aria-label={t('Question for {name}', { name })} />
                  <button type="submit" className="btn btn-primary" disabled={!typed.trim() || phase === 'thinking'}>{t('Ask')}</button>
                </form>}
              </div>
            )}
          </div>
        </div>
      </div>
    )}
    {showLog && <AssistantLog name={status?.name ?? ''} onClose={() => setShowLog(false)} />}
    {showMemory && <AssistantMemory name={status?.name ?? ''} onClose={() => setShowMemory(false)} />}
  </>
}

/** How each kind of log line reads (the action is the tool's name). */
/** What the wake-word listener heard lately, and whether listening failed (see heardNotes). */
function HeardJustNow({ listening }: { listening: boolean }) {
  const [now] = useState(() => Date.now())
  const notes = heardNotes.filter(n => now - n.at < HEARD_KEEP_MS)
  const trouble = listenTrouble && now - listenTrouble.at < HEARD_KEEP_MS ? listenTrouble : null
  const share = listenedShare(listenHeard, listenWanted, now, HEARD_KEEP_MS)
  const voice = lastVoiceCheck()
  const recentVoice = voice && now - voice.at < HEARD_KEEP_MS ? voice : null
  return (
    <div className="assistant-heard">
      <div className="settings-row-label">{t('What I heard just now')}</div>
      <p className="settings-row-sub">{t('Kept on this screen for 15 minutes, so you can see why someone wasn’t heard.')}</p>
      {!listening && <p className="settings-row-sub" role="status">{t('Another window of this app on this computer is listening for my name, so this one isn’t.')}</p>}
      {share !== null && <p className="settings-row-sub">{t('I listened for my name {n} % of the time in the last 15 minutes.', { n: Math.round(share * 100) })}</p>}
      {trouble && <p className="settings-row-sub" role="status">{t('Listening for my name stopped working: {reason}', { reason: trouble.error })}</p>}
      {recentVoice && <p className="settings-row-sub">{t('Whose voice, last time: {result}', { result: voiceCheckWords(recentVoice) })}</p>}
      {notes.length === 0 && !trouble && <p className="settings-row-sub">{t('Nothing yet. Say hello to me, then look here.')}</p>}
      {notes.length > 0 && <ul className="assistant-heard-list">
        {notes.map((n, i) => (
          <li key={`${n.at}-${i}`}>
            <span className="assistant-heard-text">{n.text}</span>
            <span className={`assistant-heard-result is-${n.result}`}>{n.result === 'woke' ? t('✅ Woke me') : n.result === 'unclear' ? t('🤔 Too unclear ({n} % sure)', { n: Math.round(n.sure * 100) }) : t('👂 Didn’t hear my name')}</span>
          </li>
        ))}
      </ul>}
    </div>
  )
}

const LOG_ACTIONS: Record<string, string> = {
  change_event: msg('Changed the calendar'),
  add_event: msg('Added to the calendar'),
  complete_chore: msg('Ticked a chore'),
  report_grade: msg('Saved a grade'),
  wish_reward: msg('Saved a reward wish'),
  suggest_feature: msg('Sent a wish for the app'),
  add_to_list: msg('Added to a list'),
  set_feature: msg('Switched a feature'),
  tv: msg('Put something on the TV'),
  home: msg('On the home network'),
  voice: msg('Voice'),
  sonos: msg('Music'),
  lights: msg('Lights'),
  refused: msg('Said no'),
}

/** What the assistant did or refused lately (GET /api/assistant/log), for parent devices. */
/** What the assistant noted from earlier talks, for a grown-up to look over and make it forget. */
function AssistantMemory({ name, onClose }: { name: string; onClose: () => void }) {
  const dialog = useDialog()
  const [notes, setNotes] = useState<AssistantNote[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => { api.getAssistantMemory().then(setNotes).catch(() => setFailed(true)) }, [])
  const forget = async (n: AssistantNote) => {
    await api.forgetAssistantNote(n.id).catch(() => null)
    setNotes(ns => ns?.filter(x => x.id !== n.id) ?? null)
  }
  const forgetAll = async () => {
    if (!await dialog.confirm({ title: t('Make {name} forget everything?', { name }), body: t('The notes from earlier talks are deleted. New talks start new ones.'), confirmLabel: t('Forget everything'), danger: true })) return
    await api.forgetAssistantMemory().catch(() => null)
    setNotes([])
  }
  return <Sheet title={t('What {name} remembers', { name })} onClose={onClose}>
    <p className="field-hint">{t('After each talk, {name} notes a few things to ask about next time, like a test coming up or a favorite. Never health, never what was said word for word. A note about a day goes away after it.', { name })}</p>
    {failed ? <p>{t("Couldn't load the notes.")}</p> : !notes ? <p>{t('Loading…')}</p> : !notes.length ? <p>{t('Nothing yet.')}</p> : (
      <ul className="snap-list assistant-log">{notes.map(n => (
        <li key={n.id}>
          <strong>{n.about ?? t('The family')}</strong>
          <span className="snap-meta">{formatDate(new Date(n.at), { weekday: 'short', day: 'numeric', month: 'short' })}</span>
          <span>{n.note}</span>
          <button type="button" className="link-btn" onClick={() => void forget(n)}>{t('Forget')}</button>
        </li>
      ))}</ul>
    )}
    {!!notes?.length && <div className="sheet-danger-zone">
      <button type="button" className="link-btn link-danger" onClick={() => void forgetAll()}>{t('Forget everything')}</button>
    </div>}
  </Sheet>
}

function AssistantLog({ name, onClose }: { name: string; onClose: () => void }) {
  const [entries, setEntries] = useState<AssistantLogEntry[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => { api.getAssistantLog().then(setEntries).catch(() => setFailed(true)) }, [])
  return <Sheet title={t('What {name} has done', { name })} onClose={onClose}>
    <p className="field-hint">{t('Changes and refusals from the last 90 days, with the time and the screen. Never what was said.')}</p>
    {failed ? <p>{t("Couldn't load the log.")}</p> : !entries ? <p>{t('Loading…')}</p> : !entries.length ? <p>{t('Nothing yet.')}</p> : (
      <ul className="snap-list assistant-log">{entries.map((e, i) => (
        <li key={i}>
          <strong>{LOG_ACTIONS[e.action] ? tm(LOG_ACTIONS[e.action]) : e.action}</strong>
          <span className="snap-meta">{formatDate(new Date(e.at), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}{e.device ? ` · ${e.device}` : ''}</span>
          <span>{e.detail}</span>
        </li>
      ))}</ul>
    )}
  </Sheet>
}
