import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import type { Env } from '../src/env.ts';
import { parseRotations, rotationPeople } from '../src/rotation.ts';
import { awayContext, loadAway } from '../src/away.ts';

// Maya is home Fri 2026-12-11 to Thu 2026-12-17, away the next week, and so on.
const maya = { memberId: 'm_maya', homeFrom: '2026-12-11', label: null, allHome: [] };
const spans = (rows: { start_date: string; end_date: string }[]) => rows.map((r) => [r.start_date, r.end_date]);

test('rotation: every other week away, starting the week before the first week home', () => {
  const rows = rotationPeople([maya], '2026-12-01', '2027-01-10');
  assert.deepEqual(spans(rows), [
    ['2026-12-04', '2026-12-10'],
    ['2026-12-18', '2026-12-24'],
    ['2027-01-01', '2027-01-07'],
  ]);
  assert.ok(rows.every((r) => r.member_id === 'm_maya' && r.period_id === 'rotation:m_maya'));
});

test('rotation: all-home exceptions cut the away weeks, and nothing comes before the first week away', () => {
  const holiday = { ...maya, allHome: [{ from: '2026-12-20', to: '2027-01-03' }] };
  assert.deepEqual(spans(rotationPeople([holiday], '2026-12-15', '2027-01-10')), [
    ['2026-12-18', '2026-12-19'],
    ['2027-01-04', '2027-01-07'],
  ]);
  assert.deepEqual(spans(rotationPeople([maya], '1926-01-01', '2026-12-12')), [['2026-12-04', '2026-12-10']]);
  assert.deepEqual(rotationPeople([maya], '2026-12-11', '2026-12-17'), [], 'a week at home has no away rows');
});

test('rotation: leaving after the morning, the leave day is its own row with the morning at home', () => {
  const rows = rotationPeople([{ ...maya, leaveAfterMorning: true }], '2026-12-15', '2026-12-31');
  assert.deepEqual(rows.map((r) => [r.start_date, r.end_date, r.home_part ?? null]), [
    ['2026-12-18', '2026-12-18', 'morning'],
    ['2026-12-19', '2026-12-24', null],
  ]);
  const away = awayContext(rows, [], ['m_maya']);
  const chore = (time_of_day: string | null) => ({ id: 'c', member_id: 'm_maya', eligible_member_ids: null, time_of_day });
  assert.equal(away.forMember(chore('morning'), '2026-12-18', 'm_maya'), true, 'the leave day’s morning chores stay due');
  assert.equal(away.forMember(chore('evening'), '2026-12-18', 'm_maya'), false);
  assert.equal(away.forMember(chore(null), '2026-12-18', 'm_maya'), false, 'all-day chores pause');
  assert.equal(away.forMember(chore('morning'), '2026-12-19', 'm_maya'), false, 'only the leave day');
  assert.equal(away.isAway('m_maya', '2026-12-18'), true, 'without a part, the leave day still counts as away');
  const shared = { id: 's', member_id: null, eligible_member_ids: JSON.stringify(['m_maya', 'm_leo']), time_of_day: 'morning' };
  assert.equal(awayContext(rows, [], ['m_maya', 'm_leo']).forMember(shared, '2026-12-18', 'm_maya'), true, 'a "just one of them" morning chore too');
  const late = rotationPeople([{ ...maya, leaveAfterMorning: true, allHome: [{ from: '2026-12-18', to: '2026-12-19' }] }], '2026-12-15', '2026-12-31');
  assert.deepEqual(late.map((r) => [r.start_date, r.end_date, r.home_part ?? null]), [
    ['2026-12-20', '2026-12-20', 'morning'],
    ['2026-12-21', '2026-12-24', null],
  ], 'after days at home anyway, they leave after the morning too');
});

test('rotation: a saved value that no longer reads is dropped rather than failing', () => {
  assert.deepEqual(parseRotations(undefined), []);
  assert.deepEqual(parseRotations('not json'), []);
  assert.deepEqual(parseRotations(JSON.stringify([maya, { memberId: 'x' }, { ...maya, homeFrom: '11/12/2026' }])), [maya]);
});

async function setup() {
  const db = openDb(':memory:');
  applyMigrations(db, path.join(path.dirname(fileURLToPath(import.meta.url)), '../migrations'));
  const env: Env = { DB: db, ADMIN_API_KEY: 'fc_rotation_test', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' };
  const app = createApp();
  const send = async (method: string, url: string, body?: unknown, key = 'fc_rotation_test') => {
    const res = await app.request(url, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, env);
    return { status: res.status, body: (await res.json()) as any };
  };
  return { db, send };
}

test('rotation: saved in settings, it pauses the kid’s chores on their weeks away', async () => {
  const t = await setup();
  const kid = (await t.send('POST', '/api/members', { name: 'Maya', color: '#339966' })).body;
  const chore = (await t.send('POST', '/api/chores', { title: 'Brush teeth', emoji: '🪥', memberId: kid.id, rrule: 'FREQ=DAILY', dueDate: '2026-12-01' })).body;
  const rotations = [{ memberId: kid.id, homeFrom: '2026-12-11', label: 'At Mom’s', allHome: [{ from: '2026-12-25', to: '2026-12-26' }] }];
  const saved = await t.send('PATCH', '/api/settings', { rotations });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(saved.body.rotations, rotations);
  const has = async (date: string) => (await t.send('GET', `/api/chores/day?date=${date}`)).body.some((c: any) => c.id === chore.id);
  assert.equal(await has('2026-12-10'), false, 'the week before the first week home is away');
  assert.equal(await has('2026-12-11'), true, 'home from Friday');
  assert.equal(await has('2026-12-17'), true);
  assert.equal(await has('2026-12-18'), false, 'the handover Friday counts as away');
  assert.equal(await has('2026-12-25'), true, 'an all-home day');
  assert.equal(await has('2027-01-01'), false);
  const tick = await t.send('POST', `/api/chores/${chore.id}/complete`, { date: '2026-12-18' });
  assert.equal(tick.status, 400, 'a chore paused by the rotation cannot be ticked');
  const away = await loadAway(t.db as any, '2026-12-18', '2026-12-18');
  assert.equal(away.isAway(kid.id, '2026-12-18'), true);
  assert.equal(away.isAway(kid.id, '2026-12-17'), false);
  await t.send('PATCH', '/api/settings', { rotations: [] });
  assert.equal(await has('2026-12-18'), true, 'turning it off brings the chores back');
});

test('rotation: leaving after the morning, the leave day’s morning chores can be ticked', async () => {
  const t = await setup();
  const kid = (await t.send('POST', '/api/members', { name: 'Maya', color: '#339966' })).body;
  const bed = (await t.send('POST', '/api/chores', { title: 'Make the bed', emoji: '🛏️', memberId: kid.id, rrule: 'FREQ=DAILY', dueDate: '2026-12-01', timeOfDay: 'morning' })).body;
  const teeth = (await t.send('POST', '/api/chores', { title: 'Brush teeth', emoji: '🪥', memberId: kid.id, rrule: 'FREQ=DAILY', dueDate: '2026-12-01', timeOfDay: 'evening' })).body;
  const rotations = [{ memberId: kid.id, homeFrom: '2026-12-11', label: null, allHome: [], leaveAfterMorning: true }];
  const saved = await t.send('PATCH', '/api/settings', { rotations });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(saved.body.rotations, rotations);
  const ids = async (date: string) => (await t.send('GET', `/api/chores/day?date=${date}`)).body.map((c: any) => c.id);
  assert.ok((await ids('2026-12-18')).includes(bed.id), 'the morning chore is on the leave day');
  assert.ok(!(await ids('2026-12-18')).includes(teeth.id), 'the evening one waits');
  assert.ok(!(await ids('2026-12-19')).includes(bed.id), 'the day after is away');
  assert.equal((await t.send('POST', `/api/chores/${bed.id}/complete`, { date: '2026-12-18' })).status, 200);
  assert.equal((await t.send('POST', `/api/chores/${teeth.id}/complete`, { date: '2026-12-18' })).status, 400);
});

test('rotation: only a parent can change it', async () => {
  const t = await setup();
  const kid = (await t.send('POST', '/api/members', { name: 'Leo', color: '#996633' })).body;
  const key = (await t.send('POST', '/api/keys', { name: 'Hall tablet', scope: 'display' })).body;
  const res = await t.send('PATCH', '/api/settings', { rotations: [{ memberId: kid.id, homeFrom: '2026-12-11', label: null, allHome: [] }] }, key.key);
  assert.equal(res.status, 403);
  assert.ok(await t.send('PATCH', '/api/settings', { rotations: [{ memberId: kid.id, homeFrom: '2026-12-11', label: null, allHome: [{ from: '2026-12-20', to: '2026-12-01' }] }] }).then((r) => r.status === 400), 'an exception must not end before it starts');
});
