// "Hur funkar det?" (docs/using/explainers.md): the family's picture explanations of how things work.
// Each is an interactive page Claude writes for one age (assistant-explain.ts), asked for through the
// voice assistant or the "New explanation" button. Making one takes a few minutes, so the screen that
// asked keeps POST /make open while Claude writes; the page is then kept and served sandboxed
// (GET /page: its own CSP, no access to the app, its key or the network). Every screen reads and asks;
// deleting one is for grown-ups (auth.ts).
import { createRoute, z } from '@hono/zod-openapi';
import { createRouter } from '../router.ts';
import { hostTimezone, type Env } from '../env.ts';
import { ErrorSchema } from '../schemas.ts';
import { requestLang, words } from '../i18n.ts';
import { readSettings } from './settings.ts';
import { todayInTz } from './members.ts';
import { MAX_AGE, MIN_AGE, ROW_COLS, STUCK_MS, addExplainer, explainerMaker, explainersPerDay, pageHeaders, pageFrom, shownStatus, type ExplainerRow } from '../assistant-explain.ts';

export const explainerRoutes = createRouter();

const json = <T extends z.ZodTypeAny>(schema: T, description = 'ok') => ({ description, content: { 'application/json': { schema } } });

export const ExplainerSchema = z
  .object({
    id: z.string(),
    question: z.string().openapi({ description: 'What was asked, in the family\'s words.' }),
    age: z.number().int().openapi({ description: 'The age it is made for.' }),
    memberId: z.string().nullable().openapi({ description: 'Who asked, when the assistant knew.' }),
    status: z.enum(['waiting', 'making', 'ready', 'failed']).openapi({ description: 'waiting: not started yet (POST /make starts it); making: Claude is writing it; ready: GET /page shows it; failed: it can be made again with POST /make.' }),
    title: z.string().nullable().openapi({ description: "The page's own title, once made." }),
    createdAt: z.string(),
  })
  .openapi('Explainer');

const NewExplainerSchema = z
  .object({
    question: z.string().trim().min(3).max(200).openapi({ description: 'What to explain, as a short question ("Hur kan ett flygplan lyfta?").' }),
    age: z.number().int().min(MIN_AGE).max(MAX_AGE).openapi({ description: 'How old the person is who wants it.' }),
    memberId: z.string().max(100).nullable().optional(),
  })
  .openapi('NewExplainer');

const toApi = (r: ExplainerRow) => ({ id: r.id, question: r.question, age: r.age, memberId: r.member_id, status: shownStatus(r), title: r.title, createdAt: r.created_at });
const one = (env: Env, id: string) => env.DB.prepare(`SELECT ${ROW_COLS} FROM explainers WHERE id = ?`).bind(id).first<ExplainerRow>();
const Id = z.object({ id: z.string().min(1).max(100) });

explainerRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/explainers',
    tags: ['Explainers'],
    summary: 'The family\'s "Hur funkar det?" explanations, newest first (without the pages).',
    security: [{ Bearer: [] }],
    responses: { 200: json(z.array(ExplainerSchema)) },
  }),
  async (c) => {
    const { results } = await c.env.DB.prepare(`SELECT ${ROW_COLS} FROM explainers ORDER BY created_at DESC LIMIT 200`).all<ExplainerRow>();
    return c.json(results.map(toApi), 200);
  },
);

explainerRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/api/explainers',
    tags: ['Explainers'],
    summary: 'Ask for a new explanation. It is only added (status waiting): POST /api/explainers/{id}/make has it written. The same question for about the same age gives back the one already there. At most EXPLAINERS_PER_DAY (5 unless set) new ones a day; off without an Anthropic API key.',
    security: [{ Bearer: [] }],
    request: { body: { content: { 'application/json': { schema: NewExplainerSchema } }, required: true } },
    responses: {
      200: json(ExplainerSchema, 'added, or the same one already there'),
      400: json(ErrorSchema, 'not a question or an age'),
      429: json(ErrorSchema, "today's new explanations are used up"),
      503: json(ErrorSchema, 'off (no Anthropic API key)'),
    },
  }),
  async (c) => {
    const { t } = words(await requestLang(c));
    if (!c.env.ANTHROPIC_API_KEY) return c.json({ error: t('New explanations need an Anthropic API key on the server.') }, 503);
    const body = c.req.valid('json');
    const settings = await readSettings(c.env.DB);
    const today = todayInTz(settings.timezone ?? hostTimezone(), new Date());
    const memberId = body.memberId ? ((await c.env.DB.prepare('SELECT id FROM members WHERE id = ?').bind(body.memberId).first<{ id: string }>())?.id ?? null) : null;
    const r = await addExplainer(c.env.DB, { question: body.question, age: body.age, memberId, today, perDay: explainersPerDay(c.env) });
    if ('error' in r) {
      if (r.error === 'limit') return c.json({ error: t("That's all the new explanations for today. Try again tomorrow!") }, 429);
      return c.json({ error: t('Write what to explain, and an age.') }, 400);
    }
    return c.json(toApi(r.row), 200);
  },
);

explainerRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/api/explainers/{id}/make',
    tags: ['Explainers'],
    summary:
      "Have Claude write the page (a few minutes). Newline-delimited JSON: {\"wait\": true} every few seconds while it's written, then one {\"explainer\"} line (status ready or failed). Answers at once when it's already made, or being made elsewhere (status making: ask the list again later).",
    security: [{ Bearer: [] }],
    request: { params: Id },
    responses: {
      200: { description: 'ok', content: { 'application/x-ndjson': { schema: z.string() } } },
      404: json(ErrorSchema, 'no such explanation'),
      503: json(ErrorSchema, 'off (no Anthropic API key)'),
    },
  }),
  async (c) => {
    const lang = await requestLang(c);
    const { t } = words(lang);
    const env = c.env;
    if (!env.ANTHROPIC_API_KEY) return c.json({ error: t('New explanations need an Anthropic API key on the server.') }, 503);
    const { id } = c.req.valid('param');
    const row = await one(env, id);
    if (!row) return c.json({ error: t('That explanation is gone.') }, 404);
    const now = new Date();
    // Only one screen makes it: a page waiting, failed or cut off is taken; anything else is answered as it is.
    const took = await env.DB
      .prepare("UPDATE explainers SET status = 'making', started_at = ? WHERE id = ? AND (status IN ('waiting', 'failed') OR (status = 'making' AND (started_at IS NULL OR started_at < ?)))")
      .bind(now.toISOString(), id, new Date(now.getTime() - STUCK_MS).toISOString())
      .run();
    const enc = new TextEncoder();
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
    const writer = writable.getWriter();
    const send = (line: unknown) => writer.write(enc.encode(JSON.stringify(line) + '\n')).catch(() => {});
    const work = (async () => {
      try {
        if (!took.meta.changes) { await send({ explainer: toApi(row) }); return; }
        // A line now and then keeps the connection open while Claude writes.
        const beat = setInterval(() => void send({ wait: true }), 5000);
        let page: { html: string; title: string } | null = null;
        try {
          page = pageFrom(await explainerMaker.make(env, { question: row.question, age: row.age, lang }));
          if (!page) console.error('explainers: the answer had no page');
        } catch (err) {
          // Never the question: only what kind of failure it was.
          console.error('explainers: making a page failed', err instanceof Error ? `${err.name} ${err.message}`.slice(0, 200) : 'error');
        } finally {
          clearInterval(beat);
        }
        if (page) await env.DB.prepare("UPDATE explainers SET status = 'ready', html = ?, title = ? WHERE id = ?").bind(page.html, page.title || row.question, id).run();
        else await env.DB.prepare("UPDATE explainers SET status = 'failed' WHERE id = ?").bind(id).run();
        const done = await one(env, id);
        await send(done ? { explainer: toApi(done) } : { error: t('That explanation is gone.') });
      } catch {
        await send({ error: t('Something went wrong. Try again soon.') });
      } finally {
        await writer.close().catch(() => {});
      }
    })();
    try { c.executionCtx.waitUntil(work); } catch { /* no execution context outside Workers (tests, Node): the stream keeps it going */ }
    return new Response(readable, { status: 200, headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' } }) as never;
  },
);

explainerRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/explainers/{id}/page',
    tags: ['Explainers'],
    summary: "The explanation's page, for a sandboxed frame: served with its own CSP (sandbox allow-scripts, nothing from the network but Google Fonts). Takes the media token as ?key=, since a frame can't send a header.",
    security: [{ Bearer: [] }],
    request: { params: Id },
    responses: {
      200: { description: 'the page', content: { 'text/html': { schema: z.string() } } },
      404: json(ErrorSchema, 'no such explanation, or not made yet'),
    },
  }),
  async (c) => {
    const { t } = words(await requestLang(c));
    const row = await c.env.DB.prepare("SELECT html FROM explainers WHERE id = ? AND status = 'ready'").bind(c.req.valid('param').id).first<{ html: string }>();
    if (!row?.html) return c.json({ error: t('That explanation is gone.') }, 404);
    return new Response(row.html, { headers: pageHeaders(new URL(c.req.url).origin) }) as never;
  },
);

explainerRoutes.openapi(
  createRoute({
    method: 'delete',
    path: '/api/explainers/{id}',
    tags: ['Explainers'],
    summary: 'Delete an explanation. Grown-ups only.',
    security: [{ Bearer: [] }],
    request: { params: Id },
    responses: { 200: json(z.object({ ok: z.boolean() })) },
  }),
  async (c) => {
    await c.env.DB.prepare('DELETE FROM explainers WHERE id = ?').bind(c.req.valid('param').id).run();
    return c.json({ ok: true }, 200);
  },
);
