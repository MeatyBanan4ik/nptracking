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

import { updateRich, listRich, plural } from '../src/format.js';
test('rich update: current step as h2, planned unchecked, passed checked, rest collapsed', () => {
  const t = normalizeTracking(sample, '20451234567890', NOW);
  const html = updateRich('20451234567890', 'Кросівки', t, 'Europe/Kyiv');
  assert.match(html, /<h3>📦 Кросівки<\/h3><p><code>20451234567890<\/code><\/p>/);
  assert.match(html, /<h2>Прибула в депо 3<\/h2>/);
  assert.match(html, /<h4>Далі<\/h4><ul><li><input type="checkbox">Виїде з депо 3/);
  assert.match(html, /<li><input type="checkbox" checked><b>Прибула в депо 3<\/b>/);
  assert.doesNotMatch(html, /<details>/); // лише 2 пройдених — нічого згортати
  assert.match(html, /Очікувана доставка: <b>17 жовт\. 12:00<\/b>/);
});

test('delivered detected from Received* event code', () => {
  const raw = { tracking: [{ event: 'ReceivedWarehouse', event_name: 'Отримано у відділенні 141', event_status: 'now', code: '9', date: '2026-10-16T14:56:15Z' }] };
  assert.equal(normalizeTracking(raw, '1', NOW).delivered, true);
  const raw2 = { tracking: [{ event: 'ReceivedCourier', event_name: 'Вручено', event_status: 'now', code: '', date: '2026-10-16T14:56:15Z' }] };
  assert.equal(normalizeTracking(raw2, '1', NOW).delivered, true);
});

test('list hides delivered by default and shows them with all', () => {
  const trackings = { A1: { name: 'Starlink', headline: 'Отримано', delivered: true, lastEventAt: '2026-10-16T14:56:15Z' }, B2: { headline: 'В дорозі' } };
  const def = listRich(trackings, 5, 'Europe/Kyiv');
  assert.doesNotMatch(def, /Starlink/);
  assert.match(def, /<code>B2<\/code>/);
  assert.match(def, /Активних: 1 &#183; інтервал 5 хв &#183; доставлених 1/);
  const all = listRich(trackings, 5, 'Europe/Kyiv', { all: true });
  assert.match(all, /✅ <b>Starlink<\/b>/);
  const empty = listRich({ A1: trackings.A1 }, 5, 'Europe/Kyiv');
  assert.match(empty, /Активних відправлень немає/);
  assert.match(empty, /доставлених 1/);
});

test('rich list renders a table row per tracking', () => {
  const html = listRich({ A1: { name: 'Starlink', headline: 'Прибула в депо 3', lastEventAt: '2026-10-16T11:37:43Z' }, B2: { notFound: true } }, 5, 'Europe/Kyiv');
  assert.match(html, /<table bordered striped>/);
  assert.match(html, /<b>Starlink<\/b><br><code>A1<\/code><\/td><td>Прибула в депо 3<\/td><td>16 жовт\. 14:37<\/td>/);
  assert.match(html, /❓ <code>B2<\/code><\/td><td>не знайдено<\/td>/);
  assert.match(html, /Активних: 2 &#183; інтервал 5 хв/);
});

test('plural', () => {
  assert.equal(plural(1, 'крок', 'кроки', 'кроків'), 'крок');
  assert.equal(plural(3, 'крок', 'кроки', 'кроків'), 'кроки');
  assert.equal(plural(12, 'крок', 'кроки', 'кроків'), 'кроків');
});
