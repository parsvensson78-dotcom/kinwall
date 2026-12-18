// node --test test/ (npm test). When Chores offers a grown-up notifications for approvals.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { showApprovalPushNudge } from '../src/approvalPush.ts'

const base = { parentDevice: true, nativeApp: false, supported: true, on: false, permission: 'default' as NotificationPermission, dismissed: false }

test("a grown-up's phone without notifications gets the offer", () => {
  assert.equal(showApprovalPushNudge(base), true)
  assert.equal(showApprovalPushNudge({ ...base, permission: 'granted' }), true) // allowed once, but not subscribed
})

test('no offer when it would not help', () => {
  assert.equal(showApprovalPushNudge({ ...base, parentDevice: false }), false) // wall screens and kids' devices
  assert.equal(showApprovalPushNudge({ ...base, on: true }), false)
  assert.equal(showApprovalPushNudge({ ...base, dismissed: true }), false)
  assert.equal(showApprovalPushNudge({ ...base, supported: false, permission: null }), false)
  assert.equal(showApprovalPushNudge({ ...base, permission: 'denied' }), false) // blocked in the browser: the button can't ask
  assert.equal(showApprovalPushNudge({ ...base, nativeApp: true }), false) // the phone app has its own settings
})

test('the chores a phone can pick: those that wait for an OK, a shared one once', async () => {
  const { approvalChores } = await import('../src/approvalPush.ts')
  const c = (id: string, title: string, extra: object = {}) => ({ id, title, emoji: '✨', memberId: 'leo', active: true, needsApproval: null, groupId: null, ...extra })
  const chores = [
    c('a', 'Tidy room', { needsApproval: true, groupId: 'g1' }),
    c('b', 'Tidy room', { needsApproval: true, groupId: 'g1', memberId: 'maya' }),
    c('c', 'Make bed', { needsApproval: false }),
    c('d', 'Brush teeth', { memberId: 'maya' }), // follows Maya, who needs an OK
    c('e', 'Feed the dog'), // follows Leo, who doesn't
    c('f', 'Old chore', { needsApproval: true, active: false }),
  ]
  const members = [{ id: 'leo', needsApproval: false }, { id: 'maya', needsApproval: true }]
  assert.deepEqual(approvalChores(chores, members).map(x => [x.key, x.title]), [['d', 'Brush teeth'], ['g1', 'Tidy room']])
})
