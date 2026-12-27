// Sonos on the family's screens: sign in once with Sonos (parent devices), then every screen can see
// what's playing in each room, play and pause, skip, change the volume, group speakers and start a Sonos favorite.
// Talks to Sonos's cloud Control API through sonos.ts, so it works from Cloudflare Workers too.
//
// Signing in: the family's own Sonos app (SONOS_CLIENT_ID / _SECRET, from developer.sonos.com) with
// the redirect URI <public address>/api/sonos/callback registered there. Like the calendar sign-in
// (routes/oauth.ts), the flow belongs to the browser that started it: start sets a cookie with a
// hash of the single-use state, and the callback finishes only where that cookie comes back.
// Nothing here logs a token or a Sonos response body.
import { createRoute, z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { createRouter } from '../router.ts';
import type { Env } from '../env.ts';
import { requestKey, sha256Hex, timingSafeEqual } from '../auth.ts';
import { checkRate } from '../ratelimit.ts';
import { ErrorSchema } from '../schemas.ts';
import { effectivePublicUrl } from '../providers/config.ts';
import {
  SONOS_AUTH_URL, SONOS_SCOPE, SonosError, SonosNotConnected, SonosReconnect,
  forgetSonos, saveSonosSignIn, sonosAvailable, sonosControl, sonosFavorites, sonosGroup, sonosPlayFavorite, sonosRooms, sonosState, sonosToken, sonosVolume,
  type SonosTokens,
} from '../sonos.ts';

type Ctx = Context<{ Bindings: Env }>;

const STATE_TTL_MS = 10 * 60_000;
const CONTROL_PER_HOUR = 600; // per screen: taps on the volume buttons add up
const json = <T extends z.ZodTypeAny>(schema: T) => ({ 'application/json': { schema } });

/** Where Sonos sends the browser back: this server's public address, else the address it was called at. */
async function callbackUrl(c: Ctx): Promise<string> {
  const base = (await effectivePublicUrl(c.env, c.env.DB)).value || new URL(c.req.url).origin;
  return `${base.replace(/\/+$/, '')}/api/sonos/callback`;
}

async function bindingCookie(state: string, secure: boolean) {
  const value = await sha256Hex(`sonos:${state}`);
  return { name: `${secure ? '__Secure-' : ''}kinwall_sonos_${value.slice(0, 16)}`, value };
}

const TrackSchema = z.object({
  title: z.string(),
  artist: z.string().nullable(),
  album: z.string().nullable(),
  image: z.string().nullable().describe('An https picture for the track or station, when Sonos has one'),
  source: z.string().nullable().describe('The station, playlist or service it plays from'),
}).openapi('SonosTrack');

const RoomSchema = z.object({
  id: z.string().describe("The Sonos group id. It changes when speakers are grouped differently, so look rooms up again by name rather than keeping ids for long."),
  name: z.string(),
  playback: z.enum(['playing', 'paused', 'idle', 'buffering']),
  volume: z.number().nullable().describe('0–100'),
  muted: z.boolean(),
  fixedVolume: z.boolean().describe("The volume is set on another device (a TV or an amplifier) and can't change here"),
  speakers: z.array(z.string()),
  members: z.array(z.object({ id: z.string(), name: z.string() })).describe("The room's speakers with their ids, for grouping"),
  track: TrackSchema.nullable(),
}).openapi('SonosRoom');

const StatusSchema = z.object({
  state: z.enum(['unavailable', 'off', 'ready', 'reconnect']).describe(
    "unavailable: this server has no Sonos app (SONOS_CLIENT_ID / _SECRET). off: not connected. ready: connected. reconnect: Sonos stopped accepting the sign-in; connect again.",
  ),
  rooms: z.array(RoomSchema).describe('When ready: every room, by name'),
  unreachable: z.boolean().optional().describe("Ready, but Sonos didn't answer just now"),
  redirectUri: z.string().optional().describe('Parent devices only: the redirect URI to register in the Sonos app at developer.sonos.com'),
}).openapi('Sonos');

const FavoriteSchema = z.object({ id: z.string(), name: z.string(), description: z.string().nullable(), image: z.string().nullable() }).openapi('SonosFavorite');
const OkSchema = z.object({ ok: z.literal(true) });
const RoomParam = z.object({ roomId: z.string().min(1).max(200) });

const controlErrors = {
  404: { description: 'no such room (speakers were regrouped): look the rooms up again', content: json(ErrorSchema) },
  409: { description: 'Sonos is not connected, or needs connecting again', content: json(ErrorSchema) },
  429: { description: 'too many requests', content: json(ErrorSchema) },
  502: { description: "Sonos didn't answer", content: json(ErrorSchema) },
};

/** The answer for a failed Sonos call, or a rethrow for anything that isn't Sonos's. */
function failure(c: Ctx, err: unknown) {
  if (err instanceof SonosNotConnected) return c.json({ error: 'Sonos is not connected' }, 409);
  if (err instanceof SonosReconnect) return c.json({ error: 'Connect Sonos again' }, 409);
  if (err instanceof SonosError) {
    console.warn('sonos:', err.message); // the status only
    if (err.status === 404 || err.status === 410) return c.json({ error: 'That room is gone. Its speakers may have been grouped differently.' }, 404);
    return c.json({ error: "Sonos didn't answer. Try again in a moment." }, 502);
  }
  throw err;
}

async function controlRate(c: Ctx): Promise<boolean> {
  const key = await requestKey(c);
  return checkRate(c.env.DB, `sonos:${key?.id ?? key?.name ?? 'unknown'}`, CONTROL_PER_HOUR, 3600_000);
}

export const sonosRoutes = createRouter();

sonosRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/sonos',
    tags: ['Sonos'],
    summary: "Sonos: whether it's connected, and each room with what's playing and its volume",
    description: 'Every screen may read it. Polling: no more often than every 15 seconds per screen.',
    security: [{ Bearer: [] }],
    responses: { 200: { description: 'ok', content: json(StatusSchema) } },
  }),
  async (c) => {
    const parent = (await requestKey(c))?.scope !== 'display';
    const extra = parent && sonosAvailable(c.env) ? { redirectUri: await callbackUrl(c) } : {};
    const state = await sonosState(c.env);
    if (state !== 'ready') return c.json({ state, rooms: [], ...extra }, 200);
    try {
      return c.json({ state, rooms: await sonosRooms(c.env), ...extra }, 200);
    } catch (err) {
      if (err instanceof SonosReconnect) return c.json({ state: 'reconnect' as const, rooms: [], ...extra }, 200);
      if (err instanceof SonosError) {
        console.warn('sonos:', err.message);
        return c.json({ state, rooms: [], unreachable: true, ...extra }, 200);
      }
      throw err;
    }
  },
);

sonosRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/api/sonos/connect',
    tags: ['Sonos'],
    summary: "Start connecting Sonos (parent devices): returns Sonos's sign-in page. Open it in the browser that made this call: the sign-in finishes only there.",
    description: 'Sonos returns to /api/sonos/callback, which lands on `#/settings?tab=calendars&section=sonos&sonos=connected|canceled|failed`.',
    security: [{ Bearer: [] }],
    responses: {
      200: { description: "Sonos's sign-in page", content: json(z.object({ url: z.string() })) },
      429: { description: 'too many tries', content: json(ErrorSchema) },
      503: { description: 'no Sonos app on this server', content: json(ErrorSchema) },
    },
  }),
  async (c) => {
    if (!sonosAvailable(c.env)) return c.json({ error: "Sonos isn't set up on this server" }, 503);
    if (!(await checkRate(c.env.DB, 'sonos-connect', 20, 3600_000))) return c.json({ error: 'Too many tries. Wait a while and try again.' }, 429);
    const state = crypto.randomUUID();
    const redirectUri = await callbackUrl(c);
    await c.env.DB
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .bind(`sonos_state:${state}`, JSON.stringify({ expiresAt: new Date(Date.now() + STATE_TTL_MS).toISOString(), redirectUri }))
      .run();
    const secure = new URL(redirectUri).protocol === 'https:';
    const { name, value } = await bindingCookie(state, secure);
    setCookie(c, name, value, { path: '/api/sonos/callback', secure, httpOnly: true, sameSite: 'Lax', maxAge: STATE_TTL_MS / 1000 });
    const q = new URLSearchParams({ client_id: c.env.SONOS_CLIENT_ID!, response_type: 'code', state, scope: SONOS_SCOPE, redirect_uri: redirectUri });
    return c.json({ url: `${SONOS_AUTH_URL}?${q}` }, 200);
  },
);

sonosRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/sonos/callback',
    tags: ['Sonos'],
    summary: "Sonos's sign-in returns here (no API key; it must be the browser that started it). Saves the sign-in and goes back to Settings.",
    request: { query: z.object({ code: z.string().optional(), state: z.string().optional(), error: z.string().optional() }) },
    responses: { 302: { description: 'back to Settings with ?sonos=connected, canceled or failed' } },
  }),
  async (c) => {
    const { code, state, error } = c.req.valid('query');
    const publicUrl = ((await effectivePublicUrl(c.env, c.env.DB)).value ?? '').replace(/\/+$/, '');
    const back = (outcome: 'connected' | 'canceled' | 'failed' | 'elsewhere') => c.redirect(publicUrl + '/#/settings?tab=calendars&section=sonos&sonos=' + outcome, 302);
    if (!state || !/^[0-9a-f-]{36}$/.test(state)) return back('failed');
    // Only the browser that started this sign-in may finish it; checked before the state is used up.
    const secure = new URL(await callbackUrl(c)).protocol === 'https:';
    const binding = await bindingCookie(state, secure);
    if (!timingSafeEqual(getCookie(c, binding.name) ?? '', binding.value)) return back('elsewhere');
    deleteCookie(c, binding.name, { path: '/api/sonos/callback', secure });
    const key = `sonos_state:${state}`;
    const row = await c.env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first<{ value: string }>();
    await c.env.DB.prepare('DELETE FROM settings WHERE key = ?').bind(key).run();
    let stored: { expiresAt: string; redirectUri: string } | null = null;
    try { stored = row ? JSON.parse(row.value) : null; } catch { stored = null; }
    if (!stored || new Date(stored.expiresAt).getTime() <= Date.now()) return back('failed');
    if (error) return back(error === 'access_denied' ? 'canceled' : 'failed');
    if (!code || !sonosAvailable(c.env)) return back('failed');
    const res = await sonosToken(c.env, { grant_type: 'authorization_code', code, redirect_uri: stored.redirectUri });
    if (!res.ok) {
      console.warn(`sonos: sign-in failed (HTTP ${res.status})`);
      return back('failed');
    }
    const tok = (await res.json()) as { access_token?: string; refresh_token?: string; expires_in?: number };
    if (!tok.access_token || !tok.refresh_token) return back('failed');
    const tokens: SonosTokens = { access_token: tok.access_token, refresh_token: tok.refresh_token, expires_at: Date.now() + (tok.expires_in ?? 86_400) * 1000 };
    await saveSonosSignIn(c.env, tokens);
    return back('connected');
  },
);

sonosRoutes.openapi(
  createRoute({
    method: 'delete',
    path: '/api/sonos',
    tags: ['Sonos'],
    summary: 'Disconnect Sonos (parent devices): forgets the sign-in. Remove Kinwall in the Sonos app too to cancel its access there.',
    security: [{ Bearer: [] }],
    responses: { 200: { description: 'ok', content: json(OkSchema) } },
  }),
  async (c) => {
    await forgetSonos(c.env);
    return c.json({ ok: true as const }, 200);
  },
);

sonosRoutes.openapi(
  createRoute({
    method: 'put',
    path: '/api/sonos/rooms/{roomId}/volume',
    tags: ['Sonos'],
    summary: "Set a room's volume (0–100), move it by delta, or mute and unmute it",
    security: [{ Bearer: [] }],
    request: {
      params: RoomParam,
      body: { content: json(z.object({ volume: z.number().int().min(0).max(100).optional(), delta: z.number().int().min(-100).max(100).optional(), muted: z.boolean().optional() })
        .refine((b) => b.volume !== undefined || b.delta !== undefined || b.muted !== undefined, 'give volume, delta or muted')) },
    },
    responses: { 200: { description: 'done', content: json(OkSchema) }, ...controlErrors },
  }),
  async (c) => {
    const { roomId } = c.req.valid('param');
    const body = c.req.valid('json');
    if (!(await controlRate(c))) return c.json({ error: 'Too many requests' }, 429);
    try {
      await sonosVolume(c.env, roomId, body);
      return c.json({ ok: true as const }, 200);
    } catch (err) {
      return failure(c, err);
    }
  },
);

sonosRoutes.openapi(
  createRoute({
    method: 'put',
    path: '/api/sonos/rooms/{roomId}/speakers',
    tags: ['Sonos'],
    summary: 'Group speakers: give a room exactly these speakers, playing together',
    description: "speakerIds are ids from the rooms' members in GET /api/sonos. New ones join (leaving the room they were in), the others get rooms of their own. Returns the room's id afterwards: it changes when speakers are grouped.",
    security: [{ Bearer: [] }],
    request: { params: RoomParam, body: { content: json(z.object({ speakerIds: z.array(z.string().min(1).max(200)).min(1).max(64) })) } },
    responses: { 200: { description: 'done', content: json(OkSchema.extend({ roomId: z.string() })) }, ...controlErrors },
  }),
  async (c) => {
    const { roomId } = c.req.valid('param');
    const { speakerIds } = c.req.valid('json');
    if (!(await controlRate(c))) return c.json({ error: 'Too many requests' }, 429);
    try {
      return c.json({ ok: true as const, roomId: await sonosGroup(c.env, roomId, speakerIds) }, 200);
    } catch (err) {
      return failure(c, err);
    }
  },
);

sonosRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/sonos/favorites',
    tags: ['Sonos'],
    summary: 'The Sonos favorites saved in the Sonos app (stations, playlists, albums)',
    security: [{ Bearer: [] }],
    responses: { 200: { description: 'ok', content: json(z.object({ favorites: z.array(FavoriteSchema) })) }, ...controlErrors },
  }),
  async (c) => {
    try {
      return c.json({ favorites: await sonosFavorites(c.env) }, 200);
    } catch (err) {
      return failure(c, err);
    }
  },
);

sonosRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/api/sonos/rooms/{roomId}/favorite',
    tags: ['Sonos'],
    summary: 'Play a Sonos favorite in a room, replacing what plays there',
    security: [{ Bearer: [] }],
    request: { params: RoomParam, body: { content: json(z.object({ favoriteId: z.string().min(1).max(200) })) } },
    responses: { 200: { description: 'playing', content: json(OkSchema) }, ...controlErrors },
  }),
  async (c) => {
    const { roomId } = c.req.valid('param');
    const { favoriteId } = c.req.valid('json');
    if (!(await controlRate(c))) return c.json({ error: 'Too many requests' }, 429);
    try {
      await sonosPlayFavorite(c.env, roomId, favoriteId);
      return c.json({ ok: true as const }, 200);
    } catch (err) {
      return failure(c, err);
    }
  },
);

// Last: the {action} path would otherwise catch POST .../favorite.
sonosRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/api/sonos/rooms/{roomId}/{action}',
    tags: ['Sonos'],
    summary: 'Play, pause, play/pause, next or previous in a room',
    description: 'roomId is a room id from GET /api/sonos, URL-encoded (it contains a colon).',
    security: [{ Bearer: [] }],
    request: { params: RoomParam.extend({ action: z.enum(['play', 'pause', 'toggle', 'next', 'previous']) }) },
    responses: { 200: { description: 'done', content: json(OkSchema) }, ...controlErrors },
  }),
  async (c) => {
    const { roomId, action } = c.req.valid('param');
    if (!(await controlRate(c))) return c.json({ error: 'Too many requests' }, 429);
    try {
      await sonosControl(c.env, roomId, action);
      return c.json({ ok: true as const }, 200);
    } catch (err) {
      return failure(c, err);
    }
  },
);
