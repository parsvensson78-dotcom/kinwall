import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';

function setup() {
  const db = openDb(':memory:');
  applyMigrations(db, path.join(import.meta.dirname, '..', 'migrations'));
  const env = { DB: db, ADMIN_API_KEY: 'k', PUBLIC_URL: 'http://localhost', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' } as any;
  const req = (p: string, method = 'GET', body?: unknown) =>
    createApp().request(p, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Authorization: 'Bearer k', 'Content-Type': 'application/json' } }, env);
  return { req };
}

test('chores: a part of the day is saved, shown, changed and cleared', async () => {
  const { req } = setup();
  const created = await req('/api/chores', 'POST', { title: 'Make bed', rrule: 'FREQ=DAILY', timeOfDay: 'morning' });
  assert.equal(created.status, 201);
  const chore = await created.json() as { id: string; timeOfDay: string | null };
  assert.equal(chore.timeOfDay, 'morning');
  const plain = await (await req('/api/chores', 'POST', { title: 'Feed the cat', rrule: 'FREQ=DAILY' })).json() as { timeOfDay: string | null };
  assert.equal(plain.timeOfDay, null, 'any time unless picked');

  const changed = await (await req(`/api/chores/${chore.id}`, 'PATCH', { timeOfDay: 'evening' })).json() as { timeOfDay: string | null };
  assert.equal(changed.timeOfDay, 'evening');
  const untouched = await (await req(`/api/chores/${chore.id}`, 'PATCH', { points: 2 })).json() as { timeOfDay: string | null };
  assert.equal(untouched.timeOfDay, 'evening', 'an edit that leaves it out keeps it');
  const cleared = await (await req(`/api/chores/${chore.id}`, 'PATCH', { timeOfDay: null })).json() as { timeOfDay: string | null };
  assert.equal(cleared.timeOfDay, null);

  assert.equal((await req('/api/chores', 'POST', { title: 'x', timeOfDay: 'noon' })).status, 400);
});

test('chores: every copy of a chore for several people follows its part of the day, and the day list carries it', async () => {
  const { req } = setup();
  const maya = await (await req('/api/members', 'POST', { name: 'Maya', color: '#4f8cff' })).json() as { id: string };
  const leo = await (await req('/api/members', 'POST', { name: 'Leo', color: '#ff8c4f' })).json() as { id: string };
  const chore = await (await req('/api/chores', 'POST', { title: 'Brush teeth', rrule: 'FREQ=DAILY', memberIds: [maya.id, leo.id], timeOfDay: 'morning' })).json() as { id: string };
  await req(`/api/chores/${chore.id}`, 'PATCH', { timeOfDay: 'evening' });
  const all = await (await req('/api/chores')).json() as { title: string; timeOfDay: string | null }[];
  assert.deepEqual(all.filter(c => c.title === 'Brush teeth').map(c => c.timeOfDay), ['evening', 'evening']);
  const today = new Date().toISOString().slice(0, 10);
  const day = await (await req(`/api/chores/day?date=${today}`)).json() as { title: string; timeOfDay: string | null }[];
  assert.ok(day.length >= 2);
  assert.ok(day.filter(c => c.title === 'Brush teeth').every(c => c.timeOfDay === 'evening'));
});

test('chores: the part of the day travels in an export and back in an import', async () => {
  const from = setup();
  await from.req('/api/chores', 'POST', { title: 'Walk the dog', rrule: 'FREQ=DAILY', timeOfDay: 'evening' });
  const file = await (await from.req('/api/export')).json() as { chores: { title: string; timeOfDay: string | null }[] };
  assert.equal(file.chores.find(c => c.title === 'Walk the dog')?.timeOfDay, 'evening');
  const to = setup();
  assert.equal((await to.req('/api/import', 'POST', file)).status, 200);
  const all = await (await to.req('/api/chores')).json() as { title: string; timeOfDay: string | null }[];
  assert.equal(all.find(c => c.title === 'Walk the dog')?.timeOfDay, 'evening');
});
