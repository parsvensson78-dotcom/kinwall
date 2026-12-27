// Sonos on the family's screens (routes/sonos.ts, sonos.ts): signing in, the rooms and what plays,
// play/pause, volume, favorites, token refresh and reconnecting, and what wall screens may do.
// Sonos is faked; nothing here reaches the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { encryptConfig } from '../src/crypto.ts';
import { findRoom, pickRoom, roomKey, sonosControl, type SonosRoom } from '../src/sonos.ts';
import type { Env } from '../src/env.ts';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const ADMIN_KEY = 'fc_test_admin_key';
const ACCESS = 'FAKE-SONOS-ACCESS';
const REFRESH = 'FAKE-SONOS-REFRESH';
const KITCHEN = 'RINCON_000E58000001400:12';
const LIVING = 'RINCON_000E58000002400:7';
const REGROUPED = 'RINCON_000E58000001400:13';

type Call = { method: string; url: URL; body: string; auth: string | null };

function fakeSonos() {
  const calls: Call[] = [];
  const s = { refreshFails: false, accessOk: ACCESS, groupsStatus: 200 };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetch = (async (input: unknown, init: RequestInit = {}) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const method = init.method ?? 'GET';
    const body = typeof init.body === 'string' ? init.body : '';
    const auth = new Headers(init.headers).get('authorization');
    calls.push({ method, url, body, auth });
    if (url.href === 'https://api.sonos.com/login/v3/oauth/access') {
      if (auth !== `Basic ${btoa('sonos-client:FAKE-SONOS-SECRET')}`) return json({ error: 'invalid_client' }, 401);
      const form = new URLSearchParams(body);
      if (form.get('grant_type') === 'authorization_code') {
        return form.get('code') === 'GOOD-CODE' ? json({ access_token: ACCESS, refresh_token: REFRESH, expires_in: 86400, token_type: 'Bearer' }) : json({ error: 'invalid_grant' }, 400);
      }
      if (s.refreshFails) return json({ error: 'invalid_grant' }, 400);
      return json({ access_token: s.accessOk, refresh_token: REFRESH, expires_in: 86400 });
    }
    if (url.host === 'api.ws.sonos.com') {
      if (auth !== `Bearer ${s.accessOk}`) return json({ fault: 'Incorrect token' }, 401);
      const p = url.pathname.replace('/control/api/v1', '');
      if (p === '/households') return json({ households: [{ id: 'Sonos_HH1' }] });
      if (p === '/households/Sonos_HH1/groups') {
        if (s.groupsStatus !== 200) return json({}, s.groupsStatus);
        return json({
          groups: [
            { id: LIVING, name: 'Vardagsrum', coordinatorId: 'p2', playbackState: 'PLAYBACK_STATE_PAUSED', playerIds: ['p2', 'p3'] },
            { id: KITCHEN, name: 'Köket', coordinatorId: 'p1', playbackState: 'PLAYBACK_STATE_PLAYING', playerIds: ['p1'] },
          ],
          players: [{ id: 'p1', name: 'Köket' }, { id: 'p2', name: 'Vardagsrum' }, { id: 'p3', name: 'Sub' }],
        });
      }
      if (p === '/households/Sonos_HH1/favorites') return json({ items: [{ id: '7', name: 'P3', description: 'Radio', imageUrl: 'https://img.example/p3.png' }, { id: '9', name: 'Godnattlåtar', imageUrl: 'http://192.168.1.20:1400/getaa' }] });
      const g = p.match(/^\/groups\/([^/]+)\/(.+)$/);
      if (g) {
        const id = decodeURIComponent(g[1]);
        if (id !== KITCHEN && id !== LIVING) return json({ errorCode: 'ERROR_RESOURCE_GONE' }, 410);
        if (g[2] === 'groupVolume' && method === 'GET') return json({ volume: id === KITCHEN ? 25 : 40, muted: false, fixed: false });
        if (g[2] === 'playbackMetadata') {
          return id === KITCHEN
            ? json({ container: { name: 'Fredagsmys', imageUrl: 'https://img.example/list.png' }, currentItem: { track: { name: 'Dansa', artist: { name: 'Alex' }, album: { name: 'Hits' }, imageUrl: 'http://192.168.1.20:1400/art' } } })
            : json({});
        }
        if (g[2] === 'groups/modifyGroupMembers') return json({ group: { id: REGROUPED, name: 'Köket + 1' } });
        if (method === 'POST') return json({});
      }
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
    ...(opts.configured === false ? {} : { SONOS_CLIENT_ID: 'sonos-client', SONOS_CLIENT_SECRET: 'FAKE-SONOS-SECRET' }),
  };
  const app = createApp();
  const raw = (method: string, p: string, key: string | null = ADMIN_KEY, body?: unknown, cookie?: string) =>
    app.request(p, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) } }, env);
  const send = async (method: string, p: string, key: string | null = ADMIN_KEY, body?: unknown) => {
    const res = await raw(method, p, key, body);
    return { status: res.status, body: (await res.json()) as any };
  };
  const displayKey = async () => (await send('POST', '/api/keys', ADMIN_KEY, { name: 'Wall', scope: 'display' })).body.key as string;
  const row = async () => (await db.prepare('SELECT * FROM sonos').all<Record<string, any>>()).results[0];
  return { env, db, raw, send, displayKey, row };
}

async function withSonos<T>(fake: ReturnType<typeof fakeSonos>, fn: () => Promise<T>, logs: string[] = []): Promise<T> {
  const realFetch = globalThis.fetch;
  const real = { log: console.log, warn: console.warn, error: console.error, info: console.info };
  const capture = (...a: unknown[]) => { logs.push(a.map((x) => (x instanceof Error ? `${x.message} ${x.stack}` : String(x))).join(' ')); };
  globalThis.fetch = fake.fetch;
  Object.assign(console, { log: capture, warn: capture, error: capture, info: capture });
  try {
    return await fn();
  } finally {
    globalThis.fetch = realFetch;
    Object.assign(console, real);
  }
}

/** Signs in the way a browser does: start, then Sonos's redirect back with the start's cookie. */
async function signIn(t: ReturnType<typeof makeApp>, code = 'GOOD-CODE') {
  const start = await t.raw('POST', '/api/sonos/connect');
  assert.equal(start.status, 200);
  const url = new URL(((await start.json()) as { url: string }).url);
  const cookie = start.headers.get('set-cookie')!.split(';')[0];
  const res = await t.raw('GET', `/api/sonos/callback?code=${code}&state=${url.searchParams.get('state')}`, null, undefined, cookie);
  return { url, cookie, res };
}

test('without a Sonos app on the server, Sonos is unavailable and connecting says so', async () => {
  const t = makeApp({ configured: false });
  assert.deepEqual((await t.send('GET', '/api/sonos')).body, { state: 'unavailable', rooms: [] });
  assert.equal((await t.send('POST', '/api/sonos/connect')).status, 503);
});

test('connecting: Sonos sign-in link, the callback saves sealed tokens, and the rooms show', async () => {
  const t = makeApp();
  const fake = fakeSonos();
  const logs: string[] = [];
  await withSonos(fake, async () => {
    const off = await t.send('GET', '/api/sonos');
    assert.equal(off.body.state, 'off');
    assert.equal(off.body.redirectUri, 'https://kinwall.example/api/sonos/callback');

    const { url, res } = await signIn(t);
    assert.equal(url.origin + url.pathname, 'https://api.sonos.com/login/v3/oauth');
    assert.equal(url.searchParams.get('client_id'), 'sonos-client');
    assert.equal(url.searchParams.get('scope'), 'playback-control-all');
    assert.equal(url.searchParams.get('response_type'), 'code');
    assert.equal(url.searchParams.get('redirect_uri'), 'https://kinwall.example/api/sonos/callback');
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), 'https://kinwall.example/#/settings?tab=calendars&section=sonos&sonos=connected');

    const row = await t.row();
    assert.ok(row.config.length > 0);
    assert.ok(!row.config.includes(ACCESS) && !row.config.includes(REFRESH), 'tokens are sealed');

    const s = await t.send('GET', '/api/sonos');
    assert.equal(s.body.state, 'ready');
    assert.deepEqual(s.body.rooms.map((r: SonosRoom) => r.name), ['Köket', 'Vardagsrum']);
    const kitchen = s.body.rooms[0];
    assert.equal(kitchen.id, KITCHEN);
    assert.equal(kitchen.playback, 'playing');
    assert.equal(kitchen.volume, 25);
    // The track's own art is on the speaker (http://192.168…), so the playlist's https art shows.
    assert.deepEqual(kitchen.track, { title: 'Dansa', artist: 'Alex', album: 'Hits', image: 'https://img.example/list.png', source: 'Fredagsmys' });
    assert.deepEqual(s.body.rooms[1].speakers, ['Vardagsrum', 'Sub']);
    assert.deepEqual(s.body.rooms[1].members, [{ id: 'p2', name: 'Vardagsrum' }, { id: 'p3', name: 'Sub' }]);
    assert.equal(s.body.rooms[1].track, null);
    assert.equal((await t.row()).household_id, 'Sonos_HH1');
  }, logs);
  assert.ok(!logs.join('\n').includes(ACCESS) && !logs.join('\n').includes(REFRESH));
});

test("the sign-in finishes only in the browser that started it, and only once", async () => {
  const t = makeApp();
  const fake = fakeSonos();
  await withSonos(fake, async () => {
    const start = await t.raw('POST', '/api/sonos/connect');
    const url = new URL(((await start.json()) as { url: string }).url);
    const state = url.searchParams.get('state');
    const cookie = start.headers.get('set-cookie')!;
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /Path=\/api\/sonos\/callback/);
    const elsewhere = await t.raw('GET', `/api/sonos/callback?code=GOOD-CODE&state=${state}`, null);
    assert.match(elsewhere.headers.get('location')!, /sonos=elsewhere$/);
    assert.equal(await t.row(), undefined);
    const mine = await t.raw('GET', `/api/sonos/callback?code=GOOD-CODE&state=${state}`, null, undefined, cookie.split(';')[0]);
    assert.match(mine.headers.get('location')!, /sonos=connected$/);
    await t.db.prepare('DELETE FROM sonos').run();
    const again = await t.raw('GET', `/api/sonos/callback?code=GOOD-CODE&state=${state}`, null, undefined, cookie.split(';')[0]);
    assert.match(again.headers.get('location')!, /sonos=failed$/);
    assert.equal(await t.row(), undefined);
  });
});

test('a declined sign-in goes back as canceled; a bad code as failed', async () => {
  const t = makeApp();
  await withSonos(fakeSonos(), async () => {
    const start = await t.raw('POST', '/api/sonos/connect');
    const state = new URL(((await start.json()) as { url: string }).url).searchParams.get('state');
    const res = await t.raw('GET', `/api/sonos/callback?error=access_denied&state=${state}`, null, undefined, start.headers.get('set-cookie')!.split(';')[0]);
    assert.match(res.headers.get('location')!, /sonos=canceled$/);
    const bad = await signIn(t, 'BAD-CODE');
    assert.match(bad.res.headers.get('location')!, /sonos=failed$/);
    assert.equal(await t.row(), undefined);
  });
});

test('play, pause, skip, volume and favorites reach the right room', async () => {
  const t = makeApp();
  const fake = fakeSonos();
  await withSonos(fake, async () => {
    await signIn(t);
    const room = encodeURIComponent(KITCHEN);
    for (const [action, command] of [['play', 'play'], ['pause', 'pause'], ['toggle', 'togglePlayPause'], ['next', 'skipToNextTrack'], ['previous', 'skipToPreviousTrack']]) {
      const r = await t.send('POST', `/api/sonos/rooms/${room}/${action}`);
      assert.equal(r.status, 200, action);
      assert.equal(fake.calls.at(-1)!.url.pathname, `/control/api/v1/groups/${room}/playback/${command}`);
    }
    assert.equal((await t.send('PUT', `/api/sonos/rooms/${room}/volume`, ADMIN_KEY, { volume: 30 })).status, 200);
    assert.deepEqual(JSON.parse(fake.calls.at(-1)!.body), { volume: 30 });
    await t.send('PUT', `/api/sonos/rooms/${room}/volume`, ADMIN_KEY, { delta: -5 });
    assert.equal(fake.calls.at(-1)!.url.pathname, `/control/api/v1/groups/${room}/groupVolume/relative`);
    assert.deepEqual(JSON.parse(fake.calls.at(-1)!.body), { volumeDelta: -5 });
    assert.equal((await t.send('PUT', `/api/sonos/rooms/${room}/volume`, ADMIN_KEY, { volume: 101 })).status, 400);
    assert.equal((await t.send('PUT', `/api/sonos/rooms/${room}/volume`, ADMIN_KEY, {})).status, 400);

    const favs = await t.send('GET', '/api/sonos/favorites');
    assert.deepEqual(favs.body.favorites, [{ id: '7', name: 'P3', description: 'Radio', image: 'https://img.example/p3.png' }, { id: '9', name: 'Godnattlåtar', description: null, image: null }]);
    const play = await t.send('POST', `/api/sonos/rooms/${room}/favorite`, ADMIN_KEY, { favoriteId: '7' });
    assert.equal(play.status, 200);
    assert.equal(fake.calls.at(-1)!.url.pathname, `/control/api/v1/groups/${room}/favorites`);
    assert.deepEqual(JSON.parse(fake.calls.at(-1)!.body), { favoriteId: '7', playOnCompletion: true, action: 'REPLACE' });

    assert.equal((await t.send('POST', `/api/sonos/rooms/${room}/shuffle`)).status, 400);
    const gone = await t.send('POST', `/api/sonos/rooms/${encodeURIComponent('RINCON_OLD:1')}/play`);
    assert.equal(gone.status, 404);
  });
});

test('wall screens play and change the volume but cannot connect or disconnect', async () => {
  const t = makeApp();
  await withSonos(fakeSonos(), async () => {
    await signIn(t);
    const wall = await t.displayKey();
    const s = await t.send('GET', '/api/sonos', wall);
    assert.equal(s.body.state, 'ready');
    assert.equal(s.body.redirectUri, undefined);
    assert.equal((await t.send('POST', `/api/sonos/rooms/${encodeURIComponent(KITCHEN)}/pause`, wall)).status, 200);
    assert.equal((await t.send('PUT', `/api/sonos/rooms/${encodeURIComponent(KITCHEN)}/volume`, wall, { delta: 5 })).status, 200);
    assert.equal((await t.send('GET', '/api/sonos/favorites', wall)).status, 200);
    assert.equal((await t.send('POST', `/api/sonos/rooms/${encodeURIComponent(KITCHEN)}/favorite`, wall, { favoriteId: '7' })).status, 200);
    assert.equal((await t.send('POST', '/api/sonos/connect', wall)).status, 403);
    assert.equal((await t.send('DELETE', '/api/sonos', wall)).status, 403);
    assert.ok(await t.row());
  });
});

test('grouping speakers: a room gets exactly the chosen speakers, from wall screens too', async () => {
  const t = makeApp();
  const fake = fakeSonos();
  await withSonos(fake, async () => {
    await signIn(t);
    const wall = await t.displayKey();
    const group = (room: string, speakerIds: string[]) => t.send('PUT', `/api/sonos/rooms/${encodeURIComponent(room)}/speakers`, wall, { speakerIds });
    const modified = () => fake.calls.filter((c) => c.url.pathname.endsWith('/groups/modifyGroupMembers'));

    // The living room's speaker joins the kitchen; the group's new id comes back.
    const joined = await group(KITCHEN, ['p1', 'p2']);
    assert.equal(joined.status, 200);
    assert.deepEqual(joined.body, { ok: true, roomId: REGROUPED });
    assert.equal(modified().at(-1)!.url.pathname, `/control/api/v1/groups/${encodeURIComponent(KITCHEN)}/groups/modifyGroupMembers`);
    assert.deepEqual(JSON.parse(modified().at(-1)!.body), { playerIdsToAdd: ['p2'], playerIdsToRemove: [] });

    // Taking one out, and swapping.
    await group(LIVING, ['p2']);
    assert.deepEqual(JSON.parse(modified().at(-1)!.body), { playerIdsToAdd: [], playerIdsToRemove: ['p3'] });
    await group(LIVING, ['p1', 'p3', 'p1']);
    assert.deepEqual(JSON.parse(modified().at(-1)!.body), { playerIdsToAdd: ['p1'], playerIdsToRemove: ['p2'] });

    // Nothing to change: Sonos isn't asked to. No speakers, unknown ones or an old room: refused.
    const before = modified().length;
    assert.deepEqual((await group(KITCHEN, ['p1'])).body, { ok: true, roomId: KITCHEN });
    assert.equal((await group(KITCHEN, [])).status, 400);
    assert.equal((await group(KITCHEN, ['p1', 'nope'])).status, 404);
    assert.equal((await group('RINCON_OLD:1', ['p1'])).status, 404);
    assert.equal(modified().length, before);
  });
});

test('an expired token is refreshed; a refused refresh asks to connect again', async () => {
  const t = makeApp();
  const fake = fakeSonos();
  await withSonos(fake, async () => {
    await signIn(t);
    await t.db.prepare('UPDATE sonos SET config = ?').bind(await encryptConfig(t.env, 'sonos', { access_token: 'old', refresh_token: REFRESH, expires_at: 0 })).run();
    assert.equal((await t.send('POST', `/api/sonos/rooms/${encodeURIComponent(KITCHEN)}/play`)).status, 200);
    const refresh = fake.calls.find((c) => c.url.pathname === '/login/v3/oauth/access' && new URLSearchParams(c.body).get('grant_type') === 'refresh_token');
    assert.ok(refresh);

    // Sonos revokes the sign-in: the token stops working and so does the refresh.
    fake.s.accessOk = 'NEW-ONLY';
    fake.s.refreshFails = true;
    const r = await t.send('POST', `/api/sonos/rooms/${encodeURIComponent(KITCHEN)}/play`);
    assert.equal(r.status, 409);
    assert.equal((await t.row()).problem, 'reconnect');
    assert.equal((await t.send('GET', '/api/sonos')).body.state, 'reconnect');

    // Connecting again clears it.
    fake.s.accessOk = ACCESS;
    fake.s.refreshFails = false;
    await signIn(t);
    assert.equal((await t.send('GET', '/api/sonos')).body.state, 'ready');
  });
});

test("Sonos not answering leaves the screens usable", async () => {
  const t = makeApp();
  const fake = fakeSonos();
  await withSonos(fake, async () => {
    await signIn(t);
    fake.s.groupsStatus = 500;
    const s = await t.send('GET', '/api/sonos');
    assert.equal(s.status, 200);
    assert.deepEqual({ state: s.body.state, rooms: s.body.rooms, unreachable: s.body.unreachable }, { state: 'ready', rooms: [], unreachable: true });
  });
});

test('disconnecting forgets the sign-in', async () => {
  const t = makeApp();
  await withSonos(fakeSonos(), async () => {
    await signIn(t);
    assert.equal((await t.send('DELETE', '/api/sonos')).status, 200);
    assert.equal(await t.row(), undefined);
    assert.equal((await t.send('GET', '/api/sonos')).body.state, 'off');
    assert.equal((await t.send('POST', `/api/sonos/rooms/${encodeURIComponent(KITCHEN)}/play`)).status, 409);
  });
});

test('rooms are found by name the way people say them (for voice)', async () => {
  const room = (name: string, speakers: string[] = [name]): SonosRoom => ({ id: name, name, playback: 'idle', volume: 10, muted: false, fixedVolume: false, speakers, members: speakers.map((n) => ({ id: n, name: n })), track: null });
  const rooms = [room('Köket'), room('Vardagsrum', ['Vardagsrum', 'Sub']), room('Sovrum Leo')];
  assert.equal(roomKey('I köket'), 'koket');
  assert.equal(pickRoom(rooms, 'köket')?.name, 'Köket');
  assert.equal(pickRoom(rooms, 'i köket')?.name, 'Köket');
  assert.equal(pickRoom(rooms, 'KOKET')?.name, 'Köket');
  assert.equal(pickRoom(rooms, 'vardagsrummet')?.name, 'Vardagsrum');
  assert.equal(pickRoom(rooms, 'sub')?.name, 'Vardagsrum');
  assert.equal(pickRoom(rooms, 'sovrum')?.name, 'Sovrum Leo');
  assert.equal(pickRoom(rooms, 'garaget'), null);
  assert.equal(pickRoom(rooms, ''), null);
  // Grouped rooms are named after the group ("Kök + 1"): "köket" still finds it.
  const grouped = [room('Kök + 1', ['Kök', 'Kök 2']), room('Sovrum'), room('Våning 2')];
  assert.equal(pickRoom(grouped, 'köket')?.name, 'Kök + 1');
  assert.equal(pickRoom(grouped, 'i köket')?.name, 'Kök + 1');
  assert.equal(pickRoom(grouped, 'Kök + 1')?.name, 'Kök + 1');
  assert.equal(pickRoom(grouped, 'våning två')?.name, 'Våning 2');
  assert.equal(pickRoom(grouped, 'garaget'), null);

  // The same functions serve server-side callers such as a voice assistant.
  const t = makeApp();
  const fake = fakeSonos();
  await withSonos(fake, async () => {
    await signIn(t);
    const kitchen = await findRoom(t.env, 'köket');
    assert.equal(kitchen?.id, KITCHEN);
    await sonosControl(t.env, kitchen!.id, 'pause');
    assert.equal(fake.calls.at(-1)!.url.pathname, `/control/api/v1/groups/${encodeURIComponent(KITCHEN)}/playback/pause`);
  });
});
