// Games on the wall (Activities → Games): chess, checkers, vändtia and tic-tac-toe, against the voice assistant
// or each other on the same screen. Everything runs here: chess.js for chess's rules, checkers.ts
// vandtia.ts and tictactoe.ts for the others, a small bot for each (chessBot.ts and those), and
// short spoken lines from gameTalk.ts. Nothing goes to the server but the assistant's voice for a
// line, so a game costs nothing per move. Each line-up's game is kept on this device (gameSeats.ts),
// so they can leave and carry on later, also after a reload.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Chess, type Move as ChessMove, type Square, type PieceSymbol } from 'chess.js'
import { useApp } from './AppContext.tsx'
import { api } from './api.ts'
import { Panda } from './Panda.tsx'
import { Face } from './Face.tsx'
import { Segmented } from './a11y.tsx'
import { Choose } from './PickField.tsx'
import { Confetti } from './Confetti.tsx'
import { intlLocale, lang, msg, t, tm, tn } from './i18n.ts'
import { ELO_STEPS, VALUE } from './chessBot.ts'
import { thinkAside } from './botAside.ts'
import * as ck from './checkers.ts'
import * as vt from './vandtia.ts'
import * as ttt from './tictactoe.ts'
import * as oth from './othello.ts'
import { BOT, GUEST, seatsFor, seatsKey, type GameKind as Game } from './gameSeats.ts'
import { line, say, hush, prepareLines, type TalkEvent } from './gameTalk.ts'
import { readGameLink } from './gameLink.ts'
import { hashPath } from './hashQuery.ts'
import type { Member } from './types.ts'

type Level = 'easy' | 'medium' | 'hard'
/** The winning seat, a draw, or still playing. */
type Over = number | 'draw' | null
/** Someone at the table: a family member, a guest (nobody picked) or the assistant. */
type Player = { key: string; name: string; bot: boolean; member: Member | null }
const LEVELS: { key: Level; label: string }[] = [{ key: 'easy', label: msg('Easy') }, { key: 'medium', label: msg('Medium') }, { key: 'hard', label: msg('Hard') }]
const SPEECH_LANG: Record<string, string> = { sv: 'sv-SE', en: 'en-US', de: 'de-DE', fr: 'fr-FR', es: 'es-ES' }
const BOT_PAUSE = 500 // ms before the bot moves, so everyone sees the last move land first

const KEY = 'kinwall.games' // this device: who plays, sound, each line-up's level, clock and game in progress
/** A chess clock: the minutes each side started with, and what's left of each side's time (a moves first), in ms. */
export type Clock = { minutes: number; a: number; b: number }
/** A line-up's game, kept until they start another: chess as PGN, checkers as the boards so far, vändtia whole. */
/** Tic-tac-toe: the grid, and who started it (they take turns starting). */
type TttGame = { grid: ttt.Grid; first: 0 | 1 }
/** Othello: the board, whose move it is (null once over), and the last square played. */
type OthGame = { board: oth.Board; turn: oth.Seat | null; last: number | null }
type SavedGame = { pgn?: string; boards?: ck.Board[]; cards?: vt.State; ttt?: TttGame; oth?: OthGame; clock?: Clock | null; over?: Over }
type Saved = { player?: string | null; players?: string[]; withBot?: boolean; muted?: boolean; levels?: Record<string, Level>; elo?: Record<string, number>; clocks?: Record<string, number>; games?: Record<string, SavedGame> }
const load = (): Saved => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Saved } catch { return {} } }
const store = (patch: Partial<Saved>) => { try { localStorage.setItem(KEY, JSON.stringify({ ...load(), ...patch })) } catch { /* storage blocked */ } }
const loadGame = (key: string): SavedGame => load().games?.[key] ?? {}
const saveGame = (key: string, patch: Partial<SavedGame>) => store({ games: { ...load().games, [key]: { ...loadGame(key), ...patch } } })
/** Whether this line-up has a game of this kind to carry on with: started and not over. */
const inProgress = (key: string) => { const g = loadGame(key); return (g.over ?? null) === null && (!!g.pgn?.trim() || (g.boards?.length ?? 0) > 1 || !!g.cards?.last || !!g.ttt?.grid.some(c => c !== null) || (g.oth?.last ?? null) !== null) }

/** The bot's level to start at in checkers and vändtia: the last one picked, else easy checkers and medium vändtia. */
const levelFor = (key: string, game: Game): Level => load().levels?.[key] ?? (game === 'cards' ? 'medium' : 'easy')
/** Chess strength as a rough rating (Elo); 1000 to start, a beginner who plays now and then. */
const eloFor = (key: string): number => load().elo?.[key] ?? 1000
const ELO_HINT: Record<number, string> = { 400: msg('Just learned the moves'), 600: msg('Knows the moves'), 800: msg('Beginner'), 1000: msg('Plays now and then'), 1200: msg('Plays often'), 1400: msg('Club player'), 1600: msg('Strong'), 1800: msg('Very strong') }
const CLOCKS = [0, 3, 5, 10] // minutes each; 0 = no clock
const newClock = (minutes: number): Clock | null => (minutes ? { minutes, a: minutes * 60_000, b: minutes * 60_000 } : null)
const MAX_PEOPLE = 4

type Talk = (event: TalkEvent, chance?: number, name?: string, other?: string) => void
type Shared = { saveKey: string; players: Player[]; level: Level; elo: number; clockMinutes: number; talk: Talk; setThinking: (v: boolean) => void; setOver: (v: Over) => void; over: Over; side: (actions: ReactNode, clock: Clock | null, fresh: boolean) => ReactNode }

/** Names in a list, in the family's language ("Maya, Leo and Konrad"). */
const listOf = (names: string[]) => new Intl.ListFormat(intlLocale(), { type: 'conjunction' }).format(names)

export default function Games() {
  const { members } = useApp()
  const [game, setGame] = useState<Game | null>(null)
  const [picked, setPicked] = useState<string[]>(() => { const s = load(); return s.players ?? (s.player ? [s.player] : []) })
  const [withBot, setWithBot] = useState(() => load().withBot ?? true)
  const [muted, setMuted] = useState(() => !!load().muted)
  const [bot, setBot] = useState({ name: '', speech: false })
  useEffect(() => { api.getAssistant().then(s => setBot({ name: s.name, speech: !!s.speech })).catch(() => {}) }, [])
  useEffect(() => () => hush(), [])
  // Kids first: they play the most.
  const people = useMemo(() => [...members].sort((a, b) => Number(!!a.grownUp) - Number(!!b.grownUp) || a.sort - b.sort), [members])
  const choose = (next: string[], bot = withBot) => { setPicked(next); setWithBot(bot); store({ players: next, player: next[0] ?? null, withBot: bot }) }
  // Against the assistant one face is picked at a time; against each other a tap adds them (in
  // that order: the first moves first) or takes them out again.
  const togglePerson = (id: string) => withBot
    ? choose(picked[0] === id && picked.length === 1 ? [] : [id])
    : choose(picked.includes(id) ? picked.filter(p => p !== id) : picked.length < MAX_PEOPLE ? [...picked, id] : picked)
  const pickMode = (bot: boolean) => choose(bot ? picked.slice(0, 1) : picked, bot)
  const toggleMute = () => { const next = !muted; setMuted(next); store({ muted: next }); if (next) hush() }
  // The voice assistant opens a game for whoever asked (gameLink.ts); without a player, they pick themselves.
  useEffect(() => {
    const take = () => {
      const link = readGameLink(location.hash)
      if (!link) return
      history.replaceState(history.state, '', hashPath(location.hash))
      if (!link.memberId) { setGame(null); return }
      const next = [link.memberId]
      setPicked(next); setWithBot(true); store({ players: next, player: link.memberId, withBot: true })
      setGame(link.game)
    }
    take()
    window.addEventListener('hashchange', take)
    return () => window.removeEventListener('hashchange', take)
  }, [])

  const botName = bot.name || t('The assistant')
  const playerOf = (key: string): Player => {
    if (key === BOT) return { key, name: botName, bot: true, member: null }
    const m = people.find(p => p.id === key) ?? null
    return { key, name: m?.name ?? t('buddy'), bot: false, member: m }
  }
  const lineUp = (g: Game) => { const here = picked.filter(id => people.some(p => p.id === id)); return seatsFor(g, withBot ? here.slice(0, 1) : here, withBot) }
  /** Who plays whom, said plainly on the game's card. */
  const matchup = (g: Game) => {
    const named = lineUp(g).map(playerOf).map(p => (p.key === GUEST ? t('You') : p.name))
    return g === 'cards' ? listOf(named) : t('{a} against {b}', { a: named[0], b: named[1] })
  }

  if (!game) {
    const going = (g: Game) => inProgress(seatsKey(g, lineUp(g)))
    const chosen = picked.filter(id => people.some(p => p.id === id))
    const ready = withBot || chosen.length >= 2
    const card = (g: Game, title: string, art: ReactNode) => (
      <button type="button" className="games-pick-card" disabled={!ready} onClick={() => setGame(g)}>
        <span className="games-pick-art" aria-hidden="true">{art}</span>
        <span className="games-pick-title">{title}</span>
        <span className="games-pick-who">{matchup(g)}</span>
        {going(g) && <span className="games-continue">▶ {t('Carry on with your game')}</span>}
      </button>
    )
    return (
      <div className="games scroll-y">
        <h2 className="games-heading">{t('How do you want to play?')}</h2>
        <div className="games-mode" role="group" aria-label={t('How do you want to play?')}>
          <button type="button" className="games-mode-btn" aria-pressed={withBot} onClick={() => pickMode(true)}>
            <Panda size={44} /><span>{t('Against {name}', { name: botName })}</span>
          </button>
          <button type="button" className="games-mode-btn" aria-pressed={!withBot} onClick={() => pickMode(false)}>
            <span className="games-mode-icon" aria-hidden="true">👥</span><span>{t('Against each other')}</span>
          </button>
        </div>
        <h2 className="games-heading">{t('Who is playing?')}</h2>
        <div className="games-players" role="group" aria-label={t('Who is playing?')}>
          {people.map(m => {
            const at = picked.indexOf(m.id)
            return (
              <button key={m.id} type="button" className="games-player" aria-pressed={at >= 0} onClick={() => togglePerson(m.id)}>
                <Face m={m} className="member-avatar" />
                <span>{m.name}</span>
                {at >= 0 && picked.length > 1 && <span className="games-player-n" aria-hidden="true">{at + 1}</span>}
              </button>
            )
          })}
        </div>
        <p className="field-hint games-hint">{withBot
          ? t('Tap who plays against {name}.', { name: botName })
          : chosen.length < 2 ? t('Tap two people. Vändtia takes up to four.') : t('The first one tapped starts. Vändtia takes up to four.')}</p>
        <div className="games-pick">
          {card('chess', t('Chess'), <><span className="chess-piece chess-w">{GLYPH.n}</span><span className="chess-piece chess-b">{GLYPH.q}</span></>)}
          {card('checkers', t('Checkers'), <><span className="ck-piece ck-p" /><span className="ck-piece ck-k ck-king">♛</span></>)}
          {card('cards', t('Vändtia'), <><PlayingCard c={{ r: 10, s: 1 }} /><PlayingCard c={{ r: 2, s: 0 }} /></>)}
          {card('othello', t('Othello'), <><span className="oth-disc oth-0" /><span className="oth-disc oth-1" /></>)}
          {card('ttt', t('Tic-tac-toe'), <><span className="ttt-mark ttt-x">✕</span><span className="ttt-mark ttt-o">◯</span></>)}
        </div>
      </div>
    )
  }
  const seats = lineUp(game)
  return <Match key={seatsKey(game, seats)} game={game} players={seats.map(playerOf)} bot={bot} muted={muted} onMute={toggleMute} onBack={() => { hush(); setGame(null) }} />
}

function Match({ game, players, bot, muted, onMute, onBack }: { game: Game; players: Player[]; bot: { name: string; speech: boolean }; muted: boolean; onMute: () => void; onBack: () => void }) {
  const saveKey = seatsKey(game, players.map(p => p.key))
  const hasBot = players.some(p => p.bot)
  const [level, setLevel] = useState<Level>(() => levelFor(saveKey, game))
  const [elo, setElo] = useState(() => eloFor(saveKey))
  const [clockMinutes, setClockMinutes] = useState(() => load().clocks?.[saveKey] ?? 0)
  const [bubble, setBubble] = useState('')
  const [thinking, setThinking] = useState(false)
  const [talking, setTalking] = useState(false)
  const [over, setOverState] = useState<Over>(() => loadGame(saveKey).over ?? null)
  const firstHuman = players.find(p => !p.bot)?.name ?? t('buddy')
  const mutedRef = useRef(muted)
  useEffect(() => { mutedRef.current = muted }, [muted])
  // The match's lines in the assistant's voice, fetched ahead so each comes at once (gameTalk.ts).
  const humanNames = players.filter(p => !p.bot).map(p => p.name).join('\n')
  useEffect(() => (bot.speech && !muted ? prepareLines(game, humanNames.split('\n'), !hasBot) : undefined), [game, humanNames, hasBot, bot.speech, muted])
  const setOver = (o: Over) => { setOverState(o); saveGame(saveKey, { over: o }) }

  const talk: Talk = (event, chance = 1, name = firstHuman, other = '') => {
    if (Math.random() > chance) return
    const text = line(event, name, other)
    setBubble(text)
    if (mutedRef.current) return
    setTalking(true)
    void say(text, SPEECH_LANG[lang()] ?? 'en-US', bot.speech, true).finally(() => setTalking(false))
  }
  const pickLevel = (l: Level) => { setLevel(l); store({ levels: { ...load().levels, [saveKey]: l } }) }
  const pickElo = (e: number) => { setElo(e); store({ elo: { ...load().elo, [saveKey]: e } }) }
  const pickClock = (m: number) => { setClockMinutes(m); store({ clocks: { ...load().clocks, [saveKey]: m } }) }
  const winner = typeof over === 'number' ? players[over] : null

  const side = (actions: ReactNode, clock: Clock | null, fresh: boolean) => (
    <aside className="games-side">
      <div className="games-bot">
        <Panda mood={thinking ? 'thinking' : talking ? 'speaking' : 'ready'} size={88} />
        <p className="games-bubble" role="status" aria-live="polite">
          {bot.name && <strong>{bot.name}</strong>}
          <span>{bubble || (thinking ? t('Let me think…') : ' ')}</span>
        </p>
      </div>
      {over !== null && (
        <p className="games-over">
          {over === 'draw' ? `🤝 ${t('A draw')}` : winner?.bot ? `🐼 ${t('I won this time')}` : `🏆 ${t('{name} won!', { name: winner?.key === GUEST ? t('You') : winner?.name ?? '' })}`}
          {winner && !winner.bot && <Confetti />}
        </p>
      )}
      {hasBot && (game === 'chess'
        ? <Choose label={t('How strong I play (rating)')} value={elo} onChange={pickElo} options={ELO_STEPS.map(e => ({ value: e, label: t('About {n}', { n: e }), detail: tm(ELO_HINT[e]) }))} />
        : <Segmented label={t('How hard')} value={level} onChange={pickLevel} options={LEVELS.map(l => ({ key: l.key, label: tm(l.label) }))} />)}
      {(game === 'chess' || game === 'checkers') && <div>
        <Choose label={t('Speed game')} value={clockMinutes} onChange={pickClock}
          options={CLOCKS.map(m => ({ value: m, label: m ? t('{n} minutes each', { n: m }) : t('No clock'), emoji: m ? '⏱️' : '♾️' }))} />
        {!fresh && (clock?.minutes ?? 0) !== clockMinutes && <p className="field-hint">{t('From the next new game.')}</p>}
      </div>}
      <div className="games-buttons">
        {actions}
        <button type="button" className="btn btn-secondary" aria-pressed={!muted} onClick={onMute}>{muted ? `🔇 ${t('Sound off')}` : `🔊 ${t('Sound on')}`}</button>
        <button type="button" className="btn btn-secondary" onClick={onBack}>👥 {t('Change players')}</button>
        <button type="button" className="btn btn-primary games-leave" onClick={onBack}>⏸️ {t('Pause and leave')}</button>
      </div>
    </aside>
  )
  const shared: Shared = { saveKey, players, level, elo, clockMinutes, talk, setThinking, setOver, over, side }
  return <div className="games-match">{game === 'chess' ? <ChessGame {...shared} /> : game === 'checkers' ? <CheckersGame {...shared} /> : game === 'ttt' ? <TttGame {...shared} /> : game === 'othello' ? <OthelloGame {...shared} /> : <CardsGame {...shared} />}</div>
}

/** Runs the bot's turn a moment after the last move, unless the game changed meanwhile. `fn` gets
 *  `current()`: still this turn, for a move worked out in a worker (botAside.ts) that comes back
 *  after an undo, a new game or leaving. */
function useBotTurn() {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const turn = useRef(0)
  useEffect(() => () => { clearTimeout(timer.current); turn.current++ }, [])
  return {
    later(fn: (current: () => boolean) => void) {
      clearTimeout(timer.current)
      const mine = ++turn.current
      timer.current = setTimeout(() => fn(() => mine === turn.current), BOT_PAUSE)
    },
    cancel() { clearTimeout(timer.current); turn.current++ },
  }
}

/** A speed game's clock: the side to move loses time while this game is on screen (never while
 * it's paused, left, or the screen is hidden); `onFlag` runs once when a side's time is up. Kept with
 * the line-up's game, so it carries on where it stopped. */
function useClock(saveKey: string, turn: 'a' | 'b' | null, onFlag: (side: 'a' | 'b') => void) {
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
        if (left === 0) setTimeout(() => flag.current(turn))
        return { ...c, [turn]: left }
      })
    }, 250)
    return () => clearInterval(tick)
  }, [turn, clock !== null && clock[turn ?? 'a'] > 0]) // eslint-disable-line react-hooks/exhaustive-deps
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

/** Who sits on that side of the board: their face (the panda for the assistant) and name. */
function Nameplate({ p, active }: { p: Player; active: boolean }) {
  return (
    <span className={`games-plate${active ? ' games-plate-on' : ''}`}>
      {p.bot ? <Panda size={28} /> : p.member ? <Face m={p.member} className="member-avatar-sm" /> : null}
      <span>{p.key === GUEST ? t('You') : p.name}</span>
    </span>
  )
}

/** What to say after a chess or checkers move by `mover` against `opponent`: the bot has its own
 * lines; against the bot it cheers the person; between people it cheers whoever moved. */
function duelTalk(talk: Talk, mover: Player, opponent: Player, what: 'take' | 'bigTake' | 'check' | 'crowned' | 'quiet', moves: number) {
  if (mover.bot) {
    if (what === 'check') talk('iCheck')
    else if (what === 'crowned') talk('iCrowned')
    else if (what === 'take' || what === 'bigTake') talk('iTake', 0.6)
    return
  }
  if (!opponent.bot) {
    if (what === 'check') talk('duelCheck', 1, mover.name, opponent.name)
    else if (what === 'take' || what === 'bigTake') talk('duelTake', what === 'bigTake' ? 1 : 0.4, mover.name, opponent.name)
    else if (what === 'crowned') talk('crowned', 1, mover.name)
    return
  }
  if (what === 'check') talk('check', 1, mover.name)
  else if (what === 'crowned') talk('crowned', 1, mover.name)
  else if (what === 'bigTake') talk('bigTake', 1, mover.name)
  else if (what === 'take') talk('niceTake', 0.6, mover.name)
  else if (moves > 6) talk('cheer', 0.12, mover.name)
}
/** What to say when a two-player game ends: `won` is the winning seat (or a draw), `onTime` when a clock ran out. */
function endTalk(talk: Talk, players: Player[], won: number | 'draw', onTime = false) {
  if (won === 'draw') return talk('draw')
  const w = players[won], l = players[1 - won]
  if (w.bot) return talk(onTime ? 'timeYou' : 'iWin', 1, l.name)
  if (l.bot) return talk(onTime ? 'timeMe' : 'youWin', 1, w.name)
  talk(onTime ? 'duelTime' : 'duelWin', 1, w.name, l.name)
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
/** The winning seat (white is seat 0), a draw, or null while playing. */
function chessOver(g: Chess): Over {
  if (g.isCheckmate()) return g.turn() === 'w' ? 1 : 0
  return g.isDraw() || g.isStalemate() ? 'draw' : null
}
const seatOfColor = (c: 'w' | 'b') => (c === 'w' ? 0 : 1)

function ChessGame({ saveKey, players, elo, clockMinutes, talk, setThinking, setOver, over, side }: Shared) {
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
  const duel = !players.some(p => p.bot)
  const isBot = (c: 'w' | 'b') => players[seatOfColor(c)].bot

  const keep = (next: Chess) => { const p = next.pgn(); setPgn(p); saveGame(saveKey, { pgn: p }) }
  const fresh = !history.length
  const overRef = useRef(over)
  useEffect(() => { overRef.current = over }, [over])
  const { clock, reset } = useClock(saveKey, over !== null || fresh ? null : g.turn() === 'w' ? 'a' : 'b', flagged => {
    const won = flagged === 'a' ? 1 : 0
    overRef.current = won
    botTurn.cancel(); setBusy(false); setThinking(false); setPicked(null)
    setOver(won)
    endTalk(talk, players, won, true)
  })
  // A new clock choice starts at once while nobody has moved yet.
  useEffect(() => { if (fresh && (clock?.minutes ?? 0) !== clockMinutes) reset(clockMinutes) }, [clockMinutes, fresh]) // eslint-disable-line react-hooks/exhaustive-deps

  /** After any move: the end, or a word about it, then the bot's turn if it's next. */
  const after = (next: Chess, m: ChessMove) => {
    keep(next)
    const o = chessOver(next)
    setOver(o)
    if (o !== null) return endTalk(talk, players, o)
    const mover = players[seatOfColor(m.color)], opponent = players[1 - seatOfColor(m.color)]
    duelTalk(talk, mover, opponent, next.inCheck() ? 'check' : m.captured ? (VALUE[m.captured] >= 500 ? 'bigTake' : 'take') : 'quiet', next.history().length)
    if (isBot(next.turn())) botMoves(next)
  }
  const botMoves = (from: Chess) => {
    setBusy(true); setThinking(true)
    botTurn.later(current => {
      if (overRef.current !== null) return
      void thinkAside({ game: 'chess', fen: from.fen(), elo: eloRef.current }).then(m => {
        if (!current() || overRef.current !== null) return
        setThinking(false); setBusy(false)
        if (!m) return
        const next = chessFrom(from.pgn())
        after(next, next.move(m))
      })
    })
  }

  // On opening: greet, or carry on (the bot's turn if a reload came in the middle of it).
  useEffect(() => {
    if (chessOver(g) !== null) setOver(chessOver(g))
    if (fresh) talk(duel ? 'duelChess' : 'startChess', 1, players[0].name, players[1].name)
    else if (over === null && isBot(g.turn())) botMoves(g)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const tap = (sq: Square) => {
    if (busy || over !== null || isBot(g.turn())) return
    const move = targets.find(m => m.to === sq)
    if (move) {
      const next = chessFrom(pgn)
      const done = next.move({ from: move.from, to: move.to, promotion: 'q' })
      setPicked(null)
      after(next, done)
      return
    }
    setPicked(g.get(sq)?.color === g.turn() && sq !== picked ? sq : null)
  }

  const undo = () => {
    botTurn.cancel(); setBusy(false); setThinking(false)
    if (!history.length) return
    const next = chessFrom(pgn)
    next.undo()
    if (isBot(next.turn()) && next.history().length) next.undo() // back to before the person's own move
    setPicked(null); setOver(null); keep(next)
    talk('undo', 1, players[seatOfColor(next.turn())].name)
    if (isBot(next.turn())) botMoves(next)
  }
  const restart = () => {
    botTurn.cancel(); setBusy(false); setThinking(false)
    setPicked(null); setOver(null); keep(new Chess()); reset(clockMinutes)
    talk(duel ? 'duelChess' : 'startChess', 1, players[0].name, players[1].name)
  }

  const rows = g.board()
  const kingInCheck = g.inCheck() ? g.findPiece({ type: 'k', color: g.turn() })[0] : null
  const taken = (by: 'w' | 'b') => history.filter(m => m.color === by && m.captured).map(m => m.captured!).sort((a, b) => VALUE[b] - VALUE[a])
  const playing = over === null && !fresh
  return (
    <>
      <div className="games-board-wrap">
        <div className="games-row">
          <div className="games-taken" aria-label={t('Pieces {name} has taken', { name: players[1].name })}>{taken('b').map((p, i) => <span key={i} className="chess-piece chess-w">{GLYPH[p]}</span>)}</div>
          <Nameplate p={players[1]} active={over === null && g.turn() === 'b'} />
          {clock && <ClockFace ms={clock.b} running={playing && g.turn() === 'b'} who={players[1].name} />}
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
          <div className="games-taken" aria-label={t('Pieces {name} has taken', { name: players[0].name })}>{taken('w').map((p, i) => <span key={i} className="chess-piece chess-b">{GLYPH[p]}</span>)}</div>
          <Nameplate p={players[0]} active={over === null && g.turn() === 'w'} />
          {clock && <ClockFace ms={clock.a} running={playing && g.turn() === 'w'} who={players[0].name} />}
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

const seatOfSide = (s: ck.Side) => (s === 'p' ? 0 : 1)

function CheckersGame({ saveKey, players, level, clockMinutes, talk, setThinking, setOver, over, side }: Shared) {
  const [boards, setBoards] = useState<ck.Board[]>(() => { const b = loadGame(saveKey).boards; return b?.length ? b : [ck.startBoard()] })
  const [picked, setPicked] = useState<number | null>(null)
  const [lastMove, setLastMove] = useState<ck.Move | null>(null)
  const [busy, setBusy] = useState(false)
  const botTurn = useBotTurn()
  const levelRef = useRef(level)
  useEffect(() => { levelRef.current = level }, [level])
  const duel = !players.some(p => p.bot)
  const board = boards[boards.length - 1]
  // Red ('p', seat 0) moves when the stack is odd (start, then red, black, red…).
  const toMove: ck.Side = boards.length % 2 === 1 ? 'p' : 'k'
  const botToMove = players[seatOfSide(toMove)].bot
  const moves = useMemo(() => (botToMove ? [] : ck.legalMoves(board, toMove)), [board, toMove, botToMove])
  const movable = new Set(moves.map(m => m.from))
  const targets = picked === null ? [] : moves.filter(m => m.from === picked)
  const mustTake = moves.some(m => m.taken.length)

  const keep = (next: ck.Board[]) => { setBoards(next); saveGame(saveKey, { boards: next }) }
  const fresh = boards.length === 1
  const overRef = useRef(over)
  useEffect(() => { overRef.current = over }, [over])
  const { clock, reset } = useClock(saveKey, over !== null || fresh ? null : toMove === 'p' ? 'a' : 'b', flagged => {
    const won = flagged === 'a' ? 1 : 0
    overRef.current = won
    botTurn.cancel(); setBusy(false); setThinking(false); setPicked(null)
    setOver(won)
    endTalk(talk, players, won, true)
  })
  useEffect(() => { if (fresh && (clock?.minutes ?? 0) !== clockMinutes) reset(clockMinutes) }, [clockMinutes, fresh]) // eslint-disable-line react-hooks/exhaustive-deps

  /** After any move by `side`: the end, or a word about it, then the bot's turn if it's next. */
  const after = (stack: ck.Board[], m: ck.Move, side: ck.Side) => {
    keep(stack); setLastMove(m); setPicked(null)
    const now = stack[stack.length - 1]
    if (ck.winner(now, ck.other(side)) === side) { const won = seatOfSide(side); setOver(won); endTalk(talk, players, won); return }
    duelTalk(talk, players[seatOfSide(side)], players[1 - seatOfSide(side)], m.crowned ? 'crowned' : m.taken.length > 1 ? 'bigTake' : m.taken.length ? 'take' : 'quiet', stack.length)
    if (players[seatOfSide(ck.other(side))].bot) botMoves(stack)
  }
  const botMoves = (stack: ck.Board[]) => {
    setBusy(true); setThinking(true)
    botTurn.later(current => {
      if (overRef.current !== null) return
      const now = stack[stack.length - 1]
      void thinkAside({ game: 'checkers', board: now, level: levelRef.current }).then(m => {
        if (!current() || overRef.current !== null) return
        setThinking(false); setBusy(false)
        if (!m) { setOver(0); endTalk(talk, players, 0); return }
        after([...stack, ck.play(now, m)], m, 'k')
      })
    })
  }

  useEffect(() => {
    if (fresh) talk(duel ? 'duelCheckers' : 'startCheckers', 1, players[0].name, players[1].name)
    else if (over !== null) return
    else if (botToMove) botMoves(boards)
    else if (ck.winner(board, toMove) === ck.other(toMove)) setOver(seatOfSide(ck.other(toMove)))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // A child who hasn't moved yet gets a reminder of how, once.
  useEffect(() => {
    if (boards.length > 2 || botToMove || over !== null) return
    const nudge = setTimeout(() => talk('yourTurnHelp', 1, players[seatOfSide(toMove)].name), 25_000)
    return () => clearTimeout(nudge)
  }, [boards.length, botToMove, over]) // eslint-disable-line react-hooks/exhaustive-deps

  const tap = (i: number) => {
    if (busy || over !== null || botToMove) return
    const move = targets.find(m => ck.target(m) === i)
    if (move) return after([...boards, ck.play(board, move)], move, toMove)
    setPicked(movable.has(i) && i !== picked ? i : null)
  }
  const sideAt = (n: number): ck.Side => (n % 2 === 1 ? 'p' : 'k') // who moves with n boards in the stack
  const undo = () => {
    botTurn.cancel(); setBusy(false); setThinking(false)
    if (boards.length < 2) return
    let back = boards.slice(0, -1)
    // Back to before the person's own move when the bot answered it.
    if (back.length > 1 && players[seatOfSide(sideAt(back.length))].bot) back = back.slice(0, -1)
    keep(back); setPicked(null); setLastMove(null); setOver(null)
    talk('undo', 1, players[seatOfSide(sideAt(back.length))].name)
    if (players[seatOfSide(sideAt(back.length))].bot) botMoves(back)
  }
  const restart = () => {
    botTurn.cancel(); setBusy(false); setThinking(false)
    keep([ck.startBoard()]); setPicked(null); setLastMove(null); setOver(null); reset(clockMinutes)
    talk(duel ? 'duelCheckers' : 'startCheckers', 1, players[0].name, players[1].name)
  }

  const n = ck.count(board)
  const trail = new Set(lastMove ? [lastMove.from, ...lastMove.path] : [])
  const playing = over === null && !fresh
  return (
    <>
      <div className="games-board-wrap">
        <div className="games-row">
          <div className="games-score" aria-hidden="true"><span className="ck-piece ck-k ck-mini" /> {n.k}</div>
          <Nameplate p={players[1]} active={over === null && toMove === 'k'} />
          {clock && <ClockFace ms={clock.b} running={playing && toMove === 'k'} who={players[1].name} />}
        </div>
        <div className="games-board ck-board" role="grid" aria-label={t('Checkers board')}>
          {board.map((p, i) => {
            const dark = ck.isDark(i)
            const target = targets.some(m => ck.target(m) === i)
            const cls = ['games-sq', dark ? 'games-dark' : 'games-light', picked === i && 'games-picked', trail.has(i) && 'games-last', target && 'games-target', picked === null && movable.has(i) && 'games-movable', mustTake && movable.has(i) && 'games-must'].filter(Boolean).join(' ')
            const owner = p ? players[seatOfSide(p.side)].name : ''
            const label = p ? (p.king ? t('{name}’s king', { name: owner }) : t('{name}’s piece', { name: owner })) : target ? t('Move here') : ''
            return dark
              ? <button key={i} type="button" className={cls} aria-label={label || t('Empty')} onClick={() => tap(i)}>{p && <span className={`ck-piece ck-${p.side}${p.king ? ' ck-king' : ''}`}>{p.king ? '♛' : ''}</span>}</button>
              : <span key={i} className={cls} aria-hidden="true" />
          })}
        </div>
        <div className="games-row">
          <div className="games-score" aria-hidden="true"><span className="ck-piece ck-p ck-mini" /> {n.p}</div>
          <Nameplate p={players[0]} active={over === null && toMove === 'p'} />
          {clock && <ClockFace ms={clock.a} running={playing && toMove === 'p'} who={players[0].name} />}
        </div>
      </div>
      {side(<>
        <button type="button" className="btn btn-secondary" onClick={undo} disabled={boards.length < 2 || !!clock}>↩ {t('Take back')}</button>
        <button type="button" className="btn btn-secondary" onClick={restart}>✨ {t('New game')}</button>
      </>, clock, fresh)}
    </>
  )
}

// ---------- Othello ----------

const othStart = (): OthGame => ({ board: oth.startBoard(), turn: 0, last: null })
const CORNERS = new Set([0, 7, 56, 63])

function OthelloGame({ saveKey, players, level, talk, setThinking, setOver, over, side }: Shared) {
  const [game, setGameState] = useState<OthGame>(() => loadGame(saveKey).oth ?? othStart())
  const [busy, setBusy] = useState(false)
  const botTurn = useBotTurn()
  const levelRef = useRef(level)
  useEffect(() => { levelRef.current = level }, [level])
  const duel = !players.some(p => p.bot)
  const botToMove = game.turn !== null && players[game.turn].bot
  const moves = useMemo(() => (game.turn === null || botToMove ? [] : oth.legalMoves(game.board, game.turn)), [game, botToMove])
  const fresh = game.last === null
  const keep = (next: OthGame) => { setGameState(next); saveGame(saveKey, { oth: next }) }
  const [black, white] = oth.count(game.board)

  /** After `who` played square `i`: the end, a word about it, a pass, then the bot if it's next. */
  const after = (board: oth.Board, i: number, who: oth.Seat) => {
    const turn = oth.nextTurn(board, who)
    const next: OthGame = { board, turn, last: i }
    keep(next)
    if (turn === null) { const r = oth.result(board); setOver(r); endTalk(talk, players, r); return }
    const foe = players[1 - who]
    if (turn === who) talk('pass', 1, foe.key === GUEST ? t('You') : foe.name, players[who].name)
    else if (CORNERS.has(i)) { if (players[who].bot) talk('iCorner', 0.8); else talk('corner', 0.8, players[who].name) }
    else if (!duel && !players[who].bot && board.filter(c => c !== null).length > 12) talk('cheer', 0.08, players[who].name)
    if (players[turn].bot) botMoves(next)
  }
  const botMoves = (from: OthGame) => {
    if (from.turn === null) return
    const me = from.turn
    setBusy(true); setThinking(true)
    botTurn.later(current => {
      void thinkAside({ game: 'othello', board: from.board, me, level: levelRef.current }).then(i => {
        if (!current()) return
        setThinking(false); setBusy(false)
        const board = i >= 0 ? oth.play(from.board, i, me) : null
        if (board) after(board, i, me)
      })
    })
  }
  const hello = () => talk(duel ? 'duelOthello' : 'startOthello', 1, players[duel ? 0 : players.findIndex(p => !p.bot)].name, players[1].name)

  useEffect(() => {
    if (fresh) hello()
    if (over === null && botToMove) botMoves(game)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const tap = (i: number) => {
    if (busy || over !== null || game.turn === null || botToMove) return
    const board = oth.play(game.board, i, game.turn)
    if (board) after(board, i, game.turn)
  }
  const restart = () => {
    botTurn.cancel(); setBusy(false); setThinking(false)
    const next = othStart()
    keep(next); setOver(null)
    hello()
    if (players[0].bot) botMoves(next)
  }

  return (
    <>
      <div className="games-board-wrap">
        <div className="games-row">
          <div className="games-score" aria-label={t('{name}: {n} discs', { name: players[1].name, n: white })}><span className="oth-disc oth-1 oth-mini" aria-hidden="true" /> {white}</div>
          <Nameplate p={players[1]} active={over === null && game.turn === 1} />
        </div>
        <div className="games-board oth-board" role="grid" aria-label={t('Othello board')}>
          {game.board.map((c, i) => {
            const can = moves.includes(i)
            const label = c === null ? (can ? t('Put a disc here') : t('Empty')) : t('{name}’s disc', { name: players[c].name })
            return (
              <button key={i} type="button" className={`games-sq oth-sq${game.last === i ? ' oth-last' : ''}${can ? ' oth-can' : ''}`} aria-label={label} onClick={() => tap(i)}>
                {c !== null && <span key={c} className={`oth-disc oth-${c}`} aria-hidden="true" />}
              </button>
            )
          })}
        </div>
        <div className="games-row">
          <Nameplate p={players[0]} active={over === null && game.turn === 0} />
          <div className="games-score" aria-label={t('{name}: {n} discs', { name: players[0].name, n: black })}><span className="oth-disc oth-0 oth-mini" aria-hidden="true" /> {black}</div>
        </div>
      </div>
      {side(<button type="button" className="btn btn-secondary" onClick={restart}>✨ {t('New game')}</button>, null, fresh)}
    </>
  )
}

// ---------- Tic-tac-toe ----------

const MARK = ['✕', '◯']

function TttGame({ saveKey, players, level, talk, setThinking, setOver, over, side }: Shared) {
  const [game, setGameState] = useState<TttGame>(() => loadGame(saveKey).ttt ?? { grid: ttt.empty(), first: 0 })
  const [busy, setBusy] = useState(false)
  const botTurn = useBotTurn()
  const levelRef = useRef(level)
  useEffect(() => { levelRef.current = level }, [level])
  const duel = !players.some(p => p.bot)
  const toMove = ttt.turn(game.grid, game.first)
  const botToMove = players[toMove].bot
  const winRow = ttt.winningLine(game.grid)
  const fresh = game.grid.every(c => c === null)
  const keep = (next: TttGame) => { setGameState(next); saveGame(saveKey, { ttt: next }) }

  const after = (next: TttGame, i: number, who: 0 | 1, before: ttt.Grid) => {
    keep(next)
    const r = ttt.result(next.grid)
    if (r !== null) { setOver(r); endTalk(talk, players, r); return }
    if (ttt.blocked(before, i, who)) {
      if (players[who].bot) talk('iBlock', 0.8)
      else if (players[1 - who].bot) talk('youBlock', 0.8, players[who].name)
    }
    if (players[1 - who].bot) botMoves(next)
  }
  const botMoves = (from: TttGame) => {
    setBusy(true); setThinking(true)
    botTurn.later(() => {
      const me = ttt.turn(from.grid, from.first)
      const i = ttt.botMove(from.grid, me, levelRef.current)
      setThinking(false); setBusy(false)
      after({ ...from, grid: ttt.play(from.grid, i, me)! }, i, me, from.grid)
    })
  }
  const hello = (first: 0 | 1) => talk(duel ? 'duelTtt' : 'startTtt', 1, players[duel ? first : players.findIndex(p => !p.bot)].name, players[duel ? 1 - first : 1].name)

  useEffect(() => {
    if (fresh) hello(game.first)
    if (over === null && botToMove) botMoves(game)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const tap = (i: number) => {
    if (busy || over !== null || botToMove) return
    const grid = ttt.play(game.grid, i, toMove)
    if (grid) after({ ...game, grid }, i, toMove, game.grid)
  }
  const restart = () => {
    botTurn.cancel(); setBusy(false); setThinking(false)
    // Whoever didn't start last time starts now.
    const next: TttGame = { grid: ttt.empty(), first: (1 - game.first) as 0 | 1 }
    keep(next); setOver(null)
    hello(next.first)
    if (players[next.first].bot) botMoves(next)
  }

  return (
    <>
      <div className="games-board-wrap">
        <div className="games-row">
          <span className="ttt-mark ttt-o ttt-mini" aria-hidden="true">{MARK[1]}</span>
          <Nameplate p={players[1]} active={over === null && toMove === 1} />
        </div>
        <div className="games-board ttt-board" role="grid" aria-label={t('Tic-tac-toe grid')}>
          {game.grid.map((c, i) => (
            <button key={i} type="button" className={`games-sq ttt-sq${winRow?.includes(i) ? ' ttt-win' : ''}`}
              aria-label={c === null ? t('Empty') : t('{name}’s {mark}', { name: players[c].name, mark: MARK[c] })}
              onClick={() => tap(i)}>
              {c !== null && <span className={`ttt-mark ttt-${c ? 'o' : 'x'}`} aria-hidden="true">{MARK[c]}</span>}
            </button>
          ))}
        </div>
        <div className="games-row">
          <span className="ttt-mark ttt-x ttt-mini" aria-hidden="true">{MARK[0]}</span>
          <Nameplate p={players[0]} active={over === null && toMove === 0} />
        </div>
      </div>
      {side(<button type="button" className="btn btn-secondary" onClick={restart}>✨ {t('New game')}</button>, null, fresh)}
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

/** A face-up stack on the table: each card a little lower than the one under it. */
const upAt = (j: number) => ({ '--j': j }) as CSSProperties
const stackHeight = (up: vt.Card[] | undefined) => (up && up.length > 1 ? ({ '--extra': up.length - 1 }) as CSSProperties : undefined)

function CardsGame({ saveKey, players, level, talk, setThinking, setOver, over, side }: Shared) {
  const bots = players.flatMap((p, i) => (p.bot ? [i] : []))
  const humans = players.flatMap((p, i) => (p.bot ? [] : [i]))
  const [game, setGameState] = useState<vt.State>(() => { const saved = loadGame(saveKey).cards; return saved?.seats?.length === players.length ? vt.normalize(saved) : vt.deal(players.length, bots, level) })
  const [picked, setPicked] = useState<vt.Card[]>([])
  // Before the game: the hand card picked to swap with a place on the table.
  const [swapCard, setSwapCard] = useState<vt.Card | null>(null)
  // With more than one person at the screen, each one's cards show only after they say it's them.
  const [shown, setShown] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const botTurn = useBotTurn()
  const levelRef = useRef(level)
  useEffect(() => { levelRef.current = level }, [level])
  const keep = (next: vt.State) => { setGameState(next); saveGame(saveKey, { cards: next }) }
  const viewer = humans.length === 1 ? humans[0] : !players[game.turn].bot && shown === game.turn && game.winner === null ? game.turn : null
  const myTurn = viewer !== null && game.turn === viewer && game.winner === null && !busy
  const src = viewer === null ? null : vt.source(game, viewer)
  const ranks = myTurn ? vt.playable(game, viewer) : []
  const swapping = !!game.swapping
  const mustTake = myTurn && !swapping && !ranks.length && src !== 'down' && src !== null
  const startLine = () => talk(humans.length > 1 ? 'duelCards' : 'startCards', 1, players[humans[0]]?.name)

  /** A word about what just happened, then the bot's turn when it's next. */
  const after = (next: vt.State) => {
    const h = next.last
    if (next.winner !== null) { setOver(next.winner); endCards(next.winner); return }
    if (next.swapping || h?.kind === 'swap') return
    if (h) {
      const who = players[h.who]
      if (who.bot) talk(h.kind === 'burn' ? 'iBurn' : h.kind === 'pickup' || h.kind === 'blindMiss' || h.kind === 'unlucky' ? 'iPickUp' : h.kind === 'lucky' ? 'iLucky' : 'iTake', h.kind === 'play' || h.kind === 'two' ? 0 : 1)
      else talk(h.kind === 'burn' ? 'youBurn' : h.kind === 'pickup' ? 'youPickUp' : h.kind === 'blindMiss' ? 'blindMiss' : h.kind === 'unlucky' ? 'unlucky' : h.kind === 'lucky' ? 'lucky' : h.kind === 'two' ? 'two' : 'cheer', h.kind === 'play' ? 0.1 : h.kind === 'two' ? 0.5 : 1, who.name)
    }
    if (players[next.turn].bot) bot(next)
    else if (humans.length > 1 && next.turn !== h?.who) talk('handOver', 1, players[next.turn].name)
  }
  const endCards = (won: number) => {
    const w = players[won]
    if (w.bot) talk('iWin', 1, players[humans[0]]?.name)
    else if (humans.length === 1) talk('youWin', 1, w.name)
    else talk('duelWin', 1, w.name, listOf(players.filter(p => p !== w).map(p => p.name)))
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
    if (game.swapping) { if (!game.last) talk('swapHelp', 1, players[game.turn].name) }
    else if (!game.last) startLine()
    else if (game.winner === null && players[game.turn].bot) bot(game)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const act = (next: vt.State | null) => { if (next) { setPicked([]); setSwapCard(null); keep(next); after(next) } }
  /** Done swapping: the next person swaps, or the game starts. */
  const doneSwap = () => {
    if (viewer === null) return
    const next = vt.doneSwapping(game, viewer, bots)
    if (!next) return
    setSwapCard(null); keep(next)
    if (next.swapping) { if (humans.length > 1) talk('handOver', 1, players[next.turn].name); return }
    startLine()
    if (players[next.turn].bot) bot(next)
    else if (humans.length > 1 && next.turn !== viewer) talk('handOver', 1, players[next.turn].name)
  }
  const tapCard = (c: vt.Card, from: vt.Source, slot = -1) => {
    if (!myTurn || over !== null || viewer === null) return
    if (swapping) {
      if (from === 'hand') setSwapCard(swapCard && sameCard(swapCard, c) ? null : c)
      else if (from === 'up' && swapCard) act(vt.swap(game, viewer, swapCard, slot))
      return
    }
    if (from !== src) return
    if (from === 'down') return act(vt.playBlind(game, viewer, game.seats[viewer].down.findIndex(x => sameCard(x, c))))
    if (!vt.fits(c.r, game.pile)) return
    // One tap picks a card, more cards of the same rank join it, and tapping a picked one plays them.
    if (picked.some(x => sameCard(x, c))) return act(vt.play(game, viewer, picked))
    setPicked(picked.length && picked[0].r === c.r ? [...picked, c] : [c])
  }
  const restart = () => {
    botTurn.cancel(); setBusy(false); setThinking(false)
    const next = vt.deal(players.length, bots, levelRef.current)
    setPicked([]); setSwapCard(null); setShown(null); setOver(null); keep(next)
    if (next.swapping) talk('swapHelp', 1, players[next.turn].name)
    else startLine()
  }

  const top = game.pile[game.pile.length - 1]
  const mine = (c: vt.Card, from: vt.Source, slot = -1, style?: CSSProperties) => {
    const can = myTurn && (swapping ? from === 'hand' || (from === 'up' && !!swapCard) : from === src && (from === 'down' || vt.fits(c.r, game.pile)))
    const label = from === 'down' ? t('A face-down card') : cardName(c)
    const chosen = picked.some(x => sameCard(x, c)) || (from === 'hand' && !!swapCard && sameCard(swapCard, c))
    return (
      <button key={`${from}${c.r}${c.s}`} type="button" style={style} className={`vt-slot${can ? ' vt-can' : ''}${chosen ? ' vt-picked' : ''}`} aria-label={label} aria-disabled={!can} onClick={() => tapCard(c, from, slot)}>
        {from === 'down' ? <CardBack /> : <PlayingCard c={c} />}
      </button>
    )
  }
  /** Someone else's place at the table: who, how many cards in hand, and their cards on the table. */
  const opponent = (i: number) => {
    const p = players[i], seat = game.seats[i]
    return (
      <div key={i} className="vt-opp" aria-label={t('{name}’s cards', { name: p.name })}>
        <Nameplate p={p} active={game.turn === i && game.winner === null} />
        <span className="vt-count"><CardBack /> <span>{tn(seat.hand.length, '{n} card in hand', '{n} cards in hand')}</span></span>
        <span className="vt-stacks">
          {[0, 1, 2].map(k => (
            <span key={k} className="vt-stack" style={stackHeight(seat.up[k])}>
              {seat.down[k] && <CardBack />}
              {seat.up[k]?.map((u, j) => <span key={j} style={upAt(j)}><PlayingCard c={u} /></span>)}
            </span>
          ))}
        </span>
      </div>
    )
  }
  const turnName = players[game.turn].key === GUEST ? t('You') : players[game.turn].name
  return (
    <>
      <div className="vt-table">
        <div className="vt-row vt-opps">{players.map((_, i) => i).filter(i => i !== viewer).map(opponent)}</div>
        <div className="vt-row vt-middle">
          <span className="vt-count" aria-label={tn(game.deck.length, '{n} card left in the deck', '{n} cards left in the deck')}>{game.deck.length ? <CardBack /> : <span className="vt-card vt-empty" />}<span>{game.deck.length}</span></span>
          <span className={`vt-pile${game.last?.kind === 'burn' ? ' vt-burned' : ''}`} role="status" aria-label={top ? t('Pile: {card}', { card: cardName(top) }) : t('The pile is empty')}>
            {game.pile.length > 1 && <span className="vt-under"><PlayingCard c={game.pile[game.pile.length - 2]} /></span>}
            {top ? <PlayingCard c={top} /> : <span className="vt-card vt-empty">{game.last?.kind === 'burn' ? '🔄' : ''}</span>}
            <span className="vt-pile-n">{game.pile.length}</span>
          </span>
          <span className="vt-turn">{game.winner !== null ? '' : viewer !== null && game.turn === viewer ? t('Your turn') : t('{name}’s turn', { name: turnName })}</span>
        </div>
        {viewer !== null ? (
          <>
            <div className="vt-row" aria-label={t('Your cards on the table')}>
              <span className="vt-stacks">
                {[0, 1, 2].map(i => (
                  <span key={i} className="vt-stack" style={stackHeight(game.seats[viewer].up[i])}>
                    {game.seats[viewer].down[i] && (src === 'down' && !swapping ? mine(game.seats[viewer].down[i], 'down') : <CardBack />)}
                    {game.seats[viewer].up[i]?.map((u, j) => mine(u, 'up', i, upAt(j)))}
                  </span>
                ))}
              </span>
            </div>
            <div className="vt-hand" aria-label={t('Your hand')}>{[...game.seats[viewer].hand].sort((a, b) => a.r - b.r || a.s - b.s).map(c => mine(c, 'hand'))}</div>
            <div className="vt-actions">
              {picked.length > 0 && <button type="button" className="btn btn-primary" onClick={() => act(vt.play(game, viewer, picked))}>{tn(picked.length, 'Play {n} card', 'Play {n} cards')}</button>}
              {mustTake && <button type="button" className="btn btn-primary vt-take" onClick={() => act(vt.pickUp(game, viewer))}>✋ {t('Take the pile')}</button>}
              {mustTake && game.deck.length > 0 && <button type="button" className="btn btn-primary" onClick={() => act(vt.tryLuck(game, viewer))}>🍀 {t('Try the deck')}</button>}
              {myTurn && swapping && <>
                <span className="vt-hint">{t('Before you start: tap a card in your hand, then a card on the table to swap them. The same rank goes on top of it, and you draw up to three again.')}</span>
                <button type="button" className="btn btn-primary" onClick={doneSwap}>✅ {t('Done swapping')}</button>
              </>}
              {myTurn && !swapping && src === 'down' && <span className="vt-hint">{t('Pick a face-down card and turn it over.')}</span>}
            </div>
          </>
        ) : (
          // Between people: the next one's cards stay hidden until they're at the screen.
          <div className="vt-handover">
            {game.winner !== null ? null : players[game.turn].bot
              ? <p className="vt-hint">{t('{name} is thinking…', { name: players[game.turn].name })}</p>
              : <>
                <p className="vt-handover-who"><Nameplate p={players[game.turn]} active /></p>
                <button type="button" className="btn btn-primary" onClick={() => setShown(game.turn)}>🙈 {t('I’m {name}: show my cards', { name: turnName })}</button>
              </>}
          </div>
        )}
      </div>
      {side(<button type="button" className="btn btn-secondary" onClick={restart}>✨ {t('New game')}</button>, null, !game.last)}
    </>
  )
}
