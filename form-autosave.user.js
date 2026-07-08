// ==UserScript==
// @name         Form Autosave (any site)
// @namespace    formsave
// @version      1.0
// @description  Save text/textarea/select/contenteditable to localStorage as you type. Restore on reload.
// @match        *://*/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  const NS = 'formsave::';
  const TTL_MS = 7 * 24 * 60 * 60 * 1000;
  const DEBOUNCE_MS = 300;
  const PAGE_KEY = location.origin + location.pathname;

  const SKIP_INPUT_TYPES = new Set([
    'password', 'hidden', 'file', 'submit', 'button', 'reset', 'image',
    'checkbox', 'radio',
  ]);
  const SKIP_NAME_RE = /recaptcha|h-captcha|turnstile|captcha|csrf|authenticity_token|passw?(or)?d|secret|(^|[-_])pin$|otp|one-?time|ssn|cc-?(number|num|no|csc|cvv|cvc|exp)|card-?(number|num|no)|credit/i;
  const SKIP_AUTOCOMPLETE_RE = /new-password|current-password|one-time-code|cc-/i;

  function shouldSkip(el) {
    if (!el.isConnected) return true;
    const tag = el.tagName;
    if (tag === 'INPUT') {
      if (SKIP_INPUT_TYPES.has(el.type)) return true;
    } else if (tag !== 'TEXTAREA' && tag !== 'SELECT' && !el.isContentEditable) {
      return true;
    }
    const name = (el.name || '') + ' ' + (el.id || '');
    if (SKIP_NAME_RE.test(name)) return true;
    if (el.autocomplete && SKIP_AUTOCOMPLETE_RE.test(el.autocomplete)) return true;
    return false;
  }

  function fieldKey(el) {
    if (el.id) return '#' + el.id;
    if (el.name) return '[name=' + el.name + ']';
    const parts = [];
    let cur = el;
    while (cur && cur.parentElement && cur !== document.body) {
      const p = cur.parentElement;
      const same = Array.from(p.children).filter((c) => c.tagName === cur.tagName);
      parts.unshift(cur.tagName.toLowerCase() + ':nth-of-type(' + (same.indexOf(cur) + 1) + ')');
      cur = p;
    }
    return parts.join('>');
  }

  const storeKey = (el) => NS + PAGE_KEY + '::' + fieldKey(el);

  function readEntry(key) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      if (Date.now() - obj.t > TTL_MS) { localStorage.removeItem(key); return null; }
      return obj;
    } catch { return null; }
  }
  function writeEntry(key, value) {
    try { localStorage.setItem(key, JSON.stringify({ v: value, t: Date.now() })); } catch {}
  }

  function getValue(el) {
    return el.isContentEditable ? el.innerHTML : el.value;
  }

  // React/Vue の synthetic event が反応するように、native setter 経由で値を入れる
  function setValueReactSafe(el, v) {
    if (el.isContentEditable) {
      el.innerHTML = v;
    } else {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype
                  : el.tagName === 'SELECT'   ? HTMLSelectElement.prototype
                  :                             HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(el, v);
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  const timers = new WeakMap();
  function scheduleSave(el) {
    clearTimeout(timers.get(el));
    timers.set(el, setTimeout(() => {
      const v = getValue(el);
      const key = storeKey(el);
      if (v == null || v === '') localStorage.removeItem(key);
      else writeEntry(key, v);
    }, DEBOUNCE_MS));
  }

  function attach(el) {
    if (shouldSkip(el)) return;
    if (el.dataset.__formsaveBound === '1') return;
    el.dataset.__formsaveBound = '1';

    const entry = readEntry(storeKey(el));
    if (entry && !getValue(el)) setValueReactSafe(el, entry.v);

    el.addEventListener('input',  () => scheduleSave(el), { passive: true });
    el.addEventListener('change', () => scheduleSave(el), { passive: true });
  }

  const SELECTOR = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';
  const scan = (root) => (root || document).querySelectorAll(SELECTOR).forEach(attach);

  function purgeStale() {
    const now = Date.now();
    const toDelete = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(NS)) continue;
      try {
        const obj = JSON.parse(localStorage.getItem(k));
        if (!obj || now - obj.t > TTL_MS) toDelete.push(k);
      } catch { toDelete.push(k); }
    }
    toDelete.forEach((k) => localStorage.removeItem(k));
  }

  purgeStale();
  scan(document);

  new MutationObserver((muts) => {
    for (const m of muts) {
      for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        if (n.matches && n.matches(SELECTOR)) attach(n);
        if (n.querySelectorAll) scan(n);
      }
    }
  }).observe(document.documentElement, { childList: true, subtree: true });
})();
