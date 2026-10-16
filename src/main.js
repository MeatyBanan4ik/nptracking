import { config, assertConfig } from './config.js';
import { createStore } from './store.js';
import { createTelegram } from './telegram.js';
import { createTracker } from './tracker.js';
import { createBot } from './bot.js';
import { createEqueueClient } from './equeue.js';
import { createQueueWatcher } from './queueWatcher.js';
import { fetchTracking, normalizeTracking } from './novapost.js';
import { statusMessage } from './format.js';

async function trackOnce(number) {
  const raw = await fetchTracking(number, { apiUrl: config.apiUrl });
  const t = normalizeTracking(raw, number);
  console.log(statusMessage(number, null, t, config.tz).replace(/<[^>]+>/g, ''));
  console.log('\n--- normalized ---');
  console.log(JSON.stringify({ ...t, actual: t.actual.length, planned: t.planned.length }, null, 2));
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv[0] === '--track') {
    if (!argv[1]) { console.error('usage: npm run track -- <ТТН>'); process.exit(2); }
    return trackOnce(argv[1]);
  }

  assertConfig();
  const store = createStore(config.dataDir, { intervalMinutes: config.defaultIntervalMinutes });
  const tg = createTelegram(config.botToken);
  const tracker = createTracker({ store, tg, ownerId: config.ownerId, config });
  const client = createEqueueClient({ ...config.equeue });
  const queue = createQueueWatcher({ store, tg, client, ownerId: config.ownerId, config });
  const bot = createBot({ store, tg, tracker, queue, ownerId: config.ownerId, config });

  const me = await tg.call('getMe', {}, { timeoutMs: 15_000 });
  const n = Object.keys(store.state.trackings).length;
  console.log(`nptracking: бот @${me.username}, власник ${config.ownerId}, ТТН у списку: ${n}, інтервал ${store.state.intervalMinutes} хв, е-черга: ${queue.state.enabled ? `увімкнена, ${queue.state.intervalMinutes} хв` : 'вимкнена'}, state: ${store.file}`);

  const ac = new AbortController();
  const shutdown = (sig) => {
    console.log(`\n${sig}: зупиняюсь`);
    tracker.stop(); ac.abort();
    queue.stop().catch(() => {}).finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  // Перша перевірка одразу (зміни, що сталися поки бот лежав, прилетять), далі за інтервалом.
  tracker.checkAll().catch((err) => console.error('[initial check]', err)).finally(() => tracker.schedule());
  queue.start();
  await tg.poll(bot.onUpdate, { signal: ac.signal });
}

main().catch((err) => { console.error(err); process.exit(1); });
