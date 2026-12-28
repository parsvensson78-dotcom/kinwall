// The talk this screen just had, for the next one to go on from. A call closes after a few quiet
// seconds, so "Hej Konrad, and how old is she?" a minute later is a new call that knew nothing of the
// last. Kept in memory only, for a few minutes, and sent along when the next call starts.
import type { TalkLine } from './api.ts'

/** How long after a talk the next one still goes on from it. */
export const GOES_ON_MS = 10 * 60_000
const LINES = 24
const CHARS = 500

export type LastTalk = { endedAt: number; lines: TalkLine[] }

/** What the next call should know was just said: nothing once the last talk is too long ago. */
export const earlierLines = (last: LastTalk | null, now: number): TalkLine[] =>
  last && now - last.endedAt < GOES_ON_MS ? last.lines : []

/** The last talk once this one ended: with the one before it, when this went on from that. */
export const talkEnded = (last: LastTalk | null, talk: TalkLine[], now: number, startedAt = now): LastTalk | null => {
  const said = talk.filter(l => l.text.trim())
  // Nobody said anything (it only woke): what was said before still counts, from when it was said.
  if (!said.some(l => l.role === 'user')) return last
  return { endedAt: now, lines: [...earlierLines(last, startedAt), ...said].slice(-LINES).map(l => ({ role: l.role, text: l.text.slice(0, CHARS) })) }
}
