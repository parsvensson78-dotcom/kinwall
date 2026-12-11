// Spotify (parent devices): sign in once with Spotify, so the voice assistant can find music
// ("spela The Beatles") and start it on the family's speakers through Spotify Connect (spotify.ts).
//
// Signing in: the family's own Spotify app (SPOTIFY_CLIENT_ID / _SECRET, from developer.spotify.com)
// with the redirect URI <public address>/api/spotify/callback registered there. Like Hue and Sonos,
// the flow belongs to the browser that started it: start sets a cookie with a hash of the
// single-use state, and the callback finishes only where that cookie comes back. Nothing here logs
// a token or a Spotify response body.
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
  SPOTIFY_AUTH_URL, SPOTIFY_SCOPES, SpotifyError, SpotifyReconnect,
  forgetSpotify, saveSpotifySignIn, spotifyAvailable, spotifyDevices, spotifyState, spotifyToken,
} from '../spotify.ts';

type Ctx = Context<{ Bindings: Env }>;

const STATE_TTL_MS = 10 * 60_000;
const json = <T extends z.ZodTypeAny>(schema: T) => ({ 'application/json': { schema } });

async function callbackUrl(c: Ctx): Promise<string> {
  const base = (await effectivePublicUrl(c.env, c.env.DB)).value || new URL(c.req.url).origin;
  return `${base.replace(/\/+$/, '')}/api/spotify/callback`;
}

async function bindingCookie(state: string, secure: boolean) {
  const value = await sha256Hex(`spotify:${state}`);
  return { name: `${secure ? '__Secure-' : ''}kinwall_spotify_${value.slice(0, 16)}`, value };
}

const StatusSchema = z.object({
  state: z.enum(['unavailable', 'off', 'ready', 'reconnect']).describe(
    'unavailable: this server has no Spotify app (SPOTIFY_CLIENT_ID / _SECRET). off: not connected. ready: connected. reconnect: Spotify stopped accepting the sign-in; connect again.',
  ),
  speakers: z.array(z.string()).describe('When ready: the speakers Spotify can play on right now'),
  unreachable: z.boolean().optional().describe("Ready, but Spotify didn't answer just now"),
  redirectUri: z.string().optional().describe('The redirect URI to register in the Spotify app at developer.spotify.com'),
}).openapi('Spotify');

export const spotifyRoutes = createRouter();

spotifyRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/spotify',
    tags: ['Spotify'],
    summary: "Spotify (parent devices): whether it's connected, and the speakers it can play on",
    security: [{ Bearer: [] }],
    responses: { 200: { description: 'ok', content: json(StatusSchema) } },
  }),
  async (c) => {
    const extra = spotifyAvailable(c.env) ? { redirectUri: await callbackUrl(c) } : {};
    const state = await spotifyState(c.env);
    if (state !== 'ready') return c.json({ state, speakers: [], ...extra }, 200);
    try {
      return c.json({ state, speakers: (await spotifyDevices(c.env)).map((d) => d.name), ...extra }, 200);
    } catch (err) {
      if (err instanceof SpotifyReconnect) return c.json({ state: 'reconnect' as const, speakers: [], ...extra }, 200);
      if (err instanceof SpotifyError) {
        console.warn('spotify:', err.message);
        return c.json({ state, speakers: [], unreachable: true, ...extra }, 200);
      }
      throw err;
    }
  },
);

spotifyRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/api/spotify/connect',
    tags: ['Spotify'],
    summary: "Start connecting Spotify (parent devices): returns Spotify's sign-in page. Open it in the browser that made this call: the sign-in finishes only there.",
    description: 'Spotify returns to /api/spotify/callback, which lands on `#/settings?tab=calendars&section=spotify&spotify=connected|canceled|failed`.',
    security: [{ Bearer: [] }],
    responses: {
      200: { description: "Spotify's sign-in page", content: json(z.object({ url: z.string() })) },
      429: { description: 'too many tries', content: json(ErrorSchema) },
      503: { description: 'no Spotify app on this server', content: json(ErrorSchema) },
    },
  }),
  async (c) => {
    if (!spotifyAvailable(c.env)) return c.json({ error: "Spotify isn't set up on this server" }, 503);
    if (!(await checkRate(c.env.DB, 'spotify-connect', 20, 3600_000))) return c.json({ error: 'Too many tries. Wait a while and try again.' }, 429);
    const state = crypto.randomUUID();
    const redirectUri = await callbackUrl(c);
    await c.env.DB
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .bind(`spotify_state:${state}`, JSON.stringify({ expiresAt: new Date(Date.now() + STATE_TTL_MS).toISOString() }))
      .run();
    const secure = new URL(redirectUri).protocol === 'https:';
    const { name, value } = await bindingCookie(state, secure);
    setCookie(c, name, value, { path: '/api/spotify/callback', secure, httpOnly: true, sameSite: 'Lax', maxAge: STATE_TTL_MS / 1000 });
    const q = new URLSearchParams({ client_id: c.env.SPOTIFY_CLIENT_ID!, response_type: 'code', redirect_uri: redirectUri, scope: SPOTIFY_SCOPES, state });
    return c.json({ url: `${SPOTIFY_AUTH_URL}?${q}` }, 200);
  },
);

spotifyRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/spotify/callback',
    tags: ['Spotify'],
    summary: "Spotify's sign-in returns here (no API key; it must be the browser that started it). Saves the sign-in and goes back to Settings.",
    request: { query: z.object({ code: z.string().optional(), state: z.string().optional(), error: z.string().optional() }) },
    responses: { 302: { description: 'back to Settings with ?spotify=connected, canceled or failed' } },
  }),
  async (c) => {
    const { code, state, error } = c.req.valid('query');
    const publicUrl = ((await effectivePublicUrl(c.env, c.env.DB)).value ?? '').replace(/\/+$/, '');
    const back = (outcome: 'connected' | 'canceled' | 'failed' | 'elsewhere') => c.redirect(publicUrl + '/#/settings?tab=calendars&section=spotify&spotify=' + outcome, 302);
    if (!state || !/^[0-9a-f-]{36}$/.test(state)) return back('failed');
    const redirectUri = await callbackUrl(c);
    const secure = new URL(redirectUri).protocol === 'https:';
    const binding = await bindingCookie(state, secure);
    if (!timingSafeEqual(getCookie(c, binding.name) ?? '', binding.value)) return back('elsewhere');
    deleteCookie(c, binding.name, { path: '/api/spotify/callback', secure });
    const key = `spotify_state:${state}`;
    const row = await c.env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first<{ value: string }>();
    await c.env.DB.prepare('DELETE FROM settings WHERE key = ?').bind(key).run();
    let stored: { expiresAt: string } | null = null;
    try { stored = row ? JSON.parse(row.value) : null; } catch { stored = null; }
    if (!stored || new Date(stored.expiresAt).getTime() <= Date.now()) return back('failed');
    if (error) return back(error === 'access_denied' ? 'canceled' : 'failed');
    if (!code || !spotifyAvailable(c.env)) return back('failed');
    const res = await spotifyToken(c.env, { grant_type: 'authorization_code', code, redirect_uri: redirectUri });
    if (!res.ok) {
      console.warn(`spotify: sign-in failed (HTTP ${res.status})`);
      return back('failed');
    }
    const tok = (await res.json()) as { access_token?: string; refresh_token?: string; expires_in?: number };
    if (!tok.access_token || !tok.refresh_token) return back('failed');
    await saveSpotifySignIn(c.env, { access_token: tok.access_token, refresh_token: tok.refresh_token, expires_at: Date.now() + (tok.expires_in ?? 3600) * 1000 });
    return back('connected');
  },
);

spotifyRoutes.openapi(
  createRoute({
    method: 'delete',
    path: '/api/spotify',
    tags: ['Spotify'],
    summary: "Disconnect Spotify (parent devices): forgets the sign-in. Remove the app under your Spotify account's Manage apps to cancel its access there.",
    security: [{ Bearer: [] }],
    responses: { 200: { description: 'ok', content: json(z.object({ ok: z.literal(true) })) } },
  }),
  async (c) => {
    if ((await requestKey(c))?.scope === 'display') return c.json({ ok: true as const }, 200);
    await forgetSpotify(c.env);
    return c.json({ ok: true as const }, 200);
  },
);
