// "Hur funkar det?" (docs/using/explainers.md): picture explanations of how things work, each an
// interactive page made by Claude for one age. The voice assistant's make_explainer tool (or the
// "New explanation" button) adds a row; the screen that asked then has it made (POST
// /api/explainers/{id}/make, routes/explainers.ts), which takes a couple of minutes. The page is
// served sandboxed (no access to the app, its key or the network), so what Claude wrote can't reach
// anything. Model-facing text is English.
import Anthropic from '@anthropic-ai/sdk';
import type { Env } from './env.ts';
import type { KinwallDb } from './db.ts';
import { LANG_NAMES } from './assistant-prompt.ts';
import type { Lang } from './i18n.ts';
// The family's own pages (web/public/hur-funkar-det), copied by scripts/explainer-examples.mjs.
import examples from './explainer-examples.json' with { type: 'json' };

/** The model that writes the pages (EXPLAINER_MODEL overrides it). */
export const DEFAULT_EXPLAINER_MODEL = 'claude-opus-5-5';
/** New explanations per household day (EXPLAINERS_PER_DAY overrides it): each costs a few kronor. */
export const DEFAULT_EXPLAINERS_PER_DAY = 5;
/** A page still "making" after this long was cut off (the screen reloaded): it can be made again. */
export const STUCK_MS = 12 * 60_000;
export const MIN_AGE = 3;
export const MAX_AGE = 99;

/** The sandbox a page runs in: scripts and styles of its own, Google Fonts and jsDelivr (charts), nothing else. Opaque
 *  origin (no allow-same-origin): it can't read the app's key, and connect-src 'none' sends nothing out.
 *  web/public/_headers gives the pages that ship with the app the same one. */
export function explainerCsp(origin: string): string {
  return [
    'sandbox allow-scripts',
    "default-src 'none'",
    "script-src 'unsafe-inline' https://cdn.jsdelivr.net",
    "style-src 'unsafe-inline' https://fonts.googleapis.com",
    'font-src https://fonts.gstatic.com data:',
    'img-src data: blob:',
    'media-src data: blob:',
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    `frame-ancestors ${origin}`, // not 'self': in the sandbox that's the page's own opaque origin
  ].join('; ');
}

/** The headers a made page is served with (GET /api/explainers/{id}/page). */
export const pageHeaders = (origin: string) => ({
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': explainerCsp(origin),
  'Cache-Control': 'private, max-age=3600',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
});

export const explainersPerDay = (env: Env) => {
  const n = Number(env.EXPLAINERS_PER_DAY);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : DEFAULT_EXPLAINERS_PER_DAY;
};

export const MAKE_EXPLAINER: Anthropic.Beta.BetaTool = {
  name: 'make_explainer',
  description:
    'Make a picture explanation ("Hur funkar det?") of how something works or why something happens, made for one age: an interactive, illustrated page that opens on this screen and is kept under Activities, "Hur funkar det?". Use it when someone asks "hur funkar det …", "hur fungerar …", or asks you to show or explain something with pictures. Ask how old they are first, unless they told you in this talk; never guess the age. It takes a few minutes: tell them in one short sentence that you are making it and that it pops up on the screen, and you may give a short spoken answer meanwhile.',
  input_schema: {
    type: 'object',
    properties: {
      question: { type: 'string', description: 'What to explain, as a short question in the family\'s language, e.g. "Hur kan ett flygplan lyfta?"' },
      age: { type: 'integer', description: 'How old the person is who wants it, as they said.' },
      member_id: { type: 'string', description: 'Who asked: a member id from family_information, or empty.' },
    },
    required: ['question', 'age'],
    additionalProperties: false,
  },
};

/** What the screen should open: the explanation's page (made there if it isn't yet). */
export type OpenExplainer = { id: string };

export type ExplainerRow = {
  id: string;
  question: string;
  age: number;
  member_id: string | null;
  status: 'waiting' | 'making' | 'ready' | 'failed';
  title: string | null;
  created_at: string;
  started_at: string | null;
};
export const ROW_COLS = 'id, question, age, member_id, status, title, created_at, started_at';

/** The status a row shows: one whose making was cut off counts as failed, so it can be tried again. */
export function shownStatus(row: Pick<ExplainerRow, 'status' | 'started_at'>, now = Date.now()): ExplainerRow['status'] {
  if (row.status === 'making' && (!row.started_at || Date.parse(row.started_at) < now - STUCK_MS)) return 'failed';
  return row.status;
}

const norm = (s: string) => s.trim().toLowerCase().replace(/[?!.,]+$/g, '').replace(/\s+/g, ' ');

export type AddResult = { row: ExplainerRow; reused: boolean } | { error: 'question' | 'age' | 'limit' };

/** Adds an explanation to make, or finds the same one already made (same question, about the same age). */
export async function addExplainer(db: KinwallDb, opts: { question: string; age: number; memberId: string | null; today: string; perDay: number }): Promise<AddResult> {
  const question = opts.question.trim().replace(/\s+/g, ' ');
  if (question.length < 3 || question.length > 200) return { error: 'question' };
  if (!Number.isInteger(opts.age) || opts.age < MIN_AGE || opts.age > MAX_AGE) return { error: 'age' };
  const { results } = await db.prepare(`SELECT ${ROW_COLS} FROM explainers WHERE age BETWEEN ? AND ? ORDER BY created_at DESC`).bind(opts.age - 1, opts.age + 1).all<ExplainerRow>();
  const same = results.find((r) => norm(r.question) === norm(question) && shownStatus(r) !== 'failed');
  if (same) return { row: same, reused: true };
  const made = await db.prepare('SELECT COUNT(*) AS n FROM explainers WHERE day = ?').bind(opts.today).first<{ n: number }>();
  if ((made?.n ?? 0) >= opts.perDay) return { error: 'limit' };
  const row: ExplainerRow = { id: crypto.randomUUID(), question, age: opts.age, member_id: opts.memberId, status: 'waiting', title: null, created_at: new Date().toISOString(), started_at: null };
  await db
    .prepare('INSERT INTO explainers (id, question, age, member_id, status, created_at, day) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(row.id, row.question, row.age, row.member_id, row.status, row.created_at, opts.today)
    .run();
  return { row, reused: false };
}

/** The tool's answer for the model, and what the screen should open. */
export async function makeExplainerTool(db: KinwallDb, input: unknown, members: { id: string; name: string }[], today: string, perDay: number): Promise<{ out: string; open: OpenExplainer | null }> {
  const i = (input ?? {}) as { question?: unknown; age?: unknown; member_id?: unknown };
  const age = typeof i.age === 'number' ? Math.round(i.age) : Number.parseInt(String(i.age ?? ''), 10);
  const said = typeof i.member_id === 'string' ? i.member_id.trim().toLowerCase() : '';
  const who = said ? (members.find((m) => m.id === i.member_id) ?? members.find((m) => m.name.trim().toLowerCase() === said)) : undefined;
  const r = await addExplainer(db, { question: typeof i.question === 'string' ? i.question : '', age, memberId: who?.id ?? null, today, perDay });
  if ('error' in r) {
    if (r.error === 'age') return { out: 'Error: ask how old they are first, then call this again with their age.', open: null };
    if (r.error === 'question') return { out: 'Error: say what to explain as a short question.', open: null };
    return { out: "Not made: that's all the new explanations for today. Say so kindly and suggest asking again tomorrow; the ones already made are under Activities, Hur funkar det.", open: null };
  }
  if (r.reused) return { out: `There already is one for that (${r.row.title ?? r.row.question}): it is open on the screen now.`, open: { id: r.row.id } };
  return { out: 'Started: the screen is making it now and shows it when it is ready, in a few minutes. Say so in one short sentence.', open: { id: r.row.id } };
}

/** How Claude is asked to write a page. */
export function explainerPrompt(lang: Lang): string {
  const language = LANG_NAMES[lang] ?? 'English';
  return [
    'You make "Hur funkar det?" pages: one self-contained, interactive HTML page that explains how something works, for a family\'s wall screen (a touch screen in the kitchen, about 1366×1024) and their phones. Children and grown-ups tap and play with it to understand.',
    '',
    'Make it for the age you are given:',
    '- Up to about 7: a picture book. Big friendly flat illustrations, few words per screen, large type (20px and up), everything playable by tapping or dragging, sounds-like words ("Plopp!", "Swisch!"). Add a short section at the end for the grown-up reading aloud: likely follow-up questions with simple answers.',
    '- About 8 to 11: curious and playful. Interactive models to drag, run, slow down and take apart; short paragraphs; a few numbers that are fun to compare; one "try it at home" experiment that is safe.',
    '- 12 and up: a real explainer. Correct terms (explained the first time), interactive diagrams with sliders, cause and effect, a few real numbers; still lively, never a textbook.',
    '- Grown-ups: a thorough, accurate explainer with interactive diagrams.',
    '',
    'Content:',
    `- All text in ${language}, natural and correct for that language, with the words a child of that age uses.`,
    '- Be accurate. Simplify for the age, but never say something false; say "we pretend" when a picture bends the truth.',
    '- Build it as a few sections (about 3 to 5), each one idea, each with something to touch: animate, drag, a slider, buttons that switch between cases, a before and after. Start with the most visible, surprising part.',
    '- Suitable for children: nothing scary, gory or unsafe; no experiments with fire, electricity from the wall, chemicals or heights. Nothing to buy, no links, no personal questions.',
    '',
    'Design:',
    '- Hand-drawn feeling flat illustrations in inline SVG, made for this topic (no stock clip art, no emoji as the main pictures). A bold, warm color palette chosen for the topic; full-width colored bands per section.',
    '- Touch first: every control at least 48px, nothing that needs hover, no tiny text. Works from 360px wide phones to the wall, portrait and landscape. Light background.',
    '- Accessible: real <button> elements, aria-labels on interactive SVG parts, good contrast, color never the only signal. Respect prefers-reduced-motion.',
    '',
    'Technical rules (the page runs in a locked sandbox):',
    '- Output exactly one complete HTML document, starting with <!DOCTYPE html> and ending with </html>, and nothing before or after it: no markdown fence, no notes.',
    `- <html lang> set to the language, a <title> that is the page\'s heading in ${language} (short, like "Hur kan ett flygplan lyfta?"), and <meta name="viewport" content="width=device-width, initial-scale=1">.`,
    '- Everything inline: CSS in <style>, JavaScript in <script>, pictures as inline SVG. No external scripts, images, iframes, fetch, forms or links. The only outside thing allowed is a Google Fonts stylesheet (fonts.googleapis.com); always give a system font fallback.',
    '- localStorage, cookies, alert(), prompt() and new windows are unavailable: do not use them.',
    '- Plain JavaScript, no frameworks; wrap code so one error does not stop the rest. Use requestAnimationFrame for animation and stop it when nothing moves.',
    '- Keep the whole page under about 40 KB: lean, hand-written SVG paths, no huge data.',
  ].join('\n');
}

/** One of the family's own pages, as an example of the look: the picture-book one for small children. */
function examplePage(age: number): { html: string; age: number } {
  return age <= 9 ? { html: examples['varfor-ramlar-allt-ner.html'], age: 6 } : { html: examples['jordens-gravitation.html'], age: 12 };
}

/** The system prompt: the rules, then an example page; cached whole (there are two, by age). */
export function explainerSystem(lang: Lang, age: number): { type: 'text'; text: string; cache_control?: { type: 'ephemeral' } }[] {
  const example = examplePage(age);
  return [
    { type: 'text', text: explainerPrompt(lang) },
    {
      type: 'text',
      text: [
        `An example: a page this family loves, made for a ${example.age}-year-old about another question. Match its look and feel: the kind of illustrations, colors, layout, things to touch, tone and quality. Do not copy its topic, text or code; make yours for the question and age you are given.`,
        '',
        example.html,
      ].join('\n'),
      cache_control: { type: 'ephemeral' },
    },
  ];
}

/** The page in Claude's answer: the HTML document and its title, or null when there isn't one. */
export function pageFrom(text: string): { html: string; title: string } | null {
  const start = text.search(/<!DOCTYPE html|<html[\s>]/i);
  const end = text.toLowerCase().lastIndexOf('</html>');
  if (start < 0 || end < start) return null;
  const html = text.slice(start, end + '</html>'.length);
  const raw = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '';
  const title = raw.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, ' ').trim().slice(0, 120);
  return { html, title };
}

/** The text Claude wrote, from a whole Messages stream (server-sent events) read as one string.
 *  Read in one go rather than event by event: a page is thousands of events, and on Workers' free plan
 *  a request has 10 ms of CPU (waiting doesn't count). Throws on an error event, a refusal or a cut-off page. */
export function textFromStream(raw: string): string {
  if (/^event: error$/m.test(raw)) throw new Error('error event: ' + (/"message":"([^"]{0,200})/.exec(raw.slice(raw.search(/^event: error$/m)))?.[1] ?? ''));
  const stops = [...raw.matchAll(/"stop_reason":"(\w+)"/g)];
  const stop = stops.at(-1)?.[1];
  if (stop === 'refusal') throw new Error('refusal');
  if (stop === 'max_tokens') throw new Error('too long');
  // Each piece is a JSON string literal; one JSON.parse reads them all.
  const pieces = [...raw.matchAll(/"type":"text_delta","text":("(?:[^"\\]|\\.)*")/g)].map((m) => m[1]);
  return (JSON.parse('[' + pieces.join(',') + ']') as string[]).join('');
}

/** Asks Claude for the page. Replaceable in tests. */
export const explainerMaker = {
  async make(env: Env, opts: { question: string; age: number; lang: Lang }): Promise<string> {
    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1, timeout: 10 * 60_000 });
    const model = env.EXPLAINER_MODEL || DEFAULT_EXPLAINER_MODEL;
    const ageWords = opts.age >= 18 ? 'a grown-up' : `a ${opts.age}-year-old`;
    const params = {
      model,
      max_tokens: 64_000,
      stream: true as const,
      system: explainerSystem(opts.lang, opts.age),
      output_config: { effort: 'medium' as const },
      messages: [{ role: 'user' as const, content: `Make the page for ${ageWords} (${opts.age} years old). They asked:\n\n${opts.question}` }],
    };
    // Streamed, so the long wait never looks idle to anything in between; read whole at the end (textFromStream).
    // Haiku has no server-side fallback; the larger models retry a declined question on a fallback model.
    const res = await (model.startsWith('claude-haiku')
      ? client.beta.messages.create(params)
      : client.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'] as Anthropic.Beta.AnthropicBeta[], fallbacks: 'default' as const })
    ).asResponse();
    return textFromStream(await res.text());
  },
};
