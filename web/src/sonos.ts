// Sonos on the family's screens (server/src/routes/sonos.ts): the shapes the server sends, and the
// small decisions the card and the sheet share. Kept free of React so web/test can check them.

export type SonosPlayback = 'playing' | 'paused' | 'idle' | 'buffering'
export type SonosTrack = { title: string; artist: string | null; album: string | null; image: string | null; source: string | null }
export type SonosSpeaker = { id: string; name: string }
export type SonosRoom = {
  id: string
  name: string
  playback: SonosPlayback
  volume: number | null
  muted: boolean
  fixedVolume: boolean
  speakers: string[]
  members: SonosSpeaker[]
  track: SonosTrack | null
}
export type SonosStatus = {
  state: 'unavailable' | 'off' | 'ready' | 'reconnect'
  rooms: SonosRoom[]
  unreachable?: boolean
  redirectUri?: string
}
export type SonosFavorite = { id: string; name: string; description: string | null; image: string | null }
export type SonosAction = 'play' | 'pause' | 'toggle' | 'next' | 'previous'

export const VOLUME_STEP = 5
export const POLL_MS = 15_000
export const QUIET_POLL_MS = 60_000

const ROOM_KEY = 'kinwall.sonosRoom'

/** The room this screen last played or changed, by name (ids change when speakers regroup). */
export function savedRoomName(): string | null {
  try { return localStorage.getItem(ROOM_KEY) } catch { return null }
}
export function saveRoomName(name: string) {
  try { localStorage.setItem(ROOM_KEY, name) } catch { /* private mode: fine */ }
}

export const isPlaying = (r: SonosRoom) => r.playback === 'playing' || r.playback === 'buffering'

/** The room the wall's card shows: the one this screen used last if it's playing, else any room
 * that's playing, else the one used last, else the first. */
export function mainRoom(rooms: SonosRoom[], saved: string | null): SonosRoom | null {
  const mine = saved ? rooms.find(r => r.name === saved) : undefined
  if (mine && isPlaying(mine)) return mine
  return rooms.find(isPlaying) ?? mine ?? rooms[0] ?? null
}

/** The volume after a step up or down, within 0–100. */
export function stepVolume(volume: number | null, delta: number): number {
  return Math.min(100, Math.max(0, (volume ?? 0) + delta))
}

/** A room as it will look once an action lands, so a tap shows at once. */
export function afterAction(room: SonosRoom, action: SonosAction): SonosRoom {
  if (action === 'play') return { ...room, playback: 'playing' }
  if (action === 'pause') return { ...room, playback: 'paused' }
  if (action === 'toggle') return { ...room, playback: isPlaying(room) ? 'paused' : 'playing' }
  return room
}

/** "Song – Artist", or just the title. */
export function trackLine(track: SonosTrack | null): string | null {
  if (!track) return null
  return track.artist ? `${track.title} – ${track.artist}` : track.title
}

/** Every speaker in the home, by name, whatever room it plays in now. */
export const allSpeakers = (rooms: SonosRoom[]): SonosSpeaker[] =>
  rooms.flatMap(r => r.members).sort((a, b) => a.name.localeCompare(b.name))

const withMembers = (r: SonosRoom, members: SonosSpeaker[]): SonosRoom => ({
  ...r, members, speakers: members.map(m => m.name),
  name: members.length > 1 ? `${members[0].name} + ${members.length - 1}` : members[0].name, // as Sonos names groups
})

/** The rooms as they'll look once `roomId` has exactly these speakers (and the id `newId`), so
 * grouping shows at once: the next check with Sonos fills in the volumes. */
export function regroup(rooms: SonosRoom[], roomId: string, speakerIds: string[], newId: string): SonosRoom[] {
  const room = rooms.find(r => r.id === roomId)
  if (!room) return rooms
  const want = new Set(speakerIds)
  const kept = room.members.filter(m => want.has(m.id))
  const joining = rooms.filter(r => r !== room).flatMap(r => r.members).filter(m => want.has(m.id))
  if (kept.length + joining.length === 0) return rooms
  return rooms.flatMap(r => {
    if (r === room) {
      const out = r.members.filter(m => !want.has(m.id))
      return [
        { ...withMembers(r, [...kept, ...joining]), id: newId },
        ...out.map(m => withMembers({ ...r, id: `leaving-${m.id}`, playback: 'idle' as const, volume: null, muted: false, track: null }, [m])),
      ]
    }
    const left = r.members.filter(m => !want.has(m.id))
    if (left.length === r.members.length) return [r]
    return left.length ? [withMembers(r, left)] : []
  }).sort((a, b) => a.name.localeCompare(b.name))
}
