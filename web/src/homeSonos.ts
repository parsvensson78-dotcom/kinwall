// Sonos speakers through the home network. Spotify won't let apps start music on Sonos speakers, and
// Sonos' own cloud only plays favorites, but on the home network a Sonos speaker plays any Spotify
// album, playlist or song. A small helper on the wall screen's computer (node-sonos-http-api, see
// docs/integrations/sonos.md) speaks that local protocol; the browser talks to it on localhost.
// Chrome asks once whether this site may reach devices on the local network.

import { fireplaceTv, noteFireplace, readFireplace } from './fireplace.ts'

export const HOME_SONOS = 'http://localhost:5005'

/** For the assistant's log when no helper answered on this computer (English, like the log). */
export const NO_HELPER = 'The helper on this computer did not answer.'

export type HomeMusic = { room: string; uri: string; kind: string; name: string; by: string | null }
type Zone = { coordinator: { roomName: string; state?: { playbackState?: string } }; members: { roomName: string }[] }

/** Letters and digits only, lowercase: "Kök + 1" and "köket" compare as "kök1" and "köket". */
const key = (s: string) => s.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}]/gu, '')
const letters = (s: string) => key(s).replace(/\p{N}+/gu, '')

/** The room on the local system that matches what was said ("köket" finds "Kök"); without a room,
 *  the one that's playing or the only one. */
export function pickHomeRoom(rooms: { name: string; playing: boolean }[], said: string): string | null {
  const want = key(said)
  if (want) {
    const w = letters(said)
    return (rooms.find(r => key(r.name) === want)
      ?? rooms.find(r => key(r.name).startsWith(want) || want.startsWith(key(r.name)))
      ?? rooms.find(r => { const k = letters(r.name); return k.length >= 3 && w.length >= 3 && (k.startsWith(w) || w.startsWith(k)) }))?.name ?? null
  }
  return rooms.find(r => r.playing)?.name ?? (rooms.length === 1 ? rooms[0].name : null)
}

/** The local Sonos protocol wants playlists as spotify:user:spotify:playlist:… */
export function homeUri(uri: string): string {
  return uri.startsWith('spotify:playlist:') ? 'spotify:user:spotify:' + uri.slice('spotify:'.length) : uri
}

async function local(path: string, ms = 4000): Promise<Response> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), ms)
  try {
    // targetAddressSpace tells Chrome this is a local address, so the http URL is allowed from https.
    return await fetch(HOME_SONOS + path, { mode: 'cors', signal: ctl.signal, targetAddressSpace: 'loopback' } as RequestInit)
  } finally { clearTimeout(timer) }
}

/** The rooms the helper sees, or null when there's no helper (or Chrome said no). */
export async function homeRooms(): Promise<{ name: string; playing: boolean }[] | null> {
  // Twice: the helper can be slow to answer while it looks for the speakers.
  for (const ms of [5000, 8000]) {
    try {
      const res = await local('/zones', ms)
      if (!res.ok) continue
      const zones = (await res.json()) as Zone[]
      return zones.flatMap(z => z.members.map(m => ({ name: m.roomName, playing: z.coordinator.state?.playbackState === 'PLAYING' })))
    } catch { /* try once more */ }
  }
  return null
}

/** What the room's speaker is doing (PLAYING, TRANSITIONING, STOPPED, PAUSED_PLAYBACK), or null when
 *  the helper didn't say. */
async function roomState(room: string): Promise<string | null> {
  try {
    const res = await local(`/${encodeURIComponent(room)}/state`, 3000)
    if (!res.ok) return null
    const state = ((await res.json()) as { playbackState?: unknown }).playbackState
    return typeof state === 'string' ? state : null
  } catch { return null }
}

/** Asks `read` until the speaker plays, about half a second apart, `tries` times at most. PLAYING as
 *  soon as it plays; otherwise the last state it said, or null when it never said one. */
export async function waitUntilPlaying(
  read: () => Promise<string | null>,
  tries = 12,
  sleep: (ms: number) => Promise<unknown> = ms => new Promise(done => setTimeout(done, ms)),
): Promise<string | null> {
  let last: string | null = null
  for (let i = 0; i < tries; i++) {
    if (i) await sleep(500)
    const state = await read()
    if (state === 'PLAYING') return state
    if (state) last = state
  }
  return last
}

/** Starts the music in the room. What happened, in words for the assistant, or null when this
 *  screen has no helper (the server's answer stands). */
export async function playAtHome(music: HomeMusic): Promise<string | null> {
  const rooms = await homeRooms()
  if (!rooms) return null
  const room = pickHomeRoom(rooms, music.room)
  if (!room) return 'Error: which room? The speakers are: ' + rooms.map(r => r.name).join(', ') + '.'
  try {
    const res = await local(`/${encodeURIComponent(room)}/spotify/now/${encodeURIComponent(homeUri(music.uri))}`, 8000)
    if (!res.ok) return 'Error: the speaker in ' + room + " didn't start the music. Is Spotify added in the Sonos app?"
  } catch { return 'Error: the speaker in ' + room + " didn't answer." }
  // The speaker says ok as soon as it has the music queued, even when Spotify won't stream it (the
  // account playing somewhere else, or signed out in the Sonos app). Only "playing" counts.
  const state = await waitUntilPlaying(() => roomState(room))
  if (state && state !== 'PLAYING') {
    return 'Error: the speaker in ' + room + ' took the music but stayed silent (it says ' + state + '). ' +
      'Spotify may be playing on another device with the same account, or Spotify needs signing in again in the Sonos app. Tell them it did not start, and why it might be.'
  }
  // Model-facing, so English and not translated.
  return 'Playing ' + music.kind + ' "' + music.name + '"' + (music.by ? ' by ' + music.by : '') + ' in ' + room + '.'
}

// TVs: a Chromecast is reached the same way, through the cast helper (scripts/windows/kinwall-cast.py)
// on localhost:5006. `url` empty stops what the TV casts.
export const HOME_CAST = 'http://localhost:5006'
export type HomeCast = { room: string; url: string }

async function castHelper(path: string, ms: number): Promise<Response> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), ms)
  try {
    return await fetch(HOME_CAST + path, { mode: 'cors', signal: ctl.signal, targetAddressSpace: 'loopback' } as RequestInit)
  } finally { clearTimeout(timer) }
}

/** The TV for what was said: "vardagsrummet" finds "Vardagsrum TV" (a word of its name), and with one
 *  TV it's always that one. */
export function pickTv(tvs: string[], said: string): string | null {
  if (tvs.length === 1) return tvs[0]
  const hit = pickHomeRoom(tvs.map(name => ({ name, playing: false })), said)
  if (hit || !said.trim()) return hit
  const w = letters(said)
  return tvs.find(tv => tv.split(/\s+/).some(part => { const k = letters(part); return k.length >= 4 && w.length >= 4 && (k.startsWith(w) || w.startsWith(k)) })) ?? null
}

/** The TVs the cast helper finds on the home network, or null when this screen has none. */
export async function castTvs(): Promise<string[] | null> {
  try {
    const res = await castHelper('/devices', 8000)
    if (!res.ok) return null
    return (await res.json()) as string[]
  } catch { return null }
}

/** Puts `url` on the TV, or stops it when `url` is empty. null when it worked, else why not (English,
 *  for the assistant). A lit or stopped fireplace is remembered for the button (fireplace.ts). */
export async function castOnTv(tv: string, url: string): Promise<string | null> {
  try {
    const q = '?device=' + encodeURIComponent(tv) + (url ? '&url=' + encodeURIComponent(url) : '')
    const res = await castHelper((url ? '/play' : '/stop') + q, 20000)
    if (!res.ok) {
      const why = await res.json().then((j: { error?: string }) => j.error ?? '', () => '')
      return 'Error: the TV ' + tv + " didn't start it" + (why ? ' (' + String(why).slice(0, 150) + ')' : '') + '.'
    }
  } catch { return 'Error: the TV ' + tv + " didn't answer." }
  noteFireplace(tv, !!url)
  return null
}

/** Puts the video on the room's TV (or stops it). What happened, in words for the assistant, or
 *  null when this screen has no cast helper (the server's answer stands). */
export async function castAtHome(cast: HomeCast): Promise<string | null> {
  const tvs = await castTvs()
  if (!tvs) return null
  if (!tvs.length) return 'Error: no TV with a Chromecast answered on the home network.'
  const tv = pickTv(tvs, cast.room) ?? (cast.room.trim() ? null : fireplaceTv(tvs, readFireplace().tv))
  if (!tv) return 'Error: which TV? The TVs are: ' + tvs.join(', ') + '.'
  const failed = await castOnTv(tv, cast.url)
  if (failed) return failed
  return cast.url ? 'The fireplace is on, on ' + tv + '.' : 'Stopped ' + tv + '.'
}
