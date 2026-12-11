// Sonos speakers through the home network. Spotify won't let apps start music on Sonos speakers, and
// Sonos' own cloud only plays favorites, but on the home network a Sonos speaker plays any Spotify
// album, playlist or song. A small helper on the wall screen's computer (node-sonos-http-api, see
// docs/integrations/sonos.md) speaks that local protocol; the browser talks to it on localhost.
// Chrome asks once whether this site may reach devices on the local network.

export const HOME_SONOS = 'http://localhost:5005'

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
  try {
    const res = await local('/zones', 3000)
    if (!res.ok) return null
    const zones = (await res.json()) as Zone[]
    return zones.flatMap(z => z.members.map(m => ({ name: m.roomName, playing: z.coordinator.state?.playbackState === 'PLAYING' })))
  } catch { return null }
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
  // Model-facing, so English and not translated.
  return 'Playing ' + music.kind + ' "' + music.name + '"' + (music.by ? ' by ' + music.by : '') + ' in ' + room + '.'
}
