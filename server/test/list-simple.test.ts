// A simple list (0182): shown like a note. The flag is stored, changed, kept on other edits and in
// exports, and a wall screen can't flip it (it's a parent's setting, like the rest of the Edit sheet).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import type { Env } from '../src/env.ts';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const ADMIN_KEY = 'fc_test_admin_key';

async function setup() {
  const db = openDb(':memory:');
  applyMigrations(db, MIGRATIONS_DIR);
  const env: Env = { DB: db as unknown as D1Database, ADMIN_API_KEY: ADMIN_KEY, PUBLIC_URL: 'http://localhost:8080', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' };
  const app = createApp();
  const raw = (method: string, p: string, body?: unknown, key = ADMIN_KEY) =>
    Promise.resolve(app.request(p, { method, headers: { Authorization: `Bearer ${key}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }, env));
  const send = async (method: string, p: string, body?: unknown, key?: string) => (await (await raw(method, p, body, key)).json()) as any;
  return { raw, send };
}

test('lists: a list is not simple unless asked', async () => {
  const { send } = await setup();
  const list = await send('POST', '/api/lists', { name: 'Groceries', kind: 'shopping' });
  assert.equal(list.simple, false);
});

test('lists: simple is set on create, kept on other edits and changed by PATCH', async () => {
  const { send } = await setup();
  const list = await send('POST', '/api/lists', { name: 'Groceries', kind: 'shopping', simple: true });
  assert.equal(list.simple, true);
  assert.equal((await send('GET', `/api/lists/${list.id}`)).list.simple, true);
  assert.equal((await send('PATCH', `/api/lists/${list.id}`, { name: 'Food' })).simple, true);
  assert.equal((await send('PATCH', `/api/lists/${list.id}`, { simple: false })).simple, false);
  assert.equal((await send('GET', '/api/lists')).find((l: any) => l.id === list.id).simple, false);
});

test('lists: a wall screen cannot make a list simple', async () => {
  const { raw, send } = await setup();
  const k = await send('POST', '/api/keys', { name: 'Kitchen wall', scope: 'display' });
  const list = await send('POST', '/api/lists', { name: 'Groceries', kind: 'shopping' });
  assert.equal((await raw('PATCH', `/api/lists/${list.id}`, { simple: true }, k.key)).status, 403);
});

test('lists: export and import keep a simple list simple', async () => {
  const { send, raw } = await setup();
  const list = await send('POST', '/api/lists', { name: 'Groceries', kind: 'shopping', simple: true });
  const exported = await send('GET', '/api/export');
  assert.equal(exported.lists.find((l: any) => l.id === list.id).simple, true);
  await send('PATCH', `/api/lists/${list.id}`, { simple: false });
  const res = await raw('POST', '/api/import', exported);
  assert.ok(res.status < 300, await res.clone().text());
  assert.equal((await send('GET', `/api/lists/${list.id}`)).list.simple, true);
});
