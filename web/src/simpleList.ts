import { itemKey } from './itemSuggest.ts'
import type { ItemSuggestion } from './types.ts'

type Named = { id: string; title: string; done: boolean; doneAt: string | null }

/** The item already on the list with this name (same key as the catalog: case, spacing, simple
 * plurals), an open one before a checked one. A simple list picks it up instead of adding another. */
export function findSame<T extends Named>(items: T[], title: string): T | undefined {
  if (!title.trim()) return undefined
  const key = itemKey(title)
  const same = items.filter(i => itemKey(i.title) === key)
  return same.find(i => !i.done) ?? same[0]
}

/** What the add box suggests on a simple list: its checked items first, newest first, marked with
 * `checkedLabel`, then the catalog's names that aren't one of them. */
export function simpleSuggestions(items: Named[], catalog: ItemSuggestion[], checkedLabel: string): ItemSuggestion[] {
  const checked = items.filter(i => i.done).sort((a, b) => (b.doneAt ?? '').localeCompare(a.doneAt ?? ''))
  const seen = new Set<string>()
  const out: ItemSuggestion[] = []
  for (const i of checked) {
    const key = itemKey(i.title)
    if (seen.has(key)) continue
    seen.add(key); out.push({ title: i.title, key, uses: 0, category: checkedLabel })
  }
  return [...out, ...catalog.filter(s => !seen.has(s.key))]
}
