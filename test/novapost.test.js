import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTracking, parseDate } from '../src/novapost.js';
import { updateMessage } from '../src/format.js';

const NOW = new Date('2026-10-16T12:00:00Z').getTime();
const sample = {
  currentStatus: { number: '20451234567890', statusCode: '7', status: 'Прибула в депо 3', statusDate: '2026-10-16T11:37:00Z', scheduledDate: '2026-10-17T09:00:00Z' },
  detailsTracking: [
    { event: 'Виїхала з депо 2', eventStatus: 'done', code: '5', settlementName: 'Київ', date: '2026-10-15T20:10:00Z' },
    { event: 'Прибула в депо 3', eventStatus: 'done', code: '7', settlementName: 'Одеса', divisionName: 'Депо 3', date: '2026-10-16T11:37:00Z' },
    { event: 'Виїде з депо 3', eventStatus: 'future', code: '7a', settlementName: 'Одеса', date: '2026-10-17T08:05:00Z' },
    { event: 'Прибуде до відділення 141', eventStatus: 'future', code: '7b', settlementName: 'Одеса', date: '2026-10-17T09:00:00Z' },
  ],
};

test('normalizes current status, actual and planned events', () => {
  const t = normalizeTracking(sample, '20451234567890', NOW);
  assert.equal(t.number, '20451234567890');
  assert.equal(t.headline, 'Прибула в депо 3');
  assert.equal(t.actual.length, 2);
  assert.equal(t.planned.length, 2);
  assert.equal(t.last.text, 'Прибула в депо 3');
  assert.equal(t.delivered, false);
  assert.match(t.key, /^7\|2026-10-16T11:37:00.000Z\|/);
});

test('future detection falls back to date when eventStatus is absent', () => {
  const raw = { tracking: [
    { status: 'Прийнято', date: '2026-10-16T10:00:00Z' },
    { status: 'Прибуде', date: '2026-10-18T10:00:00Z' },
  ] };
  const t = normalizeTracking(raw, '1', NOW);
  assert.equal(t.actual.length, 1);
  assert.equal(t.planned.length, 1);
  assert.equal(t.headline, 'Прийнято');
});

test('key changes when a new actual event appears', () => {
  const a = normalizeTracking(sample, '1', NOW).key;
  const next = structuredClone(sample);
  next.detailsTracking[2].eventStatus = 'done';
  next.detailsTracking[2].date = '2026-10-16T11:50:00Z';
  const b = normalizeTracking(next, '1', NOW).key;
  assert.notEqual(a, b);
});

test('delivered is detected from the headline', () => {
  const raw = { currentStatus: { status: 'Відправлення отримано', statusDate: '2026-10-16T11:00:00Z' } };
  assert.equal(normalizeTracking(raw, '1', NOW).delivered, true);
});

test('real site/v.1.0 shape: event_name, event_status now/future, snake_case places', () => {
  const raw = {
    number: '20700722364513', scheduled_delivery_date: '2026-10-17T09:00:00.000000Z',
    tracking: [
      { event: 'DepartureSenderCityDepot', event_name: 'Виїхала з депо 3', event_status: 'passed', code: '5', date: '2026-10-15T17:23:31.000000Z', settlement_name: 'Львів', division_name: 'депо 3' },
      { event: 'ArrivalDestinationDepot', event_name: 'Прибула в депо 3', event_status: 'now', code: '6', date: '2026-10-16T11:37:43.000000Z', settlement_name: 'Одеса', division_name: 'депо 3' },
      { event: 'DepartureDestinationDepotFuture', event_name: 'Виїде з депо 3', event_status: 'future', code: '', date: '2026-10-17T08:05:00.000000Z', settlement_name: 'Одеса', division_name: 'депо 3' },
      { event: 'InCityRecipientPlanFuture', event_name: 'Прибуде до відділення 141', event_status: 'future', code: '', date: '2026-10-17T09:00:00.000000Z', settlement_name: 'Одеса', division_name: 'відділення 141' },
    ],
  };
  const t = normalizeTracking(raw, 'ST0000000176743631NPG', NOW);
  assert.equal(t.headline, 'Прибула в депо 3');
  assert.equal(t.last.place, 'Одеса');
  assert.equal(t.last.division, 'депо 3');
  assert.deepEqual(t.planned.map((e) => e.text), ['Виїде з депо 3', 'Прибуде до відділення 141']);
  assert.equal(t.scheduledDate.toISOString(), '2026-10-17T09:00:00.000Z');
  const msg = updateMessage('ST0000000176743631NPG', null, t, 'Europe/Kyiv');
  assert.match(msg, /🟢 Прибула в депо 3 <i>\(Одеса, депо 3\)<\/i> — 16 жовт\. 14:37/);
  assert.match(msg, /○ Прибуде до відділення 141 .* — 17 жовт\. 12:00/);
  assert.doesNotMatch(msg, /ArrivalDestinationDepot|Future/);
});

test('parseDate handles dd.mm.yyyy HH:mm', () => {
  assert.equal(parseDate('16.10.2026 14:37').getDate(), 16);
  assert.equal(parseDate(''), null);
});

test('update message renders planned (○) above actual (🟢/●)', () => {
  const t = normalizeTracking(sample, '20451234567890', NOW);
  const msg = updateMessage('20451234567890', 'Кросівки', t, 'Europe/Kyiv');
  const lines = msg.split('\n');
  assert.match(lines[0], /Оновлення статусу <b>Кросівки<\/b>/);
  const idx = (re) => lines.findIndex((l) => re.test(l));
  assert.ok(idx(/○ Прибуде до відділення 141/) < idx(/○ Виїде з депо 3/));
  assert.ok(idx(/○ Виїде з депо 3/) < idx(/🟢 Прибула в депо 3/));
  assert.ok(idx(/🟢 Прибула в депо 3/) < idx(/● Виїхала з депо 2/));
  assert.match(msg, /Очікувана доставка: 17 жовт\. 12:00/);
});
