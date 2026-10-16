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

// Розділяє на активні й доставлені; /list показує активні, /list all — усе.
export function splitTrackings(trackings, { all = false } = {}) {
  const entries = Object.entries(trackings);
  const delivered = entries.filter(([, t]) => t.delivered);
  const shown = all ? entries : entries.filter(([, t]) => !t.delivered);
  return { shown, hiddenDelivered: all ? 0 : delivered.length, active: entries.length - delivered.length };
}

export function listMessage(trackings, intervalMinutes, tz, { all = false } = {}) {
  const { shown: entries, hiddenDelivered, active } = splitTrackings(trackings, { all });
  const tail = hiddenDelivered ? `\nДоставлених: ${hiddenDelivered} — /list all` : '';
  if (!entries.length) return `Активних відправлень немає. Надішли номер ТТН або /add &lt;номер&gt; [назва].${tail}\nІнтервал опитування: ${intervalMinutes} хв.`;
  const lines = entries.map(([num, tr]) => {
    const icon = tr.delivered ? '✅' : tr.notFound ? '❓' : '📦';
    const st = tr.headline ? ` — ${esc(tr.headline)}` : '';
    const when = tr.lastEventAt ? ` (${fmtDate(new Date(tr.lastEventAt), tz)})` : '';
    return `${icon} ${label(num, tr.name)}${st}${when}`;
  });
  return `${lines.join('\n')}\n\nІнтервал опитування: ${intervalMinutes} хв. Активних: ${active}.${tail}`;
}

export const HELP = [
  '<b>Nova Post трекер</b>',
  'Надішли номер ТТН (14 цифр) — додам у відстеження.',
  '',
  '/add &lt;номер&gt; [назва] — додати',
  '/del &lt;номер&gt; — прибрати',
  '/list — активні відправлення; /list all — разом із доставленими',
  '/status &lt;номер&gt; — повний маршрут',
  '/check — перевірити все зараз',
  '/interval [хвилин] — показати або змінити інтервал опитування',
  '/raw &lt;номер&gt; — сира відповідь API (для налагодження)',
  '',
  '<b>Е-черга паспортного сервісу</b>',
  '/queue — стан; /queue on | off — увімкнути/вимкнути',
  '/queue interval &lt;хв&gt; — окремий інтервал; /queue check — перевірити зараз',
].join('\n');

// ---------- Rich Messages (sendRichMessage, html) ----------
// Структура: заголовок з назвою, поточний крок великим, «Далі» як чекліст без галочок,
// пройдений маршрут згорнутий у <details>. Таблиці лише в /list.

const placeOf = (e) => [e.place, e.division].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(', ');

function stepItem(e, { checked, current = false }, tz) {
  const where = placeOf(e);
  const when = e.date ? fmtDate(e.date, tz) : '';
  const meta = [where, when].filter(Boolean).map(esc).join(' &#183; ');
  const text = current ? `<b>${esc(e.text)}</b>` : esc(e.text);
  return `<li><input type="checkbox"${checked ? ' checked' : ''}>${text}${meta ? ` &mdash; <i>${meta}</i>` : ''}</li>`;
}

function titleRich(num, name, icon) {
  return name
    ? `<h3>${icon} ${esc(name)}</h3><p><code>${esc(num)}</code></p>`
    : `<h3>${icon} <code>${esc(num)}</code></h3>`;
}

function routeRich(t, tz, { recent = 2 } = {}) {
  const parts = [];
  if (t.planned.length) {
    parts.push('<h4>Далі</h4>');
    parts.push(`<ul>${t.planned.map((e) => stepItem(e, { checked: false }, tz)).join('')}</ul>`);
  }
  const passed = [...t.actual].reverse(); // останній перший
  if (passed.length) {
    const head = passed.slice(0, recent);
    const rest = passed.slice(recent);
    parts.push('<h4>Пройдено</h4>');
    parts.push(`<ul>${head.map((e, i) => stepItem(e, { checked: true, current: i === 0 }, tz)).join('')}</ul>`);
    if (rest.length) {
      parts.push(`<details><summary>Ще ${rest.length} ${plural(rest.length, 'крок', 'кроки', 'кроків')}</summary><ul>${rest.map((e) => stepItem(e, { checked: true }, tz)).join('')}</ul></details>`);
    }
  }
  return parts.join('');
}

export function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

function currentRich(t, tz) {
  const e = t.last;
  const meta = e ? [placeOf(e), e.date ? fmtDate(e.date, tz) : ''].filter(Boolean).map(esc).join(' &#183; ') : '';
  const eta = t.scheduledDate && !t.delivered ? `<p>🏁 Очікувана доставка: <b>${fmtDate(t.scheduledDate, tz)}</b></p>` : '';
  return `<h2>${esc(t.headline)}</h2>${meta ? `<p>${meta}</p>` : ''}${eta}`;
}

export function updateRich(num, name, t, tz) {
  const icon = t.delivered ? '✅' : '📦';
  const kind = t.delivered ? '<footer>Доставлено</footer>' : '<footer>Оновлення статусу</footer>';
  return `${titleRich(num, name, icon)}${currentRich(t, tz)}<hr/>${routeRich(t, tz)}${kind}`;
}

export function statusRich(num, name, t, tz) {
  const icon = t.delivered ? '✅' : '📦';
  return `${titleRich(num, name, icon)}${currentRich(t, tz)}<hr/>${routeRich(t, tz, { recent: 3 })}`;
}

export function listRich(trackings, intervalMinutes, tz, { all = false } = {}) {
  const { shown: entries, hiddenDelivered, active } = splitTrackings(trackings, { all });
  const tail = hiddenDelivered ? ` &#183; доставлених ${hiddenDelivered} (<code>/list all</code>)` : '';
  if (!entries.length) return `<h3>📭 Активних відправлень немає</h3><p>Надішли номер ТТН або <code>/add номер назва</code>.</p><footer>Інтервал опитування: ${intervalMinutes} хв${tail}</footer>`;
  const rows = entries.map(([num, tr]) => {
    const icon = tr.delivered ? '✅' : tr.notFound ? '❓' : '📦';
    const what = tr.name ? `<b>${esc(tr.name)}</b><br><code>${esc(num)}</code>` : `<code>${esc(num)}</code>`;
    const st = tr.headline ? esc(tr.headline) : (tr.notFound ? 'не знайдено' : '&mdash;');
    const when = tr.lastEventAt ? esc(fmtDate(new Date(tr.lastEventAt), tz)) : '';
    return `<tr><td>${icon} ${what}</td><td>${st}</td><td>${when}</td></tr>`;
  });
  return `<h3>📦 ${all ? 'Усі відправлення' : 'Активні відправлення'}</h3><table bordered striped><tr><th>Що</th><th>Статус</th><th>Коли</th></tr>${rows.join('')}</table><footer>Активних: ${active} &#183; інтервал ${intervalMinutes} хв${tail}</footer>`;
}

export const HELP_RICH = [
  '<h3>Nova Post трекер</h3>',
  '<p>Надішли номер ТТН (можна з пробілами і назвою після) &mdash; додам у відстеження.</p>',
  '<table bordered><tr><th>Команда</th><th>Що робить</th></tr>',
  '<tr><td><code>/add номер [назва]</code></td><td>додати</td></tr>',
  '<tr><td><code>/del номер</code></td><td>прибрати</td></tr>',
  '<tr><td><code>/list</code> / <code>/list all</code></td><td>активні / разом із доставленими</td></tr>',
  '<tr><td><code>/status номер</code></td><td>повний маршрут</td></tr>',
  '<tr><td><code>/check</code></td><td>перевірити все зараз</td></tr>',
  '<tr><td><code>/interval [хв]</code></td><td>показати або змінити інтервал</td></tr>',
  '<tr><td><code>/raw номер</code></td><td>сира відповідь API</td></tr>',
  '</table>',
  '<h4>Е-черга паспортного сервісу</h4>',
  '<table bordered><tr><th>Команда</th><th>Що робить</th></tr>',
  '<tr><td><code>/queue</code></td><td>стан моніторингу</td></tr>',
  '<tr><td><code>/queue on</code> / <code>off</code></td><td>увімкнути / вимкнути</td></tr>',
  '<tr><td><code>/queue interval хв</code></td><td>окремий інтервал</td></tr>',
  '<tr><td><code>/queue check</code></td><td>перевірити зараз</td></tr>',
  '</table>',
  '<p>Коли зʼявляться вільні дні &mdash; надішлю список і вимкну моніторинг.</p>',
].join('');
