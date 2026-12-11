// Voice assistant (docs/using/assistant.md): a question asked out loud on the wall or a phone goes
// to Claude with what the family's day looks like, and the answer comes back to be read aloud.
// Off until the host sets ANTHROPIC_API_KEY; the family pays Anthropic per question, so there is a
// daily cap (ASSISTANT_DAILY_LIMIT, default 100) and a per-minute one.
//
// What Claude sees: the household's first names, who is home today and tomorrow, today's and
// tomorrow's events (title, time, who, place; never notes), chores, meals, birthdays, open to-dos
// due soon and the weather - the same things the Board shows on the wall. Never health data,
// medications, journals, contacts or anything else. Questions and answers are not stored or logged.
import Anthropic from '@anthropic-ai/sdk';
import { createRoute, z } from '@hono/zod-openapi';
import { createRouter } from '../router.ts';
import { hostTimezone, type Env } from '../env.ts';
import { checkRate } from '../ratelimit.ts';
import { ErrorSchema } from '../schemas.ts';
import { readSettings } from './settings.ts';
import { todayInTz } from './members.ts';
import { addDays } from './snapshot.ts';
import { DEFAULT_NAME, DEFAULT_WAKE_WORDS, familyContext, spokenText, systemPrompt, type Board } from '../assistant-prompt.ts';
import { loadAway } from '../away.ts';
import { requestLang, words, type Lang } from '../i18n.ts';

/** Calls Kinwall's own API as the asking device (the app wires this to app.request, like mcp.ts
 * does), so a tick goes through the same checks as a tap: whose device, parent's OK, due today. */
export type AppCaller = (env: Env, auth: string, lang: Lang, method: string, path: string, body?: unknown) => Promise<{ status: number; json: any }>;

export const DEFAULT_MODEL = 'claude-sonnet-5-5';
export const DEFAULT_DAILY_LIMIT = 100;
const PER_MINUTE = 10;
const MAX_QUESTION = 500;
const MAX_TURNS = 6; // earlier turns of the same conversation sent along, so "and tomorrow?" works
const MAX_STEPS = 4; // Claude's turns per question: at most a few ticks before it has to answer

const COMPLETE_CHORE: Anthropic.Beta.BetaTool = {
  name: 'complete_chore',
  description:
    "Tick off one of today's chores as done, for the person who did it. Use it only when someone says they have done a chore and you know who they are (they said their name, or it is clear from the conversation). The chore_id and member_id come from today's chores in the family information. A kid's chore may wait for a grown-up's OK; the result says so.",
  input_schema: {
    type: 'object',
    properties: {
      chore_id: { type: 'string', description: "The chore's id from the family information." },
      member_id: { type: 'string', description: 'The id of the person who did it.' },
    },
    required: ['chore_id', 'member_id'],
    additionalProperties: false,
  },
  strict: true,
};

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
  return env.ASSISTANT_NAME?.trim() ? [`Hej ${assistantName(env)}`] : DEFAULT_WAKE_WORDS;
};

const dailyLimit = (env: Env) => {
  const n = Number(env.ASSISTANT_DAILY_LIMIT);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : DEFAULT_DAILY_LIMIT;
};

async function usedToday(env: Env, today: string): Promise<number> {
  const row = await env.DB.prepare('SELECT count FROM rate_limits WHERE key = ?').bind(`assistant-day:${today}`).first<{ count: number }>();
  return row?.count ?? 0;
}

export function createAssistantRoutes(call: AppCaller) {
  const routes = createRouter();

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
      summary: "Ask the voice assistant a question. Claude answers in the family's language, short and child-friendly, knowing today's and tomorrow's calendar, chores, meals, who is home and the weather. Neither the question nor the answer is stored.",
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

      const tomorrow = addDays(today, 1);
      const auth = c.req.header('Authorization') ?? '';
      const [membersRes, away, board] = await Promise.all([
        db.prepare('SELECT id, name, grown_up FROM members ORDER BY sort, created_at').all<{ id: string; name: string; grown_up: number }>(),
        loadAway(db, today, tomorrow),
        call(env, auth, lang, 'GET', '/api/board?days=2').then((r) => (r.status === 200 ? (r.json as Board) : null)).catch(() => null),
      ]);
      const members = membersRes.results.map((m) => ({ id: m.id, name: m.name, grownUp: !!m.grown_up }));
      const context = familyContext({
        now, tz, lang, today, members, board,
        awayToday: new Set(members.filter((m) => away.isAway(m.id, today)).map((m) => m.id)),
        awayTomorrow: new Set(members.filter((m) => away.isAway(m.id, tomorrow)).map((m) => m.id)),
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
      const tick = async (input: unknown): Promise<string> => {
        const { chore_id, member_id } = (input ?? {}) as { chore_id?: unknown; member_id?: unknown };
        if (typeof chore_id !== 'string' || typeof member_id !== 'string') return 'Error: chore_id and member_id are needed.';
        if (!members.some((m) => m.id === member_id)) return 'Error: no such person.';
        const res = await call(env, auth, 'en', 'POST', `/api/chores/${encodeURIComponent(chore_id)}/complete`, { date: today, memberId: member_id });
        if (res.status === 200) {
          const pending = !!res.json?.pending;
          ticked.push({ choreId: chore_id, memberId: member_id, pending });
          return pending ? "Ticked. It now waits for a grown-up's OK before the points count." : 'Ticked as done.';
        }
        if (res.status === 409) return `Not ticked: the chore has a checklist with ${res.json?.remaining ?? 'some'} steps left; they tick those on the screen.`;
        if (res.status === 403) return "Not ticked: this device belongs to someone else, so it can't tick off their chores.";
        return `Not ticked: ${typeof res.json?.error === 'string' ? res.json.error : 'that chore could not be found for today'}.`;
      };
      try {
        let text = '';
        for (let step = 0; step < MAX_STEPS; step++) {
          const last = step === MAX_STEPS - 1;
          const params: Anthropic.Beta.MessageCreateParamsNonStreaming = {
            model,
            max_tokens: 2048,
            system: systemPrompt(settings.familyName || 'Kinwall', lang, assistantName(env)),
            output_config: { effort: 'low' },
            tools: [COMPLETE_CHORE],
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
            const out = u.name === 'complete_chore' ? await tick(u.input) : 'Error: unknown tool.';
            results.push({ type: 'tool_result', tool_use_id: u.id, content: out, ...(out.startsWith('Error') ? { is_error: true } : {}) });
          }
          messages.push({ role: 'user', content: results });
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
