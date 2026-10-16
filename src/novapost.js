// Клиент публичного API сайта novapost.com и нормализация ответа.
// Реальная форма ответа site/v.1.0 (снято с живого номера):
//   { number, sender, recipient, scheduled_delivery_date,
//     tracking: [{ event: 'ArrivalDestinationDepot', event_name: 'Прибула в депо 3',
//                  event_status: 'passed' | 'now' | 'future', code, date, settlement_name, division_name, ... }],
//     parcels: [...], alternative_numbers: [...] }
// Публичная документация (api-portal, FullTracking) описывает camelCase-вариант: currentStatus,
// detailsTracking[{ event, eventStatus, divisionName, settlementName }]. Поля ищем мягко — подходят оба.

export class NotFoundError extends Error {
  constructor(number) { super(`Відправлення ${number} не знайдено`); this.name = 'NotFoundError'; }
}

export async function fetchTracking(number, { apiUrl, fetchImpl = fetch, timeoutMs = 20_000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${apiUrl}/${encodeURIComponent(number)}`, {
      headers: { Accept: 'application/json', 'Accept-Language': 'uk', 'User-Agent': 'nptracking/1.0 (+telegram bot)' },
      signal: ctrl.signal,
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* не JSON */ }
    if (res.status === 404 || json?.errors?.errorMessage === 'not_found') throw new NotFoundError(number);
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
    if (json == null) throw new Error(`Порожня або не-JSON відповідь: ${text.slice(0, 200)}`);
    return json;
  } finally {
    clearTimeout(timer);
  }
}

const EVENT_TEXT_KEYS = ['event_name', 'eventName', 'statusName', 'status_name', 'status', 'description', 'title', 'name', 'text', 'event'];
const DATE_KEYS = ['date', 'eventDate', 'event_date', 'statusDate', 'status_date', 'dateTime', 'createdAt', 'time'];
const PLACE_KEYS = ['settlement_name', 'settlementName', 'cityName', 'city', 'settlement', 'location'];
const DIVISION_KEYS = ['division_name', 'divisionName', 'division', 'warehouse', 'warehouseName'];

const pick = (obj, keys) => {
  if (!obj || typeof obj !== 'object') return undefined;
  for (const k of keys) {
    const v = obj[k];
    if (v != null && v !== '') return typeof v === 'object' ? (v.name ?? v.title ?? undefined) : v;
  }
  return undefined;
};

const str = (v) => (v == null ? '' : String(v).trim());

export function parseDate(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return new Date(v < 1e12 ? v * 1000 : v);
  const s = String(v).trim();
  let d = new Date(s);
  if (!Number.isNaN(d.getTime())) return d;
  // dd.mm.yyyy HH:mm[:ss]
  const m = s.match(/^(\d{2})\.(\d{2})\.(\d{4})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) {
    d = new Date(`${m[3]}-${m[2]}-${m[1]}T${m[4] ?? '00'}:${m[5] ?? '00'}:${m[6] ?? '00'}`);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return null;
}

function looksLikeEvent(o) {
  return o && typeof o === 'object' && !Array.isArray(o)
    && pick(o, DATE_KEYS) !== undefined && pick(o, EVENT_TEXT_KEYS) !== undefined;
}

// Ищем массив событий: сначала известные имена, потом любой массив объектов-событий в глубину.
function findEventArray(root) {
  const preferred = ['detailsTracking', 'historyOnlineTracking', 'tracking', 'history', 'events', 'route', 'items'];
  const queue = [root];
  const seen = new Set();
  const candidates = [];
  while (queue.length) {
    const node = queue.shift();
    if (!node || typeof node !== 'object' || seen.has(node)) continue;
    seen.add(node);
    if (Array.isArray(node)) {
      if (node.length && node.every(looksLikeEvent)) candidates.push({ arr: node, name: null });
      node.forEach((x) => queue.push(x));
      continue;
    }
    for (const [k, v] of Object.entries(node)) {
      if (Array.isArray(v) && v.length && v.every(looksLikeEvent)) candidates.push({ arr: v, name: k });
      else if (v && typeof v === 'object') queue.push(v);
    }
  }
  if (!candidates.length) return [];
  for (const name of preferred) {
    const c = candidates.find((x) => x.name === name);
    if (c) return c.arr;
  }
  return candidates.sort((a, b) => b.arr.length - a.arr.length)[0].arr;
}

function isFutureEvent(raw, date, now) {
  const es = str(raw.event_status ?? raw.eventStatus ?? raw.type ?? raw.state).toLowerCase();
  if (/future|plan|forecast|expect|прогноз|план|очік|майбут/.test(es)) return true;
  if (/^(now|passed)$|done|past|actual|complet|fact|факт|викон/.test(es)) return false;
  // Код події виду *Future без явного статусу
  if (/Future$/.test(str(raw.event))) return true;
  return !!date && date.getTime() > now + 5 * 60_000;
}

export function normalizeTracking(raw, number, now = Date.now()) {
  const data = raw?.data ?? raw;
  const current = data?.currentStatus ?? data?.status ?? data?.current ?? null;
  const events = findEventArray(data).map((e) => {
    const date = parseDate(pick(e, DATE_KEYS));
    return {
      text: str(pick(e, EVENT_TEXT_KEYS)),
      code: str(e.code ?? e.statusCode ?? e.eventCode) || str(e.event),
      now: str(e.event_status ?? e.eventStatus).toLowerCase() === 'now',
      place: str(pick(e, PLACE_KEYS)),
      division: str(pick(e, DIVISION_KEYS)),
      date,
      future: isFutureEvent(e, date, now),
    };
  }).filter((e) => e.text);

  // Хронологически по возрастанию: прошедшие, потом будущие.
  events.sort((a, b) => (a.date?.getTime() ?? 0) - (b.date?.getTime() ?? 0));
  const actual = events.filter((e) => !e.future);
  const planned = events.filter((e) => e.future);
  const last = actual.find((e) => e.now) ?? actual.at(-1) ?? null;

  const statusText = typeof current === 'object'
    ? str(pick(current, ['status', 'statusName', 'description', 'name', 'text']))
    : str(current);
  const statusCode = typeof current === 'object' ? str(current?.statusCode ?? current?.code) : '';
  const statusDate = typeof current === 'object' ? parseDate(pick(current, DATE_KEYS)) : null;
  const scheduledDate = parseDate(data?.scheduled_delivery_date ?? data?.scheduledDeliveryDate ?? current?.scheduledDate ?? current?.estimatedDeliveryDate);

  const headline = last?.text || statusText || 'Статус невідомий';
  const key = last
    ? `${last.code}|${last.date?.toISOString() ?? ''}|${last.text}`
    : `${statusCode}|${statusDate?.toISOString() ?? ''}|${statusText}`;

  const doneRe = /отриман|одержан|вручен|delivered|received|повернен|returned|знищен/i;
  // Код події Received* (ReceivedWarehouse, ReceivedCourier, ReceivedPostomat…) та статус-код 9 — вручено.
  const delivered = doneRe.test(headline) || doneRe.test(statusText) || /^(9|10|11)$/.test(statusCode)
    || /^Received/i.test(last?.code ?? '') || last?.code === '9';

  return {
    number: str(current?.number ?? data?.number ?? number),
    headline, statusText, statusCode, statusDate, scheduledDate,
    last, actual, planned, delivered, key,
  };
}
