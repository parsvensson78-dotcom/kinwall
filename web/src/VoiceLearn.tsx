// "Learn voices" in the assistant's settings: a family member repeats a few sentences after the
// assistant (it says each one first, for children who can't read), and this screen keeps their
// voiceprint so the assistant knows who is talking. See voiceId.ts. A test, on this screen only.
import { useEffect, useRef, useState } from 'react'
import { api } from './api.ts'
import { useApp } from './AppContext.tsx'
import Sheet from './Sheet.tsx'
import { lang, t } from './i18n.ts'
import { speak } from './pluginSpeech.ts'
import { average, forgetVoiceprint, recordVoice, saveVoiceprint, voiceVector, voiceprints } from './voiceId.ts'
import type { Member } from './types.ts'

const TAKE_MS = 4000

/** Says a line in the assistant's own voice (the one from its calls), or the browser's when that isn't there. */
async function say(text: string): Promise<void> {
  try {
    const url = URL.createObjectURL(await api.assistantSpeech(text))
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
export default function VoiceLearn({ assistant, onBusy }: { assistant: string; onBusy?: (busy: boolean) => void }) {
  const { members } = useApp()
  const [known, setKnown] = useState(() => voiceprints().map(p => p.memberId))
  const [who, setWho] = useState<Member | null>(null)
  const learning = who !== null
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
        {members.map(m => (
          <div key={m.id} className="voice-learn-row">
            <span className="voice-learn-name">{m.avatar} {m.name}</span>
            {known.includes(m.id) ? <>
              <span className="chip-static">✓ {t('Knows the voice')}</span>
              <button type="button" className="link-btn" onClick={() => { forgetVoiceprint(m.id); setKnown(voiceprints().map(p => p.memberId)) }}>{t('Forget')}</button>
            </> : (
              <button type="button" className="btn voice-learn-btn" onClick={() => setWho(m)}>{t('Learn the voice')}</button>
            )}
          </div>
        ))}
      </div>
      {who && <LearnSheet member={who} assistant={assistant} onClose={() => { setWho(null); setKnown(voiceprints().map(p => p.memberId)) }} />}
    </div>
  )
}

function LearnSheet({ member, assistant, onClose }: { member: Member; assistant: string; onClose: () => void }) {
  const lines = [
    t('Hi {assistant}, my name is {name}.', { assistant, name: member.name }),
    t('I like pancakes and ice cream.'),
    t('Can you play some music in the kitchen?'),
  ]
  // Fetched ahead in the assistant's own voice while they get ready, so each sentence comes at once.
  const ahead = lines.map(line => t('Say after me: {line}', { line })).join('\n')
  useEffect(() => { for (const text of ahead.split('\n')) void api.assistantSpeech(text).catch(() => {}) }, [ahead])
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
      for (const take of takes) vecs.push(await voiceVector(take))
      if (stop.current) return
      saveVoiceprint({ memberId: member.id, name: member.name, vec: average(vecs) })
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
