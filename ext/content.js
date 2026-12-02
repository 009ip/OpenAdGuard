// Ordered preference. Resolved against the live /models list at runtime.
const ANSWER_MODELS = ["openai/gpt-oss-120b", "qwen/qwen3.8-27b"];
const VISION_MODELS = [
    "qwen/qwen3.8-27b",
    "qwen/qwen3-vl-32b-instruct",
    "meta-llama/llama-4-maverick-17b-128e-instruct"
];
const SCOPED_HOSTS = ['lmspro.id', 'cazboxedu.id', 'webbrowsertools.com'];
const TEXT_INPUT_TYPES = /^(text|search|number|email|url|password|tel)$/i;

const MULTI_HINTS = /(pilihan\s*ganda\s*kompleks|lebih\s+dari\s+satu|semua\s+jawaban\s+(yang\s+)?benar|jawaban\s+(yang\s+)?benar\s+(bisa|dapat|lebih)|pilih\s+(semua|beberapa|lebih)|pilih\s+\d+\s+jawaban|\d+\s+jawaban\s+(yang\s+)?benar)/i;

// Same value as HARDCODED_KEY in background.js. Empty = fall back to storage.
const HARDCODED_KEY = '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';

const HOLD_MS = 5000;          // right-click hold duration
const BLOCK_MENU = true;       // swallow the context menu so it never covers the page

// Dot count encodes the source. 1 = cheatsheet, 2 = the AI touched it.
// Both are plain periods so it reads as nothing from a distance.
const DOTS_BANK = 1;
const DOTS_AI = 2;
const VERIFY_TIMEOUT = 8000;   // verify never blocks delivery past this

const HOTKEY_ANSWER = 'Shift+S'; // silent backup
const HOTKEY_DEBUG = 'Alt+Shift+S';
const HOTKEY_BANK = 'Alt+Shift+C';

let resolvedAnswer = null;
let resolvedVision = null;
let API_KEY = "";
let busy = false;
let keyTrace = true;
let lastKey = null;

let CHEAT_ON = true;
let CHEAT_ONLY = false;
let CHEAT_TOAST = true;

const IS_TOP = (() => { try { return window.top === window; } catch (_) { return true; } })();

/* ============================ LOG ============================ */
/* Everything is a no-op until enableLogging() runs. Only the debug
   hotkey, the toolbar icon and __sabDiag() reach it. */

const TAG = '%c[SAB]';
const TAG_STYLE = 'color:#2962ff;font-weight:700';

const noop = () => {};
let DEBUG = false;

let log = noop;
let warn = noop;
let fail = noop;
let traceKey = noop;
let table = noop;
let group = noop;
let groupEnd = noop;

function enableLogging() {
    if (DEBUG) return;
    DEBUG = true;
    log = (...a) => console.log(TAG, TAG_STYLE, ...a);
    warn = (...a) => console.warn(TAG, TAG_STYLE, ...a);
    fail = (...a) => console.error(TAG, TAG_STYLE, ...a);
    traceKey = (...a) => console.debug(TAG, TAG_STYLE, ...a);
    table = (d) => console.table(d);
    group = (t) => console.groupCollapsed(`%c[SAB] ${t}`, TAG_STYLE);
    groupEnd = () => console.groupEnd();
}

function msSince(t0) {
    return `${Math.round(performance.now() - t0)}ms`;
}

function recorder(label) {
    const results = [];
    const mark = (name, ok, detail = '') => {
        results.push({ check: name, result: ok ? 'PASS' : 'FAIL', detail });
        (ok ? log : fail)(`${ok ? 'PASS' : 'FAIL'} · ${name}${detail ? ' · ' + detail : ''}`);
    };
    return { label, results, mark };
}

/* ============================ PREFS ============================ */

function loadPrefs() {
    return new Promise(resolve => {
        chrome.storage.local.get(['keyTrace', 'cheatOn', 'cheatOnly', 'cheatToast'], s => {
            if (typeof s.keyTrace === 'boolean') keyTrace = s.keyTrace;
            if (typeof s.cheatOn === 'boolean') CHEAT_ON = s.cheatOn;
            if (typeof s.cheatOnly === 'boolean') CHEAT_ONLY = s.cheatOnly;
            if (typeof s.cheatToast === 'boolean') CHEAT_TOAST = s.cheatToast;
            resolve();
        });
    });
}

chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.keyTrace) { keyTrace = !!changes.keyTrace.newValue; log('key trace', keyTrace ? 'on' : 'off'); }
    if (changes.cheatOn) CHEAT_ON = !!changes.cheatOn.newValue;
    if (changes.cheatOnly) CHEAT_ONLY = !!changes.cheatOnly.newValue;
    if (changes.cheatToast) CHEAT_TOAST = !!changes.cheatToast.newValue;
});

// Code-based so layout and shifted punctuation never matter.
function matchBinding(e) {
    if (e.ctrlKey || e.metaKey) return null;
    if (!e.shiftKey) return null;
    if (e.code === 'KeyC' && e.altKey) return 'bank';
    if (e.code !== 'KeyS') return null;
    return e.altKey ? 'debug' : 'answer';
}

/* ============================ PLUMBING ============================ */

function relay(msg) {
    return new Promise(resolve => {
        chrome.runtime.sendMessage(msg, r => {
            void chrome.runtime.lastError;
            resolve(r || { ok: false, error: 'no response from background (worker asleep?)' });
        });
    });
}

function getApiKey() {
    return new Promise(resolve => {
        if (HARDCODED_KEY) { API_KEY = HARDCODED_KEY; return resolve(API_KEY); }
        chrome.storage.local.get(['apiKey'], (stored) => {
            API_KEY = stored.apiKey || "";
            resolve(API_KEY);
        });
    });
}

async function chatRequest(body) {
    const r = await relay({ type: 'apiChat', body });
    if (r.ok) return r.data;
    throw new Error(r.error || `HTTP ${r.status}`);
}

function isModelError(err) {
    return /does not exist|do not have access|decommission|model_not_found/i.test(err.message);
}

async function resolveModels() {
    const r = await relay({ type: 'apiModels' });
    if (!r.ok) throw new Error(r.error || 'could not list models');
    const ids = new Set((r.data?.data || []).map(m => m.id));
    resolvedAnswer = ANSWER_MODELS.find(m => ids.has(m)) || null;
    resolvedVision = VISION_MODELS.find(m => ids.has(m)) || null;
    return { ids };
}

async function chatWithModels(models, messages, opts = {}) {
    let lastErr = null;
    const seen = new Set();
    for (const model of models) {
        if (!model || seen.has(model)) continue;
        seen.add(model);
        const body = {
            model,
            messages,
            temperature: opts.temperature ?? 0.2,
            max_tokens: opts.max_tokens ?? 2048
        };
        if (/^(qwen\/|openai\/gpt-oss)/.test(model)) {
            body.reasoning_effort = opts.reasoning_effort || 'low';
        }
        try {
            const t0 = performance.now();
            const data = await chatRequest(body);
            log('model ok', model, msSince(t0), 'usage:', JSON.stringify(data?.usage || null));
            return { data, model };
        } catch (err) {
            lastErr = err;
            if (!isModelError(err)) throw err;
            warn('model rejected, next candidate:', model, '→', err.message);
        }
    }
    throw lastErr || new Error('no model candidates');
}

function stripThinking(text) {
    return (text || '')
        .replace(/ thinking[\s\S]*?<\/think>/gi, '')
        .replace(/```(?:\w*)\n?([\s\S]*?)```/g, '$1')
        .trim();
}

/* ============================ CAPTURE ============================ */

function downscaleAndEncode(img) {
    return new Promise((resolve, reject) => {
        try {
            const maxDim = 1024;
            const w0 = img.naturalWidth || img.width;
            const h0 = img.naturalHeight || img.height;
            if (!w0 || !h0) return reject(new Error('no dimensions'));
            const scale = Math.min(1, maxDim / Math.max(w0, h0));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(w0 * scale));
            canvas.height = Math.max(1, Math.round(h0 * scale));
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            canvas.toBlob(b => {
                if (!b) return reject(new Error('toBlob failed'));
                const reader = new FileReader();
                reader.onloadend = () => resolve(reader.result);
                reader.onerror = reject;
                reader.readAsDataURL(b);
            }, 'image/jpeg', 0.8);
        } catch (err) {
            reject(err);
        }
    });
}

async function getImageDataUrl(img) {
    try {
        const resp = await relay({ type: 'fetchImage', url: img.currentSrc || img.src });
        if (resp?.ok && resp.dataUrl) return resp.dataUrl;
        warn('background image fetch failed:', resp?.error);
    } catch (err) {
        warn('background image fetch unavailable:', err.message);
    }
    try {
        return await downscaleAndEncode(img);
    } catch (err) {
        throw new Error(`Image capture failed: ${err.message}`);
    }
}

async function visionExtract(dataUrl, questionText) {
    const prompt = questionText
        ? `This image is part of a quiz question. Read and extract ALL text from this image. Combine with the question text provided. Return only the extracted content, nothing else.\n\nQuestion text: ${questionText}`
        : 'Read and extract ALL text from this image. Return only the extracted content, nothing else.';

    const models = [resolvedVision, ...VISION_MODELS.filter(m => m !== resolvedVision)];
    const { data } = await chatWithModels(models, [{
        role: "user",
        content: [
            { type: "text", text: prompt },
            { type: "image_url", image_url: { url: dataUrl } }
        ]
    }], { temperature: 0.1, max_tokens: 2048, reasoning_effort: 'none' });

    return stripThinking(data.choices?.[0]?.message?.content) || questionText;
}

async function wikiSearch(query) {
    try {
        const terms = query.replace(/\s+/g, ' ').trim().split(' ').slice(0, 8).join(' ');
        const resp = await fetch(`https://id.wikipedia.org/w/api.php?action=query&format=json&origin=*&list=search&srlimit=3&srsearch=${encodeURIComponent(terms)}`);
        const data = await resp.json();
        const hits = data?.query?.search || [];
        return hits.map(h => `${h.title}: ${h.snippet.replace(/<[^>]+>/g, '')}`).join('\n');
    } catch (err) {
        warn('wiki search unavailable:', err.message);
        return '';
    }
}

/* ============================ DELIVERY ============================ */

function scrapeOptions() {
    return Array.from(document.querySelectorAll('.form-check-exam-ss')).map(el => {
        const input = el.querySelector('input[type="radio"], input[type="checkbox"]');
        return {
            el,
            input,
            type: input ? input.type : '',
            label: el.querySelector('.list-jawaban-soal'),
            textEl: el.querySelector('.konten-list-jawaban-soal'),
            letter: el.querySelector('h6')?.innerText?.trim().replace('.', '').toUpperCase() || '',
            text: el.querySelector('.konten-list-jawaban-soal')?.innerText?.trim() || ''
        };
    }).filter(o => o.letter || o.text);
}

function getEssayEditor() {
    return document.querySelector('.note-editor .note-editable') || document.querySelector('.note-editable[contenteditable]');
}

function isPlaceholder(text) {
    return /^(?:[-_–—.\s*]|none|n\/a|kosong|tidak ada jawaban)$/i.test(text.trim());
}

function detectMulti(options, text) {
    if (options.some(o => o.type === 'checkbox')) return true;
    return MULTI_HINTS.test(text || '');
}

function expectedCount(text) {
    const m = (text || '').match(/(?:pilih|pilihlah|jawaban\s+(?:yang\s+)?benar)\D{0,24}?(\d+)/i)
        || (text || '').match(/(\d+)\s+jawaban\s+(?:yang\s+)?benar/i);
    if (!m) return null;
    const n = parseInt(m[1], 10);
    return n >= 2 && n <= 8 ? n : null;
}

// Collect every valid letter. The leading run is preferred so trailing
// explanation prose cannot inject stray letters.
function parseLetters(raw, valid) {
    const clean = stripThinking(raw);
    const scan = (str) => {
        const out = [];
        const re = /(?:^|[^A-Za-z])([A-E])(?![A-Za-z])/g;
        let m;
        while ((m = re.exec(str))) {
            const L = m[1].toUpperCase();
            if (valid.has(L) && !out.includes(L)) out.push(L);
        }
        return out;
    };
    const lead = clean.match(/^\s*(?:jawaban\s*:?\s*)?((?:[A-E](?:\s*[,.;\-&/]|\s+dan|\s+and|\s)*)+)/i);
    if (lead) {
        const out = scan(lead[1]);
        if (out.length) return out;
    }
    return scan(clean);
}

function clearDots() {
    document.querySelectorAll('.sab-dots').forEach(n => n.remove());
}

function markOption(opt, dots) {
    const host = opt.textEl || opt.label;
    if (!host) return;
    let span = host.querySelector('.sab-dots');
    if (!span) {
        span = document.createElement('span');
        span.className = 'sab-dots';
        span.style.cssText = 'color:inherit;font-weight:700;white-space:pre;letter-spacing:0';
        host.appendChild(span);
    }
    span.textContent = ' ' + '.'.repeat(dots);
}

// Never click. The dot is the only thing that lands on the page.
function dotOptions(list, dots) {
    for (const opt of list) {
        markOption(opt, dots);
        log('dotted', `${opt.letter}.`, dots === DOTS_AI ? '(ai)' : '(bank)', opt.text.slice(0, 70));
    }
}

function deliverMCQ(answerRaw, options, multi = false) {
    const clean = stripThinking(answerRaw);
    const valid = new Set(options.map(o => o.letter).filter(Boolean));

    let letters = parseLetters(answerRaw, valid);
    if (!multi) letters = letters.slice(0, 1);

    if (letters.length) {
        const picked = options.filter(o => letters.includes(o.letter));
        if (picked.length) { dotOptions(picked, DOTS_AI); return true; }
    }

    const hits = options.filter(o => !isPlaceholder(o.text) && o.text.length > 3 &&
        clean.toLowerCase().includes(o.text.toLowerCase()));
    if (hits.length) { dotOptions(multi ? hits : hits.slice(0, 1), DOTS_AI); return true; }

    warn('no option matched; raw answer:', clean);
    if (navigator.clipboard) navigator.clipboard.writeText(clean).catch(() => {});
    return false;
}

function escapeHtml(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function syncTextarea(ta, html) {
    if (!ta) return;
    ta.value = html;
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.dispatchEvent(new Event('change', { bubbles: true }));
}

function deliverEssay(answerRaw) {
    const clean = stripThinking(answerRaw);
    if (!clean || clean === '?') {
        warn('essay answer empty');
        return false;
    }

    const html = clean.split(/\n{2,}/)
        .map(p => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
        .join('');

    const editable = getEssayEditor();
    const ta = document.getElementById('editorJawabanEsai');
    let filled = false;

    try {
        const $ = window.jQuery;
        if ($ && editable && $(editable).summernote) {
            $(editable).summernote('code', html);
            filled = true;
        }
    } catch (err) {
        warn('summernote API path failed:', err.message);
    }

    if (!filled && editable) {
        try {
            editable.focus();
            const sel = window.getSelection();
            sel.selectAllChildren(editable);
            document.execCommand('delete');
            document.execCommand('insertHTML', false, html);
            editable.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
            filled = true;
        } catch (err) {
            warn('editor fill failed:', err);
        }
    }

    if (filled) syncTextarea(ta, html);

    if (navigator.clipboard) navigator.clipboard.writeText(clean).catch(() => {});
    log(filled ? 'essay written to editor' : 'essay copied to clipboard only');
    return filled;
}

/* ============================ CHEATSHEET ============================ */

function textScore(a, b) {
    const A = new Set(SABCheat.tokens(a));
    const B = new Set(SABCheat.tokens(b));
    if (!A.size || !B.size) return 0;
    let hit = 0;
    for (const t of A) if (B.has(t)) hit++;
    return hit / Math.max(A.size, B.size);
}

function optionFingerprint(options) {
    return SABCheat.fp(options.map(o => o.text));
}

// The bank's option order may differ from the page's. Prefer the letter, but
// only trust it when its text still lines up; otherwise re-map by text.
function mapBankAnswer(hit, options) {
    const picked = [];
    const texts = hit.texts || [];

    for (const letter of hit.letters || []) {
        const byLetter = options.find(o => o.letter === letter);
        if (byLetter && (!texts.length || texts.some(t => textScore(t, byLetter.text) >= 0.5))) {
            if (!picked.includes(byLetter)) picked.push(byLetter);
            continue;
        }
        let best = null;
        for (const o of options) {
            const s = Math.max(0, ...texts.map(t => textScore(t, o.text)));
            if (s >= 0.6 && (!best || s > best.s)) best = { o, s };
        }
        if (best && !picked.includes(best.o)) picked.push(best.o);
    }
    return picked;
}

function cheatToast(hit, dots) {
    if (!CHEAT_TOAST) return;
    const el = document.createElement('div');
    el.className = 'sab-toast';
    el.style.cssText = [
        'position:fixed', 'right:14px', 'bottom:14px', 'z-index:2147483647',
        'pointer-events:none', 'font:600 11px/1.5 system-ui,sans-serif',
        'color:#fff', 'background:rgba(20,24,32,.72)', 'padding:4px 8px',
        'border-radius:5px', 'letter-spacing:.2px', 'opacity:0',
        'transition:opacity .15s ease', 'max-width:240px'
    ].join(';');
    const pct = Math.round((hit.score || 0) * 100);
    el.textContent = `${'.'.repeat(dots)} ${dots === DOTS_AI ? 'ai' : 'bank'}` +
        (dots === DOTS_BANK && hit.bank ? ` ${pct}% · ${hit.bank}` : '');
    document.body.appendChild(el);
    requestAnimationFrame(() => { el.style.opacity = '1'; });
    setTimeout(() => {
        el.style.opacity = '0';
        setTimeout(() => el.remove(), 200);
    }, 1400);
}

async function verifyHit(questionText, options, chosen) {
    try {
        const r = await Promise.race([
            relay({
                type: 'aiVerify',
                text: questionText,
                options: options.map(o => ({ letter: o.letter, text: o.text })),
                chosen: chosen.map(o => ({ letter: o.letter, text: o.text }))
            }),
            new Promise(res => setTimeout(() => res({ ok: false, verdict: 'unknown' }), VERIFY_TIMEOUT))
        ]);
        return r?.verdict || 'unknown';
    } catch (_) {
        return 'unknown';
    }
}

async function cheatLookup(questionText, options, isEssay) {
    if (!CHEAT_ON || !questionText) return false;

    let r;
    try {
        r = await relay({ type: 'cheatSearch', text: questionText, fp: optionFingerprint(options) });
    } catch (err) {
        warn('bank lookup failed:', err.message);
        return false;
    }

    const hit = r?.hit;
    if (!hit) {
        if (CHEAT_ONLY) warn('bank miss ·', (questionText || '').slice(0, 80));
        return false;
    }

    if (isEssay || hit.type === 'esai' || hit.type === 'isian') {
        const text = (hit.texts || []).join('\n\n');
        if (!text) return false;
        deliverEssay(text);
        cheatToast(hit, DOTS_BANK);
        return true;
    }

    const picked = mapBankAnswer(hit, options);
    if (!picked.length) {
        warn('bank hit but no option matched:', hit.letters, hit.texts);
        return false;
    }

    dotOptions(picked, DOTS_BANK);
    cheatToast(hit, DOTS_BANK);

    const verdict = await verifyHit(questionText, options, picked);
    log('verify:', verdict);
    if (verdict === 'no') dotOptions(picked, DOTS_AI);
    return true;
}

/* ============================ SELF TEST ============================ */

function probeShield() {
    return new Promise(resolve => {
        const id = Math.random().toString(36).slice(2);
        let settled = false;

        const finish = (payload) => {
            if (settled) return;
            settled = true;
            window.removeEventListener('message', onMsg);
            resolve(payload);
        };

        const onMsg = (e) => {
            if (e.source !== window) return;
            const d = e.data;
            if (!d || d.type !== 'sab-probe-result' || d.id !== id) return;
            finish(d.payload);
        };

        window.addEventListener('message', onMsg);
        window.postMessage({ type: 'sab-probe', id }, '*');
        setTimeout(() => finish(null), 2000);
    });
}

function makeTestImage() {
    const c = document.createElement('canvas');
    c.width = 240;
    c.height = 80;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = '#000000';
    ctx.font = 'bold 52px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('42', c.width / 2, c.height / 2);
    return c.toDataURL('image/jpeg', 0.9);
}

async function runDiagnostics(trigger = 'manual') {
    if (busy) { warn('busy, diagnostics skipped'); return []; }
    enableLogging();
    busy = true;
    const t0 = performance.now();
    const rec = recorder('diagnostics');

    try {
        group(`diagnostics · ${trigger} · ${new Date().toLocaleTimeString()}`);

        log('build', 'v2.1');
        log('frame', IS_TOP ? 'top' : 'iframe', '|', location.href);
        log('shield attribute', document.documentElement.getAttribute('data-sab-shield') || '(missing)');

        rec.mark('Content script loaded', true, `${location.hostname}${location.pathname}`);
        rec.mark('Hold binding', true, `${HOLD_MS}ms right-click · ${HOTKEY_DEBUG} diagnostics`);
        rec.mark('Key trace', keyTrace, keyTrace ? 'on' : 'off');
        rec.mark('Last keydown received', !!lastKey,
            lastKey ? JSON.stringify(lastKey) : 'none — keystrokes typed in DevTools never reach the page; click the page first');
        rec.mark('Console bridge', typeof window.__sabDiag !== 'undefined' || typeof window.__sabSolve !== 'undefined',
            '__sabDiag() / __sabSolve() in the page console');

        const inScope = SCOPED_HOSTS.some(h => location.hostname === h || location.hostname.endsWith('.' + h));
        rec.mark('Page in extension scope', inScope, location.hostname || '(none)');

        rec.mark('Runtime alive', !!chrome.runtime?.id, chrome.runtime?.id ? chrome.runtime.id : 'DEAD — reload the extension');

        const shield = await probeShield();
        rec.mark('Shield alive in MAIN world', !!shield,
            shield
                ? `v${shield.version} hidden=${shield.hidden} state=${shield.visibilityState} hasFocus=${shield.hasFocus} blocked=${shield.blocked}`
                : 'no probe reply — check world:MAIN, matches, all_frames');

        const bank = await relay({ type: 'cheatStats' });
        rec.mark('Bank file', !!bank?.ok && bank.size > 0,
            bank?.size ? `${bank.size} questions loaded` : 'bank/bank.json missing, empty or unreadable');
        rec.mark('Bank lookup', CHEAT_ON, CHEAT_ON ? 'on' : 'off — Alt+Shift+C');

        const key = await getApiKey();
        rec.mark('API key stored', !!key, key ? `${key.length} chars, ${key.slice(0, 4)}…` : 'paste HARDCODED_KEY');

        if (key) {
            let ids = new Set();
            try {
                const listed = await resolveModels();
                ids = listed.ids;
                rec.mark('Provider auth accepted', true, `${ids.size} models visible`);
                log('accessible ids (first 15):', [...ids].slice(0, 15).join(', '));
            } catch (err) {
                rec.mark('Provider auth accepted', false, err.message);
            }

            if (ids.size) {
                rec.mark('Answer model resolved', !!resolvedAnswer,
                    resolvedAnswer || `none of: ${ANSWER_MODELS.join(' | ')}`);
                rec.mark('Vision model resolved', !!resolvedVision,
                    resolvedVision || 'none — image questions will be text-only');
            }

            if (resolvedAnswer) {
                const t = performance.now();
                const chat = await relay({
                    type: 'apiChat',
                    body: {
                        model: resolvedAnswer,
                        messages: [{ role: 'user', content: 'Reply with exactly: OK' }],
                        temperature: 0,
                        max_tokens: 64
                    }
                });
                const txt = chat.data?.choices?.[0]?.message?.content || '';
                log('answer round-trip raw:', JSON.stringify(txt), msSince(t), 'usage:', JSON.stringify(chat.data?.usage || null));
                rec.mark('Answer model round-trip', chat.ok && /ok/i.test(txt),
                    chat.ok ? `status ${chat.status}` : chat.error);
            }

            if (resolvedVision) {
                const t = performance.now();
                const vis = await relay({
                    type: 'apiChat',
                    body: {
                        model: resolvedVision,
                        messages: [{
                            role: 'user',
                            content: [
                                { type: 'text', text: 'What number is in this image? Reply with digits only.' },
                                { type: 'image_url', image_url: { url: makeTestImage() } }
                            ]
                        }],
                        temperature: 0,
                        max_tokens: 64
                    }
                });
                const out = stripThinking(vis.data?.choices?.[0]?.message?.content || '');
                log('vision round-trip raw:', JSON.stringify(out), msSince(t), 'usage:', JSON.stringify(vis.data?.usage || null));
                rec.mark('Vision round-trip (expect 42)', vis.ok && out.includes('42'),
                    vis.ok ? `status ${vis.status}` : vis.error);
            }
        }

        const wiki = await wikiSearch('Indonesia');
        rec.mark('Wikipedia reachable', wiki.length > 0, wiki ? `${wiki.length} chars` : 'empty — host_permissions missing?');

        const failed = rec.results.filter(r => r.result === 'FAIL').length;
        table(rec.results);
        log(`finished in ${msSince(t0)} · ${failed ? failed + ' FAILED' : 'all passed'}`);
        return rec.results;
    } finally {
        groupEnd();
        busy = false;
    }
}

async function solve() {
    if (busy) return;
    busy = true;
    const t0 = performance.now();
    const rec = recorder('solve');

    try {
        group(`solve · ${new Date().toLocaleTimeString()}`);

        const soalContainer = document.querySelector('.card .dangerous-html');
        log('frame', IS_TOP ? 'top' : 'iframe', '|', location.href);
        rec.mark('Question container', !!soalContainer, soalContainer ? '.card .dangerous-html' : 'not found');

        const allOptions = scrapeOptions();
        const essayEditor = getEssayEditor();
        const isEssay = allOptions.length === 0 && !!essayEditor;

        if (!allOptions.length && !essayEditor) {
            rec.mark('Answer targets', false, 'no options and no essay editor');
            return;
        }

        const options = isEssay
            ? allOptions
            : allOptions.filter(o => o.text.length > 0 && !/^(?:-+|_+|\s*)$/.test(o.text));

        if (!isEssay && !options.length) {
            rec.mark('Options scraped', false, 'all placeholders');
            return;
        }

        clearDots();

        rec.mark('Answer targets', true, isEssay ? 'essay editor' : `${options.length} usable options`);
        if (!isEssay) table(options.map(o => ({ letter: o.letter, text: o.text.slice(0, 70), type: o.type })));

        let questionText = soalContainer.innerText?.trim() || '';
        rec.mark('Question text', !!questionText, `${questionText.length} chars`);
        log('question preview:', JSON.stringify(questionText.slice(0, 300)));

        const imgEl = soalContainer.querySelector('img');
        if (imgEl && (imgEl.currentSrc || imgEl.src)) {
            log('image src:', (imgEl.currentSrc || imgEl.src).slice(0, 160));
            let dataUrl = null;
            const tImg = performance.now();
            try {
                dataUrl = await getImageDataUrl(imgEl);
                rec.mark('Image captured', true, `${dataUrl.length} chars · ${msSince(tImg)}`);
            } catch (err) {
                rec.mark('Image captured', false, err.message);
            }
            if (dataUrl) {
                const tVis = performance.now();
                try {
                    questionText = await visionExtract(dataUrl, questionText);
                    rec.mark('Vision extract', true, `${questionText.length} chars · ${msSince(tVis)}`);
                    log('vision text:', JSON.stringify(questionText.slice(0, 400)));
                } catch (err) {
                    rec.mark('Vision extract', false, err.message);
                }
            }
        } else {
            log('no image in question');
        }

        const cardText = soalContainer.closest('.card')?.innerText || '';
        const multi = !isEssay && detectMulti(options, `${questionText}\n${cardText}`);
        const expect = multi ? expectedCount(questionText) : null;
        rec.mark('Answer mode', true, isEssay ? 'essay' : multi ? `multi${expect ? ` · expect ${expect}` : ''}` : 'single');

        const banked = await cheatLookup(questionText, options, isEssay);
        rec.mark('Bank lookup', banked, banked ? 'answered from bank' : CHEAT_ON ? 'miss' : 'off');
        if (banked) return;
        if (CHEAT_ONLY) { rec.mark('Cheat-only', true, 'AI skipped'); return; }

        const key = await getApiKey();
        if (!key) {
            rec.mark('API key stored', false, 'paste HARDCODED_KEY');
            return;
        }

        const tWiki = performance.now();
        const wikiContext = await wikiSearch(questionText);
        rec.mark('Reference context', wikiContext.length > 0, wikiContext ? `${wikiContext.length} chars · ${msSince(tWiki)}` : 'none');
        if (wikiContext) log('reference preview:', JSON.stringify(wikiContext.slice(0, 300)));

        let userMsg = `Soal: ${questionText}\n`;
        if (!isEssay) {
            userMsg += `\nPilihan:\n${options.map(o => `${o.letter}. ${o.text}`).join('\n')}\n`;
            userMsg += multi
                ? `\nSoal ini PILIHAN GANDA KOMPLEKS: satu sampai lima jawaban benar (A sampai E). Kembalikan HANYA huruf opsi yang benar, dipisah koma (contoh: A, C, D). Tanpa penjelasan.`
                : `\nReturn ONLY the correct option letter. No explanation.`;
        } else {
            userMsg += `\nAnswer the essay question completely but concisely, in the same language as the question. Plain text only, no markdown. Use web search if needed for factual accuracy.`;
        }
        if (wikiContext) userMsg += `\n\nReference context from encyclopedia:\n${wikiContext}`;

        if (!resolvedAnswer) {
            log('no cached model, resolving');
            await resolveModels();
        }
        if (!resolvedAnswer) throw new Error('no answer model available on this key');

        const answerModels = [resolvedAnswer, ...ANSWER_MODELS.filter(m => m !== resolvedAnswer)];
        const tAns = performance.now();
        const { data, model: usedModel } = await chatWithModels(
            answerModels,
            [{ role: "user", content: userMsg }],
            { temperature: 0.2, max_tokens: 4096, reasoning_effort: 'low' }
        );
        if (usedModel !== resolvedAnswer) resolvedAnswer = usedModel;

        const msg = data.choices?.[0]?.message;
        const hasil = msg?.content || '?';
        rec.mark('Model answered', !!hasil && hasil !== '?', `${usedModel} · ${msSince(tAns)}`);

        log('raw answer:', JSON.stringify(hasil.slice(0, 600)));
        log('usage:', JSON.stringify(data?.usage || null));
        if (msg?.executed_tools?.length) {
            log('web search:', msg.executed_tools[0].search_results?.results?.length || 0, 'results');
        }

        if (isEssay) {
            const ok = deliverEssay(hasil);
            rec.mark('Delivered', ok, ok ? 'editor filled' : 'clipboard only');
        } else {
            let finalAnswer = hasil;
            const validLetters = new Set(options.map(o => o.letter).filter(Boolean));
            if (multi) {
                const got = parseLetters(hasil, validLetters);
                if (expect && got.length !== expect) {
                    rec.mark('Letter count', false, `got ${got.length}, expected ${expect} — repairing`);
                    try {
                        const { data: fix } = await chatWithModels(answerModels, [
                            { role: 'user', content: userMsg },
                            { role: 'assistant', content: hasil },
                            { role: 'user', content: `Tepat ${expect} opsi benar. Kembalikan HANYA ${expect} huruf, dipisah koma. Tanpa penjelasan.` }
                        ], { temperature: 0, max_tokens: 256, reasoning_effort: 'none' });
                        const fixed = fix.choices?.[0]?.message?.content || '';
                        const fixedLetters = parseLetters(fixed, validLetters);
                        if (fixedLetters.length) {
                            finalAnswer = fixed;
                            rec.mark('Repair', fixedLetters.length === expect, fixedLetters.join(','));
                        }
                    } catch (err) {
                        warn('repair failed:', err.message);
                    }
                } else {
                    rec.mark('Letter count', true, got.join(',') || 'none');
                }
            }
            const ok = deliverMCQ(finalAnswer, options, multi);
            rec.mark('Delivered', ok, ok ? 'option(s) dotted' : 'no match');
        }
    } catch (err) {
        rec.mark('Fatal', false, err.message);
        fail(err.stack || err);
    } finally {
        const realFailed = rec.results.filter(r => r.result === 'FAIL').length;
        table(rec.results);
        log(`finished in ${msSince(t0)} · ${realFailed ? realFailed + ' FAILED' : 'all passed'}`);
        groupEnd();
        busy = false;
    }
}

/* ============================ ENTRY ============================ */

let holdTimer = null;

function fire() {
    if (busy) return;
    if (!document.querySelector('.card .dangerous-html')) return;
    solve();
}

function onKeyEvent(e) {
    lastKey = {
        code: e.code,
        key: e.key,
        shift: e.shiftKey,
        ctrl: e.ctrlKey,
        alt: e.altKey,
        target: e.target && e.target.tagName ? e.target.tagName.toLowerCase() : 'unknown',
        at: new Date().toISOString()
    };

    if (keyTrace && (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey)) {
        traceKey('keydown', JSON.stringify(lastKey));
    }

    if (e.repeat) return;

    const match = matchBinding(e);
    if (!match) return;

    const t = e.target;
    const typing = t && (t.tagName === 'TEXTAREA' ||
        (t.tagName === 'INPUT' && TEXT_INPUT_TYPES.test(t.type || '')));

    if (typing && match !== 'debug') return;
    if (busy) return;

    if (match === 'bank') {
        const next = !CHEAT_ON;
        chrome.storage.local.set({ cheatOn: next });
        CHEAT_ON = next;
        cheatToast({ score: 0, bank: '' }, next ? DOTS_BANK : DOTS_AI);
        return;
    }

    if (match === 'debug' || !document.querySelector('.card .dangerous-html')) {
        runDiagnostics(match === 'debug' ? 'debug hotkey' : 'no question on page');
        return;
    }

    solve();
}

window.addEventListener('mousedown', (e) => {
    if (e.button !== 2 || holdTimer) return;
    holdTimer = setTimeout(() => { holdTimer = null; fire(); }, HOLD_MS);
}, true);

window.addEventListener('mouseup', (e) => {
    if (e.button !== 2 || !holdTimer) return;
    clearTimeout(holdTimer);
    holdTimer = null;
}, true);

window.addEventListener('contextmenu', (e) => { if (BLOCK_MENU) e.preventDefault(); }, true);

window.addEventListener('blur', () => {
    if (!holdTimer) return;
    clearTimeout(holdTimer);
    holdTimer = null;
});

window.addEventListener('keydown', onKeyEvent, true);

// Console bridge from the MAIN world (bypass.js) — works even when DevTools
// has focus and eats every keystroke.
document.addEventListener('sab:diag', (e) => {
    runDiagnostics(String(e.detail || 'console bridge'));
}, true);
document.addEventListener('sab:solve', () => { solve(); }, true);

// Toolbar icon from the service worker.
chrome.runtime.onMessage.addListener((m) => {
    if (m?.type === 'diag') runDiagnostics('toolbar icon');
});

loadPrefs();

window.__sabDiagnostics = runDiagnostics;
window.__sabSolve = solve;
window.__sabHotkey = () => ({ hold: `${HOLD_MS}ms right-click`, debug: HOTKEY_DEBUG, bank: HOTKEY_BANK });