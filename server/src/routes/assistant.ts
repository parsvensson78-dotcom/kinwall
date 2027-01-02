// Voice assistant (docs/using/assistant.md): on the wall or a phone, a live call through OpenAI
// (POST /api/assistant/voice: GPT-Live talks, a helper model with the tools does what's asked), or
// on a screen that asks for it, one question at a time to Claude (POST /api/assistant). Off until the
// host sets OPENAI_API_KEY or ANTHROPIC_API_KEY; the family pays per use, so there are daily caps
// (ASSISTANT_DAILY_LIMIT, default 100 questions; ASSISTANT_VOICE_MINUTES) and a per-minute one.
//
// What the models see: the household's first names, who is home today and the week ahead, the week's
// events (title, time, who, place; never notes), chores, meals, birthdays, open to-dos
// due soon and the weather - the same things the Board shows on the wall. Never health data,
// medications, journals, contacts or anything else. Questions and answers are not stored or logged;
// unless a grown-up turned on saving them on a screen to find faults (assistant-trace.ts);
// what it does (a tick, a calendar change, a refused points request) goes in assistant_log with the time and device.
import Anthropic from '@anthropic-ai/sdk';
import { createRoute, z } from '@hono/zod-openapi';
import { createRouter } from '../router.ts';
import { hostTimezone, waitUntil, type Env, type WaitCtx } from '../env.ts';
import { addRate, checkRate, refundRate } from '../ratelimit.ts';
import { ErrorSchema } from '../schemas.ts';
import { readSettings } from './settings.ts';
import { todayInTz } from './members.ts';
import { addDays } from './snapshot.ts';
import { aboutFamily, assistantName, friendsOf, wakeWords, familyContext, WEEK_AHEAD, spokenText, speechStyle, systemPrompt, livePrompt, voiceNotes, dayNote, type Board } from '../assistant-prompt.ts';
import { WakeReportSchema, wakeReportLine, ADD_EVENT, ADD_TO_LIST, CHANGE_EVENT, LOG_REFUSAL, logLine, COMPLETE_CHORE, REVIEW_CALENDAR, changeEvent, reviewCalendar, DEPARTURES, SET_FEATURE, setFeature, IDEAS_PER_DAY, SUGGEST_FEATURE, suggestFeature, REPORT_GRADE, SONOS, WISH_REWARD, addEvent, addToList, nextDepartures, reportGrade, runSonos, tickChore, wishList, wishReward, type ApiCall } from '../assistant-tools.ts';
import { readDepartureStops } from '../departures.ts';
import { sonosState } from '../sonos.ts';
import { hueState } from '../hue.ts';
import { LIGHTS, runLights } from '../assistant-hue.ts';
import { SPOTIFY, runSpotify, sonosTakesOver, type HomePlay } from '../assistant-spotify.ts';
import { DEFAULT_FIREPLACE, TV, runTv, type HomeCast } from '../assistant-tv.ts';
import { OPEN_GAME, openGame, GAMES, type OpenGame } from '../assistant-games.ts';
import { TIMER, runTimer, type TimerCommand } from '../assistant-timer.ts';
import { MAKE_EXPLAINER, explainersPerDay, makeExplainerTool, type OpenExplainer } from '../assistant-explain.ts';
import { keepSpokenLine, lineKey, liveLine, spokenLine } from '../assistant-speech.ts';
import { MEMORY_IN_TALK, REMEMBER, addFact, earlierPrompt, memories, memoryOn, memoryPrompt, rememberTalk, runRemember } from '../assistant-memory.ts';
import { EARLY_TOOLS, earlyTaskLog, songOffer, liveBackend, liveSession, liveVoice, liveVoicePrompt, liveFailed, liveNoVoice, missedTaskLog, missedTaskOutput, runMissedTask, savedLiveVoice } from '../assistant-live.ts';
import { LISTEN_NOTE, speakerNote } from '../assistant-notes.ts';
import { FAMILY_INFO_SV, LISTEN_NOTE_SV, LIVE_DELEGATION_SV, VOICE_NOTES_SV, dayNoteSv, liveInSwedish, livePromptSv, songOfferSv } from '../assistant-live-sv.ts';
import { TraceSchema, saveTrace } from '../assistant-trace.ts';
import { spotifyState } from '../spotify.ts';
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
    enabled: z.boolean().openapi({ description: 'Whether the host set an Anthropic or an OpenAI API key. The assistant button only shows when true.' }),
    ask: z.boolean().openapi({ description: 'Whether questions answered one at a time by Claude are available (the host set an Anthropic API key).' }),
    left: z.number().int().openapi({ description: 'Questions left today before the daily cap.' }),
    name: z.string().openapi({ description: "What the family calls it: settings.assistantName, else the host's ASSISTANT_NAME, else Konrad." }),
    wakeWords: z.array(z.string()).openapi({ description: 'Phrases that wake it on a device that listens for them: "Hej <name>" for a name the family picked, else ASSISTANT_WAKE_WORDS (comma-separated), else "Hej <name>".' }),
    hostAbout: z.boolean().openapi({ description: "Whether the host wrote what it should know about the family (ASSISTANT_ABOUT_FAMILY), used while settings.assistantAbout is empty." }),
    speech: z.boolean().openapi({ description: "Whether answers can be read aloud in OpenAI's natural voice (POST /api/assistant/speech) instead of the browser's (the host set an OpenAI API key)." }),
    fireplace: z.string().openapi({ description: "The fireplace video a wall screen's fireplace button puts on the TV, like \"tänd brasan på tv:n\" (ASSISTANT_FIREPLACE_URL, default a long YouTube fireplace)." }),
    voice: z.boolean().openapi({ description: "Whether talking mode is available (the host set an OpenAI API key): a live voice conversation through OpenAI's realtime voice, switched on per screen." }),
  })
  .openapi('AssistantStatus');

const TurnSchema = z.object({ role: z.enum(['user', 'assistant']), text: z.string().min(1).max(2000) });
export const AssistantAskSchema = z
  .object({
    question: z.string().trim().min(1).max(MAX_QUESTION),
    history: z.array(TurnSchema).max(20).default([]).openapi({ description: 'Earlier turns of this conversation, oldest first. Only the last few are used.' }),
  })
  .openapi('AssistantAsk');
export const SpeechSchema = z
  .object({
    text: z.string().trim().min(1).max(2000),
    again: z.boolean().optional().openapi({ description: 'A line that comes back (a game line, a voice-learning sentence): once said in the call voice it is kept on the server, so every screen gets it at once. Answers are never kept.' }),
  })
  .openapi('AssistantSpeech');
/** OpenAI's realtime voices; the masculine ones first. */
export const REALTIME_VOICES = ['ash', 'ballad', 'cedar', 'echo', 'verse', 'alloy', 'coral', 'marin', 'sage', 'shimmer'] as const;
export const VoiceCallSchema = z
  .object({
    sdp: z.string().min(1).max(20_000).openapi({ description: "The browser's WebRTC offer." }),
    hearing: z.enum(['near', 'normal', 'room']).default('near').openapi({ description: "How far away the assistant listens on this screen: near (only someone right at the screen; the default, so a TV or people across the room don't start or stop it), normal, or room." }),
    voice: z.enum(REALTIME_VOICES).optional().openapi({ description: "The voice this screen picked for the call (one of OpenAI's realtime voices). Empty: the server's default." }),
    engine: z.enum(['realtime', 'live']).default('realtime').openapi({ description: "realtime: OpenAI's realtime voice. live: GPT-Live, which speaks in a voice made from a description of the assistant (made once and kept); if it can't start, the call uses realtime." }),
    speaker: z.string().trim().max(60).optional().openapi({ description: "Who is probably talking, recognized by voice on the screen itself (the voice never leaves it); the assistant is told, and believes the person if they say otherwise." }),
    first: z.string().trim().max(500).optional().openapi({ description: 'What was said after the wake word, as the first question (GPT-Live; the realtime call gets it from the browser).' }),
    earlier: z
      .array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().max(500) }))
      .max(24)
      .optional()
      .openapi({ description: 'The end of the talk this screen had moments ago, when there was one, so the assistant can go on from it. Not stored.' }),
    song: z.string().trim().min(1).max(60).optional().openapi({ description: "A surprise (POST /api/assistant/surprise): the screen just offered this kid, by first name, to play their favorite song. The call opens by asking which song, and plays it." }),
    as: z.enum(['call', 'main']).default('main').openapi({ description: "Ignored: there is one assistant (ASSISTANT_NAME, voice ASSISTANT_SPEECH_VOICE). Kept so older screens still connect." }),
  })
  .openapi('AssistantVoiceCall');
export const VoiceAnswerSchema = z
  .object({
    sdp: z.string().openapi({ description: "OpenAI's WebRTC answer: the browser connects its microphone and speaker to it." }),
    maxSeconds: z.number().int().openapi({ description: 'The browser hangs up after this long.' }),
    engine: z.enum(['realtime', 'live']).openapi({ description: 'Which voice model answered: the browser reads its events accordingly.' }),
  })
  .openapi('AssistantVoiceAnswer');
export const VoiceEndSchema = z
  .object({
    seconds: z.number().min(0).max(3600).openapi({ description: 'How long the call lasted.' }),
    talk: z
      .array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().max(1000) }))
      .max(80)
      .optional()
      .openapi({ description: "What was said in the call, as the screen heard it, for the assistant to note what's worth remembering next time (assistant memory). Read once and not stored; only the notes are kept." }),
    speaker: z.string().max(80).optional().openapi({ description: 'Who the screen thought was talking, by voice.' }),
  })
  .openapi('AssistantVoiceEnd');
export const MemoryNoteSchema = z
  .object({
    id: z.string(),
    at: z.string().openapi({ description: 'When it was noted (ISO).' }),
    about: z.string().nullable().openapi({ description: "The family member it's about, by name, or null for the whole family." }),
    note: z.string(),
    until: z.string().nullable().openapi({ description: 'The day after which it no longer matters (YYYY-MM-DD), or null.' }),
    lasting: z.boolean().openapi({ description: "A lasting fact (who the neighbors are), which newer notes never push out; false: a note from a talk." }),
    typed: z.boolean().openapi({ description: 'A grown-up wrote it in the app: nothing said in a talk changes it.' }),
  })
  .openapi('AssistantMemoryNote');
export const VoiceHomeSchema = z
  .object({ detail: z.string().min(1).max(300).openapi({ description: 'How playing or casting through the helper on the screen\'s computer went, as told to the assistant.' }) })
  .openapi('AssistantVoiceHome');
export const VoiceToolSchema = z
  .object({ name: z.string().min(1).max(64), input: z.record(z.string(), z.unknown()).default({}) })
  .openapi('AssistantVoiceTool');
const OpenGameSchema = z
  .object({ game: z.enum(GAMES), memberId: z.string().nullable().openapi({ description: 'Who plays; null: the screen asks them to tap their name.' }) })
  .openapi({ description: 'A game for the screen that asked to open (Activities, Games): chess, checkers or cards (vändtia).' });
const OpenExplainerSchema = z
  .object({ id: z.string() })
  .openapi({ description: 'A "Hur funkar det?" explanation for the screen that asked to open (Activities, Hur funkar det?): it has it made there if it isn\'t yet (POST /api/explainers/{id}/make).' });
const TimerSchema = z
  .object({
    action: z.enum(['start', 'stop', 'list']),
    seconds: z.number().int().positive().optional().openapi({ description: 'start: how long.' }),
    label: z.string().optional().openapi({ description: 'start: what it is for ("pasta"); stop: which one (empty: the ringing or only one; "all": every one).' }),
  })
  .openapi({ description: "A timer on the screen that asked (timers live on each screen): it starts, stops or reads them itself, and its answer replaces output." });
export const VoiceToolResultSchema = z
  .object({
    output: z.string().openapi({ description: 'How it went, in words for the model.' }),
    ticked: z.array(z.object({ choreId: z.string(), memberId: z.string(), pending: z.boolean() })),
    home: z
      .object({ room: z.string(), uri: z.string(), kind: z.string(), name: z.string(), by: z.string().nullable() })
      .optional()
      .openapi({ description: "Spotify music that Spotify can't start on the room's Sonos speaker: a screen with the home speaker helper (a local Sonos HTTP API on this computer) starts it itself, and output then no longer applies." }),
    cast: z
      .object({ room: z.string(), url: z.string() })
      .optional()
      .openapi({ description: "What to put on a TV's Chromecast (url empty: stop): a screen with the cast helper on its computer (localhost:5006) does it, and output then no longer applies." }),
    open: OpenGameSchema.optional(),
    timer: TimerSchema.optional(),
    explain: OpenExplainerSchema.optional(),
  })
  .openapi('AssistantVoiceToolResult');
export const VoiceTaskSchema = z
  .object({
    request: z.string().min(1).max(500).openapi({ description: 'What the person asked for, as the call wrote it out.' }),
    early: z.boolean().optional().openapi({ description: "Sent as the call starts, while it still connects: only the home's lights, music and TV are done (anything else is left to the call), without a sentence about it. When nothing ran it isn't counted as a question or logged." }),
  })
  .openapi('AssistantVoiceTask');
export const VoiceTaskResultSchema = VoiceToolResultSchema.extend({
  done: z.array(z.string()).openapi({ description: 'The tools that ran.' }),
}).openapi('AssistantVoiceTaskResult');
export const AssistantAnswerSchema = z
  .object({
    answer: z.string().openapi({ description: 'Plain text, short, written to be read aloud.' }),
    ticked: z
      .array(z.object({ choreId: z.string(), memberId: z.string(), pending: z.boolean().openapi({ description: "Waiting for a grown-up's OK." }) }))
      .openapi({ description: 'Chores the assistant ticked off while answering ("It\'s Maya, I made my bed").' }),
    open: OpenGameSchema.optional(),
    timer: TimerSchema.optional(),
    explain: OpenExplainerSchema.optional(),
  })
  .openapi('AssistantAnswer');

export const DEFAULT_VOICE_MODEL = 'gpt-realtime-2.1-mini';
const FALLBACK_VOICE_MODEL = 'gpt-realtime-mini';
export const DEFAULT_SPEECH_VOICE = 'cedar';
/** How loud speech must be to count, per screen setting (OpenAI's server VAD, 0–1; its default is 0.5). */
// Children speak softer and higher than grown-ups: these let a child at the screen through, not the TV.
export const HEARING_THRESHOLD = { near: 0.5, normal: 0.4, room: 0.3 } as const;
/** One talking-mode call (ASSISTANT_CALL_MINUTES, 5 unless set, at most an hour): then the browser
 *  hangs up, and a new one can start. */
export const callSeconds = (env: Env) => {
  const n = Number(env.ASSISTANT_CALL_MINUTES);
  return Number.isFinite(n) && n > 0 ? Math.min(60, Math.floor(n)) * 60 : 300;
};
const voiceMinutes = (env: Env) => {
  const n = Number(env.ASSISTANT_VOICE_MINUTES);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 60;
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

/** Everything one conversation turn needs, whichever model answers: what the family's week looks
 *  like (for the instructions), which tools are on, and a runner that does what a tool asks, as the
 *  asking device, and logs it. `only`: a single tool call in a live call (POST /voice/tool), which
 *  needs no week and checks only that tool's service, so the family waits less for each action. */
export async function prepareTurn(call: AppCaller, env: Env, auth: string, lang: Lang, settings: Awaited<ReturnType<typeof readSettings>>, now: Date, only?: string) {
  const { t } = words(lang);
  const db = env.DB;
  const tz = settings.timezone ?? hostTimezone();
  const today = todayInTz(tz, now);
  const light = only !== undefined;
  const wanted = (tool: string) => !light || only === tool;
  // The children's own reward ideas, told to Konrad earlier (a list the grown-ups also see in Lists).
  const wishListName = t('Reward wishes');
  const wishesP = light ? Promise.resolve([] as string[]) : (async () => {
    const id = await wishList((method, path, body) => call(env, auth, lang, method, path, body), wishListName, false);
    if (!id) return [];
    const r = await call(env, auth, lang, 'GET', `/api/lists/${encodeURIComponent(id)}?suggestions=false`);
    return r.status === 200 ? (r.json.items as { title: string; done: boolean }[]).filter((x) => !x.done).map((x) => x.title).slice(0, 30) : [];
  })().catch(() => [] as string[]);
  // Everything else the turn needs, at the same time as the week below: each is a quick look, and
  // one after the other they added a round of lookups to every call's start.
  const rest = Promise.all([
    wishesP,
    wanted('sonos') ? sonosState(env).then((s) => s === 'ready', () => false) : false,
    wanted('lights') ? hueState(env).then((s) => s === 'ready', () => false) : false,
    // Departures only once a grown-up has picked the family's stops (Settings, General).
    wanted('departures') ? readDepartureStops(db).then((s) => s.length > 0, () => false) : false,
    call(env, auth, lang, 'GET', '/api/me').then((r) => (r.status === 200 && typeof r.json?.keyName === 'string' ? (r.json.keyName as string) : null)).catch(() => null),
    wanted('spotify') ? spotifyState(env).then((s) => s === 'ready', () => false) : false,
  ]);
  const [membersRes, away, board, points, ladder, known] = await Promise.all([
    db.prepare('SELECT id, name, grown_up FROM members ORDER BY sort, created_at').all<{ id: string; name: string; grown_up: number }>(),
    light ? null : loadAway(db, today, addDays(today, WEEK_AHEAD)),
    light ? null : call(env, auth, lang, 'GET', `/api/board?days=${WEEK_AHEAD + 1}`).then((r) => (r.status === 200 ? (r.json as Board) : null)).catch(() => null),
    light ? [] : call(env, auth, lang, 'GET', '/api/members').then((r) => (r.status === 200 ? (r.json as MemberPoints[]) : [])).catch(() => []),
    light ? [] : call(env, auth, lang, 'GET', '/api/reward-milestones').then((r) => (r.status === 200 ? (r.json as Milestone[]) : [])).catch(() => []),
    // What it knows about the family and remembers from earlier talks.
    light || !memoryOn(env) ? [] : memories(db, today, MEMORY_IN_TALK).catch(() => []),
  ]);
  const members = membersRes.results.map((m) => ({ id: m.id, name: m.name, grownUp: !!m.grown_up }));
  const [wishes, music, lights, transit, device, spotify] = await rest;
  const facts: Parameters<typeof familyContext>[0] = {
    now, tz, lang, today, members, board, points, ladder, wishes, features: settings.features,
    awayOn: (date) => new Set(members.filter((m) => away!.isAway(m.id, date)).map((m) => m.id)),
  };
  // The helper (and Claude) also gets the ids, to change or forget one with the remember tool.
  const context = light ? '' : [familyContext(facts), memoryPrompt(known, today, true)].filter(Boolean).join('\n\n');
  const remembered = memoryPrompt(known, today);
  // For a call's voice, which gets the date first thing (dayNote): the same without its own date line.
  const talkContext = light ? '' : familyContext({ ...facts, undated: true });
  const ticked: { choreId: string; memberId: string; pending: boolean }[] = [];
  let home: HomePlay | null = null; // music for the screen to start on a Sonos speaker itself
  let cast: HomeCast | null = null; // what the screen should put on a TV's Chromecast
  let open: OpenGame | null = null; // a game for the screen to open
  let timer: TimerCommand | null = null; // a timer for the screen to start, stop or read
  let explain: OpenExplainer | null = null; // a "Hur funkar det?" page for the screen to open (and have made)
  const api: ApiCall = (method, path, body) => call(env, auth, 'en', method, path, body);
  const github = env.GITHUB_ISSUES_TOKEN && /^[\w.-]+\/[\w.-]+$/.test(env.ASSISTANT_IDEAS_REPO ?? '') ? { token: env.GITHUB_ISSUES_TOKEN, repo: env.ASSISTANT_IDEAS_REPO! } : null;
  const tools = [COMPLETE_CHORE, ADD_EVENT, ADD_TO_LIST, REPORT_GRADE, WISH_REWARD, SUGGEST_FEATURE, SET_FEATURE, REVIEW_CALENDAR, CHANGE_EVENT, LOG_REFUSAL, OPEN_GAME, TIMER, ...(memoryOn(env) ? [REMEMBER] : []), ...(env.ANTHROPIC_API_KEY ? [MAKE_EXPLAINER] : []), ...(env.OPENAI_API_KEY ? [TV] : []), ...(music ? [SONOS] : []), ...(spotify ? [SPOTIFY] : []), ...(lights ? [LIGHTS] : []), ...(transit ? [DEPARTURES] : [])];
  // Grades become a chore for a grown-up to confirm; wall screens can't add chores, so the server adds it.
  const admin: ApiCall | null = env.ADMIN_API_KEY ? (method, path, body) => call(env, 'Bearer ' + env.ADMIN_API_KEY, lang, method, path, body) : null;
  const logged: { action: string; detail: string }[] = [];
  const gradeTitle = (subject: string, grade: string) => t('Grade in {subject}: {grade}', { subject, grade });
  const ids = members.map((m) => m.id);

  /** Does what a tool asks and says how it went, in words for the model. */
  async function run(name: string, input: unknown): Promise<string> {
    try {
      return await runTool(name, input);
    } catch (err) {
      // A tool that throws (a speaker or service that fails) is a spoken "that didn't work", never a broken answer.
      console.error(`assistant: the ${name} tool failed`, err instanceof Error ? err.name : 'error');
      return `Error: that didn't work just now (${name}). Say so briefly and suggest trying again or using the screen's own controls.`;
    }
  }
  async function runTool(name: string, input: unknown): Promise<string> {
    let out = 'Error: unknown tool.';
    let doneBy = name; // the tool that did it, for the log
    if (name === 'complete_chore') {
      const r = await tickChore(api, today, input, ids);
      if (r.ticked) ticked.push(r.ticked);
      out = r.text;
    } else if (name === 'report_grade') {
      const r = await reportGrade(api, admin, today, input, ids, gradeTitle);
      if (r.ticked) ticked.push(r.ticked);
      out = r.text;
    } else if (name === 'wish_reward') {
      out = await wishReward(admin ?? api, input, members, wishListName);
    } else if (name === 'suggest_feature') {
      out = (await checkRate(db, `assistant-ideas:${today}`, IDEAS_PER_DAY, 24 * 60 * 60 * 1000))
        ? await suggestFeature(input, { github, api: admin ?? api, listName: t('App wishes') })
        : "Not sent: that's enough wishes for today. Ask them to tell it again tomorrow, or to tell a grown-up.";
    } else if (name === 'review_calendar') {
      out = await reviewCalendar(admin ?? api, tz, input, members);
    } else if (name === 'change_event') {
      // The family decided a spoken yes is enough, from any screen; every change is logged.
      out = await changeEvent(admin ?? api, tz, input);
    } else if (name === 'log_refusal') {
      out = 'Noted.';
    } else if (name === 'set_feature') {
      out = await setFeature(api, input);
    } else if (name === 'add_to_list') {
      out = await addToList(api, input);
    } else if (name === 'add_event') out = await addEvent(api, tz, input, ids);
    else if (name === 'sonos' && music) out = await runSonos(api, input);
    else if (name === 'departures' && transit) out = await nextDepartures(api, tz);
    else if (name === 'lights' && lights) out = await runLights(api, input);
    // Spotify's Web API never lists Sonos speakers (they're restricted devices), so waking the
    // room first doesn't help: the tool's answer sends the model to the Sonos favorites instead.
    else if (name === 'spotify' && spotify) {
      out = await runSpotify(env, input, undefined, undefined, (p) => { home = p; });
      // "Stäng av musiken" where Sonos plays: Spotify can't reach it, so Sonos pauses it in this step.
      if (sonosTakesOver(input, out) && (music || (await sonosState(env).then((s) => s === 'ready', () => false)))) {
        out = await runSonos(api, input);
        doneBy = 'sonos';
      }
    }
    else if (name === 'tv' && env.OPENAI_API_KEY) { const r = runTv(env, input); out = r.out; cast = r.cast; }
    else if (name === 'remember' && memoryOn(env)) out = await runRemember(db, input, members.map((m) => m.name), today, now);
    else if (name === 'open_game') { const r = openGame(input, members); out = r.out; open = r.open ?? open; }
    else if (name === 'timer') { const r = runTimer(input); out = r.out; timer = r.timer ?? timer; }
    else if (name === 'make_explainer' && env.ANTHROPIC_API_KEY) { const r = await makeExplainerTool(db, input, members, today, explainersPerDay(env)); out = r.out; explain = r.open ?? explain; }
    const line = logLine(doneBy, input, out);
    if (line) logged.push(line);
    return out;
  }
  const flushLog = async () => { if (logged.length) await writeLog(db, device, logged.splice(0)); };
  return { context, talkContext, remembered, tools, ticked, run, flushLog, today, tz, home: () => home, cast: () => cast, open: () => open, timer: () => timer, explain: () => explain };
}

type Asked = z.infer<typeof AssistantAskSchema>;
type Ready = { env: Env; lang: Lang; t: ReturnType<typeof words>['t']; settings: Awaited<ReturnType<typeof readSettings>>; turn: Awaited<ReturnType<typeof prepareTurn>>; question: string; history: Asked['history'] };

/** The checks every question passes (a key, the caps), then the family's week and the tools. */
async function beginQuestion(env: Env, lang: Lang, auth: string, body: Asked, call: AppCaller): Promise<Ready | { error: string; status: 429 | 503 }> {
  const { t } = words(lang);
  if (!env.ANTHROPIC_API_KEY) return { error: t('The voice assistant is off.'), status: 503 };
  const db = env.DB;
  const now = new Date();
  const settings = await readSettings(db);
  const today = todayInTz(settings.timezone ?? hostTimezone(), now);
  if (!(await checkRate(db, 'assistant-minute', PER_MINUTE, 60_000))) return { error: t('Lots of questions right now. Try again in a minute.'), status: 429 };
  if (!(await checkRate(db, `assistant-day:${today}`, dailyLimit(env), 24 * 60 * 60 * 1000))) return { error: t("That's all the questions for today. Try again tomorrow!"), status: 429 };
  const turn = await prepareTurn(call, env, auth, lang, settings, now);
  return { env, lang, t, settings, turn, question: body.question, history: body.history };
}

/** Asks Claude, running the tools it asks for, and returns the spoken answer. `onText` gets the
 *  answer as it is written, for the streamed route. */
async function answerQuestion(r: Ready, onText?: (text: string) => void): Promise<z.infer<typeof AssistantAnswerSchema> | { error: string; status: 429 | 502 }> {
  const { env, t, settings, turn, question, history } = r;
  const { tools, ticked, context } = turn;
  const opened = () => { const open = turn.open(), timer = turn.timer(), explain = turn.explain(); return { ...(open ? { open } : {}), ...(timer ? { timer } : {}), ...(explain ? { explain } : {}) }; };
  const turns = history.slice(-MAX_TURNS);
  while (turns.length && turns[0].role !== 'user') turns.shift(); // the conversation starts with a question
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    ...turns.map((h) => ({ role: h.role, content: h.text })),
    { role: 'user', content: `<family_information>\n${context}\n</family_information>\n\nQuestion: ${question}` },
  ];
  const model = env.ASSISTANT_MODEL || DEFAULT_MODEL;
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1, timeout: 30_000 });
  // The instructions and tools are the same for every question: cached, they cost less and the
  // answer starts sooner. Thinking is off where the model allows it (a spoken answer needs no
  // pondering, and the wait is what the family notices).
  const system: Anthropic.Beta.BetaTextBlockParam[] = [{ type: 'text', text: systemPrompt(settings.familyName || 'Kinwall', r.lang, assistantName(env, settings), aboutFamily(env, settings)), cache_control: { type: 'ephemeral' } }];
  const thinking: Anthropic.Beta.BetaThinkingConfigParam | undefined = model === 'claude-sonnet-5-5' ? ({ type: 'between_tools' } as Anthropic.Beta.BetaThinkingConfigParam) : undefined;
  try {
    let text = '';
    for (let step = 0; step < MAX_STEPS; step++) {
      const last = step === MAX_STEPS - 1;
      const params: Anthropic.Beta.MessageCreateParamsNonStreaming = {
        model,
        max_tokens: 1024,
        system,
        ...(thinking ? { thinking } : {}),
        output_config: { effort: 'low' },
        cache_control: { type: 'ephemeral' },
        tools,
        tool_choice: last ? { type: 'none' } : { type: 'auto' },
        messages,
      };
      // Haiku has no server-side fallback; the larger models retry a declined question on a
      // fallback model chosen by Anthropic, so a harmless question doesn't go unanswered.
      const full = model.startsWith('claude-haiku') ? params : { ...params, betas: ['server-side-fallback-2026-07-01'] as Anthropic.Beta.AnthropicBeta[], fallbacks: 'default' as const };
      let res: Anthropic.Beta.BetaMessage;
      if (onText) {
        const stream = client.beta.messages.stream(full);
        stream.on('text', (d) => onText(d));
        res = await stream.finalMessage();
      } else res = await client.beta.messages.create(full);
      if (res.stop_reason === 'refusal') return { answer: t("I can't answer that one. Ask a grown-up!"), ticked, ...opened() };
      text = res.content.map((b) => (b.type === 'text' ? b.text : '')).join(' ');
      const uses = res.content.filter((b) => b.type === 'tool_use');
      if (res.stop_reason !== 'tool_use' || !uses.length) break;
      onText?.(' ');
      messages.push({ role: 'assistant', content: res.content });
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const u of uses) {
        const out = await turn.run(u.name, u.input);
        results.push({ type: 'tool_result', tool_use_id: u.id, content: out, ...(out.startsWith('Error') ? { is_error: true } : {}) });
      }
      messages.push({ role: 'user', content: results });
      await turn.flushLog();
    }
    const answer = spokenText(text);
    return { answer: answer || t("Sorry, I didn't get that. Can you say it again?"), ticked, ...opened() };
  } catch (err) {
    // Never log the question or the answer: only what kind of failure it was.
    if (err instanceof Anthropic.AuthenticationError) {
      console.error('assistant: Anthropic rejected the API key');
      return { error: t("The voice assistant's key isn't working. Ask a grown-up to check it."), status: 502 };
    }
    if (err instanceof Anthropic.RateLimitError) {
      console.error('assistant: Anthropic rate limit');
      return { error: t('Lots of questions right now. Try again in a minute.'), status: 429 };
    }
    if (err instanceof Anthropic.APIConnectionError) {
      console.error('assistant: could not reach Anthropic');
      return { error: t("I can't reach the internet right now. Try again soon."), status: 502 };
    }
    if (err instanceof Anthropic.BadRequestError && /credit/i.test(err.message)) {
      console.error('assistant: the Anthropic account is out of credits');
      return { error: t('The voice assistant has run out of credits. Ask a grown-up to top it up.'), status: 502 };
    }
    if (err instanceof Anthropic.APIError) {
      console.error(`assistant: Anthropic answered ${err.status}`);
      return { error: t('Something went wrong. Try again soon.'), status: 502 };
    }
    throw err;
  }
}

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
      summary: 'Whether the voice assistant is on (the host set an Anthropic or OpenAI API key) and how many questions are left today.',
      security: [{ Bearer: [] }],
      responses: { 200: { description: 'ok', content: { 'application/json': { schema: AssistantStatusSchema } } } },
    }),
    async (c) => {
      const settings = await readSettings(c.env.DB);
      const who = { ask: !!c.env.ANTHROPIC_API_KEY, name: assistantName(c.env, settings), wakeWords: wakeWords(c.env, settings), hostAbout: !!c.env.ASSISTANT_ABOUT_FAMILY?.trim(), voice: !!c.env.OPENAI_API_KEY, speech: !!c.env.OPENAI_API_KEY, fireplace: c.env.ASSISTANT_FIREPLACE_URL?.trim() || DEFAULT_FIREPLACE };
      // On with either key: the calls run on OpenAI, so a missing or spent Anthropic key mustn't hide the panda.
      if (!c.env.ANTHROPIC_API_KEY && !c.env.OPENAI_API_KEY) return c.json({ enabled: false, left: 0, ...who }, 200);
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
      const begun = await beginQuestion(c.env, await requestLang(c), c.req.header('Authorization') ?? '', c.req.valid('json'), call);
      if ('error' in begun) return c.json({ error: begun.error }, begun.status);
      const res = await answerQuestion(begun);
      return 'error' in res ? c.json({ error: res.error }, res.status) : c.json(res, 200);
    },
  );

  routes.openapi(
    createRoute({
      method: 'post',
      path: '/api/assistant/stream',
      tags: ['Assistant'],
      summary: "Ask the voice assistant a question and get the answer as it is written, so the screen can start reading the first sentence aloud straight away. Newline-delimited JSON: {\"text\": \"…\"} pieces of the answer, then one {\"answer\", \"ticked\", \"open\", \"timer\"} line (as POST /api/assistant) or one {\"error\"} line. Same rules and caps as POST /api/assistant.",
      security: [{ Bearer: [] }],
      request: { body: { content: { 'application/json': { schema: AssistantAskSchema } }, required: true } },
      responses: {
        200: { description: 'ok', content: { 'application/x-ndjson': { schema: z.string() } } },
        429: { description: "today's or this minute's questions are used up", content: { 'application/json': { schema: ErrorSchema } } },
        503: { description: 'the assistant is off (no API key)', content: { 'application/json': { schema: ErrorSchema } } },
      },
    }),
    async (c) => {
      const begun = await beginQuestion(c.env, await requestLang(c), c.req.header('Authorization') ?? '', c.req.valid('json'), call);
      if ('error' in begun) return c.json({ error: begun.error }, begun.status as 429 | 503);
      const enc = new TextEncoder();
      const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
      const writer = writable.getWriter();
      const send = (line: unknown) => writer.write(enc.encode(JSON.stringify(line) + '\n')).catch(() => {});
      const work = (async () => {
        try {
          const res = await answerQuestion(begun, (text) => void send({ text }));
          await send(res);
        } catch {
          console.error('assistant: the streamed answer failed');
          await send({ error: begun.t('Something went wrong. Try again soon.') });
        } finally {
          await writer.close().catch(() => {});
        }
      })();
      try { c.executionCtx.waitUntil(work); } catch { /* no execution context outside Workers (tests, Node): the stream keeps it going */ }
      return new Response(readable, { status: 200, headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' } }) as never;
    },
  );

  routes.openapi(
    createRoute({
      method: 'post',
      path: '/api/assistant/voice',
      tags: ['Assistant'],
      summary: "Start a talking-mode call: a live voice conversation through OpenAI's realtime voice, as the same assistant (personality, the family's week, the same tools and rules). Kinwall passes the browser's WebRTC offer to OpenAI with the instructions, so the key stays on the server. Each call counts as a question and lasts at most ASSISTANT_CALL_MINUTES (five unless set); ASSISTANT_VOICE_MINUTES caps the day.",
      security: [{ Bearer: [] }],
      request: { body: { content: { 'application/json': { schema: VoiceCallSchema } }, required: true } },
      responses: {
        200: { description: 'ok', content: { 'application/json': { schema: VoiceAnswerSchema } } },
        429: { description: "today's talking minutes or questions are used up", content: { 'application/json': { schema: ErrorSchema } } },
        502: { description: 'OpenAI could not be reached or refused', content: { 'application/json': { schema: ErrorSchema } } },
        503: { description: 'talking mode is off (no OpenAI key)', content: { 'application/json': { schema: ErrorSchema } } },
      },
    }),
    async (c) => {
      const lang = await requestLang(c);
      const { t } = words(lang);
      const env = c.env;
      if (!env.OPENAI_API_KEY) return c.json({ error: t('Talking mode is off.') }, 503);
      const db = env.DB;
      const now = new Date();
      // How long a call takes to start on the server, split in two (numbers only, never what was said):
      // getting the family's week ready, and OpenAI setting up the call.
      const began = Date.now();
      let readyAt = began;
      const timing = (used: 'live' | 'realtime') => console.info(`assistant voice timing: ready ${readyAt - began} ms, OpenAI ${Date.now() - readyAt} ms (${used})`);
      const settings = await readSettings(db);
      const today = todayInTz(settings.timezone ?? hostTimezone(), now);
      const { sdp, hearing, voice, engine, first, speaker, song, earlier } = c.req.valid('json');
      // A surprise song (routes/surprise.ts): the call opens by asking which song, and plays it.
      const offer = song ? '\n\n' + songOffer(song) : '';
      const callName = assistantName(env, settings);
      // Everything the call needs is looked up at once rather than in turn: the family hears every
      // step as a slower start. Counted in minutes: one when a call starts, the rest when the browser
      // says how long it lasted.
      const [talkOk, dayOk, turn, voiceId] = await Promise.all([
        checkRate(db, `assistant-voice:${today}`, voiceMinutes(env), 24 * 60 * 60 * 1000),
        checkRate(db, `assistant-day:${today}`, dailyLimit(env), 24 * 60 * 60 * 1000),
        prepareTurn(call, env, c.req.header('Authorization') ?? '', lang, settings, now),
        engine === 'live' ? liveVoice(env, lang, callName).catch(() => null) : Promise.resolve(null),
      ]);
      readyAt = Date.now();
      // What it remembers from earlier talks, and the one that ended moments ago.
      const remembered = [turn.remembered, earlierPrompt(earlier, callName)].filter(Boolean).join('\n\n');
      if (!talkOk || !dayOk) {
        // Only the one that wasn't used up is given back.
        if (talkOk) await refundRate(db, `assistant-voice:${today}`).catch(() => {});
        if (dayOk) await refundRate(db, `assistant-day:${today}`).catch(() => {});
        return c.json({ error: !talkOk ? t("That's all the talking for today. Try again tomorrow!") : t("That's all the questions for today. Try again tomorrow!") }, 429);
      }
      const refund = () => Promise.all([refundRate(db, `assistant-voice:${today}`), refundRate(db, `assistant-day:${today}`)]).catch(() => {});
      const session = {
        type: 'realtime',
        model: env.ASSISTANT_VOICE_MODEL || DEFAULT_VOICE_MODEL,
        instructions: `${dayNote(now, settings.timezone ?? hostTimezone())}\n\n${voiceNotes(lang).trim()}\n\n${systemPrompt(settings.familyName || 'Kinwall', lang, callName, aboutFamily(env, settings))}\n\n<family_information>\n${turn.talkContext}\n</family_information>${remembered ? '\n\n' + remembered : ''}${speaker ? '\n\n' + speakerNote(speaker) : ''}${offer}`,
        tools: turn.tools.map((x) => ({ type: 'function', name: x.name, description: x.description ?? '', parameters: x.input_schema })),
        tool_choice: 'auto',
        max_output_tokens: 1024,
        audio: {
          input: {
            transcription: { model: 'gpt-4o-mini-transcribe', language: lang },
            // Background voices and its own echo shouldn't count as someone talking: the room's noise
            // is filtered first, and speech must be louder the nearer the screen wants people to be.
            noise_reduction: { type: 'far_field' },
            turn_detection: { type: 'server_vad', threshold: HEARING_THRESHOLD[hearing], prefix_padding_ms: 300, silence_duration_ms: 700, create_response: true, interrupt_response: true },
          },
          output: { voice: voice ?? (env.ASSISTANT_SPEECH_VOICE || DEFAULT_SPEECH_VOICE) },
        },
      };
      if (engine === 'live') {
        // GPT-Live in the family's own voice; when it can't start, the realtime call below takes over.
        try {
          if (!voiceId) await writeLog(env.DB, null, [{ action: 'voice', detail: liveNoVoice() }]);
          // Its own, shorter instructions: who it is and the family's week, without the rules for tools
          // it doesn't have (those go to the helper model that has them).
          // In a Swedish family the voice's own instructions are in Swedish (assistant-live-sv.ts):
          // OpenAI's guide says to write them in the language it speaks.
          const swedish = liveInSwedish(env, lang);
          const tz = settings.timezone ?? hostTimezone();
          const family = settings.familyName || 'Kinwall';
          const facts = `<family_information>\n${turn.talkContext}\n</family_information>${remembered ? '\n\n' + remembered : ''}`;
          const live = liveSession({
            env,
            instructions: swedish
              ? `${dayNoteSv(now, tz)}\n\n${VOICE_NOTES_SV}\n\n${livePromptSv(family, callName, aboutFamily(env, settings, 'sv'))}\n\n${FAMILY_INFO_SV}\n${facts}${speaker ? '\n\n' + speakerNote(speaker, 'sv') : ''}${song ? '\n\n' + songOfferSv(song) : ''}`
              : `${dayNote(now, tz)}\n\n${voiceNotes(lang, true).trim()}\n\n${livePrompt(family, lang, callName, aboutFamily(env, settings))}\n\n${facts}${speaker ? '\n\n' + speakerNote(speaker) : ''}${offer}`,
            delegation: swedish ? LIVE_DELEGATION_SV : undefined,
            backend: liveBackend(systemPrompt(settings.familyName || 'Kinwall', lang, callName, aboutFamily(env, settings)), turn.context),
            tools: turn.tools,
            voice: voiceId,
            voicePrompt: liveVoicePrompt(lang, callName),
            first,
            opening: swedish ? (song ? songOfferSv(song) : LISTEN_NOTE_SV) : song ? songOffer(song) : LISTEN_NOTE,
          });
          const res = await fetch('https://api.openai.com/v1/live/sessions', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + env.OPENAI_API_KEY, 'Content-Type': 'application/json' },
            body: JSON.stringify({ session: live, transport: { type: 'webrtc', sdp } }),
            signal: AbortSignal.timeout(20_000),
          });
          if (res.ok) {
            const answer = (await res.json()) as { transport?: { sdp?: string } };
            if (answer.transport?.sdp) timing('live');
            if (answer.transport?.sdp) return c.json({ sdp: answer.transport.sdp, maxSeconds: callSeconds(c.env), engine: 'live' as const }, 200);
          }
          const reason = await res.json().then((j: any) => String(j?.error?.message ?? '').slice(0, 300)).catch(() => '');
          console.error('assistant live: OpenAI answered ' + res.status + (reason ? ': ' + reason : '') + '; using realtime');
          await writeLog(env.DB, null, [{ action: 'voice', detail: liveFailed(res.status, reason) }]);
        } catch (err) {
          console.error('assistant live: ' + String(err).slice(0, 200) + '; using realtime');
          await writeLog(env.DB, null, [{ action: 'voice', detail: liveFailed(0, String(err).slice(0, 200)) }]);
        }
      }
      // A newer model the account can't use yet: try the plain realtime mini once.
      const models = [...new Set([session.model, FALLBACK_VOICE_MODEL])];
      try {
        let res: Response | null = null;
        for (const model of models) {
          const form = new FormData();
          form.set('sdp', sdp); // plain fields: as a Blob it arrives as a file, and OpenAI says "sdp" is missing
          form.set('session', JSON.stringify({ ...session, model }));
          res = await fetch('https://api.openai.com/v1/realtime/calls', { method: 'POST', headers: { Authorization: 'Bearer ' + env.OPENAI_API_KEY, Accept: 'application/sdp' }, body: form, signal: AbortSignal.timeout(20_000) });
          if (res.ok) timing('realtime');
          if (res.ok) return c.json({ sdp: await res.text(), maxSeconds: callSeconds(c.env), engine: 'realtime' as const }, 200);
          if (![400, 403, 404].includes(res.status)) break;
        }
        // The call never started: it doesn't count against today's talking or questions.
        await refund();
        // OpenAI's own reason (never the instructions or the family's data, which it doesn't echo).
        const reason = await res!.json().then((j: any) => String(j?.error?.message ?? '').slice(0, 300)).catch(() => '');
        console.error(`assistant voice: OpenAI answered ${res!.status}${reason ? `: ${reason}` : ''}`);
        if (res!.status === 401) return c.json({ error: t("The voice assistant's key isn't working. Ask a grown-up to check it.") }, 502);
        if (res!.status === 429) return c.json({ error: t('Lots of questions right now. Try again in a minute.') }, 429);
        return c.json({ error: reason ? t("{name} couldn't start. OpenAI said: {reason}", { name: callName, reason }) : t('Something went wrong. Try again soon.') }, 502);
      } catch {
        await refund();
        console.error('assistant voice: could not reach OpenAI');
        return c.json({ error: t("I can't reach the internet right now. Try again soon.") }, 502);
      }
    },
  );

  routes.openapi(
    createRoute({
      method: 'post',
      path: '/api/assistant/voice/tool',
      tags: ['Assistant'],
      summary: "Do what the assistant asked for during a talking-mode call (tick a chore, add to a list, play music…), as the asking device, with the same rules and log as a question. The browser passes the model's tool calls here.",
      security: [{ Bearer: [] }],
      request: { body: { content: { 'application/json': { schema: VoiceToolSchema } }, required: true } },
      responses: {
        200: { description: 'ok', content: { 'application/json': { schema: VoiceToolResultSchema } } },
        429: { description: 'too many at once', content: { 'application/json': { schema: ErrorSchema } } },
        503: { description: 'talking mode is off (no OpenAI key)', content: { 'application/json': { schema: ErrorSchema } } },
      },
    }),
    async (c) => {
      const lang = await requestLang(c);
      const { t } = words(lang);
      const env = c.env;
      if (!env.OPENAI_API_KEY) return c.json({ error: t('Talking mode is off.') }, 503);
      if (!(await checkRate(env.DB, 'assistant-voice-tool', 30, 60_000))) return c.json({ error: t('Lots of questions right now. Try again in a minute.') }, 429);
      const { name, input } = c.req.valid('json');
      const settings = await readSettings(env.DB);
      const turn = await prepareTurn(call, env, c.req.header('Authorization') ?? '', lang, settings, new Date(), name);
      const output = turn.tools.some((x) => x.name === name) ? await turn.run(name, input) : 'Error: unknown tool.';
      await turn.flushLog();
      const home = turn.home();
      const cast = turn.cast();
      const open = turn.open();
      const timer = turn.timer();
      const explain = turn.explain();
      return c.json({ output, ticked: turn.ticked, ...(home ? { home } : {}), ...(cast ? { cast } : {}), ...(open ? { open } : {}), ...(timer ? { timer } : {}), ...(explain ? { explain } : {}) }, 200);
    },
  );
  routes.openapi(
    createRoute({
      method: 'post',
      path: '/api/assistant/voice/task',
      tags: ['Assistant'],
      summary: "Do a task the GPT-Live voice said it would do but never handed over: the screen notices and sends what was asked here, and the same helper model does it with the assistant's tools, rules and log. Counts as a question. With early, the screen sends a request for the home's lights, music or TV as the call starts, so it's done while the call still connects.",
      security: [{ Bearer: [] }],
      request: { body: { content: { 'application/json': { schema: VoiceTaskSchema } }, required: true } },
      responses: {
        200: { description: 'ok', content: { 'application/json': { schema: VoiceTaskResultSchema } } },
        429: { description: 'too many at once, or the day\'s questions are used up', content: { 'application/json': { schema: ErrorSchema } } },
        503: { description: 'talking mode is off (no OpenAI key)', content: { 'application/json': { schema: ErrorSchema } } },
      },
    }),
    async (c) => {
      const lang = await requestLang(c);
      const { t } = words(lang);
      const env = c.env;
      if (!env.OPENAI_API_KEY) return c.json({ error: t('Talking mode is off.') }, 503);
      const settings = await readSettings(env.DB);
      const now = new Date();
      const today = todayInTz(settings.timezone ?? hostTimezone(), now);
      if (!(await checkRate(env.DB, 'assistant-voice-tool', 30, 60_000))) return c.json({ error: t('Lots of questions right now. Try again in a minute.') }, 429);
      if (!(await checkRate(env.DB, `assistant-day:${today}`, dailyLimit(env), 24 * 60 * 60 * 1000))) return c.json({ error: t("That's all the questions for today. Try again tomorrow!") }, 429);
      const { request, early } = c.req.valid('json');
      const turn = await prepareTurn(call, env, c.req.header('Authorization') ?? '', lang, settings, now);
      const name = assistantName(env, settings);
      const tools = early ? turn.tools.filter((x) => EARLY_TOOLS.has(x.name)) : turn.tools;
      // Early with no lights, music or TV to reach: nothing for the helper model to do.
      const r = early && !tools.length ? { done: [], text: '' } : await runMissedTask({
        env,
        instructions: liveBackend(systemPrompt(settings.familyName || 'Kinwall', lang, name, aboutFamily(env, settings)), turn.context),
        tools,
        request,
        run: (tool, input) => turn.run(tool, input),
        early,
      });
      await turn.flushLog();
      // Never what was said: only that the screen stepped in, and what ran. Sent early and nothing
      // to do: the call itself handles it, so it's no extra question.
      if (early && !r.done.length) await refundRate(env.DB, `assistant-day:${today}`).catch(() => {});
      else await writeLog(env.DB, null, [{ action: 'voice', detail: early && !r.failed ? earlyTaskLog(r) : missedTaskLog(r) }]);
      const home = turn.home();
      const cast = turn.cast();
      const open = turn.open();
      const timer = turn.timer();
      const explain = turn.explain();
      return c.json({ output: missedTaskOutput(r), done: r.done.map((d) => d.name), ticked: turn.ticked, ...(home ? { home } : {}), ...(cast ? { cast } : {}), ...(open ? { open } : {}), ...(timer ? { timer } : {}), ...(explain ? { explain } : {}) }, 200);
    },
  );
  routes.openapi(
    createRoute({
      method: 'get',
      path: '/api/assistant/memory',
      tags: ['Assistant'],
      summary: "What the voice assistant remembers: lasting facts about the family and the people around them first, then the short notes it took when a talk ended; newest first. Grown-ups' devices only; never connected apps.",
      security: [{ Bearer: [] }],
      responses: { 200: { description: 'ok', content: { 'application/json': { schema: z.array(MemoryNoteSchema) } } } },
    }),
    async (c) => {
      const settings = await readSettings(c.env.DB);
      return c.json(await memories(c.env.DB, todayInTz(settings.timezone ?? hostTimezone(), new Date())), 200);
    },
  );
  routes.openapi(
    createRoute({
      method: 'post',
      path: '/api/assistant/memory',
      tags: ['Assistant'],
      summary: "Tell the voice assistant a lasting fact (who the neighbors are, what grandma is called). Nothing said in a talk changes it. Grown-ups' devices only; never connected apps.",
      security: [{ Bearer: [] }],
      request: { body: { content: { 'application/json': { schema: z.object({ note: z.string().trim().min(3).max(200) }).openapi('AssistantFact') } }, required: true } },
      responses: {
        201: { description: 'saved', content: { 'application/json': { schema: MemoryNoteSchema } } },
        409: { description: 'it knows that already, or its memory is full', content: { 'application/json': { schema: ErrorSchema } } },
      },
    }),
    async (c) => {
      const { t } = words(await requestLang(c));
      const settings = await readSettings(c.env.DB);
      const today = todayInTz(settings.timezone ?? hostTimezone(), new Date());
      const saved = await addFact(c.env.DB, { note: c.req.valid('json').note, about: null, typed: true }, today);
      if (saved === 'known') return c.json({ error: t('{name} knows that already.', { name: assistantName(c.env, settings) }) }, 409);
      if (saved === 'full') return c.json({ error: t("{name}'s memory is full. Take away something old first.", { name: assistantName(c.env, settings) }) }, 409);
      return c.json(saved, 201);
    },
  );
  routes.openapi(
    createRoute({
      method: 'delete',
      path: '/api/assistant/memory/{id}',
      tags: ['Assistant'],
      summary: 'Make the voice assistant forget one note.',
      security: [{ Bearer: [] }],
      request: { params: z.object({ id: z.string().max(80) }) },
      responses: { 200: { description: 'ok', content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } } } },
    }),
    async (c) => {
      await c.env.DB.prepare('DELETE FROM assistant_memory WHERE id = ?').bind(c.req.valid('param').id).run();
      return c.json({ ok: true }, 200);
    },
  );
  routes.openapi(
    createRoute({
      method: 'delete',
      path: '/api/assistant/memory',
      tags: ['Assistant'],
      summary: 'Make the voice assistant forget everything it remembers from earlier talks.',
      security: [{ Bearer: [] }],
      responses: { 200: { description: 'ok', content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } } } },
    }),
    async (c) => {
      await c.env.DB.prepare('DELETE FROM assistant_memory').run();
      return c.json({ ok: true }, 200);
    },
  );
  routes.openapi(
    createRoute({
      method: 'post',
      path: '/api/assistant/voice/end',
      tags: ['Assistant'],
      summary: "Say how long a talking-mode call lasted, so the day's talking minutes count the time actually used (a call counts one minute when it starts).",
      security: [{ Bearer: [] }],
      request: { body: { content: { 'application/json': { schema: VoiceEndSchema } }, required: true } },
      responses: { 200: { description: 'ok', content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } } } },
    }),
    async (c) => {
      const { seconds, talk, speaker } = c.req.valid('json');
      const settings = await readSettings(c.env.DB);
      const today = todayInTz(settings.timezone ?? hostTimezone(), new Date());
      // The first minute was counted at the start; a call lasts ASSISTANT_CALL_MINUTES at most.
      const longest = callSeconds(c.env);
      const more = Math.min(Math.ceil(Math.min(seconds, longest) / 60), longest / 60) - 1;
      await addRate(c.env.DB, `assistant-voice:${today}`, more);
      // What's worth remembering from it, noted after the answer (the screen doesn't wait).
      if (talk?.length && memoryOn(c.env) && c.env.OPENAI_API_KEY) {
        const env = c.env;
        const lang = await requestLang(c);
        const noting = (async () => {
          const { results } = await env.DB.prepare('SELECT name FROM members ORDER BY sort, created_at').all<{ name: string }>();
          return rememberTalk(env, { talk, speaker: speaker ?? null, lang, today, assistant: assistantName(env, settings), names: results.map((m) => m.name), friends: friendsOf(settings) });
        })();
        let ctx: WaitCtx | undefined;
        try { ctx = c.executionCtx; } catch { /* Node: no ExecutionContext */ }
        waitUntil(ctx, noting);
      }
      return c.json({ ok: true }, 200);
    },
  );
  routes.openapi(
    createRoute({
      method: 'post',
      path: '/api/assistant/voice/home',
      tags: ['Assistant'],
      summary: "Add to the assistant's log how music or a TV video went on the home network, after a screen played it through the helper on its own computer.",
      security: [{ Bearer: [] }],
      request: { body: { content: { 'application/json': { schema: VoiceHomeSchema } }, required: true } },
      responses: { 200: { description: 'ok', content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } } } },
    }),
    async (c) => {
      const { detail } = c.req.valid('json');
      const me = await call(c.env, c.req.header('Authorization') ?? '', 'en', 'GET', '/api/me').catch(() => null);
      const device = me?.status === 200 && typeof me.json?.keyName === 'string' ? (me.json.keyName as string) : null;
      await writeLog(c.env.DB, device, [{ action: 'home', detail }]);
      return c.json({ ok: true }, 200);
    },
  );
  routes.openapi(
    createRoute({
      method: 'post',
      path: '/api/assistant/wake-report',
      tags: ['Assistant'],
      summary: "A wall screen's hourly count of how its wake word went, for the assistant's log: how often it woke, heard the name too unclearly or heard a greeting without the name, how much of the time it was really listening, and how long a call took to answer. Counts only, never what was said.",
      security: [{ Bearer: [] }],
      request: { body: { content: { 'application/json': { schema: WakeReportSchema } }, required: true } },
      responses: { 200: { description: 'ok', content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } } } },
    }),
    async (c) => {
      const report = c.req.valid('json');
      const detail = wakeReportLine(report);
      if (detail) {
        const me = await call(c.env, c.req.header('Authorization') ?? '', 'en', 'GET', '/api/me').catch(() => null);
        const device = me?.status === 200 && typeof me.json?.keyName === 'string' ? (me.json.keyName as string) : null;
        await writeLog(c.env.DB, device, [{ action: 'wake', detail }]);
      }
      return c.json({ ok: true }, 200);
    },
  );
  routes.openapi(
    createRoute({
      method: 'post',
      path: '/api/assistant/trace',
      tags: ['Assistant'],
      summary: "Save one talk with the assistant, words and times, to find faults: sent only by a screen where a grown-up turned that on. The sound around the wake word, if sent, is written down by OpenAI to compare and not stored. Kept for 14 days.",
      security: [{ Bearer: [] }],
      request: { body: { content: { 'application/json': { schema: TraceSchema } }, required: true } },
      responses: {
        200: { description: 'ok', content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } } },
        429: { description: 'too many at once', content: { 'application/json': { schema: ErrorSchema } } },
      },
    }),
    async (c) => {
      const lang = await requestLang(c);
      if (!(await checkRate(c.env.DB, 'assistant-trace', 20, 60_000))) return c.json({ error: words(lang).t('Lots of questions right now. Try again in a minute.') }, 429);
      const me = await call(c.env, c.req.header('Authorization') ?? '', 'en', 'GET', '/api/me').catch(() => null);
      const device = me?.status === 200 && typeof me.json?.keyName === 'string' ? (me.json.keyName as string) : null;
      await saveTrace(c.env, device, c.req.valid('json'), lang, new Date());
      return c.json({ ok: true }, 200);
    },
  );
  routes.openapi(
    createRoute({
      method: 'post',
      path: '/api/assistant/speech',
      tags: ['Assistant'],
      summary: "Read a line aloud in the assistant's own voice: the family's GPT-Live voice from its calls once a call has made it (a short GPT-Live session reads the line word for word; WAV, X-Voice: live), else OpenAI text-to-speech (gpt-4o-mini-tts, ASSISTANT_SPEECH_VOICE, default cedar; MP3, X-Voice: tts). The text isn't stored; a line marked `again` keeps its sound in the call voice, under a hash of its words (the least recently played go past 500).",
      security: [{ Bearer: [] }],
      request: { body: { content: { 'application/json': { schema: SpeechSchema } }, required: true } },
      responses: {
        200: { description: 'WAV audio in the call voice, or MP3 from text-to-speech', content: { 'audio/wav': { schema: z.string().openapi({ format: 'binary' }) }, 'audio/mpeg': { schema: z.string().openapi({ format: 'binary' }) } } },
        429: { description: 'too many at once', content: { 'application/json': { schema: ErrorSchema } } },
        502: { description: 'OpenAI could not be reached or refused', content: { 'application/json': { schema: ErrorSchema } } },
        503: { description: 'no OpenAI key', content: { 'application/json': { schema: ErrorSchema } } },
      },
    }),
    async (c) => {
      const lang = await requestLang(c);
      const { t } = words(lang);
      const env = c.env;
      if (!env.OPENAI_API_KEY) return c.json({ error: t('The voice assistant is off.') }, 503);
      const { text, again } = c.req.valid('json');
      // The same voice as in a call (the family's own GPT-Live voice), once a call has made it.
      const own = await env.DB.prepare("SELECT value FROM settings WHERE key = 'assistantName'").first<{ value: string }>();
      const name = assistantName(env, { assistantName: own?.value });
      const voice = await savedLiveVoice(env, lang, name);
      const wavOf = (wav: Uint8Array) => c.body(wav.slice().buffer as ArrayBuffer, 200, { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store', 'X-Voice': 'live' });
      // A line that comes back and was made before: at once, and it costs nothing, so no rate limit.
      const key = voice && again ? await lineKey(voice, lang, text) : null;
      const kept = key ? await spokenLine(env.DB, key, new Date()).catch(() => null) : null;
      if (kept) return wavOf(kept);
      if (!(await checkRate(env.DB, 'assistant-speech', 30, 60_000))) return c.json({ error: t('Lots of questions right now. Try again in a minute.') }, 429);
      if (voice) {
        const line = await liveLine(env, voice, liveVoicePrompt(lang, name), text).catch(() => null);
        if (line) {
          if (key) await keepSpokenLine(env.DB, key, line.wav, new Date()).catch((err) => console.error('assistant speech: could not keep the line', err instanceof Error ? err.name : 'error'));
          return wavOf(line.wav);
        }
        console.error('assistant speech: the call voice did not read the line; text-to-speech reads it');
      }
      try {
        const res = await fetch('https://api.openai.com/v1/audio/speech', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + env.OPENAI_API_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: 'gpt-4o-mini-tts', voice: env.ASSISTANT_SPEECH_VOICE || DEFAULT_SPEECH_VOICE, input: text, instructions: speechStyle(lang), response_format: 'mp3' }),
          signal: AbortSignal.timeout(20_000),
        });
        if (!res.ok) {
          console.error(`assistant speech: OpenAI answered ${res.status}`);
          return c.json({ error: t('Something went wrong. Try again soon.') }, 502);
        }
        return c.body(await res.arrayBuffer(), 200, { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store', 'X-Voice': 'tts' });
      } catch {
        console.error('assistant speech: could not reach OpenAI');
        return c.json({ error: t("I can't reach the internet right now. Try again soon.") }, 502);
      }
    },
  );
  return routes;
}
