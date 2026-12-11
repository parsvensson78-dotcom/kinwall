// Philips Hue on the family's screens (routes/hue.ts, hue.ts): signing in, registering on the bridge
// through the cloud, rooms and scenes, on/off/brightness, token refresh and reconnecting, what wall
// screens may do, and the voice assistant's lights tool. Hue is faked; nothing here reaches the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { decryptConfig, encryptConfig } from '../src/crypto.ts';
import { md5, pickGroup, pickScene, type HueGroup, type HueScene } from '../src/hue.ts';
import { runLights } from '../src/assistant-hue.ts';
import type { Env } from '../src/env.ts';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const ADMIN_KEY = 'fc_test_admin_key';
const ACCESS = 'FAKE-HUE-ACCESS';
const REFRESH = 'FAKE-HUE-REFRESH';
const APP_KEY = 'FAKE-HUE-APP-KEY';
const KITCHEN = '0b1c2d3e-0000-4000-8000-000000000001'; // grouped_light ids
const LIVING = '0b1c2d3e-0000-4000-8000-000000000002';
const HOME = '0b1c2d3e-0000-4000-8000-000000000009';
const COZY = '5ce0e000-0000-4000-8000-000000000001';

type Call = { method: string; url: URL; body: string; auth: string | null; appKey: string | null };

function fakeHue() {
  const calls: Call[] = [];
  const s = { refreshFails: false, accessOk: ACCESS, appKey: APP_KEY, linked: false, groupedStatus: 200, digestOnly: false };
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
  const fetch = (async (input: unknown, init: RequestInit = {}) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const method = init.method ?? 'GET';
    const body = typeof init.body === 'string' ? init.body : '';
    const h = new Headers(init.headers);
    const auth = h.get('authorization');
    calls.push({ method, url, body, auth, appKey: h.get('hue-application-key') });
    if (url.href === 'https://api.meethue.com/v2/oauth2/token') {
      const basicOk = !s.digestOnly && auth === `Basic ${btoa('hue-client:FAKE-HUE-SECRET')}`;
      const digestOk = auth?.startsWith('Digest ') && auth.includes(`response="${md5(`${md5('hue-client:oauth2_client@api.meethue.com:FAKE-HUE-SECRET')}:NONCE1:${md5('POST:/v2/oauth2/token')}`)}"`);
      if (!basicOk && !digestOk) return json({ error: 'invalid_client' }, 401, { 'www-authenticate': 'Digest realm="oauth2_client@api.meethue.com", nonce="NONCE1"' });
      const form = new URLSearchParams(body);
      if (form.get('grant_type') === 'authorization_code') {
        return form.get('code') === 'GOOD-CODE' ? json({ access_token: ACCESS, refresh_token: REFRESH, expires_in: 604800, token_type: 'bearer' }) : json({ error: 'invalid_grant' }, 400);
      }
      if (s.refreshFails) return json({ error: 'invalid_grant' }, 400);
      return json({ access_token: s.accessOk, refresh_token: REFRESH, expires_in: 604800 });
    }
    if (url.host === 'api.meethue.com' && url.pathname.startsWith('/route/')) {
      if (auth !== `Bearer ${s.accessOk}`) return json({ fault: 'Invalid Access Token' }, 401);
      const p = url.pathname.replace('/route', '');
      if (p === '/api/0/config' && method === 'PUT') { s.linked = true; return json([{ success: { '/config/linkbutton': true } }]); }
      if (p === '/api' && method === 'POST') return s.linked ? json([{ success: { username: s.appKey } }]) : json([{ error: { type: 101, description: 'link button not pressed' } }]);
      if (p.startsWith('/clip/v2/resource/')) {
        if (h.get('hue-application-key') !== s.appKey) return json({ errors: [{ description: 'unauthorized user' }] }, 403);
        const r = p.replace('/clip/v2/resource', '');
        if (r === '/grouped_light') {
          if (s.groupedStatus !== 200) return json({}, s.groupedStatus);
          return json({ errors: [], data: [
            { id: KITCHEN, owner: { rid: 'room-kitchen', rtype: 'room' }, on: { on: true }, dimming: { brightness: 62.4 } },
            { id: LIVING, owner: { rid: 'room-living', rtype: 'room' }, on: { on: false }, dimming: { brightness: 0 } },
            { id: HOME, owner: { rid: 'home-1', rtype: 'bridge_home' }, on: { on: true } },
            { id: 'stray', owner: { rid: 'room-gone', rtype: 'room' }, on: { on: false } },
          ] });
        }
        if (r === '/room') return json({ errors: [], data: [{ id: 'room-living', metadata: { name: 'Vardagsrum' } }, { id: 'room-kitchen', metadata: { name: 'Köket' } }] });
        if (r === '/zone') return json({ errors: [], data: [] });
        if (r === '/scene') return json({ errors: [], data: [
          { id: COZY, metadata: { name: 'Mysigt' }, group: { rid: 'room-living', rtype: 'room' }, status: { active: 'inactive' } },
          { id: 'scene-bright', metadata: { name: 'Ljust' }, group: { rid: 'room-kitchen', rtype: 'room' }, status: { active: 'static' } },
        ] });
        const m = r.match(/^\/(grouped_light|scene)\/([\w-]+)$/);
        if (m && method === 'PUT') {
          const known = m[1] === 'scene' ? [COZY, 'scene-bright'] : [KITCHEN, LIVING, HOME];
          return known.includes(m[2]) ? json({ errors: [], data: [{ rid: m[2], rtype: m[1] }] }) : json({ errors: [{ description: 'not found' }] }, 404);
        }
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
    ...(opts.configured === false ? {} : { HUE_CLIENT_ID: 'hue-client', HUE_CLIENT_SECRET: 'FAKE-HUE-SECRET' }),
  };
  const app = createApp();
  const raw = (method: string, p: string, key: string | null = ADMIN_KEY, body?: unknown, cookie?: string) =>
    app.request(p, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) } }, env);
  const send = async (method: string, p: string, key: string | null = ADMIN_KEY, body?: unknown) => {
    const res = await raw(method, p, key, body);
    return { status: res.status, body: (await res.json()) as any };
  };
  const displayKey = async () => (await send('POST', '/api/keys', ADMIN_KEY, { name: 'Wall', scope: 'display' })).body.key as string;
  const row = async () => (await db.prepare('SELECT * FROM hue').all<Record<string, any>>()).results[0];
  return { env, db, raw, send, displayKey, row };
}

async function withHue<T>(fake: ReturnType<typeof fakeHue>, fn: () => Promise<T>, logs: string[] = []): Promise<T> {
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

/** Signs in the way a browser does: start, then Hue's redirect back with the start's cookie. */
async function signIn(t: ReturnType<typeof makeApp>, code = 'GOOD-CODE') {
  const start = await t.raw('POST', '/api/hue/connect');
  assert.equal(start.status, 200);
  const url = new URL(((await start.json()) as { url: string }).url);
  const cookie = start.headers.get('set-cookie')!.split(';')[0];
  const res = await t.raw('GET', `/api/hue/callback?code=${code}&state=${url.searchParams.get('state')}`, null, undefined, cookie);
  return { url, cookie, res };
}

test('md5 matches the reference values (for Hue Digest sign-in)', () => {
  assert.equal(md5(''), 'd41d8cd98f00b204e9800998ecf8427e');
  assert.equal(md5('The quick brown fox jumps over the lazy dog'), '9e107d9d372bb6826bd81d3542a419d6');
  assert.equal(md5('å'.repeat(70)), 'f6fcd9345cc0e114a115648339a563e9'); // multi-byte, more than one block
});

test('without a Hue app on the server, Hue is unavailable and connecting says so', async () => {
  const t = makeApp({ configured: false });
  assert.deepEqual((await t.send('GET', '/api/hue')).body, { state: 'unavailable', groups: [], scenes: [] });
  assert.equal((await t.send('POST', '/api/hue/connect')).status, 503);
});

test('connecting: Hue sign-in link, registers on the bridge, sealed tokens, rooms and scenes show', async () => {
  const t = makeApp();
  const fake = fakeHue();
  const logs: string[] = [];
  await withHue(fake, async () => {
    const off = await t.send('GET', '/api/hue');
    assert.equal(off.body.state, 'off');
    assert.equal(off.body.redirectUri, 'https://kinwall.example/api/hue/callback');

    const { url, res } = await signIn(t);
    assert.equal(url.origin + url.pathname, 'https://api.meethue.com/v2/oauth2/authorize');
    assert.equal(url.searchParams.get('client_id'), 'hue-client');
    assert.equal(url.searchParams.get('response_type'), 'code');
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), 'https://kinwall.example/#/settings?tab=calendars&section=hue&hue=connected');

    // Registered on the bridge through the cloud: link button "pressed", then an app key.
    assert.ok(fake.calls.some((c) => c.method === 'PUT' && c.url.pathname === '/route/api/0/config' && JSON.parse(c.body).linkbutton === true));
    const row = await t.row();
    assert.ok(!row.config.includes(ACCESS) && !row.config.includes(REFRESH) && !row.config.includes(APP_KEY), 'tokens and app key are sealed');
    assert.equal((await decryptConfig(t.env, 'hue', row.config)).app_key, APP_KEY);

    const s = await t.send('GET', '/api/hue');
    assert.equal(s.body.state, 'ready');
    assert.deepEqual(s.body.groups, [
      { id: HOME, name: 'All lights', kind: 'home', on: true, brightness: null },
      { id: KITCHEN, name: 'Köket', kind: 'room', on: true, brightness: 62 },
      { id: LIVING, name: 'Vardagsrum', kind: 'room', on: false, brightness: 0 },
    ]);
    assert.deepEqual(s.body.scenes, [
      { id: 'scene-bright', name: 'Ljust', groupId: KITCHEN, active: true },
      { id: COZY, name: 'Mysigt', groupId: LIVING, active: false },
    ]);
    assert.ok(fake.calls.filter((c) => c.url.pathname.startsWith('/route/clip')).every((c) => c.appKey === APP_KEY && c.auth === `Bearer ${ACCESS}`));
  }, logs);
  const all = logs.join('\n');
  assert.ok(!all.includes(ACCESS) && !all.includes(REFRESH) && !all.includes(APP_KEY));
});

test('the token exchange falls back to Digest when Hue asks for it', async () => {
  const t = makeApp();
  const fake = fakeHue();
  fake.s.digestOnly = true;
  await withHue(fake, async () => {
    const { res } = await signIn(t);
    assert.match(res.headers.get('location')!, /hue=connected$/);
    const tokenCalls = fake.calls.filter((c) => c.url.pathname === '/v2/oauth2/token');
    assert.match(tokenCalls[0].auth!, /^Basic /);
    assert.match(tokenCalls[1].auth!, /^Digest username="hue-client", realm="oauth2_client@api.meethue.com", nonce="NONCE1", uri="\/v2\/oauth2\/token"/);
  });
});

test('the sign-in finishes only in the browser that started it; declined and bad codes go back as such', async () => {
  const t = makeApp();
  await withHue(fakeHue(), async () => {
    const start = await t.raw('POST', '/api/hue/connect');
    const state = new URL(((await start.json()) as { url: string }).url).searchParams.get('state');
    const cookie = start.headers.get('set-cookie')!;
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /Path=\/api\/hue\/callback/);
    const elsewhere = await t.raw('GET', `/api/hue/callback?code=GOOD-CODE&state=${state}`, null);
    assert.match(elsewhere.headers.get('location')!, /hue=elsewhere$/);
    const declined = await t.raw('GET', `/api/hue/callback?error=access_denied&state=${state}`, null, undefined, cookie.split(';')[0]);
    assert.match(declined.headers.get('location')!, /hue=canceled$/);
    const bad = await signIn(t, 'BAD-CODE');
    assert.match(bad.res.headers.get('location')!, /hue=failed$/);
    assert.equal(await t.row(), undefined);
  });
});

test('on, off, brightness and scenes reach Hue; wall screens may use them but not connect', async () => {
  const t = makeApp();
  const fake = fakeHue();
  await withHue(fake, async () => {
    await signIn(t);
    const wall = await t.displayKey();
    const s = await t.send('GET', '/api/hue', wall);
    assert.equal(s.body.state, 'ready');
    assert.equal(s.body.redirectUri, undefined);

    assert.equal((await t.send('PUT', `/api/hue/groups/${KITCHEN}`, wall, { on: false })).status, 200);
    assert.equal(fake.calls.at(-1)!.url.pathname, `/route/clip/v2/resource/grouped_light/${KITCHEN}`);
    assert.deepEqual(JSON.parse(fake.calls.at(-1)!.body), { on: { on: false } });
    assert.equal((await t.send('PUT', `/api/hue/groups/${LIVING}`, wall, { brightness: 40 })).status, 200);
    assert.deepEqual(JSON.parse(fake.calls.at(-1)!.body), { dimming: { brightness: 40 }, on: { on: true } });
    assert.equal((await t.send('POST', `/api/hue/scenes/${COZY}`, wall)).status, 200);
    assert.equal(fake.calls.at(-1)!.url.pathname, `/route/clip/v2/resource/scene/${COZY}`);
    assert.deepEqual(JSON.parse(fake.calls.at(-1)!.body), { recall: { action: 'active' } });

    assert.equal((await t.send('PUT', `/api/hue/groups/${KITCHEN}`, wall, { brightness: 101 })).status, 400);
    assert.equal((await t.send('PUT', `/api/hue/groups/${KITCHEN}`, wall, {})).status, 400);
    assert.equal((await t.send('PUT', '/api/hue/groups/unknown-room', wall, { on: true })).status, 404);
    assert.equal((await t.send('POST', '/api/hue/connect', wall)).status, 403);
    assert.equal((await t.send('DELETE', '/api/hue', wall)).status, 403);
    assert.ok(await t.row());
  });
});

test('an expired token is refreshed, a forgotten app key is made again, a refused refresh asks to connect again', async () => {
  const t = makeApp();
  const fake = fakeHue();
  await withHue(fake, async () => {
    await signIn(t);
    await t.db.prepare('UPDATE hue SET config = ?').bind(await encryptConfig(t.env, 'hue', { access_token: 'old', refresh_token: REFRESH, expires_at: 0, app_key: APP_KEY })).run();
    assert.equal((await t.send('PUT', `/api/hue/groups/${KITCHEN}`, ADMIN_KEY, { on: true })).status, 200);
    assert.ok(fake.calls.some((c) => c.url.pathname === '/v2/oauth2/token' && new URLSearchParams(c.body).get('grant_type') === 'refresh_token'));

    // Kinwall was removed from the bridge in the Hue app: it registers again by itself.
    fake.s.appKey = 'FAKE-HUE-APP-KEY-2';
    assert.equal((await t.send('PUT', `/api/hue/groups/${KITCHEN}`, ADMIN_KEY, { on: true })).status, 200);
    assert.equal((await decryptConfig(t.env, 'hue', (await t.row()).config)).app_key, 'FAKE-HUE-APP-KEY-2');

    // Hue revokes the sign-in.
    fake.s.accessOk = 'NEW-ONLY';
    fake.s.refreshFails = true;
    assert.equal((await t.send('PUT', `/api/hue/groups/${KITCHEN}`, ADMIN_KEY, { on: true })).status, 409);
    assert.equal((await t.row()).problem, 'reconnect');
    assert.equal((await t.send('GET', '/api/hue')).body.state, 'reconnect');

    fake.s.accessOk = ACCESS;
    fake.s.refreshFails = false;
    await signIn(t);
    assert.equal((await t.send('GET', '/api/hue')).body.state, 'ready');
  });
});

test('Hue not answering leaves the screens usable; disconnecting forgets the sign-in', async () => {
  const t = makeApp();
  const fake = fakeHue();
  await withHue(fake, async () => {
    await signIn(t);
    fake.s.groupedStatus = 500;
    const s = await t.send('GET', '/api/hue');
    assert.deepEqual({ state: s.body.state, groups: s.body.groups, unreachable: s.body.unreachable }, { state: 'ready', groups: [], unreachable: true });
    assert.equal((await t.send('DELETE', '/api/hue')).status, 200);
    assert.equal(await t.row(), undefined);
    assert.equal((await t.send('GET', '/api/hue')).body.state, 'off');
    assert.equal((await t.send('PUT', `/api/hue/groups/${KITCHEN}`, ADMIN_KEY, { on: true })).status, 409);
  });
});

const groups: HueGroup[] = [
  { id: 'h', name: 'All lights', kind: 'home', on: true, brightness: null },
  { id: 'k', name: 'Köket', kind: 'room', on: false, brightness: 0 },
  { id: 'v', name: 'Vardagsrum', kind: 'room', on: true, brightness: 50 },
  { id: 'u', name: 'Övervåningen', kind: 'zone', on: false, brightness: 0 },
];
const scenes: HueScene[] = [
  { id: 's1', name: 'Mysigt', groupId: 'v', active: false },
  { id: 's2', name: 'Ljust', groupId: 'k', active: false },
  { id: 's3', name: 'Ljust', groupId: 'v', active: false },
];

test('rooms and scenes are found by name the way people say them', () => {
  assert.equal(pickGroup(groups, 'i köket')?.id, 'k');
  assert.equal(pickGroup(groups, 'vardagsrummet')?.id, 'v');
  assert.equal(pickGroup(groups, 'övervåningen')?.id, 'u');
  assert.equal(pickGroup(groups, 'alla')?.id, 'h');
  assert.equal(pickGroup(groups, 'hela huset')?.id, 'h');
  assert.equal(pickGroup(groups, 'garaget'), null);
  assert.equal(pickScene(scenes, 'mysig')?.id, 's1');
  assert.equal(pickScene(scenes, 'ljust', 'v')?.id, 's3');
  assert.equal(pickScene(scenes, 'disco'), null);
});

test('lights by voice: on, off, dimming, scenes, and asks which room', async () => {
  const calls: string[] = [];
  const api = async (method: string, p: string, body?: unknown) => {
    calls.push(`${method} ${p} ${body === undefined ? '' : JSON.stringify(body)}`.trim());
    if (p === '/api/hue') return { status: 200, json: { state: 'ready', groups, scenes } };
    return { status: 200, json: { ok: true } };
  };
  assert.match(await runLights(api, { action: 'on', room: 'i köket' }), /Köket are now on/);
  assert.ok(calls.includes('PUT /api/hue/groups/k {"on":true}'));
  assert.match(await runLights(api, { action: 'off', room: 'allt' }), /whole home are now off/);
  assert.ok(calls.includes('PUT /api/hue/groups/h {"on":false}'));
  assert.match(await runLights(api, { action: 'brightness', room: 'vardagsrummet', delta: -20 }), /now at 30%/);
  assert.ok(calls.includes('PUT /api/hue/groups/v {"brightness":30}'));
  assert.match(await runLights(api, { action: 'brightness', room: 'vardagsrummet', delta: -80 }), /now off/);
  assert.match(await runLights(api, { action: 'scene', room: 'köket', scene: 'ljust' }), /Ljust in Köket/);
  assert.ok(calls.includes('POST /api/hue/scenes/s2'));
  assert.match(await runLights(api, { action: 'scene', room: '', scene: 'mysigt' }), /Mysigt in Vardagsrum/);
  assert.match(await runLights(api, { action: 'on', room: '' }), /^Error: which room\? The rooms are: Köket, Vardagsrum, Övervåningen, or every light/);
  assert.match(await runLights(api, { action: 'status' }), /Köket: off; Vardagsrum: on, 50%/);
  const off = async () => ({ status: 200, json: { state: 'off', groups: [], scenes: [] } });
  assert.match(await runLights(off, { action: 'on', room: 'köket' }), /not connected/);
});
