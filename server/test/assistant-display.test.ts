// Wall screens and kids' devices (display keys) may ask the voice assistant; its log stays with parents.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDisplayAllowed } from '../src/auth.ts';

test('a display key may ask the assistant, not read its log', () => {
  assert.equal(isDisplayAllowed('GET', '/api/assistant'), true);
  assert.equal(isDisplayAllowed('POST', '/api/assistant'), true);
  assert.equal(isDisplayAllowed('POST', '/api/assistant/stream'), true);
  assert.equal(isDisplayAllowed('GET', '/api/assistant/log'), false);
});
