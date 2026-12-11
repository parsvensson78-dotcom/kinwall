// Settings → Calendars → Philips Hue (parent devices): connect the family's Hue once, so every screen
// (and the voice assistant) can turn the lights on and off (Hue.tsx). Hue's own sign-in page, in
// this tab, then back here (server/src/routes/hue.ts lands on #/settings?…&hue=connected|canceled|failed).
import { useEffect, useState } from 'react'
import { api, MOCK } from './api.ts'
import { useApp } from './AppContext.tsx'
import { useDialog } from './dialog.tsx'
import { DOCS_URL } from './Help.tsx'
import { t, tn } from './i18n.ts'
import type { HueStatus } from './hue.ts'

function returnMessage(outcome: string | null): { text: string; error?: boolean } | null {
  if (outcome === 'connected') return { text: t('Hue is connected.') }
  if (outcome === 'canceled') return { text: t('Hue wasn’t connected: the sign-in was canceled.'), error: true }
  if (outcome === 'elsewhere') return { text: t('This sign-in was started in another browser or at another address. Connect again from here.'), error: true }
  if (outcome === 'failed') return { text: t('Hue didn’t connect. Try again.'), error: true }
  return null
}

export default function HueRows() {
  const { parentDevice, toast } = useApp()
  const dialog = useDialog()
  const [status, setStatus] = useState<HueStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const load = () => api.getHue(true).then(setStatus).catch(() => setStatus(null))
  useEffect(() => {
    if (!parentDevice) return
    load()
    // Back from Hue's sign-in: say how it went once, and take it out of the address.
    const q = new URLSearchParams(location.hash.split('?')[1] || '')
    const msg = returnMessage(q.get('hue'))
    if (msg) {
      toast(msg.text, !!msg.error)
      q.delete('hue')
      history.replaceState(history.state, '', `#/settings?${q}`)
    }
  }, [parentDevice]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!parentDevice || !status) return null

  const connect = async () => {
    setBusy(true)
    try {
      const { url } = await api.connectHue()
      location.href = url
      if (MOCK) { setBusy(false); load() }
    } catch (e) {
      toast(e instanceof Error ? e.message : t("Couldn't reach Hue"), true)
      setBusy(false)
    }
  }
  const disconnect = async () => {
    if (!await dialog.confirm({ title: t('Disconnect Hue?'), body: t('The lights card disappears from every screen and the voice assistant can’t turn lights on or off. Your lights and the Hue app aren’t affected. To remove Kinwall’s access completely, remove it in the Hue app too.'), confirmLabel: t('Disconnect'), danger: true })) return
    setBusy(true)
    try { await api.disconnectHue(); await load() } catch { toast(t("Couldn't reach Hue"), true) } finally { setBusy(false) }
  }

  const { state } = status
  const rooms = status.groups.filter(g => g.kind !== 'home')
  return (
    <div className="settings-row hue-settings" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
      <p className="settings-row-sub">{t('Turn the lights on and off, dim them and start scenes from every screen, and ask the voice assistant to do it.')}</p>
      {MOCK && <p className="settings-row-sub">{t('Demo: this only pretends to connect. Nothing goes to Hue.')}</p>}
      {state === 'unavailable' && <>
        <p className="settings-row-sub">{t('First this server needs its own Hue app: create one at developers.meethue.com and add its client id and secret to the server (HUE_CLIENT_ID and HUE_CLIENT_SECRET).')}</p>
        {status.redirectUri && <p className="settings-row-sub">{t('Use this as the app’s callback URL:')} <code className="sonos-uri">{status.redirectUri}</code></p>}
        <a className="text-link" href={`${DOCS_URL}/integrations/hue`} target="_blank" rel="noopener">{t('How to set up Hue')}</a>
      </>}
      {state === 'reconnect' && <p className="settings-row-sub" role="status">⚠️ {t('Hue stopped accepting Kinwall’s sign-in, so the lights card is hidden. Connect again to bring it back.')}</p>}
      {(state === 'off' || state === 'reconnect') && <>
        <button type="button" className="btn btn-primary" style={{ flex: 'none', alignSelf: 'flex-start' }} disabled={busy} onClick={connect}>
          <span aria-hidden="true">💡</span> {state === 'off' ? t('Connect Hue') : t('Connect Hue again')}
        </button>
        <p className="settings-row-sub">{t('Sign in with the Hue account your Hue Bridge belongs to and allow Kinwall. Kinwall can then see your rooms and scenes and turn lights on and off.')}</p>
      </>}
      {state === 'ready' && <>
        <div className="settings-row-label"><span aria-hidden="true">✅</span> {t('Connected to Hue')}</div>
        <p className="settings-row-sub">
          {status.unreachable ? t("Hue didn't answer just now.") : tn(rooms.length, '{n} room: {names}.', '{n} rooms: {names}.', { names: rooms.map(r => r.name).join(', ') })}
          {' '}{t('The lights card shows on the Board and the Family screen.')}
        </p>
        <div className="sheet-danger-zone" style={{ justifyContent: 'flex-start' }}>
          <button type="button" className="link-btn link-danger" disabled={busy} onClick={disconnect}>{t('Disconnect Hue')}</button>
        </div>
      </>}
    </div>
  )
}
