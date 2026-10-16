// Обробка команд. Відповідаємо лише власнику, решту ігноруємо мовчки.
import { fetchTracking, normalizeTracking } from './novapost.js';
import { HELP, listMessage, statusMessage, esc } from './format.js';

const TTN_RE = /^\d{10,20}$/;

export function createBot({ store, tg, tracker, ownerId, config, log = console }) {
  const { state } = store;
  const reply = (text) => tg.sendMessage(ownerId, text);

  async function add(number, name) {
    if (!TTN_RE.test(number)) return reply(`Номер ТТН — це 10–20 цифр, а не <code>${esc(number)}</code>.`);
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
        return reply(HELP);
      case '/add': {
        const [number, ...rest] = args;
        if (!number) return reply('Вкажи номер: /add 20451234567890 [назва]');
        return add(number, rest.join(' ').trim());
      }
      case '/del':
      case '/rm':
      case '/remove': {
        const number = args[0];
        if (!number || !state.trackings[number]) return reply(`Не знаю такого номера: <code>${esc(number ?? '')}</code>. Дивись /list.`);
        delete state.trackings[number];
        store.save();
        return reply(`🗑 <code>${esc(number)}</code> прибрано.`);
      }
      case '/list':
      case '/ls':
        return reply(listMessage(state.trackings, state.intervalMinutes, config.tz));
      case '/status':
      case '/info': {
        const number = args[0] ?? (Object.keys(state.trackings).length === 1 ? Object.keys(state.trackings)[0] : null);
        if (!number) return reply('Вкажи номер: /status 20451234567890');
        const tr = state.trackings[number];
        try {
          const raw = await fetchTracking(number, { apiUrl: config.apiUrl });
          const t = normalizeTracking(raw, number);
          return reply(statusMessage(number, tr?.name, t, config.tz));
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
    if (text.startsWith('/')) {
      const [cmdRaw, ...args] = text.split(/\s+/);
      const cmd = cmdRaw.replace(/@\w+$/, '').toLowerCase();
      return handleCommand(cmd, args, text);
    }
    // Голий номер (можна з назвою після пробілу) — додаємо.
    const [first, ...rest] = text.split(/\s+/);
    const number = first.replace(/\s/g, '');
    if (TTN_RE.test(number)) return add(number, rest.join(' ').trim());
    return reply(`Не схоже на номер ТТН. ${HELP}`);
  }

  return { onUpdate };
}
