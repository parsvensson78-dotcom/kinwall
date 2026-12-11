// Voice assistant (docs/using/assistant.md): a question asked out loud on the wall or a phone goes
// to Claude with what the family's day looks like, and the answer comes back to be read aloud.
// Off until the host sets ANTHROPIC_API_KEY; the family pays Anthropic per question, so there is a
// daily cap (ASSISTANT_DAILY_LIMIT, default 100) and a per-minute one.
//
// What Claude sees: the household's first names, who is home today and the week ahead, the week's
// events (title, time, who, place; never notes), chores, meals, birthdays, open to-dos
// due soon and the weather - the same things the Board shows on the wall. Never health data,
// medications, journals, contacts or anything else. Questions and answers are not stored or logged;
// what it does (a tick, a calendar change, a refused points request) goes in assistant_log with the time and device.
import Anthropic from '@anthropic-ai/sdk';
import { createRoute, z } from '@hono/zod-openapi';
import { createRouter } from '../router.ts';
import { hostTimezone, type Env } from '../env.ts';
import { checkRate } from '../ratelimit.ts';
import { ErrorSchema } from '../schemas.ts';
import { readSettings } from './settings.ts';
import { todayInTz } from './members.ts';
import { addDays } from './snapshot.ts';
import { DEFAULT_NAME, DEFAULT_WAKE_WORDS, familyContext, nameWakeWords, WEEK_AHEAD, spokenText, systemPrompt, type Board } from '../assistant-prompt.ts';
import { ADD_EVENT, ADD_TO_LIST, CHANGE_EVENT, LOG_REFUSAL, logLine, COMPLETE_CHORE, REVIEW_CALENDAR, changeEvent, reviewCalendar, DEPARTURES, SET_FEATURE, setFeature, IDEAS_PER_DAY, SUGGEST_FEATURE, suggestFeature, REPORT_GRADE, SONOS, WISH_REWARD, addEvent, addToList, nextDepartures, reportGrade, runSonos, tickChore, wishList, wishReward, type ApiCall } from '../assistant-tools.ts';
import { readDepartureStops } from '../departures.ts';
import { sonosState } from '../sonos.ts';
import { hueState } from '../hue.ts';
import { LIGHTS, runLights } from '../assistant-hue.ts';
import { loadAway } from '../away.ts';
import type { Milestone } from '../milestones.ts';
import { requestLang, words, type Lang } from '../i18n.ts';

type MemberPoints = { id: string; balance: number; birthday: string | null; rewardGoal: { title: string; emoji: string | null; cost: number } | null };

/** Calls Kinwall's own API as the asking device (the app wires this to app.request, like mcp.ts
 * does), so a tick goes through the same checks as a tap: whose device, parent's OK, due today. */
export type AppCaller = (env: Env, auth: string, lang: Lang, method: string, path: string, body?: unknown) => Promise<{ status: number; json: any }>;

export const DEFAULT_MODEL = 'claude-sonnet-5-5';
export const DEFAULT_DAILY_LIMIT = 100;
const PER_MINUTE = 10;
const MAX_QUESTION = 500;
const MAX_TURNS = 6; // earlier turns of the same conversation sent along, so "and tomorrow?" works
const MAX_STEPS = 4; // Claude's turns per question: at most a few ticks before it has to answer


export const AssistantStatusSchema = z
  .object({
    enabled: z.boolean().openapi({ description: 'Whether the host set an Anthropic API key. The mic button only shows when true.' }),
    left: z.number().int().openapi({ description: 'Questions left today before the daily cap.' }),
    name: z.string().openapi({ description: 'What the family calls it (ASSISTANT_NAME, default Bengt).' }),
    wakeWords: z.array(z.string()).openapi({ description: 'Phrases that wake it on a device that listens for them (ASSISTANT_WAKE_WORDS, comma-separated; default "Hej Bengt, Hej Bengan").' }),
  })
  .openapi('AssistantStatus');

const TurnSchema = z.object({ role: z.enum(['user', 'assistant']), text: z.string().min(1).max(2000) });
export const AssistantAskSchema = z
  .object({
    question: z.string().trim().min(1).max(MAX_QUESTION),
    history: z.array(TurnSchema).max(20).default([]).openapi({ description: 'Earlier turns of this conversation, oldest first. Only the last few are used.' }),
  })
  .openapi('AssistantAsk');
export const AssistantAnswerSchema = z
  .object({
    answer: z.string().openapi({ description: 'Plain text, short, written to be read aloud.' }),
    ticked: z
      .array(z.object({ choreId: z.string(), memberId: z.string(), pending: z.boolean().openapi({ description: "Waiting for a grown-up's OK." }) }))
      .openapi({ description: 'Chores the assistant ticked off while answering ("It\'s Signe, I made my bed").' }),
  })
  .openapi('AssistantAnswer');

const assistantName = (env: Env) => env.ASSISTANT_NAME?.trim() || DEFAULT_NAME;
const wakeWords = (env: Env) => {
  const set = (env.ASSISTANT_WAKE_WORDS ?? '').split(',').map((w) => w.trim()).filter(Boolean).slice(0, 10);
  if (set.length) return set;
  return env.ASSISTANT_NAME?.trim() ? nameWakeWords(assistantName(env)) : DEFAULT_WAKE_WORDS;
};

const dailyLimit = (env: Env) => {
  const n = Number(env.ASSISTANT_DAILY_LIMIT);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : DEFAULT_DAILY_LIMIT;
};

async function usedToday(env: Env, today: string): Promise<number> {
  const row = await env.DB.prepare('SELECT count FROM rate_limits WHERE key = ?').bind(`assistant-day:${today}`).first<{ count: number }>();
  return row?.count ?? 0;
}

/** Days the assistant's log is kept. */
const LOG_DAYS = 90;

/** Records what the assistant just did, and drops lines older than LOG_DAYS. */
async function writeLog(db: Env['DB'], device: string | null, lines: { action: string; detail: string }[]) {
  const at = new Date().toISOString();
  await db.batch([
    ...lines.map((l) => db.prepare('INSERT INTO assistant_log (id, at, device, action, detail) VALUES (?, ?, ?, ?, ?)').bind(crypto.randomUUID(), at, device, l.action, l.detail)),
    db.prepare('DELETE FROM assistant_log WHERE at < ?').bind(new Date(Date.now() - LOG_DAYS * 86_400_000).toISOString()),
  ]);
}

const LogEntrySchema = z.object({ at: z.string(), device: z.string().nullable(), action: z.string(), detail: z.string() }).openapi('AssistantLogEntry');

export function createAssistantRoutes(call: AppCaller) {
  const routes = createRouter();

  routes.openapi(
    createRoute({
      method: 'get',
      path: '/api/assistant/log',
      tags: ['Assistant'],
      summary: "What the voice assistant did or refused in the last 90 days, newest first (at most 200): when, from which device, what. Parent devices only.",
      security: [{ Bearer: [] }],
      responses: { 200: { description: 'ok', content: { 'application/json': { schema: z.array(LogEntrySchema) } } } },
    }),
    async (c) => {
      const { results } = await c.env.DB.prepare('SELECT at, device, action, detail FROM assistant_log ORDER BY at DESC, rowid DESC LIMIT 200').all<z.infer<typeof LogEntrySchema>>();
      return c.json(results, 200);
    },
  );

  routes.openapi(
    createRoute({
      method: 'get',
      path: '/api/assistant',
      tags: ['Assistant'],
      summary: 'Whether the voice assistant is on (the host set an Anthropic API key) and how many questions are left today.',
      security: [{ Bearer: [] }],
      responses: { 200: { description: 'ok', content: { 'application/json': { schema: AssistantStatusSchema } } } },
    }),
    async (c) => {
      const who = { name: assistantName(c.env), wakeWords: wakeWords(c.env) };
      if (!c.env.ANTHROPIC_API_KEY) return c.json({ enabled: false, left: 0, ...who }, 200);
      const settings = await readSettings(c.env.DB);
      const today = todayInTz(settings.timezone ?? hostTimezone(), new Date());
      return c.json({ enabled: true, left: Math.max(0, dailyLimit(c.env) - (await usedToday(c.env, today))), ...who }, 200);
    },
  );

  routes.openapi(
    createRoute({
      method: 'post',
      path: '/api/assistant',
      tags: ['Assistant'],
      summary: "Ask the voice assistant a question. Claude answers in the family's language, short and child-friendly, knowing the calendar, meals, who is home and the weather for today and the next seven days, and today's chores. Neither the question nor the answer is stored.",
      security: [{ Bearer: [] }],
      request: { body: { content: { 'application/json': { schema: AssistantAskSchema } }, required: true } },
      responses: {
        200: { description: 'ok', content: { 'application/json': { schema: AssistantAnswerSchema } } },
        429: { description: "today's or this minute's questions are used up", content: { 'application/json': { schema: ErrorSchema } } },
        502: { description: 'Claude could not be reached', content: { 'application/json': { schema: ErrorSchema } } },
        503: { description: 'the assistant is off (no API key)', content: { 'application/json': { schema: ErrorSchema } } },
      },
    }),
    async (c) => {
      const lang = await requestLang(c);
      const { t } = words(lang);
      const env = c.env;
      if (!env.ANTHROPIC_API_KEY) return c.json({ error: t('The voice assistant is off.') }, 503);
      const { question, history } = c.req.valid('json');
      const db = env.DB;
      const now = new Date();
      const settings = await readSettings(db);
      const tz = settings.timezone ?? hostTimezone();
      const today = todayInTz(tz, now);
      if (!(await checkRate(db, 'assistant-minute', PER_MINUTE, 60_000))) return c.json({ error: t('Lots of questions right now. Try again in a minute.') }, 429);
      if (!(await checkRate(db, `assistant-day:${today}`, dailyLimit(env), 24 * 60 * 60 * 1000))) return c.json({ error: t("That's all the questions for today. Try again tomorrow!") }, 429);

      const auth = c.req.header('Authorization') ?? '';
      const [membersRes, away, board, points, ladder] = await Promise.all([
        db.prepare('SELECT id, name, grown_up FROM members ORDER BY sort, created_at').all<{ id: string; name: string; grown_up: number }>(),
        loadAway(db, today, addDays(today, WEEK_AHEAD)),
        call(env, auth, lang, 'GET', `/api/board?days=${WEEK_AHEAD + 1}`).then((r) => (r.status === 200 ? (r.json as Board) : null)).catch(() => null),
        call(env, auth, lang, 'GET', '/api/members').then((r) => (r.status === 200 ? (r.json as MemberPoints[]) : [])).catch(() => []),
        call(env, auth, lang, 'GET', '/api/reward-milestones').then((r) => (r.status === 200 ? (r.json as Milestone[]) : [])).catch(() => []),
      ]);
      const members = membersRes.results.map((m) => ({ id: m.id, name: m.name, grownUp: !!m.grown_up }));
      // The children's own reward ideas, told to Bengt earlier (a list the grown-ups also see in Lists).
      const wishListName = t('Reward wishes');
      const wishes = await (async () => {
        const id = await wishList((method, path, body) => call(env, auth, lang, method, path, body), wishListName, false);
        if (!id) return [];
        const r = await call(env, auth, lang, 'GET', `/api/lists/${encodeURIComponent(id)}?suggestions=false`);
        return r.status === 200 ? (r.json.items as { title: string; done: boolean }[]).filter((x) => !x.done).map((x) => x.title).slice(0, 30) : [];
      })().catch(() => [] as string[]);
      const context = familyContext({
        now, tz, lang, today, members, board, points, ladder, wishes, features: settings.features,
        awayOn: (date) => new Set(members.filter((m) => away.isAway(m.id, date)).map((m) => m.id)),
      });

      const turns = history.slice(-MAX_TURNS);
      while (turns.length && turns[0].role !== 'user') turns.shift(); // the conversation starts with a question
      const messages: Anthropic.Beta.BetaMessageParam[] = [
        ...turns.map((h) => ({ role: h.role, content: h.text })),
        { role: 'user', content: `<family_information>\n${context}\n</family_information>\n\nQuestion: ${question}` },
      ];
      const model = env.ASSISTANT_MODEL || DEFAULT_MODEL;
      const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1, timeout: 30_000 });
      const ticked: { choreId: string; memberId: string; pending: boolean }[] = [];
      const api: ApiCall = (method, path, body) => call(env, auth, 'en', method, path, body);
      const music = (await sonosState(env).catch(() => 'off')) === 'ready';
      const lights = (await hueState(env).catch(() => 'off')) === 'ready';
      const ideas = env.GITHUB_ISSUES_TOKEN && /^[\w.-]+\/[\w.-]+$/.test(env.ASSISTANT_IDEAS_REPO ?? '') ? { token: env.GITHUB_ISSUES_TOKEN, repo: env.ASSISTANT_IDEAS_REPO! } : null;
      // Departures only once a grown-up has picked the family's stops (Settings, General).
      const transit = (await readDepartureStops(db).catch(() => [])).length > 0;
      const tools = [COMPLETE_CHORE, ADD_EVENT, ADD_TO_LIST, REPORT_GRADE, WISH_REWARD, SET_FEATURE, REVIEW_CALENDAR, CHANGE_EVENT, LOG_REFUSAL, ...(music ? [SONOS] : []), ...(lights ? [LIGHTS] : []), ...(ideas ? [SUGGEST_FEATURE] : []), ...(transit ? [DEPARTURES] : [])];
      // Grades become a chore for a grown-up to confirm; wall screens can't add chores, so the server adds it.
      const admin: ApiCall | null = env.ADMIN_API_KEY ? (method, path, body) => call(env, 'Bearer ' + env.ADMIN_API_KEY, lang, method, path, body) : null;
      const logged: { action: string; detail: string }[] = [];
      const device = await call(env, auth, lang, 'GET', '/api/me').then((r) => (r.status === 200 && typeof r.json?.keyName === 'string' ? (r.json.keyName as string) : null)).catch(() => null);
      const gradeTitle = (subject: string, grade: string) => t('Grade in {subject}: {grade}', { subject, grade });
      try {
        let text = '';
        for (let step = 0; step < MAX_STEPS; step++) {
          const last = step === MAX_STEPS - 1;
          const params: Anthropic.Beta.MessageCreateParamsNonStreaming = {
            model,
            max_tokens: 2048,
            system: systemPrompt(settings.familyName || 'Kinwall', lang, assistantName(env), env.ASSISTANT_ABOUT_FAMILY ?? ''),
            output_config: { effort: 'low' },
            tools,
            tool_choice: last ? { type: 'none' } : { type: 'auto' },
            messages,
          };
          // Haiku has no server-side fallback; the larger models retry a declined question on a
          // fallback model chosen by Anthropic, so a harmless question doesn't go unanswered.
          const res = model.startsWith('claude-haiku')
            ? await client.beta.messages.create(params)
            : await client.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
          if (res.stop_reason === 'refusal') return c.json({ answer: t("I can't answer that one. Ask a grown-up!"), ticked }, 200);
          text = res.content.map((b) => (b.type === 'text' ? b.text : '')).join(' ');
          const uses = res.content.filter((b) => b.type === 'tool_use');
          if (res.stop_reason !== 'tool_use' || !uses.length) break;
          messages.push({ role: 'assistant', content: res.content });
          const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
          for (const u of uses) {
            let out = 'Error: unknown tool.';
            if (u.name === 'complete_chore') {
              const r = await tickChore(api, today, u.input, members.map((m) => m.id));
              if (r.ticked) ticked.push(r.ticked);
              out = r.text;
            } else if (u.name === 'report_grade') {
              const r = await reportGrade(api, admin, today, u.input, members.map((m) => m.id), gradeTitle);
              if (r.ticked) ticked.push(r.ticked);
              out = r.text;
            } else if (u.name === 'wish_reward') {
              out = await wishReward(admin ?? api, u.input, members, wishListName);
            } else if (u.name === 'suggest_feature' && ideas) {
              out = (await checkRate(db, `assistant-ideas:${today}`, IDEAS_PER_DAY, 24 * 60 * 60 * 1000))
                ? await suggestFeature(ideas.token, ideas.repo, u.input)
                : "Not sent: that's enough wishes for today. Ask them to tell it again tomorrow, or to tell a grown-up.";
            } else if (u.name === 'review_calendar') {
              out = await reviewCalendar(admin ?? api, tz, u.input, members);
            } else if (u.name === 'change_event') {
              // The family decided a spoken yes is enough, from any screen; every change is logged.
              out = await changeEvent(admin ?? api, tz, u.input);
            } else if (u.name === 'log_refusal') {
              out = 'Noted.';
            } else if (u.name === 'set_feature') {
              out = await setFeature(api, u.input);
            } else if (u.name === 'add_to_list') {
              out = await addToList(api, u.input);
            } else if (u.name === 'add_event') out = await addEvent(api, tz, u.input, members.map((m) => m.id));
            else if (u.name === 'sonos' && music) out = await runSonos(api, u.input);
            else if (u.name === 'departures' && transit) out = await nextDepartures(api, tz);
            else if (u.name === 'lights' && lights) out = await runLights(api, u.input);
            const line = logLine(u.name, u.input, out);
            if (line) logged.push(line);
            results.push({ type: 'tool_result', tool_use_id: u.id, content: out, ...(out.startsWith('Error') ? { is_error: true } : {}) });
          }
          messages.push({ role: 'user', content: results });
          if (logged.length) await writeLog(db, device, logged.splice(0));
        }
        const answer = spokenText(text);
        return c.json({ answer: answer || t("Sorry, I didn't get that. Can you say it again?"), ticked }, 200);
      } catch (err) {
        // Never log the question or the answer: only what kind of failure it was.
        if (err instanceof Anthropic.AuthenticationError) {
          console.error('assistant: Anthropic rejected the API key');
          return c.json({ error: t("The voice assistant's key isn't working. Ask a grown-up to check it.") }, 502);
        }
        if (err instanceof Anthropic.RateLimitError) {
          console.error('assistant: Anthropic rate limit');
          return c.json({ error: t('Lots of questions right now. Try again in a minute.') }, 429);
        }
        if (err instanceof Anthropic.APIConnectionError) {
          console.error('assistant: could not reach Anthropic');
          return c.json({ error: t("I can't reach the internet right now. Try again soon.") }, 502);
        }
        if (err instanceof Anthropic.BadRequestError && /credit/i.test(err.message)) {
          console.error('assistant: the Anthropic account is out of credits');
          return c.json({ error: t('The voice assistant has run out of credits. Ask a grown-up to top it up.') }, 502);
        }
        if (err instanceof Anthropic.APIError) {
          console.error(`assistant: Anthropic answered ${err.status}`);
          return c.json({ error: t('Something went wrong. Try again soon.') }, 502);
        }
        throw err;
      }
    },
  );
  return routes;
}
