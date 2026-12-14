// An in-memory copy of the last answer to each read (api.ts cachedGet), so going back to a screen
// shows what it showed a moment ago at once instead of a blank or a spinner while the same data
// comes back over the network. api.ts still asks the server in the background and, when the
// answer has changed, tells the app to refresh. Any change made here, or a change the server
// reports (usePoll), forgets everything, so a screen never opens with data from before a save.
// Pure (time passed in), so it's tested in test/viewMemo.test.ts.

export type ViewMemo = ReturnType<typeof createViewMemo>

export function createViewMemo(maxAgeMs = 10 * 60_000) {
  const kept = new Map<string, { value: unknown; json: string; at: number }>()
  let gen = 0
  return {
    /** Changes on every forget(); pass it to put() to drop an answer that was asked for before one. */
    generation: () => gen,
    get<T>(key: string, now: number): { value: T; age: number } | undefined {
      const e = kept.get(key)
      if (!e) return undefined
      if (now - e.at > maxAgeMs) { kept.delete(key); return undefined }
      return { value: e.value as T, age: now - e.at }
    },
    /** Keeps the answer; true when it differs from the one kept before (or there was none). */
    put(key: string, value: unknown, askedAt: number, now: number): boolean {
      if (askedAt !== gen) return false
      let json: string
      try { json = JSON.stringify(value) } catch { return false }
      const before = kept.get(key)
      kept.set(key, { value, json, at: now })
      return !before || before.json !== json
    },
    forget() { gen++; kept.clear() },
  }
}
