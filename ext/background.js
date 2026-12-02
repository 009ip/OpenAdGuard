importScripts('cheatsheet.js');

const HARDCODED_KEY = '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';

const HOST = atob('YXBpLmdyb3EuY29t');
const API_BASE = `https://${HOST}/openai/v1`;
const CHAT_URL = `${API_BASE}/chat/completions`;
const MODELS_URL = `${API_BASE}/models`;

const BANK_PATH = 'bank/bank.json';
const VERIFY_MODELS = ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b'];

const MAX_FETCH_BYTES = 12 * 1024 * 1024;
const MAX_OUT_BYTES = 4 * 1024 * 1024;

async function getKey() {
  if (HARDCODED_KEY) return HARDCODED_KEY;
  const { apiKey } = await chrome.storage.local.get('apiKey');
  return apiKey || '';
}

function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

async function apiCall(url, { method = 'GET', body, retries = 2 } = {}) {
  const key = await getKey();
  if (!key) return { ok: false, status: 0, error: 'No API key stored' };

  let last = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    let res;
    try {
      res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
        body: body ? JSON.stringify(body) : undefined
      });
    } catch (err) {
      return { ok: false, status: 0, error: `Network: ${err.message}` };
    }

    if (res.ok) return { ok: true, status: res.status, data: await res.json().catch(() => null) };

    const payload = await res.json().catch(() => null);
    const apiMsg = payload?.error?.message || '';

    if (res.status === 401) return { ok: false, status: 401, error: apiMsg || 'Invalid API key (401)' };
    if (res.status === 403) return { ok: false, status: 403, error: apiMsg || 'Key lacks access to this resource (403)' };

    last = apiMsg || `HTTP ${res.status}`;
    if (res.status !== 429) return { ok: false, status: res.status, error: last };

    const secs = Number(res.headers.get('retry-after'));
    const waitMs = Math.min(Number.isFinite(secs) && secs > 0 ? secs * 1000 : (attempt + 1) * 2000, 20000);
    if (attempt < retries) await new Promise(r => setTimeout(r, waitMs));
  }
  return { ok: false, status: 429, error: last || 'Rate limited after retries' };
}

async function fetchImageDataUrl(url) {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);

  const buf = await res.arrayBuffer();
  if (buf.byteLength > MAX_FETCH_BYTES) throw new Error('image too large to fetch');

  const declared = (res.headers.get('content-type') || '').split(';')[0].trim();
  let blob = new Blob([buf], { type: declared || 'image/jpeg' });

  // Downscale before base64: inline images are capped upstream and a 4 MP
  // photo blows past that. Vision only needs ~1 MP of a quiz diagram.
  try {
    const bitmap = await createImageBitmap(blob);
    const maxDim = 1024;
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(w, h);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, w, h);
    if (typeof bitmap.close === 'function') bitmap.close();
    blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
  } catch (_) {}

  if (blob.size > MAX_OUT_BYTES) throw new Error('image too large after downscale');

  const mime = blob.type && /^image\//.test(blob.type) ? blob.type : 'image/jpeg';
  return `data:${mime};base64,${toBase64(await blob.arrayBuffer())}`;
}

/* ============================ BANK ============================ */

function lettersOf(v) {
  const out = [];
  const push = x => {
    if (x == null) return;
    if (Array.isArray(x)) return x.forEach(push);
    const s = String(x).trim();
    if (!s) return;
    if (s[0] === '[' || s[0] === '{') {
      try { return push(JSON.parse(s)); } catch (_) {}
    }
    for (const m of s.matchAll(/(?:^|[^A-Za-z])([A-E])(?![A-Za-z])/g)) out.push(m[1].toUpperCase());
  };
  push(v);
  return out;
}

// Re-read from disk on every trigger with a cache-buster, so swapping
// bank/bank.json takes effect on the next hold without a reload.
async function loadBank() {
  try {
    const url = chrome.runtime.getURL(BANK_PATH) + '?t=' + Date.now();
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return null;

    const root = await res.json();
    const items = [];

    for (const bank of root.banks || []) {
      const name = bank?.catalog?.nama || 'bank';
      for (const [type, block] of Object.entries(bank.byType || {})) {
        for (const su of block?.ujian?.soalUjian || []) {
          const s = su.soal;
          if (!s?.pertanyaan) continue;

          const letters = [...new Set([...lettersOf(s.kjPg), ...lettersOf(s.jawabanPgKompleks)])];
          const texts = letters.map(L => s['jawaban' + L]).filter(Boolean).map(t => String(t).trim());
          const free = s.kjUraian || s.jawabanBenar || s.jawabanIsian;

          if (letters.length) {
            items.push({ raw: s.pertanyaan, letters, texts, type, bank: name });
          } else if (free) {
            items.push({ raw: s.pertanyaan, letters: [], texts: [String(free).trim()], type, bank: name });
          }
        }
      }
    }

    return items.length ? SABCheat.build(items) : null;
  } catch (_) {
    return null;
  }
}

async function aiVerify(msg) {
  const body = {
    model: VERIFY_MODELS[0],
    temperature: 0,
    max_tokens: 8,
    messages: [{
      role: 'user',
      content: `Soal ujian:\n${msg.text}\n\n` +
        `Pilihan:\n${msg.options.map(o => `${o.letter}. ${o.text}`).join('\n')}\n\n` +
        `Kunci yang dipilih: ${msg.chosen.map(o => `${o.letter}. ${o.text}`).join(' | ')}\n\n` +
        'Apakah kunci itu benar untuk soal ini? Jawab YES atau NO saja.'
    }]
  };

  let r = await apiCall(CHAT_URL, { method: 'POST', body, retries: 0 });
  if (!r.ok && /model/i.test(r.error || '')) {
    r = await apiCall(CHAT_URL, { method: 'POST', body: { ...body, model: VERIFY_MODELS[1] }, retries: 0 });
  }

  const txt = r.data?.choices?.[0]?.message?.content || '';
  const verdict = /^\s*yes/i.test(txt) ? 'yes' : /^\s*no/i.test(txt) ? 'no' : 'unknown';
  return { ok: r.ok, verdict, error: r.error };
}

/* ============================ ROUTING ============================ */

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return;
  (async () => {
    try {
      switch (msg.type) {
        case 'fetchImage':
          sendResponse({ ok: true, dataUrl: await fetchImageDataUrl(msg.url) });
          return;
        case 'apiChat':
          sendResponse(await apiCall(CHAT_URL, { method: 'POST', body: msg.body }));
          return;
        case 'apiModels':
          sendResponse(await apiCall(MODELS_URL));
          return;
        case 'cheatSearch': {
          const idx = await loadBank();
          if (!idx) { sendResponse({ ok: true, hit: null, reason: 'no bank' }); return; }
          sendResponse({ ok: true, hit: SABCheat.search(idx, msg.text, msg.fp) });
          return;
        }
        case 'cheatStats': {
          const idx = await loadBank();
          sendResponse({ ok: true, size: idx ? idx.list.length : 0 });
          return;
        }
        case 'aiVerify':
          sendResponse(await aiVerify(msg));
          return;
      }
    } catch (err) {
      sendResponse({ ok: false, status: 0, error: err.message });
    }
  })();
  return true;
});

// Toolbar icon: run diagnostics (turns console output on for this page).
chrome.action.onClicked.addListener((tab) => {
  if (tab.id) chrome.tabs.sendMessage(tab.id, { type: 'diag' }).catch(() => {});
});