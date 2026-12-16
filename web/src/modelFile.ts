// A model file for the screen's speech models, fetched from a pinned address and used only when its
// SHA-256 is the one written here, then kept in this browser's Cache Storage so it's fetched once.
// A copy kept by the library the screen used before (transformers.js) is moved over when it checks out.

export type ModelFile = {
  /** Where it's fetched from: an address that never changes (a pinned version or commit). */
  url: string
  sha256: string
  /** Where an earlier version of the app kept the same file, to reuse it instead of downloading it again. */
  older?: { cache: string; url: string }
}

export const MODEL_CACHE = 'kinwall-models-v1'

type Store = { match(url: string): Promise<Response | undefined>; put(url: string, res: Response): Promise<void>; delete(url: string): Promise<boolean> }
export type Deps = {
  caches?: { open(name: string): Promise<Store> }
  fetch: (url: string) => Promise<Response>
}

export async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

async function open(deps: Deps, name: string): Promise<Store | null> {
  try { return (await deps.caches?.open(name)) ?? null } catch { return null } // no Cache Storage (private window, old browser)
}

async function kept(store: Store | null, url: string, hash: string): Promise<Uint8Array | null> {
  try {
    const res = await store?.match(url)
    if (!res) return null
    const bytes = new Uint8Array(await res.arrayBuffer())
    if (await sha256(bytes) === hash) return bytes
    await store?.delete(url) // damaged or a different file: fetch it again
  } catch { /* fetch it instead */ }
  return null
}

export async function loadModel(m: ModelFile, deps: Deps = { caches: globalThis.caches, fetch: u => globalThis.fetch(u) }): Promise<Uint8Array> {
  const name = m.url.slice(m.url.lastIndexOf('/') + 1)
  const store = await open(deps, MODEL_CACHE)
  const keep = async (bytes: Uint8Array) => { try { await store?.put(m.url, new Response(bytes as Uint8Array<ArrayBuffer>)) } catch { /* used without keeping it */ } }

  const ours = await kept(store, m.url, m.sha256)
  if (ours) return ours

  if (m.older) {
    const old = await open(deps, m.older.cache)
    const bytes = await kept(old, m.older.url, m.sha256)
    if (bytes) {
      await keep(bytes)
      try { await old?.delete(m.older.url) } catch { /* left where it was */ }
      return bytes
    }
  }

  const res = await deps.fetch(m.url)
  if (!res.ok) throw new Error(name + ': ' + res.status)
  const bytes = new Uint8Array(await res.arrayBuffer())
  if (await sha256(bytes) !== m.sha256) throw new Error(name + ' is not the expected file')
  await keep(bytes)
  return bytes
}
