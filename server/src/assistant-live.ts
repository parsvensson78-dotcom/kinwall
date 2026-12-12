// GPT-Live for the assistant's live call (routes/assistant.ts, POST /api/assistant/voice with
// engine 'live'): OpenAI's newer voice model, which can speak in a voice made from a description.
// The family's voice ("a Swedish grandpa") is made once and kept in settings. The Live model talks;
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

/** The family's Live voice: made once from the description, then reused. null: it couldn't be made. */
/** After OpenAI refuses the voice, how long before it's asked again. */
const VOICE_RETRY_MS = 6 * 3_600_000;

/** Why the voice couldn't be made last time, for the assistant's log. */
export let lastVoiceError = '';

export async function liveVoice(env: Env, lang: Lang, name: string): Promise<string | null> {
  // Without the name: a named voice description reads like copying a real person's voice.
  const prompt = liveVoicePrompt(lang, name).replace(/ His name is .*$/, '');
  const row = await env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(VOICE_KEY).first<{ value: string }>();
  try {
    const saved = row ? (JSON.parse(row.value) as { id?: string; prompt?: string }) : null;
    if (saved?.id && saved.prompt === prompt) return saved.id;
  } catch { /* made again below */ }
  // OpenAI said no to this description lately: don't ask again on every call (it slows each start).
  const failed = (() => { try { return row ? (JSON.parse(row.value) as { failed?: number; prompt?: string; why?: string }) : null } catch { return null } })();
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
      .bind(VOICE_KEY, JSON.stringify({ failed: Date.now(), prompt, why: lastVoiceError.slice(0, 120) }))
      .run();
    return null;
  }
  const id = ((await res.json().catch(() => null)) as { id?: string } | null)?.id;
  if (!id) return null;
  await env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .bind(VOICE_KEY, JSON.stringify({ id, prompt }))
    .run();
  return id;
}

/** Woken without a question: only a hello, then wait (no news about the day). */
export const LIVE_GREETING = 'The call just started. Say only a short hello and ask what they want help with, in one short sentence. Nothing about the day, the calendar or the weather. Then wait.';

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
    instructions: (opts.voice ? `# Voice\n${opts.voicePrompt}\n\n` : '') + opts.instructions +
      '\n\n# Doing things\nWhen something needs doing or looking up with a tool (chores, lists, the calendar, music, lights, grades, wishes, departures, settings), delegate it, then tell them briefly how it went. Never say something is done before the result says so. Music or the TV: don\'t ask first, and ALWAYS delegate it (saying it does nothing by itself); say one short sentence of what you are putting on as you delegate it ("Okej, jag drar igång The Beatles i köket."), and once it plays say nothing more. "Brasan" (tänd/släck brasan) is the fireplace video on the TV, never a real fire: delegate it, with no safety warnings.',
    audio: { output: { voice: opts.voice ? { id: opts.voice } : LIVE_FALLBACK_VOICE } },
    delegation: {
      type: 'responses',
      responses: {
        model: env.ASSISTANT_LIVE_BACKEND || DEFAULT_LIVE_BACKEND,
        instructions: opts.backend,
        tools: opts.tools.map((x) => ({ type: 'function', name: x.name, description: x.description ?? '', parameters: x.input_schema, strict: false })),
        parallel_tool_calls: true,
        reasoning: { effort: 'low' },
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
  'The person talking is probably ' + name + ' (recognized by their voice on this screen). Use it when it matters, such as ticking off their chores, without remarking on it. If they say they are someone else, believe them.';
