// When Chores offers a grown-up notifications for approvals (pushSetup.ts, Chores.tsx ApprovalPushNudge).
export const APPROVAL_PUSH_DISMISSED_KEY = 'kinwall.approvalPushNudgeDismissed'

/** The row above the approvals that offers notifications: a grown-up's device in a browser that
 * can do Web Push, with notifications off, not blocked in the browser, and not waved away here. */
export function showApprovalPushNudge(s: { parentDevice: boolean; nativeApp: boolean; supported: boolean; on: boolean; permission: NotificationPermission | null; dismissed: boolean }): boolean {
  return s.parentDevice && !s.nativeApp && s.supported && !s.on && s.permission !== 'denied' && !s.dismissed
}
