/* Kleine hulpfuncties die overal gebruikt worden. */
/* global DIFF, LIFT */

const $ = (id) => document.getElementById(id);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmtMin(sec) {
  const m = Math.max(1, Math.round(sec / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} u ${m % 60} min`;
}
function fmtDur(sec) { // 1:23:45 of 23:45
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
function fmtHM(sec) { // 3 u 12 m
  const m = Math.round(sec / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} u ${String(m % 60).padStart(2, '0')}`;
}
function fmtDist(m) { return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`; }
function fmtKm(m, dec = 1) { return (m / 1000).toFixed(dec).replace('.', ','); }
function fmtNum(n) { return Math.round(n).toLocaleString('nl-NL'); }
function kmh(ms) { return ms * 3.6; }
function fmtClock(t) { return new Date(t).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' }); }
function fmtDay(t) {
  const d = new Date(t), today = new Date();
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Vandaag';
  if (d.toDateString() === y.toDateString()) return 'Gisteren';
  return d.toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' });
}

function joinName(ref, name) {
  ref = (ref || '').trim(); name = (name || '').trim();
  if (!ref) return name;
  if (!name || name.toLowerCase() === ref.toLowerCase() || name.toLowerCase().startsWith(ref.toLowerCase() + ' ')) return name || ref;
  return ref + ' ' + name;
}
function wayName(w) { return joinName(w.ref, w.name); }
function wayLabel(w) {
  if (w.kind === 'lift') return `${LIFT[w.liftType].label}${w.name || w.ref ? ' ' + [w.ref, w.name].filter(Boolean).join(' – ') : ''}`;
  return `${wayName(w) || 'Naamloze piste'} (${DIFF[w.diff].label.toLowerCase()})`;
}

// ---------- iconen (eigen SVG-set, lijnstijl) ----------
const ICONS = {
  route: '<path d="M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z"/><path d="M18 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z"/><path d="M6 15V9a4 4 0 0 1 4-4h1M18 9v6a4 4 0 0 1-4 4h-1"/>',
  track: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  swap: '<path d="M7 4v16M7 4 3 8M7 4l4 4M17 20V4M17 20l-4-4M17 20l4-4"/>',
  locate: '<path d="M12 2 4.5 20.3l.7.7L12 18l6.8 3 .7-.7z" fill="currentColor" stroke="none"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 13 9 5 9-5"/>',
  mountain: '<path d="m3 20 6-11 4 6 2-3 6 8H3Z"/>',
  lift: '<path d="M3 5l18-3M12 3.5V9"/><rect x="7" y="9" width="10" height="8" rx="2"/><path d="M7 13h10"/>',
  ski: '<circle cx="15" cy="4.5" r="1.8"/><path d="m4 20 16-5M9 9l4-2 2 4-3 3 1 4M13 7l-4 6"/>',
  walk: '<circle cx="13" cy="4.5" r="1.8"/><path d="m9 21 3-7 3 3v4M8 12l2-4 4 1 2 3M12 14l-1-6"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  play: '<path d="M7 4v16l13-8z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M7 4h3v16H7zM14 4h3v16h-3z" fill="currentColor" stroke="none"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/>',
  nav: '<path d="M3 11 21 3l-8 18-2-8-8-2Z"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6"/>',
  share: '<path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>',
  replay: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
  moon: '<path d="M20 15A8 8 0 1 1 9 4a7 7 0 0 0 11 11Z"/>',
  trophy: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4ZM7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  speed: '<path d="M12 14l4-6"/><path d="M3.5 18a10 10 0 1 1 17 0"/>',
  down: '<path d="M12 4v16M6 14l6 6 6-6"/>',
  pin: '<path d="M12 21s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12Z"/><circle cx="12" cy="9" r="2.5"/>',
  cube: '<path d="m12 2 9 5v10l-9 5-9-5V7l9-5Z"/><path d="m3 7 9 5 9-5M12 12v10"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  check: '<path d="m5 12 5 5L20 7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  wifi: '<path d="M2 9a15 15 0 0 1 20 0M5 13a10 10 0 0 1 14 0M8.5 16.5a5 5 0 0 1 7 0"/><circle cx="12" cy="20" r="1" fill="currentColor"/>',
};
function icon(name, cls = '') {
  return `<svg class="i ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
}

function diffDot(diff) {
  const d = DIFF[diff];
  return `<span class="dd${d.light ? ' light' : ''}${d.dash ? ' dash' : ''}" style="--c:${d.color}"></span>`;
}
function placeBadge(kind, diff) {
  if (kind === 'lift') return `<span class="badge lift">${icon('lift')}</span>`;
  if (kind === 'walk') return `<span class="badge walk">${icon('walk')}</span>`;
  if (kind === 'area') return `<span class="badge area">${icon('mountain')}</span>`;
  if (kind === 'pin') return `<span class="badge pin">${icon('pin')}</span>`;
  const d = DIFF[diff || 'unknown'];
  return `<span class="badge${d.light ? ' light' : ''}" style="--c:${d.color}">${icon('ski')}</span>`;
}

// ---------- toast ----------
let toastTimer;
function toast(msg, ms = 3200) {
  const t = $('toast');
  t.innerHTML = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

function haptic(ms = 10) { try { navigator.vibrate && navigator.vibrate(ms); } catch (e) { /* niet ondersteund */ } }

// ---------- opslag op het toestel (IndexedDB) ----------
const DB = {
  open() {
    if (this.p) return this.p;
    this.p = new Promise((res) => {
      try {
        const r = indexedDB.open('skiroute', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('kv');
        r.onsuccess = () => res(r.result);
        r.onerror = () => res(null);
      } catch (e) { res(null); }
    });
    return this.p;
  },
  async get(k) {
    const db = await this.open(); if (!db) return null;
    return new Promise((res) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result ?? null); q.onerror = () => res(null); });
  },
  async set(k, v) {
    const db = await this.open(); if (!db) return;
    return new Promise((res) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, k); tx.oncomplete = res; tx.onerror = res; });
  },
  async del(k) {
    const db = await this.open(); if (!db) return;
    return new Promise((res) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').delete(k); tx.oncomplete = res; tx.onerror = res; });
  },
};

const Prefs = {
  get(k, d) { try { const v = localStorage.getItem('piste.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('piste.' + k, JSON.stringify(v)); } catch (e) { /* vol */ } },
};

// simpele event-bus tussen modules
const Bus = {
  h: {},
  on(ev, fn) { (this.h[ev] = this.h[ev] || []).push(fn); },
  emit(ev, ...a) { (this.h[ev] || []).forEach((fn) => { try { fn(...a); } catch (e) { console.error(e); } }); },
};

function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
}

// scherm aan houden (navigatie en tracken); werkt in Safari/iOS 16.4+ en Chrome
const Wake = {
  who: new Set(), lock: null,
  async on(who) {
    this.who.add(who);
    await this.grab();
  },
  off(who) {
    this.who.delete(who);
    if (!this.who.size && this.lock) { this.lock.release().catch(() => {}); this.lock = null; }
  },
  async grab() {
    if (!this.who.size || this.lock || !('wakeLock' in navigator)) return;
    try {
      this.lock = await navigator.wakeLock.request('screen');
      this.lock.addEventListener('release', () => { this.lock = null; });
    } catch (e) { /* niet toegestaan (bijv. batterijbesparing) */ }
  },
  get supported() { return 'wakeLock' in navigator; },
};
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') Wake.grab(); });
