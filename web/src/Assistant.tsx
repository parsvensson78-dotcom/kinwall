// The voice assistant (docs/using/assistant.md): the panda button on every screen while the server
// has an OpenAI or Anthropic key. Tap it, or say the wake word on a screen that listens for it
// (useWakeWord.ts), and a live call starts (talkMode.ts, OpenAI); a screen can instead ask Claude one
// question at a time (⚙ → More, AskMode.tsx, loaded only then). "It's Maya, I made my bed" ticks the
// chore off. Logic in assistant.ts; the server side is server/src/routes/assistant.ts.
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import { api, type AssistantStatus, type TalkLine } from './api.ts'
import { gameLink } from './gameLink.ts'
import { VOICE_TIMER_KEY, ownName } from './timerVoice.ts'
import { say as sayLine } from './gameTalk.ts'
import { getTimers, subscribeTimers } from './timers.ts'
import { useApp } from './AppContext.tsx'
import { ApiError } from './apiError.ts'
import { lang, t } from './i18n.ts'
import { SettingsIcon, XIcon } from './icons.tsx'
import { Panda } from './Panda.tsx'
import { speak, stopSpeaking } from './pluginSpeech.ts'
import { FRAME_WAKE_EVENT } from './PhotoFrame.tsx'
import { canTalk, quietAfter, startTalk, type TalkCall } from './talkMode.ts'
import { NO_HELPER, castAtHome, playAtHome } from './homeSonos.ts'
import { maybeSpeakerNote, newSpeakerNote, notSpeakerNote, otherSpeakerNote, speakerNote } from './talkPrompts.ts'
import { VoiceEar, checkVoice, friendNames, heardClipMs, voiceprints, type VoiceFound } from './voiceId.ts'
import { WhoTalks } from './whoTalks.ts'
import { WAKE_BOOST_KEY } from './wakeEar.ts'
import { opened } from './screenState.ts'
import { AssistantLog, AssistantMemory } from './AssistantSheets.tsx'
import { AssistantSettings } from './AssistantSettings.tsx'
import { AssistantChat } from './AssistantChat.tsx'
import Surprise from './Surprise.tsx'
import { useListenLock } from './useListenLock.ts'
import { useWakeWord, wakeTally } from './useWakeWord.ts'
import type { WakeTail } from './wakeTail.ts'
import { listeningTone } from './listenTone.ts'
import { traceEnd, traceStart } from './talkTrace.ts'
import { earlierLines, talkEnded, type LastTalk } from './lastTalk.ts'
import { asksAction, spelledAtHome, type Turn } from './assistant.ts'
import { HEARING_KEY, Recognizer, browserVoice, naturalVoice, openExplainer, runVoiceTimer, savedHearing, speechLang, type Hearing, type Phase } from './assistantShared.ts'

// One question at a time with Claude: only for a screen that picks it.
const AskPanel = lazy(() => import('./AskMode.tsx').then(m => ({ default: m.AskPanel })))
const AskSettings = lazy(() => import('./AskMode.tsx').then(m => ({ default: m.AskSettings })))

const WAKE_KEY = 'kinwall.assistantWake' // this device listens for the wake word: '1'
const ASK_KEY = 'kinwall.assistantAsk' // '1': this screen asks Claude one question at a time instead of a live call
/** The older realtime voice, when GPT-Live can't start (the server falls back to it by itself). */
const FALLBACK_VOICE = 'ash'
const TIMER_SAY_LOCK = 'kinwall.timerSaid.' // + the timer's id: held by the one page that says a timer is done
const REST_AFTER_MS = 30_000 // the round button's panda rests after this long without a touch
const CLOSE_AFTER_MS = 45_000 // an open conversation nobody uses closes, and the wake word listens again
/** A call dialed ahead: `asked` gives it what was said after the wake word, once they've finished. */
type Dialed = { asked: (question?: string) => void; question: Promise<string | undefined> }
function dialed(): Dialed {
  let asked: Dialed['asked'] = () => {}
  const question = new Promise<string | undefined>(resolve => { asked = resolve })
  return { asked, question }
}
let askSeq = 0 // each opening of one question at a time, counted for the page's life (AskMode.tsx asks once per number)

export default function Assistant() {
  const [status, setStatus] = useState<AssistantStatus | null>(null)
  // The assistant's name, for writing a call's words the family's way (spelledAtHome) inside callbacks.
  const nameRef = useRef('')
  useEffect(() => { nameRef.current = status?.name ?? '' }, [status?.name])
  const speechRef = useRef(false) // the server can read aloud in the assistant's own voice
  useEffect(() => { speechRef.current = !!status?.speech }, [status?.speech])
  const [open, setOpen] = useState(false)
  // A family member is teaching it their voice (VoiceLearn): no call, no listening for its name, so
  // it doesn't answer the sentences they repeat.
  const [learning, setLearning] = useState(false)
  const learningRef = useRef(false)
  const [phase, setPhase] = useState<Phase>('ready')
  const [heard, setHeard] = useState('') // what the microphone is hearing right now
  const [turns, setTurns] = useState<Turn[]>([])
  const [note, setNote] = useState('') // a problem, said plainly
  const [who, setWho] = useState<{ name: string; sure: boolean } | null>(null) // who the screen thinks is talking, in this call (whoTalks.ts)
  const { parentDevice, wall, settings, members } = useApp()
  // Everyone whose name may be said in a call: the family, friends who visit, and the voices known here.
  const namesRef = useRef<string[]>([])
  useEffect(() => { namesRef.current = [...new Set([...members.map(m => m.name), ...friendNames(settings.assistantFriends), ...voiceprints().map(p => p.name)])] }, [members, settings.assistantFriends])
  const [showLog, setShowLog] = useState(false)
  const [showMemory, setShowMemory] = useState(false)
  const [showSettings, setShowSettings] = useState(false) // this screen's voice settings, folded away by default
  const [wakeOn, setWakeOn] = useState(() => localStorage.getItem(WAKE_KEY) === '1')
  const [woke, setWoke] = useState(false) // the wake word was heard; the rest of the sentence is coming
  const [boostOn, setBoostOn] = useState(() => localStorage.getItem(WAKE_BOOST_KEY) === '1')
  const [hearing, setHearing] = useState<Hearing>(savedHearing)
  const hearingRef = useRef<Hearing>(hearing)
  useEffect(() => { hearingRef.current = hearing }, [hearing])
  const [inCall, setInCall] = useState(false)
  const [connecting, setConnecting] = useState(false) // a call is starting and doesn't hear the room yet
  const [askMode, setAskMode] = useState(() => localStorage.getItem(ASK_KEY) === '1')
  const [asked, setAsked] = useState<{ text?: string; n: number }>({ n: 0 }) // what one question at a time opens with
  const callRef = useRef<TalkCall | null>(null)
  const [lastUse, setLastUse] = useState(0)
  const touch = useCallback(() => setLastUse(Date.now()), [])
  const openRef = useRef(false)
  const canHear = typeof window !== 'undefined' && !!Recognizer()
  const callable = !!status?.voice && canTalk()
  // A live call, unless this screen asks Claude one question at a time (and the server has a Claude key).
  const onlyCall = callable && !(askMode && status?.ask)
  // This page is the one in this browser that listens and talks (useListenLock.ts).
  const holder = useListenLock(!!status?.enabled && wakeOn)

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
  useEffect(() => { openRef.current = open }, [open])
  // A talk counts as a touch for the picture frame while the panel is up (screenState.ts).
  const panelUp = open || woke
  useEffect(() => (panelUp ? opened('talk') : undefined), [panelUp])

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
        const say = () => sayLine(line, speechLang(), naturalVoice() && speechRef.current).catch(() => {})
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

  // The wake word's listening, going on until the call hears the room (wakeTail.ts).
  const tailRef = useRef<WakeTail | null>(null)
  // A call dialed as the wake word was heard, waiting for what they ask (openPanel).
  const dialedRef = useRef<Dialed | null>(null)
  const callNo = useRef(0) // counts up as a call starts or is hung up: one still connecting then knows it's over
  const hangUp = useCallback(() => {
    callNo.current++
    dialedRef.current = null
    tailRef.current?.cancel()
    tailRef.current = null
    const call = callRef.current
    callRef.current = null
    call?.hangUp()
    setConnecting(false)
    setInCall(false)
  }, [])

  /** Talking mode: a live call with the assistant's voice. `first`: what was said after the wake word;
   *  `song`: a surprise (Surprise.tsx), the kid's name: the call opens by asking for their favorite song;
   *  `ahead`: dialed as the wake word is heard, while they're still asking. */
  const closeRef = useRef<() => void>(() => {}) // close(), for the call's end (close is defined below)
  // What was said with the wake word, to tell whose voice it is (voiceId.ts). Worked out only once the
  // call is connected: the voice model holds up the whole page for a second or more on the wall screen.
  const speakerRef = useRef<Float32Array | null>(null)
  // What the screen had done as the last call started, for the same call dialed again (talk, retry).
  const earlyRef = useRef<{ asked: string; task: Promise<{ output: string; quiet: boolean; done: string[] } | null> } | null>(null)
  const lastTalkRef = useRef<LastTalk | null>(null) // the talk that just ended, for the next to go on from
  const talk = useCallback(async (first?: string, retry = false, song?: string, ahead?: Dialed) => {
    if (learningRef.current) return
    const tail = tailRef.current // this call's own: hangUp ends the last call's
    tailRef.current = null
    hangUp()
    tailRef.current = tail
    dialedRef.current = ahead ?? null
    const no = ++callNo.current
    traceStart('call', { first, retry, ahead: !!ahead })
    let waiting = !!ahead // they're still asking: the wake word's own panel shows what they say
    let question = first?.trim() || undefined
    stopSpeaking()
    setNote('')
    setWho(null)
    setHeard('')
    // "One moment" while it connects, and "I'm listening" with a soft tone only once the call really
    // hears the room (talkMode.ts live).
    // What's said while it connects is written down by the browser and told as the call opens.
    const connectingNow = () => {
      setPhase('thinking')
      setConnecting(true)
      if (tailRef.current) tailRef.current.onHeard = text => { if (openRef.current) setHeard(spelledAtHome(text, nameRef.current, lang())) }
      setInCall(true)
    }
    if (!ahead) connectingNow()
    // Everything said in this call, for the assistant to note what's worth remembering when it ends.
    const talkLog: TalkLine[] = []
    const talkBegan = Date.now()
    const add = (role: Turn['role'], text: string) => {
      talkLog.push({ role, text })
      setTurns(ts => [...ts, { role, text }].slice(-12))
    }
    let toldName: string | undefined // who was talking first, when that's sure (for what's worth remembering)
    const talks = new WhoTalks(namesRef.current)
    let lastSaid = '' // what the assistant said last: "nej" to "är det Leo?" says it isn't
    // Every thing said in the call is checked by voice, so when someone else takes over ("first one parent talks,
    // then the other asks"), the assistant is told it's a new person. Checks run one at a time, in order.
    let callEar: VoiceEar | null = null
    let checking: Promise<void> = Promise.resolve()
    let turnStart = 0 // when the person started saying what's being heard now
    const tellWho = (found: VoiceFound, call: TalkCall | null, text: string, before: string) => {
      if (!call || callRef.current !== call) return
      const turn = talks.next(found, text, before)
      setWho(talks.current)
      switch (turn.kind) {
        case 'first': toldName ??= turn.name; call.tell(speakerNote(turn.name, lang())); break
        case 'new': toldName ??= turn.name; call.tell(newSpeakerNote(turn.name, turn.before, lang())); break
        case 'maybe': call.tell(maybeSpeakerNote(turn.name, lang())); break
        case 'other': call.tell(otherSpeakerNote(turn.before, lang())); break
        case 'denied': if (toldName === turn.name) toldName = undefined; call.tell(notSpeakerNote(turn.name, lang())); break
        case 'said': toldName = turn.name; break // the assistant heard it too
      }
    }
    const check = (clip: Float32Array, call: TalkCall | null, text = '') => {
      const before = lastSaid
      checking = checking.then(() => checkVoice(clip).catch((): VoiceFound => ({ who: null, scores: [] })).then(found => tellWho(found, call ?? callRef.current, text, before)))
    }
    // What was said with the wake word goes to the call as text, so it never comes back as heard speech.
    if (question && !retry) add('user', question)
    // A task the screen has the helper model do (what the voice asked for, or didn't hand over).
    // `early`: only the lights, music or TV, and only when it surely worked.
    const doTask = async (request: string, early = false) => {
      const r = await api.voiceTask(request, early).catch(e => { if (early) wakeTally.sentAhead('failed'); throw e })
      if (r.open) location.hash = gameLink(r.open)
      if (r.explain) openExplainer(r.explain.id)
      let output = r.timer ? runVoiceTimer(r.timer) : r.output
      if (r.home || r.cast) {
        const done = r.home ? await playAtHome(r.home) : await castAtHome(r.cast!)
        void api.voiceHome(done ?? NO_HELPER).catch(() => {})
        output = done ?? r.output
      }
      const worked = !output.startsWith('Error')
      if (early) wakeTally.sentAhead(!r.done.length ? 'nothing' : worked ? 'did' : 'error')
      if (r.done.length && worked) wakeTally.did(Date.now())
      return { output, done: early && !worked ? [] : r.done, quiet: r.done.length > 0 && r.done.every(name => quietAfter(name, output)) }
    }
    // "Släck överallt", "stäng av musiken", "tänd brasan": done while the call still connects, rather
    // than seconds later through the voice. A call dialed again keeps what was already done.
    const sendAhead = () => {
      const task = question && asksAction(question)
        ? (retry && earlyRef.current?.asked === question ? earlyRef.current.task : doTask(question, true).catch(() => null))
        : null
      earlyRef.current = task && question ? { asked: question, task } : null
      // For the hourly line: how the call began, so it shows why something asked for wasn't sent ahead.
      if (!retry) wakeTally.started(task ? 'action' : question ? 'question' : 'hello')
      return task
    }
    // Whose voice it was is told mid-call, once it's worked out: the call never waits for it.
    const checkSpeaker = () => {
      const speaker = speakerRef.current
      speakerRef.current = null
      if (speaker) check(speaker, callRef.current, question)
    }
    // Dialed ahead: they've finished asking, and the panel is open. The rest goes as for any call.
    const ready = ahead?.question.then(asked => {
      waiting = false
      question = asked?.trim() || undefined
      if (callNo.current !== no) return { question, task: null }
      setHeard('')
      connectingNow()
      if (question) add('user', question)
      return { question, task: sendAhead() }
    })
    const doneEarly = ready ? ready.then(r => r.task) : sendAhead()
    try {
      const call = await startTalk({
        mood: m => {
          if (m === 'speaking') wakeTally.firstSound(Date.now()) // its own voice isn't the person talking
          if (openRef.current) setPhase(m === 'ready' ? 'listening' : m)
        },
        // What it hears shows while the person talks, then becomes their turn: never only "listening".
        // The call's transcript guesses the language word by word ("Hey Conrad"): written the family's way.
        hearing: text => { if (!turnStart) turnStart = Date.now(); if (openRef.current) setHeard(spelledAtHome(text, nameRef.current, lang())) },
        ready: ready?.then(r => r.question),
        live: () => {
          setConnecting(false)
          if (!openRef.current) return
          setPhase(p => (p === 'thinking' ? 'listening' : p))
          listeningTone()
          // Nothing asked yet: the tone is the answer to the wake word, and the talk is theirs to start.
          if (!question && !song) wakeTally.firstSound(Date.now())
        },
        before: async () => {
          const tail = tailRef.current
          if (!tail) return undefined
          tail.onHeard = null
          // Dialed ahead, the call hasn't been told the question yet: it gets it as written down in the end.
          const text = await tail.finish(!!ahead)
          if (tailRef.current === tail) tailRef.current = null
          if (!turnStart) setHeard('') // else the call itself is hearing them by now
          if (!text) return undefined
          // In their first line on the screen, whole.
          const i = question ? talkLog.findIndex(l => l.role === 'user') : -1
          if (i < 0) add('user', text)
          else {
            const was = talkLog[i].text
            talkLog[i] = { role: 'user', text }
            setTurns(ts => ts.map(x => (x.role === 'user' && x.text === was ? { ...x, text } : x)))
          }
          return text
        },
        heard: text => {
          setHeard('')
          add('user', spelledAtHome(text, nameRef.current, lang()))
          const talked = turnStart ? Date.now() - turnStart : 0
          turnStart = 0
          // The ear keeps only what's heard while the assistant is quiet: its last seconds are this turn.
          if (callEar) check(callEar.last(heardClipMs(talked)), null, text)
        },
        mic: (stream, playing) => {
          // Even when the wake word's clip is being checked: if it can't tell, this one can.
          if (!voiceprints().length) return
          callEar = new VoiceEar(8000, playing)
          void callEar.start(stream).catch(() => {})
        },
        said: text => { lastSaid = text; add('assistant', spelledAtHome(text, nameRef.current, lang())) },
        // Music Spotify can't start on a Sonos speaker: this screen starts it through the home network if it can.
        lasted: seconds => { lastTalkRef.current = talkEnded(lastTalkRef.current, talkLog, Date.now(), talkBegan); api.voiceEnd(seconds, onlyCall ? talkLog : undefined, toldName).catch(() => {}) },
        tool: async (name, input) => {
          const r = await api.voiceTool(name, input)
          if (r.open) location.hash = gameLink(r.open) // "jag vill spela schack": the game opens on this screen
          if (r.explain) openExplainer(r.explain.id) // "hur funkar det att…": made and shown on this screen
          if (r.timer) return runVoiceTimer(r.timer) // the timers are on this screen: it answers
          if (!r.home && !r.cast) { if (!r.output.startsWith('Error')) wakeTally.did(Date.now()); return r.output }
          const done = r.home ? await playAtHome(r.home) : await castAtHome(r.cast!)
          // Into the log, so a grown-up can see why music or the TV didn't start. Model-facing English.
          void api.voiceHome(done ?? NO_HELPER).catch(() => {})
          if (done && !done.startsWith('Error')) wakeTally.did(Date.now())
          return done ?? r.output
        },
        // The voice said it's doing something and handed nothing over: this screen has it done.
        task: request => doTask(request),
        early: doneEarly,
        blocked: () => setNote(t('The sound is blocked. Tap the screen so I can talk.')),
        ended: (why, detail, asked) => {
          // Gone before they had finished asking: openPanel dials again with the question.
          if (waiting) { callEar?.stop(); if (callNo.current === no) hangUp(); return }
          setConnecting(false)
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
            wakeTally.redialed()
            setTimeout(() => { if (openRef.current && !callRef.current) void talkRef.current(asked ?? question, true, song) }, 300)
          }
          else if (why === 'silent') {
            // Never just gone: it says, in the browser's own voice, that the answer didn't come.
            const sorry = t("Sorry, I heard you but my voice didn't answer. Say it again, or tap me.")
            setNote(detail ? `${sorry} (${detail})` : sorry)
            void speak(sorry, 1, speechLang(), browserVoice()).catch(() => {})
          }
        },
      }, sdp => api.startVoiceCall(sdp, hearingRef.current, FALLBACK_VOICE, 'live', first, undefined, song, song ? [] : earlierLines(lastTalkRef.current, talkBegan)), first, !!song)
      wakeTally.connected(Date.now())
      if (callNo.current !== no) { call.hangUp(); return } // closed or hung up while it connected
      callRef.current = call
      if (ahead) void ahead.question.then(() => { if (callRef.current === call) checkSpeaker() })
      else checkSpeaker()
    } catch (e) {
      const ear = callEar as VoiceEar | null // set by the call's handlers
      ear?.stop()
      if (callNo.current !== no) return
      if (waiting) { hangUp(); return } // openPanel dials again, and says so if that fails too
      tailRef.current?.cancel()
      tailRef.current = null
      setConnecting(false)
      setInCall(false)
      setPhase('ready')
      console.warn('talking mode:', e)
      setNote(e instanceof ApiError ? e.message
        : e instanceof DOMException && e.name === 'NotAllowedError' ? t('The microphone is blocked. Allow it in the browser to talk to me.')
        : t("The call couldn't start: {reason}", { reason: e instanceof Error ? e.message : String(e) }))
    }
  }, [hangUp, onlyCall])

  const talkRef = useRef(talk)
  useEffect(() => { talkRef.current = talk }, [talk])

  /** Opens the panel: a call, or a question for Claude on a screen that asks one at a time. */
  const openPanel = useCallback((question?: string) => {
    window.dispatchEvent(new Event(FRAME_WAKE_EVENT)) // the picture frame steps aside, like a tap
    setOpen(true)
    openRef.current = true
    setLastUse(Date.now())
    const ahead = dialedRef.current
    dialedRef.current = null
    if (onlyCall && ahead) ahead.asked(question)
    else if (onlyCall) void talk(question)
    else { const n = ++askSeq; setAsked({ text: question, n }) }
  }, [onlyCall, talk])

  /** The wake word was heard: the call is dialed at once, so it's there sooner once they've asked. */
  const dial = useCallback(() => { void talk(undefined, false, undefined, dialed()) }, [talk])
  const undial = useCallback(() => { if (dialedRef.current) { hangUp(); traceEnd('dropped') } }, [hangUp])

  /** A surprise song for a kid (Surprise.tsx): the panel opens with a call that asks which song. */
  const offerSong = useCallback((kid: string) => {
    window.dispatchEvent(new Event(FRAME_WAKE_EVENT))
    setOpen(true)
    openRef.current = true
    setLastUse(Date.now())
    void talk(undefined, false, kid)
  }, [talk])

  const close = useCallback(() => {
    openRef.current = false
    setOpen(false)
    setWoke(false)
    hangUp()
    traceEnd('closed')
    stopSpeaking()
    setPhase('ready')
    setHeard('')
    setNote('')
    setWho(null)
    setTurns([])
    setShowSettings(false)
  }, [hangUp])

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

  // Teaching it a voice: the call hangs up and nothing listens until it's done.
  const learnVoice = useCallback((busy: boolean) => {
    learningRef.current = busy
    setLearning(busy)
    if (!busy) return
    hangUp()
    setPhase('ready')
  }, [hangUp])

  useWakeWord({ status, wakeOn, open, holder, learning, onlyCall, boostOn, hearingRef, speakerRef, tailRef, dial, undial, openPanel, setPhase, setWoke, setHeard, setNote })

  useEffect(() => () => { stopSpeaking(); tailRef.current?.cancel(); callRef.current?.hangUp() }, [])

  if (!status?.enabled) return null
  const name = status.name
  const wakeWord = status.wakeWords[0] ?? t('Hi {name}', { name })
  const asking = open && !onlyCall // one question at a time (AskMode.tsx)
  const phaseText = connecting && inCall ? t('One moment…') : phase === 'listening' ? t("I'm listening…") : phase === 'thinking' ? t('Let me think…') : phase === 'speaking' ? '' : turns.length || heard ? '' : onlyCall ? (inCall ? '' : t('Tap the panda to call me.')) : ''
  const settingsPanel = showSettings ? (
    <AssistantSettings name={name} wakeWord={wakeWord} canHear={canHear} onlyCall={onlyCall} callable={callable} parentDevice={parentDevice}
      wakeOn={wakeOn} onWake={on => { setWakeOn(on); localStorage.setItem(WAKE_KEY, on ? '1' : '0') }}
      hearing={hearing} onHearing={h => { setHearing(h); localStorage.setItem(HEARING_KEY, h) }}
      boostOn={boostOn} onBoost={on => { setBoostOn(on); localStorage.setItem(WAKE_BOOST_KEY, on ? '1' : '0') }}
      onLearning={learnVoice} listening={holder}
      askable={callable && !!status.ask} askMode={askMode}
      onAskMode={on => { hangUp(); setAskMode(on); localStorage.setItem(ASK_KEY, on ? '1' : '0'); setPhase('ready') }}
      askSettings={onlyCall ? undefined : <Suspense fallback={null}><AskSettings status={status} name={name} /></Suspense>}
      onLog={() => setShowLog(true)} onMemory={() => setShowMemory(true)} onDone={() => setShowSettings(false)} />
  ) : null

  return <>
    {/* Now and then, after a kid earns points on the wall, a quick game or their favorite song. */}
    {wall && settings.assistantSurprises !== false && <Surprise name={name} natural={!!status.speech} canSong={onlyCall} busy={open || woke} onSong={offerSong} />}
    {!open && !woke && (
      <button type="button" className={`assistant-fab${resting ? ' resting' : ''}`} onClick={() => openPanel()} aria-label={t('Ask {name}', { name })}>
        <Panda />
        <span className="assistant-fab-name" aria-hidden="true">{name}</span>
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
            {asking ? (
              <Suspense fallback={<div className="assistant-side"><div className="assistant-face"><Panda mood="thinking" /></div></div>}>
                <AskPanel status={status} name={name} asked={asked} hearingRef={hearingRef} chat={!settingsPanel} onPhase={setPhase} onUse={touch} onStatus={setStatus} />
              </Suspense>
            ) : <>
              <div className="assistant-side">
                {onlyCall ? (
                  <button type="button" className={`assistant-orb ${inCall ? 'in-call' : ''} ${phase}`} onClick={() => (inCall ? (hangUp(), setPhase('ready')) : void talk())}
                    aria-label={inCall ? t('End the call with {name}', { name }) : t('Call {name}', { name })} aria-pressed={inCall}>
                    <Panda mood={phase} />
                    <span className="assistant-orb-word">{inCall ? t('End call') : t('Call')}</span>
                  </button>
                ) : <div className="assistant-face"><Panda mood={phase} /></div>}
              </div>
              {!settingsPanel && <AssistantChat turns={turns} heard={heard} status={phaseText} who={who} note={note} />}
            </>}
            {/* In the same place for both, so the settings stay as they were when one question at a time is turned on. */}
            {settingsPanel}
          </div>
        </div>
      </div>
    )}
    {showLog && <AssistantLog name={name} onClose={() => setShowLog(false)} />}
    {showMemory && <AssistantMemory name={name} onClose={() => setShowMemory(false)} />}
  </>
}
