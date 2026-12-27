// The demo's Sonos (VITE_MOCK=1): three rooms and a few favorites, in memory, nothing sent anywhere.
// Answers the same paths as server/src/routes/sonos.ts.
import { regroup, type SonosFavorite, type SonosRoom, type SonosStatus } from './sonos.ts'

let connected = true
let rooms: SonosRoom[] = [
  { id: 'RINCON_DEMO1:1', name: 'Kitchen', playback: 'playing', volume: 25, muted: false, fixedVolume: false, speakers: ['Kitchen'], members: [{ id: 'p1', name: 'Kitchen' }],
    track: { title: 'Saturday Pancakes', artist: 'The Demo Band', album: 'Breakfast Songs', image: null, source: 'Family mix' } },
  { id: 'RINCON_DEMO2:1', name: 'Living room', playback: 'paused', volume: 35, muted: false, fixedVolume: false, speakers: ['Living room'], members: [{ id: 'p2', name: 'Living room' }], track: null },
  { id: 'RINCON_DEMO3:1', name: 'Bedroom', playback: 'idle', volume: 15, muted: false, fixedVolume: false, speakers: ['Bedroom'], members: [{ id: 'p3', name: 'Bedroom' }], track: null },
]
const favorites: SonosFavorite[] = [
  { id: 'f1', name: 'Family mix', description: 'Playlist', image: null },
  { id: 'f2', name: 'Morning radio', description: 'Radio station', image: null },
  { id: 'f3', name: 'Bedtime songs', description: 'Playlist', image: null },
]

export async function mockSonosRequest(path: string, opts: RequestInit): Promise<unknown> {
  const method = opts.method ?? 'GET'
  const body = typeof opts.body === 'string' ? JSON.parse(opts.body) : {}
  if (path === 'api/sonos' && method === 'GET') {
    return { state: connected ? 'ready' : 'off', rooms: connected ? structuredClone(rooms) : [], redirectUri: 'https://kinwall.example/api/sonos/callback' } satisfies SonosStatus
  }
  if (path === 'api/sonos' && method === 'DELETE') { connected = false; return { ok: true } }
  if (path === 'api/sonos/connect') { connected = true; return { url: '#/settings?tab=calendars&sonos=connected' } }
  if (path === 'api/sonos/favorites') return { favorites }
  const m = path.match(/^api\/sonos\/rooms\/([^/]+)\/([a-z]+)$/)
  const room = m && rooms.find(r => r.id === decodeURIComponent(m[1]))
  if (!m || !room) throw new Error('That room is gone.')
  const action = m[2]
  if (action === 'speakers') {
    const roomId = `${room.id.split(':')[0]}:${Number(room.id.split(':')[1]) + 1}`
    rooms = regroup(rooms, room.id, body.speakerIds, roomId).map(r => (r.id.startsWith('leaving-') ? { ...r, id: `RINCON_${r.members[0].id}:1`, volume: 20 } : r))
    return { ok: true, roomId }
  }
  if (action === 'volume') {
    if (typeof body.volume === 'number') room.volume = body.volume
    if (typeof body.delta === 'number') room.volume = Math.min(100, Math.max(0, (room.volume ?? 0) + body.delta))
    if (typeof body.muted === 'boolean') room.muted = body.muted
  } else if (action === 'favorite') {
    const f = favorites.find(x => x.id === body.favoriteId)
    room.playback = 'playing'
    room.track = { title: f?.name ?? 'Favorite', artist: null, album: null, image: null, source: f?.description ?? null }
  } else if (action === 'play') room.playback = 'playing'
  else if (action === 'pause') room.playback = 'paused'
  else if (action === 'toggle') room.playback = room.playback === 'playing' ? 'paused' : 'playing'
  else if (action === 'next' || action === 'previous') room.track = room.track && { ...room.track, title: action === 'next' ? 'Next song' : 'Last song' }
  return { ok: true }
}
