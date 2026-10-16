// Е-черга паспортного сервісу (odesa3.pasport.org.ua). Сайт за Cloudflare: cf_clearance привʼязаний до
// TLS-відбитка Chrome, тому з Node/curl приходить 403 «Just a moment», а headless Chrome челендж не проходить.
// Працює лише справжній Chrome із вікном — тримаємо його за межами екрана й робимо POST зсередини сторінки.
import { chromium } from 'playwright-core';

const CHALLENGE_RE = /зачекайте|just a moment|один момент/i;

export function extractSlots(json) {
  if (Array.isArray(json)) return json;
  if (!json || typeof json !== 'object') return [];
  for (const key of ['days', 'data', 'dates', 'slots', 'items']) {
    if (Array.isArray(json[key])) return json[key];
  }
  const firstArray = Object.values(json).find(Array.isArray);
  return firstArray ?? [];
}

export function slotLabel(slot) {
  if (slot == null) return '';
  if (typeof slot !== 'object') return String(slot);
  const parts = ['date', 'day', 'title', 'name', 'label', 'value', 'time'].map((k) => slot[k]).filter((v) => v != null && v !== '');
  return parts.length ? parts.map(String).join(' ') : JSON.stringify(slot);
}

export function createEqueueClient({ url, centerId, serviceId, profileDir, log = console }) {
  let ctx = null;
  let page = null;
  let csrf = null;
  const origin = new URL(url).origin;

  async function ensureBrowser() {
    if (ctx) return;
    ctx = await chromium.launchPersistentContext(profileDir, {
      channel: 'chrome',
      headless: false,
      viewport: null,
      locale: 'uk-UA',
      args: ['--window-position=-3000,-3000', '--window-size=480,320', '--disable-background-timer-throttling'],
    });
    ctx.on('close', () => { ctx = null; page = null; csrf = null; });
    page = ctx.pages()[0] ?? await ctx.newPage();
    log.log('[equeue] Chrome запущено');
  }

  // Відкриває сторінку, чекає проходження Cloudflare, дістає csrf із конфігу форми.
  async function loadPage({ timeoutMs = 60_000 } = {}) {
    await ensureBrowser();
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const title = await page.title().catch(() => '');
      if (title && !CHALLENGE_RE.test(title)) break;
      await page.waitForTimeout(1000);
    }
    const title = await page.title().catch(() => '');
    if (CHALLENGE_RE.test(title)) throw new Error('Cloudflare challenge не пройдено за відведений час');
    csrf = await page.evaluate(() => {
      const html = document.documentElement.outerHTML;
      const m = html.match(/&quot;csrf&quot;:&quot;([0-9a-f]{32})&quot;/) || html.match(/"csrf":"([0-9a-f]{32})"/);
      return m?.[1] ?? null;
    });
    if (!csrf) throw new Error('Не знайшов csrf-токен на сторінці е-черги');
  }

  async function postDays() {
    return page.evaluate(async ({ path, tok, centerId, serviceId }) => {
      const fd = new FormData();
      fd.append('form', 'days');
      fd.append('ServiceCenterId', String(centerId));
      fd.append('ServiceId', String(serviceId));
      fd.append(tok, '1');
      const r = await fetch(path, { method: 'POST', body: fd, headers: { accept: 'application/json, text/plain, */*' } });
      return { status: r.status, text: await r.text() };
    }, { path: new URL(url).pathname, tok: csrf, centerId, serviceId });
  }

  // Повертає { slots, raw }. Один раз перевантажує сторінку, якщо токен/сесія протухли.
  async function check() {
    if (!ctx || !csrf || !page.url().startsWith(origin)) await loadPage();
    let res = await postDays().catch((err) => ({ status: 0, text: String(err?.message ?? err) }));
    const stale = (r) => r.status !== 200 || /Помилка доступу|just a moment|зачекайте|<html/i.test(r.text);
    if (stale(res)) {
      log.log(`[equeue] відповідь ${res.status} «${res.text.slice(0, 60).replace(/\s+/g, ' ')}», перевантажую сторінку`);
      await loadPage();
      res = await postDays();
      if (stale(res)) throw new Error(`Е-черга відповіла ${res.status}: ${res.text.slice(0, 120).replace(/\s+/g, ' ')}`);
    }
    let json;
    try { json = JSON.parse(res.text); } catch { throw new Error(`Не JSON від е-черги: ${res.text.slice(0, 120)}`); }
    return { slots: extractSlots(json), raw: json };
  }

  async function close() {
    const c = ctx; ctx = null; page = null; csrf = null;
    if (c) await c.close().catch(() => {});
    if (c) log.log('[equeue] Chrome закрито');
  }

  return { check, close, isOpen: () => !!ctx };
}
