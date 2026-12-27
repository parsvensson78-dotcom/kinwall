// Who is talking in a call, from both the voice (voiceId.ts) and what they say ("jag är inte Leo",
// "det är Maya"). What a person says about themselves always wins: a name they turned down isn't
// guessed again in that call, however much the voice sounds like it. Friends visit, and a child's
// voice often scores close to another child's, so a middling match is only ever a "maybe".
// Pure, tested in test/whoTalks.test.ts.
import { NOT_THEM, SAME_VOICE, type VoiceFound } from './voiceId.ts'

/** From this score, and this far ahead of the next voice, a match counts as sure (the model's own
 *  suggested line). Between SAME_VOICE and this it's a maybe: the assistant doesn't use the name. */
export const SURE_VOICE = 0.86
const SURE_LEAD = 0.04

/** What someone said about who they are: `is` their name, or `not` who they aren't. */
export type Claim = { is: string } | { not: string } | null

const same = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase()
const NAME = "([\\p{L}][\\p{L}'’-]*)"
const START = '(?:^|[^\\p{L}])'
const END = '(?![\\p{L}])'
const NOT_ME = new RegExp(`${START}(?:jag heter|jag är|det är|det här är|du pratar|my name is|my name's|i am|i'm|this is|it's|it is)\\s+(?:ju |faktiskt |verkligen )?(?:inte|not)(?: med)?\\s+${NAME}`, 'giu')
const NAMED = new RegExp(`${START}(?:jag heter|mitt namn är|my name is|my name's)\\s+(?:ju |faktiskt )?${NAME}`, 'giu')
const I_AM = new RegExp(`${START}(?:jag är|i am|i'm|här är)\\s+(?:ju |faktiskt )?${NAME}`, 'giu')
// "Det är Maya" on its own says who's talking; "det är Maya som ska duka" is about someone.
const IT_IS = new RegExp(`${START}(?:det är|det här är|this is|it's|it is)\\s+(?:ju |faktiskt )?${NAME}${END}(?:\\s+(?:här|som pratar|here|talking|speaking))?\\s*(?:[.,!?]|$)`, 'giu')
const SMALL = new Set(['inte', 'not', 'ju', 'faktiskt', 'ingen', 'no'])

/** What `text` says about who is talking. `names`: everyone known here; `lastSaid`: what the
 *  assistant said just before, for a plain "nej" to "Är det Leo?"; `guess`: who it thinks it is. */
export function saidWho(text: string, names: string[], lastSaid = '', guess: string | null = null): Claim {
  const known = (n: string) => names.find(x => same(x, n))
  const all = (re: RegExp) => [...text.matchAll(re)].map(m => m[1])
  for (const n of all(NAMED)) if (!SMALL.has(n.toLocaleLowerCase())) return { is: known(n) ?? n }
  for (const n of [...all(I_AM), ...all(IT_IS)]) { const k = known(n); if (k) return { is: k } }
  for (const n of all(NOT_ME)) { const k = known(n); if (k) return { not: k } }
  if (guess && /^\s*(nej|nä|nope|no)(?![\p{L}])/iu.test(text)) {
    const asked = lastSaid.split(/(?<=[.!?])\s+/).some(s => s.endsWith('?')
      && new RegExp(`(?:är det|är du|pratar jag med|is it|is that|is this|are you|am i talking to)\\s+(?:du,?\\s+)?${guess.replace(/[^\p{L}\p{N} ]/gu, '.')}(?:\\s+som pratar)?\\s*(?:,[^?]*)?\\?$`, 'iu').test(s))
    if (asked) return { not: guess }
  }
  return null
}

/** What changed with one thing said:
 *  - `first`: a voice known for sure; `new`: another one than before, for sure;
 *  - `maybe`: it sounds like someone, but not surely enough to use the name;
 *  - `said`: they said who they are (the assistant heard it too);
 *  - `denied`: they said they aren't who the screen thought;
 *  - `other`: clearly not the one before, and nobody known;
 *  - `same`, `unsure`: nothing to tell; whoever was talking before still counts. */
export type SpeakerTurn =
  | { kind: 'first' | 'same' | 'said' | 'maybe' | 'denied'; name: string }
  | { kind: 'new'; name: string; before: string }
  | { kind: 'other'; before: string }
  | { kind: 'unsure' }

export class WhoTalks {
  /** Who is talking now, as far as can be told; `sure`: enough to use the name. */
  current: { name: string; sure: boolean } | null = null
  private denied = new Set<string>()
  private names: string[]
  constructor(names: string[]) { this.names = names }

  /** One thing said: how its voice compared, its words, and what the assistant said before it. */
  next({ who, scores }: VoiceFound, text = '', lastSaid = ''): SpeakerTurn {
    const before = this.current
    const claim = saidWho(text, this.names, lastSaid, before?.name ?? null)
    if (claim && 'is' in claim) {
      this.denied.delete(claim.is)
      // Their voice sounds the most like someone else's: that guess is wrong for as long as they talk.
      if (who && who.name !== claim.is) this.denied.add(who.name)
      this.current = { name: claim.is, sure: true }
      return { kind: 'said', name: claim.is }
    }
    if (claim) {
      this.denied.add(claim.not)
      if (before?.name === claim.not) this.current = null
      return { kind: 'denied', name: claim.not }
    }
    const theirs = before ? scores.find(s => s.name === before.name)?.score : undefined
    if (!who) {
      if (!before || theirs === undefined || theirs >= SAME_VOICE - NOT_THEM) return { kind: 'unsure' }
      this.current = null
      return { kind: 'other', before: before.name }
    }
    if (this.denied.has(who.name)) return { kind: 'unsure' }
    const sure = scores[0].score >= SURE_VOICE && scores[0].score - (scores[1]?.score ?? 0) >= SURE_LEAD
    if (before?.name === who.name) {
      if (before.sure || !sure) return { kind: 'same', name: who.name }
      this.current = { name: who.name, sure }
      return { kind: 'first', name: who.name }
    }
    // A maybe doesn't take over from someone it could still be, or whose voice isn't learned.
    if (!sure && before && (theirs === undefined || theirs >= SAME_VOICE)) return { kind: 'unsure' }
    this.current = { name: who.name, sure }
    if (!sure) return { kind: 'maybe', name: who.name }
    return before ? { kind: 'new', name: who.name, before: before.name } : { kind: 'first', name: who.name }
  }
}
