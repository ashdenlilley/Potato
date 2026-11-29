'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Outbox } = require('../src/outbox');

test('a queued message is sent', async () => {
  const seen = [];
  const outbox = new Outbox(async (msg) => seen.push(msg));
  await outbox.enqueue('hello');
  assert.deepEqual(seen, ['hello']);
});

test('messages are recorded as sent in order', async () => {
  const outbox = new Outbox(async () => {});
  outbox.enqueue('a');
  outbox.enqueue('b');
  await outbox.flush();
  assert.deepEqual(outbox.sent, ['a', 'b']);
});

test('a missing message is refused', () => {
  const outbox = new Outbox(async () => {});
  assert.throws(() => outbox.enqueue(undefined), /msg is required/);
});
