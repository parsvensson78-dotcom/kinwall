// GPT-Live for the assistant's live call (routes/assistant.ts, POST /api/assistant/voice with
// engine 'live'): OpenAI's newer voice model, which can speak in a voice made from a description.
// The family's voice is made once and kept in settings (or pinned with ASSISTANT_LIVE_VOICE_ID). The Live model talks;
// anything that needs doing goes to a Responses model with the assistant's tools, whose function
// calls the browser runs through POST /api/assistant/voice/tool like in the realtime call.
// Model-facing text here is English.
import type Anthropic from '@anthropic-ai/sdk';
import type { Env } from './env.ts';
import type { Lang } from './i18n.ts';

export const DEFAULT_LIVE_MODEL = 'gpt-live-1.1';
export const DEFAULT_LIVE_BACKEND = 'gpt-5.4-mini';
const VOICE_KEY = 'assistant_live_voice';
/** A built-in Live voice for when the family's own voice can't be made: a man's voice. */
export const LIVE_FALLBACK_VOICE = 'meridian';

const LANG_VOICE: Partial<Record<Lang, string>> = {
  sv: 'A warm, friendly grandfather in his late sixties, a native speaker of Swedish born and raised in Sweden. He speaks standard Swedish (rikssvenska) with natural Swedish sentence melody and pronunciation, never an English or American accent. Mid-low pitch, relaxed and kind, a smile in the voice, an everyday conversational pace: lively, never slow or over-articulated.',
};
const SAMPLE: Partial<Record<Lang, string>> = {
  sv: [
    'Hej på dig! Vad kan jag hjälpa till med? Idag blir det tacos till middag. Ska jag sätta på lite musik i köket?',
    'Okej, jag drar igång lite skön musik. Bussen går om sju minuter, så det är dags att ta på sig jackan och skorna.',
    'I morgon är det lördag, och då blir det pannkakor till frukost. Vet du vad, det där var en riktigt klurig fråga.',
    'Låt mig tänka lite. Jo, en elefant kan faktiskt inte hoppa, men den kan simma väldigt bra. Ha en fin dag nu!',
  ].join(' '),
};

/** How the family's voice is described (also repeated in the Live instructions, as OpenAI advises). */
export const liveVoicePrompt = (lang: Lang, name: string) =>
  (LANG_VOICE[lang] ?? `A warm, friendly grandfather in his late sixties, a native speaker of the language he speaks, with a natural accent and an everyday conversational pace.`) + ` His name is ${name}.`;

/** After OpenAI refuses the voice, how long before it's asked again. */
const VOICE_RETRY_MS = 6 * 3_600_000;

/** Why the voice couldn't be made last time, for the assistant's log. */
export let lastVoiceError = '';

// Without the name: a named voice description reads like copying a real person's voice.
const voiceDescription = (lang: Lang, name: string) => liveVoicePrompt(lang, name).replace(/ His name is .*$/, '');

type SavedVoice = { id?: string; prompt?: string; failed?: number; why?: string; older?: string[] };
const readSaved = async (env: Env): Promise<SavedVoice | null> => {
  const row = await env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(VOICE_KEY).first<{ value: string }>();
  try { return row ? (JSON.parse(row.value) as SavedVoice) : null; } catch { return null; }
};

/** ASSISTANT_LIVE_VOICE_ID's voice id, without anything pasted along with it (quotes, a stray word):
 *  OpenAI refuses the whole text, and the call falls back to the older voice. Not a voice id at all:
 *  null, and the saved voice is used. */
export const pinnedVoice = (env: Env): string | null => /\bvoice_[A-Za-z0-9]+/.exec(env.ASSISTANT_LIVE_VOICE_ID ?? '')?.[0] ?? null;

/** The family's Live voice if one is set or a call has made it, without making it (reading a line
 *  aloud, assistant-speech.ts). ASSISTANT_LIVE_VOICE_ID always wins; otherwise the saved voice,
 *  whatever language the request came in and however the description reads now: the family likes the
 *  one it has (12 Dec 2026), and a voice once made is never replaced by a new one. */
export async function savedLiveVoice(env: Env, _lang?: Lang, _name?: string): Promise<string | null> {
  const pinned = pinnedVoice(env);
  if (pinned) return pinned;
  return (await readSaved(env))?.id || null;
}

/** The family's Live voice, made from the description the first time only (see savedLiveVoice). */
export async function liveVoice(env: Env, lang: Lang, name: string): Promise<string | null> {
  const pinned = pinnedVoice(env);
  if (pinned) return pinned;
  const prompt = voiceDescription(lang, name);
  const failed = await readSaved(env);
  if (failed?.id) return failed.id;
  // OpenAI said no to this description lately: don't ask again on every call (it slows each start).
  if (failed?.failed && failed.prompt === prompt && Date.now() - failed.failed < VOICE_RETRY_MS) {
    lastVoiceError = failed.why ?? 'refused earlier';
    return null;
  }
  const res = await fetch('https://api.openai.com/v1/audio/voices', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + env.OPENAI_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'prompt', name: 'Kinwall assistant', prompt, model: 'auto', ...(SAMPLE[lang] ? { script_hint: SAMPLE[lang] } : {}) }),
    signal: AbortSignal.timeout(20_000),
  }).catch(() => null);
  if (!res?.ok) {
    lastVoiceError = res ? res.status + ': ' + (await res.text().catch(() => '')).slice(0, 200) : 'no answer';
    console.error('assistant live: making the voice failed with ' + lastVoiceError);
    await env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .bind(VOICE_KEY, JSON.stringify({ failed: Date.now(), prompt, why: lastVoiceError.slice(0, 120), ...(failed?.older ? { older: failed.older } : {}) }))
      .run();
    return null;
  }
  const id = ((await res.json().catch(() => null)) as { id?: string } | null)?.id;
  if (!id) return null;
  // Only ever written where no voice was saved (a voice is never written over).
  await env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE json_extract(settings.value, \'$.id\') IS NULL')
    .bind(VOICE_KEY, JSON.stringify({ id, prompt }))
    .run();
  return (await readSaved(env))?.id ?? id;
}

/** Woken without a question: only a hello, then wait (no news about the day). */
export const LIVE_GREETING = 'The call just started. Say only a short hello and ask what they want help with, in one short sentence. Nothing about the day, the calendar or the weather. Then wait. If they are already talking, skip the hello: let them finish and answer what they said.';

/** A surprise (routes/surprise.ts): the screen offered a kid their favorite song for the points they just earned. */
export const songOffer = (name: string) =>
  `A surprise for ${name}: they just earned points for their chores, and the screen offered to play their favorite song as a reward. ${name} is the one talking. Start the call by asking ${name}, in one short cheerful sentence, which song they want. When they name one, play it right away, then say one short happy line. If they don't know, suggest a fun one and ask if that's okay. No points for this one.`;

/** First in the Live instructions: when to hand a task over. OpenAI's prompting guide asks for concrete
 *  triggers and the helper's abilities, short and before the rest; the Live model otherwise sometimes
 *  says "I'm turning it on" and hands nothing over. */
export const LIVE_DELEGATION = [
  '# Delegation policy (most important)',
  'You cannot do anything yourself: nothing happens in the home unless you delegate it to the backend.',
  'Backend tools: chores and points, school grades, reward wishes, lists, the calendar, music (Spotify, Sonos), lights (Hue), the TV (the fireplace video "brasan", YouTube), departures, wishes for the app, settings, timers on the screen (start, stop, how long is left), games on the screen (chess, checkers, vändtia, tic-tac-toe), picture explanations of how things work ("Hur funkar det?", made for an age).',
  'Delegate to the backend when: someone asks you to start, stop, play, pause, open, turn on or off, light or put out, change, add, remove, tick off or book something, tells you they did a chore or got a grade, or asks for something your notes do not have.',
  'Do not delegate when: it is chat, a joke, a hello, or a question your notes already answer.',
  'Delegate in the same turn as you say what you will do. Never say you are doing it, or that it is done, without delegating it, and never say it is done before the result says so; then tell them briefly how it went.',
  'Music or the TV: never ask whether you should; delegate it at once, with one short sentence of what you are putting on ("Okej, jag drar igång The Beatles i köket."). Once it plays, say nothing more.',
  '"Brasan" (tänd/släck brasan) is the fireplace video on the TV, never a real fire: delegate it, with no safety warnings.',
].join('\n');

/** The helper model's instructions: the assistant's own, and that it does what the voice hands it. */
export const liveBackend = (prompt: string, context: string) =>
  prompt + '\n\nYou do the tasks the voice assistant hands you, with your tools, and reply in one short sentence saying what happened.\n\n<family_information>\n' + context + '\n</family_information>';

/** The Live session: the Live model talks with `instructions`; tasks go to a Responses model with the tools. */
export function liveSession(opts: {
  env: Env;
  instructions: string;
  backend: string;
  tools: Anthropic.Beta.BetaTool[];
  voice: string | null;
  voicePrompt: string;
  first?: string;
  greeting: string;
}) {
  const { env } = opts;
  return {
    model: env.ASSISTANT_LIVE_MODEL || DEFAULT_LIVE_MODEL,
    instructions: (opts.voice ? `# Voice\n${opts.voicePrompt}\n\n` : '') + LIVE_DELEGATION + '\n\n' + opts.instructions,
    audio: { output: { voice: opts.voice ? { id: opts.voice } : LIVE_FALLBACK_VOICE } },
    delegation: {
      type: 'responses',
      responses: {
        model: env.ASSISTANT_LIVE_BACKEND || DEFAULT_LIVE_BACKEND,
        instructions: opts.backend,
        tools: opts.tools.map((x) => ({ type: 'function', name: x.name, description: x.description ?? '', parameters: x.input_schema, strict: false })),
        parallel_tool_calls: true,
        // No pondering: the family hears every second of it as "Jag tänker" (gpt-5.4-mini allows none).
        reasoning: { effort: 'none' },
        text: { verbosity: 'low' },
      },
    },
    input: [opts.first?.trim()
      ? { type: 'message', role: 'user', content: [{ type: 'input_text', text: opts.first.trim() }] }
      : { type: 'message', role: 'developer', content: [{ type: 'input_text', text: opts.greeting }] }],
  };
}

/** The assistant log's line when GPT-Live didn't start and the call used realtime. */
export const liveFailed = (status: number, why: string) =>
  'GPT-Live did not start (' + (status ? 'OpenAI answered ' + status + (why ? ': ' + why : '') : why) + '); the call used the realtime voice.';

/** The assistant log's line when OpenAI wouldn't make the family's own GPT-Live voice. */
export const liveNoVoice = () => "GPT-Live couldn't make the assistant's own voice (" + lastVoiceError + '), so the call used a stock voice.';

/** Who is probably talking, recognized by voice on the screen (web/src/voiceId.ts). */
export const speakerNote = (name: string) =>
  'The person talking is probably ' + name + ' (recognized by their voice on this screen). Use it when it matters, such as ticking off their chores, without remarking on it. If they ask whether you know who they are, say who you think it is. If they say they are someone else, believe them.';

/** A task the Live model said it would do but never handed over (it happens: the voice agrees and
 *  nothing follows). The screen notices and asks the same helper model directly, which calls the tools
 *  (`run`, with the assistant's rules and log) for up to three rounds. */
export async function runMissedTask(opts: {
  env: Env;
  instructions: string;
  tools: Anthropic.Beta.BetaTool[];
  request: string;
  run: (name: string, input: unknown) => Promise<string>;
  /** Sent as the call starts (EARLY_NOTE): a round whose tools all worked is enough, no sentence after. */
  early?: boolean;
}): Promise<MissedTask> {
  const { env } = opts;
  const tools = opts.tools.map((x) => ({ type: 'function', name: x.name, description: x.description ?? '', parameters: x.input_schema, strict: false }));
  const done: { name: string; output: string; args?: string }[] = [];
  let text = '';
  let previous: string | undefined;
  let input: unknown = [{ role: 'user', content: opts.request }];
  for (let round = 0; round < 3; round++) {
    const res = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.OPENAI_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: env.ASSISTANT_LIVE_BACKEND || DEFAULT_LIVE_BACKEND,
        instructions: opts.instructions + '\n\n' + (opts.early ? EARLY_NOTE : 'The voice assistant told them it would do this, but never handed it to you. Do what they asked now, with your tools. If nothing needs doing, call no tool.'),
        input,
        tools,
        tool_choice: 'auto',
        parallel_tool_calls: true,
        reasoning: { effort: 'none' },
        max_output_tokens: 800,
        ...(previous ? { previous_response_id: previous } : {}),
      }),
      signal: AbortSignal.timeout(20_000),
    }).catch(() => null);
    if (!res?.ok) return { done, text, failed: res ? 'OpenAI answered ' + res.status : 'no answer' };
    const data = (await res.json().catch(() => ({}))) as { id?: string; output?: { type: string; name?: string; call_id?: string; arguments?: string; content?: { type: string; text?: string }[] }[] };
    previous = data.id;
    const out = data.output ?? [];
    const said = out.filter((o) => o.type === 'message').flatMap((o) => o.content ?? []).filter((c) => c.type === 'output_text').map((c) => c.text ?? '').join(' ').trim();
    if (said) text = said;
    const calls = out.filter((o) => o.type === 'function_call' && o.name && o.call_id);
    if (!calls.length || !previous) break;
    const results = [];
    for (const f of calls) {
      let args: unknown = {};
      try { args = JSON.parse(f.arguments || '{}'); } catch { args = {}; }
      const output = opts.tools.some((x) => x.name === f.name) ? await opts.run(f.name!, args) : 'Error: unknown tool.';
      done.push({ name: f.name!, output, args: f.arguments });
      results.push({ type: 'function_call_output', call_id: f.call_id, output });
    }
    input = results;
    // Early: the screen only needs what ran (the voice says how it went), unless it only looked so far.
    if (opts.early && calls.some((f) => !onlyLooks(f.arguments))) break;
  }
  // Early, a look ("status") isn't something done: the call may still need to do it.
  return { done: opts.early ? done.filter((d) => !onlyLooks(d.args)) : done.map(({ name, output }) => ({ name, output })), text };
}

type MissedTask = { done: { name: string; output: string }[]; text: string; failed?: string };

/** A tool call that only looks (Sonos or the lights' status), from its JSON arguments. */
const onlyLooks = (args?: string) => { try { return (JSON.parse(args || '{}') as { action?: unknown }).action === 'status'; } catch { return false; } };

/** The tools the screen may use while a call still connects: the home's lights, music and TV. Doing
 *  them twice changes nothing, and they are what the family waits for most ("släck överallt"). */
export const EARLY_TOOLS = new Set(['lights', 'sonos', 'spotify', 'tv']);

/** The helper model's note for a task sent as the call starts (POST /voice/task with early). */
export const EARLY_NOTE = 'The voice assistant is still connecting. If they asked to turn lights on or off or change them, play, pause or skip music, change the volume, or light or put out the fireplace on the TV, do it now with your tools. For anything else, call no tool and write nothing: the voice assistant will handle it.';

/** The assistant log's line when the screen did it while the call connected. */
export const earlyTaskLog = (r: MissedTask) => 'The screen did it while the call connected: ' + r.done.map((d) => d.name).join(', ') + '.';

/** The assistant log's line for a task the screen did: only that it stepped in and what ran. */
export const missedTaskLog = (r: MissedTask) =>
  r.failed
    ? "The voice didn't hand a task over, and the helper model couldn't do it (" + r.failed + ').'
    : "The voice didn't hand a task over; the screen did it" + (r.done.length ? ': ' + r.done.map((d) => d.name).join(', ') : ' (nothing needed doing)') + '.';

/** How the task went, for the voice model to pass on. */
export const missedTaskOutput = (r: MissedTask) =>
  r.failed ? 'Error: that did not work.' : r.done.map((d) => d.output).join(' ') || r.text || 'Nothing needed doing.';
