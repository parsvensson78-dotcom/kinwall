// Chess and checkers against the voice assistant (Activities → Chess and checkers). Everything runs
// on this screen: chess.js for chess's rules, checkers.ts for checkers, a small bot for each
// (chessBot.ts, checkers.ts), and short spoken lines from gameTalk.ts. Nothing goes to the server but
// the assistant's voice for a line, so a game costs nothing per move. A game in progress is kept on
// this device, so a reload (a new version, a restart) carries on where it was.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Chess, type Move as ChessMove, type Square, type PieceSymbol } from 'chess.js'
import { useApp } from './AppContext.tsx'
import { api } from './api.ts'
import { Panda } from './Panda.tsx'
import { Face } from './Face.tsx'
import { Segmented } from './a11y.tsx'
import { Confetti } from './Confetti.tsx'
import { lang, msg, t, tm } from './i18n.ts'
import { chessBotMove, VALUE } from './chessBot.ts'
import * as ck from './checkers.ts'
import { line, say, hush, type TalkEvent } from './gameTalk.ts'
import type { Member } from './types.ts'

type Game = 'chess' | 'checkers'
type Level = 'easy' | 'medium' | 'hard'
type Over = 'you' | 'bot' | 'draw' | null
const LEVELS: { key: Level; label: string }[] = [{ key: 'easy', label: msg('Easy') }, { key: 'medium', label: msg('Medium') }, { key: 'hard', label: msg('Hard') }]
const SPEECH_LANG: Record<string, string> = { sv: 'sv-SE', en: 'en-US', de: 'de-DE', fr: 'fr-FR', es: 'es-ES' }
const BOT_PAUSE = 500 // ms before the bot moves, so the player sees their own move land first

const KEY = 'kinwall.games' // this device: who plays, sound, each player's level per game, the games in progress
type Saved = { player?: string | null; muted?: boolean; levels?: Record<string, Level>; chess?: string; checkers?: ck.Board[] }
const load = (): Saved => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Saved } catch { return {} } }
const store = (patch: Partial<Saved>) => { try { localStorage.setItem(KEY, JSON.stringify({ ...load(), ...patch })) } catch { /* storage blocked */ } }

/** The level to start at: the last one this player picked for this game, else easy checkers and medium chess. */
const levelFor = (player: string | null, game: Game): Level => load().levels?.[`${player ?? ''}:${game}`] ?? (game === 'chess' ? 'medium' : 'easy')

type Talk = (event: TalkEvent, chance?: number) => void
type Shared = { level: Level; talk: Talk; setThinking: (v: boolean) => void; setOver: (v: Over) => void; over: Over; side: (actions: ReactNode) => ReactNode }

export default function Games() {
  const { members } = useApp()
  const [game, setGame] = useState<Game | null>(null)
  const [player, setPlayer] = useState<string | null>(() => load().player ?? null)
  const [muted, setMuted] = useState(() => !!load().muted)
  const [bot, setBot] = useState({ name: '', speech: false })
  useEffect(() => { api.getAssistant().then(s => setBot({ name: s.name, speech: !!s.speech })).catch(() => {}) }, [])
  useEffect(() => () => hush(), [])
  // Kids first: they play the most.
  const people = useMemo(() => [...members].sort((a, b) => Number(!!a.grownUp) - Number(!!b.grownUp) || a.sort - b.sort), [members])
  const who = people.find(m => m.id === player) ?? null
  const pickPlayer = (id: string) => { const next = id === player ? null : id; setPlayer(next); store({ player: next }) }
  const toggleMute = () => { const next = !muted; setMuted(next); store({ muted: next }); if (next) hush() }

  if (!game) {
    return (
      <div className="games scroll-y">
        <h2 className="games-heading">{t('Who is playing?')}</h2>
        <div className="games-players" role="group" aria-label={t('Who is playing?')}>
          {people.map(m => (
            <button key={m.id} type="button" className="games-player" aria-pressed={m.id === player} onClick={() => pickPlayer(m.id)}>
              <Face m={m} className="member-avatar" />
              <span>{m.name}</span>
            </button>
          ))}
        </div>
        <div className="games-pick">
          <button type="button" className="games-pick-card" onClick={() => setGame('chess')}>
            <span className="games-pick-art" aria-hidden="true"><span className="chess-piece chess-w">{GLYPH.n}</span><span className="chess-piece chess-b">{GLYPH.q}</span></span>
            <span className="games-pick-title">{t('Chess')}</span>
          </button>
          <button type="button" className="games-pick-card" onClick={() => setGame('checkers')}>
            <span className="games-pick-art" aria-hidden="true"><span className="ck-piece ck-p" /><span className="ck-piece ck-k ck-king">♛</span></span>
            <span className="games-pick-title">{t('Checkers')}</span>
          </button>
        </div>
      </div>
    )
  }
  return <Match key={`${game}:${player ?? ''}`} game={game} who={who} bot={bot} muted={muted} onMute={toggleMute} onBack={() => { hush(); setGame(null) }} />
}

function Match({ game, who, bot, muted, onMute, onBack }: { game: Game; who: Member | null; bot: { name: string; speech: boolean }; muted: boolean; onMute: () => void; onBack: () => void }) {
  const [level, setLevel] = useState<Level>(() => levelFor(who?.id ?? null, game))
  const [bubble, setBubble] = useState('')
  const [thinking, setThinking] = useState(false)
  const [talking, setTalking] = useState(false)
  const [over, setOver] = useState<Over>(null)
  const name = who?.name ?? t('buddy')
  const mutedRef = useRef(muted)
  useEffect(() => { mutedRef.current = muted }, [muted])

  const talk: Talk = (event, chance = 1) => {
    if (Math.random() > chance) return
    const text = line(event, name)
    setBubble(text)
    if (mutedRef.current) return
    setTalking(true)
    void say(text, SPEECH_LANG[lang()] ?? 'en-US', bot.speech).finally(() => setTalking(false))
  }
  const pickLevel = (l: Level) => { setLevel(l); store({ levels: { ...load().levels, [`${who?.id ?? ''}:${game}`]: l } }) }

  const side = (actions: ReactNode) => (
    <aside className="games-side">
      <div className="games-bot">
        <Panda mood={thinking ? 'thinking' : talking ? 'speaking' : 'ready'} size={88} />
        <p className="games-bubble" role="status" aria-live="polite">
          {bot.name && <strong>{bot.name}</strong>}
          <span>{bubble || (thinking ? t('Let me think…') : ' ')}</span>
        </p>
      </div>
      {over && <p className="games-over">{over === 'you' ? `🏆 ${t('You won!')}` : over === 'bot' ? `🐼 ${t('I won this time')}` : `🤝 ${t('A draw')}`}{over === 'you' && <Confetti />}</p>}
      <Segmented label={t('How hard')} value={level} onChange={pickLevel} options={LEVELS.map(l => ({ key: l.key, label: tm(l.label) }))} />
      <div className="games-buttons">
        {actions}
        <button type="button" className="btn btn-secondary" aria-pressed={!muted} onClick={onMute}>{muted ? `🔇 ${t('Sound off')}` : `🔊 ${t('Sound on')}`}</button>
        <button type="button" className="btn btn-secondary" onClick={onBack}>‹ {t('Other game')}</button>
      </div>
    </aside>
  )
  const shared: Shared = { level, talk, setThinking, setOver, over, side }
  return <div className="games-match">{game === 'chess' ? <ChessGame {...shared} /> : <CheckersGame {...shared} />}</div>
}

/** Runs the bot's turn a moment after the player's, unless the game changed meanwhile. */
function useBotTurn() {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  return {
    later(fn: () => void) { clearTimeout(timer.current); timer.current = setTimeout(fn, BOT_PAUSE) },
    cancel() { clearTimeout(timer.current) },
  }
}

// ---------- Chess ----------

const GLYPH: Record<PieceSymbol, string> = { k: '♚︎', q: '♛︎', r: '♜︎', b: '♝︎', n: '♞︎', p: '♟︎' }
const PIECE_NAME: Record<PieceSymbol, string> = { k: msg('king'), q: msg('queen'), r: msg('rook'), b: msg('bishop'), n: msg('knight'), p: msg('pawn') }
const FILES = 'abcdefgh'

function chessFrom(pgn: string | undefined): Chess {
  const g = new Chess()
  if (pgn) try { g.loadPgn(pgn) } catch { g.reset() }
  return g
}
function chessOver(g: Chess): Over {
  if (g.isCheckmate()) return g.turn() === 'w' ? 'bot' : 'you'
  return g.isDraw() || g.isStalemate() ? 'draw' : null
}

function ChessGame({ level, talk, setThinking, setOver, over, side }: Shared) {
  const [pgn, setPgn] = useState(() => load().chess ?? '')
  const g = useMemo(() => chessFrom(pgn), [pgn])
  const [picked, setPicked] = useState<Square | null>(null)
  const [busy, setBusy] = useState(false)
  const botTurn = useBotTurn()
  const history = g.history({ verbose: true })
  const last = history[history.length - 1]
  const targets = picked ? g.moves({ square: picked, verbose: true }) : []
  const levelRef = useRef(level)
  useEffect(() => { levelRef.current = level }, [level])

  const keep = (next: Chess) => { const p = next.pgn(); setPgn(p); store({ chess: p }) }

  const botMoves = (from: Chess) => {
    setBusy(true); setThinking(true)
    botTurn.later(() => {
      const m = chessBotMove(from.fen(), levelRef.current)
      setThinking(false); setBusy(false)
      if (!m) return
      const next = chessFrom(from.pgn())
      next.move(m)
      keep(next)
      const o = chessOver(next)
      setOver(o)
      if (o) return talk(o === 'bot' ? 'iWin' : 'draw')
      if (next.inCheck()) talk('iCheck')
      else if (m.captured) talk('iTake', m.captured === 'p' ? 0.4 : 0.9)
    })
  }

  // On opening: greet, or carry on (the bot's turn if a reload came in the middle of it).
  useEffect(() => {
    setOver(chessOver(g))
    if (!g.history().length) talk('startChess')
    else if (g.turn() === 'b' && !chessOver(g)) botMoves(g)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const tap = (sq: Square) => {
    if (busy || over || g.turn() !== 'w') return
    const move = targets.find(m => m.to === sq)
    if (move) {
      const next = chessFrom(pgn)
      const done: ChessMove = next.move({ from: move.from, to: move.to, promotion: 'q' })
      setPicked(null)
      keep(next)
      const o = chessOver(next)
      setOver(o)
      if (o) return talk(o === 'you' ? 'youWin' : 'draw')
      if (next.inCheck()) talk('check')
      else if (done.captured) talk(VALUE[done.captured] >= 500 ? 'bigTake' : 'niceTake', VALUE[done.captured] >= 300 ? 1 : 0.6)
      else if (history.length > 6) talk('cheer', 0.12)
      botMoves(next)
      return
    }
    setPicked(g.get(sq)?.color === 'w' && sq !== picked ? sq : null)
  }

  const undo = () => {
    botTurn.cancel(); setBusy(false); setThinking(false)
    if (!history.length) return
    const next = chessFrom(pgn)
    next.undo()
    if (next.turn() === 'b') next.undo() // back to before the player's own move
    setPicked(null); setOver(null); keep(next)
    talk('undo')
  }
  const restart = () => {
    botTurn.cancel(); setBusy(false); setThinking(false)
    setPicked(null); setOver(null); keep(new Chess())
    talk('startChess')
  }

  const rows = g.board()
  const kingInCheck = g.inCheck() ? (g.turn() === 'w' ? g.findPiece({ type: 'k', color: 'w' })[0] : g.findPiece({ type: 'k', color: 'b' })[0]) : null
  const taken = (by: 'w' | 'b') => history.filter(m => m.color === by && m.captured).map(m => m.captured!).sort((a, b) => VALUE[b] - VALUE[a])
  return (
    <>
      <div className="games-board-wrap">
        <div className="games-taken" aria-label={t('Pieces the assistant has taken')}>{taken('b').map((p, i) => <span key={i} className="chess-piece chess-w">{GLYPH[p]}</span>)}</div>
        <div className="games-board chess-board" role="grid" aria-label={t('Chess board')}>
          {rows.map((row, r) => row.map((cell, c) => {
            const sq = `${FILES[c]}${8 - r}` as Square
            const target = targets.some(m => m.to === sq)
            const cls = ['games-sq', (r + c) % 2 ? 'games-dark' : 'games-light', picked === sq && 'games-picked', last && (last.from === sq || last.to === sq) && 'games-last', target && (cell ? 'games-hit' : 'games-target'), kingInCheck === sq && 'games-check'].filter(Boolean).join(' ')
            const label = cell ? (cell.color === 'w' ? t('{square}: white {piece}', { square: sq, piece: tm(PIECE_NAME[cell.type]) }) : t('{square}: black {piece}', { square: sq, piece: tm(PIECE_NAME[cell.type]) })) : sq
            return (
              <button key={sq} type="button" className={cls} aria-label={label} onClick={() => tap(sq)}>
                {cell && <span className={`chess-piece chess-${cell.color}`}>{GLYPH[cell.type]}</span>}
              </button>
            )
          }))}
        </div>
        <div className="games-taken" aria-label={t('Pieces you have taken')}>{taken('w').map((p, i) => <span key={i} className="chess-piece chess-b">{GLYPH[p]}</span>)}</div>
      </div>
      {side(<>
        <button type="button" className="btn btn-secondary" onClick={undo} disabled={!history.length}>↩ {t('Take back')}</button>
        <button type="button" className="btn btn-secondary" onClick={restart}>✨ {t('New game')}</button>
      </>)}
    </>
  )
}

// ---------- Checkers ----------

function CheckersGame({ level, talk, setThinking, setOver, over, side }: Shared) {
  const [boards, setBoards] = useState<ck.Board[]>(() => { const b = load().checkers; return b?.length ? b : [ck.startBoard()] })
  const [picked, setPicked] = useState<number | null>(null)
  const [lastMove, setLastMove] = useState<ck.Move | null>(null)
  const [busy, setBusy] = useState(false)
  const botTurn = useBotTurn()
  const levelRef = useRef(level)
  useEffect(() => { levelRef.current = level }, [level])
  const board = boards[boards.length - 1]
  // The player's turn when the stack is odd (start, then player, bot, player…).
  const playerTurn = boards.length % 2 === 1
  const moves = useMemo(() => (playerTurn ? ck.legalMoves(board, 'p') : []), [board, playerTurn])
  const movable = new Set(moves.map(m => m.from))
  const targets = picked === null ? [] : moves.filter(m => m.from === picked)
  const mustTake = moves.some(m => m.taken.length)

  const keep = (next: ck.Board[]) => { setBoards(next); store({ checkers: next }) }
  const botMoves = (stack: ck.Board[]) => {
    setBusy(true); setThinking(true)
    botTurn.later(() => {
      const now = stack[stack.length - 1]
      const m = ck.botMove(now, levelRef.current)
      setThinking(false); setBusy(false)
      if (!m) { setOver('you'); talk('youWin'); return }
      const after = ck.play(now, m)
      const next = [...stack, after]
      keep(next); setLastMove(m)
      if (ck.winner(after, 'p') === 'k') { setOver('bot'); talk('iWin'); return }
      if (m.crowned) talk('iCrowned')
      else if (m.taken.length) talk('iTake', 0.5)
    })
  }

  useEffect(() => {
    if (boards.length === 1) talk('startCheckers')
    else if (!playerTurn) botMoves(boards)
    else if (ck.winner(board, 'p') === 'k') setOver('bot')
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // A child who hasn't moved yet gets a reminder of how, once.
  useEffect(() => {
    if (boards.length > 2 || !playerTurn) return
    const nudge = setTimeout(() => talk('yourTurnHelp'), 25_000)
    return () => clearTimeout(nudge)
  }, [boards.length, playerTurn]) // eslint-disable-line react-hooks/exhaustive-deps

  const tap = (i: number) => {
    if (busy || over || !playerTurn) return
    const move = targets.find(m => ck.target(m) === i)
    if (move) {
      const after = ck.play(board, move)
      const next = [...boards, after]
      keep(next); setPicked(null); setLastMove(move)
      if (ck.winner(after, 'k') === 'p') { setOver('you'); talk('youWin'); return }
      if (move.crowned) talk('crowned')
      else if (move.taken.length > 1) talk('bigTake')
      else if (move.taken.length) talk('niceTake', 0.6)
      else if (next.length > 6) talk('cheer', 0.12)
      botMoves(next)
      return
    }
    setPicked(movable.has(i) && i !== picked ? i : null)
  }
  const undo = () => {
    botTurn.cancel(); setBusy(false); setThinking(false)
    if (boards.length < 2) return
    const back = boards.slice(0, playerTurn ? -2 : -1)
    keep(back.length ? back : [ck.startBoard()]); setPicked(null); setLastMove(null); setOver(null)
    talk('undo')
  }
  const restart = () => {
    botTurn.cancel(); setBusy(false); setThinking(false)
    keep([ck.startBoard()]); setPicked(null); setLastMove(null); setOver(null)
    talk('startCheckers')
  }

  const n = ck.count(board)
  const trail = new Set(lastMove ? [lastMove.from, ...lastMove.path] : [])
  return (
    <>
      <div className="games-board-wrap">
        <div className="games-score" aria-hidden="true"><span className="ck-piece ck-k ck-mini" /> {n.k}</div>
        <div className="games-board ck-board" role="grid" aria-label={t('Checkers board')}>
          {board.map((p, i) => {
            const dark = ck.isDark(i)
            const target = targets.some(m => ck.target(m) === i)
            const cls = ['games-sq', dark ? 'games-dark' : 'games-light', picked === i && 'games-picked', trail.has(i) && 'games-last', target && 'games-target', !picked && movable.has(i) && 'games-movable', mustTake && movable.has(i) && 'games-must'].filter(Boolean).join(' ')
            const label = p ? (p.side === 'p' ? (p.king ? t('Your king') : t('Your piece')) : (p.king ? t('My king') : t('My piece'))) : target ? t('Move here') : ''
            return dark
              ? <button key={i} type="button" className={cls} aria-label={label || t('Empty')} onClick={() => tap(i)}>{p && <span className={`ck-piece ck-${p.side}${p.king ? ' ck-king' : ''}`}>{p.king ? '♛' : ''}</span>}</button>
              : <span key={i} className={cls} aria-hidden="true" />
          })}
        </div>
        <div className="games-score" aria-hidden="true"><span className="ck-piece ck-p ck-mini" /> {n.p}</div>
      </div>
      {side(<>
        <button type="button" className="btn btn-secondary" onClick={undo} disabled={boards.length < 2}>↩ {t('Take back')}</button>
        <button type="button" className="btn btn-secondary" onClick={restart}>✨ {t('New game')}</button>
      </>)}
    </>
  )
}
