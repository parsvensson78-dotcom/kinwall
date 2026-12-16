// "Hur funkar det?" (Explainers.tsx): the explanations that ship with the app, links that open one,
// ages and order. Pure (test/explainers.test.ts); making one is in explainerMaking.ts.
import type { Explainer } from './api.ts'
import { hashPath, hashQuery } from './hashQuery.ts'

/** One that ships with the app: a page in web/public/hur-funkar-det, shown in the same sandbox. */
export type BuiltIn = { id: string; title: string; question: string; age: number; file: string; lang: 'sv' | 'en' }

// Content, not UI copy: each page is in its own language (the first ones were drawn in claude.ai).
export const BUILT_IN: BuiltIn[] = [
  { id: 'varfor-ramlar-allt-ner', title: 'Varför ramlar allt ner?', question: 'Varför ramlar allt ner?', age: 6, file: 'hur-funkar-det/varfor-ramlar-allt-ner.html', lang: 'sv' },
  { id: 'jordens-gravitation', title: 'Jordens gravitation', question: 'Hur funkar gravitationen?', age: 12, file: 'hur-funkar-det/jordens-gravitation.html', lang: 'sv' },
  { id: 'inuti-en-bilmotor', title: 'Inuti en bilmotor', question: 'Hur funkar en bilmotor?', age: 12, file: 'hur-funkar-det/inuti-en-bilmotor.html', lang: 'sv' },
]

export const EXPLAIN_PATH = '#/activities/explain'
/** A link that opens one explanation (the voice assistant sends the screen there). */
export const explainLink = (id: string) => `${EXPLAIN_PATH}?${new URLSearchParams({ id }).toString()}`
/** The explanation a link asks for, or null on the list. */
export function readExplainLink(hash: string): string | null {
  if (hashPath(hash) !== EXPLAIN_PATH) return null
  return hashQuery(hash).get('id') || null
}

/** Ages to pick from when asking for a new one: the children's, then grown-ups. */
export const AGES = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 18]
/** The age a family member is on `today` (YYYY-MM-DD) from a birthday with a year, else null. */
export function ageOn(birthday: string | null | undefined, today: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthday ?? '')
  if (!m) return null
  const [y, mo, d] = [Number(today.slice(0, 4)), today.slice(5, 7), today.slice(8, 10)]
  const age = y - Number(m[1]) - (`${mo}-${d}` < `${m[2]}-${m[3]}` ? 1 : 0)
  return age >= 0 && age < 130 ? age : null
}

/** Newest first; one that's being made shows first of all. */
export function sortExplainers(list: Explainer[]): Explainer[] {
  const rank = (e: Explainer) => (e.status === 'making' || e.status === 'waiting' ? 0 : 1)
  return [...list].sort((a, b) => rank(a) - rank(b) || b.createdAt.localeCompare(a.createdAt))
}
