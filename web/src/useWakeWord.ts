// The assistant's wake word (docs/using/assistant.md#the-wake-word): while a screen listens for it and
// nothing else is using the microphone, the browser's speech recognition listens for "Hej Konrad" (and
// a hello or the name with a question), shows the panel at once and hands what was said to the call.
// Beside it, the screen's own listener (ownWakeEar.ts) counts how it would have done. What it heard
// lately and how often it really listened are kept in this page for a grown-up (HeardJustNow), and
// once an hour the counts go to the assistant's log (wakeStats.ts).
import { useEffect, type RefObject } from 'react'
import { api, type AssistantStatus } from './api.ts'
import { t } from './i18n.ts'
import { FRAME_WAKE_EVENT } from './PhotoFrame.tsx'
import { warmMic, warmTalk } from './talkMode.ts'
import { VoiceEar, loadVoiceModel, voiceprints } from './voiceId.ts'
import { closeSpan, listenedShare, openSpan, restartDelay, type Span } from './wakeHealth.ts'
import { WakeTally, nextReportIn, recentTally, worthSending } from './wakeStats.ts'
import { boostedMic, type BoostedMic } from './wakeEar.ts'
import { keepTake, ownWakeLearned, startOwnEar, type OwnEar } from './ownWakeEar.ts'
import { wavOf } from './ownWake.ts'
import { hasName, helloAtEnd, helloBefore, plainTalk, questionAfterWake, restOfBest, sinceWake, waitAfterWake, wakeHow, wakeish, wakeLength } from './assistant.ts'
import { wakeTail, type WakeTail } from './wakeTail.ts'
import { guessesOf, note as trace, traceClip, traceEnd, traceMissed, traceStart } from './talkTrace.ts'
import { Recognizer, speechLang, type Hearing, type Phase, type Recognition } from './assistantShared.ts'

/** Chrome 135+ on a computer hears a given track instead of the default microphone (wakeEar.ts). */
const startOn = (r: Recognition, track: MediaStreamTrack | null) => { if (track) (r.start as (t?: MediaStreamTrack) => void)(track); else r.start() }
// The wake word needs a greeting and a name, which a TV rarely says, and a name is often heard with
// low confidence even close by: so it asks for less than "stopp" does.
const WAKE_CONFIDENCE: Record<Hearing, number> = { near: 0.2, normal: 0.1, room: 0 } // low: Chrome is less sure of children's voices
const wakeClear = (alt: { confidence?: number }, hearing: Hearing) => !alt.confidence || alt.confidence >= WAKE_CONFIDENCE[hearing]
// What the wake-word listener heard lately (only what might have been meant for the assistant: a
// greeting, or a word like its name), kept in this page for a while, never sent anywhere, so a
// grown-up can see in the settings why a child wasn't heard.
type HeardNote = { at: number; text: string; sure: number; result: 'woke' | 'unclear' | 'missed' }
export const HEARD_KEEP_MS = 15 * 60_000
const heardNotes: HeardNote[] = []
let listenTrouble: { at: number; error: string } | null = null
// When it meant to listen for its name, and when it really was (wakeHealth.ts): shown with heardNotes.
const listenWanted: Span[] = []
const listenHeard: Span[] = []
const noteHeard = (n: Omit<HeardNote, 'at'>) => { heardNotes.unshift({ ...n, at: Date.now() }); heardNotes.splice(8) }
// What the screen's own listener thought it heard alone (the browser didn't wake), as sound a grown-up
// can play back under ⚙ → What I heard just now: kept in this page for 15 minutes, never sent anywhere.
const AGREE_MS = 3000 // the two listeners agree when they wake within this long of each other
type OwnNote = { at: number; url: string }
const ownNotes: OwnNote[] = []
const noteOwn = (clip: Float32Array) => {
  ownNotes.unshift({ at: Date.now(), url: URL.createObjectURL(new Blob([wavOf(clip)], { type: 'audio/wav' })) })
  for (const old of ownNotes.splice(5)) URL.revokeObjectURL(old.url)
}
/** One result from the browser after the wake word, as it came, and the question read from it so far. */
const traceResult = (e: Parameters<NonNullable<Recognition['onresult']>>[0], question: string) => {
  const i = e.results.length - 1
  if (i >= 0) trace('browser', { n: i, from: e.resultIndex, final: e.results[i].isFinal, guesses: guessesOf(e.results[i]), question })
}
/** The hourly count for the assistant's log (wakeStats.ts), sent by the page that listens; the call
 *  adds how long it took (Assistant.tsx). */
export const wakeTally = new WakeTally()
const REPORT_EVERY_MS = 60 * 60_000
/** After a wake word call is answered, its line goes out this much later (time for the music or
 *  lights to count too), instead of waiting for the hour. */
const CALL_REPORT_AFTER_MS = 20_000
let restored = false
const TALLY_KEY = 'kinwall.wakeTally' // the counts so far, kept on this screen while the page loads again

/** What the wake-word listener heard in the last 15 minutes, for ⚙ → What I heard just now. */
export function heardLately(now: number) {
  return {
    notes: heardNotes.filter(n => now - n.at < HEARD_KEEP_MS),
    ownHeard: ownNotes.filter(n => now - n.at < HEARD_KEEP_MS),
    trouble: listenTrouble && now - listenTrouble.at < HEARD_KEEP_MS ? listenTrouble : null,
    share: listenedShare(listenHeard, listenWanted, now, HEARD_KEEP_MS),
  }
}

export type WakeWordOptions = {
  status: AssistantStatus | null
  /** This screen listens for the wake word (⚙). */
  wakeOn: boolean
  /** The panel is open: the conversation has the microphone. */
  open: boolean
  /** This page is the one in the browser that listens (useListenLock). */
  holder: boolean
  /** A voice is being taught: nothing listens. */
  learning: boolean
  /** The question goes to a live call (else to one-question-at-a-time): the call gets ready early. */
  onlyCall: boolean
  /** "Hear children better": the microphone through a compressor and gain of its own (wakeEar.ts). */
  boostOn: boolean
  hearingRef: RefObject<Hearing>
  /** What was said with the wake word, kept for the call to tell whose voice it is (voiceId.ts). */
  speakerRef: RefObject<Float32Array | null>
  /** What's said from here until the call hears the room, for the call to be told (wakeTail.ts). */
  tailRef: RefObject<WakeTail | null>
  /** The wake word was heard: the call is dialed at once, while they finish (openPanel says what they asked). */
  dial: () => void
  /** It wasn't the wake word after all: the dialed call is dropped. */
  undial: () => void
  /** Opens the panel with what was said after the wake word, or nothing (a plain hello). */
  openPanel: (question?: string) => void
  setPhase: (p: Phase) => void
  setWoke: (woke: boolean) => void
  setHeard: (text: string) => void
  setNote: (note: string) => void
}

export function useWakeWord({ status, wakeOn, open, holder, learning, onlyCall, boostOn, hearingRef, speakerRef, tailRef, dial, undial, openPanel, setPhase, setWoke, setHeard, setNote }: WakeWordOptions) {
  // The wake word: while this screen listens for it and nothing else is using the microphone.
  useEffect(() => {
    const Ctor = Recognizer()
    if (!status?.enabled || !wakeOn || open || !holder || learning || !Ctor) return
    let stopped = false
    let failures = 0
    const wakeRec: { current: Recognition | null } = { current: null }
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
    let wokenAt = 0 // when the wake word was heard: the call starts within a fixed time of it
    let parts: string[] = []
    let phrase = { length: 0, greeting: '' } // the wake phrase as last heard: how many words up to and with it, and its hello
    let greeted = false // a hello or goodbye said in its own right, answered as said
    let onlyHello = false // nothing but the wake phrase so far, and it ended: a short wait for more
    // A hello the browser wrote down on its own ("Hej!"): the name in what it hears next still wakes it.
    let hello = { text: '', at: 0 }
    const heardSince = () => parts.filter(Boolean).join(' ').trim()
    // The screen's own listener (ownWakeEar.ts), beside the browser's: for now it only counts how it
    // would have done, and keeps what it thought it heard alone for a grown-up to play back.
    let own: OwnEar | null = null
    let ownAt = 0 // it thought it heard the phrase, and the browser hasn't woken yet
    let ownAlone: ReturnType<typeof setTimeout> | undefined
    let browserAt = 0 // the browser woke
    let plainHello = false // woken by "Hej Konrad" itself (not "God morgon Konrad"), nothing else said
    let heyWake = false // woken by "Hej Konrad", with or without a question: what the own listener learns
    const owning = startOwnEar((at) => {
      if (browserAt && at - browserAt < AGREE_MS) { wakeTally.ownHeard('agreed'); browserAt = 0; ownAt = at; return }
      ownAt = at
      const clip = own?.last(3000)
      clearTimeout(ownAlone)
      ownAlone = setTimeout(() => { ownAt = 0; wakeTally.ownHeard('alone'); if (clip) noteOwn(clip) }, AGREE_MS)
    }).then(e => { if (stopped) e?.stop(); else own = e; return e })
    // "God morgon Konrad!" goes to him as said, so he answers in kind.
    const afterWake = (woken: NonNullable<ReturnType<typeof wakeHow>>) =>
      woken.greeting ? woken.greeting[0].toUpperCase() + woken.greeting.slice(1) + ' ' + status.name + (woken.rest ? ', ' + woken.rest : '!') : woken.rest
    /** What was said in the result that held the wake phrase, in the browser's best guess: it writes a
     *  phrase again as it hears more, and may then have another word for the name, or the name only in
     *  a later guess. What was asked is kept either way. */
    const readWake = (res: ArrayLike<{ transcript: string }>, woken: ReturnType<typeof wakeHow>, guess: number, lead = '') => {
      if (woken) phrase = { length: wakeLength(res[guess].transcript, woken.rest), greeting: woken.greeting }
      if (woken && (guess === 0 || lead)) return afterWake(woken)
      const rest = restOfBest(res[0].transcript, phrase.length) || woken?.rest || ''
      return afterWake({ rest, greeting: phrase.greeting, hello: true })
    }
    /** The call starts, and `r` goes on writing down what's said until the call hears the room itself. */
    const keepHearing = (r: Recognition, sent: string | undefined) => {
      const mine = boosted // its microphone, if it has one of its own: let go when it's done
      boosted = null
      tailRef.current?.cancel()
      tailRef.current = wakeTail(r, {
        sent,
        said: heardSince(),
        greeted: () => greeted,
        done: () => mine?.stop(),
        read: e => {
          ;({ wakeAt, parts } = sinceWake(wakeAt, parts, e.results.length, e.resultIndex))
          for (let i = Math.max(e.resultIndex, wakeAt); i < e.results.length; i++) {
            const res = e.results[i]
            if (i > wakeAt) { parts[i - wakeAt] = res[0].transcript.trim(); continue }
            let woken: ReturnType<typeof wakeHow> = null
            let guess = 0
            for (let k = 0; k < res.length && !woken; k++) { woken = wakeHow(res[k].transcript, status.wakeWords); guess = k }
            if (woken) greeted = !!woken.greeting
            parts[0] = readWake(res, woken, guess)
          }
          traceResult(e, heardSince())
          return heardSince()
        },
      })
    }
    // `r`: the listening session, when it's still going.
    const go = (r: Recognition | null) => {
      stopped = true
      clearTimeout(giveUp)
      const said = heardSince()
      const question = questionAfterWake(said, greeted)
      trace('question done', { said, question, listening: !!r })
      // From a little before the wake word: the browser wakes a moment after it was said.
      if (own) traceClip(own.last(Date.now() - wokenAt + 3000))
      if (r && onlyCall) { wakeRec.current = null; keepHearing(r, question) }
      quiet()
      if (ear) { speakerRef.current = ear.last(4000); stopEar() }
      // A plain "Hej Konrad" the browser was sure of, and nothing after it: a take the own listener learns from.
      if (own && plainHello && !parts.some(Boolean)) void keepTake('heard', own.last(3500)).catch(() => {})
      if (own && heyWake && !ownAt && ownWakeLearned()) wakeTally.ownHeard('missed')
      wakeTally.asked(Date.now())
      openPanel(question)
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
      hello = { text: '', at: 0 }
      r.lang = speechLang()
      r.continuous = true
      r.interimResults = true
      r.maxAlternatives = 5
      r.onaudiostart = () => { lastEvent = startedAt = Date.now(); openSpan(listenHeard) }
      r.onresult = (e) => {
        failures = 0
        lastEvent = Date.now()
        listenTrouble = null
        // A phrase heard in pieces and then written down whole: each word counts once.
        ;({ wakeAt, parts } = sinceWake(wakeAt, parts, e.results.length, e.resultIndex))
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const res = e.results[i]
          if (wakeAt < 0 || i === wakeAt) {
            // The browser's best guess, or one of its next guesses: a child's "Konrad" is often only
            // second or third best.
            let woken: ReturnType<typeof wakeHow> = null
            let said = res[0].transcript
            let guess = 0
            let led = '' // the hello before it that made it the wake phrase
            // A hello just before, written down on its own: "Hej!" then "Konrad, vad blir det för mat?".
            const before = wakeAt < 0 && hello.text && Date.now() - hello.at < 4000 ? hello.text + ' ' : ''
            for (const lead of before ? ['', before] : ['']) {
              for (let k = 0; k < res.length && !woken; k++) {
                woken = wakeHow(lead + res[k].transcript, status.wakeWords)
                if (woken) { said = lead + res[k].transcript; guess = k; led = lead }
              }
              if (woken) break
            }
            const clear = woken !== null && (woken.hello || wakeClear(res[0], hearingRef.current))
            if (res.isFinal) wakeTally.phrase()
            if (res.isFinal && (woken !== null || wakeish(res[0].transcript, status.wakeWords))) {
              const result = clear ? 'woke' : woken ? 'unclear' : 'missed'
              noteHeard({ text: said.trim(), sure: res[0].confidence ?? 0, result })
              // A wake is counted as it happens (below): the call mostly starts before the browser ends the
              // phrase, so counting it here left most of them out. Nor is the phrase that woke it a miss.
              if (result !== 'woke' && wakeAt < 0) {
                wakeTally.count(result, helloBefore(said), hasName(said, status.wakeWords))
                if (result === 'missed' && helloBefore(said)) traceMissed(guessesOf(res, 5), own?.last(5000))
              }
            }
            if (res.isFinal && woken === null) hello = { text: helloAtEnd(res[0].transcript), at: Date.now() }
            // Plain talk, nothing like the name or a hello in any guess: the own listener learns it isn't the phrase.
            if (res.isFinal && woken === null && wakeAt < 0 && plainTalk(Array.from({ length: res.length }, (_, k) => res[k].transcript), status.wakeWords)) own?.talk()
            if (woken === null) {
              // Woken by this phrase a moment ago, and now written without the name: still the question.
              if (wakeAt >= 0) { parts[0] = readWake(res, null, 0); onlyHello = res.isFinal && !parts[0] }
              continue
            }
            if (!clear) { // a TV or someone across the room
              if (res.isFinal && wakeAt >= 0) { wakeAt = -1; parts = []; clearTimeout(giveUp); stopEar(); undial(); setHeard(''); setWoke(false); traceEnd('not the wake word after all') }
              continue
            }
            if (wakeAt < 0) {
              // Heard the name: show the panel at once, with the words as they come, so it's clear
              // it's listening.
              wakeAt = i
              wokenAt = Date.now()
              wakeTally.woke(wokenAt)
              wakeTally.count('woke')
              traceStart('woke', { guesses: guessesOf(res, 5), final: res.isFinal })
              own?.heardElsewhere()
              if (ownAt && Date.now() - ownAt < AGREE_MS) { clearTimeout(ownAlone); wakeTally.ownHeard('agreed') } else browserAt = Date.now()
              if (onlyCall) warmTalk() // the microphone gets ready while they finish
              const mic = knowsVoices ? warmMic() : null
              if (mic) { const e = new VoiceEar(6000); ear = e; void mic.then(m => ear === e ? e.start(m) : undefined).catch(() => {}) }
              if (onlyCall) dial()
              window.dispatchEvent(new Event(FRAME_WAKE_EVENT))
              setPhase('listening')
              setWoke(true)
            }
            greeted = !!woken.greeting
            heyWake = woken.hello && !woken.greeting
            plainHello = heyWake && !woken.rest
            parts[0] = readWake(res, woken, guess, led)
            // Only the name or a hello, and the browser says that phrase ended: the question usually
            // follows in the same breath, so it waits a moment for it, to send it along.
            onlyHello = res.isFinal && !woken.rest
          } else if (i > wakeAt) parts[i - wakeAt] = res[0].transcript.trim()
        }
        if (wakeAt < 0) return
        traceResult(e, heardSince())
        setHeard(heardSince())
        // It starts after a short pause, so "Hej Konrad, … vad blir det för mat?" is one question and
        // goes to the call whole; never long after the wake word, whatever the room goes on saying
        // (waitAfterWake).
        clearTimeout(giveUp)
        giveUp = setTimeout(() => { if (!stopped) go(r) }, waitAfterWake(onlyHello && !parts.slice(1).some(Boolean), Date.now() - wokenAt))
      }
      r.onerror = (e) => {
        lastEvent = Date.now()
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { stopped = true; setNote(t('The microphone is blocked. Allow it in the browser to talk to me.')) }
        else if (e.error !== 'no-speech' && e.error !== 'aborted') { failures++; listenTrouble = { at: Date.now(), error: e.error } }
      }
      r.onend = () => {
        closeSpan(listenHeard)
        if (stopped) return
        if (wakeAt >= 0) { go(null); return } // the browser stopped listening mid-question: ask what it has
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
      if (!stopped) undial() // woken, and never got as far as asking
      stopped = true
      boosted?.stop()
      boosted = null
      clearInterval(watch)
      clearTimeout(giveUp)
      clearTimeout(ownAlone)
      stopEar()
      own?.stop()
      void owning.then(e => e?.stop())
      document.removeEventListener('visibilitychange', onVisible)
      quiet()
    }
  }, [status, wakeOn, open, holder, learning, openPanel, dial, undial, onlyCall, boostOn, hearingRef, speakerRef, tailRef, setPhase, setWoke, setHeard, setNote])

  // Once an hour, and 20 s after each call the wake word started, the page that listens tells the assistant's log how the wake word went (counts only),
  // so a grown-up can see whether children go unheard because it wasn't listening or misheard them.
  useEffect(() => {
    if (!status?.enabled || !wakeOn || !holder) return
    // The counts are kept on this screen while the page loads again (a new version of the app), so
    // the hour they belong to still gets its line.
    const now = Date.now()
    let saved: ReturnType<typeof recentTally> = null
    try { saved = recentTally(localStorage.getItem(TALLY_KEY), now); localStorage.removeItem(TALLY_KEY) } catch { /* no storage: the counts start again */ }
    if (!restored) wakeTally.restore(saved) // once: later it's this page's own counts that were kept
    restored = true
    let since = saved?.since ?? now
    const keep = () => { try { localStorage.setItem(TALLY_KEY, JSON.stringify(wakeTally.save(since))) } catch { /* no storage */ } }
    const send = () => {
      const report = wakeTally.take(listenedShare(listenHeard, listenWanted, Date.now(), REPORT_EVERY_MS))
      since = Date.now()
      keep()
      if (worthSending(report)) void api.wakeReport(report).catch(() => {})
    }
    let hourly: ReturnType<typeof setInterval> | undefined
    const first = setTimeout(() => { send(); hourly = setInterval(send, REPORT_EVERY_MS) }, nextReportIn(since, now, REPORT_EVERY_MS))
    let soon: ReturnType<typeof setTimeout> | undefined
    const stopAnswered = wakeTally.onAnswered(() => { clearTimeout(soon); soon = setTimeout(send, CALL_REPORT_AFTER_MS) })
    const keeping = setInterval(keep, 60_000)
    window.addEventListener('pagehide', keep)
    return () => { clearTimeout(first); clearInterval(hourly); clearTimeout(soon); stopAnswered(); clearInterval(keeping); window.removeEventListener('pagehide', keep); keep() }
  }, [status?.enabled, wakeOn, holder])
}
