// Games against the voice assistant (Activities → Games): chess, checkers and vändtia. Everything
// runs on this screen: chess.js for chess's rules, checkers.ts and vandtia.ts for the others, a small
// bot for each (chessBot.ts, checkers.ts, vandtia.ts), and short spoken lines from gameTalk.ts. Nothing goes to the server but
// the assistant's voice for a line, so a game costs nothing per move. A game in progress is kept on
// this device, so a reload (a new version, a restart) carries on where it was.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Chess, type Move as ChessMove, type Square, type PieceSymbol } from 'chess.js'
import { useApp } from './AppContext.tsx'
import { api } from './api.ts'
import { Panda } from './Panda.tsx'
import { Face } from './Face.tsx'
import { Segmented } from './a11y.tsx'
import { Choose } from './PickField.tsx'
import { Confetti } from './Confetti.tsx'
import { lang, msg, t, tm, tn } from './i18n.ts'
import { chessBotMove, ELO_STEPS, VALUE } from './chessBot.ts'
import * as ck from './checkers.ts'
import * as vt from './vandtia.ts'
import { line, say, hush, type TalkEvent } from './gameTalk.ts'
import { readGameLink } from './gameLink.ts'
import { hashPath } from './hashQuery.ts'
import type { Member } from './types.ts'

type Game = 'chess' | 'checkers' | 'cards'
type Level = 'easy' | 'medium' | 'hard'
type Over = 'you' | 'bot' | 'draw' | null
const LEVELS: { key: Level; label: string }[] = [{ key: 'easy', label: msg('Easy') }, { key: 'medium', label: msg('Medium') }, { key: 'hard', label: msg('Hard') }]
const SPEECH_LANG: Record<string, string> = { sv: 'sv-SE', en: 'en-US', de: 'de-DE', fr: 'fr-FR', es: 'es-ES' }
const BOT_PAUSE = 500 // ms before the bot moves, so the player sees their own move land first

const KEY = 'kinwall.games' // this device: who plays, sound, each player's level and clock per game, their games in progress
/** A chess clock: the minutes each side started with, and what's left of each side's time, in ms. */
export type Clock = { minutes: number; you: number; bot: number }
/** One player's game, kept until they start another: chess as PGN, checkers as the boards so far. */
type SavedGame = { pgn?: string; boards?: ck.Board[]; cards?: vt.State; clock?: Clock | null; over?: Over }
type Saved = { player?: string | null; muted?: boolean; levels?: Record<string, Level>; elo?: Record<string, number>; clocks?: Record<string, number>; games?: Record<string, SavedGame> }
const load = (): Saved => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Saved } catch { return {} } }
const store = (patch: Partial<Saved>) => { try { localStorage.setItem(KEY, JSON.stringify({ ...load(), ...patch })) } catch { /* storage blocked */ } }
const gameKey = (player: string | null, game: Game) => `${player ?? ''}:${game}`
const loadGame = (key: string): SavedGame => load().games?.[key] ?? {}
const saveGame = (key: string, patch: Partial<SavedGame>) => store({ games: { ...load().games, [key]: { ...loadGame(key), ...patch } } })
/** Whether this player has a game of this kind to carry on with: started and not over. */
const inProgress = (key: string) => { const g = loadGame(key); return !g.over && (!!g.pgn?.trim() || (g.boards?.length ?? 0) > 1 || !!g.cards?.last) }

/** Checkers' level to start at: the last one this player picked, else easy. */
const levelFor = (key: string, game: Game): Level => load().levels?.[key] ?? (game === 'cards' ? 'medium' : 'easy')
/** Chess strength as a rough rating (Elo); 1000 to start, a beginner who plays now and then. */
const eloFor = (key: string): number => load().elo?.[key] ?? 1000
const ELO_HINT: Record<number, string> = { 400: msg('Just learned the moves'), 600: msg('Knows the moves'), 800: msg('Beginner'), 1000: msg('Plays now and then'), 1200: msg('Plays often'), 1400: msg('Club player'), 1600: msg('Strong'), 1800: msg('Very strong') }
const CLOCKS = [0, 3, 5, 10] // minutes each; 0 = no clock
const newClock = (minutes: number): Clock | null => (minutes ? { minutes, you: minutes * 60_000, bot: minutes * 60_000 } : null)

type Talk = (event: TalkEvent, chance?: number) => void
type Shared = { saveKey: string; level: Level; elo: number; clockMinutes: number; talk: Talk; setThinking: (v: boolean) => void; setOver: (v: Over) => void; over: Over; side: (actions: ReactNode, clock: Clock | null, fresh: boolean) => ReactNode }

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
  // The voice assistant opens a game for whoever asked (gameLink.ts); without a player, they pick themselves.
  useEffect(() => {
    const take = () => {
      const link = readGameLink(location.hash)
      if (!link) return
      history.replaceState(history.state, '', hashPath(location.hash))
      if (!link.memberId) { setGame(null); return }
      setPlayer(link.memberId)
      store({ player: link.memberId })
      setGame(link.game)
    }
    take()
    window.addEventListener('hashchange', take)
    return () => window.removeEventListener('hashchange', take)
  }, [])

  if (!game) {
    const going = (g: Game) => inProgress(gameKey(who?.id ?? null, g))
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
            {going('chess') && <span className="games-continue">▶ {t('Carry on with your game')}</span>}
          </button>
          <button type="button" className="games-pick-card" onClick={() => setGame('checkers')}>
            <span className="games-pick-art" aria-hidden="true"><span className="ck-piece ck-p" /><span className="ck-piece ck-k ck-king">♛</span></span>
            <span className="games-pick-title">{t('Checkers')}</span>
            {going('checkers') && <span className="games-continue">▶ {t('Carry on with your game')}</span>}
          </button>
          <button type="button" className="games-pick-card" onClick={() => setGame('cards')}>
            <span className="games-pick-art" aria-hidden="true"><PlayingCard c={{ r: 10, s: 1 }} /><PlayingCard c={{ r: 2, s: 0 }} /></span>
            <span className="games-pick-title">{t('Vändtia')}</span>
            {going('cards') && <span className="games-continue">▶ {t('Carry on with your game')}</span>}
          </button>
        </div>
      </div>
    )
  }
  return <Match key={gameKey(player, game)} game={game} who={who} bot={bot} muted={muted} onMute={toggleMute} onBack={() => { hush(); setGame(null) }} />
}

function Match({ game, who, bot, muted, onMute, onBack }: { game: Game; who: Member | null; bot: { name: string; speech: boolean }; muted: boolean; onMute: () => void; onBack: () => void }) {
  const saveKey = gameKey(who?.id ?? null, game)
  const [level, setLevel] = useState<Level>(() => levelFor(saveKey, game))
  const [elo, setElo] = useState(() => eloFor(saveKey))
  const [clockMinutes, setClockMinutes] = useState(() => load().clocks?.[saveKey] ?? 0)
  const [bubble, setBubble] = useState('')
  const [thinking, setThinking] = useState(false)
  const [talking, setTalking] = useState(false)
  const [over, setOverState] = useState<Over>(() => loadGame(saveKey).over ?? null)
  const name = who?.name ?? t('buddy')
  const mutedRef = useRef(muted)
  useEffect(() => { mutedRef.current = muted }, [muted])
  const setOver = (o: Over) => { setOverState(o); saveGame(saveKey, { over: o }) }

  const talk: Talk = (event, chance = 1) => {
    if (Math.random() > chance) return
    const text = line(event, name)
    setBubble(text)
    if (mutedRef.current) return
    setTalking(true)
    void say(text, SPEECH_LANG[lang()] ?? 'en-US', bot.speech).finally(() => setTalking(false))
  }
  const pickLevel = (l: Level) => { setLevel(l); store({ levels: { ...load().levels, [saveKey]: l } }) }
  const pickElo = (e: number) => { setElo(e); store({ elo: { ...load().elo, [saveKey]: e } }) }
  const pickClock = (m: number) => { setClockMinutes(m); store({ clocks: { ...load().clocks, [saveKey]: m } }) }

  const side = (actions: ReactNode, clock: Clock | null, fresh: boolean) => (
    <aside className="games-side">
      <div className="games-bot">
        <Panda mood={thinking ? 'thinking' : talking ? 'speaking' : 'ready'} size={88} />
        <p className="games-bubble" role="status" aria-live="polite">
          {bot.name && <strong>{bot.name}</strong>}
          <span>{bubble || (thinking ? t('Let me think…') : '\u00a0')}</span>
        </p>
      </div>
      {over && <p className="games-over">{over === 'you' ? `🏆 ${t('You won!')}` : over === 'bot' ? `🐼 ${t('I won this time')}` : `🤝 ${t('A draw')}`}{over === 'you' && <Confetti />}</p>}
      {game === 'chess'
        ? <Choose label={t('How strong I play (rating)')} value={elo} onChange={pickElo} options={ELO_STEPS.map(e => ({ value: e, label: t('About {n}', { n: e }), detail: tm(ELO_HINT[e]) }))} />
        : <Segmented label={t('How hard')} value={level} onChange={pickLevel} options={LEVELS.map(l => ({ key: l.key, label: tm(l.label) }))} />}
      {game !== 'cards' && <div>
        <Choose label={t('Speed game')} value={clockMinutes} onChange={pickClock}
          options={CLOCKS.map(m => ({ value: m, label: m ? t('{n} minutes each', { n: m }) : t('No clock'), emoji: m ? '⏱️' : '♾️' }))} />
        {!fresh && (clock?.minutes ?? 0) !== clockMinutes && <p className="field-hint">{t('From the next new game.')}</p>}
      </div>}
      <div className="games-buttons">
        {actions}
        <button type="button" className="btn btn-secondary" aria-pressed={!muted} onClick={onMute}>{muted ? `🔇 ${t('Sound off')}` : `🔊 ${t('Sound on')}`}</button>
        <button type="button" className="btn btn-primary games-leave" onClick={onBack}>⏸️ {t('Pause and leave')}</button>
      </div>
    </aside>
  )
  const shared: Shared = { saveKey, level, elo, clockMinutes, talk, setThinking, setOver, over, side }
  return <div className="games-match">{game === 'chess' ? <ChessGame {...shared} /> : game === 'checkers' ? <CheckersGame {...shared} /> : <CardsGame {...shared} />}</div>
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

/** A speed game's clock: the side to move loses time while this game is on screen (never while
 * it's paused, left, or the screen is hidden); `onFlag` runs once when a side's time is up. Kept with
 * the player's game, so it carries on where it stopped. */
function useClock(saveKey: string, turn: 'you' | 'bot' | null, onFlag: (side: 'you' | 'bot') => void) {
  const [clock, setClock] = useState<Clock | null>(() => loadGame(saveKey).clock ?? null)
  const flag = useRef(onFlag)
  useEffect(() => { flag.current = onFlag })
  useEffect(() => {
    if (!clock || !turn) return
    let last = Date.now()
    const tick = setInterval(() => {
      const now = Date.now()
      const spent = document.hidden ? 0 : now - last
      last = now
      if (!spent) return
      setClock(c => {
        if (!c) return c
        const left = Math.max(0, c[turn] - spent)
        const next = { ...c, [turn]: left }
        if (left === 0) setTimeout(() => flag.current(turn))
        return next
      })
    }, 250)
    return () => clearInterval(tick)
  }, [turn, clock !== null && clock[turn ?? 'you'] > 0]) // eslint-disable-line react-hooks/exhaustive-deps
  // Saved now and then (and on leaving), not on every tick.
  const latest = useRef(clock)
  useEffect(() => { latest.current = clock })
  useEffect(() => {
    const save = () => saveGame(saveKey, { clock: latest.current })
    const every = setInterval(save, 3000)
    return () => { clearInterval(every); save() }
  }, [saveKey])
  return { clock, reset(minutes: number) { const c = newClock(minutes); setClock(c); latest.current = c; saveGame(saveKey, { clock: c }) } }
}

const clockText = (ms: number) => { const s = Math.ceil(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
/** One side's time, lit while it's that side's move, red in the last 10 seconds. */
function ClockFace({ ms, running, who }: { ms: number; running: boolean; who: string }) {
  return <span className={`games-clock${running ? ' games-clock-on' : ''}${ms <= 10_000 ? ' games-clock-low' : ''}`} role="timer" aria-label={t('{who}: {time} left', { who, time: clockText(ms) })}>⏱️ {clockText(ms)}</span>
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

function ChessGame({ saveKey, elo, clockMinutes, talk, setThinking, setOver, over, side }: Shared) {
  const [pgn, setPgn] = useState(() => loadGame(saveKey).pgn ?? '')
  const g = useMemo(() => chessFrom(pgn), [pgn])
  const [picked, setPicked] = useState<Square | null>(null)
  const [busy, setBusy] = useState(false)
  const botTurn = useBotTurn()
  const history = g.history({ verbose: true })
  const last = history[history.length - 1]
  const targets = picked ? g.moves({ square: picked, verbose: true }) : []
  const eloRef = useRef(elo)
  useEffect(() => { eloRef.current = elo }, [elo])

  const keep = (next: Chess) => { const p = next.pgn(); setPgn(p); saveGame(saveKey, { pgn: p }) }
  const fresh = !history.length
  const overRef = useRef(over)
  useEffect(() => { overRef.current = over }, [over])
  const { clock, reset } = useClock(saveKey, over || fresh ? null : g.turn() === 'w' ? 'you' : 'bot', flagged => {
    overRef.current = flagged === 'you' ? 'bot' : 'you'
    botTurn.cancel(); setBusy(false); setThinking(false); setPicked(null)
    setOver(overRef.current)
    talk(flagged === 'you' ? 'timeYou' : 'timeMe')
  })
  // A new clock choice starts at once while nobody has moved yet.
  useEffect(() => { if (fresh && (clock?.minutes ?? 0) !== clockMinutes) reset(clockMinutes) }, [clockMinutes, fresh]) // eslint-disable-line react-hooks/exhaustive-deps

  const botMoves = (from: Chess) => {
    setBusy(true); setThinking(true)
    botTurn.later(() => {
      if (overRef.current) return
      const m = chessBotMove(from.fen(), eloRef.current)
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
    if (chessOver(g)) setOver(chessOver(g))
    if (!g.history().length) talk('startChess')
    else if (g.turn() === 'b' && !over) botMoves(g)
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
    setPicked(null); setOver(null); keep(new Chess()); reset(clockMinutes)
    talk('startChess')
  }

  const rows = g.board()
  const kingInCheck = g.inCheck() ? (g.turn() === 'w' ? g.findPiece({ type: 'k', color: 'w' })[0] : g.findPiece({ type: 'k', color: 'b' })[0]) : null
  const taken = (by: 'w' | 'b') => history.filter(m => m.color === by && m.captured).map(m => m.captured!).sort((a, b) => VALUE[b] - VALUE[a])
  return (
    <>
      <div className="games-board-wrap">
        <div className="games-row">
          <div className="games-taken" aria-label={t('Pieces the assistant has taken')}>{taken('b').map((p, i) => <span key={i} className="chess-piece chess-w">{GLYPH[p]}</span>)}</div>
          {clock && <ClockFace ms={clock.bot} running={!over && !fresh && g.turn() === 'b'} who={t('The assistant')} />}
        </div>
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
        <div className="games-row">
          <div className="games-taken" aria-label={t('Pieces you have taken')}>{taken('w').map((p, i) => <span key={i} className="chess-piece chess-b">{GLYPH[p]}</span>)}</div>
          {clock && <ClockFace ms={clock.you} running={!over && !fresh && g.turn() === 'w'} who={t('You')} />}
        </div>
      </div>
      {side(<>
        <button type="button" className="btn btn-secondary" onClick={undo} disabled={!history.length || !!clock}>↩ {t('Take back')}</button>
        <button type="button" className="btn btn-secondary" onClick={restart}>✨ {t('New game')}</button>
      </>, clock, fresh)}
    </>
  )
}

// ---------- Checkers ----------

function CheckersGame({ saveKey, level, clockMinutes, talk, setThinking, setOver, over, side }: Shared) {
  const [boards, setBoards] = useState<ck.Board[]>(() => { const b = loadGame(saveKey).boards; return b?.length ? b : [ck.startBoard()] })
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

  const keep = (next: ck.Board[]) => { setBoards(next); saveGame(saveKey, { boards: next }) }
  const fresh = boards.length === 1
  const overRef = useRef(over)
  useEffect(() => { overRef.current = over }, [over])
  const { clock, reset } = useClock(saveKey, over || fresh ? null : playerTurn ? 'you' : 'bot', flagged => {
    overRef.current = flagged === 'you' ? 'bot' : 'you'
    botTurn.cancel(); setBusy(false); setThinking(false); setPicked(null)
    setOver(overRef.current)
    talk(flagged === 'you' ? 'timeYou' : 'timeMe')
  })
  useEffect(() => { if (fresh && (clock?.minutes ?? 0) !== clockMinutes) reset(clockMinutes) }, [clockMinutes, fresh]) // eslint-disable-line react-hooks/exhaustive-deps

  const botMoves = (stack: ck.Board[]) => {
    setBusy(true); setThinking(true)
    botTurn.later(() => {
      if (overRef.current) return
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
    else if (over) return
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
    keep([ck.startBoard()]); setPicked(null); setLastMove(null); setOver(null); reset(clockMinutes)
    talk('startCheckers')
  }

  const n = ck.count(board)
  const trail = new Set(lastMove ? [lastMove.from, ...lastMove.path] : [])
  return (
    <>
      <div className="games-board-wrap">
        <div className="games-row">
          <div className="games-score" aria-hidden="true"><span className="ck-piece ck-k ck-mini" /> {n.k}</div>
          {clock && <ClockFace ms={clock.bot} running={!over && !fresh && !playerTurn} who={t('The assistant')} />}
        </div>
        <div className="games-board ck-board" role="grid" aria-label={t('Checkers board')}>
          {board.map((p, i) => {
            const dark = ck.isDark(i)
            const target = targets.some(m => ck.target(m) === i)
            const cls = ['games-sq', dark ? 'games-dark' : 'games-light', picked === i && 'games-picked', trail.has(i) && 'games-last', target && 'games-target', picked === null && movable.has(i) && 'games-movable', mustTake && movable.has(i) && 'games-must'].filter(Boolean).join(' ')
            const label = p ? (p.side === 'p' ? (p.king ? t('Your king') : t('Your piece')) : (p.king ? t('My king') : t('My piece'))) : target ? t('Move here') : ''
            return dark
              ? <button key={i} type="button" className={cls} aria-label={label || t('Empty')} onClick={() => tap(i)}>{p && <span className={`ck-piece ck-${p.side}${p.king ? ' ck-king' : ''}`}>{p.king ? '♛' : ''}</span>}</button>
              : <span key={i} className={cls} aria-hidden="true" />
          })}
        </div>
        <div className="games-row">
          <div className="games-score" aria-hidden="true"><span className="ck-piece ck-p ck-mini" /> {n.p}</div>
          {clock && <ClockFace ms={clock.you} running={!over && !fresh && playerTurn} who={t('You')} />}
        </div>
      </div>
      {side(<>
        <button type="button" className="btn btn-secondary" onClick={undo} disabled={boards.length < 2 || !!clock}>↩ {t('Take back')}</button>
        <button type="button" className="btn btn-secondary" onClick={restart}>✨ {t('New game')}</button>
      </>, clock, fresh)}
    </>
  )
}

// ---------- Vändtia ----------

const SUITS = ['♠', '♥', '♦', '♣']
const SUIT_NAME = [msg('spades'), msg('hearts'), msg('diamonds'), msg('clubs')]
// Picture cards and the ace, as the family's own deck prints them (Kn, D, K, E in Swedish).
const FACE: Record<number, string> = { 11: msg('J'), 12: msg('Q'), 13: msg('K'), 14: msg('A') }
const FACE_NAME: Record<number, string> = { 11: msg('jack'), 12: msg('queen'), 13: msg('king'), 14: msg('ace') }
const rankText = (r: number) => (FACE[r] ? tm(FACE[r]) : String(r))
const cardName = (c: vt.Card) => t('{rank} of {suit}', { rank: FACE_NAME[c.r] ? tm(FACE_NAME[c.r]) : String(c.r), suit: tm(SUIT_NAME[c.s]) })
const sameCard = (a: vt.Card, b: vt.Card) => a.r === b.r && a.s === b.s

/** A playing card, face up: its rank in the corner and its suit in the middle; red for hearts and diamonds. */
function PlayingCard({ c }: { c: vt.Card }) {
  return <span className={`vt-card${c.s === 1 || c.s === 2 ? ' vt-red' : ''}`} aria-hidden="true"><b>{rankText(c.r)}</b><i>{SUITS[c.s]}</i></span>
}
const CardBack = () => <span className="vt-card vt-back" aria-hidden="true" />

function CardsGame({ saveKey, level, talk, setThinking, setOver, over, side }: Shared) {
  const [game, setGameState] = useState<vt.State>(() => loadGame(saveKey).cards ?? vt.deal(level))
  const [picked, setPicked] = useState<vt.Card[]>([])
  const [busy, setBusy] = useState(false)
  const botTurn = useBotTurn()
  const levelRef = useRef(level)
  useEffect(() => { levelRef.current = level }, [level])
  const keep = (next: vt.State) => { setGameState(next); saveGame(saveKey, { cards: next }) }
  const src = vt.source(game, 'you')
  const ranks = game.turn === 'you' && !game.winner ? vt.playable(game, 'you') : []
  const mustTake = game.turn === 'you' && !game.winner && !ranks.length && src !== 'down' && src !== null

  /** What the assistant says about what just happened, then whose turn it is. */
  const after = (next: vt.State) => {
    const h = next.last
    if (next.winner) { setOver(next.winner); talk(next.winner === 'you' ? 'youWin' : 'iWin'); return }
    if (h) {
      if (h.who === 'you') talk(h.kind === 'burn' ? 'youBurn' : h.kind === 'pickup' ? 'youPickUp' : h.kind === 'blindMiss' ? 'blindMiss' : h.kind === 'two' ? 'two' : 'cheer', h.kind === 'play' ? 0.1 : h.kind === 'two' ? 0.5 : 1)
      else talk(h.kind === 'burn' ? 'iBurn' : h.kind === 'pickup' || h.kind === 'blindMiss' ? 'iPickUp' : 'iTake', h.kind === 'play' || h.kind === 'two' ? 0 : 1)
    }
    if (next.turn === 'bot') bot(next)
  }
  const bot = (from: vt.State) => {
    setBusy(true); setThinking(true)
    botTurn.later(() => {
      const next = vt.botTurn(from, levelRef.current)
      setThinking(false); setBusy(false)
      keep(next)
      after(next)
    })
  }

  useEffect(() => {
    if (!game.last) talk('startCards')
    else if (!game.winner && game.turn === 'bot') bot(game)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const playPicked = (cards: vt.Card[]) => {
    const next = vt.play(game, 'you', cards)
    if (!next) return
    setPicked([]); keep(next); after(next)
  }
  const tapCard = (c: vt.Card, from: vt.Source) => {
    if (busy || over || game.turn !== 'you' || from !== src) return
    if (from === 'down') {
      const i = game.you.down.findIndex(x => sameCard(x, c))
      const next = vt.playBlind(game, 'you', i)
      if (next) { setPicked([]); keep(next); after(next) }
      return
    }
    if (!vt.fits(c.r, game.pile)) return
    if (picked.some(x => sameCard(x, c))) return playPicked(picked) // a second tap plays them
    setPicked(game.you[from].filter(x => x.r === c.r))
  }
  const take = () => {
    const next = vt.pickUp(game, 'you')
    if (next) { setPicked([]); keep(next); after(next) }
  }
  const restart = () => {
    botTurn.cancel(); setBusy(false); setThinking(false)
    const next = vt.deal(levelRef.current)
    setPicked([]); setOver(null); keep(next)
    talk('startCards')
  }

  const hand = [...game.you.hand].sort((a, b) => a.r - b.r || a.s - b.s)
  const top = game.pile[game.pile.length - 1]
  const mine = (c: vt.Card, from: vt.Source) => {
    const live = from === src && game.turn === 'you' && !game.winner && !busy
    const can = live && (from === 'down' || vt.fits(c.r, game.pile))
    const label = from === 'down' ? t('A face-down card') : cardName(c)
    return (
      <button key={`${from}${c.r}${c.s}`} type="button" className={`vt-slot${can ? ' vt-can' : ''}${picked.some(x => sameCard(x, c)) ? ' vt-picked' : ''}`} aria-label={label} aria-disabled={!can} onClick={() => tapCard(c, from)}>
        {from === 'down' ? <CardBack /> : <PlayingCard c={c} />}
      </button>
    )
  }
  return (
    <>
      <div className="vt-table">
        <div className="vt-row" aria-label={t('The assistant’s cards')}>
          <span className="vt-count"><CardBack /> <span>{tn(game.bot.hand.length, '{n} card in hand', '{n} cards in hand')}</span></span>
          <span className="vt-stacks">
            {[0, 1, 2].map(i => (
              <span key={i} className="vt-stack">
                {game.bot.down[i] && <CardBack />}
                {game.bot.up[i] && <PlayingCard c={game.bot.up[i]} />}
              </span>
            ))}
          </span>
        </div>
        <div className="vt-row vt-middle">
          <span className="vt-count" aria-label={tn(game.deck.length, '{n} card left in the deck', '{n} cards left in the deck')}>{game.deck.length ? <CardBack /> : <span className="vt-card vt-empty" />}<span>{game.deck.length}</span></span>
          <span className={`vt-pile${game.last?.kind === 'burn' ? ' vt-burned' : ''}`} role="status" aria-label={top ? t('Pile: {card}', { card: cardName(top) }) : t('The pile is empty')}>
            {game.pile.length > 1 && <PlayingCard c={game.pile[game.pile.length - 2]} />}
            {top ? <PlayingCard c={top} /> : <span className="vt-card vt-empty">{game.last?.kind === 'burn' ? '🔄' : ''}</span>}
            <span className="vt-pile-n">{game.pile.length}</span>
          </span>
          <span className="vt-turn">{game.winner ? '' : game.turn === 'you' ? t('Your turn') : t('My turn')}</span>
        </div>
        <div className="vt-row" aria-label={t('Your cards on the table')}>
          <span className="vt-stacks">
            {[0, 1, 2].map(i => (
              <span key={i} className="vt-stack">
                {game.you.down[i] && (src === 'down' ? mine(game.you.down[i], 'down') : <CardBack />)}
                {game.you.up[i] && mine(game.you.up[i], 'up')}
              </span>
            ))}
          </span>
        </div>
        <div className="vt-hand" aria-label={t('Your hand')}>{hand.map(c => mine(c, 'hand'))}</div>
        <div className="vt-actions">
          {picked.length > 0 && <button type="button" className="btn btn-primary" onClick={() => playPicked(picked)}>{tn(picked.length, 'Play {n} card', 'Play {n} cards')}</button>}
          {mustTake && <button type="button" className="btn btn-primary vt-take" onClick={take}>✋ {t('Take the pile')}</button>}
          {src === 'down' && game.turn === 'you' && !game.winner && <span className="vt-hint">{t('Pick a face-down card and turn it over.')}</span>}
        </div>
      </div>
      {side(<button type="button" className="btn btn-secondary" onClick={restart}>✨ {t('New game')}</button>, null, !game.last)}
    </>
  )
}
