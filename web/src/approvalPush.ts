// Approval notifications on a grown-up's device: when Chores offers them (Chores.tsx ApprovalPushNudge) and which chores can be picked (Settings → Notifications).
export const APPROVAL_PUSH_DISMISSED_KEY = 'kinwall.approvalPushNudgeDismissed'

/** The row above the approvals that offers notifications: a grown-up's device in a browser that
 * can do Web Push, with notifications off, not blocked in the browser, and not waved away here. */
export function showApprovalPushNudge(s: { parentDevice: boolean; nativeApp: boolean; supported: boolean; on: boolean; permission: NotificationPermission | null; dismissed: boolean }): boolean {
  return s.parentDevice && !s.nativeApp && s.supported && !s.on && s.permission !== 'denied' && !s.dismissed
}

type ChoreLike = { id: string; title: string; emoji: string; memberId: string | null; active: boolean; needsApproval?: boolean | null; groupId?: string | null }

/** The chore a phone mutes: one for all the kids who share it (group), as the server matches it. */
export const approvalKey = (c: { id: string; groupId?: string | null }) => c.groupId ?? c.id

/** Chores that wait for a grown-up's OK, once each (a chore for several kids is one), by title:
 * their own setting, else the person's default. What a phone can choose to hear about. */
export function approvalChores<C extends ChoreLike>(chores: C[], members: { id: string; needsApproval?: boolean }[]): { key: string; title: string; emoji: string }[] {
  const byKey = new Map<string, { key: string; title: string; emoji: string }>()
  for (const c of chores) {
    if (!c.active) continue
    const waits = c.needsApproval ?? !!members.find(m => m.id === c.memberId)?.needsApproval
    if (!waits) continue
    const key = approvalKey(c)
    if (!byKey.has(key)) byKey.set(key, { key, title: c.title, emoji: c.emoji })
  }
  return [...byKey.values()].sort((a, b) => a.title.localeCompare(b.title))
}
