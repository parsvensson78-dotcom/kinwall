// Spotify on the family's speakers (routes/spotify.ts, spotify.ts, assistant-spotify.ts): signing in,
// sealed tokens, what wall screens may do, and the voice assistant finding music and starting it on
// a speaker. Spotify is faked; nothing here reaches the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { pickDevice, type SpotifyDevice } from '../src/spotify.ts';
import { runSpotify, sonosTakesOver } from '../src/assistant-spotify.ts';
import type { Env } from '../src/env.ts';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const ADMIN_KEY = 'fc_test_admin_key';
const ACCESS = 'FAKE-SPOTIFY-ACCESS';
const REFRESH = 'FAKE-SPOTIFY-REFRESH';

type Call = { method: string; url: URL; body: string; auth: string | null };

function fakeSpotify() {
  const calls: Call[] = [];
  const s = { access: ACCESS, premium: true, devices: [
    { id: 'dev-kitchen', name: 'Kök + 1', type: 'Speaker', is_active: false, is_restricted: false, volume_percent: 30 },
    { id: 'dev-bedroom', name: 'Sovrum', type: 'Speaker', is_active: true, is_restricted: false, volume_percent: 12 },
  ] };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetch = (async (input: unknown, init: RequestInit = {}) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const method = init.method ?? 'GET';
    const body = typeof init.body === 'string' ? init.body : '';
    const auth = new Headers(init.headers).get('authorization');
    calls.push({ method, url, body, auth });
    if (url.href === 'https://accounts.spotify.com/api/token') {
      if (auth !== `Basic ${btoa('spotify-client:FAKE-SPOTIFY-SECRET')}`) return json({ error: 'invalid_client' }, 401);
      const form = new URLSearchParams(body);
      if (form.get('grant_type') === 'authorization_code') {
        if (form.get('redirect_uri') !== 'https://kinwall.example/api/spotify/callback') return json({ error: 'invalid_grant' }, 400);
        return form.get('code') === 'GOOD-CODE' ? json({ access_token: ACCESS, refresh_token: REFRESH, expires_in: 3600 }) : json({ error: 'invalid_grant' }, 400);
      }
      return json({ access_token: s.access, expires_in: 3600 });
    }
    if (url.host === 'api.spotify.com') {
      if (auth !== `Bearer ${s.access}`) return json({ error: { status: 401, message: 'The access token expired' } }, 401);
      const p = url.pathname;
      if (p === '/v1/me/player/devices') return json({ devices: s.devices });
      if (p === '/v1/search') {
        const q = url.searchParams.get('q');
        // Spotify's search can put someone's odd playlist first: only Spotify's own "This Is" counts.
        if (q?.startsWith('This Is ')) return json({ playlists: { items: [{ name: '- English Songs', uri: 'spotify:playlist:odd', owner: { id: 'someone', display_name: 'someone' } }, { name: 'This Is The Beatles', uri: 'spotify:playlist:thisis', owner: { id: 'spotify', display_name: 'Spotify' } }] } });
        if (q === 'zzzz') return json({ artists: { items: [] }, playlists: { items: [] }, albums: { items: [] }, tracks: { items: [] } });
        return json({
          artists: { items: [{ name: 'The Beatles', uri: 'spotify:artist:beatles' }] },
          playlists: { items: [null, { name: 'Beatles Best', uri: 'spotify:playlist:best', owner: { display_name: 'Spotify' } }] },
          albums: { items: [] },
          tracks: { items: [{ name: 'Here Comes the Sun', uri: 'spotify:track:sun', artists: [{ name: 'The Beatles' }] }] },
        });
      }
      if (p === '/v1/me/player/play' && method === 'PUT') return s.premium ? new Response(null, { status: 204 }) : json({ error: { status: 403, message: 'Premium required', reason: 'PREMIUM_REQUIRED' } }, 403);
      if (p === '/v1/me/player/pause' && method === 'PUT') return new Response(null, { status: 204 });
    }
    return new Response('unexpected', { status: 599 });
  }) as typeof globalThis.fetch;
  return { s, calls, fetch };
}

function makeApp(opts: { configured?: boolean } = {}) {
  const db = openDb(':memory:');
  applyMigrations(db, MIGRATIONS_DIR);
  const env: Env = {
    DB: db as unknown as D1Database,
    ADMIN_API_KEY: ADMIN_KEY,
    ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    PUBLIC_URL: 'https://kinwall.example',
    ...(opts.configured === false ? {} : { SPOTIFY_CLIENT_ID: 'spotify-client', SPOTIFY_CLIENT_SECRET: 'FAKE-SPOTIFY-SECRET' }),
  };
  const app = createApp();
  const raw = (method: string, p: string, key: string | null = ADMIN_KEY, body?: unknown, cookie?: string) =>
    app.request(p, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) } }, env);
  const send = async (method: string, p: string, key: string | null = ADMIN_KEY, body?: unknown) => {
    const res = await raw(method, p, key, body);
    return { status: res.status, body: (await res.json()) as any };
  };
  const displayKey = async () => (await send('POST', '/api/keys', ADMIN_KEY, { name: 'Wall', scope: 'display' })).body.key as string;
  const row = async () => (await db.prepare('SELECT * FROM spotify').all<Record<string, any>>()).results[0];
  return { env, db, raw, send, displayKey, row };
}

async function withSpotify<T>(fake: ReturnType<typeof fakeSpotify>, fn: () => Promise<T>, logs: string[] = []): Promise<T> {
  const realFetch = globalThis.fetch;
  const real = { log: console.log, warn: console.warn, error: console.error, info: console.info };
  const capture = (...a: unknown[]) => { logs.push(a.map(String).join(' ')); };
  globalThis.fetch = fake.fetch;
  Object.assign(console, { log: capture, warn: capture, error: capture, info: capture });
  try {
    return await fn();
  } finally {
    globalThis.fetch = realFetch;
    Object.assign(console, real);
  }
}

async function signIn(t: ReturnType<typeof makeApp>, code = 'GOOD-CODE') {
  const start = await t.raw('POST', '/api/spotify/connect');
  assert.equal(start.status, 200);
  const url = new URL(((await start.json()) as { url: string }).url);
  const cookie = start.headers.get('set-cookie')!.split(';')[0];
  const res = await t.raw('GET', `/api/spotify/callback?code=${code}&state=${url.searchParams.get('state')}`, null, undefined, cookie);
  return { url, cookie, res };
}

test('without a Spotify app on the server, Spotify is unavailable and connecting says so', async () => {
  const t = makeApp({ configured: false });
  assert.deepEqual((await t.send('GET', '/api/spotify')).body, { state: 'unavailable', speakers: [] });
  assert.equal((await t.send('POST', '/api/spotify/connect')).status, 503);
});

test('connecting: the sign-in asks only to see and control playback, tokens are sealed, the speakers show', async () => {
  const t = makeApp();
  const fake = fakeSpotify();
  const logs: string[] = [];
  await withSpotify(fake, async () => {
    const off = await t.send('GET', '/api/spotify');
    assert.equal(off.body.state, 'off');
    assert.equal(off.body.redirectUri, 'https://kinwall.example/api/spotify/callback');
    const { url, res } = await signIn(t);
    assert.equal(url.origin + url.pathname, 'https://accounts.spotify.com/authorize');
    assert.equal(url.searchParams.get('scope'), 'user-read-playback-state user-modify-playback-state');
    assert.equal(url.searchParams.get('redirect_uri'), 'https://kinwall.example/api/spotify/callback');
    assert.equal(res.headers.get('location'), 'https://kinwall.example/#/settings?tab=calendars&section=spotify&spotify=connected');
    const row = await t.row();
    assert.ok(!row.config.includes(ACCESS) && !row.config.includes(REFRESH), 'tokens are sealed');
    assert.deepEqual((await t.send('GET', '/api/spotify')).body.speakers, ['Kök + 1', 'Sovrum']);
  }, logs);
  assert.ok(!logs.join('\n').includes(ACCESS), 'no token in the logs');
});

test('the sign-in finishes only in the browser that started it, and wall screens cannot connect or disconnect', async () => {
  const t = makeApp();
  const fake = fakeSpotify();
  await withSpotify(fake, async () => {
    const start = await t.raw('POST', '/api/spotify/connect');
    const state = new URL(((await start.json()) as { url: string }).url).searchParams.get('state');
    const other = await t.raw('GET', `/api/spotify/callback?code=GOOD-CODE&state=${state}`, null);
    assert.match(other.headers.get('location') ?? '', /spotify=elsewhere$/);
    assert.equal(await t.row(), undefined);
    const wall = await t.displayKey();
    assert.equal((await t.send('POST', '/api/spotify/connect', wall)).status, 403);
    assert.equal((await t.send('GET', '/api/spotify', wall)).status, 403);
    await signIn(t);
    assert.equal((await t.send('DELETE', '/api/spotify', wall)).status, 403);
    assert.ok(await t.row());
    assert.equal((await t.send('DELETE', '/api/spotify')).status, 200);
    assert.equal(await t.row(), undefined);
  });
});

test('speakers are found the way people say them', () => {
  const d = (name: string, active = false): SpotifyDevice => ({ id: name, name, type: 'Speaker', active, volume: 10 });
  const devices = [d('Kök + 1'), d('Sovrum', true), d('Våning 2')];
  assert.equal(pickDevice(devices, 'köket')?.name, 'Kök + 1');
  assert.equal(pickDevice(devices, 'i sovrummet')?.name, 'Sovrum');
  assert.equal(pickDevice(devices, 'våning två')?.name, 'Våning 2');
  assert.equal(pickDevice(devices, 'garaget'), null);
  assert.equal(pickDevice(devices)?.name, 'Sovrum', 'no room: the one playing');
});

test('a Google speaker is found by whose it is: "Leos rum" finds "Leos högtalare"', () => {
  const d = (name: string): SpotifyDevice => ({ id: name, name, type: 'CastAudio', active: false, volume: 30 });
  const devices = [d('EZPZ'), d('Leos högtalare'), d('Kök + 1')];
  assert.equal(pickDevice(devices, 'Leos rum')?.name, 'Leos högtalare');
  assert.equal(pickDevice(devices, 'Leos')?.name, 'Leos högtalare');
  assert.equal(pickDevice(devices, 'högtalaren i Leos rum')?.name, 'Leos högtalare');
  assert.equal(pickDevice(devices, 'Leo')?.name, 'Leos högtalare');
  assert.equal(pickDevice(devices, 'rummet'), null, 'a word every speaker could have finds none');
  assert.equal(pickDevice(devices, 'Mayas rum'), null);
  assert.equal(pickDevice([...devices, d('Leos Nest Mini')], 'Leos rum'), null, 'two of them: not a guess');
});

test('"Spela The Beatles i köket": Konrad finds the artist and starts it on the kitchen speaker', async () => {
  const t = makeApp();
  const fake = fakeSpotify();
  await withSpotify(fake, async () => {
    await signIn(t);
    const out = await runSpotify(t.env, { action: 'play', query: 'The Beatles', kind: '', room: 'köket' });
    assert.equal(out, 'Playing artist "The Beatles" on Kök + 1.');
    const play = fake.calls.find((c) => c.url.pathname === '/v1/me/player/play')!;
    assert.equal(play.url.searchParams.get('device_id'), 'dev-kitchen');
    assert.deepEqual(JSON.parse(play.body), { context_uri: 'spotify:artist:beatles' });

    assert.equal(await runSpotify(t.env, { action: 'play', query: 'Here Comes the Sun', kind: 'track' }), 'Playing track "Here Comes the Sun" by The Beatles on Sovrum.');
    assert.deepEqual(JSON.parse(fake.calls.filter((c) => c.url.pathname === '/v1/me/player/play').at(-1)!.body), { uris: ['spotify:track:sun'] });
    assert.match(await runSpotify(t.env, { action: 'play', query: 'zzzz' }), /found nothing/);
    assert.match(await runSpotify(t.env, { action: 'play', query: 'The Beatles', room: 'garaget' }), /can't reach that speaker.*Kök \+ 1, Sovrum/);
    assert.equal(await runSpotify(t.env, { action: 'pause' }), 'Done: pause on Sovrum.');
    assert.equal(sonosTakesOver({ action: 'pause' }, 'Done: pause on Sovrum.'), false);
    // "Stäng av musiken" in the kitchen, where Sonos plays: Spotify can't reach it, so Sonos pauses it
    // in the same step, without another round with the model.
    const away = await runSpotify(t.env, { action: 'pause', room: 'garaget' });
    assert.match(away, /can't reach that speaker/);
    assert.equal(sonosTakesOver({ action: 'pause', room: 'garaget' }, away), true);
    assert.equal(sonosTakesOver({ action: 'next' }, away), true);
    assert.equal(sonosTakesOver({ action: 'play', query: 'The Beatles' }, away), false, 'music to start goes to a favorite, as the answer says');
    assert.equal(sonosTakesOver(null, away), false);
    // Spotify sees no speaker at all: the answer says so in plain words.
    const all0 = fake.s.devices;
    fake.s.devices = [];
    assert.match(await runSpotify(t.env, { action: 'pause' }), /\(Spotify sees: none\)/);
    fake.s.devices = all0;

    // A sleeping Sonos speaker isn't on Spotify's list: Sonos wakes the room, and then it plays there.
    const all = fake.s.devices;
    fake.s.devices = all.filter((d) => d.id !== 'dev-kitchen');
    const woken: string[] = [];
    const wake = async (room: string) => { woken.push(room); fake.s.devices = all; return true; };
    const out2 = await runSpotify(t.env, { action: 'play', query: 'The Beatles', room: 'köket' }, wake, async () => {});
    assert.equal(out2, 'Playing artist "The Beatles" on Kök + 1.');
    assert.deepEqual(woken, ['köket']);
    fake.s.devices = all.filter((d) => d.id !== 'dev-kitchen');
    assert.match(await runSpotify(t.env, { action: 'play', query: 'The Beatles', room: 'köket' }, async () => false, async () => {}), /action favorite/);
    // A screen at home can start it on the Sonos speaker itself: an artist goes as their playlist.
    const home: unknown[] = [];
    await runSpotify(t.env, { action: 'play', query: 'The Beatles', room: 'köket' }, undefined, undefined, (p) => home.push(p));
    assert.deepEqual(home, [{ room: 'köket', uri: 'spotify:playlist:thisis', kind: 'playlist', name: 'This Is The Beatles', by: 'The Beatles' }]);
    fake.s.devices = all;
    fake.s.premium = false;
    assert.match(await runSpotify(t.env, { action: 'play', query: 'The Beatles' }), /Premium/);
    // An expired access token is refreshed once and the call goes through.
    fake.s.premium = true;
    fake.s.access = 'FAKE-SPOTIFY-ACCESS-2';
    assert.match(await runSpotify(t.env, { action: 'play', query: 'The Beatles', room: 'köket' }), /^Playing/);
  });
  const off = makeApp();
  assert.match(await runSpotify(off.env, { action: 'play', query: 'The Beatles' }), /not connected/);
});
