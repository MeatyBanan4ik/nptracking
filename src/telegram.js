// Мінімальний клієнт Bot API на fetch: sendMessage, sendDocument, long polling getUpdates.
export function createTelegram(token, { fetchImpl = fetch } = {}) {
  const base = `https://api.telegram.org/bot${token}`;

  async function call(method, payload, { timeoutMs = 65_000 } = {}) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(`${base}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload ?? {}),
        signal: ctrl.signal,
      });
      const json = await res.json().catch(() => ({}));
      if (!json.ok) {
        const err = new Error(`Telegram ${method}: ${json.description ?? res.status}`);
        err.retryAfter = json.parameters?.retry_after;
        throw err;
      }
      return json.result;
    } finally {
      clearTimeout(timer);
    }
  }

  async function sendMessage(chatId, text, extra = {}) {
    const chunks = splitMessage(text);
    let last;
    for (const chunk of chunks) {
      try {
        last = await call('sendMessage', { chat_id: chatId, text: chunk, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });
      } catch (err) {
        if (err.retryAfter) {
          await sleep((err.retryAfter + 1) * 1000);
          last = await call('sendMessage', { chat_id: chatId, text: chunk, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });
        } else if (/can't parse entities/i.test(err.message)) {
          last = await call('sendMessage', { chat_id: chatId, text: chunk.replace(/<[^>]+>/g, ''), ...extra });
        } else throw err;
      }
    }
    return last;
  }

  // Rich Message (Bot API 10.1+). При будь-якій 4xx-помилці шлемо fallbackHtml звичайним sendMessage —
  // повідомлення не має губитись через розмітку.
  async function sendRich(chatId, html, fallbackHtml, extra = {}) {
    try {
      return await call('sendRichMessage', { chat_id: chatId, rich_message: { html, skip_entity_detection: true }, ...extra });
    } catch (err) {
      if (err.retryAfter) {
        await sleep((err.retryAfter + 1) * 1000);
        return sendRich(chatId, html, fallbackHtml, extra);
      }
      console.error(`[tg] sendRichMessage не вдалось (${err.message}), шлю звичайним текстом`);
      return sendMessage(chatId, fallbackHtml ?? html.replace(/<[^>]+>/g, ''), extra);
    }
  }

  async function sendDocument(chatId, filename, content, caption) {
    const form = new FormData();
    form.append('chat_id', String(chatId));
    if (caption) form.append('caption', caption);
    form.append('document', new Blob([content], { type: 'application/json' }), filename);
    const res = await fetchImpl(`${base}/sendDocument`, { method: 'POST', body: form });
    const json = await res.json().catch(() => ({}));
    if (!json.ok) throw new Error(`Telegram sendDocument: ${json.description ?? res.status}`);
    return json.result;
  }

  // Викликає onUpdate для кожного апдейту; крутиться до abort.
  async function poll(onUpdate, { signal } = {}) {
    let offset = 0;
    await call('deleteWebhook', { drop_pending_updates: false }).catch(() => {});
    while (!signal?.aborted) {
      try {
        const updates = await call('getUpdates', { offset, timeout: 50, allowed_updates: ['message'] });
        for (const u of updates) {
          offset = u.update_id + 1;
          try { await onUpdate(u); } catch (err) { console.error('[tg] onUpdate:', err); }
        }
      } catch (err) {
        if (signal?.aborted) break;
        console.error('[tg] getUpdates:', err.message);
        await sleep(err.retryAfter ? (err.retryAfter + 1) * 1000 : 5000);
      }
    }
  }

  return { call, sendMessage, sendRich, sendDocument, poll };
}

export function splitMessage(text, limit = 4096) {
  if (text.length <= limit) return [text];
  const out = [];
  let rest = text;
  while (rest.length > limit) {
    let cut = rest.lastIndexOf('\n', limit);
    if (cut < limit / 2) cut = limit;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/, '');
  }
  if (rest) out.push(rest);
  return out;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
