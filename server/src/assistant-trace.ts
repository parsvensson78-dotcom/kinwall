// Troubleshooting the voice assistant: a screen where a grown-up turned on "Save what is said, to find
// faults" sends each talk here with its words and times (web/src/talkTrace.ts), so what went wrong can
// be read instead of guessed. The sound around the wake word is written down once more by OpenAI, to
// compare with what the browser made of it; the sound itself is never stored. Kept for 14 days. The
// words are never logged.
import { z } from '@hono/zod-openapi';
import type { Env } from './env.ts';

const KEEP_DAYS = 14;
const MAX_EVENTS_CHARS = 100_000;

export const TraceSchema = z
  .object({
    kind: z.enum(['talk', 'missed']).openapi({ description: "'missed': a hello that didn't wake the assistant." }),
    events: z
      .array(z.object({ t: z.number().int(), k: z.string().max(40) }).catchall(z.unknown()))
      .min(1)
      .max(400)
      .openapi({ description: 'What happened, in order: `t` is milliseconds since the wake word, `k` says what.' }),
    clip: z.string().max(1_000_000).regex(/^[A-Za-z0-9+/]+=*$/).optional().openapi({ description: 'The sound around the wake word (WAV, base64), written down once and then thrown away.' }),
  })
  .openapi('AssistantTrace');

/** The clip written down by OpenAI, or why it couldn't be. */
async function writeDown(env: Env, clip: string, lang: string): Promise<string> {
  const form = new FormData();
  form.set('model', 'gpt-transcribe');
  form.append('languages[]', lang);
  form.set('file', new Blob([Uint8Array.from(atob(clip), (c) => c.charCodeAt(0))], { type: 'audio/wav' }), 'clip.wav');
  const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + env.OPENAI_API_KEY },
    body: form,
    signal: AbortSignal.timeout(20_000),
  }).catch(() => null);
  if (!res) return 'no-answer';
  if (!res.ok) {
    const why = (await res.json().catch(() => null)) as { error?: { message?: unknown } } | null;
    return 'error-' + res.status + ':' + String(why?.error?.message ?? '').slice(0, 200);
  }
  const text = ((await res.json().catch(() => null)) as { text?: unknown } | null)?.text;
  return typeof text === 'string' ? text.slice(0, 2000) : 'no-text';
}

export async function saveTrace(env: Env, device: string | null, trace: z.infer<typeof TraceSchema>, lang: string, now: Date): Promise<void> {
  const heard = trace.clip && env.OPENAI_API_KEY ? await writeDown(env, trace.clip, lang) : null;
  // Too long: the end is left out, whole events at a time, so it stays readable JSON.
  const events = [...trace.events];
  let json = JSON.stringify(events);
  while (json.length > MAX_EVENTS_CHARS) { events.splice(Math.floor(events.length * 0.8)); json = JSON.stringify(events); }
  await env.DB.batch([
    env.DB.prepare('INSERT INTO assistant_traces (id, at, device, kind, clip_text, events) VALUES (?, ?, ?, ?, ?, ?)').bind(crypto.randomUUID(), now.toISOString(), device, trace.kind, heard, json),
    env.DB.prepare('DELETE FROM assistant_traces WHERE at < ?').bind(new Date(now.getTime() - KEEP_DAYS * 86_400_000).toISOString()),
  ]);
}
