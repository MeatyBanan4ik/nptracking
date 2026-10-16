import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractSlots, slotLabel } from '../src/equeue.js';
import { createQueueWatcher } from '../src/queueWatcher.js';

test('extractSlots reads days/data or the first array', () => {
  assert.deepEqual(extractSlots({ days: [] }), []);
  assert.deepEqual(extractSlots({ days: ['2026-10-20'] }), ['2026-10-20']);
  assert.deepEqual(extractSlots({ data: [{ date: '2026-10-21' }] }), [{ date: '2026-10-21' }]);
  assert.deepEqual(extractSlots({ foo: 1, bar: [1, 2] }), [1, 2]);
  assert.deepEqual(extractSlots(null), []);
});

test('slotLabel renders strings and objects', () => {
  assert.equal(slotLabel('2026-10-20'), '2026-10-20');
  assert.equal(slotLabel({ date: '2026-10-20', time: '09:00' }), '2026-10-20 09:00');
  assert.equal(slotLabel({ x: 1 }), '{"x":1}');
});

function harness(results) {
  const sent = [];
  const store = { state: {}, saved: 0, save() { this.saved++; } };
  const tg = { sendMessage: async (_id, t) => sent.push(t), sendRich: async (_id, _h, f) => sent.push(f) };
  let i = 0;
  const client = { closed: 0, async check() { const r = results[i++] ?? results.at(-1); if (r instanceof Error) throw r; return { slots: r, raw: r }; }, async close() { this.closed++; }, isOpen: () => true };
  const config = { equeue: { defaultIntervalMinutes: 5, label: 'Одеса', url: 'http://q' } };
  const w = createQueueWatcher({ store, tg, client, ownerId: '42', config, log: { log() {}, error() {} } });
  return { sent, store, client, w };
}

test('empty result stays quiet on auto check and reports on manual', async () => {
  const h = harness([[]]);
  await h.w.check();
  assert.equal(h.sent.length, 0);
  await h.w.check({ manual: true });
  assert.match(h.sent.at(-1), /вільних днів немає/);
});

test('non-empty result notifies, disables watching and closes Chrome', async () => {
  const h = harness([['2026-10-20', '2026-10-21']]);
  h.w.state.enabled = true;
  await h.w.check();
  assert.equal(h.w.state.enabled, false);
  assert.equal(h.client.closed, 1);
  assert.match(h.sent.at(-1), /зʼявились вільні дні[\s\S]*2026-10-20[\s\S]*2026-10-21/);
});

test('errors: notify once after 3 in a row, then restart Chrome', async () => {
  const h = harness([new Error('boom')]);
  await h.w.check(); await h.w.check();
  assert.equal(h.sent.length, 0);
  await h.w.check();
  assert.match(h.sent.at(-1), /3 помилки поспіль/);
  assert.equal(h.client.closed, 1);
});
