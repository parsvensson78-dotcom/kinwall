// Sonos speakers through Sonos's cloud Control API (docs.sonos.com), so a Kinwall that runs in the
// cloud (Cloudflare Workers) can play, pause and change the volume without reaching the home
// network. The family signs in once with Sonos (routes/sonos.ts); the tokens are sealed in the
// `sonos` row (migration 0172) with the family key.
//
// This module is the one place that talks to Sonos. routes/sonos.ts serves it to the screens, and
// anything else on the server (a voice assistant, MCP tools) can call the same functions:
//   sonosRooms(env)                          → every room (Sonos group) with what's playing and its volume
//   findRoom(env, 'köket')                   → a room by name, forgiving case, accents and "the"
//   sonosControl(env, roomId, 'pause')       → play | pause | toggle | next | previous
//   sonosVolume(env, roomId, { volume: 30 }) → or { delta: -5 }, or { muted: true }
//   sonosGroup(env, roomId, speakerIds)      → the room gets exactly these speakers; its new id
//   sonosFavorites(env) / sonosPlayFavorite(env, roomId, favoriteId)
// Every function throws SonosNotConnected (no sign-in), SonosReconnect (Sonos refused the tokens;
// the row is marked so the screens say so) or SonosError (anything else: the status only, never a
// body or a token).
import type { Env } from './env.ts';
import { decryptConfig, encryptConfig } from './crypto.ts';

export const SONOS_AUTH_URL = 'https://api.sonos.com/login/v3/oauth';
export const SONOS_TOKEN_URL = 'https://api.sonos.com/login/v3/oauth/access';
export const SONOS_CONTROL = 'https://api.ws.sonos.com/control/api/v1';
export const SONOS_SCOPE = 'playback-control-all';
const AAD = 'sonos'; // the sealed config's associated data

type SonosEnv = Pick<Env, 'DB' | 'ENCRYPTION_KEY' | 'SONOS_CLIENT_ID' | 'SONOS_CLIENT_SECRET'>;
type Row = { config: string; household_id: string | null; problem: string | null };
export type SonosTokens = { access_token: string; refresh_token: string; expires_at: number };

export type SonosState = 'unavailable' | 'off' | 'ready' | 'reconnect';
export type SonosAction = 'play' | 'pause' | 'toggle' | 'next' | 'previous';
export type SonosTrack = { title: string; artist: string | null; album: string | null; image: string | null; source: string | null };
export type SonosRoom = {
  id: string; // the Sonos group id: changes when speakers are grouped differently
  name: string;
  playback: 'playing' | 'paused' | 'idle' | 'buffering';
  volume: number | null; // 0–100, null when Sonos didn't say
  muted: boolean;
  fixedVolume: boolean; // a speaker whose volume is set elsewhere (a TV's, an amp's)
  speakers: string[]; // the speakers' own names in this room
  members: { id: string; name: string }[]; // the same speakers with their ids, for grouping
  track: SonosTrack | null;
};
export type SonosFavorite = { id: string; name: string; description: string | null; image: string | null };

export class SonosNotConnected extends Error {
  constructor() { super('sonos not connected'); }
}
export class SonosReconnect extends Error {
  constructor() { super('sonos needs a new sign-in'); }
}
export class SonosError extends Error {
  status: number;
  constructor(what: string, status: number) {
    super('sonos ' + what + ' failed with http ' + status);
    this.status = status;
  }
}

/** Whether this server has a Sonos app (SONOS_CLIENT_ID / _SECRET from developer.sonos.com). */
export const sonosAvailable = (env: Pick<Env, 'SONOS_CLIENT_ID' | 'SONOS_CLIENT_SECRET'>) => !!(env.SONOS_CLIENT_ID && env.SONOS_CLIENT_SECRET);

const loadRow = (env: SonosEnv) => env.DB.prepare('SELECT config, household_id, problem FROM sonos WHERE id = 1').first<Row>();

export async function sonosState(env: SonosEnv): Promise<SonosState> {
  if (!sonosAvailable(env)) return 'unavailable';
  const row = await loadRow(env);
  if (!row) return 'off';
  return row.problem === 'reconnect' ? 'reconnect' : 'ready';
}

const basic = (env: SonosEnv) => 'Basic ' + btoa(env.SONOS_CLIENT_ID + ':' + env.SONOS_CLIENT_SECRET);

/** POSTs to Sonos's token endpoint (the code exchange or a refresh). */
export async function sonosToken(env: SonosEnv, body: Record<string, string>): Promise<Response> {
  return fetch(SONOS_TOKEN_URL, {
    method: 'POST',
    headers: { authorization: basic(env), 'content-type': 'application/x-www-form-urlencoded;charset=utf-8' },
    body: new URLSearchParams(body).toString(),
  });
}

/** Saves a fresh sign-in (replacing any earlier one) and finds the household to control. */
export async function saveSonosSignIn(env: SonosEnv, tokens: SonosTokens): Promise<void> {
  const config = await encryptConfig(env, AAD, tokens);
  await env.DB.prepare('INSERT INTO sonos (id, config, household_id, problem, created_at) VALUES (1, ?, NULL, NULL, ?) ON CONFLICT(id) DO UPDATE SET config = excluded.config, household_id = NULL, problem = NULL')
    .bind(config, new Date().toISOString()).run();
}

export async function forgetSonos(env: SonosEnv): Promise<void> {
  await env.DB.prepare('DELETE FROM sonos').run();
}

async function markReconnect(env: SonosEnv): Promise<never> {
  await env.DB.prepare("UPDATE sonos SET problem = 'reconnect'").run();
  throw new SonosReconnect();
}

/** A current access token, refreshed (and saved, sealed) when it's about to run out or Sonos refused it. */
async function accessToken(env: SonosEnv, row: Row, force = false): Promise<string> {
  const tokens = (await decryptConfig(env, AAD, row.config)) as SonosTokens;
  if (!force && tokens.expires_at - 60_000 > Date.now()) return tokens.access_token;
  if (!tokens.refresh_token) return markReconnect(env);
  const res = await sonosToken(env, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token });
  if (res.status === 400 || res.status === 401) return markReconnect(env);
  if (!res.ok) throw new SonosError('sign-in refresh', res.status);
  const tok = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number };
  const next: SonosTokens = { access_token: tok.access_token, refresh_token: tok.refresh_token || tokens.refresh_token, expires_at: Date.now() + (tok.expires_in ?? 86_400) * 1000 };
  row.config = await encryptConfig(env, AAD, next);
  await env.DB.prepare('UPDATE sonos SET config = ?').bind(row.config).run();
  return next.access_token;
}

async function connectedRow(env: SonosEnv): Promise<Row> {
  if (!sonosAvailable(env)) throw new SonosNotConnected();
  const row = await loadRow(env);
  if (!row) throw new SonosNotConnected();
  if (row.problem === 'reconnect') throw new SonosReconnect();
  return row;
}

/** One Control API call, with one retry on a refused token (it may have been revoked early). */
async function call<T>(env: SonosEnv, row: Row, method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const token = await accessToken(env, row, attempt > 0);
    const res = await fetch(`${SONOS_CONTROL}${path}`, {
      method,
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', 'user-agent': 'Kinwall' },
      body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
    });
    if (res.status === 401 && attempt === 0) continue;
    if (res.status === 401) return markReconnect(env);
    if (!res.ok) throw new SonosError(path.split('/').slice(-1)[0] || 'request', res.status);
    const text = await res.text();
    return (text ? JSON.parse(text) : {}) as T;
  }
}

/** The household the screens control: remembered after the first look. */
async function household(env: SonosEnv, row: Row): Promise<string> {
  if (row.household_id) return row.household_id;
  const data = await call<{ households?: { id: string }[] }>(env, row, 'GET', '/households');
  const id = data.households?.[0]?.id;
  if (!id) throw new SonosError('households', 404);
  row.household_id = id;
  await env.DB.prepare('UPDATE sonos SET household_id = ?').bind(id).run();
  return id;
}

type ApiGroup = { id: string; name: string; coordinatorId?: string; playbackState?: string; playerIds?: string[] };
type ApiPlayer = { id: string; name: string };
type ApiMeta = {
  container?: { name?: string; imageUrl?: string; service?: { name?: string } };
  currentItem?: { track?: { name?: string; imageUrl?: string; artist?: { name?: string }; album?: { name?: string }; service?: { name?: string } } };
  streamInfo?: string;
};

const PLAYBACK: Record<string, SonosRoom['playback']> = {
  PLAYBACK_STATE_PLAYING: 'playing',
  PLAYBACK_STATE_PAUSED: 'paused',
  PLAYBACK_STATE_IDLE: 'idle',
  PLAYBACK_STATE_BUFFERING: 'buffering',
};

/** Only https pictures: a speaker's own http://192.168… art can't load on a page served over https. */
const httpsImage = (url: string | undefined) => (url && /^https:\/\//i.test(url) ? url : null);

export function trackOf(meta: ApiMeta | null): SonosTrack | null {
  const tr = meta?.currentItem?.track;
  const title = tr?.name || meta?.streamInfo || meta?.container?.name;
  if (!title) return null;
  return {
    title,
    artist: tr?.artist?.name || null,
    album: tr?.album?.name || null,
    image: httpsImage(tr?.imageUrl) ?? httpsImage(meta?.container?.imageUrl),
    source: tr?.name && meta?.container?.name && meta.container.name !== tr.name ? meta.container.name : (tr?.service?.name ?? meta?.container?.service?.name ?? null),
  };
}

/** Every room (Sonos group) with what's playing and its volume, by name. */
export async function sonosRooms(env: SonosEnv): Promise<SonosRoom[]> {
  const row = await connectedRow(env);
  const hh = await household(env, row);
  const data = await call<{ groups?: ApiGroup[]; players?: ApiPlayer[] }>(env, row, 'GET', `/households/${encodeURIComponent(hh)}/groups`);
  const names = new Map((data.players ?? []).map((p) => [p.id, p.name]));
  const rooms = await Promise.all((data.groups ?? []).map(async (g): Promise<SonosRoom> => {
    const gid = encodeURIComponent(g.id);
    // Volume and what's playing are their own calls; one failing leaves the room usable.
    const [vol, meta] = await Promise.all([
      call<{ volume?: number; muted?: boolean; fixed?: boolean }>(env, row, 'GET', `/groups/${gid}/groupVolume`).catch(rethrowReconnect),
      call<ApiMeta>(env, row, 'GET', `/groups/${gid}/playbackMetadata`).catch(rethrowReconnect),
    ]);
    const members = (g.playerIds ?? []).flatMap((id) => { const name = names.get(id); return name ? [{ id, name }] : []; });
    return {
      id: g.id,
      name: g.name,
      playback: PLAYBACK[g.playbackState ?? ''] ?? 'idle',
      volume: typeof vol?.volume === 'number' ? vol.volume : null,
      muted: !!vol?.muted,
      fixedVolume: !!vol?.fixed,
      speakers: members.map((m) => m.name),
      members,
      track: trackOf(meta),
    };
  }));
  return rooms.sort((a, b) => a.name.localeCompare(b.name));
}

function rethrowReconnect(err: unknown): null {
  if (err instanceof SonosReconnect) throw err;
  return null;
}

const COMMAND: Record<SonosAction, string> = {
  play: 'play',
  pause: 'pause',
  toggle: 'togglePlayPause',
  next: 'skipToNextTrack',
  previous: 'skipToPreviousTrack',
};

export async function sonosControl(env: SonosEnv, roomId: string, action: SonosAction): Promise<void> {
  const row = await connectedRow(env);
  await call(env, row, 'POST', `/groups/${encodeURIComponent(roomId)}/playback/${COMMAND[action]}`);
}

/** Sets the room's volume (0–100), moves it by `delta`, or mutes/unmutes it. */
export async function sonosVolume(env: SonosEnv, roomId: string, change: { volume?: number; delta?: number; muted?: boolean }): Promise<void> {
  const row = await connectedRow(env);
  const gid = encodeURIComponent(roomId);
  if (typeof change.volume === 'number') await call(env, row, 'POST', `/groups/${gid}/groupVolume`, { volume: Math.round(Math.min(100, Math.max(0, change.volume))) });
  else if (typeof change.delta === 'number') await call(env, row, 'POST', `/groups/${gid}/groupVolume/relative`, { volumeDelta: Math.round(Math.min(100, Math.max(-100, change.delta))) });
  if (typeof change.muted === 'boolean') await call(env, row, 'POST', `/groups/${gid}/groupVolume/mute`, { muted: change.muted });
}

/** Gives the room exactly these speakers: new ones join and play along, the others leave. Speakers join
 *  before any leave, so the music goes on even when all are swapped. The room's id afterwards. */
export async function sonosGroup(env: SonosEnv, roomId: string, speakerIds: string[]): Promise<string> {
  const row = await connectedRow(env);
  const hh = await household(env, row);
  const data = await call<{ groups?: ApiGroup[]; players?: ApiPlayer[] }>(env, row, 'GET', `/households/${encodeURIComponent(hh)}/groups`);
  const group = data.groups?.find((g) => g.id === roomId);
  const known = new Set((data.players ?? []).map((p) => p.id));
  if (!group || !speakerIds.every((id) => known.has(id))) throw new SonosError('grouping', 404);
  const now = new Set(group.playerIds ?? []);
  const want = new Set(speakerIds);
  const playerIdsToAdd = [...want].filter((id) => !now.has(id));
  const playerIdsToRemove = [...now].filter((id) => !want.has(id));
  if (!playerIdsToAdd.length && !playerIdsToRemove.length) return roomId;
  const res = await call<{ group?: { id?: string } }>(env, row, 'POST', `/groups/${encodeURIComponent(roomId)}/groups/modifyGroupMembers`, { playerIdsToAdd, playerIdsToRemove });
  return res.group?.id ?? roomId;
}

/** The family's Sonos favorites (stations, playlists, albums saved in the Sonos app). */
export async function sonosFavorites(env: SonosEnv): Promise<SonosFavorite[]> {
  const row = await connectedRow(env);
  const hh = await household(env, row);
  const data = await call<{ items?: { id: string; name: string; description?: string; imageUrl?: string }[] }>(env, row, 'GET', `/households/${encodeURIComponent(hh)}/favorites`);
  return (data.items ?? []).map((f) => ({ id: f.id, name: f.name, description: f.description || null, image: httpsImage(f.imageUrl) }));
}

export async function sonosPlayFavorite(env: SonosEnv, roomId: string, favoriteId: string): Promise<void> {
  const row = await connectedRow(env);
  await call(env, row, 'POST', `/groups/${encodeURIComponent(roomId)}/favorites`, { favoriteId, playOnCompletion: true, action: 'REPLACE' });
}

/** Lowercase, no accents, no leading "the"/"i"/"in": "I köket" and "Kok" both find "Köket". */
export function roomKey(name: string): string {
  return name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/^(the|i|in|på)\s+/, '').replace(/[^\p{L}\p{N}]+/gu, '');
}

/** The room whose name (or one of its speakers' names) matches, best match first: exact, then a prefix. */
export function pickRoom(rooms: SonosRoom[], name: string): SonosRoom | null {
  const want = roomKey(name);
  if (!want) return null;
  const names = (r: SonosRoom) => [r.name, ...r.speakers].map(roomKey).filter(Boolean);
  // Last, letters only: a grouped room is named "Kök + 1", and people say "köket" or "våning två".
  const letters = (s: string) => s.replace(/\p{N}+/gu, '');
  const wantLetters = letters(want);
  return rooms.find((r) => names(r).includes(want))
    ?? rooms.find((r) => names(r).some((n) => n.startsWith(want) || want.startsWith(n)))
    ?? (wantLetters.length >= 3 ? rooms.find((r) => names(r).map(letters).some((n) => n.length >= 3 && (n.startsWith(wantLetters) || wantLetters.startsWith(n)))) : undefined)
    ?? null;
}

export async function findRoom(env: SonosEnv, name: string): Promise<SonosRoom | null> {
  return pickRoom(await sonosRooms(env), name);
}
