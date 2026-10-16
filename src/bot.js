// Обробка команд. Відповідаємо лише власнику, решту ігноруємо мовчки.
import { fetchTracking, normalizeTracking } from './novapost.js';
import { HELP, HELP_RICH, listMessage, listRich, statusMessage, statusRich, esc } from './format.js';

// Номер ТТН: 10–30 цифр, можна з пробілами/дефісами; міжнародні можуть містити літери (NP…UA).
const TTN_RE = /^[A-Z0-9]{8,30}$/i;
const HAS_DIGIT = /\d{6,}/;

// Із тексту виділяє номер і назву: провідні групи цифр зливаються в номер
// ("2045 1234 5678 90 Кросівки" → 20451234567890 + "Кросівки").
export function parseNumberAndName(text) {
  const tokens = String(text ?? '').trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return { number: '', name: '' };
  const first = tokens[0].replace(/-/g, '');
  if (!/^[A-Z0-9]+$/i.test(first) || !/\d/.test(first)) return { number: '', name: tokens.join(' ') };
  const parts = [first];
  let i = 1;
  if (/^\d+$/.test(first)) {
    while (i < tokens.length && /^\d+$/.test(tokens[i])) { parts.push(tokens[i]); i++; }
  }
  return { number: parts.join('').toUpperCase(), name: tokens.slice(i).join(' ').trim() };
}

export function createBot({ store, tg, tracker, ownerId, config, log = console }) {
  const { state } = store;
  const reply = (text) => { log.log(`[bot] → ${String(text).replace(/\s+/g, ' ').slice(0, 160)}`); return tg.sendMessage(ownerId, text); };
  const replyRich = (html, fallback) => { log.log(`[bot] ⇒ ${html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 160)}`); return tg.sendRich(ownerId, html, fallback); };

  async function add(number, name) {
    if (!TTN_RE.test(number) || !HAS_DIGIT.test(number)) return reply(`Не схоже на номер ТТН: <code>${esc(number)}</code>. Очікую 10–30 цифр (можна з пробілами).`);
    if (state.trackings[number]) {
      if (name && state.trackings[number].name !== name) {
        state.trackings[number].name = name;
        store.save();
        return reply(`✏️ <code>${esc(number)}</code> тепер «${esc(name)}».`);
      }
      return reply(`<code>${esc(number)}</code> вже відстежується.`);
    }
    state.trackings[number] = { name: name || undefined, addedAt: new Date().toISOString(), lastKey: null, notFound: false };
    store.save();
    const r = await tracker.checkOne(number, { notify: true });
    if (r?.t?.delivered) await reply('Відправлення вже доставлено — лишаю в списку як ✅, опитувати не буду.');
  }

  async function handleCommand(cmd, args, rawText) {
    switch (cmd) {
      case '/start':
      case '/help':
        return replyRich(HELP_RICH, HELP);
      case '/add': {
        const { number, name } = parseNumberAndName(args.join(' '));
        if (!number) return reply('Вкажи номер: /add 20451234567890 [назва]');
        return add(number, name);
      }
      case '/del':
      case '/rm':
      case '/remove': {
        const number = parseNumberAndName(args.join(' ')).number;
        if (!number || !state.trackings[number]) return reply(`Не знаю такого номера: <code>${esc(number ?? '')}</code>. Дивись /list.`);
        delete state.trackings[number];
        store.save();
        return reply(`🗑 <code>${esc(number)}</code> прибрано.`);
      }
      case '/list':
      case '/ls':
        return replyRich(listRich(state.trackings, state.intervalMinutes, config.tz), listMessage(state.trackings, state.intervalMinutes, config.tz));
      case '/status':
      case '/info': {
        const number = args[0] ?? (Object.keys(state.trackings).length === 1 ? Object.keys(state.trackings)[0] : null);
        if (!number) return reply('Вкажи номер: /status 20451234567890');
        const tr = state.trackings[number];
        try {
          const raw = await fetchTracking(number, { apiUrl: config.apiUrl });
          const t = normalizeTracking(raw, number);
          return replyRich(statusRich(number, tr?.name, t, config.tz), statusMessage(number, tr?.name, t, config.tz));
        } catch (err) {
          return reply(`⚠️ <code>${esc(number)}</code>: ${esc(err.message)}`);
        }
      }
      case '/check': {
        const r = await tracker.checkAll({ notify: true });
        return reply(r.checked ? `Перевірено ${r.checked}, змін: ${r.changed}.` : 'Нема чого перевіряти — список порожній.');
      }
      case '/interval': {
        if (!args[0]) return reply(`Інтервал опитування: ${state.intervalMinutes} хв. Змінити: /interval 5`);
        const m = args[0].match(/^(\d+)\s*(h|г|год)?$/i);
        let minutes = m ? Number(m[1]) * (m[2] ? 60 : 1) : NaN;
        if (!Number.isFinite(minutes) || minutes < config.minIntervalMinutes || minutes > config.maxIntervalMinutes) {
          return reply(`Інтервал — ціле число хвилин від ${config.minIntervalMinutes} до ${config.maxIntervalMinutes} (або, наприклад, 2h).`);
        }
        tracker.setInterval(minutes);
        return reply(`⏱ Інтервал опитування тепер ${minutes} хв.`);
      }
      case '/raw': {
        const number = args[0];
        if (!number) return reply('Вкажи номер: /raw 20451234567890');
        try {
          const raw = await fetchTracking(number, { apiUrl: config.apiUrl });
          const body = JSON.stringify(raw, null, 2);
          if (body.length < 3500) return reply(`<pre>${esc(body)}</pre>`);
          return tg.sendDocument(ownerId, `${number}.json`, body, `raw ${number}`);
        } catch (err) {
          return reply(`⚠️ <code>${esc(number)}</code>: ${esc(err.message)}`);
        }
      }
      default:
        return reply(`Не знаю команди <code>${esc(rawText)}</code>.\n\n${HELP}`);
    }
  }

  async function onUpdate(update) {
    const msg = update.message;
    if (!msg?.text) return;
    const from = String(msg.from?.id ?? '');
    const chat = String(msg.chat?.id ?? '');
    if (from !== ownerId || chat !== ownerId) {
      log.log(`[bot] ігнорую повідомлення від ${from} (чат ${chat})`);
      return;
    }
    const text = msg.text.trim();
    log.log(`[bot] ← ${text.slice(0, 200)}`);
    if (text.startsWith('/')) {
      const [cmdRaw, ...args] = text.split(/\s+/);
      const cmd = cmdRaw.replace(/@\w+$/, '').toLowerCase();
      return handleCommand(cmd, args, text);
    }
    // Голий номер (можна з пробілами і назвою після) — додаємо.
    const { number, name } = parseNumberAndName(text);
    if (number && HAS_DIGIT.test(number)) return add(number, name);
    return replyRich(`<p>Не схоже на номер ТТН.</p>${HELP_RICH}`, `Не схоже на номер ТТН. ${HELP}`);
  }

  return { onUpdate };
}
