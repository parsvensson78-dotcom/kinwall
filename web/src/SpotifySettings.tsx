// Settings → Calendars → Spotify (parent devices): connect the family's Spotify once, so the voice
// assistant can play any artist, album, playlist or song on the family's speakers (Spotify Connect).
// Spotify's own sign-in page, in this tab, then back here (server/src/routes/spotify.ts lands on
// #/settings?…&spotify=connected|canceled|failed).
import { useEffect, useState } from 'react'
import { api, MOCK, type SpotifyStatus } from './api.ts'
import { useApp } from './AppContext.tsx'
import { useDialog } from './dialog.tsx'
import { DOCS_URL } from './Help.tsx'
import { t, tn } from './i18n.ts'

function returnMessage(outcome: string | null): { text: string; error?: boolean } | null {
  if (outcome === 'connected') return { text: t('Spotify is connected.') }
  if (outcome === 'canceled') return { text: t('Spotify wasn’t connected: the sign-in was canceled.'), error: true }
  if (outcome === 'elsewhere') return { text: t('This sign-in was started in another browser or at another address. Connect again from here.'), error: true }
  if (outcome === 'failed') return { text: t('Spotify didn’t connect. Try again.'), error: true }
  return null
}

export default function SpotifyRows() {
  const { parentDevice, toast } = useApp()
  const dialog = useDialog()
  const [status, setStatus] = useState<SpotifyStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const load = () => api.getSpotify().then(setStatus).catch(() => setStatus(null))
  useEffect(() => {
    if (!parentDevice) return
    load()
    const q = new URLSearchParams(location.hash.split('?')[1] || '')
    const msg = returnMessage(q.get('spotify'))
    if (msg) {
      toast(msg.text, !!msg.error)
      q.delete('spotify')
      history.replaceState(history.state, '', `#/settings?${q}`)
    }
  }, [parentDevice]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!parentDevice || !status) return null

  const connect = async () => {
    setBusy(true)
    try {
      const { url } = await api.connectSpotify()
      location.href = url
      if (MOCK) { setBusy(false); load() }
    } catch (e) {
      toast(e instanceof Error ? e.message : t("Couldn't reach Spotify"), true)
      setBusy(false)
    }
  }
  const disconnect = async () => {
    if (!await dialog.confirm({ title: t('Disconnect Spotify?'), body: t('The voice assistant can no longer play music from Spotify. Your Spotify account and your speakers aren’t affected.'), confirmLabel: t('Disconnect'), danger: true })) return
    setBusy(true)
    try { await api.disconnectSpotify(); await load() } catch { toast(t("Couldn't reach Spotify"), true) } finally { setBusy(false) }
  }

  const { state } = status
  return (
    <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
      <p className="settings-row-sub">{t('Ask the voice assistant to play any artist, album, playlist or song on your speakers, like “play The Beatles in the kitchen”. Needs Spotify Premium.')}</p>
      {MOCK && <p className="settings-row-sub">{t('Demo: this only pretends to connect. Nothing goes to Spotify.')}</p>}
      {state === 'unavailable' && <>
        <p className="settings-row-sub">{t('First this server needs its own Spotify app: create one at developer.spotify.com and add its client id and secret to the server (SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET).')}</p>
        <a className="text-link" href={`${DOCS_URL}/integrations/spotify`} target="_blank" rel="noopener">{t('How to set up Spotify')}</a>
      </>}
      {status.redirectUri && state !== 'ready' && <p className="settings-row-sub">{t('Use this as the app’s redirect URI:')} <code className="sonos-uri">{status.redirectUri}</code></p>}
      {state === 'reconnect' && <p className="settings-row-sub" role="status">⚠️ {t('Spotify stopped accepting Kinwall’s sign-in. Connect again so the voice assistant can play music.')}</p>}
      {(state === 'off' || state === 'reconnect') && <>
        <button type="button" className="btn btn-primary" style={{ flex: 'none', alignSelf: 'flex-start' }} disabled={busy} onClick={connect}>
          <span aria-hidden="true">🎵</span> {state === 'off' ? t('Connect Spotify') : t('Connect Spotify again')}
        </button>
        <p className="settings-row-sub">{t('Sign in with the Spotify account your speakers use and allow Kinwall. Kinwall can then see your speakers and start music on them; it can’t change your playlists or your account.')}</p>
      </>}
      {state === 'ready' && <>
        <div className="settings-row-label"><span aria-hidden="true">✅</span> {t('Connected to Spotify')}</div>
        <p className="settings-row-sub">
          {status.unreachable ? t("Spotify didn't answer just now.") : status.speakers.length
            ? tn(status.speakers.length, '{n} speaker right now: {names}.', '{n} speakers right now: {names}.', { names: status.speakers.join(', ') })
            : t('Spotify sees no speakers right now. Play something once from the Spotify app on each speaker, and it shows up.')}
        </p>
        <div className="sheet-danger-zone" style={{ justifyContent: 'flex-start' }}>
          <button type="button" className="link-btn link-danger" disabled={busy} onClick={disconnect}>{t('Disconnect Spotify')}</button>
        </div>
      </>}
    </div>
  )
}
