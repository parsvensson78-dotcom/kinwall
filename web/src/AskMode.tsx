// One question at a time (docs/using/assistant.md): on a screen that turns it on under ⚙ → More (or
// that has only a Claude key), the assistant listens for one question, Claude answers, and the answer
// is read aloud sentence by sentence while it's still arriving, in the assistant's own voice (OpenAI)
// or the browser's. Loaded only on such a screen: the live call (Assistant.tsx) is the usual way.
import { useCallback, useEffect, useRef, useState, type FormEvent, type RefObject } from 'react'
import { api, type AssistantStatus } from './api.ts'
import { gameLink } from './gameLink.ts'
import { ApiError } from './apiError.ts'
import { t, tn } from './i18n.ts'
import { Panda } from './Panda.tsx'
import { Segmented, Switch } from './a11y.tsx'
import { Choose } from './PickField.tsx'
import { speak, stopSpeaking } from './pluginSpeech.ts'
import { AssistantChat } from './AssistantChat.tsx'
import { PITCHES, nextHistory, pickVoice, speechChunks, voicesFor, interruptedBy, sentenceSplitter, speakable, type Turn, type VoiceInfo } from './assistant.ts'
import { NATURAL_KEY, Recognizer, VOICE_KEY, browserVoice, naturalVoice, openExplainer, runVoiceTimer, savedVoice, speechLang, type Hearing, type Phase, type Recognition, type VoicePick } from './assistantShared.ts'

const BARGE_KEY = 'kinwall.assistantBargeIn' // on this device, saying "stopp" or the name stops an answer: '1'
// How sure the browser must be of what it heard before "stopp" counts: a TV or people across the room
// are heard less clearly than someone at the screen.
const MIN_CONFIDENCE: Record<Hearing, number> = { near: 0.8, normal: 0.6, room: 0 }
/** Whether a final result was heard clearly enough for this screen (Chrome gives 0 when it can't say). */
const clearEnough = (alt: { confidence?: number }, hearing: Hearing) => !alt.confidence || alt.confidence >= MIN_CONFIDENCE[hearing]
// The last opening that was asked or listened for: turning this on with the panel open starts nothing.
let handled = 0

/** The panel's side and conversation while this screen asks one question at a time. */
export function AskPanel({ status, name, asked, hearingRef, chat, onPhase, onUse, onStatus }: {
  status: AssistantStatus
  name: string
  /** What to ask as the panel opens (said after the wake word), or nothing: then it listens. Each `n` once. */
  asked: { text?: string; n: number }
  hearingRef: RefObject<Hearing>
  /** The conversation shows (not while the ⚙ settings are open in its place). */
  chat: boolean
  onPhase: (p: Phase) => void
  /** Used just now: the panel stays open a while longer. */
  onUse: () => void
  onStatus: (s: AssistantStatus) => void
}) {
  const [phase, setPhase] = useState<Phase>('ready')
  useEffect(() => { onPhase(phase) }, [phase, onPhase])
  const [heard, setHeard] = useState('') // what the microphone is hearing right now
  const [turns, setTurns] = useState<Turn[]>([])
  const [note, setNote] = useState('') // a problem, said plainly
  const [typed, setTyped] = useState('')
  const canHear = typeof window !== 'undefined' && !!Recognizer()
  const alive = useRef(true) // the panel is still open
  const playing = useRef<HTMLAudioElement | null>(null)
  const rec = useRef<Recognition | null>(null)
  const turnsRef = useRef<Turn[]>([])
  useEffect(() => { turnsRef.current = turns }, [turns])
  const talkRun = useRef(0) // bumped to stop an answer being read aloud, its later sentences too
  const saying = useRef('') // the answer being read aloud, so its echo in the microphone isn't taken as someone talking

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
    const live = () => run === talkRun.current && alive.current
    const natural = naturalVoice() && !!status.speech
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
          await speak(chunk, 1, speechLang(), browserVoice())
        }
      }
    })()
    return {
      push(text: string) {
        texts.push(text)
        sounds.push(natural ? api.assistantSpeech(text).catch(err => { console.warn('assistant voice: no audio', err); return null }) : Promise.resolve(null))
        nudge()
      },
      end() { ended = true; nudge() },
      done,
    }
  }, [playPiece, status.speech])

  const stopListening = useCallback(() => {
    const r = rec.current
    rec.current = null
    if (r) { r.onend = null; r.onresult = null; r.onerror = null; try { r.abort() } catch { /* already stopped */ } }
  }, [])

  const listenRef = useRef<(followUp?: boolean) => void>(() => {})
  const ask = useCallback(async (question: string) => {
    const q = question.trim()
    if (!q) return
    stopListening()
    setHeard('')
    setNote('')
    setPhase('thinking')
    onUse()
    const prior = turnsRef.current
    const run = ++talkRun.current
    setTurns(ts => [...ts, { role: 'user', text: q }])
    // The answer shows and is read aloud while it is still being written.
    const voice = voiceQueue(run)
    const split = sentenceSplitter()
    let written = ''
    try {
      const res = await api.askAssistantStream(q, prior, piece => {
        if (run !== talkRun.current || !alive.current) return
        written += piece
        const shown = speakable(written)
        if (shown) setTurns(nextHistory(prior, q, shown, 12))
        for (const sentence of split.push(piece)) voice.push(sentence)
      })
      api.getAssistant().then(onStatus).catch(() => {})
      if (!alive.current || run !== talkRun.current) { voice.end(); return }
      setTurns(nextHistory(prior, q, res.answer, 12))
      if (res.open) location.hash = gameLink(res.open)
      if (res.explain) openExplainer(res.explain.id)
      if (res.timer) runVoiceTimer(res.timer)
      // Pieces the stream didn't carry (a refusal, or "Sorry, I didn't get that") are said whole.
      const left = written.trim() ? split.end() : [res.answer]
      for (const sentence of left) voice.push(sentence)
      voice.end()
      await voice.done
      if (!alive.current || run !== talkRun.current) return // stopped: whatever stopped it carries on
      onUse()
      listenRef.current(true) // a follow-up ("and tomorrow?") without tapping again
    } catch (e) {
      voice.end()
      if (run !== talkRun.current) return
      setTurns(prior)
      setNote(e instanceof ApiError ? e.message : t("I can't reach the internet right now. Try again soon."))
      setPhase('ready')
    }
  }, [stopListening, voiceQueue, onUse, onStatus])

  /** Listens for one question. `followUp`: after an answer, silence just ends the conversation's turn. */
  const listen = useCallback((followUp = false) => {
    const Ctor = Recognizer()
    stopListening()
    talkRun.current++
    hush()
    if (!Ctor) { setPhase('ready'); return }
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
      else { setHeard(''); setPhase('ready'); if (!followUp) onUse() }
    }
    rec.current = r
    setPhase('listening')
    setNote('')
    try { r.start() } catch { setPhase('ready') }
  }, [ask, stopListening, hush, onUse])
  useEffect(() => { listenRef.current = listen }, [listen])

  // Opened with a question (said after the wake word) or without one: then it listens.
  useEffect(() => {
    if (asked.n <= handled) return
    handled = asked.n
    if (asked.text?.trim()) void ask(asked.text)
    else if (canHear) listenRef.current()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per opening, not on every new callback
  }, [asked.n])

  // Closed: nothing more is heard or said.
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false; stopListening(); talkRun.current++; hush() }
  }, [stopListening, hush])

  // Talking over an answer: on a screen that allows it, the microphone listens for "stopp" or the
  // name while the answer is read aloud, and then listens for the next question.
  useEffect(() => {
    const Ctor = Recognizer()
    if (phase !== 'speaking' || localStorage.getItem(BARGE_KEY) !== '1' || !Ctor) return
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
          setTimeout(() => { if (alive.current) listenRef.current(true) }, 150) // the microphone needs a moment to be free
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
  }, [phase, status.wakeWords, hush, hearingRef])

  const submitTyped = (e: FormEvent) => { e.preventDefault(); const q = typed; setTyped(''); void ask(q) }
  const phaseText = phase === 'listening' ? t("I'm listening…") : phase === 'thinking' ? t('Let me think…') : phase === 'speaking' ? '' : turns.length || heard ? '' : canHear ? t('Tap the microphone and ask me something.') : t('Type a question below.')

  return <>
    <div className="assistant-side">
      {!canHear && <div className="assistant-face"><Panda mood={phase} /></div>}
      {canHear && (
        <button type="button" className={`assistant-orb ${phase}`} onClick={() => (phase === 'listening' ? (stopListening(), setPhase('ready')) : listen())}
          aria-label={phase === 'listening' ? t('Stop listening') : t('Talk to {name}', { name })} aria-pressed={phase === 'listening'}>
          <Panda mood={phase} />
          <span className="assistant-orb-word">{phase === 'listening' ? t('Listening') : phase === 'thinking' ? t('Thinking') : phase === 'speaking' ? t('Talking') : t('Talk')}</span>
        </button>
      )}
    </div>
    {chat && (
      <AssistantChat turns={turns} heard={heard} status={phaseText} note={note}>
        <form className="assistant-type" onSubmit={submitTyped}>
          <input className="field" value={typed} onChange={e => setTyped(e.target.value)} maxLength={500} placeholder={t('Or type a question…')} aria-label={t('Question for {name}', { name })} />
          <button type="submit" className="btn btn-primary" disabled={!typed.trim() || phase === 'thinking'}>{t('Ask')}</button>
        </form>
      </AssistantChat>
    )}
  </>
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

/** One question at a time's own settings, under ⚙ → More: talking over it, and which voice reads. */
export function AskSettings({ status, name }: { status: AssistantStatus; name: string }) {
  const canHear = typeof window !== 'undefined' && !!Recognizer()
  const [bargeOn, setBargeOn] = useState(() => localStorage.getItem(BARGE_KEY) === '1')
  const [natural, setNatural] = useState(naturalVoice)
  const [voicePick, setVoicePick] = useState<VoicePick>(savedVoice)
  const voices = useVoices()
  const voiceName = pickVoice(voices, speechLang(), voicePick.name)
  const changeVoice = (v: Partial<VoicePick>) => {
    const next = { ...voicePick, ...v }
    setVoicePick(next)
    localStorage.setItem(VOICE_KEY, JSON.stringify(next))
    stopSpeaking()
    void speak(t('Hi! This is how I sound.'), 1, speechLang(), { name: (next.name ? next.name : voiceName) ?? undefined, pitch: PITCHES[next.pitch] })
  }
  return <>
    {canHear && (
      <Switch checked={bargeOn} onChange={on => { setBargeOn(on); localStorage.setItem(BARGE_KEY, on ? '1' : '0') }}
        label={t('Stop me by saying “stop” or “{name}”', { name })}
        hint={t('While I talk, I listen for that. Best on a screen with good speakers and microphone; on a phone on speaker I might stop myself.')} />
    )}
    {status.speech && (
      <Switch checked={natural} onChange={on => { stopSpeaking(); setNatural(on); localStorage.setItem(NATURAL_KEY, on ? '1' : '0') }}
        label={t('Use {name}’s own voice', { name })}
        hint={t('A natural voice through OpenAI. Off: the browser’s voice reads the answers.')} />
    )}
    {!(natural && status.speech) && <div className="assistant-voice">
      {voices.length > 0 && (
        <Choose label={t('Voice')} sheet value={voiceName ?? ''} onChange={v => changeVoice({ name: String(v) })}
          options={voicesFor(voices, speechLang()).map(v => ({ value: v.name, label: v.name }))} />
      )}
      <div className="settings-row-label" aria-hidden="true">{t('Voice pitch')}</div>
      <Segmented label={t('Voice pitch')} value={voicePick.pitch} onChange={pitch => changeVoice({ pitch })}
        options={[{ key: 'light', label: t('Light') }, { key: 'normal', label: t('Normal') }, { key: 'deep', label: t('Deep') }]} />
    </div>}
    <p className="assistant-foot">{tn(status.left, '{n} question left today', '{n} questions left today')}</p>
  </>
}
