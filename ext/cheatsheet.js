'use strict';
/* Normalisation + option-set fingerprint matcher.
   Loaded by the service worker (importScripts) and by content.js.
   No DOM, no chrome.* calls. */
(function (root) {
  const MIN_SCORE = 0.90;
  const MAX_TOKENS = 96;

  const STOP = new Set(('yang dan di ke dari untuk pada adalah ini itu dengan dalam oleh akan ' +
    'tidak juga karena sebagai tersebut sebuah seorang para atau agar dapat harus lebih sudah ' +
    'telah bisa saat ketika jika maka nya').split(' '));

  function norm(s) {
    return String(s || '')
      .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
  }

  function tokens(s) {
    return norm(s).split(' ').filter(t => t && !STOP.has(t)).slice(0, MAX_TOKENS);
  }

  function hash(s) {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(36);
  }

  // Option-set fingerprint: order-independent, so shuffling never changes it.
  function fp(texts) {
    return hash((texts || []).map(norm).filter(Boolean).sort().join('|'));
  }

  function build(items) {
    const byKey = new Map();
    const byFp = new Map();

    const list = items.map((it, i) => {
      const q = norm(it.raw || it.q);
      const f = fp(it.texts);
      return {
        i, q, f,
        tok: new Set(tokens(q)),
        letters: it.letters || [],
        texts: it.texts || [],
        type: it.type || 'pg',
        bank: it.bank || ''
      };
    });

    list.forEach(it => {
      const key = `${it.q}#${it.f}`;
      if (!byKey.has(key)) byKey.set(key, it.i);
      if (!byFp.has(it.f)) byFp.set(it.f, []);
      byFp.get(it.f).push(it.i);
    });

    return { list, byKey, byFp };
  }

  function pick(it) {
    return { letters: it.letters, texts: it.texts, type: it.type, bank: it.bank, score: 1 };
  }

  function search(index, question, pageFp) {
    if (!index || !index.list.length) return null;
    const q = norm(question);
    if (!q) return null;

    // Exact: question + option set.
    const exact = index.byKey.get(`${q}#${pageFp}`);
    if (exact != null) return pick(index.list[exact]);

    // Fuzzy: restricted to items sharing the page's option set, so the
    // fingerprint has already pinned the item before text is compared.
    const pool = index.byFp.get(pageFp);
    if (!pool) return null;

    const qt = [...new Set(tokens(q))];
    if (qt.length < 3) return null;

    let best = null;
    for (const i of pool) {
      const it = index.list[i];
      let hit = 0;
      for (const t of qt) if (it.tok.has(t)) hit++;
      if (hit < Math.ceil(qt.length * 0.6)) continue;
      const score = hit / Math.max(qt.length, it.tok.size);
      if (score >= MIN_SCORE && (!best || score > best.score)) best = { ...pick(it), score };
    }
    return best;
  }

  root.SABCheat = { norm, tokens, fp, build, search, MIN_SCORE };
})(typeof self !== 'undefined' ? self : globalThis);