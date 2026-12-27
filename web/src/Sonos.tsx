// Sonos on the family's screens (server/src/routes/sonos.ts): a small "now playing" card with a
// big play/pause button for the wall's day column and the Board's clock, and a sheet with every room
// (play, pause, skip, volume, which speakers play together) and the family's Sonos favorites. Shows nothing until a grown-up has
// connected Sonos in Settings → Calendars.
import { useCallback, useEffect, useRef, useState } from 'react'
import Sheet from './Sheet.tsx'
import { useCloseWhenIdle } from './useCloseWhenIdle.ts'
import { Choose } from './PickField.tsx'
import { CheckRow, announce } from './a11y.tsx'
import { api } from './api.ts'
import { useApp } from './AppContext.tsx'
import { t } from './i18n.ts'
import { resting, whenAwake } from './screenState.ts'
import {
  POLL_MS, QUIET_POLL_MS, VOLUME_STEP, afterAction, allSpeakers, isPlaying, mainRoom, regroup, saveRoomName, savedRoomName, stepVolume, trackLine,
  type SonosAction, type SonosFavorite, type SonosRoom, type SonosStatus,
} from './sonos.ts'

// The last answer, so going back to Home draws this card with the rest (it's checked again at once).
let shown: { status: SonosStatus; at: number } | null = null

/** Sonos's state, checked every 15 seconds while the page is in sight. */
function useSonos() {
  const [status, setStatus] = useState<SonosStatus | null>(() => (shown && Date.now() - shown.at < 10 * 60_000 ? shown.status : null))
  const alive = useRef(true)
  const last = useRef({ at: 0, quiet: false })
  const loaded = useRef(false) // the first check always runs, so the board is ready when the screensaver goes
  const refresh = useCallback(() => {
    if (document.hidden || (resting() && loaded.current)) return // under a screensaver: caught up when it goes
    last.current.at = Date.now()
    api.getSonos().then(s => {
      shown = { status: s, at: Date.now() }
      if (!alive.current) return
      loaded.current = true
      last.current.quiet = s.state !== 'ready' || !s.rooms.some(isPlaying)
      setStatus(s)
    }).catch(() => { /* offline: keep what's shown */ })
  }, [])
  useEffect(() => {
    alive.current = true
    refresh()
    // Every 15 seconds while music plays; once a minute while every room is quiet or Sonos isn't set up.
    const id = setInterval(() => { if (!last.current.quiet || Date.now() - last.current.at >= QUIET_POLL_MS) refresh() }, POLL_MS)
    document.addEventListener('visibilitychange', refresh)
    const stopWaiting = whenAwake(refresh)
    return () => { alive.current = false; clearInterval(id); stopWaiting(); document.removeEventListener('visibilitychange', refresh) }
  }, [refresh])
  const patchRoom = useCallback((id: string, f: (r: SonosRoom) => SonosRoom) => {
    setStatus(s => s && { ...s, rooms: s.rooms.map(r => (r.id === id ? f(r) : r)) })
  }, [])
  const patchRooms = useCallback((f: (rooms: SonosRoom[]) => SonosRoom[]) => setStatus(s => s && { ...s, rooms: f(s.rooms) }), [])
  return { status, refresh, patchRoom, patchRooms }
}

type Controls = ReturnType<typeof useControls>
/** Taps on play, skip and volume: shown at once, sent to Sonos, checked again a moment later. */
function useControls({ patchRoom, patchRooms, refresh }: Pick<ReturnType<typeof useSonos>, 'patchRoom' | 'patchRooms' | 'refresh'>) {
  const { toast } = useApp()
  const later = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(later.current), [])
  const settle = () => { clearTimeout(later.current); later.current = setTimeout(refresh, 1200) }
  const fail = () => { toast(t("Sonos didn't answer. Try again in a moment."), true); refresh() }
  return {
    action: (room: SonosRoom, action: SonosAction) => {
      saveRoomName(room.name)
      patchRoom(room.id, r => afterAction(r, action))
      api.sonosAction(room.id, action).then(settle, fail)
    },
    volume: (room: SonosRoom, delta: number) => {
      saveRoomName(room.name)
      const next = stepVolume(room.volume, delta)
      patchRoom(room.id, r => ({ ...r, volume: next, muted: false }))
      announce(t('Volume {n}', { n: next }))
      api.sonosVolume(room.id, room.muted ? { volume: next, muted: false } : { volume: next }).then(settle, fail)
    },
    mute: (room: SonosRoom) => {
      patchRoom(room.id, r => ({ ...r, muted: !r.muted }))
      api.sonosVolume(room.id, { muted: !room.muted }).then(settle, fail)
    },
    favorite: (room: SonosRoom, f: SonosFavorite) => {
      saveRoomName(room.name)
      patchRoom(room.id, r => ({ ...r, playback: 'playing', track: { title: f.name, artist: null, album: null, image: f.image, source: f.description } }))
      toast(t('Playing {name} in {room}', { name: f.name, room: room.name }))
      api.playSonosFavorite(room.id, f.id).then(settle, fail)
    },
    /** Which speakers play together in the room. The room's id afterwards, or null when it didn't work. */
    group: async (room: SonosRoom, rooms: SonosRoom[], speakerIds: string[]): Promise<string | null> => {
      try {
        const { roomId } = await api.groupSonos(room.id, speakerIds)
        const name = regroup(rooms, room.id, speakerIds, roomId).find(r => r.id === roomId)?.name
        if (name) saveRoomName(name)
        patchRooms(now => regroup(now, room.id, speakerIds, roomId))
        settle()
        return roomId
      } catch { fail(); return null }
    },
  }
}

/** The "now playing" card for a header: the room's song and a play/pause button; tap for every room. */
export function SonosChip({ className = '' }: { className?: string }) {
  const { status, ...sonos } = useSonos()
  const controls = useControls(sonos)
  const [open, setOpen] = useState(false)
  if (!status || status.state !== 'ready' || status.rooms.length === 0) return null
  const room = mainRoom(status.rooms, savedRoomName())!
  const playing = isPlaying(room)
  const line = trackLine(room.track)
  return (
    <>
      <div className={`sonos-chip ${className}`} role="group" aria-label={t('Music')}>
        <button type="button" className="sonos-chip-open" onClick={() => setOpen(true)} aria-haspopup="dialog">
          <span className="sonos-chip-icon" aria-hidden="true">{playing ? '🎶' : '🎵'}</span>
          <span className="sonos-chip-text">
            <span className="sonos-chip-title">{playing && line ? line : t('Music')}</span>
            <span className="sonos-chip-room">{playing ? t('Playing in {room}', { room: room.name }) : t('Tap to choose a room')}</span>
          </span>
        </button>
        <button type="button" className="sonos-play" onClick={() => controls.action(room, playing ? 'pause' : 'play')}
          aria-label={playing ? t('Pause in {room}', { room: room.name }) : t('Play in {room}', { room: room.name })}>
          <span aria-hidden="true">{playing ? '⏸' : '▶'}</span>
        </button>
      </div>
      {open && <SonosSheet status={status} controls={controls} onClose={() => setOpen(false)} />}
    </>
  )
}

function SonosSheet({ status, controls, onClose }: { status: SonosStatus; controls: Controls; onClose: () => void }) {
  const [favorites, setFavorites] = useState<SonosFavorite[] | null>(null)
  const [target, setTarget] = useState(() => mainRoom(status.rooms, savedRoomName())?.id ?? '')
  useEffect(() => { api.getSonosFavorites().then(f => setFavorites(f.favorites), () => setFavorites([])) }, [])
  const [grouping, setGrouping] = useState<SonosRoom | null>(null)
  useCloseWhenIdle(onClose, !grouping) // not while someone is choosing speakers
  const speakers = allSpeakers(status.rooms)
  const targetRoom = status.rooms.find(r => r.id === target) ?? status.rooms[0]
  return (
    <Sheet title={t('Music')} onClose={onClose} className="sonos-sheet">
      {status.unreachable && <p className="settings-row-sub" role="status">⚠️ {t("Sonos didn't answer just now. Trying again…")}</p>}
      <div className="sonos-rooms">
        {status.rooms.map(r => <RoomCard key={r.id} room={r} controls={controls} onGroup={speakers.length > 1 ? () => setGrouping(r) : undefined} />)}
      </div>
      {grouping && <GroupSheet room={grouping} rooms={status.rooms} controls={controls} onClose={() => setGrouping(null)}
        onGrouped={id => { if (targetRoom?.id === grouping.id) setTarget(id) }} />}
      {favorites && favorites.length > 0 && targetRoom && <section className="sonos-favs" aria-label={t('Favorites')}>
        <h3 className="sonos-h">{t('Favorites')}</h3>
        {status.rooms.length > 1 && <Choose label={t('Play in')} value={targetRoom.id} onChange={setTarget}
          options={status.rooms.map(r => ({ value: r.id, label: r.name, emoji: '🔊' }))} />}
        <div className="sonos-fav-grid">
          {favorites.map(f => (
            <button key={f.id} type="button" className="sonos-fav" onClick={() => controls.favorite(targetRoom, f)}>
              {f.image ? <img src={f.image} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="sonos-fav-icon" aria-hidden="true">🎵</span>}
              <span className="sonos-fav-name">{f.name}</span>
            </button>
          ))}
        </div>
      </section>}
      {favorites && favorites.length === 0 && <p className="settings-row-sub">{t('Save favorites in the Sonos app (a station, a playlist) and they show up here.')}</p>}
    </Sheet>
  )
}

/** Which speakers play together with this room: tick them, then Save. */
function GroupSheet({ room, rooms, controls, onClose, onGrouped }: { room: SonosRoom; rooms: SonosRoom[]; controls: Controls; onClose: () => void; onGrouped: (roomId: string) => void }) {
  const [speakers] = useState(() => allSpeakers(rooms)) // the list keeps still while someone picks
  const [picked, setPicked] = useState(() => room.members.map(m => m.id))
  const [saving, setSaving] = useState(false)
  const all = speakers.every(s => picked.includes(s.id))
  const save = async () => {
    setSaving(true)
    const id = await controls.group(room, rooms, picked)
    if (id) onGrouped(id)
    onClose()
  }
  return (
    <Sheet title={t('Play together with {room}', { room: room.name })} onClose={onClose} className="pick-sheet"
      actions={<button type="button" className="btn btn-primary" onClick={save} disabled={saving || picked.length === 0}>{saving ? t('Saving…') : t('Save')}</button>}>
      <p className="settings-row-sub">{t('The speakers you tick play the same music.')}</p>
      <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => setPicked(all ? room.members.slice(0, 1).map(m => m.id) : speakers.map(s => s.id))}>
        {all ? t('Only {name}', { name: room.members[0]?.name ?? room.name }) : t('All speakers')}
      </button>
      <div className="sheet-links">
        {speakers.map(s => (
          <CheckRow key={s.id} label={s.name} checked={picked.includes(s.id)} disabled={saving}
            onChange={on => setPicked(p => (on ? [...p, s.id] : p.filter(id => id !== s.id)))} />
        ))}
      </div>
    </Sheet>
  )
}

function RoomCard({ room, controls, onGroup }: { room: SonosRoom; controls: Controls; onGroup?: () => void }) {
  const playing = isPlaying(room)
  const line = trackLine(room.track)
  const status = room.playback === 'buffering' ? t('Starting…') : playing ? t('Playing') : room.track ? t('Paused') : t('Quiet')
  return (
    <section className={`sonos-room${playing ? ' playing' : ''}`} aria-label={room.name}>
      <div className="sonos-room-head">
        {room.track?.image ? <img className="sonos-art" src={room.track.image} alt="" referrerPolicy="no-referrer" /> : <span className="sonos-art sonos-art-empty" aria-hidden="true">{playing ? '🎶' : '🔈'}</span>}
        <div className="sonos-room-text">
          <h3 className="sonos-room-name">{room.name}</h3>
          <div className="sonos-room-status"><span className="sonos-dot" aria-hidden="true">{playing ? '▶' : '⏸'}</span> {status}</div>
          {room.speakers.length > 1 && <div className="sonos-room-source">{room.speakers.join(', ')}</div>}
          {line && <div className="sonos-room-track">{line}</div>}
          {room.track?.source && <div className="sonos-room-source">{room.track.source}</div>}
        </div>
      </div>
      <div className="sonos-room-controls">
        <button type="button" className="sonos-btn" onClick={() => controls.action(room, 'previous')} aria-label={t('Previous song in {room}', { room: room.name })}><span aria-hidden="true">⏮</span></button>
        <button type="button" className="sonos-play" onClick={() => controls.action(room, playing ? 'pause' : 'play')}
          aria-label={playing ? t('Pause in {room}', { room: room.name }) : t('Play in {room}', { room: room.name })}><span aria-hidden="true">{playing ? '⏸' : '▶'}</span></button>
        <button type="button" className="sonos-btn" onClick={() => controls.action(room, 'next')} aria-label={t('Next song in {room}', { room: room.name })}><span aria-hidden="true">⏭</span></button>
      </div>
      {room.fixedVolume
        ? <p className="settings-row-sub">{t('The volume here is set on the TV or the amplifier.')}</p>
        : <div className="sonos-volume" role="group" aria-label={t('Volume in {room}', { room: room.name })}>
          <button type="button" className="sonos-btn" onClick={() => controls.volume(room, -VOLUME_STEP)} disabled={room.volume === 0} aria-label={t('Quieter')}><span aria-hidden="true">−</span></button>
          <div className="sonos-vol-value">
            <span className="sonos-vol-num">{room.muted ? '🔇' : room.volume ?? '–'}</span>
            <span className="sonos-vol-bar" aria-hidden="true"><span style={{ width: `${room.muted ? 0 : room.volume ?? 0}%` }} /></span>
            <span className="sonos-vol-label">{room.muted ? t('Muted') : t('Volume')}</span>
          </div>
          <button type="button" className="sonos-btn" onClick={() => controls.volume(room, VOLUME_STEP)} disabled={room.volume === 100} aria-label={t('Louder')}><span aria-hidden="true">+</span></button>
          <button type="button" className="sonos-btn sonos-mute" onClick={() => controls.mute(room)} aria-pressed={room.muted} aria-label={t('Mute')}><span aria-hidden="true">{room.muted ? '🔇' : '🔈'}</span></button>
        </div>}
      {onGroup && <button type="button" className="btn btn-secondary" onClick={onGroup} aria-haspopup="dialog" aria-label={t('Group speakers with {room}', { room: room.name })}><span aria-hidden="true">🔗</span> {t('Group speakers')}</button>}
    </section>
  )
}
