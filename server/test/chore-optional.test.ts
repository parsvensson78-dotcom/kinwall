import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { runNotifications } from '../src/notify.ts';

function setup() {
  const db = openDb(':memory:');
  applyMigrations(db, path.join(import.meta.dirname, '..', 'migrations'));
  const env = { DB: db, ADMIN_API_KEY: 'k', PUBLIC_URL: 'http://localhost', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' } as any;
  const req = (p: string, method = 'GET', body?: unknown) =>
    createApp().request(p, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Authorization: 'Bearer k', 'Content-Type': 'application/json' } }, env);
  const json = async (p: string, method = 'GET', body?: unknown) => {
    const r = await req(p, method, body);
    assert.ok(r.ok, `${method} ${p}: ${r.status} ${await r.clone().text()}`);
    return await r.json() as any;
  };
  return { env, req, json };
}

/** A UTC day `offset` days from today. */
const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

test('chores: optional is saved, shown, changed, followed by every copy and kept through an export', async () => {
  const { req, json } = setup();
  const created = await json('/api/chores', 'POST', { title: 'Tidy the room', rrule: 'FREQ=DAILY', optional: true });
  assert.equal(created.optional, true);
  assert.equal((await json('/api/chores', 'POST', { title: 'Make bed', rrule: 'FREQ=DAILY' })).optional, false, 'required unless picked');
  assert.equal((await json(`/api/chores/${created.id}`, 'PATCH', { points: 2 })).optional, true, 'an edit that leaves it out keeps it');
  assert.equal((await json(`/api/chores/${created.id}`, 'PATCH', { optional: false })).optional, false);

  const maya = await json('/api/members', 'POST', { name: 'Maya', color: '#4f8cff' });
  const leo = await json('/api/members', 'POST', { name: 'Leo', color: '#ff8c4f' });
  const both = await json('/api/chores', 'POST', { title: 'Read a book', rrule: 'FREQ=DAILY', memberIds: [maya.id, leo.id] });
  await json(`/api/chores/${both.id}`, 'PATCH', { optional: true });
  const all = await json('/api/chores');
  assert.deepEqual(all.filter((c: any) => c.title === 'Read a book').map((c: any) => c.optional), [true, true]);
  const today = await json(`/api/chores/day?date=${day(0)}`);
  assert.ok(today.filter((c: any) => c.title === 'Read a book').every((c: any) => c.optional === true));

  const file = await json('/api/export');
  assert.equal(file.chores.find((c: any) => c.title === 'Read a book')?.optional, true);
  const to = setup();
  assert.equal((await to.req('/api/import', 'POST', file)).status, 200);
  assert.equal((await to.json('/api/chores')).find((c: any) => c.title === 'Read a book')?.optional, true);
  assert.equal((await req('/api/chores', 'POST', { title: 'x', optional: 'yes' })).status, 400);
});

test('chores: an optional chore left undone never breaks a streak or counts as left, and counts once done', async () => {
  const { json } = setup();
  await json('/api/settings', 'PATCH', { timezone: 'UTC', streakGraceDays: 0 });
  const maya = await json('/api/members', 'POST', { name: 'Maya', color: '#4f8cff' });
  const bed = await json('/api/chores', 'POST', { title: 'Make bed', memberId: maya.id, rrule: 'FREQ=DAILY', dueDate: day(-5) });
  const tidy = await json('/api/chores', 'POST', { title: 'Tidy the room', memberId: maya.id, rrule: 'FREQ=DAILY', dueDate: day(-5), optional: true });
  for (let i = 5; i >= 1; i--) await json(`/api/chores/${bed.id}/complete`, 'POST', { date: day(-i) });

  const board = await json('/api/leaderboard?period=month');
  assert.equal(board.find((e: any) => e.memberId === maya.id).streak, 5);
  assert.equal((await json(`/api/members/${maya.id}/stats?period=week`)).streak.current, 5);

  const counts = async () => (await json(`/api/chores/counts?from=${day(-1)}&to=${day(-1)}`)).find((c: any) => c.memberId === maya.id);
  assert.deepEqual([(await counts()).total, (await counts()).remaining], [1, 0], 'not left when skipped');
  await json(`/api/chores/${tidy.id}/complete`, 'POST', { date: day(-1) });
  assert.deepEqual([(await counts()).total, (await counts()).remaining], [2, 0], 'counted once done');
  assert.equal((await json('/api/leaderboard?period=month')).find((e: any) => e.memberId === maya.id).streak, 5);
});

test('chores: an optional chore from an earlier day is never late on the board', async () => {
  const { json } = setup();
  await json('/api/settings', 'PATCH', { timezone: 'UTC' });
  const maya = await json('/api/members', 'POST', { name: 'Maya', color: '#4f8cff' });
  await json('/api/chores', 'POST', { title: 'Make bed', memberId: maya.id, rrule: 'FREQ=DAILY', dueDate: day(-3) });
  await json('/api/chores', 'POST', { title: 'Tidy the room', memberId: maya.id, rrule: 'FREQ=DAILY', dueDate: day(-3), optional: true });
  const late = (await json('/api/board')).overdueChores.map((c: any) => c.title);
  assert.ok(late.includes('Make bed'));
  assert.ok(!late.includes('Tidy the room'));
});

test('chores: the reminder about chores still to do leaves optional ones out', async () => {
  const { env, json } = setup();
  await json('/api/settings', 'PATCH', { timezone: 'UTC' });
  const maya = await json('/api/members', 'POST', { name: 'Maya', color: '#4f8cff' });
  await json('/api/chores', 'POST', { title: 'Make bed', memberId: maya.id, dueDate: '2030-03-04' });
  await json('/api/chores', 'POST', { title: 'Tidy the room', memberId: maya.id, dueDate: '2030-03-04', optional: true });
  await runNotifications(env, new Date('2030-03-04T08:00:00Z'));
  const nudge = (await json('/api/notifications')).find((n: any) => n.kind === 'chore');
  assert.equal(nudge.body, 'Make bed');
});
