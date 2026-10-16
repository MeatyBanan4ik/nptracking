const env = process.env;

function int(name, fallback) {
  const v = Number.parseInt(env[name] ?? '', 10);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

export const config = {
  botToken: env.TELEGRAM_BOT_TOKEN ?? '',
  ownerId: String(env.OWNER_TELEGRAM_ID ?? '').trim(),
  defaultIntervalMinutes: int('CHECK_INTERVAL_MINUTES', 2),
  apiUrl: (env.NOVAPOST_API_URL ?? 'https://api.novapost.com/site/v.1.0/shipments/tracking').replace(/\/$/, ''),
  dataDir: env.DATA_DIR ?? './data',
  tz: env.TZ_NAME ?? 'Europe/Kyiv',
  minIntervalMinutes: 1,
  maxIntervalMinutes: 24 * 60,
  equeue: {
    url: env.EQUEUE_URL ?? 'https://odesa3.pasport.org.ua/solutions/e-queue',
    centerId: env.EQUEUE_CENTER_ID ?? '19',
    serviceId: env.EQUEUE_SERVICE_ID ?? '4',
    label: env.EQUEUE_LABEL ?? 'Одеса, вул. Європейська 27/1 — закордонний паспорт / ID-картка',
    defaultIntervalMinutes: int('EQUEUE_INTERVAL_MINUTES', 5),
    profileDir: env.EQUEUE_PROFILE_DIR ?? `${env.DATA_DIR ?? './data'}/chrome-profile`,
  },
};

export function assertConfig() {
  const missing = [];
  if (!config.botToken) missing.push('TELEGRAM_BOT_TOKEN');
  if (!config.ownerId) missing.push('OWNER_TELEGRAM_ID');
  if (missing.length) throw new Error(`Не заданы переменные окружения: ${missing.join(', ')} (см. .env.example)`);
}
