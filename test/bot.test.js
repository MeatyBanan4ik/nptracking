import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBot } from '../src/bot.js';

function harness() {
  const sent = [];
  const store = { state: { intervalMinutes: 2, trackings: {} }, save() {} };
  const tg = { sendMessage: async (_id, text) => { sent.push(text); }, sendRich: async (_id, _html, fallback) => { sent.push(fallback); }, sendDocument: async () => {} };
  const tracker = {
    interval: null,
    async checkOne() { return { changed: false, t: { delivered: false } }; },
    async checkAll() { return { checked: Object.keys(store.state.trackings).length, changed: 0 }; },
    setInterval(m) { this.interval = m; store.state.intervalMinutes = m; },
  };
  const config = { tz: 'Europe/Kyiv', minIntervalMinutes: 1, maxIntervalMinutes: 1440, apiUrl: 'http://x', equeue: { label: 'Одеса', url: 'http://q' } };
  const queue = {
    state: { enabled: false, intervalMinutes: 5 }, calls: [],
    async enable() { this.state.enabled = true; this.calls.push('enable'); },
    async disable() { this.state.enabled = false; this.calls.push('disable'); },
    async check() { this.calls.push('check'); return { slots: [] }; },
    setInterval(m) { this.state.intervalMinutes = m; this.calls.push(`interval:${m}`); },
  };
  const bot = createBot({ store, tg, tracker, queue, ownerId: '42', config, log: { log() {}, error() {} } });
  const msg = (text, from = 42) => bot.onUpdate({ message: { text, from: { id: from }, chat: { id: from } } });
  return { sent, store, tracker, queue, msg };
}

test('ignores anyone but the owner', async () => {
  const h = harness();
  await h.msg('/list', 7);
  assert.equal(h.sent.length, 0);
});

test('bare number adds a tracking, /del removes it', async () => {
  const h = harness();
  await h.msg('20451234567890 Кросівки');
  assert.equal(h.store.state.trackings['20451234567890'].name, 'Кросівки');
  await h.msg('/del 20451234567890');
  assert.equal(h.store.state.trackings['20451234567890'], undefined);
  assert.match(h.sent.at(-1), /прибрано/);
});

test('/interval validates and applies', async () => {
  const h = harness();
  await h.msg('/interval');
  assert.match(h.sent.at(-1), /2 хв/);
  await h.msg('/interval 0');
  assert.match(h.sent.at(-1), /від 1 до 1440/);
  await h.msg('/interval 10');
  assert.equal(h.tracker.interval, 10);
  await h.msg('/interval 2h');
  assert.equal(h.tracker.interval, 120);
});

import { parseNumberAndName } from '../src/bot.js';
test('parseNumberAndName handles spaces, dashes, letters and names', () => {
  assert.deepEqual(parseNumberAndName('2045 1234 5678 90 Кросівки'), { number: '20451234567890', name: 'Кросівки' });
  assert.deepEqual(parseNumberAndName('20451234567890'), { number: '20451234567890', name: '' });
  assert.deepEqual(parseNumberAndName('2045-1234-5678-90 ноут'), { number: '20451234567890', name: 'ноут' });
  assert.deepEqual(parseNumberAndName('NP123456789UA Посилка з Польщі'), { number: 'NP123456789UA', name: 'Посилка з Польщі' });
  assert.deepEqual(parseNumberAndName('привіт'), { number: '', name: 'привіт' });
});

test('spaced number is added', async () => {
  const h = harness();
  await h.msg('2045 1234 5678 90');
  assert.ok(h.store.state.trackings['20451234567890']);
});

test('/queue on/off/interval/check drive the watcher separately from tracking interval', async () => {
  const h = harness();
  await h.msg('/queue');
  assert.match(h.sent.at(-1), /вимкнено/);
  await h.msg('/queue interval 15');
  assert.equal(h.queue.state.intervalMinutes, 15);
  assert.equal(h.store.state.intervalMinutes, 2); // інтервал ТТН не зачеплено
  await h.msg('/queue on');
  assert.ok(h.queue.calls.includes('enable'));
  await h.msg('/queue check');
  assert.ok(h.queue.calls.includes('check'));
  await h.msg('/queue off');
  assert.equal(h.queue.state.enabled, false);
  await h.msg('/queue interval 0');
  assert.match(h.sent.at(-1), /від 1 до 1440/);
});
