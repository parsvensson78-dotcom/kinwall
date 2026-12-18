// Web Push on this device: whether it can, whether it already does, and turning it on. Shared by
// Settings → Notifications and the "get a notification" row above the approvals on Chores.
import { api, PUSH_SUB_ID_KEY } from './api.ts'
import { appNativePush } from './native.ts'
import { t } from './i18n.ts'
import type { PushSubscription } from './types.ts'

export function webPushSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serviceWorker' in navigator && typeof window !== 'undefined' && 'PushManager' in window && 'Notification' in window
}

export function pushSupported(): boolean {
  return appNativePush() || webPushSupported()
}

export function urlBase64ToUint8Array(base64url: string): Uint8Array {
  const padded = base64url + '='.repeat((4 - (base64url.length % 4)) % 4)
  const base64 = padded.replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64)
  return Uint8Array.from([...raw].map(c => c.charCodeAt(0)))
}

/** Asks the browser and subscribes this device. Must run from a tap. Throws when it can't, with
 * 'denied' when the person said no to the browser's question. */
export async function subscribeThisDevice(): Promise<PushSubscription> {
  const perm = await Notification.requestPermission()
  if (perm !== 'granted') throw new Error('denied')
  const { publicKey } = await api.getVapidPublicKey()
  const reg = await navigator.serviceWorker.ready
  const pushSub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource })
  const created = await api.subscribePush({ subscription: pushSub.toJSON() as PushSubscriptionJSON, deviceName: navigator.platform || t('This device') })
  try { localStorage.setItem(PUSH_SUB_ID_KEY, created.id) } catch { /* storage blocked */ }
  return created
}

/** Whether this browser already has notifications on for Kinwall (no server round trip). */
export async function webPushOn(): Promise<boolean> {
  try {
    if (!localStorage.getItem(PUSH_SUB_ID_KEY)) return false
    const reg = await navigator.serviceWorker.ready
    return !!(await reg.pushManager.getSubscription())
  } catch {
    return false
  }
}

export { APPROVAL_PUSH_DISMISSED_KEY, showApprovalPushNudge } from './approvalPushNudge.ts'
