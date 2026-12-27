// "Learn voices" in the assistant's settings: a family member repeats a few sentences after the
// assistant (it says each one first, for children who can't read), and this screen keeps their
// voiceprint so the assistant knows who is talking. See voiceId.ts. A test, on this screen only.
import { useEffect, useRef, useState } from 'react'
import { api } from './api.ts'
import { useApp } from './AppContext.tsx'
import Sheet from './Sheet.tsx'
import { lang, t } from './i18n.ts'
import { speak } from './pluginSpeech.ts'
import { average, forgetVoiceprint, friendsHere, lastVoiceCheck, learnedPart, recordVoice, saveVoiceprint, voiceVector, voiceprints, whoIsTalking, type VoiceCheck } from './voiceId.ts'
import { voiceCheckWords } from './voiceCheck.ts'
import { forgetTakes, keepTake, learnOwnWake, ownWakeSummary } from './ownWakeEar.ts'
import { speechEnd } from './ownWake.ts'
import type { Member } from './types.ts'

/** Someone whose voice can be learned: a family member, or a friend who visits (voiceId.ts friendId). */
type Person = Pick<Member, 'id' | 'name' | 'avatar'>

const TAKE_MS = 5000 // a child may start a moment late; the quiet is left out (voiced)
const WAKE_TAKES = 5 // how many times each person says the wake phrase for the screen's own listener
const WAKE_TAKE_MS = 2500

/** Says a line in the assistant's own voice (the one from its calls), or the browser's when that isn't there. */
async function say(text: string): Promise<void> {
  try {
    const url = URL.createObjectURL(await api.assistantSpeech(text, true))
    try {
      const audio = new Audio(url)
      await new Promise<void>((resolve, reject) => { audio.onended = () => resolve(); audio.onerror = () => reject(new Error('audio')); audio.play().catch(reject) })
    } finally { URL.revokeObjectURL(url) }
  } catch {
    await speak(text, 1, lang() === 'sv' ? 'sv-SE' : 'en-US')
  }
}

/** `onBusy`: true while someone is learning, so the assistant stops talking and listening meanwhile
 *  (it would answer the sentences they repeat). */
export default function VoiceLearn({ assistant, wake, onBusy }: { assistant: string; wake: string; onBusy?: (busy: boolean) => void }) {
  const { members, settings } = useApp()
  const [known, setKnown] = useState(() => voiceprints().map(p => p.memberId))
  // Voices learned before each take was kept (and the quiet left out) are recognized less well.
  const [old, setOld] = useState(() => voiceprints().filter(p => !p.takes?.length).map(p => p.memberId))
  const refresh = () => { setKnown(voiceprints().map(p => p.memberId)); setOld(voiceprints().filter(p => !p.takes?.length).map(p => p.memberId)) }
  const [who, setWho] = useState<Person | null>(null)
  const [wakeWho, setWakeWho] = useState<Person | null>(null) // saying the wake phrase for the own listener
  const [takes, setTakes] = useState<Record<string, number>>({})
  const countTakes = () => { void ownWakeSummary().then(x => setTakes(x.takes)).catch(() => {}) }
  useEffect(countTakes, [])
  const [testing, setTesting] = useState(false)
  const learning = who !== null || testing || wakeWho !== null
  useEffect(() => {
    if (!learning) return
    onBusy?.(true)
    return () => onBusy?.(false)
  }, [learning, onBusy])
  return (
    <div className="voice-learn">
      <div className="settings-row-label">{t('Know who is talking (test)')}</div>
      <p className="settings-row-sub">{t('{name} learns a voice and then knows who is talking. Voices are kept on this screen only, never sent anywhere.', { name: assistant })}</p>
      <div className="sheet-links">
        {[...members, ...friendsHere(settings.assistantFriends, voiceprints())].map(m => (
          <div key={m.id} className="voice-learn-row">
            <span className="voice-learn-name">{m.avatar} {m.name}</span>
            {known.includes(m.id) ? <>
              <span className="chip-static">✓ {t('Knows the voice')}</span>
              {old.includes(m.id) && <button type="button" className="link-btn" onClick={() => setWho(m)}>{t('Learn again (recognizes better)')}</button>}
              <button type="button" className="link-btn" onClick={() => { forgetVoiceprint(m.id); void forgetTakes(m.id).then(countTakes, () => {}); refresh() }}>{t('Forget')}</button>
            </> : (
              <button type="button" className="btn voice-learn-btn" onClick={() => setWho(m)}>{t('Learn the voice')}</button>
            )}
            {takes[m.id] ? <>
              <span className="chip-static">✓ {t('Says “{wake}”', { wake })}</span>
              {!known.includes(m.id) && <button type="button" className="link-btn" onClick={() => void forgetTakes(m.id).then(countTakes, () => {})}>{t('Forget')}</button>}
            </>
              : <button type="button" className="link-btn" onClick={() => setWakeWho(m)}>{t('Teach “{wake}”', { wake })}</button>}
          </div>
        ))}
      </div>
      <p className="settings-row-sub">{t('Do friends visit often? Add their names in Settings, under Voice assistant, and they show up here too.')}</p>
      {known.length > 0 && <VoiceTest assistant={assistant} onBusy={setTesting} />}
      {who && <LearnSheet member={who} assistant={assistant} onClose={() => { setWho(null); refresh() }} />}
      {wakeWho && <WakeSheet member={wakeWho} assistant={assistant} wake={wake} onClose={() => { setWakeWho(null); countTakes() }} />}
    </div>
  )
}

/** "Try it": someone says anything, and the screen shows whose voice it sounds like and how sure
 *  it is, the same check as after "Hej Konrad". */
function VoiceTest({ assistant, onBusy }: { assistant: string; onBusy: (busy: boolean) => void }) {
  const [state, setState] = useState<'idle' | 'talk' | 'check'>('idle')
  const [check, setCheck] = useState<VoiceCheck | null>(null)
  const [error, setError] = useState('')
  const run = async () => {
    setError('')
    setCheck(null)
    onBusy(true) // no call or listening for the name meanwhile, like while learning
    try {
      setState('talk')
      const clip = await recordVoice(4000)
      setState('check')
      await whoIsTalking(clip)
      setCheck(lastVoiceCheck())
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    setState('idle')
    onBusy(false)
  }
  return (
    <div className="voice-test" aria-live="polite">
      <button type="button" className="btn voice-learn-btn" disabled={state !== 'idle'} onClick={() => void run()}>
        {state === 'talk' ? '🎤 ' + t('Talking… say anything for a few seconds') : state === 'check' ? t('Listening it through…') : '🎤 ' + t('Try it: does {name} know who I am?', { name: assistant })}
      </button>
      {check && <p className="settings-row-sub">{voiceCheckWords(check)}</p>}
      {error && <p className="field-error">{t('That didn’t work: {reason}', { reason: error })}</p>}
    </div>
  )
}

function LearnSheet({ member, assistant, onClose }: { member: Person; assistant: string; onClose: () => void }) {
  const lines = [
    t('Hi {assistant}, my name is {name}.', { assistant, name: member.name }),
    t('I like pancakes and ice cream.'),
    t('Can you play some music in the kitchen?'),
  ]
  // Fetched ahead in the assistant's own voice while they get ready, so each sentence comes at once.
  const ahead = lines.map(line => t('Say after me: {line}', { line })).join('\n')
  useEffect(() => { for (const text of ahead.split('\n')) void api.assistantSpeech(text, true).catch(() => {}) }, [ahead])
  const [step, setStep] = useState(-1) // -1: not started; lines.length: learning
  const [phase, setPhase] = useState<'idle' | 'listen' | 'speak' | 'learn' | 'done' | 'failed'>('idle')
  const [error, setError] = useState('')
  const stop = useRef(false)

  const run = async () => {
    stop.current = false
    setError('')
    const takes: Float32Array[] = []
    try {
      for (let i = 0; i < lines.length; i++) {
        if (stop.current) return
        setStep(i)
        setPhase('listen')
        await say(t('Say after me: {line}', { line: lines[i] }))
        if (stop.current) return
        setPhase('speak')
        takes.push(await recordVoice(TAKE_MS))
      }
      setStep(lines.length)
      setPhase('learn')
      const vecs = []
      for (const take of takes) vecs.push(await voiceVector(learnedPart(take)))
      if (stop.current) return
      saveVoiceprint({ memberId: member.id, name: member.name, vec: average(vecs), takes: vecs })
      // The sentences without the name teach the screen's own listener what isn't the wake phrase.
      for (const take of takes.slice(1)) void keepTake('other', take, member.id).catch(() => {})
      setPhase('done')
      void say(t('Thanks, {name}! Now I know your voice.', { name: member.name }))
    } catch (e) {
      console.warn('learning a voice:', e)
      setError(e instanceof Error ? e.message : String(e))
      setPhase('failed')
    }
  }

  const close = () => { stop.current = true; onClose() }
  return (
    <Sheet title={t('Learn {name}’s voice', { name: member.name })} onClose={close}
      actions={phase === 'idle' || phase === 'failed'
        ? <button type="button" className="btn btn-primary" onClick={() => void run()}>{phase === 'failed' ? t('Try again') : t('Start')}</button>
        : phase === 'done' ? <button type="button" className="btn btn-primary" onClick={close}>{t('Done')}</button> : undefined}>
      <div className="voice-learn-sheet" aria-live="polite">
        {phase === 'idle' && <p>{t('{assistant} says a sentence, then {name} says it after. Three times. Stand close to the screen.', { assistant, name: member.name })}</p>}
        {(phase === 'listen' || phase === 'speak') && step >= 0 && step < lines.length && <>
          <p className="voice-learn-step">{t('Sentence {n} of {total}', { n: step + 1, total: lines.length })}</p>
          <p className="voice-learn-line">“{lines[step]}”</p>
          <p className={'voice-learn-cue' + (phase === 'speak' ? ' is-on' : '')}>{phase === 'listen' ? '👂 ' + t('Listen…') : '🎤 ' + t('Your turn! Say it now.')}</p>
        </>}
        {phase === 'learn' && <p>{t('Learning the voice… The first time, the screen downloads a voice model, which can take a minute.')}</p>}
        {phase === 'done' && <p>✓ {t('Done! {assistant} now knows {name}’s voice.', { assistant, name: member.name })}</p>}
        {phase === 'failed' && <p className="field-error">{t('That didn’t work: {reason}', { reason: error })}</p>}
      </div>
    </Sheet>
  )
}

/** The screen's own "Hej Konrad" listener (ownWakeEar.ts, a test): the person says the wake phrase a
 *  few times after the assistant, and the screen learns it from their takes and the room's sound. */
function WakeSheet({ member, assistant, wake, onClose }: { member: Person; assistant: string; wake: string; onClose: () => void }) {
  const cue = t('Say: {wake}', { wake })
  useEffect(() => { void api.assistantSpeech(cue, true).catch(() => {}) }, [cue])
  const [step, setStep] = useState(0)
  const [phase, setPhase] = useState<'idle' | 'listen' | 'speak' | 'again' | 'learn' | 'done' | 'failed'>('idle')
  const [error, setError] = useState('')
  const stop = useRef(false)
  const run = async () => {
    stop.current = false
    setError('')
    try {
      for (let i = 0; i < WAKE_TAKES; i++) {
        setStep(i)
        // A take with nothing in it (they didn't say it in time) is asked once more.
        for (let tries = 0; tries < 2; tries++) {
          if (stop.current) return
          setPhase(tries ? 'again' : 'listen')
          await say(cue)
          if (stop.current) return
          setPhase('speak')
          const take = await recordVoice(WAKE_TAKE_MS)
          if (speechEnd(take) > 0) { await keepTake('take', take, member.id); break }
        }
      }
      setPhase('learn')
      await learnOwnWake()
      if (stop.current) return
      setPhase('done')
      void say(t('Thanks, {name}!', { name: member.name }))
    } catch (e) {
      console.warn('learning the wake phrase:', e)
      setError(e instanceof Error ? e.message : String(e))
      setPhase('failed')
    }
  }
  const close = () => { stop.current = true; onClose() }
  return (
    <Sheet title={t('Teach “{wake}”', { wake })} onClose={close}
      actions={phase === 'idle' || phase === 'failed'
        ? <button type="button" className="btn btn-primary" onClick={() => void run()}>{phase === 'failed' ? t('Try again') : t('Start')}</button>
        : phase === 'done' || phase === 'learn' ? <button type="button" className="btn btn-primary" onClick={close}>{t('Done')}</button> : undefined}>
      <div className="voice-learn-sheet" aria-live="polite">
        {phase === 'idle' && <p>{t('{name} says “{wake}” {n} times, the way they would call {assistant}. Stand where you usually stand in the kitchen. The screen learns it to hear {assistant}’s name better, even with music on.', { name: member.name, wake, n: WAKE_TAKES, assistant })}</p>}
        {(phase === 'listen' || phase === 'speak' || phase === 'again') && <>
          <p className="voice-learn-step">{t('Time {n} of {total}', { n: step + 1, total: WAKE_TAKES })}</p>
          <p className="voice-learn-line">“{wake}”</p>
          <p className={'voice-learn-cue' + (phase === 'speak' ? ' is-on' : '')}>{phase === 'speak' ? '🎤 ' + t('Your turn! Say it now.') : phase === 'again' ? '👂 ' + t('I didn’t hear that. Once more…') : '👂 ' + t('Listen…')}</p>
        </>}
        {phase === 'learn' && <p>{t('Learning… This takes a minute or two. You can close this.')}</p>}
        {phase === 'done' && <p>✓ {t('Done! The screen has learned {name}’s “{wake}”.', { name: member.name, wake })}</p>}
        {phase === 'failed' && <p className="field-error">{t('That didn’t work: {reason}', { reason: error })}</p>}
      </div>
    </Sheet>
  )
}
