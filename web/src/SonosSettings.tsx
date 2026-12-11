// Settings → Calendars → Sonos (parent devices): connect the family's Sonos once, so every screen
// can play, pause and change the volume (Sonos.tsx). Sonos's own sign-in page, in this tab, then
// back here (server/src/routes/sonos.ts lands on #/settings?…&sonos=connected|canceled|failed).
import { useEffect, useState } from 'react'
import { api, MOCK } from './api.ts'
import { useApp } from './AppContext.tsx'
import { useDialog } from './dialog.tsx'
import { DOCS_URL } from './Help.tsx'
import { t, tn } from './i18n.ts'
import type { SonosStatus } from './sonos.ts'

function returnMessage(outcome: string | null): { text: string; error?: boolean } | null {
  if (outcome === 'connected') return { text: t('Sonos is connected.') }
  if (outcome === 'canceled') return { text: t('Sonos wasn’t connected: the sign-in was canceled.'), error: true }
  if (outcome === 'elsewhere') return { text: t('This sign-in was started in another browser or at another address. Connect again from here.'), error: true }
  if (outcome === 'failed') return { text: t('Sonos didn’t connect. Try again.'), error: true }
  return null
}

export default function SonosRows() {
  const { parentDevice, toast } = useApp()
  const dialog = useDialog()
  const [status, setStatus] = useState<SonosStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const load = () => api.getSonos(true).then(setStatus).catch(() => setStatus(null))
  useEffect(() => {
    if (!parentDevice) return
    load()
    // Back from Sonos's sign-in: say how it went once, and take it out of the address.
    const q = new URLSearchParams(location.hash.split('?')[1] || '')
    const msg = returnMessage(q.get('sonos'))
    if (msg) {
      toast(msg.text, !!msg.error)
      q.delete('sonos')
      history.replaceState(history.state, '', `#/settings?${q}`)
    }
  }, [parentDevice]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!parentDevice || !status) return null

  const connect = async () => {
    setBusy(true)
    try {
      const { url } = await api.connectSonos()
      location.href = url
      if (MOCK) { setBusy(false); load() }
    } catch (e) {
      toast(e instanceof Error ? e.message : t("Couldn't reach Sonos"), true)
      setBusy(false)
    }
  }
  const disconnect = async () => {
    if (!await dialog.confirm({ title: t('Disconnect Sonos?'), body: t('Music controls disappear from every screen. Your speakers and the Sonos app aren’t affected. To remove Kinwall’s access completely, remove it in the Sonos app too.'), confirmLabel: t('Disconnect'), danger: true })) return
    setBusy(true)
    try { await api.disconnectSonos(); await load() } catch { toast(t("Couldn't reach Sonos"), true) } finally { setBusy(false) }
  }

  const { state } = status
  return (
    <div className="settings-row sonos-settings" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
      <p className="settings-row-sub">{t('Play, pause and change the volume on your Sonos speakers from every screen, and start your Sonos favorites.')}</p>
      {MOCK && <p className="settings-row-sub">{t('Demo: this only pretends to connect. Nothing goes to Sonos.')}</p>}
      {state === 'unavailable' && <>
        <p className="settings-row-sub">{t('First this server needs its own Sonos app: create one at developer.sonos.com and add its key and secret to the server (SONOS_CLIENT_ID and SONOS_CLIENT_SECRET).')}</p>
        {status.redirectUri && <p className="settings-row-sub">{t('Use this as the app’s redirect URI:')} <code className="sonos-uri">{status.redirectUri}</code></p>}
        <a className="text-link" href={`${DOCS_URL}/integrations/sonos`} target="_blank" rel="noopener">{t('How to set up Sonos')}</a>
      </>}
      {state === 'reconnect' && <p className="settings-row-sub" role="status">⚠️ {t('Sonos stopped accepting Kinwall’s sign-in, so the music controls are hidden. Connect again to bring them back.')}</p>}
      {(state === 'off' || state === 'reconnect') && <>
        <button type="button" className="btn btn-primary" style={{ flex: 'none', alignSelf: 'flex-start' }} disabled={busy} onClick={connect}>
          <span aria-hidden="true">🔊</span> {state === 'off' ? t('Connect Sonos') : t('Connect Sonos again')}
        </button>
        <p className="settings-row-sub">{t('Sign in with the Sonos account your speakers belong to. Kinwall can then see what’s playing and control playback and volume, nothing else.')}</p>
      </>}
      {state === 'ready' && <>
        <div className="settings-row-label"><span aria-hidden="true">✅</span> {t('Connected to Sonos')}</div>
        <p className="settings-row-sub">
          {status.unreachable ? t("Sonos didn't answer just now.") : tn(status.rooms.length, '{n} room: {names}.', '{n} rooms: {names}.', { names: status.rooms.map(r => r.name).join(', ') })}
          {' '}{t('The music card shows on the Board and the Family screen.')}
        </p>
        <div className="sheet-danger-zone" style={{ justifyContent: 'flex-start' }}>
          <button type="button" className="link-btn link-danger" disabled={busy} onClick={disconnect}>{t('Disconnect Sonos')}</button>
        </div>
      </>}
    </div>
  )
}
