// Philips Hue on the family's screens: sign in once with Hue (parent devices), then every screen can
// see which rooms have the lights on, turn them on and off, dim them and start a Hue scene. Talks to
// the Hue Remote API through hue.ts, so it works from Cloudflare Workers too.
//
// Signing in: the family's own Hue app (HUE_CLIENT_ID / _SECRET, from developers.meethue.com) with
// the callback URL <public address>/api/hue/callback registered there. Like the Sonos sign-in
// (routes/sonos.ts), the flow belongs to the browser that started it: start sets a cookie with a
// hash of the single-use state, and the callback finishes only where that cookie comes back.
// Nothing here logs a token or a Hue response body.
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
  HUE_AUTH_URL, HueError, HueNotConnected, HueReconnect,
  forgetHue, hueAvailable, hueRecallScene, hueSetGroup, hueState, hueStatus, hueToken, saveHueSignIn,
  type HueTokens,
} from '../hue.ts';

type Ctx = Context<{ Bindings: Env }>;

const STATE_TTL_MS = 10 * 60_000;
const CONTROL_PER_HOUR = 600; // per screen
const json = <T extends z.ZodTypeAny>(schema: T) => ({ 'application/json': { schema } });

/** Where Hue sends the browser back: this server's public address, else the address it was called at. */
async function callbackUrl(c: Ctx): Promise<string> {
  const base = (await effectivePublicUrl(c.env, c.env.DB)).value || new URL(c.req.url).origin;
  return `${base.replace(/\/+$/, '')}/api/hue/callback`;
}

async function bindingCookie(state: string, secure: boolean) {
  const value = await sha256Hex(`hue:${state}`);
  return { name: `${secure ? '__Secure-' : ''}kinwall_hue_${value.slice(0, 16)}`, value };
}

const GroupSchema = z.object({
  id: z.string().describe("The room's light group id (a Hue grouped_light)"),
  name: z.string().describe('The room or zone name from the Hue app; "All lights" for the whole home'),
  kind: z.enum(['home', 'room', 'zone']),
  on: z.boolean(),
  brightness: z.number().nullable().describe('0–100'),
}).openapi('HueGroup');

const SceneSchema = z.object({
  id: z.string(),
  name: z.string(),
  groupId: z.string().nullable().describe('The group (room or zone) the scene belongs to'),
  active: z.boolean(),
}).openapi('HueScene');

const StatusSchema = z.object({
  state: z.enum(['unavailable', 'off', 'ready', 'reconnect']).describe(
    "unavailable: this server has no Hue app (HUE_CLIENT_ID / _SECRET). off: not connected. ready: connected. reconnect: Hue stopped accepting the sign-in; connect again.",
  ),
  groups: z.array(GroupSchema).describe('When ready: the whole home first, then rooms, then zones'),
  scenes: z.array(SceneSchema),
  unreachable: z.boolean().optional().describe("Ready, but Hue didn't answer just now"),
  redirectUri: z.string().optional().describe('Parent devices only: the callback URL to register in the Hue app at developers.meethue.com'),
}).openapi('Hue');

const OkSchema = z.object({ ok: z.literal(true) });
const IdParam = (name: string) => z.object({ [name]: z.string().min(1).max(100).regex(/^[\w-]+$/) });

const controlErrors = {
  404: { description: 'no such room or scene', content: json(ErrorSchema) },
  409: { description: 'Hue is not connected, or needs connecting again', content: json(ErrorSchema) },
  429: { description: 'too many requests', content: json(ErrorSchema) },
  502: { description: "Hue didn't answer", content: json(ErrorSchema) },
};

/** The answer for a failed Hue call, or a rethrow for anything that isn't Hue's. */
function failure(c: Ctx, err: unknown) {
  if (err instanceof HueNotConnected) return c.json({ error: 'Hue is not connected' }, 409);
  if (err instanceof HueReconnect) return c.json({ error: 'Connect Hue again' }, 409);
  if (err instanceof HueError) {
    console.warn('hue:', err.message); // the status only
    if (err.status === 404) return c.json({ error: 'That room or scene is gone.' }, 404);
    return c.json({ error: "Hue didn't answer. Try again in a moment." }, 502);
  }
  throw err;
}

async function controlRate(c: Ctx): Promise<boolean> {
  const key = await requestKey(c);
  return checkRate(c.env.DB, `hue:${key?.id ?? key?.name ?? 'unknown'}`, CONTROL_PER_HOUR, 3600_000);
}

export const hueRoutes = createRouter();

hueRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/hue',
    tags: ['Hue'],
    summary: "Philips Hue: whether it's connected, each room's lights (on, brightness) and the scenes",
    description: 'Every screen may read it. Polling: no more often than every 30 seconds per screen.',
    security: [{ Bearer: [] }],
    responses: { 200: { description: 'ok', content: json(StatusSchema) } },
  }),
  async (c) => {
    const parent = (await requestKey(c))?.scope !== 'display';
    const extra = parent && hueAvailable(c.env) ? { redirectUri: await callbackUrl(c) } : {};
    const state = await hueState(c.env);
    if (state !== 'ready') return c.json({ state, groups: [], scenes: [], ...extra }, 200);
    try {
      return c.json({ state, ...(await hueStatus(c.env)), ...extra }, 200);
    } catch (err) {
      if (err instanceof HueReconnect) return c.json({ state: 'reconnect' as const, groups: [], scenes: [], ...extra }, 200);
      if (err instanceof HueError) {
        console.warn('hue:', err.message);
        return c.json({ state, groups: [], scenes: [], unreachable: true, ...extra }, 200);
      }
      throw err;
    }
  },
);

hueRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/api/hue/connect',
    tags: ['Hue'],
    summary: "Start connecting Hue (parent devices): returns Hue's sign-in page. Open it in the browser that made this call: the sign-in finishes only there.",
    description: 'Hue returns to /api/hue/callback, which lands on `#/settings?tab=calendars&section=hue&hue=connected|canceled|failed`.',
    security: [{ Bearer: [] }],
    responses: {
      200: { description: "Hue's sign-in page", content: json(z.object({ url: z.string() })) },
      429: { description: 'too many tries', content: json(ErrorSchema) },
      503: { description: 'no Hue app on this server', content: json(ErrorSchema) },
    },
  }),
  async (c) => {
    if (!hueAvailable(c.env)) return c.json({ error: "Hue isn't set up on this server" }, 503);
    if (!(await checkRate(c.env.DB, 'hue-connect', 20, 3600_000))) return c.json({ error: 'Too many tries. Wait a while and try again.' }, 429);
    const state = crypto.randomUUID();
    const redirectUri = await callbackUrl(c);
    await c.env.DB
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .bind(`hue_state:${state}`, JSON.stringify({ expiresAt: new Date(Date.now() + STATE_TTL_MS).toISOString() }))
      .run();
    const secure = new URL(redirectUri).protocol === 'https:';
    const { name, value } = await bindingCookie(state, secure);
    setCookie(c, name, value, { path: '/api/hue/callback', secure, httpOnly: true, sameSite: 'Lax', maxAge: STATE_TTL_MS / 1000 });
    // Hue sends the browser to the callback URL registered with the app; it takes no redirect_uri.
    const q = new URLSearchParams({ client_id: c.env.HUE_CLIENT_ID!, response_type: 'code', state });
    return c.json({ url: `${HUE_AUTH_URL}?${q}` }, 200);
  },
);

hueRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/hue/callback',
    tags: ['Hue'],
    summary: "Hue's sign-in returns here (no API key; it must be the browser that started it). Saves the sign-in and goes back to Settings.",
    request: { query: z.object({ code: z.string().optional(), state: z.string().optional(), error: z.string().optional() }) },
    responses: { 302: { description: 'back to Settings with ?hue=connected, canceled or failed' } },
  }),
  async (c) => {
    const { code, state, error } = c.req.valid('query');
    const publicUrl = ((await effectivePublicUrl(c.env, c.env.DB)).value ?? '').replace(/\/+$/, '');
    const back = (outcome: 'connected' | 'canceled' | 'failed' | 'elsewhere') => c.redirect(publicUrl + '/#/settings?tab=calendars&section=hue&hue=' + outcome, 302);
    if (!state || !/^[0-9a-f-]{36}$/.test(state)) return back('failed');
    const secure = new URL(await callbackUrl(c)).protocol === 'https:';
    const binding = await bindingCookie(state, secure);
    if (!timingSafeEqual(getCookie(c, binding.name) ?? '', binding.value)) return back('elsewhere');
    deleteCookie(c, binding.name, { path: '/api/hue/callback', secure });
    const key = `hue_state:${state}`;
    const row = await c.env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first<{ value: string }>();
    await c.env.DB.prepare('DELETE FROM settings WHERE key = ?').bind(key).run();
    let stored: { expiresAt: string } | null = null;
    try { stored = row ? JSON.parse(row.value) : null; } catch { stored = null; }
    if (!stored || new Date(stored.expiresAt).getTime() <= Date.now()) return back('failed');
    if (error) return back(error === 'access_denied' ? 'canceled' : 'failed');
    if (!code || !hueAvailable(c.env)) return back('failed');
    const res = await hueToken(c.env, { grant_type: 'authorization_code', code });
    if (!res.ok) {
      console.warn(`hue: sign-in failed (HTTP ${res.status})`);
      return back('failed');
    }
    const tok = (await res.json()) as { access_token?: string; refresh_token?: string; expires_in?: number };
    if (!tok.access_token || !tok.refresh_token) return back('failed');
    const tokens: HueTokens = { access_token: tok.access_token, refresh_token: tok.refresh_token, expires_at: Date.now() + (tok.expires_in ?? 604_800) * 1000 };
    await saveHueSignIn(c.env, tokens);
    // Register on the bridge now, so a problem shows in Settings rather than on the first tap.
    await hueStatus(c.env).catch((err) => { if (err instanceof HueError) console.warn('hue:', err.message); });
    return back('connected');
  },
);

hueRoutes.openapi(
  createRoute({
    method: 'delete',
    path: '/api/hue',
    tags: ['Hue'],
    summary: 'Disconnect Hue (parent devices): forgets the sign-in. Remove Kinwall in the Hue app too to cancel its access there.',
    security: [{ Bearer: [] }],
    responses: { 200: { description: 'ok', content: json(OkSchema) } },
  }),
  async (c) => {
    await forgetHue(c.env);
    return c.json({ ok: true as const }, 200);
  },
);

hueRoutes.openapi(
  createRoute({
    method: 'put',
    path: '/api/hue/groups/{groupId}',
    tags: ['Hue'],
    summary: "Turn a room's lights on or off, or set their brightness (1–100, which also turns them on)",
    security: [{ Bearer: [] }],
    request: {
      params: IdParam('groupId'),
      body: { content: json(z.object({ on: z.boolean().optional(), brightness: z.number().int().min(1).max(100).optional() })
        .refine((b) => b.on !== undefined || b.brightness !== undefined, 'give on or brightness')) },
    },
    responses: { 200: { description: 'done', content: json(OkSchema) }, ...controlErrors },
  }),
  async (c) => {
    const { groupId } = c.req.valid('param') as { groupId: string };
    const body = c.req.valid('json');
    if (!(await controlRate(c))) return c.json({ error: 'Too many requests' }, 429);
    try {
      await hueSetGroup(c.env, groupId, body);
      return c.json({ ok: true as const }, 200);
    } catch (err) {
      return failure(c, err);
    }
  },
);

hueRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/api/hue/scenes/{sceneId}',
    tags: ['Hue'],
    summary: 'Start a Hue scene in its room',
    security: [{ Bearer: [] }],
    request: { params: IdParam('sceneId') },
    responses: { 200: { description: 'done', content: json(OkSchema) }, ...controlErrors },
  }),
  async (c) => {
    const { sceneId } = c.req.valid('param') as { sceneId: string };
    if (!(await controlRate(c))) return c.json({ error: 'Too many requests' }, 429);
    try {
      await hueRecallScene(c.env, sceneId);
      return c.json({ ok: true as const }, 200);
    } catch (err) {
      return failure(c, err);
    }
  },
);
