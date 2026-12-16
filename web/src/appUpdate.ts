import { VOICE_STORE } from './voiceCache.ts'
import { MODEL_CACHE } from './modelFile.ts'
import { isOpen } from './screenState.ts'

/** Is a freshly fetched app shell a newer build than the page showing? Only when it is Kinwall's
 * shell (it loads a script from /assets/) and that script isn't `mine`. Anything else, like Home
 * Assistant's own page answering a wrong path, says nothing about Kinwall. */
export function shellIsNewer(html: string, mine: string): boolean {
  return /<script[^>]+src="[^"]*\/assets\/[^"]+\.js"/.test(html) && !html.includes(mine)
}

/** Where this page's app shell lives: its own base, which isn't the site root behind a proxy path
 * (Home Assistant's ingress serves Kinwall under /api/hassio_ingress/<token>/). */
export const shellUrl = () => new URL('.', document.baseURI).href

/** The app didn't start (its script failed to load, e.g. a dropped connection at launch or a build
 * replaced mid-load, or it crashed): reload once to fetch it fresh. Not again within a minute, so a
 * page that keeps failing shows its Reload button instead of reloading forever. */
export function retryBoot(storage: Pick<Storage, 'getItem' | 'setItem'>, now = Date.now()): boolean {
  if (now - (Number(storage.getItem('kinwall.bootRetry')) || 0) < 60_000) return false
  storage.setItem('kinwall.bootRetry', String(now))
  return true
}

/** How long a wall screen must sit untouched before it reloads into a newer build. */
export const RELOAD_IDLE_MS = 2 * 60 * 1000

/** How often to look for a newer build: a wall screen soon after a deploy, anything else now and then. */
export function updateCheckEvery(wall: boolean): number {
  return wall ? 2 * 60 * 1000 : 10 * 60 * 1000
}

/** A wall screen with a newer build waiting reloads itself once nobody has used it for a while and
 * nothing is in progress (`busy`: a call with the assistant, an open sheet, cooking or shopping
 * mode, an activity, a text field). Phones and computers get the tap-to-reload banner instead. */
export function reloadsItself({ wall, idleFor, busy }: { wall: boolean; idleFor: number; busy: boolean }): boolean {
  return wall && !busy && idleFor >= RELOAD_IDLE_MS
}

/** Something on screen that a reload would interrupt. */
export function screenBusy(): boolean {
  const field = document.activeElement
  if (field instanceof HTMLElement && field.closest('input, textarea, [contenteditable]')) return true
  if (location.hash.startsWith('#/activities/') || location.hash.startsWith('#/authorize') || /^#\/lists\/[^/]+\/shop/.test(location.hash)) return true
  return isOpen('sheet') || isOpen('talk') || !!document.querySelector('.cook-mode, .shop-mode')
}

/** Cache Storage that Reload empties: everything but the assistant's recorded lines (voiceCache.ts),
 * which aren't part of the build and each took seconds to make, and the speech models (modelFile.ts),
 * a fixed version checked on every load, about 100 MB to fetch again. */
export const dropsOnReload = (name: string) => name !== VOICE_STORE && name !== MODEL_CACHE

/** Loads the latest build now, also on a device stuck on an old one: iOS can keep the page alive in
 * memory, and a plain reload may be served from HTTP cache. Drops Cache Storage (all but the recorded
 * lines, dropsOnReload), re-checks the service worker (kept: push notifications run through it),
 * re-fetches the page bypassing the cache, then loads it under a fresh URL. Keeps the stored key and
 * preferences. */
export async function hardReload(): Promise<void> {
  try {
    if ('caches' in window) await Promise.all((await caches.keys()).filter(dropsOnReload).map(k => caches.delete(k)))
    if ('serviceWorker' in navigator) await Promise.all((await navigator.serviceWorker.getRegistrations()).map(r => r.update().catch(() => {})))
    await fetch(location.pathname, { cache: 'reload' })
  } catch { /* best effort - reload regardless */ }
  const url = new URL(location.href)
  url.searchParams.set('v', Date.now().toString(36))
  location.replace(url.toString())
}

const QUIET_RELOAD_KEY = 'kinwall.quietReload'

/** Reloads into the new build without anyone having touched the screen: the picture frame (and the
 * clock) come straight back instead of the page load counting as a touch. */
export function reloadQuietly(storage: Pick<Storage, 'setItem'> = sessionStorage, now = Date.now()): void {
  try { storage.setItem(QUIET_RELOAD_KEY, String(now)) } catch { /* storage blocked: a plain reload */ }
  location.reload()
}

/** Did this page just come from reloadQuietly()? Asked once, as the page loads. */
export function cameBackQuietly(storage: Pick<Storage, 'getItem' | 'removeItem'> = sessionStorage, now = Date.now()): boolean {
  try {
    const at = Number(storage.getItem(QUIET_RELOAD_KEY)) || 0
    storage.removeItem(QUIET_RELOAD_KEY)
    return now - at < 60_000
  } catch { return false }
}
