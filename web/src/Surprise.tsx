// The voice assistant's surprises on a wall screen (docs/using/assistant.md#surprises): right after a
// kid ticks off a chore here, the screen asks the server whether there's a surprise for them. Now and
// then there is: rock, paper, scissors (best of three) or tic-tac-toe for one bonus point, or their
// favorite song (a call that asks which). Everything he says is read aloud and every choice is a big
// picture, so a kid who can't read yet can play. Rules and lines: surprise.ts; the odds and caps: the server.
import { useCallback, useEffect, useRef, useState } from 'react'
import { useApp } from './AppContext.tsx'
import { api } from './api.ts'
import { Panda } from './Panda.tsx'
import { Face } from './Face.tsx'
import { Confetti } from './Confetti.tsx'
import { XIcon } from './icons.tsx'
import { dateKey } from './date.ts'
import { lang, t, tm } from './i18n.ts'
import { hush, prepareTexts, say } from './gameTalk.ts'
import * as ttt from './tictactoe.ts'
import { CHORE_DONE_EVENT, HANDS, HAND_EMOJI, HAND_NAME, TTT_GAMES, matchWinner, myHand, roundOf, scoreAfter, surpriseLine, surpriseLines, tttSetup, ageGroupOf, familyLines, type ChoreDone, type Hand, type Round, type Score, type SurpriseLine, type SurpriseOffer } from './surprise.ts'

const SPEECH_LANG: Record<string, string> = { sv: 'sv-SE', en: 'en-US', de: 'de-DE', fr: 'fr-FR', es: 'es-ES' }
/** After a tick: a moment for its own cheer and confetti first. */
const AFTER_TICK_MS = 2500
/** Unanswered, the offer goes away by itself; a finished game a little after his last line. */
const ASK_MS = 60_000
const DONE_MS = 12_000
const MARK = ['✕', '◯']
/** The family's lines are fetched ahead this long after the screen starts. */
const AHEAD_MS = 60_000

type Stage = 'ask' | 'play' | 'done'

export default function Surprise({ name, natural, canSong, busy, onSong }: { name: string; natural: boolean; canSong: boolean; busy: boolean; onSong: (kid: string) => void }) {
  const { members, reloadCore } = useApp()
  const [offer, setOffer] = useState<SurpriseOffer | null>(null)
  const [stage, setStage] = useState<Stage>('ask')
  const [bubble, setBubble] = useState('')
  const [talking, setTalking] = useState(false)
  const [score, setScore] = useState<Score>({ you: 0, me: 0 })
  const [last, setLast] = useState<{ you: Hand; me: Hand; round: Round } | null>(null)
  const [grid, setGrid] = useState<ttt.Grid>(ttt.empty)
  const [games, setGames] = useState(1)
  const [won, setWon] = useState(false)
  const kid = offer ? members.find(m => m.id === offer.memberId) ?? null : null

  const busyRef = useRef(busy)
  useEffect(() => { busyRef.current = busy }, [busy])
  const openRef = useRef(false)
  useEffect(() => { openRef.current = !!offer }, [offer])
  const asking = useRef(false)
  const canSongRef = useRef(canSong)
  useEffect(() => { canSongRef.current = canSong }, [canSong])

  const speak = useCallback((text: string) => {
    setBubble(text)
    setTalking(true)
    void say(text, SPEECH_LANG[lang()] ?? 'en-US', natural, 'always').finally(() => setTalking(false))
  }, [natural])
  const line = useCallback((key: SurpriseLine, o: SurpriseOffer, kidName: string) => speak(surpriseLine(key, o.age, kidName)), [speak])

  const close = useCallback(() => { hush(); setOffer(null) }, [])

  // A chore ticked off on this screen: maybe a surprise, a moment later.
  useEffect(() => {
    const onDone = (e: Event) => {
      const { choreId, date } = (e as CustomEvent<ChoreDone>).detail
      if (asking.current || openRef.current) return
      asking.current = true
      setTimeout(() => {
        if (openRef.current || busyRef.current || document.visibilityState !== 'visible') { asking.current = false; return }
        api.surprise(choreId, date, canSongRef.current)
          .then(r => {
            const o = r.offer
            if (!o || openRef.current || busyRef.current) return
            setScore({ you: 0, me: 0 }); setLast(null); setGames(1); setWon(false); setStage('ask')
            setGrid(ttt.empty())
            setOffer(o)
          })
          .catch(() => {})
          .finally(() => { asking.current = false })
      }, AFTER_TICK_MS)
    }
    window.addEventListener(CHORE_DONE_EVENT, onDone)
    return () => window.removeEventListener(CHORE_DONE_EVENT, onDone)
  }, [])

  // Every surprise line for the family, in his voice, a minute after the screen starts: made once (the
  // server and this screen keep them), so a surprise opens at once and never in another voice.
  const kids = members.filter(m => !m.grownUp).map(m => `${m.name}\t${m.birthday ?? ''}`).join('\n')
  useEffect(() => {
    if (!natural || !kids) return
    let stop: (() => void) | undefined
    const id = setTimeout(() => {
      const today = dateKey(new Date())
      stop = prepareTexts(familyLines(kids.split('\n').map(k => { const [n, b] = k.split('\t'); return { name: n, age: ageGroupOf(b, today) } }), canSong))
    }, AHEAD_MS)
    return () => { clearTimeout(id); stop?.() }
  }, [kids, natural, canSong])

  // A new offer: he asks, and the rest of his lines are fetched in his voice meanwhile.
  const kidName = kid?.name ?? ''
  useEffect(() => {
    if (!offer || !kidName) return
    const lines = surpriseLines(offer.kind, offer.age, kidName)
    const stop = natural ? prepareTexts(lines.slice(1)) : undefined
    line(offer.kind === 'rps' ? 'askRps' : offer.kind === 'ttt' ? 'askTtt' : 'askSong', offer, kidName)
    return stop
  }, [offer, kidName, natural, line])
  // Not a kid on this screen's family list (or one moved away): nothing to show.
  useEffect(() => { if (offer && !kid && members.length) setOffer(null) }, [offer, kid, members.length])

  // Gone by itself when nobody answers, and a while after the game ends.
  useEffect(() => {
    if (!offer || stage === 'play') return
    const id = setTimeout(close, stage === 'ask' ? ASK_MS : DONE_MS)
    return () => clearTimeout(id)
  }, [offer, stage, close])

  const finish = useCallback(async (o: SurpriseOffer, youWon: boolean, ended: SurpriseLine = 'iWin') => {
    setStage('done')
    if (!youWon) { line(ended, o, kidName); return }
    setWon(true)
    try {
      const r = await api.surpriseWon(o.id)
      line(r.points > 0 ? 'youWin' : 'already', o, kidName)
      reloadCore()
    } catch {
      line('already', o, kidName)
    }
  }, [line, kidName, reloadCore])

  if (!offer || !kid) return null
  const o = offer

  const yes = () => {
    hush()
    if (o.kind === 'song') { setOffer(null); onSong(kid.name); return }
    setStage('play')
    line(o.kind === 'rps' ? 'goRps' : 'goTtt', o, kid.name)
    if (o.kind === 'ttt' && tttSetup(o.age).first === 1) setTimeout(() => setGrid(g => (ttt.free(g).length === 9 ? ttt.play(g, ttt.botMove(g, 1, tttSetup(o.age).level), 1) ?? g : g)), 600)
  }
  const no = () => { setStage('done'); line('declined', o, kid.name) }

  const throwHand = (you: Hand) => {
    if (stage !== 'play') return
    const me = myHand(you, o.age)
    const round = roundOf(you, me)
    const next = scoreAfter(score, round)
    setLast({ you, me, round })
    setScore(next)
    const winner = matchWinner(next)
    if (winner) void finish(o, winner === 'you')
    else line(round === 'you' ? 'roundYou' : round === 'me' ? 'roundMe' : 'tie', o, kid.name)
  }

  const { level, first } = tttSetup(o.age)
  const tapSquare = (i: number) => {
    if (stage !== 'play' || ttt.turn(grid, first) !== 0) return
    const mine = ttt.play(grid, i, 0)
    if (!mine) return
    setGrid(mine)
    if (ended(mine)) return
    setTimeout(() => {
      const theirs = ttt.play(mine, ttt.botMove(mine, 1, level), 1) ?? mine
      setGrid(theirs)
      ended(theirs)
    }, 500)
  }
  /** Whether the game is over, and what follows: a win, a loss, or another game after a draw. */
  const ended = (g: ttt.Grid): boolean => {
    const r = ttt.result(g)
    if (r === null) return false
    if (r === 0) void finish(o, true)
    else if (r === 1) void finish(o, false)
    else if (games >= TTT_GAMES) void finish(o, false, 'drawEnd')
    else {
      line('draw', o, kid.name)
      setTimeout(() => {
        setGames(n => n + 1)
        const fresh = ttt.empty()
        setGrid(first === 1 ? ttt.play(fresh, ttt.botMove(fresh, 1, level), 1) ?? fresh : fresh)
      }, 1200)
    }
    return true
  }
  const winRow = o.kind === 'ttt' ? ttt.winningLine(grid) : null

  const art = o.kind === 'rps' ? '✊ ✌️ ✋' : o.kind === 'ttt' ? '✕ ◯' : '🎵'
  const title = o.kind === 'rps' ? t('Rock, paper, scissors') : o.kind === 'ttt' ? t('Tic-tac-toe') : t('Your favorite song')

  return (
    <div className="assistant-backdrop surprise-backdrop" onClick={e => { if (e.target === e.currentTarget) close() }}>
      <div className="assistant-panel surprise-panel" role="dialog" aria-modal="true" aria-label={t('A surprise from {name}', { name })}>
        {won && <Confetti />}
        <div className="assistant-head">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" onClick={close} aria-label={t('Close')}><XIcon /></button>
        </div>
        <div className="surprise-talk">
          <Panda mood={talking ? 'speaking' : 'ready'} size={72} />
          <p className="assistant-bubble from-assistant" aria-live="polite">{bubble || '…'}</p>
        </div>

        {stage === 'ask' && (
          <>
            <div className="surprise-art" aria-hidden="true">{art}</div>
            <div className="surprise-answers">
              <button type="button" className="btn btn-primary surprise-yes" onClick={yes}>{o.kind === 'song' ? '🎵' : '👍'} {t('Yes!')}</button>
              <button type="button" className="btn btn-secondary surprise-no" onClick={no}>{t('No thanks')}</button>
            </div>
          </>
        )}

        {o.kind === 'rps' && stage !== 'ask' && (
          <>
            <div className="surprise-score" aria-label={t('{kid} {you}, {name} {me}', { kid: kid.name, you: score.you, name, me: score.me })}>
              <span className="surprise-side"><Face m={kid} className="member-avatar" /> <b>{score.you}</b></span>
              <span className="surprise-vs" aria-hidden="true">{last ? `${HAND_EMOJI[last.you]}  ${t('vs')}  ${HAND_EMOJI[last.me]}` : t('vs')}</span>
              <span className="surprise-side"><b>{score.me}</b> <Panda size={40} /></span>
            </div>
            {stage === 'play' && (
              <div className="surprise-hands">
                {HANDS.map(h => (
                  <button key={h} type="button" className="surprise-hand" onClick={() => throwHand(h)}>
                    <span className="surprise-hand-emoji" aria-hidden="true">{HAND_EMOJI[h]}</span>
                    <span>{tm(HAND_NAME[h])}</span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {o.kind === 'ttt' && stage !== 'ask' && (
          <div className="surprise-ttt-wrap">
            <div className="games-board ttt-board surprise-ttt" role="grid" aria-label={t('Tic-tac-toe grid')}>
              {grid.map((c, i) => (
                <button key={i} type="button" className={`games-sq ttt-sq${winRow?.includes(i) ? ' ttt-win' : ''}`} disabled={stage !== 'play'}
                  aria-label={c === null ? t('Empty') : t('{name}’s {mark}', { name: c === 0 ? kid.name : name, mark: MARK[c] })}
                  onClick={() => tapSquare(i)}>
                  {c !== null && <span className={`ttt-mark ttt-${c ? 'o' : 'x'}`} aria-hidden="true">{MARK[c]}</span>}
                </button>
              ))}
            </div>
          </div>
        )}

        {stage === 'done' && <button type="button" className="btn btn-secondary surprise-close" onClick={close}>{t('Done')}</button>}
      </div>
    </div>
  )
}
