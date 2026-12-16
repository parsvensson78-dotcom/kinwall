// The speech models' files: fetched from a pinned address, used only with the right SHA-256, kept once.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MODEL_CACHE, loadModel, sha256, type Deps, type ModelFile } from '../src/modelFile.ts'

const good = new TextEncoder().encode('the model')
const bad = new TextEncoder().encode('something else')
const URL_ = 'https://models.example/pinned/abc123/model.onnx'
const OLD = { cache: 'old-cache', url: 'https://models.example/latest/model.onnx' }

/** Cache Storage in memory, and a fetch that counts what it was asked for. */
function world(serve: Uint8Array | number = good) {
  const stores = new Map<string, Map<string, Uint8Array>>()
  const fetched: string[] = []
  const deps: Deps = {
    caches: {
      async open(name) {
        if (!stores.has(name)) stores.set(name, new Map())
        const s = stores.get(name)!
        return {
          async match(url) { const b = s.get(url); return b ? new Response(b.slice() as Uint8Array<ArrayBuffer>) : undefined },
          async put(url, res) { s.set(url, new Uint8Array(await res.arrayBuffer())) },
          async delete(url) { return s.delete(url) },
        }
      },
    },
    async fetch(url) {
      fetched.push(url)
      return typeof serve === 'number' ? new Response('', { status: serve }) : new Response(serve.slice() as Uint8Array<ArrayBuffer>)
    },
  }
  return { deps, stores, fetched }
}

test('fetches the file once, checks it and keeps it', async () => {
  const m: ModelFile = { url: URL_, sha256: await sha256(good) }
  const w = world()
  assert.deepEqual(await loadModel(m, w.deps), good)
  assert.deepEqual(await loadModel(m, w.deps), good)
  assert.deepEqual(w.fetched, [URL_])
  assert.ok(w.stores.get(MODEL_CACHE)?.has(URL_))
})

test('a file with another SHA-256 is refused and not kept', async () => {
  const m: ModelFile = { url: URL_, sha256: await sha256(good) }
  const w = world(bad)
  await assert.rejects(loadModel(m, w.deps), /model\.onnx is not the expected file/)
  assert.equal(w.stores.get(MODEL_CACHE)?.size ?? 0, 0)
})

test('a failed download says which file and why', async () => {
  const w = world(404)
  await assert.rejects(loadModel({ url: URL_, sha256: await sha256(good) }, w.deps), /model\.onnx: 404/)
})

test('a damaged kept copy is fetched again', async () => {
  const m: ModelFile = { url: URL_, sha256: await sha256(good) }
  const w = world()
  w.stores.set(MODEL_CACHE, new Map([[URL_, bad]]))
  assert.deepEqual(await loadModel(m, w.deps), good)
  assert.deepEqual(w.fetched, [URL_])
  assert.deepEqual(w.stores.get(MODEL_CACHE)?.get(URL_), good)
})

test('the copy an earlier version kept is moved over instead of downloading it again', async () => {
  const m: ModelFile = { url: URL_, sha256: await sha256(good), older: OLD }
  const w = world()
  w.stores.set(OLD.cache, new Map([[OLD.url, good]]))
  assert.deepEqual(await loadModel(m, w.deps), good)
  assert.deepEqual(w.fetched, [])
  assert.ok(w.stores.get(MODEL_CACHE)?.has(URL_))
  assert.equal(w.stores.get(OLD.cache)?.has(OLD.url), false)
})

test('an earlier copy that is a different file is left alone and the pinned one fetched', async () => {
  const m: ModelFile = { url: URL_, sha256: await sha256(good), older: OLD }
  const w = world()
  w.stores.set(OLD.cache, new Map([[OLD.url, bad]]))
  assert.deepEqual(await loadModel(m, w.deps), good)
  assert.deepEqual(w.fetched, [URL_])
})

test('works without Cache Storage', async () => {
  const m: ModelFile = { url: URL_, sha256: await sha256(good), older: OLD }
  const fetched: string[] = []
  const deps: Deps = { async fetch(url) { fetched.push(url); return new Response(good.slice() as Uint8Array<ArrayBuffer>) } }
  assert.deepEqual(await loadModel(m, deps), good)
  assert.deepEqual(await loadModel(m, { ...deps, caches: { open: () => Promise.reject(new Error('no')) } }), good)
  assert.equal(fetched.length, 2)
})
