// Spotify on the family's speakers: the family signs in once with Spotify (routes/spotify.ts), and
// the voice assistant can then find an artist, album, playlist or song and start it on a speaker
// that Spotify can play on (Spotify Connect: Sonos speakers linked to Spotify, phones, computers).
// The tokens are sealed with the family key in the `spotify` row (migration 0175).
//
// Spotify's rules: the app (SPOTIFY_CLIENT_ID / _SECRET, developer.spotify.com) is the family's own,
// and starting playback needs Spotify Premium. Nothing here logs a token or a Spotify response body.
//   spotifyState(env)                         → 'unavailable' | 'off' | 'ready' | 'reconnect'
//   spotifyDevices(env)                       → the speakers Spotify can play on right now
//   spotifyPlay(env, { query, kind, room })   → finds the music and starts it on the room's speaker
import type { Env } from './env.ts';
import { decryptConfig, encryptConfig } from './crypto.ts';
import { roomKey } from './sonos.ts';

export const SPOTIFY_AUTH_URL = 'https://accounts.spotify.com/authorize';
export const SPOTIFY_TOKEN_URL = 'https://accounts.spotify.com/api/token';
const API = 'https://api.spotify.com/v1';
export const SPOTIFY_SCOPES = 'user-read-playback-state user-modify-playback-state';
const AAD = 'spotify';

type SpotifyEnv = Pick<Env, 'DB' | 'ENCRYPTION_KEY' | 'SPOTIFY_CLIENT_ID' | 'SPOTIFY_CLIENT_SECRET'>;
type Row = { config: string; problem: string | null };
export type SpotifyTokens = { access_token: string; refresh_token: string; expires_at: number };
export type SpotifyState = 'unavailable' | 'off' | 'ready' | 'reconnect';
export type SpotifyDevice = { id: string; name: string; type: string; active: boolean; volume: number | null };
export type SpotifyKind = 'artist' | 'album' | 'playlist' | 'track';

export class SpotifyNotConnected extends Error {
  constructor() { super('spotify not connected'); }
}
export class SpotifyReconnect extends Error {
  constructor() { super('spotify needs a new sign-in'); }
}
export class SpotifyError extends Error {
  status: number;
  reason: string;
  /** For "no such speaker": the music that was found, so it can still play another way. */
  found?: Found;
  constructor(what: string, status: number, reason = '') {
    super('spotify ' + what + ' failed with http ' + status + (reason ? ' (' + reason + ')' : ''));
    this.status = status;
    this.reason = reason;
  }
}

export const spotifyAvailable = (env: Pick<Env, 'SPOTIFY_CLIENT_ID' | 'SPOTIFY_CLIENT_SECRET'>) => !!(env.SPOTIFY_CLIENT_ID && env.SPOTIFY_CLIENT_SECRET);

const loadRow = (env: SpotifyEnv) => env.DB.prepare('SELECT config, problem FROM spotify WHERE id = 1').first<Row>();

export async function spotifyState(env: SpotifyEnv): Promise<SpotifyState> {
  if (!spotifyAvailable(env)) return 'unavailable';
  const row = await loadRow(env);
  if (!row) return 'off';
  return row.problem === 'reconnect' ? 'reconnect' : 'ready';
}

/** POSTs to Spotify's token endpoint (the code exchange or a refresh) as the family's app. */
export function spotifyToken(env: SpotifyEnv, body: Record<string, string>): Promise<Response> {
  return fetch(SPOTIFY_TOKEN_URL, {
    method: 'POST',
    headers: { authorization: 'Basic ' + btoa(env.SPOTIFY_CLIENT_ID + ':' + env.SPOTIFY_CLIENT_SECRET), 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString(),
  });
}

export async function saveSpotifySignIn(env: SpotifyEnv, tokens: SpotifyTokens): Promise<void> {
  const config = await encryptConfig(env, AAD, tokens);
  await env.DB.prepare('INSERT INTO spotify (id, config, problem, created_at) VALUES (1, ?, NULL, ?) ON CONFLICT(id) DO UPDATE SET config = excluded.config, problem = NULL')
    .bind(config, new Date().toISOString()).run();
}

export async function forgetSpotify(env: SpotifyEnv): Promise<void> {
  await env.DB.prepare('DELETE FROM spotify').run();
}

async function markReconnect(env: SpotifyEnv): Promise<never> {
  await env.DB.prepare("UPDATE spotify SET problem = 'reconnect'").run();
  throw new SpotifyReconnect();
}

/** A working access token, refreshed (and saved) when it's about to run out. */
async function accessToken(env: SpotifyEnv, force = false): Promise<string> {
  if (!spotifyAvailable(env)) throw new SpotifyNotConnected();
  const row = await loadRow(env);
  if (!row) throw new SpotifyNotConnected();
  if (row.problem === 'reconnect') throw new SpotifyReconnect();
  const config = (await decryptConfig(env, AAD, row.config)) as SpotifyTokens;
  if (!force && config.expires_at - 60_000 > Date.now()) return config.access_token;
  const res = await spotifyToken(env, { grant_type: 'refresh_token', refresh_token: config.refresh_token });
  if (res.status === 400 || res.status === 401) return markReconnect(env);
  if (!res.ok) throw new SpotifyError('sign-in refresh', res.status);
  const tok = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number };
  const next: SpotifyTokens = { access_token: tok.access_token, refresh_token: tok.refresh_token || config.refresh_token, expires_at: Date.now() + (tok.expires_in ?? 3600) * 1000 };
  await env.DB.prepare('UPDATE spotify SET config = ?').bind(await encryptConfig(env, AAD, next)).run();
  return next.access_token;
}

/** A Spotify Web API call, retried once with a fresh token when Spotify says the token ran out. */
async function call(env: SpotifyEnv, method: string, path: string, body?: unknown): Promise<Response> {
  const send = async (token: string) => fetch(API + path, {
    method,
    headers: { authorization: 'Bearer ' + token, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let res = await send(await accessToken(env));
  if (res.status === 401) res = await send(await accessToken(env, true));
  if (res.status === 401) return markReconnect(env);
  return res;
}

async function reason(res: Response): Promise<string> {
  const j = (await res.json().catch(() => null)) as { error?: { message?: string; reason?: string } } | null;
  return String(j?.error?.reason ?? j?.error?.message ?? '').slice(0, 120);
}

export async function spotifyDevices(env: SpotifyEnv): Promise<SpotifyDevice[]> {
  const res = await call(env, 'GET', '/me/player/devices');
  if (!res.ok) throw new SpotifyError('devices', res.status, await reason(res));
  const j = (await res.json()) as { devices?: { id: string | null; name: string; type: string; is_active: boolean; is_restricted?: boolean; volume_percent: number | null }[] };
  return (j.devices ?? []).filter((d) => d.id && !d.is_restricted).map((d) => ({ id: d.id!, name: d.name, type: d.type, active: d.is_active, volume: d.volume_percent }));
}

/** Words any speaker's name might have, which say nothing about which one it is. */
const PLAIN_WORDS = new Set(['rum', 'rummet', 'hogtalare', 'hogtalaren', 'hogtalarn', 'hogtalarna', 'room', 'speaker', 'speakers', 'google', 'nest', 'home', 'mini', 'hub', 'audio', 'max', 'the', 'pa', 'i', 'in']);
const nameWords = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3 && !PLAIN_WORDS.has(w));

/** "Leos rum" for a speaker Google calls "Leos högtalare": the one device sharing a telling word
 *  with what was said (a name, give or take its s). Two that fit: none, rather than a guess. */
function byOwner(devices: SpotifyDevice[], said: string): SpotifyDevice | null {
  const want = nameWords(said);
  if (!want.length) return null;
  const fits = devices.filter((d) => nameWords(d.name).some((n) => want.some((w) => n.startsWith(w) || w.startsWith(n))));
  return fits.length === 1 ? fits[0] : null;
}

/** The device whose name matches what was said ("köket" finds "Kök + 1"), else the playing one, else the only one. */
export function pickDevice(devices: SpotifyDevice[], room?: string): SpotifyDevice | null {
  const want = roomKey(room ?? '');
  if (want) {
    const letters = (s: string) => s.replace(/\p{N}+/gu, '');
    const keys = (d: SpotifyDevice) => roomKey(d.name);
    return devices.find((d) => keys(d) === want)
      ?? devices.find((d) => keys(d).startsWith(want) || want.startsWith(keys(d)))
      ?? devices.find((d) => { const k = letters(keys(d)); const w = letters(want); return k.length >= 3 && w.length >= 3 && (k.startsWith(w) || w.startsWith(k)); })
      ?? byOwner(devices, room ?? '');
  }
  return devices.find((d) => d.active) ?? (devices.length === 1 ? devices[0] : null);
}

export type Found = { kind: SpotifyKind; name: string; by: string | null; uri: string };

/** The best match for what was asked, of the kind asked for (or any kind: an artist first). */
export async function spotifyFind(env: SpotifyEnv, query: string, kind?: SpotifyKind): Promise<Found | null> {
  const types: SpotifyKind[] = kind ? [kind] : ['artist', 'playlist', 'album', 'track'];
  const q = new URLSearchParams({ q: query, type: types.join(','), limit: '3' });
  const res = await call(env, 'GET', '/search?' + q);
  if (!res.ok) throw new SpotifyError('search', res.status, await reason(res));
  const j = (await res.json()) as Record<string, { items?: ({ name: string; uri: string; artists?: { name: string }[]; owner?: { display_name?: string } } | null)[] } | undefined>;
  for (const type of types) {
    const item = j[type + 's']?.items?.find((x) => x);
    if (item) return { kind: type, name: item.name, by: item.artists?.[0]?.name ?? item.owner?.display_name ?? null, uri: item.uri };
  }
  return null;
}

/** Finds the music and starts it on the room's speaker. Spotify's list leaves out a Sonos speaker
 *  that has been idle a while (the phone app finds it on the home network, the Web API can't):
 *  `wake` (through Sonos) starts that room playing, which puts it back on the list. */
export async function spotifyPlay(env: SpotifyEnv, opts: { query: string; kind?: SpotifyKind; room?: string; wake?: (room: string) => Promise<boolean>; pause?: (ms: number) => Promise<void> }): Promise<{ found: Found; device: SpotifyDevice }> {
  const found = await spotifyFind(env, opts.query, opts.kind);
  if (!found) throw new SpotifyError('search', 404, 'nothing found');
  let devices = await spotifyDevices(env);
  let device = pickDevice(devices, opts.room);
  if (!device && opts.room && opts.wake && (await opts.wake(opts.room).catch(() => false))) {
    const pause = opts.pause ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    for (let i = 0; i < 4 && !device; i++) {
      await pause(1500);
      devices = await spotifyDevices(env);
      device = pickDevice(devices, opts.room);
    }
  }
  if (!device) {
    const err = new SpotifyError('device', 404, 'no such speaker; speakers: ' + devices.map((d) => d.name).join(', '));
    err.found = found;
    throw err;
  }
  const body = found.kind === 'track' ? { uris: [found.uri] } : { context_uri: found.uri };
  const res = await call(env, 'PUT', '/me/player/play?device_id=' + encodeURIComponent(device.id), body);
  if (!res.ok) throw new SpotifyError('play', res.status, await reason(res));
  return { found, device };
}

/** Spotify's own playlist of an artist's best-known songs is called "This Is <artist>" (a search, not copy). */
const THIS_IS = ['This', 'Is', ''].join(' ');

/** Spotify's own "This Is" playlist for the artist. Search puts other people's playlists first
 *  at times (one called "- English Songs" played instead of The Beatles), so only Spotify's own,
 *  named for the artist, counts. */
async function thisIs(env: SpotifyEnv, artist: string): Promise<Found | null> {
  const want = (THIS_IS + artist).toLowerCase();
  const q = new URLSearchParams({ q: THIS_IS + artist, type: 'playlist', limit: '10' });
  const res = await call(env, 'GET', '/search?' + q);
  if (!res.ok) return null;
  const j = (await res.json()) as { playlists?: { items?: ({ name: string; uri: string; owner?: { id?: string } } | null)[] } };
  const hit = j.playlists?.items?.find((x) => x && x.owner?.id === 'spotify' && x.name.toLowerCase() === want);
  return hit ? { kind: 'playlist', name: hit.name, by: artist, uri: hit.uri } : null;
}

/** What a Sonos speaker plays through the home network for `found`: an artist as Spotify's
 *  "This Is" playlist for them (Sonos plays albums, playlists and songs from Spotify, not artists). */
export async function homePlayable(env: SpotifyEnv, found: Found): Promise<Found> {
  if (found.kind !== 'artist') return found;
  const list = await thisIs(env, found.name).catch(() => null);
  if (list) return list;
  const album = await spotifyFind(env, found.name, 'album').catch(() => null);
  return album ?? found;
}

/** Pause, skip or go back on the room's speaker (or the one playing). */
export async function spotifyControl(env: SpotifyEnv, action: 'pause' | 'next' | 'previous', room?: string): Promise<SpotifyDevice> {
  const device = pickDevice(await spotifyDevices(env), room);
  if (!device) throw new SpotifyError('device', 404, 'no such speaker');
  const path = action === 'pause' ? '/me/player/pause' : '/me/player/' + action;
  const res = await call(env, action === 'pause' ? 'PUT' : 'POST', path + '?device_id=' + encodeURIComponent(device.id));
  if (!res.ok) throw new SpotifyError(action, res.status, await reason(res));
  return device;
}
