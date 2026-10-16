export const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function fmtDate(d, tz = 'Europe/Kyiv') {
  if (!d) return '';
  const day = new Intl.DateTimeFormat('uk-UA', { timeZone: tz, day: 'numeric', month: 'short' }).format(d);
  const time = new Intl.DateTimeFormat('uk-UA', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(d);
  return `${day} ${time}`;
}

const label = (num, name) => name ? `<b>${esc(name)}</b> <code>${esc(num)}</code>` : `<code>${esc(num)}</code>`;

function eventLine(e, mark, tz) {
  const where = [e.place, e.division].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(', ');
  const when = e.date ? ` — ${fmtDate(e.date, tz)}` : '';
  return `${mark} ${esc(e.text)}${where ? ` <i>(${esc(where)})</i>` : ''}${when}`;
}

export function routeBlock(t, tz, { maxActual = 6 } = {}) {
  const lines = [];
  // Будущие шаги сверху (как на сайте), затем фактические — последний первым.
  for (const e of [...t.planned].reverse()) lines.push(eventLine(e, '○', tz));
  const actual = [...t.actual].reverse();
  actual.slice(0, maxActual).forEach((e, i) => lines.push(eventLine(e, i === 0 ? '🟢' : '●', tz)));
  if (actual.length > maxActual) lines.push(`… ще ${actual.length - maxActual}`);
  if (!lines.length && t.statusText) lines.push(`🟢 ${esc(t.statusText)}${t.statusDate ? ` — ${fmtDate(t.statusDate, tz)}` : ''}`);
  return lines.join('\n');
}

export function updateMessage(num, name, t, tz) {
  const head = t.delivered ? '✅ Доставлено' : '📦 Оновлення статусу';
  const eta = t.scheduledDate && !t.delivered ? `\nОчікувана доставка: ${fmtDate(t.scheduledDate, tz)}` : '';
  return `${head} ${label(num, name)}\n<b>${esc(t.headline)}</b>${eta}\n\n${routeBlock(t, tz)}`;
}

export function statusMessage(num, name, t, tz) {
  const eta = t.scheduledDate ? `\nОчікувана доставка: ${fmtDate(t.scheduledDate, tz)}` : '';
  return `${t.delivered ? '✅' : '📦'} ${label(num, name)}\n<b>${esc(t.headline)}</b>${eta}\n\n${routeBlock(t, tz, { maxActual: 50 })}`;
}

export function listMessage(trackings, intervalMinutes, tz) {
  const entries = Object.entries(trackings);
  if (!entries.length) return `Список порожній. Надішли номер ТТН або /add &lt;номер&gt; [назва].\nІнтервал опитування: ${intervalMinutes} хв.`;
  const lines = entries.map(([num, tr]) => {
    const icon = tr.delivered ? '✅' : tr.notFound ? '❓' : '📦';
    const st = tr.headline ? ` — ${esc(tr.headline)}` : '';
    const when = tr.lastEventAt ? ` (${fmtDate(new Date(tr.lastEventAt), tz)})` : '';
    return `${icon} ${label(num, tr.name)}${st}${when}`;
  });
  return `${lines.join('\n')}\n\nІнтервал опитування: ${intervalMinutes} хв. Перевірок: ${entries.filter(([, t]) => !t.delivered).length} активних.`;
}

export const HELP = [
  '<b>Nova Post трекер</b>',
  'Надішли номер ТТН (14 цифр) — додам у відстеження.',
  '',
  '/add &lt;номер&gt; [назва] — додати',
  '/del &lt;номер&gt; — прибрати',
  '/list — усі відправлення',
  '/status &lt;номер&gt; — повний маршрут',
  '/check — перевірити все зараз',
  '/interval [хвилин] — показати або змінити інтервал опитування',
  '/raw &lt;номер&gt; — сира відповідь API (для налагодження)',
].join('\n');
