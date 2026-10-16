// Цикл опитування: перевіряє всі активні ТТН, шле власнику зміни.
import { fetchTracking, normalizeTracking, NotFoundError } from './novapost.js';
import { updateMessage, updateRich, esc } from './format.js';

export function createTracker({ store, tg, ownerId, config, log = console }) {
  const { state } = store;
  let timer = null;
  let running = null;
  let stopped = false;

  function snapshot(tr, t) {
    tr.headline = t.headline;
    tr.statusCode = t.statusCode;
    tr.lastEventAt = t.last?.date?.toISOString() ?? t.statusDate?.toISOString() ?? null;
    tr.lastKey = t.key;
    tr.delivered = t.delivered;
    tr.notFound = false;
    tr.lastError = null;
    tr.lastCheckedAt = new Date().toISOString();
  }

  // Повертає { changed, t } або кидає. notify=false — тільки оновити стан.
  async function checkOne(number, { notify = true } = {}) {
    const tr = state.trackings[number];
    if (!tr) return null;
    let raw;
    try {
      raw = await fetchTracking(number, { apiUrl: config.apiUrl });
    } catch (err) {
      tr.lastCheckedAt = new Date().toISOString();
      if (err instanceof NotFoundError) {
        const first = !tr.notFound;
        tr.notFound = true;
        tr.lastError = err.message;
        store.save();
        // Свіжостворені ТТН з'являються в API із затримкою — не спамимо, кажемо один раз.
        if (first && notify) await tg.sendMessage(ownerId, `❓ <code>${esc(number)}</code> поки не знайдено в Nova Post. Перевірятиму далі.`);
        return { changed: false, t: null, notFound: true };
      }
      tr.errorStreak = (tr.errorStreak ?? 0) + 1;
      tr.lastError = err.message;
      store.save();
      log.error(`[check ${number}] ${err.message}`);
      if (tr.errorStreak === 5 && notify) await tg.sendMessage(ownerId, `⚠️ <code>${esc(number)}</code>: 5 помилок поспіль, остання: ${esc(err.message)}`);
      return { changed: false, t: null, error: err };
    }
    tr.errorStreak = 0;
    const t = normalizeTracking(raw, number);
    const changed = tr.lastKey != null && tr.lastKey !== t.key;
    const wasFound = !tr.notFound && tr.lastKey != null;
    snapshot(tr, t);
    store.save();
    if (notify && (changed || !wasFound)) {
      await tg.sendRich(ownerId, updateRich(number, tr.name, t, config.tz), updateMessage(number, tr.name, t, config.tz));
    }
    return { changed, t };
  }

  async function checkAll({ notify = true } = {}) {
    if (running) return running;
    running = (async () => {
      const numbers = Object.entries(state.trackings).filter(([, tr]) => !tr.delivered).map(([n]) => n);
      let changed = 0;
      for (const n of numbers) {
        try {
          const r = await checkOne(n, { notify });
          if (r?.changed) changed++;
        } catch (err) {
          log.error(`[checkAll ${n}]`, err);
        }
      }
      log.log(`[check] ${new Date().toISOString()} перевірено ${numbers.length}, змін ${changed}, інтервал ${state.intervalMinutes} хв`);
      return { checked: numbers.length, changed };
    })().finally(() => { running = null; });
    return running;
  }

  function schedule(delayMs = state.intervalMinutes * 60_000) {
    if (stopped) return;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try { await checkAll(); } catch (err) { log.error('[loop]', err); }
      schedule();
    }, delayMs);
  }

  function setInterval(minutes) {
    state.intervalMinutes = minutes;
    store.save();
    schedule();
  }

  function stop() { stopped = true; clearTimeout(timer); }

  return { checkOne, checkAll, schedule, setInterval, stop };
}
