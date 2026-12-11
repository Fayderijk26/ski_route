/* Opstarten, tabs (Skiroute / Skitrack) en het veegbare onderpaneel. */
/* global $, $$, icon, Bus, Prefs, MapView, Me, setupLocateButton, Area, Cloud, Route, Track, Account, toast */

const Sheet = {
  el: null, h: 0, snapName: 'peek',

  init() {
    this.el = $('sheet');
    const head = $('sheetHead');
    let startY = 0, startH = 0, lastY = 0, lastT = 0, v = 0, dragging = false, moved = false;
    const down = (e) => {
      if (this.desktop()) return;
      if (e.target.closest('button, input, a, select, textarea, .no-drag')) return;
      dragging = true; moved = false;
      startY = lastY = e.clientY; startH = this.h; lastT = performance.now(); v = 0;
      this.el.classList.add('dragging');
    };
    const move = (e) => {
      if (!dragging) return;
      const dy = e.clientY - startY;
      if (Math.abs(dy) > 4) moved = true;
      const now = performance.now();
      v = (e.clientY - lastY) / Math.max(1, now - lastT);
      lastY = e.clientY; lastT = now;
      this.setH(Math.max(this.heights().min, Math.min(this.heights().full, startH - dy)), true);
    };
    const up = () => {
      if (!dragging) return;
      dragging = false;
      this.el.classList.remove('dragging');
      if (!moved) { this.snap(this.snapName === 'peek' ? 'half' : this.snapName === 'half' ? 'full' : 'peek'); return; }
      const hs = this.heights();
      const order = ['peek', 'half', 'full'];
      let target;
      if (Math.abs(v) > 0.5) {
        // snel vegen: één stap in die richting
        const cur = order.reduce((best, k) => (Math.abs(hs[k] - this.h) < Math.abs(hs[best] - this.h) ? k : best), 'peek');
        const i = order.indexOf(cur);
        target = v < 0 ? order[Math.min(2, this.h > hs[cur] ? i + 1 : i)] : order[Math.max(0, this.h < hs[cur] ? i - 1 : i)];
      } else target = order.reduce((best, k) => (Math.abs(hs[k] - this.h) < Math.abs(hs[best] - this.h) ? k : best), 'peek');
      this.snap(target);
    };
    head.addEventListener('pointerdown', down);
    this.el.addEventListener('pointerdown', (e) => { if (e.target.closest('.sheet-top')) down(e); });
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    window.addEventListener('resize', () => this.snap(this.snapName, true));
  },

  desktop() { return window.innerWidth >= 900; },

  heights() {
    const vh = window.innerHeight;
    const tab = $('tabBar').offsetHeight;
    const top = ($('topBar').getBoundingClientRect().bottom || 70);
    const v = document.querySelector('.view.on');
    const st = v && v.querySelector('.sheet-top');
    const peek = Math.min(vh * 0.5, 22 + (st ? st.offsetHeight : 90) + 6);
    const full = vh - tab - Math.max(top, 60) - 8;
    return { min: 60, peek, half: Math.max(peek + 40, Math.min(full, vh * 0.5)), full: Math.max(full, peek) };
  },

  setH(h, live) {
    this.h = h;
    this.el.style.height = h + 'px';
    document.documentElement.style.setProperty('--sheet-h', h + 'px');
    document.body.classList.toggle('sheet-tall', h > window.innerHeight * 0.45);
    if (!live) setTimeout(() => Bus.emit('sheet'), 280);
  },

  snap(name, instant) {
    this.snapName = name;
    this.el.dataset.snap = name;
    if (this.desktop()) { this.el.style.height = ''; document.documentElement.style.removeProperty('--sheet-h'); return; }
    if (instant) this.el.classList.add('dragging');
    this.setH(this.heights()[name]);
    if (instant) requestAnimationFrame(() => this.el.classList.remove('dragging'));
    if (name !== 'full') $('sheetBody').scrollTop = 0;
  },
};

const App = {
  tab: 'route',

  view(name, snap) {
    document.body.dataset.view = name;
    $$('.view').forEach((v) => v.classList.toggle('on', v.dataset.v === name));
    requestAnimationFrame(() => Sheet.snap(snap || Sheet.snapName));
  },

  setTab(t) {
    this.tab = t;
    document.body.dataset.tab = t;
    $$('.tab').forEach((b) => { b.classList.toggle('on', b.dataset.tab === t); b.setAttribute('aria-selected', b.dataset.tab === t); });
    Prefs.set('tab', t);
    if (typeof Replay !== 'undefined') Replay.stop();
    if (t === 'route') { MapView.set('track', { type: 'FeatureCollection', features: [] }); Route.show(); } else { Route.highlight(null); Route.drawRoute(); Track.show(); }
  },

  async start() {
    MapView.init();
    setupLocateButton();
    Sheet.init();
    $$('.tab').forEach((b) => {
      b.querySelector('.ti').innerHTML = icon(b.dataset.tab === 'route' ? 'route' : 'track');
      b.addEventListener('click', () => { if (b.dataset.tab !== this.tab) this.setTab(b.dataset.tab); else Sheet.snap(Sheet.snapName === 'peek' ? 'half' : 'peek'); });
    });
    Route.init();
    Track.init();
    Account.init();

    Bus.on('areaStatus', (s) => {
      const p = $('statusPill');
      p.hidden = !s;
      p.innerHTML = s ? `<span class="spin"></span>${s}` : '';
    });
    Bus.on('mapMoved', () => Area.autoLoad());

    const restored = await Area.restore();
    if (restored && !Prefs.get('view', null)) { const b = Area.bounds(); if (b) MapView.fit(b, { duration: 0 }); }
    this.setTab(Track.recording ? 'track' : Prefs.get('tab', 'route'));
    Cloud.init().catch((e) => console.error(e));

    if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
    // eerste keer: korte uitleg
    if (!Prefs.get('welcomed', false)) { Prefs.set('welcomed', true); setTimeout(() => Sheet.snap('half'), 600); }
  },
};

window.addEventListener('DOMContentLoaded', () => App.start());
