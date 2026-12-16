// "Hur funkar det?": picture explanations made by Claude for one age. Asking adds one (or finds the
// same one), making it has Claude write the page once, the page is served sandboxed, the day is
// capped, wall screens can ask but not delete, and the voice assistant's tool adds one for the screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import type { Env } from '../src/env.ts';
import { explainerCsp, explainerMaker, explainerSystem, makeExplainerTool, pageFrom, shownStatus, STUCK_MS, textFromStream } from '../src/assistant-explain.ts';
import examples from '../src/explainer-examples.json' with { type: 'json' };

const MIGRATIONS = path.join(import.meta.dirname, '..', 'migrations');
const ADMIN = 'kw_test_admin';
const PAGE = '<!DOCTYPE html><html lang="sv"><head><title>Hur kan ett flygplan lyfta?</title></head><body><script>1</script></body></html>';

async function setup(keys: Partial<Env> = { ANTHROPIC_API_KEY: 'sk-ant-fake' }) {
  const db = openDb(':memory:');
  applyMigrations(db, MIGRATIONS);
  await db.prepare("INSERT INTO settings (key, value) VALUES ('timezone', 'UTC')").run();
  const env = { DB: db, ADMIN_API_KEY: ADMIN, PUBLIC_URL: 'http://localhost', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', ...keys } as unknown as Env;
  const app = createApp();
  const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} };
  const raw = (p: string, method = 'GET', body?: unknown, key = ADMIN) =>
    app.request(p, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Accept-Language': 'en' } }, env, ctx as never);
  const req = async (p: string, method = 'GET', body?: unknown, key = ADMIN) => {
    const res = await raw(p, method, body, key);
    return { status: res.status, json: (await res.json()) as any };
  };
  /** POST /make, read to the end: the last line. */
  const make = async (id: string, key = ADMIN) => {
    const res = await raw(`/api/explainers/${id}/make`, 'POST', undefined, key);
    const lines = (await res.text()).trim().split('\n').map((l) => JSON.parse(l));
    return { status: res.status, last: lines.at(-1) };
  };
  const wall = (await req('/api/keys', 'POST', { name: 'wall', scope: 'display' })).json.key as string;
  return { db, env, req, raw, make, wall };
}

/** Claude, as far as these tests go: counts the asks and answers with `answer`. */
function fakeClaude(answer: () => Promise<string> = async () => `Här är sidan:\n${PAGE}\nKlart!`) {
  const real = explainerMaker.make;
  const asked: { question: string; age: number; lang: string }[] = [];
  explainerMaker.make = async (_env, opts) => { asked.push(opts); return answer(); };
  return { asked, restore: () => { explainerMaker.make = real; } };
}

test('the page in an answer: only the HTML document, with its title', () => {
  assert.deepEqual(pageFrom(`Sure!\n\`\`\`html\n${PAGE}\n\`\`\``), { html: PAGE, title: 'Hur kan ett flygplan lyfta?' });
  assert.equal(pageFrom('<html><title>A &amp; B</title></html>')?.title, 'A & B');
  assert.equal(pageFrom('No page here.'), null);
  assert.equal(pageFrom('<!DOCTYPE html><html><body>cut off'), null);
});

test('the stream is read whole: only the text, never thinking; a refusal, a cut-off page or an error throws', () => {
  const ev = (type: string, data: unknown) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  const delta = (d: unknown) => ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: d });
  const end = (stop: string) => ev('message_delta', { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 9 } });
  const raw = ev('message_start', { type: 'message_start', message: { stop_reason: null } }) + ev('ping', { type: 'ping' })
    + delta({ type: 'thinking_delta', thinking: 'hmm "secret"' })
    + delta({ type: 'text_delta', text: '<!DOCTYPE html><html><title>"Flyg" \\ ' }) + delta({ type: 'text_delta', text: 'å\n</title></html>' });
  assert.equal(textFromStream(raw + end('end_turn')), '<!DOCTYPE html><html><title>"Flyg" \\ å\n</title></html>');
  assert.throws(() => textFromStream(raw + end('refusal')), /refusal/);
  assert.throws(() => textFromStream(raw + end('max_tokens')), /too long/);
  assert.throws(() => textFromStream(raw + ev('error', { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } })), /Overloaded/);
});

test('a page still making after a while counts as failed, so it can be made again', () => {
  const now = Date.parse('2026-12-16T12:00:00Z');
  assert.equal(shownStatus({ status: 'making', started_at: new Date(now - 60_000).toISOString() }, now), 'making');
  assert.equal(shownStatus({ status: 'making', started_at: new Date(now - STUCK_MS - 1000).toISOString() }, now), 'failed');
  assert.equal(shownStatus({ status: 'ready', started_at: null }, now), 'ready');
});

test('ask, make once, show sandboxed; the same question again gives the same one', async () => {
  const { req, raw, make, wall } = await setup();
  const claude = fakeClaude();
  try {
    const added = await req('/api/explainers', 'POST', { question: 'Hur kan ett flygplan lyfta?', age: 9 }, wall);
    assert.equal(added.status, 200);
    assert.equal(added.json.status, 'waiting');
    const id = added.json.id as string;

    const made = await make(id, wall);
    assert.equal(made.status, 200);
    assert.equal(made.last.explainer.status, 'ready');
    assert.equal(made.last.explainer.title, 'Hur kan ett flygplan lyfta?');
    assert.deepEqual(claude.asked, [{ question: 'Hur kan ett flygplan lyfta?', age: 9, lang: 'en' }]);

    // Made already: answered as it is, Claude isn't asked again.
    assert.equal((await make(id, wall)).last.explainer.status, 'ready');
    assert.equal(claude.asked.length, 1);

    // The page: only the document, in its own sandbox, never the app's CSP.
    const page = await raw(`/api/explainers/${id}/page`, 'GET', undefined, wall);
    assert.equal(page.status, 200);
    assert.equal(await page.text(), PAGE);
    const csp = page.headers.get('Content-Security-Policy') ?? '';
    assert.match(csp, /^sandbox allow-scripts;/);
    assert.match(csp, /connect-src 'none'/);
    assert.doesNotMatch(csp, /allow-same-origin/);

    // Same question, about the same age (punctuation and case aside): the one already made.
    const again = await req('/api/explainers', 'POST', { question: 'hur kan ett flygplan lyfta', age: 10 }, wall);
    assert.equal(again.json.id, id);
    // Another age group: a new one.
    assert.notEqual((await req('/api/explainers', 'POST', { question: 'Hur kan ett flygplan lyfta?', age: 14 }, wall)).json.id, id);

    const list = await req('/api/explainers', 'GET', undefined, wall);
    assert.equal(list.json.length, 2);
    assert.equal(list.json.some((e: any) => 'html' in e), false);
  } finally { claude.restore(); }
});

test('a frame opens the page with the media token, not the key; nothing else takes it', async () => {
  const { req, raw, make } = await setup();
  const claude = fakeClaude();
  try {
    const id = (await req('/api/explainers', 'POST', { question: 'Varför ramlar allt ner?', age: 6 })).json.id;
    await make(id);
    const token = (await req('/api/media-token')).json.token as string;
    const viaToken = await raw(`/api/explainers/${id}/page?key=${encodeURIComponent(token)}`, 'GET', undefined, '');
    assert.equal(viaToken.status, 200);
    assert.equal((await raw(`/api/explainers?key=${encodeURIComponent(token)}`, 'GET', undefined, '')).status, 401);
  } finally { claude.restore(); }
});

test('a failed page says so and can be made again; one without a page counts as failed', async () => {
  const { req, raw, make } = await setup();
  let answer = async (): Promise<string> => { throw new Error('overloaded'); };
  const claude = fakeClaude(() => answer());
  try {
    const id = (await req('/api/explainers', 'POST', { question: 'Hur funkar en bilmotor?', age: 12 })).json.id;
    assert.equal((await make(id)).last.explainer.status, 'failed');
    answer = async () => 'Sorry, no page.';
    assert.equal((await make(id)).last.explainer.status, 'failed');
    answer = async () => PAGE;
    assert.equal((await make(id)).last.explainer.status, 'ready');
    assert.equal(claude.asked.length, 3);
    assert.equal((await raw(`/api/explainers/${id}/page`)).status, 200);
  } finally { claude.restore(); }
});

test('a page another screen is making is not started twice', async () => {
  const { db, req, make } = await setup();
  const claude = fakeClaude();
  try {
    const id = (await req('/api/explainers', 'POST', { question: 'Hur funkar regnbågen?', age: 9 })).json.id;
    await db.prepare("UPDATE explainers SET status = 'making', started_at = ? WHERE id = ?").bind(new Date().toISOString(), id).run();
    assert.equal((await make(id)).last.explainer.status, 'making');
    assert.equal(claude.asked.length, 0);
    // Cut off long ago (that screen reloaded): this one takes it over.
    await db.prepare('UPDATE explainers SET started_at = ? WHERE id = ?').bind(new Date(Date.now() - STUCK_MS - 60_000).toISOString(), id).run();
    assert.equal((await make(id)).last.explainer.status, 'ready');
  } finally { claude.restore(); }
});

test('capped per day, off without a key, checked input; wall screens may not delete', async () => {
  const { req, wall } = await setup({ ANTHROPIC_API_KEY: 'sk-ant-fake', EXPLAINERS_PER_DAY: '2' } as Partial<Env>);
  assert.equal((await req('/api/explainers', 'POST', { question: 'Hur funkar ett kylskåp?', age: 9 })).status, 200);
  const second = await req('/api/explainers', 'POST', { question: 'Hur funkar en magnet?', age: 9 });
  assert.equal(second.status, 200);
  const third = await req('/api/explainers', 'POST', { question: 'Hur funkar en vulkan?', age: 9 });
  assert.equal(third.status, 429);
  assert.match(third.json.error, /new explanations for today/);
  // Asking again for one already made is no new one, so the cap doesn't stop it.
  assert.equal((await req('/api/explainers', 'POST', { question: 'Hur funkar en magnet?', age: 9 })).status, 200);
  assert.equal((await req('/api/explainers', 'POST', { question: 'Hm', age: 9 })).status, 400);
  assert.equal((await req('/api/explainers', 'POST', { question: 'Hur funkar en vulkan?', age: 1 })).status, 400);

  assert.equal((await req(`/api/explainers/${second.json.id}`, 'DELETE', undefined, wall)).status, 403);
  assert.equal((await req(`/api/explainers/${second.json.id}`, 'DELETE')).status, 200);
  assert.equal((await req('/api/explainers')).json.length, 1);

  const off = await setup({});
  assert.equal((await off.req('/api/explainers', 'POST', { question: 'Hur funkar en vulkan?', age: 9 })).status, 503);
});

test("the assistant's tool: asks the age first, adds one for the screen, and finds one already there", async () => {
  const { db } = await setup();
  const members = [{ id: 'm1', name: 'Maya' }];
  const today = new Date().toISOString().slice(0, 10);
  const noAge = await makeExplainerTool(db, { question: 'Hur kan ett flygplan lyfta?' }, members, today, 5);
  assert.equal(noAge.open, null);
  assert.match(noAge.out, /ask how old/);

  const made = await makeExplainerTool(db, { question: 'Hur kan ett flygplan lyfta?', age: 6, member_id: 'Maya' }, members, today, 5);
  assert.ok(made.open?.id);
  assert.match(made.out, /Started/);
  const row = await db.prepare('SELECT member_id, status FROM explainers WHERE id = ?').bind(made.open!.id).first<{ member_id: string; status: string }>();
  assert.deepEqual({ ...row }, { member_id: 'm1', status: 'waiting' });

  const same = await makeExplainerTool(db, { question: 'Hur kan ett flygplan lyfta?', age: '7' }, members, today, 5);
  assert.equal(same.open?.id, made.open!.id);
  assert.match(same.out, /already/);

  const full = await makeExplainerTool(db, { question: 'Hur funkar en vulkan?', age: 6 }, members, today, 1);
  assert.equal(full.open, null);
  assert.match(full.out, /all the new explanations/);
});

test('the pages that ship with the app get the same sandbox (web/public/_headers)', () => {
  const headers = readFileSync(path.join(import.meta.dirname, '..', '..', 'web', 'public', '_headers'), 'utf8');
  const block = headers.slice(headers.indexOf('/hur-funkar-det/*'));
  const csp = /Content-Security-Policy: (.+)/.exec(block)?.[1].trim();
  // The same, but for frame-ancestors (the origin isn't known there).
  assert.equal(csp, explainerCsp('https://x').replace(/; frame-ancestors .*$/, ''));
});

test("Claude gets one of the family's own pages as an example of the look: the young one for small children", () => {
  const shipped = (file: string) => readFileSync(path.join(import.meta.dirname, '..', '..', 'web', 'public', 'hur-funkar-det', file), 'utf8');
  // The copies the server sends are the pages that ship (regenerate: node scripts/explainer-examples.mjs).
  for (const [file, html] of Object.entries(examples)) assert.equal(html, shipped(file), file);
  const text = (age: number) => explainerSystem('sv', age).map((b) => b.text).join('\n');
  assert.ok(text(6).includes(shipped('varfor-ramlar-allt-ner.html')));
  assert.ok(!text(6).includes(shipped('jordens-gravitation.html')));
  assert.ok(text(12).includes(shipped('jordens-gravitation.html')));
  assert.ok(text(40).includes(shipped('jordens-gravitation.html')));
  assert.match(text(6), /All text in Swedish/);
  // The whole prompt, example included, is cached: only the last block marks it.
  const blocks = explainerSystem('sv', 6);
  assert.deepEqual(blocks.map((b) => !!b.cache_control), [...blocks.slice(1).map(() => false), true]);
});
