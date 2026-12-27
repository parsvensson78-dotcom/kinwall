// The assistant's conversation in its panel: only the latest question and answer, earlier turns folded
// away so the panel stays calm, what the microphone hears right now, and a line on what's going on.
// Shared by the call (Assistant.tsx) and one question at a time (AskMode.tsx).
import { useState, type ReactNode } from 'react'
import { t, tn } from './i18n.ts'
import type { Turn } from './assistant.ts'

export function AssistantChat({ turns, heard, status, who, note, children }: {
  turns: Turn[]
  heard: string
  /** What it's doing, in words ("I'm listening…"), or ''. */
  status: string
  /** Who the screen thinks is talking, in this call (whoTalks.ts); not `sure`: only a maybe. */
  who?: { name: string; sure: boolean } | null
  /** A problem, said plainly. */
  note: string
  /** Below the conversation (a box to type a question in). */
  children?: ReactNode
}) {
  const [showEarlier, setShowEarlier] = useState(false)
  const lastQuestion = turns.map(x => x.role).lastIndexOf('user')
  const latest = lastQuestion >= 0 ? turns.slice(lastQuestion) : turns
  const earlier = lastQuestion > 0 ? turns.slice(0, lastQuestion) : []
  return (
    <div className="assistant-chat">
      <div className="assistant-talk" aria-live="polite">
        {earlier.length > 0 && (
          <button type="button" className="link-btn assistant-earlier" aria-expanded={showEarlier} onClick={() => setShowEarlier(v => !v)}>
            {showEarlier ? t('Hide earlier') : tn(earlier.length, 'Show {n} earlier message', 'Show {n} earlier messages')}
          </button>
        )}
        {(showEarlier ? turns : latest).map((turn, i) => <p key={i} className={`assistant-bubble ${turn.role === 'user' ? 'from-you' : 'from-assistant'}`}>{turn.text}</p>)}
        {heard && <p className="assistant-bubble from-you hearing">{heard}</p>}
        {status && <p className="assistant-phase">{status}</p>}
        {/* A guess, not a problem: quiet, never in the warning color. */}
        {who && <p className="assistant-who">🎙 {who.sure ? t('Sounds like {name}.', { name: who.name }) : t('Maybe {name}.', { name: who.name })}</p>}
        {note && <p className="assistant-note" role="alert">{note}</p>}
      </div>
      {children}
    </div>
  )
}
