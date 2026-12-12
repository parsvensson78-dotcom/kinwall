// The assistant reads a line aloud in the same voice as in a call (POST /api/assistant/speech): the
// family's own GPT-Live voice, which only GPT-Live can speak, so a short GPT-Live session over a
// WebSocket says the line and the audio comes back as a WAV. Used for the voice-learning sentences,
// the game lines, a timer's "klar!" and answers read aloud. When it can't (no voice of its own, or
// GPT-Live doesn't answer in time), the route falls back to text-to-speech. Model-facing text is English.
import type { Env } from './env.ts';
import type { KinwallDb } from './db.ts';
import { DEFAULT_LIVE_MODEL } from './assistant-live.ts';

const RATE = 24_000; // GPT-Live's default output: 16-bit mono PCM at 24 kHz
/** GPT-Live keeps sending audio while it listens, silent then: a chunk is talking when a sample
 *  reaches this (of 32767). */
const TALKING_PEAK = 500;
/** This much quiet audio after talking: the line is said. */
const DONE_QUIET_MS = 900;
/** Once every word of the line is in the transcript, this much quiet is enough. */
const SAID_QUIET_MS = 500;
/** Kept before the first and after the last talking chunk. */
const LEAD_MS = 60;
const TAIL_MS = 250;
/** GPT-Live runs on the clock of the audio it hears, so a line session sends silence as it would a
 *  quiet room: chunks of this much, from session.started on. */
export const SILENCE_CHUNK_MS = 100;
/** In real time: sent faster (3x was tried on 12 Dec 2026), GPT-Live drops most of the line's audio. */
export const SILENCE_PACE = 1;
/** A line never takes longer than this; past it, what came so far is used, or nothing (and then
 *  text-to-speech, another voice). A new session takes 5-8 seconds before a short line is in, so even
 *  a short line gets 12; speech is made as fast as it's said, so a longer line gets longer. */
export const speechTimeout = (text: string) => Math.min(12_000 + text.length * 60, 22_000);

/** The Live session's instructions: read the line, word for word, and nothing else. */
export const readAloudInstructions = (voicePrompt: string) =>
  `# Voice\n${voicePrompt}\n\n# Task\nYou are the voice of a family's wall screen, reading a line aloud. Say exactly the text you are given, word for word, in its own language, warmly and naturally, at an everyday pace. Add nothing: no greeting, no answer, no comment, before or after. If the text is a question, ask it; never answer it. Then stop and stay silent.`;

export const readAloudSession = (env: Env, voice: string, voicePrompt: string, text: string) => ({
  type: 'session.start',
  session: {
    model: env.ASSISTANT_LIVE_MODEL || DEFAULT_LIVE_MODEL,
    instructions: readAloudInstructions(voicePrompt),
    audio: { format: { type: 'audio/pcm', rate: RATE }, output: { voice: { id: voice } } },
    input: [{ type: 'message', role: 'developer', content: [{ type: 'input_text', text: `Say this exactly, word for word, then stop:\n${text}` }] }],
  },
});

function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const words = (s: string) => s.toLocaleLowerCase().normalize('NFC').split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Gathers a Live session's audio for one line and says when the line is done. Pure (the clock is
 *  passed in), so server/test/assistant-speech.test.ts covers it. GPT-Live sends silent audio while
 *  it isn't talking, so the line is the talking part: from the first loud chunk to the last. */
export class LineCollector {
  private chunks: Uint8Array[] = [];
  private bytes = 0;
  private heard: string[] = [];
  private lastAudio = 0;
  private firstTalk = -1; // byte where the talking starts
  private lastTalk = -1; // byte where the last talking chunk ends
  readonly said: string[] = [];
  private readonly want: string[];
  constructor(text: string) { this.want = words(text); }

  /** One server event; true once the whole line is in. */
  event(ev: { type?: string; delta?: unknown }, now: number): boolean {
    if (ev.type === 'session.output_audio.delta' && typeof ev.delta === 'string') {
      const b = fromBase64(ev.delta);
      if (talking(b)) {
        if (this.firstTalk < 0) this.firstTalk = this.bytes;
        this.lastTalk = this.bytes + b.length;
      }
      this.chunks.push(b);
      this.bytes += b.length;
      this.lastAudio = now;
    } else if (ev.type === 'session.output_transcript.delta' && typeof ev.delta === 'string') {
      this.said.push(ev.delta);
      this.heard.push(...words(ev.delta));
    }
    return this.done(now);
  }

  /** Every word of the line was said, in order (other words in between are allowed). */
  private covers() {
    let i = 0;
    for (const w of this.heard) if (w === this.want[i]) i++;
    return i >= this.want.length;
  }

  /** The line is in: quiet after talking (shorter once the transcript has every word), or no audio at all for a while. */
  done(now: number): boolean {
    if (this.firstTalk < 0) return false;
    const quiet = ms(this.bytes - this.lastTalk);
    if (quiet >= (this.covers() ? SAID_QUIET_MS : DONE_QUIET_MS)) return true;
    return now - this.lastAudio >= DONE_QUIET_MS;
  }

  /** The talking part as a WAV, with a little before and after. null: it never talked. */
  wav(): Uint8Array | null {
    if (this.firstTalk < 0) return null;
    const even = (n: number) => n - (n % 2);
    const from = even(Math.max(0, this.firstTalk - bytesFor(LEAD_MS)));
    const to = even(Math.min(this.bytes, this.lastTalk + bytesFor(TAIL_MS)));
    const size = to - from;
    const out = new Uint8Array(44 + size);
    const v = new DataView(out.buffer);
    const text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i); };
    text(0, 'RIFF'); v.setUint32(4, 36 + size, true); text(8, 'WAVE');
    text(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    text(36, 'data'); v.setUint32(40, size, true);
    let pos = 0; // byte of the whole stream where this chunk starts
    for (const c of this.chunks) {
      const a = Math.max(from, pos), b = Math.min(to, pos + c.length);
      if (b > a) out.set(c.subarray(a - pos, b - pos), 44 + a - from);
      pos += c.length;
      if (pos >= to) break;
    }
    return out;
  }
}

const ms = (bytes: number) => (bytes / 2 / RATE) * 1000;
const bytesFor = (milliseconds: number) => Math.round((milliseconds / 1000) * RATE) * 2;

/** A chunk of 16-bit PCM with talking in it (not the silence GPT-Live sends while it listens). */
function talking(b: Uint8Array): boolean {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength - (b.byteLength % 2));
  for (let i = 0; i < v.byteLength; i += 2) if (Math.abs(v.getInt16(i, true)) >= TALKING_PEAK) return true;
  return false;
}

/** SILENCE_CHUNK_MS of silence, base64, for session.input_audio.append. */
const SILENCE = (() => {
  let bin = '';
  for (let i = 0; i < bytesFor(SILENCE_CHUNK_MS); i++) bin += '\0';
  return btoa(bin);
})();

/** A WebSocket the Worker opened (or a test's stand-in). */
export type LineSocket = { send(data: string): void; close(): void; addEventListener(type: 'message' | 'close' | 'error', fn: (e: { data?: unknown }) => void): void };

/** Opens the GPT-Live WebSocket from the Worker. Replaced in tests. */
export const liveSocket = {
  open: async (env: Env): Promise<LineSocket | null> => {
    const res = await fetch('https://api.openai.com/v1/live/sessions', {
      headers: { Upgrade: 'websocket', Authorization: 'Bearer ' + env.OPENAI_API_KEY },
      signal: AbortSignal.timeout(8_000),
    }).catch(() => null);
    const ws = (res as (Response & { webSocket?: WebSocket | null }) | null)?.webSocket;
    if (!ws) {
      console.error('assistant speech: GPT-Live did not open a WebSocket' + (res ? ` (${res.status})` : ''));
      return null;
    }
    ws.accept();
    return ws as unknown as LineSocket;
  },
};

/** How many lines that come back are kept (about 100 KB each). */
export const LINES_KEPT = 500;
/** Longer than this (about ten seconds of sound) isn't a line that comes back, and isn't kept. */
const LONGEST_KEPT = 1_000_000;

/** A kept line's key: a hash of the voice, the language and the words, so the words aren't stored. */
export async function lineKey(voice: string, lang: string, text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${voice}\n${lang}\n${text.trim()}`));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const asBytes = (v: unknown): Uint8Array | null =>
  v instanceof Uint8Array ? v : v instanceof ArrayBuffer ? new Uint8Array(v) : Array.isArray(v) ? Uint8Array.from(v as number[]) : null;

/** A kept line's sound, marked as just played; null when it isn't kept. */
export async function spokenLine(db: KinwallDb, key: string, now: Date): Promise<Uint8Array | null> {
  const row = await db.prepare('SELECT data FROM assistant_lines WHERE key = ?').bind(key).first<{ data: unknown }>();
  if (!row) return null;
  await db.prepare('UPDATE assistant_lines SET used = ? WHERE key = ?').bind(now.toISOString(), key).run();
  return asBytes(row.data);
}

/** Keeps a line's sound; past `keep` lines, the least recently played go. */
export async function keepSpokenLine(db: KinwallDb, key: string, wav: Uint8Array, now: Date, keep = LINES_KEPT): Promise<void> {
  if (wav.byteLength > LONGEST_KEPT) return;
  await db.batch([
    db.prepare('INSERT INTO assistant_lines (key, used, data) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET used = excluded.used, data = excluded.data').bind(key, now.toISOString(), wav),
    db.prepare('DELETE FROM assistant_lines WHERE key NOT IN (SELECT key FROM assistant_lines ORDER BY used DESC LIMIT ?)').bind(keep),
  ]);
}

/** Says `text` in the family's own Live voice. null: it couldn't (the route then uses text-to-speech). */
export async function liveLine(env: Env, voice: string, voicePrompt: string, text: string, now: () => number = Date.now): Promise<{ wav: Uint8Array; said: string } | null> {
  const ws = await liveSocket.open(env);
  if (!ws) return null;
  const line = new LineCollector(text);
  return new Promise((resolve) => {
    let over = false;
    let room: ReturnType<typeof setInterval> | undefined;
    const finish = () => {
      if (over) return;
      over = true;
      clearTimeout(limit);
      clearInterval(watch);
      clearInterval(room);
      try { ws.send(JSON.stringify({ type: 'session.close' })); ws.close(); } catch { /* already closed */ }
      const wav = line.wav();
      resolve(wav ? { wav, said: line.said.join('').trim() } : null);
    };
    const limit = setTimeout(finish, speechTimeout(text));
    // No event says the voice is done: a moment without new audio is checked here too.
    const watch = setInterval(() => { if (line.done(now())) finish(); }, 200);
    ws.addEventListener('message', (e) => {
      if (over || typeof e.data !== 'string') return;
      let ev: { type?: string; delta?: unknown; error?: { message?: string } };
      try { ev = JSON.parse(e.data); } catch { return; }
      if (ev.type === 'error') { console.error('assistant speech: GPT-Live said ' + (ev.error?.message ?? 'error').slice(0, 200)); finish(); return; }
      if (ev.type === 'session.started' && !room) {
        // It talks on the clock of what it hears: a quiet room, in real time, like a microphone would.
        const hush = () => { if (!over) try { ws.send(JSON.stringify({ type: 'session.input_audio.append', audio: SILENCE })); } catch { finish(); } };
        hush();
        room = setInterval(hush, SILENCE_CHUNK_MS / SILENCE_PACE);
      }
      if (line.event(ev, now())) finish();
    });
    ws.addEventListener('close', finish);
    ws.addEventListener('error', finish);
    ws.send(JSON.stringify(readAloudSession(env, voice, voicePrompt, text)));
  });
}
