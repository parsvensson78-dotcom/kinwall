// Departures from the family's stops (departures.ts, routes/departures.ts): Stockholm times, which
// departures a stop shows, what wall screens may do, stop search, and the voice assistant's text.
// SL is faked; nothing here reaches the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { clearDepartureCache, departuresText, shapeDeparture, stockholmToUtc, type StopDepartures } from '../src/departures.ts';
import type { Env } from '../src/env.ts';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const ADMIN_KEY = 'fc_test_admin_key';

const dep = (line: string, mode: string, dir: number, destination: string, scheduled: string, expected = scheduled, extra: Record<string, unknown> = {}) => ({
  destination, direction_code: dir, direction: destination, state: 'EXPECTED', scheduled, expected,
  journey: { id: 1, prediction_state: expected !== scheduled ? 'NORMAL' : null, state: 'NORMALPROGRESS' },
  stop_area: { id: 1, name: 'x', type: 'BUSTERM' }, stop_point: { id: 1, name: 'x', designation: mode === 'TRAIN' ? '2' : null },
  line: { id: 1, designation: line, transport_authority_id: 1, transport_mode: mode }, deviations: [], ...extra,
});

/** SL's way of writing a time: Stockholm wall clock, no offset, `minutes` from now. */
const inMin = (minutes: number) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
  .format(new Date(Date.now() + minutes * 60_000)).replace(' ', 'T');

function fakeSl() {
  const calls: string[] = [];
  const s = { fail: false };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetch = (async (input: unknown) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    calls.push(url.pathname + url.search);
    if (url.host !== 'transport.integration.sl.se') return new Response('unexpected', { status: 599 });
    if (s.fail) return json({}, 503);
    if (url.pathname === '/v1/sites') return json([
      { id: 9500, name: 'Märsta', alias: ['Märsta station'] },
      { id: 5040, name: 'Gloskärr' },
      { id: 5015, name: 'Märsta centrum' },
      { id: 1002, name: 'Centralen', alias: ['T-Centralen', 'Stockholm City'] },
    ]);
    if (url.pathname === '/v1/sites/9500/departures') return json({ departures: [
      dep('583', 'BUS', 1, 'Arlanda', inMin(3)),
      dep('41', 'TRAIN', 1, 'Södertälje centrum', inMin(5), inMin(8)),
      dep('42X', 'TRAIN', 1, 'Västerhaninge', inMin(20), inMin(20), { state: 'CANCELLED', deviations: [{ message: 'Inställd', importance_level: 7 }] }),
      dep('41', 'TRAIN', 1, 'Södertälje centrum', inMin(35)),
    ] });
    if (url.pathname === '/v1/sites/5040/departures') return json({ departures: [
      dep('584', 'BUS', 2, 'Märsta', inMin(5)),
      dep('584', 'BUS', 2, 'Märsta', inMin(35)),
    ] });
    return json({}, 404);
  }) as typeof globalThis.fetch;
  return { s, calls, fetch };
}

function makeApp() {
  const db = openDb(':memory:');
  applyMigrations(db, MIGRATIONS_DIR);
  const env: Env = { DB: db as unknown as D1Database, ADMIN_API_KEY: ADMIN_KEY, ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' };
  const app = createApp();
  const send = async (method: string, p: string, key: string | null = ADMIN_KEY, body?: unknown) => {
    const res = await app.request(p, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), 'Content-Type': 'application/json' } }, env);
    return { status: res.status, body: (await res.json()) as any };
  };
  const displayKey = async () => (await send('POST', '/api/keys', ADMIN_KEY, { name: 'Wall', scope: 'display' })).body.key as string;
  return { send, displayKey };
}

async function withSl<T>(fake: ReturnType<typeof fakeSl>, fn: () => Promise<T>): Promise<T> {
  const realFetch = globalThis.fetch;
  const realWarn = console.warn;
  clearDepartureCache();
  globalThis.fetch = fake.fetch;
  console.warn = () => {};
  try {
    return await fn();
  } finally {
    globalThis.fetch = realFetch;
    console.warn = realWarn;
  }
}

const STOPS = [
  { siteId: 5040, name: 'Gloskärr', filters: [{ mode: 'BUS', line: '584', dir: 2 }] },
  { siteId: 9500, name: 'Märsta station', filters: [{ mode: 'TRAIN', line: null, dir: 1 }] },
];

test('SL times are Stockholm wall-clock times, in winter and in summer', () => {
  assert.equal(stockholmToUtc('2026-12-11T12:38:00').toISOString(), '2026-12-11T11:38:00.000Z');
  assert.equal(stockholmToUtc('2026-07-01T08:05').toISOString(), '2026-07-01T06:05:00.000Z');
  // The night the clocks go back (25 Oct 2026, 03:00 → 02:00) and forward (29 Mar 2026, 02:00 → 03:00).
  assert.equal(stockholmToUtc('2026-10-25T04:00:00').toISOString(), '2026-10-25T03:00:00.000Z');
  assert.equal(stockholmToUtc('2026-03-29T04:00:00').toISOString(), '2026-03-29T02:00:00.000Z');
});

test('a departure says when it leaves, whether it is live and how late', () => {
  const d = shapeDeparture(dep('41', 'TRAIN', 1, 'Södertälje centrum', '2026-12-11T12:38:00', '2026-12-11T12:41:00'))!;
  assert.equal(d.at, '2026-12-11T11:41:00.000Z');
  assert.equal(d.scheduled, '2026-12-11T11:38:00.000Z');
  assert.equal(d.live, true);
  assert.equal(d.late, 3);
  assert.equal(d.platform, '2');
  assert.equal(shapeDeparture({ destination: 'x' }), null);
});

test('no stops: the wall gets an empty list and SL is not asked', async () => {
  const fake = fakeSl();
  await withSl(fake, async () => {
    const { send } = makeApp();
    const r = await send('GET', '/api/departures');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, []);
    assert.equal(fake.calls.length, 0);
  });
});

test("each stop shows only what was picked: the bus to Märsta, the trains towards Stockholm", async () => {
  const fake = fakeSl();
  await withSl(fake, async () => {
    const { send, displayKey } = makeApp();
    assert.equal((await send('PUT', '/api/departures/stops', ADMIN_KEY, STOPS)).status, 200);
    const wall = await displayKey();
    const r = await send('GET', '/api/departures', wall);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.map((s: StopDepartures) => s.name), ['Gloskärr', 'Märsta station']);
    assert.deepEqual(r.body[0].departures.map((d: any) => d.line), ['584', '584']);
    const trains = r.body[1].departures;
    assert.deepEqual(trains.map((d: any) => d.line), ['41', '42X', '41']); // not bus 583
    assert.equal(trains[1].cancelled, true);
    assert.equal(trains[1].note, 'Inställd');
    // Cached: a second wall poll doesn't ask SL again.
    const before = fake.calls.length;
    await send('GET', '/api/departures', wall);
    assert.equal(fake.calls.length, before);
  });
});

test("departures sooner than it takes to get to the stop aren't shown", async () => {
  const fake = fakeSl();
  await withSl(fake, async () => {
    const { send } = makeApp();
    const stops = [{ ...STOPS[0], walk: 10 }, { ...STOPS[1], walk: 10 }];
    assert.equal((await send('PUT', '/api/departures/stops', ADMIN_KEY, stops)).status, 200);
    assert.equal((await send('GET', '/api/departures/stops')).body[0].walk, 10);
    const r = await send('GET', '/api/departures');
    assert.equal(r.body[0].walk, 10);
    assert.equal(r.body[0].departures.length, 1); // the bus in 5 min is gone, the one in 35 stays
    assert.deepEqual(r.body[1].departures.map((d: any) => d.line), ['42X', '41']); // the train in 8 min too
    assert.equal((await send('PUT', '/api/departures/stops', ADMIN_KEY, [{ ...STOPS[0], walk: 61 }])).status, 400);
  });
});

test('a wall screen reads departures but cannot pick stops', async () => {
  const fake = fakeSl();
  await withSl(fake, async () => {
    const { send, displayKey } = makeApp();
    const wall = await displayKey();
    assert.equal((await send('PUT', '/api/departures/stops', wall, STOPS)).status, 403);
    assert.equal((await send('GET', '/api/departures/search?q=m%C3%A4rsta', wall)).status, 403);
    assert.equal((await send('GET', '/api/departures', null)).status, 401);
  });
});

test('SL down: the stop says so instead of failing the wall', async () => {
  const fake = fakeSl();
  await withSl(fake, async () => {
    const { send } = makeApp();
    await send('PUT', '/api/departures/stops', ADMIN_KEY, STOPS);
    fake.s.fail = true;
    const r = await send('GET', '/api/departures');
    assert.equal(r.status, 200);
    assert.equal(r.body[0].error, true);
    assert.deepEqual(r.body[0].departures, []);
  });
});

test('stop search finds a stop by its name or another name for it, best match first', async () => {
  const fake = fakeSl();
  await withSl(fake, async () => {
    const { send } = makeApp();
    const r = await send('GET', '/api/departures/search?q=m%C3%A4rsta');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.map((x: any) => x.name), ['Märsta', 'Märsta centrum']);
    assert.equal(r.body[0].also, 'Märsta station');
    const byAlias = await send('GET', '/api/departures/search?q=marsta%20station');
    assert.deepEqual(byAlias.body.map((x: any) => x.siteId), [9500]);
  });
});

test('choices group what leaves a stop by line and direction, trains by direction alone', async () => {
  const fake = fakeSl();
  await withSl(fake, async () => {
    const { send } = makeApp();
    const r = await send('GET', '/api/departures/choices/9500');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, [
      { mode: 'TRAIN', line: null, dir: 1, lines: ['41', '42X'], towards: ['Södertälje centrum', 'Västerhaninge'] },
      { mode: 'BUS', line: '583', dir: 1, lines: ['583'], towards: ['Arlanda'] },
    ]);
  });
});

test("the voice assistant hears minutes, clock times, delays and cancellations", () => {
  const now = new Date('2026-12-11T11:33:00Z');
  const stops: StopDepartures[] = [
    { siteId: 9500, name: 'Märsta station', walk: 10, departures: [
      shapeDeparture(dep('41', 'TRAIN', 1, 'Södertälje centrum', '2026-12-11T12:38:00', '2026-12-11T12:41:00'))!,
      shapeDeparture(dep('42X', 'TRAIN', 1, 'Västerhaninge', '2026-12-11T12:53:00', '2026-12-11T12:53:00', { state: 'CANCELLED' }))!,
    ] },
    { siteId: 5040, name: 'Gloskärr', walk: 0, departures: [], error: true },
  ];
  const text = departuresText(stops, 'Europe/Stockholm', now);
  assert.match(text, /commuter train 41 to Södertälje centrum: 12:41 \(in 8 min, 3 min late, live\)/);
  assert.match(text, /42X to Västerhaninge, 12:53: CANCELLED/);
  assert.match(text, /Gloskärr: the departures couldn't be fetched/);
  assert.match(text, /Märsta station \(it takes 10 min to get there/);
  assert.match(departuresText([], 'Europe/Stockholm', now), /No stops are set up/);
});
