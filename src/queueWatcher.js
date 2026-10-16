// Моніторинг е-черги: окремий вмикач і окремий інтервал. Коли зʼявились вільні дні — повідомлення й автовимкнення.
import { slotLabel } from './equeue.js';
import { esc } from './format.js';

export function createQueueWatcher({ store, tg, client, ownerId, config, log = console }) {
  const { state } = store;
  state.equeue ??= {};
  const q = state.equeue;
  q.enabled ??= false;
  q.intervalMinutes ??= config.equeue.defaultIntervalMinutes;
  q.errorStreak ??= 0;
  let timer = null;
  let running = null;
  let stopped = false;

  function foundRich(slots) {
    const items = slots.slice(0, 30).map((s) => `<li>${esc(slotLabel(s))}</li>`).join('');
    const more = slots.length > 30 ? `<p>&hellip; і ще ${slots.length - 30}</p>` : '';
    return `<h3>🎉 Е-черга: зʼявились вільні дні</h3><p>${esc(config.equeue.label)}</p><ul>${items}</ul>${more}<p><a href="${esc(config.equeue.url)}">Записатись</a></p><footer>Моніторинг вимкнено. Увімкнути знову: /queue on</footer>`;
  }
  function foundPlain(slots) {
    return `🎉 Е-черга: зʼявились вільні дні (${esc(config.equeue.label)})\n${slots.slice(0, 30).map((s) => `• ${esc(slotLabel(s))}`).join('\n')}\n${esc(config.equeue.url)}\n\nМоніторинг вимкнено. Увімкнути знову: /queue on`;
  }

  // notify=true — повідомляти і про порожній результат (ручна перевірка).
  async function check({ manual = false } = {}) {
    if (running) return running;
    running = (async () => {
      q.lastCheckedAt = new Date().toISOString();
      try {
        const { slots } = await client.check();
        q.errorStreak = 0;
        q.lastError = null;
        q.lastCount = slots.length;
        if (slots.length) {
          q.enabled = false;
          q.lastFoundAt = q.lastCheckedAt;
          q.lastFound = slots.slice(0, 30);
          store.save();
          clearTimeout(timer);
          await tg.sendRich(ownerId, foundRich(slots), foundPlain(slots));
          await client.close();
          log.log(`[equeue] знайдено ${slots.length}, моніторинг вимкнено`);
        } else {
          store.save();
          if (manual) await tg.sendMessage(ownerId, `Е-черга: вільних днів немає. ${q.enabled ? `Перевіряю кожні ${q.intervalMinutes} хв.` : 'Моніторинг вимкнено.'}`);
          log.log(`[equeue] ${q.lastCheckedAt} порожньо`);
        }
        return { slots };
      } catch (err) {
        q.errorStreak += 1;
        q.lastError = err.message;
        store.save();
        log.error(`[equeue] ${err.message}`);
        if (manual) await tg.sendMessage(ownerId, `⚠️ Е-черга: ${esc(err.message)}`);
        else if (q.errorStreak === 3) await tg.sendMessage(ownerId, `⚠️ Е-черга: 3 помилки поспіль, остання: ${esc(err.message)}. Продовжую спроби.`);
        if (q.errorStreak >= 3) await client.close(); // наступна спроба — зі свіжим Chrome
        return { error: err };
      }
    })().finally(() => { running = null; });
    return running;
  }

  function schedule(delayMs = q.intervalMinutes * 60_000) {
    clearTimeout(timer);
    if (stopped || !q.enabled) return;
    timer = setTimeout(async () => {
      try { await check(); } catch (err) { log.error('[equeue loop]', err); }
      schedule();
    }, delayMs);
  }

  async function enable() {
    q.enabled = true;
    q.errorStreak = 0;
    store.save();
    const r = await check({ manual: true });
    schedule();
    return r;
  }

  async function disable() {
    q.enabled = false;
    store.save();
    clearTimeout(timer);
    await client.close();
  }

  function setInterval(minutes) {
    q.intervalMinutes = minutes;
    store.save();
    if (q.enabled) schedule();
  }

  function start() { if (q.enabled) { check().catch(() => {}).finally(() => schedule()); } }
  async function stop() { stopped = true; clearTimeout(timer); await client.close(); }

  return { check, enable, disable, setInterval, schedule, start, stop, state: q };
}
