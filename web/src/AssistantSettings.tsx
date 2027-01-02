// The assistant's ⚙ settings for this screen (docs/using/assistant.md): the few a family needs (the
// wake word, how far away it wakes, learning voices), the rest under More settings, with what the
// wake word heard just now for when a child isn't heard.
import { useEffect, useState, type ReactNode } from 'react'
import { t } from './i18n.ts'
import { formatTime } from './timeFormat.ts'
import { Segmented, Switch } from './a11y.tsx'
import { homeRooms } from './homeSonos.ts'
import VoiceLearn from './VoiceLearn.tsx'
import { voiceCheckWords } from './voiceCheck.ts'
import { lastVoiceCheck } from './voiceId.ts'
import { HEARD_KEEP_MS, heardLately } from './useWakeWord.ts'
import type { Hearing } from './assistantShared.ts'
import { usedMicName } from './assistant.ts'
import { setTrace, traceOn } from './talkTrace.ts'

/** Which microphone the computer has picked, so a grown-up can see that a new one is really used. */
function UsedMic() {
  const [name, setName] = useState('')
  useEffect(() => {
    const media = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined
    if (!media?.enumerateDevices) return
    let gone = false
    const look = () => { void media.enumerateDevices().then(d => { if (!gone) setName(usedMicName(d)) }).catch(() => {}) }
    look()
    media.addEventListener?.('devicechange', look)
    return () => { gone = true; media.removeEventListener?.('devicechange', look) }
  }, [])
  if (!name) return null
  return <p className="settings-row-sub">{t('I’m listening with this microphone: {name}. To use another one, pick it in the computer’s sound settings and start the app again.', { name })}</p>
}

export function AssistantSettings(p: {
  name: string
  wakeWord: string
  /** The browser can listen (speech recognition). */
  canHear: boolean
  /** A live call is how this screen talks (not one question at a time). */
  onlyCall: boolean
  /** The server can hold live calls and this browser can make them. */
  callable: boolean
  parentDevice: boolean
  wakeOn: boolean
  onWake: (on: boolean) => void
  hearing: Hearing
  onHearing: (h: Hearing) => void
  boostOn: boolean
  onBoost: (on: boolean) => void
  /** Teaching a voice: nothing else listens meanwhile. */
  onLearning: (busy: boolean) => void
  /** This page is the one in the browser listening for the name. */
  listening: boolean
  /** One question at a time with Claude can be picked (the server has a Claude key). */
  askable: boolean
  askMode: boolean
  onAskMode: (on: boolean) => void
  /** One question at a time's own settings (AskMode.tsx), under More. */
  askSettings?: ReactNode
  onLog: () => void
  onMemory: () => void
  onDone: () => void
}) {
  const [showMore, setShowMore] = useState(false) // the rarer settings, folded away
  const [homeSpeakers, setHomeSpeakers] = useState<string | null>(null) // what the home speaker check found, said plainly
  const [tracing, setTracing] = useState(() => traceOn())
  const { name, wakeWord, canHear, onlyCall } = p
  return (
    <div className="assistant-settings">
      {/* The few a family needs; the rest under More. */}
      {canHear && (
        <Switch checked={p.wakeOn} onChange={p.onWake}
          label={t('Wake me with “{wake}” on this screen', { wake: wakeWord })}
          hint={t('The microphone stays on while the screen is awake, and the browser’s speech service listens for my name.')} />
      )}
      {canHear && <>
        <div className="settings-row-label" aria-hidden="true">{t('How far away I wake up')}</div>
        <Segmented label={t('How far away I wake up')} value={p.hearing} onChange={p.onHearing}
          options={[{ key: 'near', label: t('Close by') }, { key: 'normal', label: t('Normal') }, { key: 'room', label: t('Whole room') }]} />
        <p className="settings-row-sub">{t('How sure I must be that I heard my name. Close by: only someone at the screen wakes me, not a TV or people further away.')}</p>
      </>}
      {canHear && <UsedMic />}
      {canHear && p.wakeOn && (
        <Switch checked={p.boostOn} onChange={p.onBoost}
          label={t('Hear children better (test)')}
          hint={t('Turns the microphone up before I listen for my name, so a child a few steps away is heard. Try it if children aren’t heard; turn it off if it gets worse.')} />
      )}
      {onlyCall && <VoiceLearn assistant={name} wake={wakeWord} onBusy={p.onLearning} />}
      <button type="button" className="link-btn" aria-expanded={showMore} onClick={() => setShowMore(v => !v)}>{showMore ? t('Fewer settings') : t('More settings')}</button>
      {showMore && <>
        {p.parentDevice && <button type="button" className="link-btn" onClick={p.onLog}>{t('What {name} has done', { name })}</button>}
        {p.parentDevice && onlyCall && <button type="button" className="link-btn" onClick={p.onMemory}>{t('What {name} remembers', { name })}</button>}
        {p.wakeOn && <HeardJustNow listening={p.listening} wake={wakeWord} />}
        {onlyCall && (
          <Switch checked={tracing} onChange={on => { setTrace(on); setTracing(on) }}
            label={t('Save what is said, to find faults')}
            hint={t('What you say to me and what I answer is saved on your own server for 14 days, so a grown-up can see where I hear wrong. Turns itself off after a week.')} />
        )}
        {p.askable && (
          <Switch checked={p.askMode} onChange={p.onAskMode}
            label={t('One question at a time (Claude)')}
            hint={t('I answer one question at a time with Claude instead of talking with you live. Slower; the live call is the fastest.')} />
        )}
        {p.askSettings}
        {p.callable && <>
          <button type="button" className="btn assistant-switch" onClick={() => { setHomeSpeakers(t('Looking…')); void homeRooms().then(rooms => setHomeSpeakers(rooms?.length ? t('Speakers on this home network: {rooms}', { rooms: rooms.map(r => r.name).join(', ') }) : t('No speaker helper found on this computer.'))) }}>
            {t('Find speakers on the home network')}
          </button>
          {homeSpeakers && <p className="settings-row-sub" role="status">{homeSpeakers}</p>}
        </>}
      </>}
      <button type="button" className="btn assistant-switch" onClick={p.onDone}>{t('Done')}</button>
    </div>
  )
}

/** What the wake-word listener heard lately, and whether listening failed (useWakeWord.ts). */
function HeardJustNow({ listening, wake }: { listening: boolean; wake: string }) {
  const [now] = useState(() => Date.now())
  const { notes, ownHeard, trouble, share } = heardLately(now)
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
      {ownHeard.length > 0 && <>
        <p className="settings-row-sub">{t('My own listener (a test) thought it heard “{wake}” here, but I didn’t wake up:', { wake })}</p>
        <ul className="assistant-heard-list">
          {ownHeard.map(n => (
            <li key={n.at}>
              <time className="assistant-heard-time" dateTime={new Date(n.at).toISOString()}>{formatTime(new Date(n.at))}</time>
              <button type="button" className="link-btn" onClick={() => void new Audio(n.url).play().catch(() => {})}>▶ {t('Play')}</button>
            </li>
          ))}
        </ul>
      </>}
      {notes.length === 0 && !trouble && <p className="settings-row-sub">{t('Nothing yet. Say hello to me, then look here.')}</p>}
      {notes.length > 0 && <ul className="assistant-heard-list">
        {notes.map((n, i) => (
          <li key={`${n.at}-${i}`}>
            <time className="assistant-heard-time" dateTime={new Date(n.at).toISOString()}>{formatTime(new Date(n.at))}</time>
            <span className="assistant-heard-text">{n.text}</span>
            <span className={`assistant-heard-result is-${n.result}`}>{n.result === 'woke' ? t('✅ Woke me') : n.result === 'unclear' ? t('🤔 Too unclear ({n} % sure)', { n: Math.round(n.sure * 100) }) : t('👂 Didn’t hear my name')}</span>
          </li>
        ))}
      </ul>}
    </div>
  )
}
