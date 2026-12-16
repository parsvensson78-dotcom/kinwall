import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cameBackQuietly, dropsOnReload, reloadsItself, retryBoot, shellIsNewer, updateCheckEvery } from '../src/appUpdate.ts'
import { MODEL_CACHE } from '../src/modelFile.ts'
import { VOICE_STORE } from '../src/voiceCache.ts'

const shell = (name: string) => `<!doctype html><script type="module" crossorigin src="./assets/${name}"></script>`

test('a new build shows the update banner, the same build does not', () => {
  assert.equal(shellIsNewer(shell('index-new.js'), 'index-old.js'), true)
  assert.equal(shellIsNewer(shell('index-old.js'), 'index-old.js'), false)
})

test("another app's page (Home Assistant answering /) is never an update", () => {
  assert.equal(shellIsNewer('<!doctype html><title>Home Assistant</title><script src="/frontend_latest/core.js"></script>', 'index-old.js'), false)
  assert.equal(shellIsNewer('', 'index-old.js'), false)
})

test('a failed start reloads once, then not again within a minute', () => {
  const m = new Map<string, string>()
  const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) } }
  assert.equal(retryBoot(store, 1_000_000), true)
  assert.equal(retryBoot(store, 1_030_000), false)
  assert.equal(retryBoot(store, 1_061_000), true)
})

test('a wall screen with a new build waiting reloads only once nobody has used it for two minutes', () => {
  assert.equal(reloadsItself({ wall: true, idleFor: 2 * 60_000, busy: false }), true)
  assert.equal(reloadsItself({ wall: true, idleFor: 60_000, busy: false }), false)
})

test('never mid-call with Konrad, in an open sheet or in cooking or shopping mode', () => {
  assert.equal(reloadsItself({ wall: true, idleFor: 60 * 60_000, busy: true }), false)
})

test("a phone or computer never reloads itself: it gets the tap-to-reload banner", () => {
  assert.equal(reloadsItself({ wall: false, idleFor: 60 * 60_000, busy: false }), false)
})

test('a wall screen looks for a new build more often than a phone', () => {
  assert.ok(updateCheckEvery(true) < updateCheckEvery(false))
  assert.ok(updateCheckEvery(true) <= 2 * 60_000)
})

test('after reloading itself the picture frame comes straight back, but only right after', () => {
  const m = new Map<string, string>()
  const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) }, removeItem: (k: string) => { m.delete(k) } }
  assert.equal(cameBackQuietly(store, 1_000_000), false)
  m.set('kinwall.quietReload', '1000000')
  assert.equal(cameBackQuietly(store, 1_010_000), true)
  assert.equal(cameBackQuietly(store, 1_020_000), false) // asked once
  m.set('kinwall.quietReload', '1000000')
  assert.equal(cameBackQuietly(store, 1_200_000), false)
})

test("Reload empties the stored files but keeps the assistant's recorded lines (each took seconds to make)", () => {
  assert.equal(dropsOnReload('workbox-precache-v2'), true)
  assert.equal(dropsOnReload('kinwall-voice-v2'), true, 'an old recording store goes')
  assert.equal(dropsOnReload(VOICE_STORE), false)
})

test('Reload keeps the speech models (about 100 MB, a fixed version, not part of the app)', () => {
  assert.equal(dropsOnReload(MODEL_CACHE), false)
  assert.equal(dropsOnReload('transformers-cache'), true, 'the old library store goes once moved over')
})
