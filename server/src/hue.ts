// Philips Hue lights through the Hue Remote API (api.meethue.com), so a Kinwall that runs in the
// cloud (Cloudflare Workers) can turn lights on and off without reaching the home network. The
// family signs in once with Hue (routes/hue.ts); Kinwall then registers itself on the bridge
// remotely (no button press) and seals the tokens and the bridge's app key in the `hue` row
// (migration 0173) with the family key.
//
// This module is the one place that talks to Hue. routes/hue.ts serves it to the screens, and
// anything else on the server (the voice assistant) calls Kinwall's API, which lands here:
//   hueStatus(env)                              → every room and zone (and the whole home) with on/off and brightness, and the scenes
//   hueSetGroup(env, groupId, { on: false })     → or { brightness: 40 } (1–100, turns it on)
//   hueRecallScene(env, sceneId)                 → starts a scene in its room
//   pickGroup(groups, 'köket') / pickScene(...)  → by name, forgiving case, accents and "i"
// Every function throws HueNotConnected (no sign-in), HueReconnect (Hue refused the tokens; the row
// is marked so the screens say so) or HueError (anything else: the status only, never a body or a token).
import type { Env } from './env.ts';
import { decryptConfig, encryptConfig } from './crypto.ts';
import { roomKey } from './sonos.ts';

export const HUE_AUTH_URL = 'https://api.meethue.com/v2/oauth2/authorize';
export const HUE_TOKEN_URL = 'https://api.meethue.com/v2/oauth2/token';
export const HUE_ROUTE = 'https://api.meethue.com/route';
const HUE_CLIP = HUE_ROUTE + '/clip/v2/resource';
const AAD = 'hue'; // the sealed config's associated data

type HueEnv = Pick<Env, 'DB' | 'ENCRYPTION_KEY' | 'HUE_CLIENT_ID' | 'HUE_CLIENT_SECRET'>;
type Row = { config: string; problem: string | null };
export type HueTokens = { access_token: string; refresh_token: string; expires_at: number };
type HueConfig = HueTokens & { app_key?: string };

export type HueState = 'unavailable' | 'off' | 'ready' | 'reconnect';
export type HueGroup = {
  id: string; // the grouped_light id: what turns the room's lights on and off
  name: string;
  kind: 'home' | 'room' | 'zone'; // home: every light on the bridge
  on: boolean;
  brightness: number | null; // 0–100 while on, null when Hue didn't say
};
export type HueScene = { id: string; name: string; groupId: string | null; active: boolean };
export type HueStatus = { groups: HueGroup[]; scenes: HueScene[] };

export class HueNotConnected extends Error {
  constructor() { super('hue not connected'); }
}
export class HueReconnect extends Error {
  constructor() { super('hue needs a new sign-in'); }
}
export class HueError extends Error {
  status: number;
  constructor(what: string, status: number) {
    super('hue ' + what + ' failed with http ' + status);
    this.status = status;
  }
}

/** Whether this server has a Hue app (HUE_CLIENT_ID / _SECRET from developers.meethue.com). */
export const hueAvailable = (env: Pick<Env, 'HUE_CLIENT_ID' | 'HUE_CLIENT_SECRET'>) => !!(env.HUE_CLIENT_ID && env.HUE_CLIENT_SECRET);

const loadRow = (env: HueEnv) => env.DB.prepare('SELECT config, problem FROM hue WHERE id = 1').first<Row>();

export async function hueState(env: HueEnv): Promise<HueState> {
  if (!hueAvailable(env)) return 'unavailable';
  const row = await loadRow(env);
  if (!row) return 'off';
  return row.problem === 'reconnect' ? 'reconnect' : 'ready';
}

/** POSTs to Hue's token endpoint (the code exchange or a refresh): Basic first, and Digest when
 * Hue answers Basic with a Digest challenge, as its docs describe both. */
export async function hueToken(env: HueEnv, body: Record<string, string>): Promise<Response> {
  const send = (authorization: string) => fetch(HUE_TOKEN_URL, {
    method: 'POST',
    headers: { authorization, accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded;charset=utf-8' },
    body: new URLSearchParams(body).toString(),
  });
  const res = await send('Basic ' + btoa(env.HUE_CLIENT_ID + ':' + env.HUE_CLIENT_SECRET));
  const challenge = res.status === 401 ? res.headers.get('www-authenticate') ?? '' : '';
  const realm = /realm="([^"]*)"/.exec(challenge)?.[1];
  const nonce = /nonce="([^"]*)"/.exec(challenge)?.[1];
  if (!/^Digest/i.test(challenge) || !realm || !nonce) return res;
  const uri = new URL(HUE_TOKEN_URL).pathname;
  const response = md5(`${md5(`${env.HUE_CLIENT_ID}:${realm}:${env.HUE_CLIENT_SECRET}`)}:${nonce}:${md5(`POST:${uri}`)}`);
  const fields: [string, string][] = [['username', env.HUE_CLIENT_ID!], ['realm', realm], ['nonce', nonce], ['uri', uri], ['response', response]];
  return send('Digest ' + fields.map(([k, v]) => k + '="' + v + '"').join(', '));
}

/** Saves a fresh sign-in (replacing any earlier one); the bridge's app key is made on first use. */
export async function saveHueSignIn(env: HueEnv, tokens: HueTokens): Promise<void> {
  const config = await encryptConfig(env, AAD, tokens satisfies HueConfig);
  await env.DB.prepare('INSERT INTO hue (id, config, problem, created_at) VALUES (1, ?, NULL, ?) ON CONFLICT(id) DO UPDATE SET config = excluded.config, problem = NULL')
    .bind(config, new Date().toISOString()).run();
}

export async function forgetHue(env: HueEnv): Promise<void> {
  await env.DB.prepare('DELETE FROM hue').run();
}

async function markReconnect(env: HueEnv): Promise<never> {
  await env.DB.prepare("UPDATE hue SET problem = 'reconnect'").run();
  throw new HueReconnect();
}

async function saveConfig(env: HueEnv, row: Row, config: HueConfig): Promise<void> {
  row.config = await encryptConfig(env, AAD, config);
  await env.DB.prepare('UPDATE hue SET config = ?').bind(row.config).run();
}

/** The sealed config, with an access token refreshed (and saved) when it's about to run out or Hue refused it. */
async function freshConfig(env: HueEnv, row: Row, force = false): Promise<HueConfig> {
  const config = (await decryptConfig(env, AAD, row.config)) as HueConfig;
  if (!force && config.expires_at - 60_000 > Date.now()) return config;
  if (!config.refresh_token) return markReconnect(env);
  const res = await hueToken(env, { grant_type: 'refresh_token', refresh_token: config.refresh_token });
  if (res.status === 400 || res.status === 401) return markReconnect(env);
  if (!res.ok) throw new HueError('sign-in refresh', res.status);
  const tok = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number };
  const next: HueConfig = { ...config, access_token: tok.access_token, refresh_token: tok.refresh_token || config.refresh_token, expires_at: Date.now() + (tok.expires_in ?? 604_800) * 1000 };
  await saveConfig(env, row, next);
  return next;
}

async function connectedRow(env: HueEnv): Promise<Row> {
  if (!hueAvailable(env)) throw new HueNotConnected();
  const row = await loadRow(env);
  if (!row) throw new HueNotConnected();
  if (row.problem === 'reconnect') throw new HueReconnect();
  return row;
}

type V1Result = { success?: Record<string, unknown>; error?: { type?: number; description?: string } }[];

/** Registers Kinwall on the bridge through the cloud: "press" the link button remotely, then ask for an app key. */
async function registerAppKey(env: HueEnv, row: Row, config: HueConfig): Promise<HueConfig> {
  const v1 = async (method: 'PUT' | 'POST', path: string, body: unknown): Promise<V1Result> => {
    const res = await fetch(`${HUE_ROUTE}${path}`, {
      method,
      headers: { authorization: 'Bearer ' + config.access_token, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.status === 401) return markReconnect(env);
    if (!res.ok) throw new HueError('bridge registration', res.status);
    const data = await res.json().catch(() => null);
    return Array.isArray(data) ? (data as V1Result) : [];
  };
  await v1('PUT', '/api/0/config', { linkbutton: true });
  const made = await v1('POST', '/api', { devicetype: 'kinwall#family' });
  const key = made.find((r) => typeof r.success?.username === 'string')?.success?.username as string | undefined;
  if (!key) throw new HueError('bridge registration', 502);
  const next = { ...config, app_key: key };
  await saveConfig(env, row, next);
  return next;
}

/** One CLIP v2 call through the cloud, with one retry on a refused token or a forgotten app key. */
async function call<T>(env: HueEnv, row: Row, method: 'GET' | 'PUT', path: string, body?: unknown): Promise<T> {
  let force = false;
  for (let attempt = 0; ; attempt++) {
    let config = await freshConfig(env, row, force);
    if (!config.app_key) config = await registerAppKey(env, row, config);
    const res = await fetch(HUE_CLIP + path, {
      method,
      headers: { authorization: 'Bearer ' + config.access_token, 'hue-application-key': config.app_key!, 'content-type': 'application/json', accept: 'application/json' },
      body: method === 'PUT' ? JSON.stringify(body ?? {}) : undefined,
    });
    if (attempt === 0 && res.status === 401) { force = true; continue; }
    if (res.status === 401) return markReconnect(env);
    if (attempt === 0 && res.status === 403) {
      // The bridge forgot Kinwall's app key (removed in the Hue app): register again.
      await saveConfig(env, row, { ...config, app_key: undefined });
      continue;
    }
    if (!res.ok) throw new HueError(path.split('/')[1] || 'request', res.status);
    const text = await res.text();
    return (text ? JSON.parse(text) : {}) as T;
  }
}

type Ref = { rid: string; rtype: string };
type ApiGrouped = { id: string; owner?: Ref; on?: { on?: boolean }; dimming?: { brightness?: number } };
type ApiNamed = { id: string; metadata?: { name?: string }; services?: Ref[] };
type ApiScene = { id: string; metadata?: { name?: string }; group?: Ref; status?: { active?: string } };
type List<T> = { data?: T[] };

const KIND_ORDER = { home: 0, room: 1, zone: 2 } as const;

/** Every room and zone (and the whole home) with on/off and brightness, and every scene by its room. */
export async function hueStatus(env: HueEnv): Promise<HueStatus> {
  const row = await connectedRow(env);
  // In turn, not at once: the first call may refresh the token or register the app key.
  const grouped = await call<List<ApiGrouped>>(env, row, 'GET', '/grouped_light');
  const [rooms, zones, scenes] = await Promise.all([
    call<List<ApiNamed>>(env, row, 'GET', '/room'),
    call<List<ApiNamed>>(env, row, 'GET', '/zone'),
    call<List<ApiScene>>(env, row, 'GET', '/scene'),
  ]);
  const owners = new Map<string, { name: string; kind: 'room' | 'zone' }>();
  for (const r of rooms.data ?? []) owners.set(r.id, { name: r.metadata?.name || 'Room', kind: 'room' });
  for (const z of zones.data ?? []) owners.set(z.id, { name: z.metadata?.name || 'Zone', kind: 'zone' });
  const groupOf = new Map<string, string>(); // room/zone id → its grouped_light id
  const groups: HueGroup[] = [];
  for (const g of grouped.data ?? []) {
    const owner = g.owner;
    const known = owner && owners.get(owner.rid);
    if (owner?.rtype !== 'bridge_home' && !known) continue;
    if (owner && known) groupOf.set(owner.rid, g.id);
    const on = !!g.on?.on;
    groups.push({
      id: g.id,
      name: known ? known.name : 'All lights',
      kind: known ? known.kind : 'home',
      on,
      brightness: typeof g.dimming?.brightness === 'number' ? Math.round(g.dimming.brightness) : null,
    });
  }
  groups.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.name.localeCompare(b.name));
  const sceneList: HueScene[] = (scenes.data ?? []).map((s) => ({
    id: s.id,
    name: s.metadata?.name || 'Scene',
    groupId: (s.group && groupOf.get(s.group.rid)) ?? null,
    active: !!s.status?.active && s.status.active !== 'inactive',
  })).sort((a, b) => a.name.localeCompare(b.name));
  return { groups, scenes: sceneList };
}

/** Turns a room's (or zone's, or the whole home's) lights on or off, or sets their brightness (1–100, turns them on). */
export async function hueSetGroup(env: HueEnv, groupId: string, change: { on?: boolean; brightness?: number }): Promise<void> {
  const row = await connectedRow(env);
  const body: Record<string, unknown> = {};
  if (typeof change.brightness === 'number') {
    body.dimming = { brightness: Math.min(100, Math.max(1, Math.round(change.brightness))) };
    body.on = { on: true };
  }
  if (typeof change.on === 'boolean') body.on = { on: change.on };
  await call(env, row, 'PUT', `/grouped_light/${encodeURIComponent(groupId)}`, body);
}

export async function hueRecallScene(env: HueEnv, sceneId: string): Promise<void> {
  const row = await connectedRow(env);
  await call(env, row, 'PUT', `/scene/${encodeURIComponent(sceneId)}`, { recall: { action: 'active' } });
}

/** The group whose name matches, best first: exact, then a prefix. "Alla", "hela huset" and "all" find the whole home. */
export function pickGroup(groups: HueGroup[], name: string): HueGroup | null {
  const want = roomKey(name);
  if (!want) return null;
  if (/^(alla|allalampor|allt|helahuset|huset|hemma|all|alllights|everything|home|wholehome)$/.test(want)) {
    const home = groups.find((g) => g.kind === 'home');
    if (home) return home;
  }
  return groups.find((g) => roomKey(g.name) === want)
    ?? groups.find((g) => { const k = roomKey(g.name); return !!k && (k.startsWith(want) || want.startsWith(k)); })
    ?? null;
}

/** The scene whose name matches, in the given group when there is one: exact, then one containing the other. */
export function pickScene(scenes: HueScene[], name: string, groupId?: string | null): HueScene | null {
  const want = roomKey(name);
  if (!want) return null;
  const pool = groupId ? scenes.filter((s) => s.groupId === groupId) : scenes;
  return pool.find((s) => roomKey(s.name) === want)
    ?? pool.find((s) => { const k = roomKey(s.name); return !!k && (k.includes(want) || want.includes(k)); })
    ?? null;
}

// MD5 for Hue's Digest sign-in only (RFC 1321). Web Crypto has no MD5 in Node, and this is not
// used for anything secret on our side: Hue's Digest scheme asks for it.
export function md5(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const len = bytes.length;
  const words = new Uint32Array((((len + 8) >>> 6) + 1) * 16);
  for (let i = 0; i < len; i++) words[i >> 2] |= bytes[i] << ((i % 4) * 8);
  words[len >> 2] |= 0x80 << ((len % 4) * 8);
  words[words.length - 2] = len * 8;
  words[words.length - 1] = Math.floor(len / 0x20000000);
  const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  for (let o = 0; o < words.length; o += 16) {
    let a = a0, b = b0, c = c0, d = d0;
    for (let i = 0; i < 64; i++) {
      const r = i >> 4;
      let f: number, g: number;
      if (r === 0) { f = (b & c) | (~b & d); g = i; }
      else if (r === 1) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
      else if (r === 2) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
      else { f = c ^ (b | ~d); g = (7 * i) % 16; }
      const tmp = d;
      d = c;
      c = b;
      const sum = (a + f + K[i] + words[o + g]) >>> 0;
      const s = S[r * 4 + (i % 4)];
      b = (b + ((sum << s) | (sum >>> (32 - s)))) >>> 0;
      a = tmp;
    }
    a0 = (a0 + a) >>> 0; b0 = (b0 + b) >>> 0; c0 = (c0 + c) >>> 0; d0 = (d0 + d) >>> 0;
  }
  return [a0, b0, c0, d0].map((n) => Array.from({ length: 4 }, (_, i) => ((n >>> (i * 8)) & 0xff).toString(16).padStart(2, '0')).join('')).join('');
}
