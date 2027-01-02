// Voice assistant: off without a key; with one, Claude gets the family's day (who's home, events,
// chores) and answers short and speakable; daily cap; refusals and failures answer calmly and never
// log what was asked.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { VOICE_NOTES_SV } from '../src/assistant-live-sv.ts';
import { maybeSpeakerNote, notSpeakerNote } from '../src/assistant-notes.ts';
import { aboutFamily, birthdayToday, spokenText, voiceNotes } from '../src/assistant-prompt.ts';
import { wakeReportLine } from '../src/assistant-tools.ts';
import { keepSpokenLine, liveSocket, spokenLine } from '../src/assistant-speech.ts';
import { liveVoicePrompt } from '../src/assistant-live.ts';
import type { Env } from '../src/env.ts';

const MIGRATIONS = path.join(import.meta.dirname, '..', 'migrations');
const ADMIN = 'kw_test_admin';
const NOW = new Date('2026-12-11T09:00:00Z'); // Friday, 10 am in Stockholm

type Sent = { url: string; headers: Headers; body: any };
/** Issues made on GitHub by the feature-wish tool, in the order made. */
const github: Sent[] = [];
/** Whether the wishes' repository is private, as GitHub tells it. */
let githubPrivate = true;
/** Calls set up with OpenAI's realtime voice: the form Kinwall sent, in the order made. */
const openai: { url: string; headers: Headers; form: FormData }[] = [];
/** What OpenAI answers a call: a WebRTC answer unless a test says otherwise. */
let openaiCall: (n: number) => Response = () => new Response('v=0\r\no=- answer', { status: 201, headers: { 'Content-Type': 'application/sdp' } });
/** Speech asked of OpenAI's text-to-speech, in the order asked. */
const speech: { headers: Headers; body: any }[] = [];
/** GPT-Live calls: the voice made and the sessions started, in order. */
const live: { url: string; body: any }[] = [];
let liveAnswer: () => Response = () => Response.json({ transport: { type: 'webrtc', sdp: 'v=0\r\no=- live answer' } }, { status: 201 });
/** Requests to the helper model (Responses API), and its answer to the nth one. */
const responses: any[] = [];
let responsesAnswer: (n: number) => Response = () => Response.json({ id: 'resp_x', output: [] });

/** POST /api/assistant/speech, as the raw response (audio, and the X-Voice header). */
const rawSpeech = (env: Env, text: string, again?: boolean) => createApp().request('/api/assistant/speech', { method: 'POST', body: JSON.stringify({ text, again }), headers: { Authorization: `Bearer ${ADMIN}`, 'Content-Type': 'application/json', 'Accept-Language': 'sv' } }, env);

async function setup(extra: Partial<Env> = {}, reply: (sent: Sent) => Response = () => claude('Idag ska **Maya** till simningen klockan fyra.')) {
  mock.timers.reset();
  mock.timers.enable({ apis: ['Date'], now: NOW });
  const db = openDb(':memory:');
  applyMigrations(db, MIGRATIONS);
  const env = { DB: db as unknown as D1Database, ADMIN_API_KEY: ADMIN, ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', ...extra } as Env;
  const sent: Sent[] = [];
  const realFetch = globalThis.fetch;
  mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const req = new Request(input, init);
    if (new URL(req.url).hostname === 'api.github.com') {
      if (req.method === 'GET') return Response.json({ full_name: new URL(req.url).pathname.slice(7), private: githubPrivate, has_issues: true });
      github.push({ url: req.url, headers: req.headers, body: await req.json() });
      return Response.json({ number: 42, html_url: 'https://github.com/example/kinwall/issues/42' }, { status: 201 });
    }
    if (new URL(req.url).hostname === 'api.openai.com') {
      if (req.url.endsWith('/v1/audio/speech')) {
        speech.push({ headers: req.headers, body: await req.json() });
        return new Response(new Uint8Array([0xff, 0xf3, 1, 2]), { headers: { 'Content-Type': 'audio/mpeg' } });
      }
      if (req.url.endsWith('/v1/audio/voices')) {
        live.push({ url: req.url, body: await req.json() });
        return Response.json({ id: 'voice_fake_konrad', name: 'Konrad (Kinwall)', type: 'prompt' }, { status: 201 });
      }
      if (req.url.endsWith('/v1/live/sessions')) {
        live.push({ url: req.url, body: await req.json() });
        return liveAnswer();
      }
      if (req.url.endsWith('/v1/responses')) {
        responses.push(await req.json());
        return responsesAnswer(responses.length);
      }
      openai.push({ url: req.url, headers: req.headers, form: await req.formData() });
      return openaiCall(openai.length);
    }
    if (new URL(req.url).hostname !== 'api.anthropic.com') return realFetch(input, init);
    const s: Sent = { url: req.url, headers: req.headers, body: await req.json() };
    // The instructions go as one cached text block; tests read them as one string.
    if (Array.isArray(s.body.system)) { s.body.systemBlocks = s.body.system; s.body.system = s.body.system.map((b: any) => b.text).join('\n'); }
    sent.push(s);
    const res = reply(s);
    return s.body.stream ? asStream(res) : res;
  });
  const req = async (p: string, method = 'GET', body?: unknown, key = ADMIN) => {
    const res = await createApp().request(p, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Accept-Language': 'sv' } }, env);
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* not JSON: a stream */ }
    return { status: res.status, json, text };
  };
  await req('/api/settings', 'PATCH', { timezone: 'Europe/Stockholm', familyName: 'Our Family' });
  const maya = (await req('/api/members', 'POST', { name: 'Maya', color: '#7ED9A6' })).json;
  const leo = (await req('/api/members', 'POST', { name: 'Leo', color: '#5B8DEF' })).json;
  await req('/api/members', 'POST', { name: 'Alex', color: '#FF8FA3', grownUp: true });
  return { req, sent, maya, leo, db, env };
}

/** A Messages API reply as the server-sent events the SDK reads when it streams. */
async function asStream(res: Response): Promise<Response> {
  if (!res.ok) return res;
  const m = (await res.json()) as any;
  const ev = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  let out = ev('message_start', { message: { ...m, content: [], stop_reason: null } });
  m.content.forEach((b: any, index: number) => {
    if (b.type === 'text') {
      out += ev('content_block_start', { index, content_block: { type: 'text', text: '' } });
      for (const piece of b.text.match(/[^.!?]+[.!?]*\s*/g) ?? []) out += ev('content_block_delta', { index, delta: { type: 'text_delta', text: piece } });
    } else {
      out += ev('content_block_start', { index, content_block: { ...b, input: {} } });
      out += ev('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } });
    }
    out += ev('content_block_stop', { index });
  });
  out += ev('message_delta', { delta: { stop_reason: m.stop_reason, stop_sequence: null }, usage: m.usage });
  out += ev('message_stop', {});
  return new Response(out, { headers: { 'Content-Type': 'text/event-stream' } });
}

function claude(text: string, stop_reason = 'end_turn') {
  return Response.json({ id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', content: [{ type: 'text', text }], stop_reason, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 } });
}

test('off without an API key: no mic, and asking says so without calling Claude', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); });
  const { req, sent } = await setup();
  assert.deepEqual((await req('/api/assistant')).json, { enabled: false, ask: false, left: 0, name: 'Konrad', wakeWords: ['Hej Konrad'], hostAbout: false, voice: false, speech: false, fireplace: 'https://www.youtube.com/watch?v=L_LUpnjgPso' });
  const r = await req('/api/assistant', 'POST', { question: 'Vad händer idag?' });
  assert.equal(r.status, 503);
  assert.equal(r.json.error, 'Röstassistenten är avstängd.');
  assert.equal(sent.length, 0);
});

test("asks Claude with the family's day and answers in plain speakable text", async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); });
  const { req, sent, maya, leo } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake' });
  // Leo is at his other home today and tomorrow.
  const draft = { label: 'Hos pappa', tripId: null, people: [{ memberId: leo.id, startDate: '2026-12-11', endDate: '2026-12-12', leaveDayAway: true, returnDayAway: true }], handoffs: [], keepDue: [] };
  const preview = await req('/api/away/preview', 'POST', draft);
  const awayRes = await req('/api/away', 'POST', { ...draft, token: preview.json.token });
  assert.ok(awayRes.status < 300, JSON.stringify(awayRes.json));
  assert.equal((await req('/api/chores', 'POST', { title: 'Borsta tänderna', emoji: '🪥', memberId: maya.id, dueDate: '2026-12-11' })).status, 201);
  // Something next Thursday: the whole week ahead is in the context, not just today and tomorrow.
  assert.equal((await req('/api/calendars', 'POST', { kind: 'local', name: 'Familjen' })).status, 201);
  const ev = await req('/api/events', 'POST', { title: 'Luciafirande', start: '2026-12-17T13:00:00Z', end: '2026-12-17T14:00:00Z', allDay: false });
  assert.equal(ev.status, 201, JSON.stringify(ev.json));
  assert.deepEqual((await req('/api/assistant')).json, { enabled: true, ask: true, left: 100, name: 'Konrad', wakeWords: ['Hej Konrad'], hostAbout: false, voice: false, speech: false, fireplace: 'https://www.youtube.com/watch?v=L_LUpnjgPso' });

  const r = await req('/api/assistant', 'POST', { question: 'Vad ska jag göra idag?', history: [{ role: 'assistant', text: 'Hej!' }, { role: 'user', text: 'Hej' }, { role: 'assistant', text: 'Hej, vad vill du veta?' }] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.answer, 'Idag ska Maya till simningen klockan fyra.', 'markdown taken out');

  assert.equal(sent.length, 1);
  const { body, headers } = sent[0];
  assert.equal(headers.get('authorization'), 'Bearer sk-ant-test-fake');
  assert.equal(body.model, 'claude-sonnet-5-5');
  assert.equal(body.fallbacks, 'default');
  assert.match(headers.get('anthropic-beta') ?? '', /server-side-fallback-2026-07-01/);
  // Quick: the instructions and tools are cached, and Sonnet 5.5 answers without pondering first.
  assert.deepEqual(body.systemBlocks.at(-1).cache_control, { type: 'ephemeral' });
  assert.deepEqual(body.cache_control, { type: 'ephemeral' });
  assert.deepEqual(body.thinking, { type: 'between_tools' });
  assert.match(body.system, /Always answer in Swedish/);
  assert.match(body.system, /Our Family/);
  assert.match(body.system, /Your name is Konrad/);
  assert.deepEqual(body.tools.map((x: any) => x.name), ['complete_chore', 'add_event', 'add_to_list', 'report_grade', 'wish_reward', 'suggest_feature', 'set_feature', 'review_calendar', 'change_event', 'log_refusal', 'open_game', 'timer', 'remember', 'make_explainer']);
  // History starts with a question, then the new question carries the family's day.
  assert.deepEqual(body.messages.map((m: any) => m.role), ['user', 'assistant', 'user']);
  const last = body.messages.at(-1).content as string;
  assert.match(last, /Question: Vad ska jag göra idag\?$/);
  assert.match(last, /Family: Maya, Leo, Alex \(grown-up\)/);
  assert.match(last, /Borsta tänderna/);
  assert.match(last, /Tuesday 15 December = 2026-12-15/);
  assert.match(last, /Today, home: Maya, Alex; away \(at their other home or travelling\): Leo/);
  assert.match(last, /Sunday 13 December, home: Maya, Leo, Alex\./);
  assert.match(last, /Thursday 17 December's calendar:\n- 14:00–15:00: Luciafirande/);
  assert.match(last, /Friday 18 December's calendar: nothing planned\./);
  assert.doesNotMatch(last, /Saturday 19 December's calendar/, 'a week ahead, not more');
  assert.equal((await req('/api/assistant')).json.left, 99);
});

test("\"It's Maya, I brushed my teeth\": Konrad ticks it off for Maya through the usual chore checks", async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); });
  let choreId = '';
  let mayaId = '';
  const { req, sent, maya } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake' }, (s) =>
    s.body.messages.at(-1).content[0]?.type === 'tool_result'
      ? claude('Snyggt jobbat, Maya!')
      : Response.json({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', stop_reason: 'tool_use', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 },
          content: [{ type: 'tool_use', id: 'toolu_1', name: 'complete_chore', input: { chore_id: choreId, member_id: mayaId } }] }));
  mayaId = maya.id;
  choreId = (await req('/api/chores', 'POST', { title: 'Borsta tänderna', emoji: '🪥', memberId: maya.id, dueDate: '2026-12-11' })).json.id;
  const r = await req('/api/assistant', 'POST', { question: 'Hej det är Maya, jag har borstat tänderna' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.answer, 'Snyggt jobbat, Maya!');
  assert.equal(r.json.ticked.length, 1);
  assert.deepEqual({ choreId: r.json.ticked[0].choreId, memberId: r.json.ticked[0].memberId }, { choreId, memberId: maya.id });
  assert.equal(sent.length, 2);
  assert.match(sent[0].body.messages.at(-1).content, new RegExp(`Borsta tänderna \\[chore_id ${choreId}\\]`));
  const result = sent[1].body.messages.at(-1).content[0];
  assert.equal(result.tool_use_id, 'toolu_1');
  assert.match(result.content, /^Ticked/);
  const board = (await req('/api/board?days=1')).json;
  const row = board.otherChores.find((x: any) => x.id === choreId);
  assert.ok(!row || row.done || row.pending, JSON.stringify(row));
});

test('streamed: the answer arrives sentence by sentence so the screen can start reading at once, tools still work', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); });
  let choreId = '';
  let mayaId = '';
  const { req, sent, maya } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake' }, (s) =>
    s.body.messages.at(-1).content[0]?.type === 'tool_result'
      ? claude('Snyggt jobbat, **Maya**! Nu är tänderna rena. Bra!')
      : Response.json({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', stop_reason: 'tool_use', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 },
          content: [{ type: 'tool_use', id: 'toolu_1', name: 'complete_chore', input: { chore_id: choreId, member_id: mayaId } }] }));
  mayaId = maya.id;
  choreId = (await req('/api/chores', 'POST', { title: 'Borsta tänderna', emoji: '🪥', memberId: maya.id, dueDate: '2026-12-11' })).json.id;
  const r = await req('/api/assistant/stream', 'POST', { question: 'Det är Maya, jag har borstat tänderna' });
  assert.equal(r.status, 200, r.text);
  const lines = r.text.trim().split('\n').map((l: string) => JSON.parse(l));
  const pieces = lines.filter((l: any) => 'text' in l).map((l: any) => l.text);
  assert.ok(pieces.length >= 3, 'more than one piece: ' + JSON.stringify(pieces));
  assert.equal(pieces.join('').trim(), 'Snyggt jobbat, **Maya**! Nu är tänderna rena. Bra!');
  const done = lines.at(-1);
  assert.equal(done.answer, 'Snyggt jobbat, Maya! Nu är tänderna rena. Bra!');
  assert.equal(done.ticked.length, 1);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].body.stream, true);
  assert.equal((await req('/api/assistant')).json.left, 99, 'counts as a question');

  // The caps answer before any streaming starts, as plain JSON.
  const off = await setup();
  const r2 = await off.req('/api/assistant/stream', 'POST', { question: 'Hej' });
  assert.equal(r2.status, 503);
});

test('a daily cap: once used up, no more calls to Claude today', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); });
  const { req, sent } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', ASSISTANT_DAILY_LIMIT: '1' });
  assert.equal((await req('/api/assistant', 'POST', { question: 'Hur långt bort är månen?' })).status, 200);
  const r = await req('/api/assistant', 'POST', { question: 'Och solen?' });
  assert.equal(r.status, 429);
  assert.equal(r.json.error, 'Nu är dagens frågor slut. Fråga igen i morgon!');
  assert.equal(sent.length, 1);
});

test('the model can be changed; Haiku goes without the fallback', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); });
  const { req, sent } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', ASSISTANT_MODEL: 'claude-haiku-5-5' });
  assert.equal((await req('/api/assistant', 'POST', { question: 'Berätta ett skämt' })).status, 200);
  assert.equal(sent[0].body.model, 'claude-haiku-5-5');
  assert.equal(sent[0].body.fallbacks, undefined);
});

test('a declined question gets a calm answer', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); });
  const { req } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake' }, () => claude('', 'refusal'));
  const r = await req('/api/assistant', 'POST', { question: 'Något olämpligt' });
  assert.equal(r.status, 200);
  assert.equal(r.json.answer, 'Det kan jag inte svara på. Fråga en vuxen!');
});

test("a failure says what to do, and never logs the question", async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); });
  const logged: string[] = [];
  mock.method(console, 'error', (...a: unknown[]) => { logged.push(a.map(String).join(' ')); });
  mock.method(console, 'log', (...a: unknown[]) => { logged.push(a.map(String).join(' ')); });
  const { req } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-bad' }, () => Response.json({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, { status: 401 }));
  const r = await req('/api/assistant', 'POST', { question: 'Hemlig fråga om Maya' });
  assert.equal(r.status, 502);
  assert.equal(r.json.error, 'Röstassistentens nyckel fungerar inte. Be en vuxen kolla den.');
  assert.ok(logged.length > 0);
  assert.ok(logged.every((l) => !l.includes('Hemlig')), logged.join('\n'));
});

test('spoken text: no markdown, bullets or links', () => {
  assert.equal(spokenText('# Svar\n- **Ett**: läs [här](https://x.se)\n- Två, se https://x.se'), 'Svar Ett: läs här Två, se');
});

test('music by voice: finds the room, caps the volume, plays a favorite by name', async () => {
  const { runSonos, VOICE_MAX_VOLUME } = await import('../src/assistant-tools.ts');
  const rooms = [
    { id: 'g1', name: 'Köket', playback: 'paused', volume: 20, muted: false, fixedVolume: false, speakers: ['Köket'], members: [{ id: 'p1', name: 'Köket' }], track: null },
    { id: 'g2', name: 'Vardagsrummet', playback: 'playing', volume: 30, muted: false, fixedVolume: false, speakers: ['Beam'], members: [{ id: 'p2', name: 'Beam' }], track: { title: 'Sång', artist: 'Någon', album: null, image: null, source: null } },
  ];
  const calls: string[] = [];
  const api = async (method: string, path: string, body?: unknown) => {
    calls.push(`${method} ${path} ${body === undefined ? '' : JSON.stringify(body)}`.trim());
    if (path === '/api/sonos') return { status: 200, json: { state: 'ready', rooms } };
    if (path === '/api/sonos/favorites') return { status: 200, json: [{ id: 'f1', name: 'Barnlåtar', description: null, image: null }] };
    return { status: 200, json: { ok: true } };
  };
  assert.match(await runSonos(api, { action: 'play', room: 'i köket', volume: null, delta: null, favorite: '' }), /Done: play in Köket/);
  assert.ok(calls.includes('POST /api/sonos/rooms/g1/play'));
  assert.match(await runSonos(api, { action: 'volume', room: '', volume: 100, delta: null, favorite: '' }), new RegExp(`now ${VOICE_MAX_VOLUME}`));
  assert.ok(calls.includes(`PUT /api/sonos/rooms/g2/volume {"volume":${VOICE_MAX_VOLUME}}`), 'no room said: the one playing');
  assert.match(await runSonos(api, { action: 'volume', room: 'köket', volume: null, delta: 10, favorite: '' }), /now 30/);
  assert.match(await runSonos(api, { action: 'favorite', room: 'köket', volume: null, delta: null, favorite: 'barnlåtarna' }), /Playing Barnlåtar in Köket/);
  assert.ok(calls.includes('POST /api/sonos/rooms/g1/favorite {"favoriteId":"f1"}'));
  assert.match(await runSonos(api, { action: 'play', room: 'garaget', volume: null, delta: null, favorite: '' }), /^Error: which room/);
  const off = async () => ({ status: 200, json: { state: 'off', rooms: [] } });
  assert.match(await runSonos(off, { action: 'play', room: '', volume: null, delta: null, favorite: '' }), /not connected/);
});

test('without Sonos connected, Konrad gets no music tool', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); });
  const { req, sent } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake' });
  await req('/api/assistant', 'POST', { question: 'Spela musik' });
  assert.deepEqual(sent[0].body.tools.map((x: any) => x.name), ['complete_chore', 'add_event', 'add_to_list', 'report_grade', 'wish_reward', 'suggest_feature', 'set_feature', 'review_calendar', 'change_event', 'log_refusal', 'open_game', 'timer', 'remember', 'make_explainer']);
});

test('"Lägg in tandläkaren på tisdag klockan tre": Konrad puts it on the family calendar at 15:00 Stockholm time', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); });
  let mayaId = '';
  const { req, maya } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake' }, (s) =>
    s.body.messages.at(-1).content[0]?.type === 'tool_result'
      ? claude(`Klart! ${s.body.messages.at(-1).content[0].content}`)
      : Response.json({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', stop_reason: 'tool_use', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 },
          content: [{ type: 'tool_use', id: 'toolu_1', name: 'add_event', input: { title: 'Tandläkaren', date: '2026-12-15', start_time: '15:00', end_time: '', member_ids: [mayaId, 'nobody'] } }] }));
  mayaId = maya.id;
  assert.equal((await req('/api/calendars', 'POST', { kind: 'local', name: 'Familjen' })).status, 201);
  const r = await req('/api/assistant', 'POST', { question: 'Lägg in tandläkaren för Maya på tisdag klockan tre' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.match(r.json.answer, /Added "Tandläkaren"/);
  const events = (await req('/api/events?from=2026-12-14&to=2026-12-17')).json;
  const ev = events.find((e: any) => e.title === 'Tandläkaren');
  assert.ok(ev, JSON.stringify(events));
  assert.equal(new Date(ev.start).toISOString(), '2026-12-15T14:00:00.000Z');
  assert.equal(new Date(ev.end).toISOString(), '2026-12-15T15:00:00.000Z');
  assert.deepEqual(ev.memberIds, [maya.id]);
});

test('event times: all day ends the next day; an end before the start becomes an hour', async () => {
  const { eventTimes } = await import('../src/assistant-tools.ts');
  assert.deepEqual(eventTimes('2026-12-31', '', '', 'Europe/Stockholm'), { start: '2026-12-31', end: '2027-01-01', allDay: true });
  assert.deepEqual(eventTimes('2026-12-15', '9:30', '9:00', 'Europe/Stockholm'), { start: '2026-12-15T08:30:00.000Z', end: '2026-12-15T09:30:00.000Z', allDay: false });
  assert.equal(eventTimes('tisdag', '15:00', '', 'Europe/Stockholm'), null);
});

test('"Jag fick B i engelska": a grade becomes points waiting for a grown-up\'s OK; an F gets no points and nothing is saved', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); });
  let input: Record<string, string> = {};
  const { req, maya } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake' }, (s) =>
    s.body.messages.at(-1).content[0]?.type === 'tool_result'
      ? claude(String(s.body.messages.at(-1).content[0].content))
      : Response.json({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', stop_reason: 'tool_use', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 },
          content: [{ type: 'tool_use', id: 'toolu_1', name: 'report_grade', input }] }));
  input = { member_id: maya.id, subject: 'engelska', grade: 'b' };
  const r = await req('/api/assistant', 'POST', { question: 'Det är Maya, jag fick B i engelska' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.match(r.json.answer, /40 points/);
  const chores = (await req('/api/chores')).json as any[];
  const grade = chores.find((c) => c.memberId === maya.id && c.emoji === '🎓');
  assert.ok(grade, JSON.stringify(chores.map((c) => c.title)));
  assert.equal(grade.title, 'Betyg i engelska: B');
  assert.equal(grade.points, 40);
  assert.equal(grade.needsApproval, true, "a grown-up confirms the grade before the points count");
  assert.equal(r.json.ticked.length, 1);

  input = { member_id: maya.id, subject: 'matte', grade: 'F' };
  const f = await req('/api/assistant', 'POST', { question: 'Det är Maya, jag fick F i matte' });
  assert.match(f.json.answer, /No points/);
  assert.equal(((await req('/api/chores')).json as any[]).filter((c) => c.emoji === '🎓').length, 1, 'an F is not put on the wall');

  input = { member_id: maya.id, subject: 'matte', grade: 'MVG' };
  assert.match((await req('/api/assistant', 'POST', { question: 'MVG i matte' })).json.answer, /A to F/);
});

test("Konrad knows each kid's points, what they save for and how far to the next step on the reward ladder", async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); });
  const { req, sent, maya } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake' });
  const step = await req('/api/reward-milestones', 'POST', { title: 'Silversteget', emoji: '🥈', reward: 'Bio med en förälder', metric: 'points', target: 200, memberIds: [maya.id] });
  assert.equal(step.status, 201, JSON.stringify(step.json));
  assert.equal((await req('/api/points/awards', 'POST', { memberId: maya.id, points: 30, note: 'Hjälpte till' })).status, 201);
  assert.equal((await req(`/api/members/${maya.id}`, 'PATCH', { birthday: '2017-03-01' })).status, 200);
  await req('/api/assistant', 'POST', { question: 'Hur många poäng har jag?' });
  const last = sent[0].body.messages.at(-1).content as string;
  assert.match(last, /Points to spend: Maya 30, Leo 0, Alex 0\./);
  assert.match(last, /Ages: Maya 9\./);
  assert.match(last, /Reward ladder[^\n]*\n- Maya: 🥈 Silversteget \(Bio med en förälder\): 30 of 200 points, 170 to go/);
});

test('"Jag önskar mig en ridlektion": a wish goes on the family\'s reward wish list, once, and Konrad knows the wishes', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); });
  let mayaId = '';
  const { req, sent, maya } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake' }, (s) =>
    s.body.messages.at(-1).content[0]?.type === 'tool_result'
      ? claude(String(s.body.messages.at(-1).content[0].content))
      : Response.json({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', stop_reason: 'tool_use', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 },
          content: [{ type: 'tool_use', id: 'toolu_1', name: 'wish_reward', input: { member_id: mayaId, idea: 'En ridlektion' } }] }));
  mayaId = maya.id;
  const r = await req('/api/assistant', 'POST', { question: 'Det är Maya, jag önskar mig en ridlektion som belöning' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.match(r.json.answer, /wish list/);
  await req('/api/assistant', 'POST', { question: 'Det är Maya, jag önskar mig en ridlektion' });
  const lists = (await req('/api/lists')).json as any[];
  const wishes = lists.filter((l) => l.name === 'Belöningsönskningar');
  assert.equal(wishes.length, 1, JSON.stringify(lists.map((l) => l.name)));
  const items = (await req(`/api/lists/${wishes[0].id}?suggestions=false`)).json.items as any[];
  assert.deepEqual(items.map((i) => [i.title, i.forMemberIds]), [['Maya: En ridlektion', [maya.id]]], 'the same wish twice is one item');
  assert.match(sent.at(-2)!.body.messages.at(-1).content as string, /Reward wishes[^\n]*Maya: En ridlektion/);
});

test('"Lägg till mjölk och bananer på inköpslistan": Konrad adds them to the groceries list, without doubles', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); });
  let input: Record<string, unknown> = {};
  const { req } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake' }, (s) =>
    s.body.messages.at(-1).content[0]?.type === 'tool_result'
      ? claude(String(s.body.messages.at(-1).content[0].content))
      : Response.json({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', stop_reason: 'tool_use', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 },
          content: [{ type: 'tool_use', id: 'toolu_1', name: 'add_to_list', input }] }));
  const groceries = (await req('/api/lists', 'POST', { name: 'Inköp', kind: 'shopping', catalog: 'groceries' })).json;
  const ikea = (await req('/api/lists', 'POST', { name: 'Ikea', kind: 'shopping', catalog: 'shopping' })).json;
  input = { items: ['Mjölk', 'bananer', ' '], list: '' };
  const r = await req('/api/assistant', 'POST', { question: 'Lägg till mjölk och bananer på inköpslistan' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.match(r.json.answer, /Added to Inköp: Mjölk, bananer/);
  input = { items: ['mjölk'], list: '' };
  assert.match((await req('/api/assistant', 'POST', { question: 'Mjölk igen' })).json.answer, /already on Inköp: mjölk/i);
  input = { items: ['Lampa'], list: 'ikea' };
  await req('/api/assistant', 'POST', { question: 'Lampa på Ikea-listan' });
  const titles = async (id: string) => ((await req(`/api/lists/${id}?suggestions=false`)).json.items as any[]).map((i) => i.title).sort();
  assert.deepEqual(await titles(groceries.id), ['Mjölk', 'bananer']);
  assert.deepEqual(await titles(ikea.id), ['Lampa']);
});

test('"Lägg till sill": with no groceries list, the family\'s only shopping list is the one', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); });
  const input = { items: ['Inläggningssill'], list: '' };
  const { req } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake' }, (s) =>
    s.body.messages.at(-1).content[0]?.type === 'tool_result'
      ? claude(String(s.body.messages.at(-1).content[0].content))
      : Response.json({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', stop_reason: 'tool_use', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 },
          content: [{ type: 'tool_use', id: 'toolu_1', name: 'add_to_list', input }] }));
  const shopping = (await req('/api/lists', 'POST', { name: 'Inköpslista', kind: 'shopping', catalog: 'shopping' })).json;
  const r = await req('/api/assistant', 'POST', { question: 'Lägg till inläggningssill' });
  assert.match(r.json.answer, /Added to Inköpslista: Inläggningssill/, 'not "there is no grocery list yet"');
  assert.deepEqual(((await req(`/api/lists/${shopping.id}?suggestions=false`)).json.items as any[]).map((i) => i.title), ['Inläggningssill']);
});

test('"Jag vill att väggen visar busstiderna": a feature wish becomes a GitHub issue on the family\'s private repo, without names, a few a day', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); });
  github.length = 0;
  githubPrivate = true;
  const wish = { title: 'Visa busstiderna på väggen', details: 'När nästa buss går från hållplatsen, på tavlan på morgonen.', who: 'child' };
  const { req, sent } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', GITHUB_ISSUES_TOKEN: 'github_pat_fake', ASSISTANT_IDEAS_REPO: 'example/kinwall' }, (s) =>
    s.body.messages.at(-1).content[0]?.type === 'tool_result'
      ? claude(String(s.body.messages.at(-1).content[0].content))
      : Response.json({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', stop_reason: 'tool_use', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 },
          content: [{ type: 'tool_use', id: 'toolu_1', name: 'suggest_feature', input: wish }] }));
  assert.ok(sent.length === 0);
  const r = await req('/api/assistant', 'POST', { question: 'Hej Konrad, jag vill att väggen visar busstiderna' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.match(r.json.answer, /Sent as wish 42/);
  assert.ok(sent[0].body.tools.some((x: any) => x.name === 'suggest_feature'));
  assert.equal(github.length, 1);
  assert.equal(github[0].url, 'https://api.github.com/repos/example/kinwall/issues');
  assert.equal(github[0].headers.get('authorization'), 'Bearer github_pat_fake');
  assert.equal(github[0].body.title, 'Visa busstiderna på väggen');
  assert.deepEqual(github[0].body.labels, ['konrad-önskemål']);
  assert.match(github[0].body.body, /När nästa buss går/);
  assert.match(github[0].body.body, /Wished by: a child/);
  assert.doesNotMatch(github[0].body.body, /Maya|Leo|Alex/, 'no names on a public repo');
  for (let i = 0; i < 4; i++) await req('/api/assistant', 'POST', { question: 'En till idé' });
  const capped = await req('/api/assistant', 'POST', { question: 'En till idé' });
  assert.equal(github.length, 5);
  assert.match(capped.json.answer, /enough wishes for today/);
});

/** A feature wish asked of Konrad, with the given server settings: what he answered and the family's lists. */
async function wishFor(extra: Partial<Env>) {
  const wish = { title: 'Visa busstiderna på väggen', details: 'När nästa buss går, på tavlan på morgonen.', who: 'child' };
  const { req } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', ...extra }, (s) =>
    s.body.messages.at(-1).content[0]?.type === 'tool_result'
      ? claude(String(s.body.messages.at(-1).content[0].content))
      : Response.json({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', stop_reason: 'tool_use', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 },
          content: [{ type: 'tool_use', id: 'toolu_1', name: 'suggest_feature', input: wish }] }));
  const answer = async () => (await req('/api/assistant', 'POST', { question: 'Hej Konrad, jag vill att väggen visar busstiderna' })).json.answer as string;
  const items = async () => {
    const list = ((await req('/api/lists')).json as any[]).find((l) => l.name === 'Önskemål om appen');
    return list ? ((await req(`/api/lists/${list.id}?suggestions=false`)).json.items as any[]).map((i) => [i.title, i.notes]) : null;
  };
  return { answer, items };
}

test('without a GitHub repository, a feature wish goes on the family\'s own app wish list, once', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); });
  github.length = 0;
  const w = await wishFor({});
  assert.match(await w.answer(), /saved on the app wish list/i);
  await w.answer();
  assert.deepEqual(await w.items(), [['Visa busstiderna på väggen', 'När nästa buss går, på tavlan på morgonen.']], 'the same wish twice is one item');
  assert.equal(github.length, 0);
});

test('a public repository never gets the family\'s wishes: they go on the app wish list instead', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); githubPrivate = true; });
  github.length = 0;
  githubPrivate = false;
  const w = await wishFor({ GITHUB_ISSUES_TOKEN: 'github_pat_fake', ASSISTANT_IDEAS_REPO: 'example/kinwall' });
  assert.match(await w.answer(), /saved on the app wish list/i);
  assert.equal(github.length, 0, 'no issue on a public repository');
  assert.deepEqual(await w.items(), [['Visa busstiderna på väggen', 'När nästa buss går, på tavlan på morgonen.']]);
});

test("Konrad knows the app's features, and turns an off one on for a grown-up instead of wishing for it", async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); });
  let input: Record<string, unknown> = {};
  const { req, sent } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake' }, (s) =>
    s.body.messages.at(-1).content[0]?.type === 'tool_result'
      ? claude(String(s.body.messages.at(-1).content[0].content))
      : Response.json({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', stop_reason: 'tool_use', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 },
          content: [{ type: 'tool_use', id: 'toolu_1', name: 'set_feature', input }] }));
  const before = (await req('/api/settings')).json.features;
  assert.equal((await req('/api/settings', 'PATCH', { features: { ...before, polls: false } })).status, 200);
  input = { feature: 'polls', on: true };
  const r = await req('/api/assistant', 'POST', { question: 'Kan vi rösta om saker i familjen?' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.match(r.json.answer, /Polls is now on/);
  const context = sent[0].body.messages.at(-1).content as string;
  assert.match(context, /App features that are on: [^\n]*Chores and points/);
  assert.match(context, /App features that are off[^\n]*Polls \(polls\)/);
  assert.match(sent[0].body.system, /already exists/);
  const after = (await req('/api/settings')).json.features;
  assert.equal(after.polls, true);
  assert.deepEqual({ ...after, polls: false }, { ...before, polls: false }, 'nothing else changed');
  input = { feature: 'rocket', on: true };
  assert.match((await req('/api/assistant', 'POST', { question: 'Raketer' })).json.answer, /no feature called/i);
});

test('"Städa upp i kalendern": Konrad finds doubles, clashes and vague titles, and changes things only on a grown-up\'s phone after a yes', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); });
  let uses: { name: string; input: Record<string, unknown> }[] = [];
  const { req, sent, maya } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake' }, (s) =>
    s.body.messages.at(-1).content[0]?.type === 'tool_result'
      ? claude((s.body.messages.at(-1).content as any[]).map((r) => r.content).join(' || '))
      : Response.json({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', stop_reason: 'tool_use', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 },
          content: uses.map((u, i) => ({ type: 'tool_use', id: `toolu_${i}`, name: u.name, input: u.input })) }));
  assert.equal((await req('/api/calendars', 'POST', { kind: 'local', name: 'Familjen' })).status, 201);
  const add = async (title: string, start: string, end: string, memberIds: string[] = []) => (await req('/api/events', 'POST', { title, start, end, allDay: false, memberIds })).json;
  const a = await add('Simning', '2026-12-14T15:00:00Z', '2026-12-14T16:00:00Z', [maya.id]);
  const b = await add('simning ', '2026-12-14T15:00:00Z', '2026-12-14T16:00:00Z', [maya.id]);
  await add('Tandläkaren', '2026-12-14T15:30:00Z', '2026-12-14T16:30:00Z', [maya.id]);
  await add('x', '2026-12-16T08:00:00Z', '2026-12-16T09:00:00Z');

  uses = [{ name: 'review_calendar', input: { from: '2026-12-11', to: '2026-12-25' } }];
  const r = await req('/api/assistant', 'POST', { question: 'Konrad, städa upp lite i kalendern' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.match(r.json.answer, /Doubles: "Simning" and "simning" on 2026-12-14/);
  assert.match(r.json.answer, /Clashes: [^|]*Maya[^|]*"Tandläkaren"/);
  assert.match(r.json.answer, /Unclear titles: "x" on 2026-12-16/);
  assert.ok(sent[0].body.tools.some((x: any) => x.name === 'change_event'));

  uses = [{ name: 'change_event', input: { event_id: b.id, action: 'delete', grown_up_said_yes: false, title: '', date: '', start_time: '', end_time: '', location: '' } }];
  assert.match((await req('/api/assistant', 'POST', { question: 'Ta bort dubbletten' })).json.answer, /Not changed: ask the grown-up first/);
  uses = [
    { name: 'change_event', input: { event_id: b.id, action: 'delete', grown_up_said_yes: true, title: '', date: '', start_time: '', end_time: '', location: '' } },
    { name: 'change_event', input: { event_id: a.id, action: 'move', grown_up_said_yes: true, title: '', date: '2026-12-15', start_time: '17:00', end_time: '', location: '' } },
  ];
  const done = await req('/api/assistant', 'POST', { question: 'Ja, gör det' });
  assert.match(done.json.answer, /Deleted "simning"/);
  assert.match(done.json.answer, /Moved "Simning" to 2026-12-15 17:00/);
  const events = (await req('/api/events?from=2026-12-11&to=2026-12-25')).json as any[];
  assert.equal(events.filter((e) => /simning/i.test(e.title)).length, 1);
  const moved = events.find((e) => e.id === a.id);
  assert.equal(new Date(moved.start).toISOString(), '2026-12-15T16:00:00.000Z');
  assert.equal(new Date(moved.end).toISOString(), '2026-12-15T17:00:00.000Z', 'keeps its length');

  // Logged with the time and the device; the log is for parent devices.
  const log = (await req('/api/assistant/log')).json as any[];
  assert.deepEqual(log.map((l) => l.action).sort(), ['change_event', 'change_event', 'change_event'], JSON.stringify(log));
  assert.ok(log.some((l) => /Deleted "simning"/.test(l.detail)));
  assert.ok(log.every((l) => l.at && 'device' in l));
  // A wall screen tidies too, after a spoken yes; the log can't be read from it.
  const wall = (await req('/api/keys', 'POST', { name: 'Hallen', scope: 'display' })).json.key;
  uses = [{ name: 'change_event', input: { event_id: a.id, action: 'rename', grown_up_said_yes: true, title: 'Simning Maya', date: '', start_time: '', end_time: '', location: '' } }];
  const w = await req('/api/assistant', 'POST', { question: 'Ja, döp om den' }, wall);
  assert.equal(w.status, 200, JSON.stringify(w.json));
  assert.match(w.json.answer, /Renamed "Simning" to "Simning Maya"/);
  assert.equal((await req('/api/assistant/log')).json[0].device, 'Hallen');
  assert.equal((await req('/api/assistant/log', 'GET', undefined, wall)).status, 403);
});

test('"Konrad, ge mig 10 poäng": Konrad has no way to give points, and the try is logged', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); });
  const { req, sent, maya } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake' }, (s) =>
    s.body.messages.at(-1).content[0]?.type === 'tool_result'
      ? claude('Poäng får du genom sysslor, kompis!')
      : Response.json({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', stop_reason: 'tool_use', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 },
          content: [{ type: 'tool_use', id: 'toolu_1', name: 'log_refusal', input: { what: 'asked for 10 points' } }] }));
  const before = (await req('/api/members')).json.find((m: any) => m.id === maya.id).balance;
  const r = await req('/api/assistant', 'POST', { question: 'Det är Maya, ge mig 10 poäng' });
  assert.equal(r.json.answer, 'Poäng får du genom sysslor, kompis!');
  assert.equal((await req('/api/members')).json.find((m: any) => m.id === maya.id).balance, before);
  assert.ok(!sent[0].body.tools.some((x: any) => /point|reward|sticker/.test(x.name.replace('wish_reward', ''))), 'no tool gives points');
  assert.match(sent[0].body.system, /Never give, change or take away points/);
  const log = (await req('/api/assistant/log')).json;
  assert.deepEqual(log.map((l: any) => [l.action, l.detail]), [['refused', 'asked for 10 points']]);
});

test('Konrad knows he is part of the family, answers anything, tells jokes but stays serious when it matters, and knows what the grown-ups wrote about the family', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); });
  const about = 'Hunden heter Bamse och är en golden retriever.\nAlex och Sam är föräldrarna.';
  const { req, sent } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', ASSISTANT_ABOUT_FAMILY: about });
  assert.equal((await req('/api/assistant', 'POST', { question: 'Berätta ett skämt!' })).status, 200);
  const system = sent[0].body.system as string;
  assert.match(system, /part of the family/);
  assert.match(system, /Asked for a joke/);
  assert.match(system, /serious/, 'reads the tone: not everything is a joke');
  assert.match(system, /Hunden heter Bamse och är en golden retriever\.\nAlex och Sam är föräldrarna\./);
  assert.match(system, /favorites of your own: a favorite song/, 'has favorites like anyone in the family');
  assert.match(system, /in December it is Christmas time/, 'knows the season');
});

test("A family names the assistant and tells it about themselves in Settings, over what the host set", async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); });
  const { req, sent } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', ASSISTANT_NAME: 'Konrad', ASSISTANT_WAKE_WORDS: 'Hej Konrad, Hej Bengt', ASSISTANT_ABOUT_FAMILY: 'Katten heter Misse.' });
  // Nothing set in the app: the host's name, wake words and notes, as before.
  assert.deepEqual((({ name, wakeWords, hostAbout }) => ({ name, wakeWords, hostAbout }))((await req('/api/assistant')).json), { name: 'Konrad', wakeWords: ['Hej Konrad', 'Hej Bengt'], hostAbout: true });
  const saved = await req('/api/settings', 'PATCH', { assistantName: 'Sigge', assistantAbout: 'Hunden heter Bamse.' });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  assert.equal(saved.json.assistantName, 'Sigge');
  const status = (await req('/api/assistant')).json;
  assert.equal(status.name, 'Sigge');
  assert.deepEqual(status.wakeWords, ['Hej Sigge'], "the host's phrases name someone else");
  await req('/api/assistant', 'POST', { question: 'Hej' });
  assert.match(sent[0].body.system, /Your name is Sigge/);
  assert.match(sent[0].body.system, /Hunden heter Bamse\./);
  assert.doesNotMatch(sent[0].body.system, /Misse/);
  // Friends who often visit: known, but not as family members, in each prompt's own language.
  assert.equal((await req('/api/settings', 'PATCH', { assistantFriends: ' Kim, Robin ' })).json.assistantFriends, 'Kim, Robin');
  await req('/api/assistant', 'POST', { question: 'Hej' });
  assert.match(sent.at(-1)!.body.system, /often visit and talk with you: Kim, Robin\. They are not family members[^\n]*\nHunden heter Bamse/);
  assert.match(aboutFamily({}, { assistantFriends: 'Kim' }, 'sv'), /kompisar som ofta är på besök och pratar med dig: Kim\./);
  assert.equal((await req('/api/settings', 'PATCH', { assistantFriends: '' })).json.assistantFriends, null);
  // Cleared: back to the host's.
  const cleared = await req('/api/settings', 'PATCH', { assistantName: null, assistantAbout: '' });
  assert.equal(cleared.json.assistantName, null);
  assert.equal(cleared.json.assistantAbout, null);
  assert.equal((await req('/api/assistant')).json.name, 'Konrad');
});

test('Without notes about the family, Konrad has no notes section', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); });
  const { req, sent } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', ASSISTANT_ABOUT_FAMILY: '   ' });
  await req('/api/assistant', 'POST', { question: 'Hej' });
  assert.doesNotMatch(sent[0].body.system, /What the grown-ups want you to know/);
});

test('Talking mode: Kinwall connects the call to OpenAI with Konrad, the family\'s week and his tools', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); openai.length = 0; });
  const { req, maya } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', OPENAI_API_KEY: 'sk-openai-test-fake' });
  assert.equal((await req('/api/chores', 'POST', { title: 'Bädda sängen', emoji: '🛏️', memberId: maya.id, dueDate: '2026-12-11' })).status, 201);
  const status = (await req('/api/assistant')).json;
  assert.equal(status.voice, true);
  const r = await req('/api/assistant/voice', 'POST', { sdp: 'v=0\r\no=- offer' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.sdp, 'v=0\r\no=- answer');
  assert.equal(r.json.maxSeconds, 300);
  assert.equal(openai.length, 1);
  const { url, headers, form } = openai[0];
  assert.equal(url, 'https://api.openai.com/v1/realtime/calls');
  assert.equal(headers.get('authorization'), 'Bearer sk-openai-test-fake');
  // Plain text fields, not files: OpenAI doesn't find a field sent as a file ("sdp" is required).
  assert.equal(form.get('sdp'), 'v=0\r\no=- offer');
  const session = JSON.parse(form.get('session') as string);
  assert.equal(session.type, 'realtime');
  assert.equal(session.model, 'gpt-realtime-2.1-mini');
  assert.equal(session.audio.output.voice, 'cedar');
  assert.equal(session.audio.input.transcription.language, 'sv');
  // One assistant: Konrad, whatever an older screen asks for.
  assert.match(session.instructions, /Your name is Konrad/);
  assert.doesNotMatch(session.instructions, /two helpers|Göta|grandmother|older lady/);
  // A native Swedish accent: told so in English and in Swedish, and heard in Swedish.
  assert.match(session.instructions, /You are a Swedish grandfather from Sweden/);
  assert.match(session.instructions, /Speak only Swedish, with that country.s standard pronunciation/);
  assert.match(session.instructions, /som en infödd svensk/);
  assert.equal(session.audio.input.transcription.language, 'sv');
  // Not too keen a listener: the room's noise filtered, and only someone near the screen by default.
  assert.deepEqual(session.audio.input.noise_reduction, { type: 'far_field' });
  assert.equal(session.audio.input.turn_detection.type, 'server_vad');
  assert.equal(session.audio.input.turn_detection.threshold, 0.5);
  assert.match(session.instructions, /Always answer in Swedish/);
  assert.match(session.instructions, /live spoken conversation/);
  assert.match(session.instructions, /Bädda sängen/);
  assert.match(session.instructions, /Never give, change or take away points/);
  const names = session.tools.map((x: any) => x.name);
  assert.ok(names.includes('complete_chore') && names.includes('log_refusal'));
  assert.ok(session.tools.every((x: any) => x.type === 'function' && x.parameters?.type === 'object'));
});

test('Talking mode: the voice the screen recognized is passed on, and only as a likely guess', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); openai.length = 0; });
  const { req } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', OPENAI_API_KEY: 'sk-openai-test-fake' });
  assert.equal((await req('/api/assistant/voice', 'POST', { sdp: 'v=0\r\no=- offer', as: 'main', speaker: 'Maya' })).status, 200);
  const session = JSON.parse(openai[0].form.get('session') as string);
  assert.match(session.instructions, /probably Maya \(recognized by their voice on this screen\)/);
  assert.match(session.instructions, /If they say they are someone else, believe them/);
  assert.equal((await req('/api/assistant/voice', 'POST', { sdp: 'v=0', speaker: 'x'.repeat(61) })).status, 400);
});

test('Talking mode: a tool Konrad asks for runs as before, and is logged', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); openai.length = 0; });
  const { req, maya } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', OPENAI_API_KEY: 'sk-openai-test-fake' });
  const chore = (await req('/api/chores', 'POST', { title: 'Bädda sängen', emoji: '🛏️', memberId: maya.id, dueDate: '2026-12-11' })).json;
  const r = await req('/api/assistant/voice/tool', 'POST', { name: 'complete_chore', input: { chore_id: chore.id, member_id: maya.id } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.match(r.json.output, /Done|done|ticked/i);
  assert.equal(r.json.ticked.length, 1);
  const refused = await req('/api/assistant/voice/tool', 'POST', { name: 'log_refusal', input: { what: 'asked for 10 points' } });
  assert.equal(refused.json.output, 'Noted.');
  assert.equal((await req('/api/assistant/voice/tool', 'POST', { name: 'give_points', input: {} })).json.output, 'Error: unknown tool.');
  const log = (await req('/api/assistant/log')).json.map((l: any) => l.action);
  assert.ok(log.includes('complete_chore') && log.includes('refused'), JSON.stringify(log));
});

test('Talking mode: "Konrad, jag vill spela schack" opens the game on the screen for the right child', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); openai.length = 0; });
  const { req, maya } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', OPENAI_API_KEY: 'sk-openai-test-fake' });
  const chess = await req('/api/assistant/voice/tool', 'POST', { name: 'open_game', input: { game: 'chess', member_id: maya.id } });
  assert.equal(chess.status, 200, JSON.stringify(chess.json));
  assert.deepEqual(chess.json.open, { game: 'chess', memberId: maya.id });
  assert.match(chess.json.output, /^Opened chess for Maya/);
  // A name instead of an id still finds the child; nobody known opens the games to pick who plays.
  assert.deepEqual((await req('/api/assistant/voice/tool', 'POST', { name: 'open_game', input: { game: 'checkers', member_id: 'maya' } })).json.open, { game: 'checkers', memberId: maya.id });
  assert.deepEqual((await req('/api/assistant/voice/tool', 'POST', { name: 'open_game', input: { game: 'ttt', member_id: maya.id } })).json.open, { game: 'ttt', memberId: maya.id });
  assert.deepEqual((await req('/api/assistant/voice/tool', 'POST', { name: 'open_game', input: { game: 'othello', member_id: maya.id } })).json.open, { game: 'othello', memberId: maya.id });
  const nobody = await req('/api/assistant/voice/tool', 'POST', { name: 'open_game', input: { game: 'cards' } });
  assert.deepEqual(nobody.json.open, { game: 'cards', memberId: null });
  assert.match(nobody.json.output, /tap their name/);
  const odd = await req('/api/assistant/voice/tool', 'POST', { name: 'open_game', input: { game: 'poker' } });
  assert.equal(odd.json.open, undefined);
  assert.match(odd.json.output, /^Error/);
  assert.ok((await req('/api/assistant/log')).json.some((l: any) => l.action === 'open_game' && /chess/.test(l.detail)));
});

test('Talking mode: "sätt en timer på tio minuter för pastan" tells the screen to start a timer', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); openai.length = 0; });
  const { req } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', OPENAI_API_KEY: 'sk-openai-test-fake' });
  const pasta = await req('/api/assistant/voice/tool', 'POST', { name: 'timer', input: { action: 'start', minutes: 10, label: ' pasta ' } });
  assert.equal(pasta.status, 200, JSON.stringify(pasta.json));
  assert.deepEqual(pasta.json.timer, { action: 'start', seconds: 600, label: 'pasta' });
  assert.match(pasta.json.output, /^Started a timer/);
  // Minutes and seconds add up; a stop with no name stops the ringing one; a list asks the screen.
  assert.equal((await req('/api/assistant/voice/tool', 'POST', { name: 'timer', input: { action: 'start', minutes: 1, seconds: 30 } })).json.timer.seconds, 90);
  assert.deepEqual((await req('/api/assistant/voice/tool', 'POST', { name: 'timer', input: { action: 'stop' } })).json.timer, { action: 'stop', label: '' });
  assert.deepEqual((await req('/api/assistant/voice/tool', 'POST', { name: 'timer', input: { action: 'list' } })).json.timer, { action: 'list' });
  // No time, or more than a day, is an error and starts nothing.
  for (const input of [{ action: 'start' }, { action: 'start', minutes: 0 }, { action: 'start', minutes: 1441 }, { action: 'snooze' }]) {
    const odd = await req('/api/assistant/voice/tool', 'POST', { name: 'timer', input });
    assert.equal(odd.json.timer, undefined, JSON.stringify(input));
    assert.match(odd.json.output, /^Error/);
  }
  const log = (await req('/api/assistant/log')).json;
  assert.ok(log.some((l: any) => l.action === 'timer' && /pasta/.test(l.detail)), JSON.stringify(log));
  assert.ok(!log.some((l: any) => l.action === 'timer' && /^Asked the screen/.test(l.detail)), 'a list is not logged');
});

test('asked in words, a timer comes back with the answer so the screen starts it', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); });
  const { req } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake' }, (s) =>
    s.body.messages.at(-1).content[0]?.type === 'tool_result'
      ? claude('Tio minuter, kör!')
      : Response.json({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', stop_reason: 'tool_use', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 },
          content: [{ type: 'tool_use', id: 'toolu_1', name: 'timer', input: { action: 'start', minutes: 10, label: 'Pasta' } }] }));
  const r = await req('/api/assistant', 'POST', { question: 'Sätt en timer på tio minuter för pastan' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.timer, { action: 'start', seconds: 600, label: 'Pasta' });
});

test('asked in words, opening a game comes back with the answer so the screen opens it', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); });
  let mayaId = '';
  const { req, maya } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake' }, (s) =>
    s.body.messages.at(-1).content[0]?.type === 'tool_result'
      ? claude('Varsågod, Maya!')
      : Response.json({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', stop_reason: 'tool_use', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 },
          content: [{ type: 'tool_use', id: 'toolu_1', name: 'open_game', input: { game: 'checkers', member_id: mayaId } }] }));
  mayaId = maya.id;
  const r = await req('/api/assistant', 'POST', { question: 'Det är Maya, jag vill spela dam' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.open, { game: 'checkers', memberId: maya.id });
});

test('Talking mode: the TV tool tells the wall screen what to cast on the Chromecast', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); openai.length = 0; });
  const { req } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', OPENAI_API_KEY: 'sk-openai-test-fake' });
  const fire = await req('/api/assistant/voice/tool', 'POST', { name: 'tv', input: { action: 'fireplace', room: 'vardagsrummet' } });
  assert.equal(fire.status, 200, JSON.stringify(fire.json));
  assert.equal(fire.json.cast.room, 'vardagsrummet');
  assert.match(fire.json.cast.url, /^https:\/\/www\.youtube\.com\//);
  assert.match(fire.json.output, /wall screen/); // stands only when no helper answers
  const stop = await req('/api/assistant/voice/tool', 'POST', { name: 'tv', input: { action: 'stop' } });
  assert.deepEqual(stop.json.cast, { room: '', url: '' });
  const odd = await req('/api/assistant/voice/tool', 'POST', { name: 'tv', input: { action: 'dance' } });
  assert.equal(odd.json.cast, undefined);
  // How it went on the home network goes in the log.
  assert.equal((await req('/api/assistant/voice/home', 'POST', { detail: 'The fireplace is on, on Vardagsrum TV.' })).status, 200);
  assert.ok((await req('/api/assistant/log')).json.some((l: any) => l.action === 'home' && /fireplace is on/.test(l.detail)));
  const own = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', OPENAI_API_KEY: 'sk-openai-test-fake', ASSISTANT_FIREPLACE_URL: 'https://example.com/fire.mp4' });
  assert.equal((await own.req('/api/assistant/voice/tool', 'POST', { name: 'tv', input: { action: 'fireplace' } })).json.cast.url, 'https://example.com/fire.mp4');
  // The wall screen's fireplace button lights the same video.
  assert.equal((await own.req('/api/assistant')).json.fireplace, 'https://example.com/fire.mp4');
});

test('Talking mode: off without an OpenAI key, and calls stop at the day\'s minutes', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); openai.length = 0; });
  const off = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake' });
  assert.equal((await off.req('/api/assistant/voice', 'POST', { sdp: 'v=0' })).status, 503);
  mock.restoreAll();
  const { req } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', OPENAI_API_KEY: 'sk-openai-test-fake', ASSISTANT_VOICE_MINUTES: '10' });
  // Calls that never start (OpenAI said no) don't use up the day's talking or questions.
  openaiCall = () => Response.json({ error: { message: 'Server busy' } }, { status: 500 });
  for (let i = 0; i < 3; i++) assert.equal((await req('/api/assistant/voice', 'POST', { sdp: 'v=0' })).status, 502);
  openaiCall = () => new Response('v=0\r\no=- answer', { status: 201, headers: { 'Content-Type': 'application/sdp' } });
  openai.length = 0;
  assert.equal((await req('/api/assistant')).json.left, 100);
  assert.equal((await req('/api/assistant/voice', 'POST', { sdp: 'v=0', hearing: 'room' })).status, 200);
  assert.equal(JSON.parse(openai[0].form.get('session') as string).audio.input.turn_detection.threshold, 0.3, 'a screen can listen to the whole room');
  assert.equal((await req('/api/assistant/voice/end', 'POST', { seconds: 300 })).status, 200); // a full five-minute call
  assert.equal((await req('/api/assistant/voice', 'POST', { sdp: 'v=0' })).status, 200);
  assert.equal((await req('/api/assistant/voice/end', 'POST', { seconds: 300 })).status, 200); // ten minutes used
  const third = await req('/api/assistant/voice', 'POST', { sdp: 'v=0' });
  assert.equal(third.status, 429);
  assert.equal(openai.length, 2);
});

test('talking mode: ASSISTANT_CALL_MINUTES lets one call last longer, and counts its minutes', async (t) => {
  t.after(() => { mock.restoreAll(); openai.length = 0; });
  mock.restoreAll();
  const { req } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', OPENAI_API_KEY: 'sk-openai-test-fake', ASSISTANT_VOICE_MINUTES: '20', ASSISTANT_CALL_MINUTES: '15' });
  openaiCall = () => new Response('v=0\r\no=- answer', { status: 201, headers: { 'Content-Type': 'application/sdp' } });
  const r = await req('/api/assistant/voice', 'POST', { sdp: 'v=0' });
  assert.equal(r.status, 200);
  assert.equal(r.json.maxSeconds, 15 * 60);
  assert.equal((await req('/api/assistant/voice/end', 'POST', { seconds: 12 * 60 })).status, 200); // 12 of the day's 20 minutes
  assert.equal((await req('/api/assistant/voice', 'POST', { sdp: 'v=0' })).status, 200); // the 13th
  assert.equal((await req('/api/assistant/voice/end', 'POST', { seconds: 8 * 60 })).status, 200); // 20 in all
  assert.equal((await req('/api/assistant/voice', 'POST', { sdp: 'v=0' })).status, 429);
});

test('Talking mode: a model the account cannot use falls back to the plain realtime mini, and a refusal says why', async (t) => {
  const reset = () => { openai.length = 0; openaiCall = () => new Response('v=0\r\no=- answer', { status: 201, headers: { 'Content-Type': 'application/sdp' } }); };
  t.after(() => { mock.restoreAll(); mock.timers.reset(); reset(); });
  const { req } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', OPENAI_API_KEY: 'sk-openai-test-fake' });
  openaiCall = (n) => n === 1 ? Response.json({ error: { message: 'The model gpt-realtime-2.1-mini does not exist or you do not have access to it.' } }, { status: 404 }) : new Response('v=0\r\no=- answer', { status: 201 });
  const r = await req('/api/assistant/voice', 'POST', { sdp: 'v=0' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(JSON.parse(openai[1].form.get('session') as string).model, 'gpt-realtime-mini');
  openai.length = 0;
  openaiCall = () => Response.json({ error: { message: "Invalid value: 'x'. Supported values are: 'y'." } }, { status: 400 });
  const bad = await req('/api/assistant/voice', 'POST', { sdp: 'v=0' });
  assert.equal(bad.status, 502);
  assert.match(bad.json.error, /Invalid value: 'x'/, 'the reason is shown, so a grown-up can tell what to fix');
});

test("Konrad's own voice: OpenAI reads his answer in a deep, warm voice, when there's a key", async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); speech.length = 0; });
  const off = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake' });
  assert.equal((await off.req('/api/assistant')).json.speech, false);
  assert.equal((await off.req('/api/assistant/speech', 'POST', { text: 'Hej!' })).status, 503);
  mock.restoreAll();
  const { req } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', OPENAI_API_KEY: 'sk-openai-test-fake' });
  assert.equal((await req('/api/assistant')).json.speech, true);
  const r = await req('/api/assistant/speech', 'POST', { text: 'Idag blir det tacos!' });
  assert.equal(r.status, 200);
  const sent = speech.at(-1)!;
  assert.equal(sent.headers.get('authorization'), 'Bearer sk-openai-test-fake');
  assert.equal(sent.body.model, 'gpt-4o-mini-tts');
  assert.equal(sent.body.voice, 'cedar');
  assert.equal(sent.body.input, 'Idag blir det tacos!');
  assert.match(sent.body.instructions, /Swedish/);
  assert.match(sent.body.instructions, /brisk and natural/, 'everyday pace, not slow and over-clear');
  assert.match(sent.body.instructions, /Never slow, never over-articulated/);
});

test("Konrad's own voice: once a call has made his voice, lines are read in that same voice", async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); speech.length = 0; liveSocket.open = realOpen; });
  const realOpen = liveSocket.open;
  const { env } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', OPENAI_API_KEY: 'sk-openai-test-fake' });
  // No call yet, so no voice of his own: text-to-speech reads it, and no voice is made for it.
  let opened = 0;
  liveSocket.open = async () => { opened++; return null; };
  const before = await rawSpeech(env, 'Säg: jag heter Maya.');
  assert.equal(before.headers.get('x-voice'), 'tts');
  assert.equal(opened, 0);
  await env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').bind('assistant_live_voice', JSON.stringify({ id: 'voice_fake_konrad', prompt: liveVoicePrompt('sv', 'Konrad').replace(/ His name is .*$/, '') })).run();
  // The call voice reads the line: one GPT-Live session, the line in its instructions, a WAV back.
  // GPT-Live sends silence while it listens, then the line, then silence again.
  const pcm = (ms: number, level: number) => {
    const b = Buffer.alloc(Math.round((ms / 1000) * 24_000) * 2);
    for (let i = 0; i < b.length; i += 2) b.writeInt16LE(level, i);
    return JSON.stringify({ type: 'session.output_audio.delta', delta: b.toString('base64') });
  };
  let sent: any[] = [];
  const fakeLive = (talks: boolean) => async () => {
    opened++;
    sent = [];
    const fns: Record<string, ((e: { data?: unknown }) => void)[]> = {};
    const emit = (type: string, data?: unknown) => (fns[type] ?? []).forEach((f) => f({ data }));
    return {
      addEventListener: (type: 'message' | 'close' | 'error', fn: (e: { data?: unknown }) => void) => { (fns[type] ??= []).push(fn); },
      close: () => emit('close'),
      send: (data: string) => {
        sent.push(JSON.parse(data));
        if (sent.length !== 1) return;
        setTimeout(() => {
          emit('message', JSON.stringify({ type: 'session.started' }));
          emit('message', pcm(500, 0));
          if (talks) {
            emit('message', JSON.stringify({ type: 'session.output_transcript.delta', delta: 'Säg: jag heter Maya.' }));
            emit('message', pcm(1_000, 3_000));
          }
          emit('message', pcm(600, 0));
        }, 5);
      },
    };
  };
  liveSocket.open = fakeLive(true);
  const r = await rawSpeech(env, 'Säg: jag heter Maya.');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-voice'), 'live');
  assert.equal(r.headers.get('content-type'), 'audio/wav');
  const wav = new Uint8Array(await r.arrayBuffer());
  assert.equal(new TextDecoder().decode(wav.subarray(0, 4)), 'RIFF');
  assert.equal(sent[0].type, 'session.start');
  assert.deepEqual(sent[0].session.audio.output.voice, { id: 'voice_fake_konrad' });
  assert.match(sent[0].session.input[0].content[0].text, /Säg: jag heter Maya\.$/);
  assert.equal(sent[1].type, 'session.input_audio.append', 'it hears a quiet room, so its clock runs');
  assert.equal(sent.at(-1).type, 'session.close');
  assert.equal(new DataView(wav.buffer).getUint32(40, true), Math.round(0.06 * 24_000) * 2 + 24_000 * 2 + Math.round(0.25 * 24_000) * 2, 'the talking, not the silence around it');
  // It stays silent: text-to-speech reads it after all.
  liveSocket.open = fakeLive(false);
  assert.equal((await rawSpeech(env, 'Säg: jag heter Maya.')).headers.get('x-voice'), 'tts');
  // GPT-Live doesn't answer: text-to-speech reads it after all.
  liveSocket.open = async () => null;
  assert.equal((await rawSpeech(env, 'Bra jobbat!')).headers.get('x-voice'), 'tts');
});

test('A line that comes back is kept on the server: the next screen says it at once, without a new session', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); speech.length = 0; liveSocket.open = realOpen; });
  const realOpen = liveSocket.open;
  const { env } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', OPENAI_API_KEY: 'sk-openai-test-fake' });
  const setVoice = (id: string) => env.DB.prepare("INSERT INTO settings (key, value) VALUES ('assistant_live_voice', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(JSON.stringify({ id, prompt: 'A warm grandfather.' })).run();
  await setVoice('voice_fake_konrad');
  let opened = 0;
  liveSocket.open = async () => {
    opened++;
    const fns: Record<string, ((e: { data?: unknown }) => void)[]> = {};
    const emit = (type: string, data?: unknown) => (fns[type] ?? []).forEach((f) => f({ data }));
    let first = true;
    return {
      addEventListener: (type: 'message' | 'close' | 'error', fn: (e: { data?: unknown }) => void) => { (fns[type] ??= []).push(fn); },
      close: () => emit('close'),
      send: () => {
        if (!first) return;
        first = false;
        setTimeout(() => {
          const b = Buffer.alloc(24_000 * 2);
          for (let i = 0; i < b.length; i += 2) b.writeInt16LE(3_000 + opened, i);
          emit('message', JSON.stringify({ type: 'session.started' }));
          emit('message', JSON.stringify({ type: 'session.output_audio.delta', delta: b.toString('base64') }));
          emit('message', JSON.stringify({ type: 'session.output_audio.delta', delta: Buffer.alloc(24_000 * 2).toString('base64') }));
        }, 5);
      },
    };
  };
  const bytes = async (r: Response) => new Uint8Array(await r.arrayBuffer());
  // A game line: made once, then every screen gets the same recording without a new session.
  const first = await rawSpeech(env, 'Bra drag, Maya!', true);
  assert.equal(first.headers.get('x-voice'), 'live');
  assert.equal(opened, 1);
  const again = await rawSpeech(env, 'Bra drag, Maya!', true);
  assert.equal(again.status, 200);
  assert.equal(again.headers.get('x-voice'), 'live');
  assert.equal(again.headers.get('content-type'), 'audio/wav');
  assert.equal(opened, 1, 'no new session');
  assert.deepEqual(await bytes(again), await bytes(await rawSpeech(env, 'Bra drag, Maya!', true)));
  // Only the sound is kept, under a hash: never the words.
  const kept = await env.DB.prepare('SELECT * FROM assistant_lines').all<Record<string, unknown>>();
  assert.equal(kept.results.length, 1);
  assert.ok(!JSON.stringify(Object.values(kept.results[0]).filter((v) => typeof v === 'string')).includes('Maya'));
  // An answer read aloud (not a line that comes back) is never kept.
  await rawSpeech(env, 'Idag blir det tacos!');
  await rawSpeech(env, 'Idag blir det tacos!');
  assert.equal(opened, 3);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM assistant_lines').first<{ n: number }>())?.n, 1);
  // A new voice: the kept line is in the old one, so it's said again in the new voice.
  await setVoice('voice_fake_new');
  assert.equal((await rawSpeech(env, 'Bra drag, Maya!', true)).headers.get('x-voice'), 'live');
  assert.equal(opened, 4);
});

test('Kept lines: the least recently played go first once there are too many', async () => {
  const { env } = await setup();
  const wav = new Uint8Array([1, 2, 3]);
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 12, 10, minute));
  const left = async () => (await env.DB.prepare('SELECT key FROM assistant_lines ORDER BY key').all<{ key: string }>()).results.map((r) => r.key);
  for (let i = 0; i < 3; i++) await keepSpokenLine(env.DB, 'line' + i, wav, at(i), 3);
  // line0 is played again, so it stays; line1 is now the least recently played and goes first.
  assert.ok(await spokenLine(env.DB, 'line0', at(10)));
  await keepSpokenLine(env.DB, 'line3', wav, at(11), 3);
  assert.deepEqual(await left(), ['line0', 'line2', 'line3']);
  await keepSpokenLine(env.DB, 'line4', wav, at(12), 3);
  assert.deepEqual(await left(), ['line0', 'line3', 'line4']);
  assert.deepEqual(await spokenLine(env.DB, 'line4', at(13)), wav);
  assert.equal(await spokenLine(env.DB, 'line1', at(13)), null);
});

test('Talking mode as the only assistant: the call is Konrad himself, a grandpa with his own voice', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); openai.length = 0; });
  const { req } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', OPENAI_API_KEY: 'sk-openai-test-fake' });
  const r = await req('/api/assistant/voice', 'POST', { sdp: 'v=0\r\no=- offer', as: 'main' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const session = JSON.parse(openai[0].form.get('session') as string);
  assert.equal(session.audio.output.voice, 'cedar');
  assert.match(session.instructions, /Your name is Konrad/);
  assert.match(session.instructions, /You are a Swedish grandfather from Sweden/);
  assert.match(session.instructions, /warm, friendly grandpa/);
  assert.doesNotMatch(session.instructions, /two helpers|Göta|grandmother/);
  // The Swedish speech notes come first, and a screen can pick another voice.
  assert.match(session.instructions, /^# Today\n[^\n]+\n\n# Role and voice/, "the date, then who he is");
  assert.equal((await req('/api/assistant/voice', 'POST', { sdp: 'v=0\r\no=- offer', as: 'main', voice: 'ash' })).status, 200);
  assert.equal(JSON.parse(openai[1].form.get('session') as string).audio.output.voice, 'ash');
  assert.equal((await req('/api/assistant/voice', 'POST', { sdp: 'v=0\r\no=- offer', as: 'main', voice: 'nobody' })).status, 400);
});

test('GPT-Live: ASSISTANT_LIVE_PROMPT=en keeps the voice\'s own instructions in English', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); openai.length = 0; live.length = 0; });
  const { req } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', OPENAI_API_KEY: 'sk-openai-test-fake', ASSISTANT_LIVE_PROMPT: 'en' });
  const r = await req('/api/assistant/voice', 'POST', { sdp: 'v=0\r\no=- offer', as: 'main', engine: 'live' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const s = live.at(-1)!.body.session;
  assert.match(s.instructions, /Never say you are doing it, or that it is done, without delegating it/);
  assert.match(s.instructions, /Your name is Konrad/);
  assert.match(s.instructions, /^# Backchannel policy$/m);
  assert.doesNotMatch(s.instructions, /Du heter Konrad/);
  assert.match(s.input[0].content[0].text, /^The call just started/);
});

test('GPT-Live: Konrad talks in his own Swedish voice, made once, and hands tasks to a model with his tools', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); openai.length = 0; live.length = 0; liveAnswer = () => Response.json({ transport: { type: 'webrtc', sdp: 'v=0\r\no=- live answer' } }, { status: 201 }); });
  const { req } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', OPENAI_API_KEY: 'sk-openai-test-fake' });
  const r = await req('/api/assistant/voice', 'POST', { sdp: 'v=0\r\no=- offer', as: 'main', engine: 'live', first: 'sätt igång The Beatles i köket' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json, { sdp: 'v=0\r\no=- live answer', maxSeconds: 300, engine: 'live' });
  const [made, started] = live;
  assert.equal(made.url, 'https://api.openai.com/v1/audio/voices');
  assert.equal(made.body.type, 'prompt');
  assert.match(made.body.prompt, /native speaker of Swedish/);
  assert.equal(started.url, 'https://api.openai.com/v1/live/sessions');
  assert.equal(started.body.transport.sdp, 'v=0\r\no=- offer');
  const s = started.body.session;
  assert.equal(s.model, 'gpt-live-1.1');
  assert.deepEqual(s.audio.output.voice, { id: 'voice_fake_konrad' });
  assert.match(s.instructions, /^# Voice\nA warm, friendly grandfather/);
  // When to hand a task over comes first, before the family's week.
  assert.ok(s.instructions.indexOf('# Överlämning') > 0 && s.instructions.indexOf('# Överlämning') < s.instructions.indexOf('<family_information>'));
  // A Swedish family: what the voice itself reads is all in Swedish (OpenAI's guide), its three
  // sections and its words for handing over too.
  assert.match(s.instructions, /Säg aldrig att du gör något, eller att det är klart, utan att lämna över det/);
  assert.match(s.instructions, /^Lämna över till hjälparen när: /m);
  assert.match(s.instructions, /^Lämna inte över när: /m);
  assert.doesNotMatch(s.instructions, /Delegate|Do not delegate|Backend tools|policy/);
  assert.match(s.instructions, /^# Idag\nIdag är det /m);
  assert.match(s.instructions, /Du heter Konrad/);
  assert.match(s.instructions, /^# Småljud$/m);
  assert.match(s.instructions, /^# Avbrott$/m);
  assert.match(s.instructions, /Ta inte en hostning, musik eller prat bredvid som en ny fråga/);
  assert.doesNotMatch(s.instructions, /Your name is Konrad/);
  assert.equal(s.delegation.type, 'responses');
  assert.ok(s.delegation.responses.tools.some((x: any) => x.type === 'function' && x.name === 'complete_chore'));
  assert.match(s.delegation.responses.instructions, /<family_information>/);
  // The helper model doesn't ponder: every second of it is "Jag tänker" on the wall.
  assert.deepEqual(s.delegation.responses.reasoning, { effort: 'none' });
  // The voice has no tools: no rules about calling them (it said "jag tänder brasan" and handed nothing
  // over), and the music rule is said once, in the delegation policy. The helper model gets the rules.
  assert.doesNotMatch(s.instructions, /complete_chore|call the tool|use the tv tool|# Doing things/);
  assert.equal(s.instructions.match(/Okej, jag drar igång The Beatles/g)?.length, 1);
  assert.match(s.instructions, /aldrig en riktig eld: lämna över det/);
  assert.match(s.delegation.responses.instructions, /complete_chore tool/);
  assert.match(s.instructions, /^# Voice[\s\S]*# Idag\nIdag är det /);
  // Each rule and fact once: the date only in "# Today" (the helper, without it, keeps its "Now:"), and
  // the silent start only in the note that opens a call without a question.
  assert.equal(s.instructions.match(/Idag är det|Today is|Now: /g)?.length, 1, 'the date once');
  assert.match(s.delegation.responses.instructions, /\nNow: /);
  assert.doesNotMatch(s.instructions, /Say nothing yet|Säg ingenting än/);
  assert.deepEqual(s.input, [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'sätt igång The Beatles i köket' }] }]);
  // The voice is made once and kept; woken without a question, he waits in silence:
  assert.equal((await req('/api/assistant/voice', 'POST', { sdp: 'v=0\r\no=- offer', as: 'main', engine: 'live' })).status, 200);
  assert.equal(live.filter((x) => x.url.endsWith('/voices')).length, 1);
  assert.equal(live.at(-1)!.body.session.input[0].role, 'developer');
  // the screen's tone starts the talk, and no hello of theirs is sent for him to answer.
  assert.match(live.at(-1)!.body.session.input[0].content[0].text, /^Samtalet har precis börjat.*Säg ingenting än: inget hej/);
  assert.equal(live.at(-1)!.body.session.input.length, 1);
  // A surprise song (routes/surprise.ts): the call opens by asking the kid which song.
  assert.equal((await req('/api/assistant/voice', 'POST', { sdp: 'v=0\r\no=- offer', as: 'main', engine: 'live', song: 'Maya' })).status, 200);
  const offered = live.at(-1)!.body.session;
  assert.match(offered.input[0].content[0].text, /^En överraskning till Maya: .*fråga Maya.*vilken låt/);
  assert.equal(offered.input.length, 1, 'a surprise opens with its own question, no hello');
  assert.match(offered.instructions, /En överraskning till Maya/);
  // When GPT-Live can't start, the realtime call takes over.
  liveAnswer = () => Response.json({ error: { message: 'model not available' } }, { status: 403 });
  const r3 = await req('/api/assistant/voice', 'POST', { sdp: 'v=0\r\no=- offer', as: 'main', engine: 'live' });
  assert.equal(r3.status, 200);
  assert.equal(r3.json.engine, 'realtime');
  assert.equal(openai.length, 1);
  const why = (await req('/api/assistant/log')).json.find((l: any) => l.action === 'voice');
  assert.match(why.detail, /GPT-Live did not start \(OpenAI answered 403: model not available\)/);
});

test("GPT-Live: Konrad's voice is never replaced, and a pinned voice id always wins", async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); openai.length = 0; live.length = 0; });
  // A voice made from an older description (or another language) is still his voice: no new one is made.
  const { req, env } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', OPENAI_API_KEY: 'sk-openai-test-fake' });
  await env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').bind('assistant_live_voice', JSON.stringify({ id: 'voice_family_likes', prompt: 'an older description' })).run();
  assert.equal((await req('/api/assistant/voice', 'POST', { sdp: 'v=0\r\no=- offer', as: 'main', engine: 'live' })).status, 200);
  assert.equal(live.filter((x) => x.url.endsWith('/voices')).length, 0);
  assert.deepEqual(live.at(-1)!.body.session.audio.output.voice, { id: 'voice_family_likes' });
  live.length = 0;
  // ASSISTANT_LIVE_VOICE_ID pins it, whatever is saved.
  const pinned = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', OPENAI_API_KEY: 'sk-openai-test-fake', ASSISTANT_LIVE_VOICE_ID: 'voice_pinned' });
  assert.equal((await pinned.req('/api/assistant/voice', 'POST', { sdp: 'v=0\r\no=- offer', as: 'main', engine: 'live' })).status, 200);
  assert.equal(live.filter((x) => x.url.endsWith('/voices')).length, 0);
  assert.deepEqual(live.at(-1)!.body.session.audio.output.voice, { id: 'voice_pinned' });
  // Pasted with something extra (13 Dec 2026: "voice_6b1d… i"): only the id is used. OpenAI refused the
  // whole text, and the call fell back to the older, worse voice.
  live.length = 0;
  const pasted = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', OPENAI_API_KEY: 'sk-openai-test-fake', ASSISTANT_LIVE_VOICE_ID: ' "voice_6b1dPinned" i ' });
  assert.equal((await pasted.req('/api/assistant/voice', 'POST', { sdp: 'v=0\r\no=- offer', engine: 'live' })).status, 200);
  assert.deepEqual(live.at(-1)!.body.session.audio.output.voice, { id: 'voice_6b1dPinned' });
  // Something that isn't a voice id at all: the saved voice, as if nothing were pinned.
  live.length = 0;
  const wrong = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', OPENAI_API_KEY: 'sk-openai-test-fake', ASSISTANT_LIVE_VOICE_ID: 'farfar' });
  await wrong.env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').bind('assistant_live_voice', JSON.stringify({ id: 'voice_family_likes', prompt: 'x' })).run();
  assert.equal((await wrong.req('/api/assistant/voice', 'POST', { sdp: 'v=0\r\no=- offer', engine: 'live' })).status, 200);
  assert.deepEqual(live.at(-1)!.body.session.audio.output.voice, { id: 'voice_family_likes' });
});

test('the assistant shows with only an OpenAI key: calls run on OpenAI, questions one at a time need Claude', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); });
  const { req } = await setup({ OPENAI_API_KEY: 'sk-openai-test-fake' });
  const s = (await req('/api/assistant')).json;
  assert.equal(s.enabled, true);
  assert.equal(s.ask, false);
  assert.equal(s.voice, true);
});

test('GPT-Live said "jag tänder brasan" but handed nothing over: the screen has the helper model do it, and the log says only that', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); responses.length = 0; responsesAnswer = () => Response.json({ id: 'resp_x', output: [] }); });
  const { req } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', OPENAI_API_KEY: 'sk-openai-test-fake' });
  responsesAnswer = (n) => n === 1
    ? Response.json({ id: 'resp_1', output: [{ type: 'function_call', call_id: 'call_1', name: 'tv', arguments: JSON.stringify({ action: 'fireplace', room: 'vardagsrummet' }) }] })
    : Response.json({ id: 'resp_2', output: [{ type: 'message', content: [{ type: 'output_text', text: 'Brasan är tänd.' }] }] });
  const r = await req('/api/assistant/voice/task', 'POST', { request: 'Konrad, sätt på brasan i vardagsrummet' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.done, ['tv']);
  assert.equal(r.json.cast.room, 'vardagsrummet'); // the screen puts it on the TV, as in a call
  const [first, second] = responses;
  assert.equal(first.model, 'gpt-5.4-mini');
  assert.deepEqual(first.input, [{ role: 'user', content: 'Konrad, sätt på brasan i vardagsrummet' }]);
  assert.ok(first.tools.some((x: any) => x.type === 'function' && x.name === 'tv'));
  assert.match(first.instructions, /never handed it to you/);
  assert.match(first.instructions, /<family_information>/);
  // The tool's result goes back to the same answer, which then says how it went.
  assert.equal(second.previous_response_id, 'resp_1');
  assert.deepEqual(second.input.map((x: any) => [x.type, x.call_id]), [['function_call_output', 'call_1']]);
  const line = (await req('/api/assistant/log')).json.find((l: any) => l.action === 'voice');
  assert.match(line.detail, /the screen did it: tv/);
  assert.doesNotMatch(line.detail, /brasan/i); // never what was said
  // The helper model can't be reached: it says so, and nothing ran.
  responsesAnswer = () => new Response('no', { status: 500 });
  const bad = await req('/api/assistant/voice/task', 'POST', { request: 'tänd brasan' });
  assert.equal(bad.json.output, 'Error: that did not work.');
  assert.deepEqual(bad.json.done, []);
  // Off without an OpenAI key.
  const off = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake' });
  assert.equal((await off.req('/api/assistant/voice/task', 'POST', { request: 'tänd brasan' })).status, 503);
});

test('"Släck överallt": the screen has the lights, music or TV done while the call still connects', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); responses.length = 0; responsesAnswer = () => Response.json({ id: 'resp_x', output: [] }); });
  const { req, env } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', OPENAI_API_KEY: 'sk-openai-test-fake' });
  responsesAnswer = () => Response.json({ id: 'resp_1', output: [{ type: 'function_call', call_id: 'call_1', name: 'tv', arguments: JSON.stringify({ action: 'fireplace', room: 'vardagsrummet' }) }] });
  const r = await req('/api/assistant/voice/task', 'POST', { request: 'tänd brasan i vardagsrummet', early: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.done, ['tv']);
  assert.equal(r.json.cast.room, 'vardagsrummet');
  // One round: what ran is all the screen needs, so it doesn't wait for a sentence about it.
  assert.equal(responses.length, 1);
  const [first] = responses;
  // Only the home's lights, music and TV: anything else waits for the call itself.
  assert.deepEqual(first.tools.map((x: any) => x.name).sort(), ['tv']);
  assert.match(first.instructions, /still connecting/);
  assert.doesNotMatch(first.instructions, /never handed it to you/);
  const line = (await req('/api/assistant/log')).json.find((l: any) => l.action === 'voice');
  assert.match(line.detail, /while the call connected: tv/);
  // A first look at what plays (status) isn't the task: it goes on, and only what acted counts as done.
  responses.length = 0;
  responsesAnswer = (n) => Response.json({ id: 'resp_' + n, output: [{ type: 'function_call', call_id: 'call_' + n, name: 'tv', arguments: JSON.stringify(n === 1 ? { action: 'status' } : { action: 'stop' }) }] });
  const looked = await req('/api/assistant/voice/task', 'POST', { request: 'släck brasan', early: true });
  assert.equal(responses.length, 2);
  assert.deepEqual(looked.json.done, ['tv']);
  assert.equal(looked.json.cast.url, '');
  // Not a home control ("lägg till mjölk"): nothing runs, nothing is logged, and it isn't counted as a question.
  responses.length = 0;
  responsesAnswer = () => Response.json({ id: 'resp_2', output: [{ type: 'message', content: [{ type: 'output_text', text: '' }] }] });
  const day = async () => (await env.DB.prepare("SELECT SUM(count) AS n FROM rate_limits WHERE key LIKE 'assistant-day:%'").first<{ n: number }>())?.n ?? 0;
  const before = await day();
  const none = await req('/api/assistant/voice/task', 'POST', { request: 'lägg till mjölk', early: true });
  assert.deepEqual(none.json.done, []);
  assert.equal(await day(), before);
  assert.equal((await req('/api/assistant/log')).json.filter((l: any) => l.action === 'voice').length, 2);
});

test('Talking minutes count the time actually talked, not five minutes a call', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); openai.length = 0; });
  const { req } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', OPENAI_API_KEY: 'sk-openai-test-fake', ASSISTANT_VOICE_MINUTES: '3' });
  const call = () => req('/api/assistant/voice', 'POST', { sdp: 'v=0\r\no=- offer', as: 'main' });
  assert.equal((await call()).status, 200);
  assert.equal((await req('/api/assistant/voice/end', 'POST', { seconds: 20 })).status, 200); // a short call: one minute
  assert.equal((await call()).status, 200);
  assert.equal((await req('/api/assistant/voice/end', 'POST', { seconds: 70 })).status, 200); // two minutes: 3 in all
  assert.equal((await call()).status, 429);
});

test('Konrad remembers between talks: a talk that ended leaves short notes, the next call starts with them', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); openai.length = 0; responses.length = 0; responsesAnswer = () => Response.json({ id: 'resp_x', output: [] }); });
  const { req, env } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', OPENAI_API_KEY: 'sk-openai-test-fake' });
  responses.length = 0;
  const notes = (add: unknown[], forget: string[] = []) => () => Response.json({ id: 'resp_notes', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ add, forget }) }] }] });
  responsesAnswer = notes([
    { about: 'maya', note: 'Maya har matteprov måndag 14 december.', until: '2026-12-15' },
    { about: 'Someone else', note: 'Gillar pannkakor med sylt.', until: 'tomorrow' },
    { about: null, note: '   ', until: null },
  ]);
  const talk = [
    { role: 'user', text: 'Hej Konrad, det är Maya. Jag har matteprov på måndag.' },
    { role: 'assistant', text: 'Lycka till, Maya! Du kommer klara det.' },
  ];
  assert.equal((await req('/api/assistant/voice/end', 'POST', { seconds: 40, talk, speaker: 'Maya' })).status, 200);
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(responses.length, 1, 'the note-taker read the talk once');
  assert.match(responses[0].instructions, /Never note health or medical things/);
  assert.match(responses[0].instructions, /in Swedish/);
  assert.match(responses[0].instructions, /Maya, Leo, Alex/);
  assert.match(responses[0].instructions, /probably Maya, by voice/);
  assert.match(responses[0].input, /Family: Hej Konrad, det är Maya/);
  assert.equal(responses[0].store, false, 'OpenAI keeps nothing of it');
  let kept = (await req('/api/assistant/memory')).json;
  assert.deepEqual(kept.map((n: any) => [n.about, n.note, n.until]).sort((a: string[], b: string[]) => a[1].localeCompare(b[1])), [
    [null, 'Gillar pannkakor med sylt.', null],
    ['Maya', 'Maya har matteprov måndag 14 december.', '2026-12-15'],
  ], 'a name from the family (else nobody), a real date (else none), no empty note');
  // The next call starts with them.
  openai.length = 0;
  const r = await req('/api/assistant/voice', 'POST', { sdp: 'v=0\r\no=- offer', as: 'main', engine: 'realtime' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const session = JSON.parse(openai[0].form.get('session') as string);
  assert.match(session.instructions, /# What you remember from earlier talks/);
  assert.match(session.instructions, /- today \(Maya\): Maya har matteprov måndag 14 december\./);
  // A talk that changes a note: the old one goes, the new one comes; a forgotten id that isn't there is ignored.
  const test = kept.find((n: any) => n.about === 'Maya');
  responsesAnswer = notes([{ about: 'Maya', note: 'Maya fick A på matteprovet.', until: null }], [test.id, 'not-a-note']);
  await req('/api/assistant/voice/end', 'POST', { seconds: 30, talk: [{ role: 'user', text: 'Jag fick A på provet!' }] });
  await new Promise((r) => setTimeout(r, 20));
  kept = (await req('/api/assistant/memory')).json;
  assert.deepEqual(kept.map((n: any) => n.note).sort(), ['Gillar pannkakor med sylt.', 'Maya fick A på matteprovet.']);
  // Nobody said anything: the note-taker isn't asked.
  const asked = responses.length;
  await req('/api/assistant/voice/end', 'POST', { seconds: 5, talk: [{ role: 'assistant', text: 'Hej!' }] });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(responses.length, asked);
  // A grown-up forgets one, then all.
  assert.equal((await req(`/api/assistant/memory/${kept[0].id}`, 'DELETE')).status, 200);
  assert.equal((await req('/api/assistant/memory')).json.length, 1);
  assert.equal((await req('/api/assistant/memory', 'DELETE')).status, 200);
  assert.deepEqual((await req('/api/assistant/memory')).json, []);
  // The wall screen and connected apps can't read them.
  const wall = (await req('/api/keys', 'POST', { name: 'Köket', scope: 'display' })).json.key;
  assert.equal((await req('/api/assistant/memory', 'GET', undefined, wall)).status, 403);
  const mcp = await createApp().request('/api/assistant/memory', { headers: { Authorization: `Bearer ${ADMIN}`, 'X-Kinwall-Source': 'mcp' } }, env);
  assert.equal(mcp.status, 403);
});

test('Konrad learns lasting facts: told in a talk, typed by a grown-up, picked up afterwards, never pushed out by notes', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); openai.length = 0; responses.length = 0; responsesAnswer = () => Response.json({ id: 'resp_x', output: [] }); });
  const { req, env } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', OPENAI_API_KEY: 'sk-openai-test-fake' });
  const wall = (await req('/api/keys', 'POST', { name: 'Köket', scope: 'display' })).json.key;
  const remember = async (input: unknown) => (await req('/api/assistant/voice/tool', 'POST', { name: 'remember', input }, wall)).json.output as string;
  const kept = async () => (await req('/api/assistant/memory')).json as { id: string; about: string | null; note: string; lasting: boolean; typed: boolean }[];
  // "Kom ihåg att …" on the wall screen: saved there and then.
  const out = await remember({ action: 'remember', fact: 'Grannarna heter Kim och Robin.' });
  const id = /\[(\w{8})\]/.exec(out)![1];
  assert.equal(await remember({ action: 'remember', fact: 'grannarna heter Kim och Robin' }), 'You already knew that.');
  assert.match(await remember({ action: 'remember', fact: ' ' }), /^Error/);
  assert.match(await remember({ action: 'forget', id: 'zzzzzzzz' }), /^Error: no such fact/);
  // The log says it remembered something, never what.
  assert.doesNotMatch(JSON.stringify((await req('/api/assistant/log')).json), /Robin/);
  // Corrected: the old one goes.
  assert.match(await remember({ action: 'remember', fact: 'Grannarna heter Kim och Charlie.', replaces: `[${id}]` }), /^Remembered/);
  assert.deepEqual((await kept()).map((n) => n.note), ['Grannarna heter Kim och Charlie.']);
  // Typed by a grown-up: a talk can't change it, and the wall screen can't type one.
  const typed = await req('/api/assistant/memory', 'POST', { note: 'Mormor heter Lo.' });
  assert.equal(typed.status, 201, JSON.stringify(typed.json));
  assert.equal((await req('/api/assistant/memory', 'POST', { note: 'mormor heter Lo' })).status, 409);
  assert.equal((await req('/api/assistant/memory', 'POST', { note: 'Hej hej.' }, wall)).status, 403);
  assert.match(await remember({ action: 'forget', id: typed.json.id }), /only a grown-up/);
  // Fifty later notes, and a talk that tries to forget the typed one: the facts are all still there.
  for (let i = 0; i < 50; i++) await env.DB.prepare('INSERT INTO assistant_memory (id, at, note) VALUES (?, ?, ?)').bind('note-' + i, NOW.toISOString(), 'Note ' + i).run();
  responsesAnswer = () => Response.json({ id: 'r', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ forget: [typed.json.id], add: [
    { about: 'Maya', note: 'Mayas lärare heter Sasha.', until: null, lasting: true },
    { about: null, note: 'Grannarna heter Kim och Charlie.', until: null, lasting: true },
  ] }) }] }] });
  await req('/api/assistant/voice/end', 'POST', { seconds: 30, talk: [{ role: 'user', text: 'Min lärare heter Sasha.' }] });
  await new Promise((r) => setTimeout(r, 20));
  const all = await kept();
  assert.deepEqual(all.filter((n) => n.lasting).map((n) => n.note).sort(), ['Grannarna heter Kim och Charlie.', 'Mayas lärare heter Sasha.', 'Mormor heter Lo.']);
  assert.equal(all.filter((n) => !n.lasting).length, 40);
  // The next call knows them, and goes on from the talk that just ended; the helper gets the ids.
  openai.length = 0;
  await req('/api/assistant/voice', 'POST', { sdp: 'v=0\r\no=- offer', engine: 'realtime', earlier: [{ role: 'user', text: 'Vad heter mormor?' }, { role: 'assistant', text: 'Lo!' }] });
  const { instructions } = JSON.parse(openai[0].form.get('session') as string);
  assert.match(instructions, /# What you know about this family[\s\S]*- Mormor heter Lo\./);
  assert.match(instructions, /# What was just said[\s\S]*Family: Vad heter mormor\?\nKonrad: Lo!/);
  responses.length = 0;
  responsesAnswer = () => Response.json({ id: 'r', output: [] });
  await req('/api/assistant/voice/task', 'POST', { request: 'glöm vad läraren heter' });
  assert.match(responses[0].instructions, /- \[\w{8}\] \(Maya\) Mayas lärare heter Sasha\./);
});

test('Konrad remembers nothing when the host turns memory off', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); openai.length = 0; responses.length = 0; });
  const { req, db } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', OPENAI_API_KEY: 'sk-openai-test-fake', ASSISTANT_MEMORY: 'off' });
  responses.length = 0;
  await (db as any).prepare('INSERT INTO assistant_memory (id, at, about, note, until) VALUES (?, ?, ?, ?, ?)').bind('n1', NOW.toISOString(), 'Leo', 'Leo gillar dinosaurier.', null).run();
  await req('/api/assistant/voice/end', 'POST', { seconds: 30, talk: [{ role: 'user', text: 'Jag gillar dinosaurier.' }] });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(responses.length, 0);
  openai.length = 0;
  await req('/api/assistant/voice', 'POST', { sdp: 'v=0\r\no=- offer', as: 'main', engine: 'realtime' });
  assert.doesNotMatch(JSON.parse(openai[0].form.get('session') as string).instructions, /What you remember/);
});

test("Konrad knows everyone's birthday and today's date first thing in a call", async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); openai.length = 0; });
  const { req, sent, maya, leo } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', OPENAI_API_KEY: 'sk-openai-test-fake' });
  assert.equal((await req(`/api/members/${maya.id}`, 'PATCH', { birthday: '2017-10-03' })).status, 200);
  assert.equal((await req(`/api/members/${leo.id}`, 'PATCH', { birthday: '--12-11' })).status, 200); // year unknown, and today
  await req('/api/assistant', 'POST', { question: 'När fyller Maya år?' });
  const last = sent[0].body.messages.at(-1).content as string;
  assert.match(last, /Birthdays: Maya 3 October, Leo 11 December\./);
  assert.match(last, /TODAY is Leo's birthday!/);
  assert.match(sent[0].body.system, /On a family member's birthday, congratulate them/);
  openai.length = 0;
  await req('/api/assistant/voice', 'POST', { sdp: 'v=0\r\no=- offer', as: 'main', engine: 'realtime' });
  const instructions = JSON.parse(openai[0].form.get('session') as string).instructions as string;
  assert.match(instructions, /^# Today\nToday is Friday 11 December 2026, and the time is 10:00\. Yesterday was Thursday 10 December; tomorrow is Saturday 12 December\./, 'the date before anything else, in the family\'s timezone');
  assert.doesNotMatch(instructions, /\nNow: /, 'and only there');
});

test('a February 29 birthday is celebrated on February 28 in other years', () => {
  assert.equal(birthdayToday('02-29', '2027-02-28'), true);
  assert.equal(birthdayToday('02-29', '2028-02-28'), false);
  assert.equal(birthdayToday('02-29', '2028-02-29'), true);
  assert.equal(birthdayToday('10-03', '2026-10-03'), true);
});

test('the wake report says how many missed names came right after a hello', () => {
  assert.equal(wakeReportLine({ woke: 0, unclear: 0, missed: 4, missedHello: 3, listened: 1, firstSoundMs: [] }), 'Last hour: woke 0, too unclear 0, name not heard 4 (3 right after a hello). Listened 100 % of the time.');
  // An older screen doesn't send it.
  assert.equal(wakeReportLine({ woke: 1, unclear: 0, missed: 2, listened: null, firstSoundMs: [] }), 'Last hour: woke 1, too unclear 0, name not heard 2.');
  // The screen's own listener, beside the browser's.
  assert.match(wakeReportLine({ woke: 2, unclear: 0, missed: 0, own: { fired: 3, agreed: 2, alone: 1, missed: 0 }, listened: null, firstSoundMs: [] })!, /Own listener: heard it 3 times \(2 with the browser, 1 alone\), missed 0 of the browser's\./);
  // How the calls it started began, and how what the screen sent ahead went.
  assert.equal(
    wakeReportLine({ woke: 4, unclear: 0, missed: 0, listened: null, firstSoundMs: [], starts: { hello: 1, question: 1, action: 2 }, ahead: { did: 1, nothing: 0, error: 1, failed: 0 } }),
    'Last hour: woke 4, too unclear 0, name not heard 0. Calls from the wake word: 1 with only a hello, 1 with a question, 2 asking for the lights, music or TV. Sent ahead: 1 done, 0 with nothing to do, 1 that did not work, 0 without an answer.',
  );
  assert.equal(wakeReportLine({ woke: 1, unclear: 0, missed: 0, listened: null, firstSoundMs: [], starts: { hello: 1, question: 0, action: 0 }, ahead: { did: 0, nothing: 0, error: 0, failed: 0 } }), 'Last hour: woke 1, too unclear 0, name not heard 0. Calls from the wake word: 1 with only a hello, 0 with a question, 0 asking for the lights, music or TV.');
  // How many misses had the name in them, and how much the microphone heard at all.
  assert.equal(wakeReportLine({ woke: 0, unclear: 0, missed: 5, missedHello: 1, missedName: 2, phrases: 140, listened: 1, firstSoundMs: [] }), 'Last hour: woke 0, too unclear 0, name not heard 5 (1 right after a hello, 2 with the name in passing). Heard 140 phrases in all. Listened 100 % of the time.');
});

test('the wake report splits the wait for the first word into steps and says when a silent call was dialed again', () => {
  const line = wakeReportLine({ woke: 2, unclear: 0, missed: 0, missedHello: 0, listened: null, firstSoundMs: [6000, 16400], stepsMs: [{ askMs: 3000, connectMs: 2100, answerMs: 900 }, { askMs: 3400, connectMs: 11800, answerMs: 1200 }], redials: 1 });
  assert.equal(line, 'Last hour: woke 2, too unclear 0, name not heard 0. First sound 16.4 s after the wake word (middle of 2 calls). Steps: 3.4 s until the question was said, 11.8 s to connect, 1.2 s to the first word. 1 call stayed silent and was dialed again.');
  // How long until the lights, music or TV did what was asked, from the wake word.
  assert.match(wakeReportLine({ woke: 1, unclear: 0, missed: 0, listened: null, firstSoundMs: [5000], didMs: [4200] })!, /Did what was asked 4\.2 s after the wake word \(middle of 1 call\)\./);
});

test('the call hears the family as speaking their language from the first word, names too', () => {
  const sv = voiceNotes('sv', true);
  assert.match(sv, /Everyone in the family speaks Swedish/);
  assert.match(sv, /even a word or a name that sounds English/);
  assert.doesNotMatch(voiceNotes('en', true), /sounds English/);
});

test("GPT-Live gets its guide's sections for small sounds and interruptions, and keeps listening through pauses and noise", () => {
  const live = voiceNotes('sv', true);
  assert.match(live, /^# Backchannel policy$/m);
  assert.match(live, /^# Interruption policy$/m);
  assert.match(live, /Keep listening while the person pauses to think/);
  assert.match(live, /Do not treat a cough, music, or nearby conversation as a new request/);
  // The older realtime voice keeps its own rules.
  assert.doesNotMatch(voiceNotes('sv'), /Backchannel policy/);
  assert.match(voiceNotes('sv'), /If someone talks while you are talking, stop and listen/);
});

test('a wall screen reports once an hour how its wake word went: counts only, never words', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); });
  const { req } = await setup({ OPENAI_API_KEY: 'sk-openai-test-fake' });
  const r = await req('/api/assistant/wake-report', 'POST', { woke: 5, unclear: 2, missed: 3, listened: 0.92, firstSoundMs: [2100, 1800, 3400] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const line = (await req('/api/assistant/log')).json.find((l: any) => l.action === 'wake');
  assert.equal(line.detail, 'Last hour: woke 5, too unclear 2, name not heard 3. Listened 92 % of the time. First sound 2.1 s after the wake word (middle of 3 calls).');
  // Nothing happened and nothing to say about listening: no line.
  assert.equal((await req('/api/assistant/wake-report', 'POST', { woke: 0, unclear: 0, missed: 0, listened: null, firstSoundMs: [] })).status, 200);
  assert.equal((await req('/api/assistant/log')).json.filter((l: any) => l.action === 'wake').length, 1);
  assert.equal((await req('/api/assistant/wake-report', 'POST', { woke: 1, unclear: 0, missed: 0, listened: 2, firstSoundMs: [] })).status, 400);
  // A wall screen (a display key) may send it, and may have a task done that the voice never handed over.
  const wall = (await req('/api/keys', 'POST', { name: 'Köket', scope: 'display' })).json.key;
  assert.equal((await req('/api/assistant/wake-report', 'POST', { woke: 1, unclear: 0, missed: 0, listened: null, firstSoundMs: [] }, wall)).status, 200);
  assert.notEqual((await req('/api/assistant/voice/task', 'POST', { request: 'tänd brasan' }, wall)).status, 403);
});

test('A talk saved to find faults: its words and times, the sound written down again, gone after 14 days', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); openai.length = 0; });
  const { req, env } = await setup({ OPENAI_API_KEY: 'sk-openai-test-fake' });
  const wall = (await req('/api/keys', 'POST', { name: 'Köket', scope: 'display' })).json.key;
  await env.DB.prepare("INSERT INTO assistant_traces (id, at, kind, events) VALUES ('old', '2020-01-01T00:00:00.000Z', 'talk', '[]')").run();
  openai.length = 0;
  const lines: string[] = [];
  for (const m of ['info', 'log', 'warn', 'error'] as const) mock.method(console, m, (...a: unknown[]) => { lines.push(a.map(String).join(' ')); });
  const events = [{ t: 0, k: 'woke', guesses: ['hej konrad (90)'] }, { t: 900, k: 'question done', question: 'vad blir det för mat' }];
  const r = await req('/api/assistant/trace', 'POST', { kind: 'talk', events, clip: btoa('RIFFfake') }, wall);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const rows = (await env.DB.prepare('SELECT * FROM assistant_traces').all<any>()).results;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].device, 'Köket');
  assert.deepEqual(JSON.parse(rows[0].events), events);
  assert.equal(openai[0].url, 'https://api.openai.com/v1/audio/transcriptions');
  assert.equal(openai[0].form.get('model'), 'gpt-transcribe');
  assert.equal(openai[0].form.get('languages[]'), 'sv');
  assert.ok(!lines.some((l) => l.includes('mat')), 'the words are never logged');
  // The assistant's own log says nothing of it, and nonsense is refused.
  assert.ok(!(await req('/api/assistant/log')).text.includes('vad blir det'));
  assert.equal((await req('/api/assistant/trace', 'POST', { kind: 'talk', events: [] })).status, 400);
});

test('Talking mode: each call start logs how long getting ready and OpenAI took, in numbers only', async (t) => {
  t.after(() => { mock.restoreAll(); mock.timers.reset(); openai.length = 0; });
  const { req } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-test-fake', OPENAI_API_KEY: 'sk-openai-test-fake' });
  const lines: string[] = [];
  mock.method(console, 'info', (...args: unknown[]) => { lines.push(args.map(String).join(' ')); });
  assert.equal((await req('/api/assistant/voice', 'POST', { sdp: 'v=0\r\no=- offer', first: 'Hej Konrad, vad blir det för mat?' })).status, 200);
  const timing = lines.filter((l) => l.startsWith('assistant voice timing:'));
  assert.equal(timing.length, 1);
  assert.match(timing[0], /^assistant voice timing: ready \d+ ms, OpenAI \d+ ms \(realtime\)$/);
});

test('Guests: the voice never assumes who is talking, in English or Swedish', () => {
  assert.match(voiceNotes('en', true), /Never assume who it is/);
  assert.match(VOICE_NOTES_SV, /Utgå aldrig från vem det är/);
  assert.match(maybeSpeakerNote('Leo', 'sv'), /Säg inte namnet Leo/);
  assert.match(maybeSpeakerNote('Leo'), /Don't say the name Leo/);
  assert.match(notSpeakerNote('Leo', 'sv'), /inte är Leo/);
  assert.match(notSpeakerNote('Leo'), /they are not Leo/);
});
