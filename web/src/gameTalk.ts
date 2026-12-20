// What the assistant says while playing chess or checkers in the Games activity: short lines picked
// on this screen (no question to the assistant, so a game costs nothing per move), read aloud in the
// assistant's own voice when the host has one (one short clip per line, kept for the game), else in
// the browser's. The lines are marked with msg() and shown with tm(), with {name} for the player.
import { msg, tm } from './i18n.ts'
import { speak, stopSpeaking } from './pluginSpeech.ts'

export type TalkEvent = 'startChess' | 'startCheckers' | 'yourTurnHelp' | 'niceTake' | 'bigTake' | 'check' | 'iTake' | 'iCheck' | 'crowned' | 'iCrowned' | 'thinking' | 'cheer' | 'undo' | 'youWin' | 'iWin' | 'draw' | 'timeYou' | 'timeMe' | 'startCards' | 'youBurn' | 'iBurn' | 'youPickUp' | 'iPickUp' | 'blindMiss' | 'two' | 'duelChess' | 'duelCheckers' | 'duelCards' | 'duelTake' | 'duelCheck' | 'duelWin' | 'duelTime' | 'handOver' | 'swapHelp' | 'lucky' | 'unlucky' | 'iLucky' | 'startOthello' | 'duelOthello' | 'corner' | 'iCorner' | 'pass' | 'startTtt' | 'duelTtt' | 'iBlock' | 'youBlock'

const LINES: Record<TalkEvent, string[]> = {
  startChess: [msg('Ready, {name}? I’ve been practicing. You’re white, so you start!'), msg("Chess, {name}! You're white, so you start."), msg("Let's play chess, {name}. White goes first, and that's you.")],
  startCheckers: [msg("Checkers, {name}! You're red. Tap a red piece, then tap where it goes."), msg("Let's play checkers, {name}! Tap one of your red pieces, then where it should go.")],
  yourTurnHelp: [msg('Tap one of your pieces, then one of the dots.'), msg('Your turn! Tap a piece, then a dot.')],
  niceTake: [msg('Ouch! Good one, {name}.'), msg('Hey, that was mine!'), msg('Nicely done, {name}!'), msg('Sneaky!')],
  bigTake: [msg('Oh no, not that one! Well played, {name}.'), msg('Whoa! I didn’t see that coming.'), msg('That hurt. You’re good at this, {name}!')],
  check: [msg('Check! I have to watch my king.'), msg('Check! You’re making me sweat, {name}.')],
  iTake: [msg('Thank you very much, I’ll take that one.'), msg('Yum, a piece for me.'), msg('Ha! Got one.')],
  iCheck: [msg('Check! Look after your king.'), msg('Check! Where will your king go?')],
  crowned: [msg('A king! Now it can fly far across the board, {name}.'), msg('Crowned! That piece is a king now.')],
  iCrowned: [msg('Hooray, I got a king too!'), msg('My piece is a king now. Watch out!')],
  thinking: [msg('Hmm, let me think…'), msg('Tricky one…'), msg('Let me see…')],
  cheer: [msg('You’re playing well, {name}!'), msg('Good move.'), msg('Clever, {name}.'), msg('I like how you think.')],
  undo: [msg('Sure, take it back. Try another move.'), msg('No problem, let’s try that again.')],
  youWin: [msg('You won, {name}! Hooray! Rematch?'), msg('You beat me, {name}! That was a great game.')],
  iWin: [msg('I won this time, but that was close. Again, {name}?'), msg('My win! You’ll get me next time, {name}.')],
  timeYou: [msg('Your time ran out, {name}! That clock is tough. Again?'), msg('Beep beep, time’s up! I win on time this round, {name}.')],
  timeMe: [msg('Oh no, my time ran out! You win, {name}!'), msg('I thought too long and my clock ran out. Your win, {name}!')],
  startCards: [msg('Vändtia, {name}! Play the same or higher. A two starts over, a ten turns the pile away. You start!'), msg('Let’s play vändtia, {name}! Same or higher, two starts over, ten turns the pile. Your go!')],
  youBurn: [msg('Whoosh, away with the pile! Go again, {name}.'), msg('The pile is gone! Your turn again, {name}.')],
  iBurn: [msg('Whoosh! I turn the pile away, and I go again.'), msg('Away with the pile! My turn again.')],
  youPickUp: [msg('Oops, the whole pile! You’ll get rid of them, {name}.'), msg('That’s a lot of cards. Don’t worry, {name}!')],
  iPickUp: [msg('Oh no, I have to take the whole pile!'), msg('Ugh, all those cards are mine now.')],
  blindMiss: [msg('Unlucky, {name}! That card didn’t fit, so you take the pile.'), msg('Oh, it didn’t fit. The pile is yours, {name}.')],
  two: [msg('A two! Now anything goes, and you go again.'), msg('Clever, a two starts it over. Your turn again!')],
  // Two or more people playing each other: the assistant cheers on both. {name} is whose move it was, {other} the opponent.
  duelChess: [msg('{name} against {other}! White starts, and that’s {name}. I’ll cheer for you both.'), msg('Chess: {name} with white, {other} with black. Good luck!')],
  duelCheckers: [msg('{name} against {other}! Red starts, and that’s {name}.'), msg('Checkers: {name} is red, {other} is black. Good luck to you both!')],
  swapHelp: [msg('Before we start, {name}: swap cards between your hand and the table if you like. Tap Done swapping when you’re happy.')],
  lucky: [msg('Lucky, {name}! The card from the deck fit.'), msg('What luck, {name}! It fit.')],
  unlucky: [msg('Oh, it didn’t fit, {name}. The pile is yours.'), msg('No luck this time, {name}. You take the pile.')],
  iLucky: [msg('I tried the deck, and it fit!'), msg('Lucky me, the deck helped!')],
  duelCards: [msg('Vändtia for {name} and friends! Same or higher, a two starts over, a ten turns the pile. {name} starts.')],
  duelTake: [msg('Nice one, {name}!'), msg('Ooh, {name} took one.'), msg('Watch out, {other}!')],
  duelCheck: [msg('Check from {name}! Your move, {other}.'), msg('Check! Look after your king, {other}.')],
  duelWin: [msg('{name} wins! Well played, both of you.'), msg('Hooray for {name}! Good game, {other}.')],
  duelTime: [msg('Time’s up for {other}! {name} wins.')],
  handOver: [msg('{name}’s turn. Hand the screen over.'), msg('Over to you, {name}!')],
  startOthello: [msg('Othello, {name}! You’re black and you start. Put a disc where it traps my white ones in a line, and they turn black.'), msg('Let’s play Othello, {name}! Tap a dot: your disc goes there and flips mine.')],
  duelOthello: [msg('{name} is black and {other} is white. Trap discs in a line to flip them!'), msg('Othello: {name} against {other}. Most discs at the end wins!')],
  corner: [msg('A corner, {name}! Nobody can take that one back.'), msg('Clever, {name}, corners are the best squares.')],
  iCorner: [msg('I’ll take this corner, thank you.'), msg('A corner for me!')],
  pass: [msg('{name} has no square to play, so it’s {other}’s turn again.')],
  startTtt: [msg('Tic-tac-toe, {name}! Get three in a row: across, down or corner to corner.'), msg('Three in a row wins, {name}. Tap a square!')],
  duelTtt: [msg('{name} is X and {other} is O. Three in a row wins!'), msg('Tic-tac-toe: {name} against {other}. Good luck!')],
  iBlock: [msg('Not so fast! I’m blocking that.'), msg('Ha, I saw that one coming!')],
  youBlock: [msg('Oh, you blocked me, {name}!'), msg('Clever, {name}, you stopped my row.')],
  draw: [msg('A draw! We’re just as good, {name}.'), msg('Nobody won. Shall we play again?')],
}

/** The line for `event`, in the family's language, with the player's name (and their opponent's). */
export function line(event: TalkEvent, name: string, other = '', rand: () => number = Math.random): string {
  const pick = LINES[event]
  return tm(pick[Math.floor(rand() * pick.length)], { name, other })
}

const clips = new Map<string, Promise<Blob | null>>()
let playing: HTMLAudioElement | null = null
let run = 0
/** A line came in the call voice (WAV) on this screen: from then on, a line that would come in another
 *  voice (text-to-speech MP3, or the browser's) is left out rather than said in a voice that isn't his. */
let callVoiceSeen = false
const inCallVoice = (clip: Blob) => clip.type.includes('wav')

/** One line in the assistant's voice, asked once per screen session; a failed one is asked again next time. */
function clipOf(text: string): Promise<Blob | null> {
  let clip = clips.get(text)
  if (!clip) {
    // api.ts is loaded when a line is first said, so node tests can load the lines without the app.
    clip = import('./api.ts').then(m => m.api.assistantSpeech(text, true)).catch(() => null)
    clips.set(text, clip)
    void clip.then(c => {
      if (c && inCallVoice(c)) callVoiceSeen = true
      // A failed line, or one in a stand-in voice, is asked again next time.
      if ((!c || !inCallVoice(c)) && clips.get(text) === clip) clips.delete(text)
    })
  }
  return clip
}

/** What each game says (Games.tsx), most likely first: against the assistant, and two people playing. */
const GAME_TALK: Record<string, { bot: TalkEvent[]; duel: TalkEvent[] }> = {
  chess: { bot: ['startChess', 'iTake', 'niceTake', 'check', 'iCheck', 'bigTake', 'cheer', 'undo', 'youWin', 'iWin', 'draw', 'timeYou', 'timeMe'], duel: ['duelChess', 'duelTake', 'duelCheck', 'crowned', 'undo', 'duelWin', 'draw', 'duelTime'] },
  checkers: { bot: ['startCheckers', 'iTake', 'niceTake', 'crowned', 'iCrowned', 'yourTurnHelp', 'bigTake', 'cheer', 'undo', 'youWin', 'iWin', 'draw', 'timeYou', 'timeMe'], duel: ['duelCheckers', 'duelTake', 'crowned', 'yourTurnHelp', 'undo', 'duelWin', 'draw', 'duelTime'] },
  cards: { bot: ['swapHelp', 'lucky', 'unlucky', 'iLucky', 'startCards', 'iTake', 'iBurn', 'iPickUp', 'youBurn', 'youPickUp', 'blindMiss', 'two', 'cheer', 'youWin', 'iWin'], duel: ['swapHelp', 'lucky', 'unlucky', 'duelCards', 'handOver', 'youBurn', 'youPickUp', 'blindMiss', 'two', 'cheer', 'youWin', 'iWin'] },
  othello: { bot: ['startOthello', 'corner', 'iCorner', 'pass', 'cheer', 'youWin', 'iWin', 'draw'], duel: ['duelOthello', 'corner', 'pass', 'duelWin', 'draw'] },
  ttt: { bot: ['startTtt', 'iBlock', 'youBlock', 'youWin', 'iWin', 'draw'], duel: ['duelTtt', 'duelWin', 'draw'] },
}

/** Every line a match of `game` can say with these players, most likely first. */
export function linesFor(game: string, names: string[], duel: boolean): string[] {
  const talk = GAME_TALK[game]
  if (!talk) return []
  const pairs = names.flatMap(a => names.filter(b => b !== a).map(b => [a, b] as const))
  const out = new Set<string>()
  for (const event of duel ? talk.duel : talk.bot) {
    for (const template of LINES[event]) {
      if (template.includes('{other}')) for (const [name, other] of pairs) out.add(tm(template, { name, other }))
      else if (template.includes('{name}')) for (const name of names) out.add(tm(template, { name }))
      else out.add(tm(template))
    }
  }
  return [...out]
}

/** Fetches a match's lines in the assistant's voice one at a time while it's being played, so each
 *  comes at once when it's said (a new line takes seconds to make; then the screen keeps it). Returns
 *  a stop for when the match ends. */
export function prepareLines(game: string, names: string[], duel: boolean): () => void {
  return prepareTexts(linesFor(game, names, duel))
}

/** The same for any lines (the assistant's surprises, surprise.ts), in order. */
export function prepareTexts(texts: string[]): () => void {
  let stopped = false
  void (async () => {
    for (const text of texts) {
      if (stopped) return
      await clipOf(text)
    }
  })()
  return () => { stopped = true }
}

/** Says `text` in the assistant's voice when `natural` (the host has one), else or failing that in
 * the browser's; a newer line cuts off the one before. `strict` (games): once his call voice has been
 * heard on this screen, a line it can't say is left out instead of said in another voice; 'always' (the
 * surprises, Surprise.tsx): never in another voice, even before his has been heard here. */
export async function say(text: string, lang: string, natural: boolean, strict: boolean | 'always' = false): Promise<void> {
  hush()
  const mine = run
  const audio = await (natural ? clipOf(text) : Promise.resolve(null))
  if (mine !== run) return
  if (audio && inCallVoice(audio)) callVoiceSeen = true
  // Better a line left out than one in a different voice (the family knows his).
  if (strict && natural && (callVoiceSeen || strict === 'always') && (!audio || !inCallVoice(audio))) return
  if (audio) {
    const url = URL.createObjectURL(audio)
    const a = new Audio(url)
    playing = a
    const ok = await new Promise<boolean>(resolve => {
      a.onended = () => resolve(true)
      a.onerror = () => resolve(false)
      a.play().catch(() => resolve(false))
    })
    URL.revokeObjectURL(url)
    if (playing === a) playing = null
    if (ok || mine !== run) return
  }
  await speak(text, 1, lang)
}

/** Stops whatever is being said. */
export function hush() {
  run++
  stopSpeaking()
  const a = playing
  playing = null
  if (a) { a.pause(); a.removeAttribute('src'); a.load() }
}
