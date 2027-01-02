// The voice assistant's logic (Assistant.tsx draws it; server/src/routes/assistant.ts answers):
// spotting the wake word in what the microphone heard, and cutting an answer into pieces a speech
// voice reads well. Pure, so it's tested on its own (test/assistant.test.ts).

/** Lowercase words only: no punctuation, accents kept (Swedish å ä ö matter). */
export function normalizeSpeech(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim()
}

// Speech recognition hears "hej" as "hey", "hallå", "hi", "ej" or "heja", and a name like "Konrad" as
// "konrads", "conrad" or "kunrad". So the greeting is any of these, and the name matches on its first sound.
const GREETINGS = ['hej', 'hey', 'hejsan', 'hallå', 'hallo', 'hi', 'hello', 'he', 'ok', 'okej', 'ej', 'heja', 'haj', 'hai']

/** The wake phrases ("Hej Konrad") as name stems to listen for after a greeting. */
export function wakeNames(wakeWords: string[]): string[] {
  const names = new Set<string>()
  for (const w of wakeWords) {
    const words = normalizeSpeech(w).split(' ').filter(Boolean)
    const name = words.find(x => !GREETINGS.includes(x)) ?? words.at(-1)
    if (name) names.add(name)
  }
  return [...names]
}

// Greetings that are a hello or goodbye of their own: Konrad answers them in kind ("God morgon Konrad!").
// One or two words each, as speech recognition writes them.
const SOCIAL = ['god morgon', 'godmorgon', 'morgon', 'god kväll', 'godkväll', 'god natt', 'godnatt', 'natti natti', 'hej då', 'hejdå', 'adjö', 'vi ses', 'tjena', 'tjenare', 'tja', 'tjabba', 'tjenixen', 'morsning', 'halloj', 'hallå där', 'good morning', 'good night', 'bye']

// Words that make the name something talked about rather than someone talked to.
const ABOUT = ['till', 'med', 'hos', 'åt', 'om', 'på', 'för', 'av', 'från', 'och', 'att', 'heter', 'to', 'with', 'about', 'and']

/** What woke it: the question that followed, a greeting said in its own right (or ''), and whether it
 *  came with a hello ("Hej Konrad"), which a TV or talk across the room rarely says: then it needs no
 *  confidence from the browser, which is often unsure of a child. Also wakes on the name alone at the
 *  start ("Konrad, vad blir det för mat?") or at the end of something short ("du är bäst Konrad"),
 *  since kids often skip the hello. Null when it wasn't woken. */
export function wakeHow(heard: string, wakeWords: string[]): { rest: string; greeting: string; hello: boolean } | null {
  const names = wakeNames(wakeWords)
  const isName = (w: string | undefined) => !!w && names.some(n => sameName(w, n))
  // Right after a hello it's surely the name, however it came out: the same sounds in another word
  // ("Hej kamrat"), or the name in two short pieces ("Hej kom rad").
  const nameAfterHello = (w: string | undefined, next: string | undefined): number =>
    !w ? 0 : isName(w) || names.some(n => sameSounds(w, n)) ? 1
      : next && w.length <= 4 && next.length <= 4 && isName(w + next) ? 2 : 0
  // Said quickly, "Hej Konrad" can come out as one word ("hejkonrad").
  const words = normalizeSpeech(heard).split(' ').filter(Boolean).flatMap(w => {
    const g = ['hejsan', 'hej', 'hey'].find(g => w.startsWith(g) && w.length - g.length >= 4)
    return g && isName(w.slice(g.length)) ? [g, w.slice(g.length)] : [w]
  })
  for (let i = 0; i < words.length - 1; i++) {
    const two = words[i] + ' ' + words[i + 1]
    let n = 0
    if (SOCIAL.includes(two) && (n = nameAfterHello(words[i + 2], words[i + 3]))) return { rest: words.slice(i + 2 + n).join(' '), greeting: two, hello: true }
    if (SOCIAL.includes(words[i]) && (n = nameAfterHello(words[i + 1], words[i + 2]))) return { rest: words.slice(i + 1 + n).join(' '), greeting: words[i], hello: true }
    if (GREETINGS.includes(words[i]) && (n = nameAfterHello(words[i + 1], words[i + 2]))) return { rest: words.slice(i + 1 + n).join(' '), greeting: '', hello: true }
  }
  // The name first only with a question of at least two words after it, so a name in passing doesn't wake it.
  if (isName(words[0]) && words.length >= 3) return { rest: words.slice(1).join(' '), greeting: '', hello: false }
  // Or said to him at the end of something short, the way kids talk ("du är bäst Konrad", "tack Konrad").
  // Not when it's about him: "till Konrads", "med Konrad".
  const last = words.at(-1) ?? ''
  const aboutHim = ABOUT.includes(words.at(-2) ?? '') || names.some(n => last === n + 's' || last.endsWith('s') && !n.endsWith('s') && sameName(last.slice(0, -1), n))
  if (words.length >= 2 && words.length <= 6 && isName(last) && !aboutHim) return { rest: words.slice(0, -1).join(' '), greeting: '', hello: false }
  return null
}

/** After the wake word, how long a pause ends what's being said (ms). `onlyHello`: nothing but
 *  "Hej Konrad" so far, and the browser says that phrase ended. Then it waits a moment for the
 *  question that usually follows in the same breath, so the whole sentence goes to the assistant. Once words follow, it waits for a pause a little longer than a
 *  breath; anything said after that is still heard by the call itself. */
export const waitAfterWake = (onlyHello: boolean, sinceWakeMs = 0) =>
  Math.max(0, Math.min(onlyHello ? 900 : 1300, LONGEST_AFTER_WAKE_MS - sinceWakeMs))

/** The call starts at most this long after the wake word, pause or not. Every word the browser hears
 *  starts the pause again, so with music, a TV or others talking it never came: the call started many
 *  seconds late (or when the browser stopped listening), with the room's words in the question. A
 *  child's whole question fits; what's said after it is still heard by the call itself. */
export const LONGEST_AFTER_WAKE_MS = 8000

// One word after the wake word that is a whole request: "Hej Konrad, pausa".
const ONE_WORD = new Set(['stopp', 'stop', 'stoppa', 'tyst', 'paus', 'pausa', 'nästa', 'förra', 'fortsätt', 'spela', 'starta', 'sluta', 'högre', 'lägre', 'play', 'pause', 'next'])

/** What goes to the assistant as the first question, from what was heard after the wake word, or
 *  undefined: then it listens in silence after its tone. `greeted`: a hello said in its own right ("God morgon Konrad"),
 *  passed on as said. A single word is asked only when it's a command; any other lone word is more
 *  often something the browser added than a question. */
export function questionAfterWake(said: string, greeted: boolean): string | undefined {
  if (greeted) return said
  const words = normalizeSpeech(said).split(' ').filter(Boolean)
  return words.length >= 2 || (words.length === 1 && ONE_WORD.has(words[0])) ? said : undefined
}

/** What they said while the call was still connecting, before its tone (wakeTail.ts): everything since
 *  the wake word, or undefined when that's nothing more than what the call was `sent` as it started. */
export function saidBeforeTone(sent: string | undefined, said: string, greeted: boolean): string | undefined {
  const words = (s: string) => normalizeSpeech(s).split(' ').filter(Boolean).length
  const all = questionAfterWake(said.trim(), greeted)
  return all && words(all) > words(sent ?? '') ? all : undefined
}

/** What was heard since the wake word, as the browser's results now stand. `parts[k]` is the text of
 *  result `wakeAt + k`. While it is still hearing a phrase, Chrome gives it in pieces ("Hej Konrad
 *  stäng av" + "musiken"), and once the phrase ends it writes it down whole as one result: the pieces
 *  that are gone are dropped, or the last words would be asked twice. A wake word in a piece that was
 *  folded into the result written now (from `changed`, the event's resultIndex) belongs to that result.
 *  Returns new values; the old ones stay. */
export function sinceWake(wakeAt: number, parts: string[], results: number, changed: number): { wakeAt: number; parts: string[] } {
  if (wakeAt < 0 || results < 1) return { wakeAt, parts }
  const at = wakeAt >= results && changed <= results - 1 ? results - 1 : wakeAt
  return { wakeAt: at, parts: parts.slice(0, Math.max(1, results - at)) }
}

/** How many words `heard` has up to and with the wake phrase, when `rest` (wakeHow) is what came after
 *  it; none when the name came last ("du är bäst Konrad"), so what was said is before it. */
export function wakeLength(heard: string, rest: string): number {
  const all = normalizeSpeech(heard), after = normalizeSpeech(rest)
  return after && !all.endsWith(after) ? 0 : countWords(all) - countWords(after)
}

/** What was said after the wake phrase, in the browser's best guess, when only another guess (or an
 *  earlier one: it rewrites a phrase as it hears more) had the name in it: the best guess without as
 *  many words as the phrase took (wakeLength). The name was heard wrong, the question mostly wasn't. */
export const restOfBest = (best: string, length: number) => normalizeSpeech(best).split(' ').slice(length).join(' ')

const countWords = (s: string) => s.split(' ').filter(Boolean).length

/** "konrad" heard as "konrads", "conrad", "kunrad" or "kondrad": same first sound, close enough. */
function sameName(heard: string, name: string): boolean {
  if (heard === name) return true
  const h = foldName(heard), n = foldName(name)
  if (h.startsWith(n) || n.startsWith(h) && h.length >= 4) return true
  if (h.length < 4 || h[0] !== n[0]) return false
  const d = editDistance(h, n)
  // The same first letters and at most two slips, or one slip per three letters (a child's "Kunrad").
  return (h.slice(0, 3) === n.slice(0, 3) && d <= 2) || d <= Math.floor(n.length / 3)
}

/** The same consonants in the same order, vowels aside and with sounds that blur together counted as
 *  one (d and t, m and n): "kamrat" for "konrad". Only used right after a hello. */
function sameSounds(heard: string, name: string): boolean {
  const bones = (s: string) => foldName(s).replace(/[aeiouyåäöéáó]/g, '').replace(/d/g, 't').replace(/b/g, 'p').replace(/g/g, 'k').replace(/m/g, 'n').replace(/[vw]/g, 'f').replace(/z/g, 's').replace(/(.)\1+/g, '$1')
  const h = bones(heard)
  return h.length >= 3 && h === bones(name)
}

/** The hello at the end of what the browser wrote down ("Hej!", "god morgon"), or '': when it writes
 *  the name down separately, the two still make "Hej Konrad". "ok" is left out, said too often. */
export function helloAtEnd(heard: string): string {
  const words = normalizeSpeech(heard).split(' ').filter(Boolean)
  const two = words.slice(-2).join(' ')
  if (words.length >= 2 && SOCIAL.includes(two)) return two
  const last = words.at(-1) ?? ''
  return (GREETINGS.includes(last) && !['ok', 'okej', 'he', 'ej'].includes(last)) || SOCIAL.includes(last) ? last : ''
}

/** Whether something heard has a hello with words after it ("hej kamrat"): when the wake word was
 *  missed, it was likely meant for the assistant, unlike a name-like word in passing. */
export function helloBefore(heard: string): boolean {
  const words = normalizeSpeech(heard).split(' ').filter(Boolean)
  return words.some((w, i) => i < words.length - 1 && (GREETINGS.includes(w) && !['ok', 'okej', 'he', 'ej'].includes(w) || SOCIAL.includes(w)))
}

/** What a call heard or said, written the family's way: the call's own transcript guesses the language
 *  word by word, so "Hej Konrad" can come out as "Hey Conrad". The name is spelled as the assistant's
 *  (with an "s" after it kept), and in Swedish a leading "Hey" is "Hej". Only spellings that sound the
 *  same are changed (c for k), never another name. */
export function spelledAtHome(text: string, name: string, lang: string): string {
  const own = foldName(name.toLowerCase())
  const out = text.replace(/\p{L}+/gu, w => {
    const low = w.toLowerCase()
    if (low === name.toLowerCase()) return w
    if (foldName(low) === own) return name
    if (low.endsWith('s') && foldName(low.slice(0, -1)) === own) return name + 's'
    return w
  })
  return lang === 'sv' ? out.replace(/^(\s*)hey\b/i, '$1Hej') : out
}

// A soft g sounds like j in Swedish (a name like "Göran" is often heard as "Jöran"), and a hard c like k
// ("Konrad" written "Conrad"), so each pair counts as one sound.
const foldName = (s: string) => s.replace(/^(gj|dj|hj|j|y)/, 'g').replace(/^(ch|c|q)/, 'k').replace(/ä/g, 'e').replace(/[åá]/g, 'a').replace(/[öó]/g, 'o')

/** Whether the name is somewhere in what was heard ("vi ska till Konrads"): a miss with the name in it
 *  was most likely talk about him, not to him (the hourly count, wakeStats.ts). */
export function hasName(heard: string, wakeWords: string[]): boolean {
  const names = wakeNames(wakeWords)
  return normalizeSpeech(heard).split(' ').some(w => w && names.some(n => sameName(w, n)))
}

/** Whether something heard might have been meant for the assistant (a greeting, or a word that
 *  starts like its name), so the screen can show it when it didn't wake: kept on the screen only,
 *  to see why a child wasn't heard. Everyday talk in the room is left out. */
export function wakeish(heard: string, wakeWords: string[]): boolean {
  const words = normalizeSpeech(heard).split(' ').filter(Boolean)
  const names = wakeNames(wakeWords).map(foldName)
  return words.some(w => (GREETINGS.includes(w) && !['ok', 'okej', 'he', 'ej'].includes(w)) || SOCIAL.includes(w) || names.some(n => foldName(w).slice(0, 2) === n.slice(0, 2) && w.length >= 3))
}

/** Everyday talk, with nothing like a hello or the name in any of the browser's guesses: what the
 *  screen's own listener learns is not the wake phrase (ownWake.ts). */
export function plainTalk(guesses: string[], wakeWords: string[]): boolean {
  return guesses.some(g => g.trim()) && !guesses.some(g => wakeish(g, wakeWords) || hasName(g, wakeWords) || !!helloAtEnd(g))
}

function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
  }
  return d[a.length][b.length]
}

/** An answer in pieces of at most `max` characters, split between sentences where it can. */
export function speechChunks(text: string, max = 220): string[] {
  const sentences = text.replace(/\s+/g, ' ').trim().match(/[^.!?]+[.!?]*\s*/g) ?? []
  const chunks: string[] = []
  let cur = ''
  for (const s of sentences) {
    if ((cur + s).length > max && cur) { chunks.push(cur.trim()); cur = '' }
    if (s.length > max) {
      for (let i = 0; i < s.length; i += max) chunks.push(s.slice(i, i + max).trim())
      continue
    }
    cur += s
  }
  if (cur.trim()) chunks.push(cur.trim())
  return chunks.filter(Boolean)
}

/** Earlier turns of this conversation that go along with the next question (the server keeps the last few). */
export type Turn = { role: 'user' | 'assistant'; text: string }
export function nextHistory(history: Turn[], question: string, answer: string, keep = 8): Turn[] {
  return [...history, { role: 'user' as const, text: question }, { role: 'assistant' as const, text: answer }].slice(-keep)
}

/** A voice the browser offers (SpeechSynthesisVoice's name and language). */
export type VoiceInfo = { name: string; lang: string; localService?: boolean }

// Voices that sound like a grown man, by the names Windows, Edge, Android and macOS give them.
const MALE = /\b(mattias|konrad|male|man|herr|erik|olle|anders|oskar|stefan|daniel|thomas|alex|fred)\b/i

/** The voices for `lang` ("sv-SE"), best first: a man's voice, then natural/online ones (they sound far less robotic). */
export function voicesFor(voices: VoiceInfo[], lang: string): VoiceInfo[] {
  const base = lang.slice(0, 2).toLowerCase()
  const score = (v: VoiceInfo) => (MALE.test(v.name) ? 4 : 0) + (/natural|online|neural|premium|enhanced/i.test(v.name) ? 2 : 0) + (v.lang.replace('_', '-').toLowerCase() === lang.toLowerCase() ? 1 : 0)
  return voices.filter(v => v.lang.slice(0, 2).toLowerCase() === base).sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name))
}

/** The voice to speak with: the one this device picked if it's still there, else the best for the language. */
export function pickVoice(voices: VoiceInfo[], lang: string, saved?: string | null): string | null {
  const mine = voicesFor(voices, lang)
  return (saved && mine.find(v => v.name === saved)?.name) || mine[0]?.name || null
}

/** How deep the voice is: Konrad is a grown-up man, so "deep" is the default. */
export const PITCHES = { light: 1.2, normal: 1, deep: 0.75 } as const
export type Pitch = keyof typeof PITCHES

// Words that stop the assistant mid-answer, in the languages Kinwall speaks. Not shown to anyone:
// they're matched against what the microphone hears.
const STOP_WORDS = new Set([
  'stopp', 'stop', 'stoppa', 'tyst', 'vänta', 'sluta', 'avbryt', 'tack', 'okej',
  'wait', 'quiet', 'enough', 'cancel', 'halt', 'warte', 'arrête', 'attends', 'para', 'espera', 'basta',
])

/** Whether what the microphone `heard` while the assistant was saying `saying` is someone talking
 *  over it: a stop word or its name, that isn't just its own voice coming back through the
 *  microphone (a word it is saying itself doesn't count). */
export function interruptedBy(heard: string, saying: string, wakeWords: string[]): boolean {
  const words = normalizeSpeech(heard).split(' ').filter(Boolean)
  if (!words.length) return false
  const own = new Set(normalizeSpeech(saying).split(' ').filter(Boolean))
  const names = wakeNames(wakeWords)
  return words.some(w => !own.has(w) && (STOP_WORDS.has(w) || names.some(n => sameName(w, n))))
}

/** Markdown and links taken out, so the answer reads aloud and shows cleanly (as the server does). */
export function speakable(text: string): string {
  return text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[*_#`>]+/g, '')
    .replace(/^\s*[-•]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Cuts an answer that arrives in pieces into whole sentences, so each can be read aloud as soon
 *  as it is complete. `push` returns the sentences a piece completed; `end` returns what is left.
 *  A very short sentence ("Bra!") waits for the next one, so the voice doesn't stutter. */
export function sentenceSplitter(short = 12) {
  let buf = ''
  let carry = ''
  return {
    push(piece: string): string[] {
      buf += piece
      const out: string[] = []
      let m: RegExpMatchArray | null
      // A sentence ends at . ! ? or … followed by a space and more text.
      while ((m = buf.match(/^([\s\S]*?[.!?…]+["”»)]?)\s+(?=\S)/))) {
        buf = buf.slice(m[0].length)
        const s = speakable(carry ? carry + ' ' + m[1] : m[1])
        if (s.length < short) { carry = s; continue }
        carry = ''
        if (s) out.push(s)
      }
      return out
    },
    end(): string[] {
      const s = speakable(carry ? carry + ' ' + buf : buf)
      buf = ''
      carry = ''
      return s ? [s] : []
    },
  }
}

// Doing words in what the assistant said: "Okej, jag tänder brasan", "Då sätter jag på musik",
// "Jag har bockat av", "Det är fixat", "I'll put on…". A question ("Ska jag tända brasan?") offers, so
// it doesn't count.
const SV_DO = 'tänder|tände|släcker|släckte|sätter|satte|drar|drog|startar|startade|spelar|spelade|pausar|pausade|stoppar|stoppade|stänger|stängde|höjer|höjde|sänker|sänkte|bockar|bockade|lägger|lade|skriver|skrev|fixar|fixade|ordnar|ordnade|ändrar|ändrade|flyttar|flyttade|byter|bytte|öppnar|öppnade|tar bort|tog bort'
const SV_WILL = 'tända|släcka|sätta|dra|starta|spela|pausa|stoppa|stänga|höja|sänka|bocka|lägga|skriva|fixa|ordna|ändra|flytta|byta|öppna|ta bort'
const SV_DONE = 'tänt|släckt|satt|dragit|startat|spelat|pausat|stoppat|stängt|höjt|sänkt|bockat|lagt|skrivit|fixat|ordnat|ändrat|flyttat|bytt|öppnat|tagit bort'
// "Brasan är tänd", "Musiken är igång", "Nu spelas Pippi": done, said without "jag".
const SV_STATE = 'tänd|släckt|igång|på gång|startad|pausad|avstängd|påslagen|tillagd|inlagd|avbockad|öppen|öppnad|fixad|ordnad'
const SV_PASSIVE = 'spelas|tänds|släcks|startas|pausas|stoppas|stängs|läggs|öppnas|sätts'
// \b knows no å, ä or ö: a word's edges are "no letter on that side" instead.
const W = (x: string) => `(?<!\\p{L})(?:${x})(?!\\p{L})`
const CLAIM = new RegExp([
  W(`(jag|nu|då)\\s+(ska\\s+)?(${SV_DO})`),
  W(`(${SV_DO})\\s+jag`),
  W(`(jag|nu|då)\\s+ska\\s+(jag\\s+)?(${SV_WILL})`),
  W(`jag\\s+har\\s+(${SV_DONE})`),
  W(`(det|allt)\\s+är\\s+(fixat|klart|gjort|ordnat)`),
  W(`(är|blev)\\s+(nu\\s+)?(${SV_STATE})`),
  W(`(nu|då)\\s+(${SV_PASSIVE})`),
  W(`(i'll|i will|i'm|i am|let me)\\s+(turn|put|play|start|stop|pause|add|tick|switch|light|set|open)`),
  W(`(turning|switching)\\s+(on|off)`),
].join('|'), 'iu')

/** Whether the assistant said it is doing (or did) something, rather than chatting or offering. */
export const claimsAction = (said: string) => !/\?\s*["”»)]?\s*$/.test(said.trim()) && CLAIM.test(said)

// What a person says when they want something done ("tänd brasan", "kan du spela Pippi", "bocka av
// det"): the command and the "kan du …" form of each.
const ASK = new RegExp([
  W('tänd|tända|släck|släcka|spela|sätt på|sätta på|dra igång|starta|stoppa|pausa|stäng|stänga|höj|höja|sänk|sänka|lägg till|lägga till|lägg in|lägga in|kom ihåg|lägg på minnet|glöm|bocka|öppna|skriv upp|ta bort|byt|byta|kör|nästa låt|förra låten'),
  W('turn (on|off)|play|put on|start|stop|pause|add|tick|open|switch (on|off)|remember that|forget'),
].join('|'), 'iu')

/** Whether what they asked is something to be done (not a question to answer): if the voice hands
 *  nothing over, the screen has it done. */
export const asksAction = (asked: string) => ASK.test(asked)

/** The name of the microphone this computer has picked (what a call and the wake word hear), from the
 *  browser's list of devices: Chrome lists it first as "Default - …". '' when the names can't be seen. */
export function usedMicName(devices: { kind: string; deviceId: string; label: string }[]): string {
  const mics = devices.filter(d => d.kind === 'audioinput')
  const picked = mics.find(d => d.deviceId === 'default')
  const label = picked ? picked.label.replace(/^[^-–—]{1,14}\s[-–—]\s/, '') : mics[0]?.label ?? ''
  return label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '').trim() // without the USB id Chrome adds
}
