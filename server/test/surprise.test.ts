// Surprises from the voice assistant: after a kid ticks off a chore on a wall screen, now and then
// the assistant offers a quick game for one bonus point or their favorite song. Random, but capped:
// 3 points today first, 2 offers and 1 bonus point per kid a day, 30 minutes between offers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import type { Env } from '../src/env.ts';
import { SURPRISE, ageGroup, ageOn, dice, pickSurprise } from '../src/surprise.ts';

const MIGRATIONS_DIR = path.join(import.meta.dirname, '..', 'migrations');
const ADMIN = 'kw_test_admin';

async function setup(keys: Partial<Env> = { OPENAI_API_KEY: 'sk-fake' } as Partial<Env>) {
  const db = openDb(':memory:');
  applyMigrations(db, MIGRATIONS_DIR);
  await db.prepare("INSERT INTO settings (key, value) VALUES ('timezone', 'UTC')").run();
  const env = { DB: db, ADMIN_API_KEY: ADMIN, PUBLIC_URL: 'http://localhost', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', ...keys } as unknown as Env;
  const app = createApp();
  const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} };
  const req = async (p: string, method = 'GET', body?: unknown, key = ADMIN) => {
    const res = await app.request(p, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' } }, env, ctx as never);
    return { status: res.status, json: (await res.json()) as any };
  };
  const today = new Date().toISOString().slice(0, 10);
  const year = Number(today.slice(0, 4));
  const maya = (await req('/api/members', 'POST', { name: 'Maya', color: '#57e', birthday: `${year - 6}-01-01` })).json;
  const alex = (await req('/api/members', 'POST', { name: 'Alex', color: '#e57', grownUp: true })).json;
  const wall = (await req('/api/keys', 'POST', { name: 'wall', scope: 'display' })).json.key as string;
  const chore = async (memberId: string, points: number) => (await req('/api/chores', 'POST', { title: 'Make the bed', dueDate: today, points, memberId })).json.id as string;
  const tick = async (id: string, memberId?: string) => assert.equal((await req(`/api/chores/${id}/complete`, 'POST', { date: today, memberId }, wall)).status, 200);
  const ask = (choreId: string, song = false) => req('/api/assistant/surprise', 'POST', { choreId, date: today, song }, wall);
  const balance = async (id: string) => (await req(`/api/members/${id}/points`)).json.balance as number;
  return { db, req, today, maya, alex, wall, chore, tick, ask, balance };
}

/** Dice that always land on the lowest number: every roll is an offer, and the first kind. */
function loaded(values: number[] = [0]) {
  const real = dice.roll;
  let i = 0;
  dice.roll = () => values[i++ % values.length];
  return () => { dice.roll = real; };
}

test('ages: years from a full birthday, none without a year; groups by age', () => {
  assert.equal(ageOn('2014-10-20', '2026-12-14'), 12);
  assert.equal(ageOn('2014-12-15', '2026-12-14'), 11);
  assert.equal(ageOn('--10-03', '2026-12-14'), null);
  assert.equal(ageGroup(6), 'young');
  assert.equal(ageGroup(9), 'middle');
  assert.equal(ageGroup(12), 'older');
  assert.equal(ageGroup(null), 'middle');
});

test('the pick: rules first, then the dice', () => {
  const base = { pointsToday: 5, offersToday: 0, winsToday: 0, songsToday: 0, lastOfferAt: null, now: new Date('2026-12-14T10:00:00Z'), song: true };
  assert.equal(pickSurprise({ ...base, pointsToday: SURPRISE.minPointsToday - 1 }, () => 0), null);
  assert.equal(pickSurprise({ ...base, offersToday: SURPRISE.offersPerDay }, () => 0), null);
  assert.equal(pickSurprise({ ...base, lastOfferAt: '2026-12-14T09:45:00Z' }, () => 0), null);
  assert.equal(pickSurprise(base, () => 0.99), null, 'most ticks get nothing');
  assert.equal(pickSurprise(base, () => 0), 'rps');
  // Today's bonus point is won: only the song is left, and only on a screen that can play it.
  assert.equal(pickSurprise({ ...base, winsToday: 1 }, () => 0), 'song');
  assert.equal(pickSurprise({ ...base, winsToday: 1, song: false }, () => 0), null);
  const rolls = [0, 0.99];
  assert.equal(pickSurprise(base, () => rolls.shift()!), 'song');
});

test('a kid with points gets a game; a win gives one bonus point, once a day', async () => {
  const s = await setup();
  const restore = loaded();
  try {
    const small = await s.chore(s.maya.id, 1);
    await s.tick(small);
    assert.equal((await s.ask(small)).json.offer, null, 'fewer than 3 points today');
    const bed = await s.chore(s.maya.id, 3);
    await s.tick(bed);
    const { offer } = (await s.ask(bed)).json;
    assert.equal(offer.kind, 'rps');
    assert.equal(offer.memberId, s.maya.id);
    assert.equal(offer.age, 'young');
    assert.equal((await s.ask(bed)).json.offer, null, '30 minutes between offers');

    const before = await s.balance(s.maya.id);
    const won = await s.req(`/api/assistant/surprise/${offer.id}/won`, 'POST', undefined, s.wall);
    assert.equal(won.status, 200);
    assert.equal(won.json.points, 1);
    assert.equal(await s.balance(s.maya.id), before + 1);
    const again = await s.req(`/api/assistant/surprise/${offer.id}/won`, 'POST', undefined, s.wall);
    assert.equal(again.json.points, 0, 'a game pays once');
    const entry = (await s.db.prepare('SELECT reason, note FROM point_entries WHERE id = ?').bind(`surprise:${offer.id}`).first<{ reason: string; note: string }>())!;
    assert.equal(entry.reason, 'bonus');
    assert.match(entry.note, /rock, paper, scissors/);

    // A second game today can't pay again: the earlier offer is moved back past the gap first.
    await s.db.prepare("UPDATE assistant_surprises SET offered_at = '2000-01-01T00:00:00Z'").run();
    const next = (await s.ask(bed, true)).json.offer;
    assert.equal(next.kind, 'song', 'with the bonus point won, only a song is left');
    assert.equal((await s.req(`/api/assistant/surprise/${next.id}/won`, 'POST', undefined, s.wall)).status, 404, 'a song is no game');
    await s.db.prepare("UPDATE assistant_surprises SET offered_at = '2000-01-01T00:00:00Z'").run();
    assert.equal((await s.ask(bed, true)).json.offer, null, 'two offers a day');
  } finally {
    restore();
  }
});

test('no surprises for grown-ups, other days, without the assistant, or when turned off', async () => {
  const restore = loaded();
  try {
    const s = await setup();
    const mine = await s.chore(s.alex.id, 5);
    await s.tick(mine);
    assert.equal((await s.ask(mine)).json.offer, null, 'grown-ups');
    const bed = await s.chore(s.maya.id, 5);
    await s.tick(bed);
    assert.equal((await s.req('/api/assistant/surprise', 'POST', { choreId: bed, date: '2020-01-01' }, s.wall)).json.offer, null, 'another day');
    assert.equal((await s.req('/api/settings', 'PATCH', { assistantSurprises: false })).status, 200);
    assert.equal((await s.req('/api/settings')).json.assistantSurprises, false);
    assert.equal((await s.ask(bed)).json.offer, null, 'turned off');

    const quiet = await setup({});
    const other = await quiet.chore(quiet.maya.id, 5);
    await quiet.tick(other);
    assert.equal((await quiet.ask(other)).json.offer, null, 'no assistant key');
  } finally {
    restore();
  }
});
