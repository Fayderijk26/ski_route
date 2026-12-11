/* Skiroute: zoeken, piste/lift-kaartje, routeplanner met alternatieven, navigatie. */
/* global maplibregl, DIFF, LIFT, allowedWays, nearestNode, dijkstra, toSteps, searchPlaces, haversine, normText,
   routeBetween, $, $$, esc, icon, fmtMin, fmtDist, fmtClock, wayName, wayLabel, diffDot, placeBadge, toast, haptic, Prefs, Bus,
   MapView, Me, Area, App, Sheet, PRESETS, Wake */

const DIFF_ORDER = ['novice', 'easy', 'intermediate', 'advanced', 'expert', 'freeride', 'unknown'];

const Route = {
  start: null, end: null, // {type:'me'} | {type:'place', key, at} | {type:'pt', lat, lng}
  diffs: new Set(Prefs.get('diffs', ['novice', 'easy', 'intermediate', 'unknown'])),
  mode: Prefs.get('mode', 'fast'),
  noDrag: Prefs.get('noDrag', false),
  place: null, routes: null, view: 'browse',
  pins: { a: null, b: null, drop: null },
  nav: { on: false, lastReroute: 0, off: 0 },
  searchTarget: 'main',
  recent: Prefs.get('recent', []),

  init() {
    $('dirBack').innerHTML = icon('back');
    $('dirSwap').innerHTML = icon('swap');
    $('searchBack').innerHTML = icon('back');
    $('searchClear').innerHTML = icon('close');
    $('avatarBtn').innerHTML = icon('user');

    $('searchBtn').addEventListener('click', () => this.openSearch('main'));
    $('dirFrom').addEventListener('click', () => this.openSearch('start'));
    $('dirTo').addEventListener('click', () => this.openSearch('end'));
    $('dirBack').addEventListener('click', () => this.exitDir());
    $('dirSwap').addEventListener('click', () => { [this.start, this.end] = [this.end, this.start]; haptic(); this.calc(true); });
    $('searchBack').addEventListener('click', () => this.closeSearch());
    $('searchClear').addEventListener('click', () => { $('searchIn').value = ''; $('searchIn').focus(); this.renderSearch(); });
    $('searchIn').addEventListener('input', () => this.renderSearch());
    $('searchIn').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { const f = $('searchRes').querySelector('.res'); if (f) f.click(); }
      if (e.key === 'Escape') this.closeSearch();
    });

    Bus.on('graph', () => { this.drawNet(); if (this.view === 'browse') this.renderBrowse(); if (this.start && this.end) this.calc(); });
    Bus.on('mapStyle', () => this.drawNet());
    Bus.on('areaName', () => { if (this.view === 'browse') this.renderBrowse(); });
    Bus.on('areaBusy', () => { if (this.view === 'browse') this.renderBrowse(); });
    Bus.on('wayTap', (wi) => {
      if (this.nav.on) return;
      if (App.tab !== 'route') { if (Track.recording || Track.view === 'session') return; App.setTab('route'); }
      this.showWay(wi);
    });
    Bus.on('mapTap', () => { if (App.tab === 'route' && this.view === 'place') this.back(); });
    Bus.on('longPress', (ll) => { if (App.tab === 'route' && !this.nav.on) this.dropPin(ll); });
    Bus.on('pos', () => { if (this.nav.on) this.navUpdate(); if (this.view === 'dir' && this.start && this.start.type === 'me' && !this.routes && this.end) this.calc(true); });
    this.renderChips();
  },

  show() {
    // tab geopend
    if (this.nav.on) this.setView('nav');
    else if (this.view === 'dir' && this.end) this.setView('dir');
    else if (this.view === 'place' && this.place) this.setView('place');
    else this.setView('browse');
    this.drawRoute();
  },

  setView(v, snap) {
    this.view = v;
    $('searchPill').hidden = v === 'dir' || v === 'nav';
    $('dirBox').hidden = v !== 'dir';
    $('chips').hidden = v !== 'dir';
    $('navBanner').hidden = v !== 'nav';
    if (v === 'browse') this.renderBrowse();
    if (v !== 'place') this.highlight(null);
    if (v !== 'place' && this.pins.drop && v !== 'dir') { this.pins.drop.remove(); this.pins.drop = null; }
    App.view(v, snap || (v === 'browse' ? 'peek' : v === 'nav' ? 'peek' : 'half'));
  },

  back() {
    if (this.view === 'place') { this.place = null; this.setView('browse'); }
  },

  // ---------- netwerk ----------
  allowed() {
    const g = Area.graph;
    if (!g) return null;
    const a = allowedWays(g, { diffs: this.diffs, noDrag: this.noDrag });
    for (const pt of [this.start, this.end]) {
      const pl = pt && pt.type === 'place' && this.placeByKey(pt.key);
      if (pl) pl.ways.forEach((w) => { a[w] = true; });
    }
    return a;
  },
  drawNet() { Area.draw(this.view === 'dir' || this.view === 'nav' ? this.allowed() : null); },

  placeByKey(k) { return Area.places().find((p) => p.key === k); },
  placeOfWay(wi) {
    const p = Area.places().find((pl) => pl.ways.includes(wi));
    if (p) return p;
    const g = Area.graph, w = g.ways[wi];
    return { key: 'w' + wi, kind: w.kind, name: '', ref: '', ways: [wi], len: w.len, top: w.nodes[0], bottom: w.nodes[w.nodes.length - 1],
      diff: w.diff, diffs: w.diff ? [w.diff] : [], liftType: w.liftType, anon: true };
  },
  placeTitle(p) { return wayName(p) || (p.kind === 'lift' ? LIFT[p.liftType].label : 'Naamloze piste'); },
  placeSub(p) {
    const kind = p.kind === 'lift' ? LIFT[p.liftType].label : 'Piste · ' + DIFF[p.diff].label.toLowerCase();
    return [kind, fmtDist(p.len), p.hint].filter(Boolean).join(' · ');
  },

  // ---------- verkennen ----------
  renderBrowse() {
    const st = Area.stats();
    const busy = Area.busy > 0;
    let top;
    if (st) {
      top = `<div class="sheet-top">
        <div class="area-head">
          <div><div class="eyebrow">Skigebied</div><h2>${esc(Area.name || 'Geladen gebied')}</h2>
          <div class="sub">${st.pistes} pistes · ${st.lifts} liften · ${fmtDist(st.km)} piste${busy ? ' · <span class="spin sm"></span> bijladen' : ''}</div></div>
          <button class="btn primary" id="bPlan">${icon('route')}Route</button>
        </div>
      </div>`;
    } else {
      top = `<div class="sheet-top">
        <div class="area-head"><div><div class="eyebrow">Welkom bij Piste</div><h2>Kies een skigebied</h2>
        <div class="sub">${busy ? '<span class="spin sm"></span> Pistes en liften ophalen…' : 'Zoek bovenin of kies er hieronder een'}</div></div></div>
      </div>`;
    }
    $('areaCard').innerHTML = top;
    const legend = DIFF_ORDER.filter((k) => k !== 'unknown' && k !== 'expert').map((k) => `<span class="lg">${diffDot(k)}${DIFF[k].label}</span>`).join('')
      + `<span class="lg"><span class="dd lift-dd"></span>Lift</span>`;
    const countries = [...new Set(PRESETS.map((p) => p[1]))];
    $('areaList').innerHTML = `
      ${st ? `<div class="legend">${legend}</div>` : ''}
      <div class="quick">
        <button class="qbtn" id="bNear">${icon('locate')}<span>Pistes bij mij</span></button>
        <button class="qbtn" id="bView">${icon('mountain')}<span>Laad kaartbeeld</span></button>
        ${st ? `<button class="qbtn" id="bFit">${icon('search')}<span>Heel gebied</span></button>` : ''}
      </div>
      <h3 class="sec">Populaire skigebieden</h3>
      ${countries.map((c) => `<div class="country">${esc(c)}</div><div class="area-grid">${PRESETS.filter((p) => p[1] === c).map((p) =>
        `<button class="area-tile" data-i="${PRESETS.indexOf(p)}"><span>${esc(p[0])}</span>${icon('chevron')}</button>`).join('')}</div>`).join('')}
      ${st ? '<button class="link danger" id="bForget">Geladen gebied vergeten</button>' : ''}
      <p class="fine">Kaart &amp; pistes © OpenStreetMap-bijdragers, OpenFreeMap, Esri. Tijden zijn schattingen; check ter plekke of pistes en liften open zijn.</p>`;
    const on = (id, fn) => { const b = $(id); if (b) b.addEventListener('click', fn); };
    on('bPlan', () => { this.end = null; if (!this.start) this.start = { type: 'me' }; this.openSearch('end'); });
    on('bNear', () => this.loadNearMe());
    on('bView', () => {
      const b = MapView.map.getBounds();
      if (b.getNorth() - b.getSouth() > 0.3 || b.getEast() - b.getWest() > 0.45) return toast('Zoom eerst verder in op één skigebied.');
      Area.load(b.getSouth(), b.getWest(), b.getNorth(), b.getEast());
    });
    on('bFit', () => { const b = Area.bounds(); if (b) MapView.fit(b, { maxZoom: 14 }); Sheet.snap('peek'); });
    on('bForget', () => { if (confirm('Geladen pistes en liften vergeten?')) { Area.forget(); this.clearRoute(); } });
    $$('.area-tile').forEach((b) => b.addEventListener('click', () => {
      // eerst het paneel inklappen, dan inzoomen: anders zoomt de kaart te ver uit
      Sheet.snap('peek');
      setTimeout(() => Area.goTo(PRESETS[+b.dataset.i]), 320);
    }));
    // paneelhoogte aanpassen aan de (nieuwe) inhoud, bijv. een lange gebiedsnaam
    if (this.view === 'browse') requestAnimationFrame(() => Sheet.snap(Sheet.snapName));
  },

  loadNearMe() {
    if (!Me.start('map')) return;
    toast('Locatie zoeken…', 1500);
    const go = () => {
      Me.setFollow(true); Me.center(14);
      Area.setName('');
      Area.loadAround(Me.pos.lat, Me.pos.lng, 0.06);
      Sheet.snap('peek');
    };
    if (Me.pos) go(); else { const h = () => { Bus.h.pos = Bus.h.pos.filter((f) => f !== h); go(); }; Bus.on('pos', h); }
  },

  // ---------- zoeken ----------
  openSearch(target) {
    this.searchTarget = target;
    $('searchOv').hidden = false;
    $('searchIn').value = '';
    $('searchIn').placeholder = target === 'start' ? 'Kies startpunt' : target === 'end' ? 'Waar wil je heen?' : 'Zoek piste, lift of skigebied';
    this.renderSearch();
    setTimeout(() => $('searchIn').focus(), 50);
  },
  closeSearch() {
    $('searchOv').hidden = true;
    $('searchIn').blur();
    if (this.view === 'browse' && this.searchTarget !== 'main' && !this.end) this.start = null;
  },

  async renderSearch() {
    const q = $('searchIn').value.trim();
    $('searchClear').hidden = !q;
    const t = this.searchTarget;
    const box = $('searchRes');
    const rows = [];
    const row = (badge, title, sub, fn, cls = '') => rows.push({ html: `<button class="res ${cls}">${badge}<span class="rt"><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</span></button>`, fn });

    if (!q) {
      if (t === 'start') row(`<span class="badge me">${icon('locate')}</span>`, 'Mijn locatie', '', () => this.setPoint('start', { type: 'me' }));
      if (t !== 'main') row(`<span class="badge pin">${icon('pin')}</span>`, 'Kies op de kaart', 'Houd de kaart ingedrukt op de plek', () => {
        this.closeSearch(); this.pickOnMap = t; toast('Houd de kaart ingedrukt op de plek die je wilt kiezen.');
        if (this.view !== 'dir') this.enterDir();
      });
      const rec = this.recent.map((k) => this.placeByKey(k)).filter(Boolean).slice(0, 6);
      if (rec.length) rows.push({ html: '<div class="res-sec">Recent</div>' });
      rec.forEach((p) => row(placeBadge(p.kind, p.diff), esc(this.placeTitle(p)), esc(this.placeSub(p)), () => this.pickPlace(p)));
      if (!Area.graph && t === 'main') {
        rows.push({ html: '<div class="res-sec">Populaire skigebieden</div>' });
        PRESETS.slice(0, 10).forEach((p) => row(placeBadge('area'), esc(p[0]), esc(p[1]), () => this.pickArea(p)));
      }
      if (Area.graph && !rec.length) {
        rows.push({ html: '<div class="res-sec">Liften</div>' });
        Area.places().filter((p) => p.kind === 'lift').sort((a, b) => b.len - a.len).slice(0, 8)
          .forEach((p) => row(placeBadge(p.kind), esc(this.placeTitle(p)), esc(this.placeSub(p)), () => this.pickPlace(p)));
      }
    } else {
      if (Area.graph) {
        const hits = searchPlaces(Area.places(), q, 10);
        if (hits.length) rows.push({ html: '<div class="res-sec">Pistes en liften</div>' });
        hits.forEach((p) => row(placeBadge(p.kind, p.diff), esc(this.placeTitle(p)), esc(this.placeSub(p)), () => this.pickPlace(p)));
      }
      if (t === 'main') rows.push({ html: '<div class="res-sec" id="areaSec">Skigebieden <span class="spin sm"></span></div>' });
    }
    box.innerHTML = rows.map((r) => r.html).join('') || '<div class="empty">Geen resultaten</div>';
    const btns = $$('.res', box);
    rows.filter((r) => r.fn).forEach((r, i) => btns[i].addEventListener('click', r.fn));

    if (q && t === 'main') {
      clearTimeout(this.sTimer);
      this.sTimer = setTimeout(async () => {
        const res = await Area.searchAreas(q);
        if ($('searchIn').value.trim() !== q) return;
        const sec = $('areaSec');
        if (!sec) return;
        sec.innerHTML = res.length ? 'Skigebieden' : '';
        const frag = document.createElement('div');
        frag.innerHTML = res.map((r) => `<button class="res">${placeBadge('area')}<span class="rt"><b>${esc(r.title)}</b><small>${esc(r.sub)}</small></span></button>`).join('');
        [...frag.children].forEach((b, i) => b.addEventListener('click', () => this.pickArea(r2(i))));
        const r2 = (i) => res[i].preset;
        sec.after(...frag.children);
        if (!res.length && !box.querySelector('.res')) box.innerHTML = '<div class="empty">Geen resultaten</div>';
      }, 350);
    }
  },

  pickArea(p) {
    $('searchOv').hidden = true;
    if (App.tab !== 'route') App.setTab('route');
    this.place = null;
    this.setView('browse', 'peek');
    setTimeout(() => Area.goTo(p), 320);
  },

  pickPlace(p) {
    $('searchOv').hidden = true;
    $('searchIn').blur();
    this.recent = [p.key, ...this.recent.filter((k) => k !== p.key)].slice(0, 12);
    Prefs.set('recent', this.recent);
    if (App.tab !== 'route') App.setTab('route');
    if (this.searchTarget === 'main') this.showPlace(p);
    else this.setPoint(this.searchTarget, { type: 'place', key: p.key, at: 'top' });
  },

  // ---------- piste/lift-kaartje ----------
  showWay(wi) { this.showPlace(this.placeOfWay(wi)); },

  showPlace(p) {
    this.place = p;
    haptic();
    const g = Area.graph;
    this.highlight(p);
    const isLift = p.kind === 'lift';
    const a = p.top, b = p.bottom;
    // verbindingen: welke liften brengen je hier, waar kun je heen vanaf het eind
    const nearWays = (node, kind, end) => {
      const res = new Map();
      g.near(g.lat[node], g.lng[node], (n) => {
        const d = haversine(g.lat[node], g.lng[node], g.lat[n], g.lng[n]);
        if (d > 150) return;
        for (const wi of g.nodeWays[n]) {
          const w = g.ways[wi];
          if (w.kind !== kind || p.ways.includes(wi)) continue;
          const isEnd = end === 'top' ? w.nodes[w.nodes.length - 1] === n : w.nodes[0] === n;
          if (!isEnd && kind === 'lift') continue;
          if (kind === 'piste' && w.nodes[0] !== n && d > 40) continue;
          const pl = this.placeOfWay(wi);
          if (!pl.anon && !res.has(pl.key)) res.set(pl.key, pl);
        }
      });
      return [...res.values()].slice(0, 6);
    };
    const reach = isLift ? nearWays(a, 'lift', 'top') : nearWays(a, 'lift', 'top');
    const onward = isLift ? nearWays(b, 'piste', 'start') : nearWays(b, 'lift', 'start');
    const chip = (pl) => `<button class="mini-chip" data-k="${esc(pl.key)}">${pl.kind === 'lift' ? icon('lift') : diffDot(pl.diff)}${esc(this.placeTitle(pl))}</button>`;
    const w0 = g.ways[p.ways[0]];
    const extra = [];
    if (isLift) {
      const t = w0.tags || {};
      if (t['aerialway:occupancy']) extra.push(['Personen', t['aerialway:occupancy']]);
      if (t['aerialway:duration']) extra.push(['Rit', t['aerialway:duration'] + ' min']);
      if (t['aerialway:heating'] === 'yes') extra.push(['Verwarmd', 'Ja']);
      if (t['aerialway:bubble'] === 'yes') extra.push(['Kap', 'Ja']);
    } else {
      const t = w0.tags || {};
      if (t['piste:grooming']) extra.push(['Preparatie', { classic: 'geprepareerd', mogul: 'buckelpiste', backcountry: 'ongeprepareerd' }[t['piste:grooming']] || t['piste:grooming']]);
      if (t['piste:lit'] === 'yes' || t.lit === 'yes') extra.push(['Verlicht', 'Ja']);
    }
    $('placeCard').innerHTML = `
      <div class="sheet-top">
        <div class="place-head">
          ${placeBadge(p.kind, p.diff)}
          <div class="ph-txt"><h2>${esc(this.placeTitle(p))}</h2><div class="sub">${esc(this.placeSub(p))}</div></div>
          <button class="icon-btn" id="pClose" aria-label="Sluiten">${icon('close')}</button>
        </div>
        <div class="actions">
          <button class="btn primary" id="pTo">${icon('route')}Route hierheen</button>
          <button class="btn" id="pFrom">${icon('nav')}Vanaf hier</button>
        </div>
      </div>
      <div class="facts">
        <div class="fact"><small>${isLift ? 'Type' : 'Moeilijkheid'}</small><b>${isLift ? LIFT[p.liftType].label : diffDot(p.diff) + DIFF[p.diff].label}</b></div>
        <div class="fact"><small>Lengte</small><b>${fmtDist(p.len)}</b></div>
        <div class="fact"><small>${isLift ? 'Rijtijd' : 'Skitijd'}</small><b>~${fmtMin(p.ways.reduce((s, wi) => s + g.ways[wi].time, 0))}</b></div>
        ${extra.map(([k, v]) => `<div class="fact"><small>${esc(k)}</small><b>${esc(v)}</b></div>`).join('')}
      </div>
      ${reach.length ? `<h3 class="sec">${isLift ? 'Aansluitende liften' : 'Bereikbaar met'}</h3><div class="mini-chips">${reach.map(chip).join('')}</div>` : ''}
      ${onward.length ? `<h3 class="sec">${isLift ? 'Pistes vanaf het bergstation' : 'Liften aan het eind'}</h3><div class="mini-chips">${onward.map(chip).join('')}</div>` : ''}`;
    $('pClose').addEventListener('click', () => this.back());
    $('pTo').addEventListener('click', () => {
      this.end = { type: 'place', key: p.key, at: 'top' };
      if (!this.start || (this.start.type === 'place' && this.start.key === p.key)) this.start = { type: 'me' };
      this.enterDir();
    });
    $('pFrom').addEventListener('click', () => {
      this.start = { type: 'place', key: p.key, at: isLift ? 'bottom' : 'top' };
      if (this.end && this.end.type === 'place' && this.end.key === p.key) this.end = null;
      if (!this.end) { this.enterDir(); this.openSearch('end'); } else this.enterDir();
    });
    $$('.mini-chip', $('placeCard')).forEach((c) => c.addEventListener('click', () => this.showPlace(this.placeByKey(c.dataset.k))));
    this.setView('place', 'half');
    this.highlight(p);
    // inzoomen op de piste
    const lls = p.ways.flatMap((wi) => g.ways[wi].nodes.map((n) => [g.lng[n], g.lat[n]]));
    MapView.fit(this.bboxOf(lls), { maxZoom: 15.5 });
  },

  highlight(p) {
    const g = Area.graph;
    if (!p || !g) { MapView.set('hl', { type: 'FeatureCollection', features: [] }); return; }
    MapView.set('hl', { type: 'FeatureCollection', features: p.ways.map((wi) => ({ type: 'Feature', properties: {},
      geometry: { type: 'LineString', coordinates: g.ways[wi].nodes.map((n) => [g.lng[n], g.lat[n]]) } })) });
  },

  bboxOf(lls) {
    let w = 180, s = 90, e = -180, n = -90;
    for (const [x, y] of lls) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
    return [[w, s], [e, n]];
  },

  dropPin(ll) {
    haptic(20);
    if (this.pickOnMap) {
      const t = this.pickOnMap; this.pickOnMap = null;
      this.setPoint(t, { type: 'pt', lat: ll.lat, lng: ll.lng });
      return;
    }
    if (!Area.graph) { toast('Kies eerst een skigebied.'); return; }
    if (this.pins.drop) this.pins.drop.remove();
    this.pins.drop = new maplibregl.Marker({ element: this.pinEl('drop', '') }).setLngLat(ll).addTo(MapView.map);
    const res = nearestNode(Area.graph, ll.lat, ll.lng, allowedWays(Area.graph, { diffs: new Set(DIFF_ORDER), noDrag: false }), false);
    const near = res.node >= 0 ? Area.graph.nodeWays[res.node].map((wi) => Area.graph.ways[wi])[0] : null;
    this.place = { pt: true };
    $('placeCard').innerHTML = `<div class="sheet-top">
      <div class="place-head">${placeBadge('pin')}<div class="ph-txt"><h2>Gekozen punt</h2>
      <div class="sub">${near ? 'Bij ' + esc(wayLabel(near)) + ' · ' + fmtDist(res.dist) : 'Geen piste in de buurt'}</div></div>
      <button class="icon-btn" id="pClose">${icon('close')}</button></div>
      <div class="actions"><button class="btn primary" id="pTo">${icon('route')}Route hierheen</button><button class="btn" id="pFrom">${icon('nav')}Vanaf hier</button></div></div>`;
    $('pClose').addEventListener('click', () => this.back());
    $('pTo').addEventListener('click', () => { this.end = { type: 'pt', lat: ll.lat, lng: ll.lng }; if (!this.start) this.start = { type: 'me' }; this.enterDir(); });
    $('pFrom').addEventListener('click', () => { this.start = { type: 'pt', lat: ll.lat, lng: ll.lng }; this.enterDir(); if (!this.end) this.openSearch('end'); });
    this.setView('place', 'peek');
  },

  // ---------- route ----------
  setPoint(which, pt) {
    $('searchOv').hidden = true;
    this[which] = pt;
    if (pt.type === 'me') Me.start('route');
    this.enterDir();
  },

  enterDir() {
    if (this.pins.drop) { this.pins.drop.remove(); this.pins.drop = null; }
    this.highlight(null);
    this.setView('dir', 'half');
    this.drawNet();
    this.calc(true);
  },

  exitDir() {
    this.clearRoute();
    this.start = this.end = null;
    this.setView(this.place && !this.place.pt ? 'place' : 'browse');
    if (this.place && !this.place.pt) this.highlight(this.place);
    this.drawNet();
  },

  clearRoute() {
    this.routes = null;
    MapView.set('route', { type: 'FeatureCollection', features: [] });
    for (const k of ['a', 'b']) if (this.pins[k]) { this.pins[k].remove(); this.pins[k] = null; }
  },

  ptLabel(pt) {
    if (!pt) return '';
    if (pt.type === 'me') return 'Mijn locatie';
    if (pt.type === 'pt') return 'Punt op de kaart';
    const p = this.placeByKey(pt.key);
    if (!p) return 'Onbekend punt';
    return this.placeTitle(p) + ' · ' + this.atLabel(p, pt.at).toLowerCase();
  },
  atLabel(p, at) {
    if (p.kind === 'lift') return at === 'bottom' ? 'Bergstation' : 'Dalstation';
    return at === 'bottom' ? 'Onderaan' : 'Bovenaan';
  },

  resolve(pt, allowed, isStart) {
    const g = Area.graph;
    if (!pt || !g) return null;
    if (pt.type === 'place') {
      const pl = this.placeByKey(pt.key);
      if (pl) return { node: pt.at === 'bottom' ? pl.bottom : pl.top, dist: 0, place: pl };
      return null;
    }
    let la, ln;
    if (pt.type === 'me') { if (!Me.pos) return { wait: true }; la = Me.pos.lat; ln = Me.pos.lng; } else { la = pt.lat; ln = pt.lng; }
    const r = nearestNode(g, la, ln, allowed, isStart);
    r.far = r.dist > 600;
    r.lat = la; r.lng = ln;
    return r;
  },

  calc(fit) {
    const g = Area.graph;
    $('dirFrom').querySelector('.txt').textContent = this.ptLabel(this.start) || 'Kies startpunt';
    $('dirTo').querySelector('.txt').textContent = this.ptLabel(this.end) || 'Kies bestemming';
    $('dirFrom').classList.toggle('empty', !this.start);
    $('dirTo').classList.toggle('empty', !this.end);
    this.routes = null;
    if (!g) return this.renderDir('Kies eerst een skigebied.');
    if (!this.start || !this.end) { this.placePins(null, null); return this.renderDir(!this.start ? 'Kies een startpunt.' : 'Kies een bestemming.'); }
    const allowed = this.allowed();
    const s = this.resolve(this.start, allowed, true), t = this.resolve(this.end, allowed, false);
    if (s && s.wait) { Me.start('route'); return this.renderDir('<span class="spin sm"></span> Je locatie zoeken…'); }
    if (!s || !t || s.node < 0 || t.node < 0) { this.placePins(null, null); return this.renderDir('Geen piste in de buurt van dit punt.'); }
    if (this.start.type === 'me' && s.dist > 3000) { this.placePins(null, t); return this.renderDir(`Je bent ${fmtDist(s.dist)} van het skigebied. Kies een startpunt op de piste.`, true); }
    // vrije punten (locatie, kaartpunt) als echte coördinaat meegeven: dan loopt de route vanaf daar
    const end = (pt, r) => (pt.type === 'place' ? { node: r.node } : { lat: r.lat, lng: r.lng });
    const rb = routeBetween(g, end(this.start, s), end(this.end, t), allowed, ['fast', 'easy']);
    const res = {};
    if (rb) for (const mode of ['fast', 'easy']) if (rb.paths[mode]) res[mode] = this.summarize(g, rb.paths[mode]);
    this.placePins(rb ? { node: rb.s } : s, rb ? { node: rb.t } : t);
    if (!res.fast) {
      return this.renderDir(Area.busy ? '<span class="spin sm"></span> Het gebied ertussen wordt nog geladen…'
        : 'Geen route gevonden. Zet moeilijkere pistes aan, of scroll over het stuk tussen start en bestemming zodat het geladen wordt.');
    }
    // zelfde route? dan één alternatief tonen
    if (res.easy && res.easy.key === res.fast.key) delete res.easy;
    this.routes = res;
    this.far = (s.far && this.start.type === 'pt') || (t.far && this.end.type === 'pt');
    if (!this.routes[this.mode]) this.mode = 'fast';
    this.renderDir();
    this.drawRoute();
    if (fit && !this.nav.on) this.fitRoute();
    if (this.nav.on) this.navUpdate();
  },

  summarize(g, path) {
    const steps = toSteps(g, path);
    const time = steps.reduce((a, s) => a + s.time, 0);
    const ski = steps.filter((s) => s.kind === 'piste').reduce((a, s) => a + s.dist, 0);
    const lifts = steps.filter((s) => s.kind === 'lift').length;
    const hard = steps.filter((s) => s.kind === 'piste').map((s) => DIFF_ORDER.indexOf(s.way.diff)).filter((i) => i < 6);
    const maxDiff = hard.length ? DIFF_ORDER[Math.max(...hard)] : null;
    const coords = path.length ? [[g.lng[path[0].from], g.lat[path[0].from]], ...path.map((p) => [g.lng[p.to], g.lat[p.to]])] : [];
    return { path, steps, time, ski, lifts, maxDiff, coords, key: path.map((p) => p.to).join(',') };
  },

  placePins(s, t) {
    const g = Area.graph;
    for (const [k, r] of [['a', s], ['b', t]]) {
      if (this.pins[k]) { this.pins[k].remove(); this.pins[k] = null; }
      if (r && r.node >= 0 && !(k === 'a' && this.start && this.start.type === 'me')) {
        this.pins[k] = new maplibregl.Marker({ element: this.pinEl(k, k.toUpperCase()), anchor: 'bottom' }).setLngLat([g.lng[r.node], g.lat[r.node]]).addTo(MapView.map);
      }
    }
  },
  pinEl(cls, letter) {
    const el = document.createElement('div');
    el.className = 'pin ' + cls;
    el.innerHTML = `<span>${letter}</span>`;
    return el;
  },

  drawRoute() {
    const r = this.routes && this.routes[this.mode];
    if (!r || App.tab !== 'route' || !(this.view === 'dir' || this.view === 'nav')) { MapView.set('route', { type: 'FeatureCollection', features: [] }); return; }
    const g = Area.graph;
    const feats = [{ type: 'Feature', properties: { part: 'all' }, geometry: { type: 'LineString', coordinates: r.coords } }];
    let run = null;
    const flush = () => {
      if (!run || run.c.length < 2) return;
      const w = run.w >= 0 ? g.ways[run.w] : null;
      feats.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: run.c },
        properties: { part: 'seg', kind: !w ? 'walk' : w.kind, color: !w ? '#888' : w.kind === 'lift' ? '#f4f6fa' : DIFF[w.diff].color } });
    };
    for (const p of r.path) {
      if (!run || run.w !== p.e.w) { flush(); run = { w: p.e.w, c: [[g.lng[p.from], g.lat[p.from]]] }; }
      run.c.push([g.lng[p.to], g.lat[p.to]]);
    }
    flush();
    MapView.set('route', { type: 'FeatureCollection', features: feats });
  },

  fitRoute() {
    const r = this.routes && this.routes[this.mode];
    if (r && r.coords.length) setTimeout(() => MapView.fit(this.bboxOf(r.coords), { maxZoom: 15.5 }), 300);
  },

  stepInfo(s, next) {
    if (s.kind === 'piste') {
      const d = DIFF[s.way.diff];
      const nm = wayName(s.way);
      return { badge: placeBadge('piste', s.way.diff), title: nm ? `Skiën via ${esc(nm)}` : 'Skiën via verbindingspiste',
        sub: `${d.label} · ${fmtDist(s.dist)} · ~${fmtMin(s.time)}`, short: nm ? `Skiën via ${esc(nm)}` : 'Verbindingspiste' };
    }
    if (s.kind === 'lift') {
      const nm = wayName(s.way);
      return { badge: placeBadge('lift'), title: `Neem ${LIFT[s.way.liftType].label.toLowerCase()} ${esc(nm)}`.trim(),
        sub: `${fmtDist(s.way.len)} · ~${fmtMin(s.time)} incl. wachten`, short: `${LIFT[s.way.liftType].label} ${esc(nm)}` };
    }
    const to = next && next.way ? (next.kind === 'lift' ? LIFT[next.way.liftType].label.toLowerCase() + ' ' + esc(wayName(next.way)) : 'piste ' + esc(wayName(next.way))) : '';
    const mins = Math.max(1, Math.round(s.dist / 0.8 / 60));
    return { badge: placeBadge('walk'), title: s.dist > 60 && to ? `Loop naar ${to.trim()}` : 'Stukje lopen of schaatsen',
      sub: `${fmtDist(s.dist)} · ~${mins} min lopen`, short: s.dist > 60 && to ? 'Lopen' : 'Stukje lopen' };
  },

  renderChips() {
    const el = $('chips');
    el.innerHTML = DIFF_ORDER.filter((k) => k !== 'unknown').map((k) =>
      `<button class="chip${this.diffs.has(k) ? ' on' : ''}" data-d="${k}">${diffDot(k)}${DIFF[k].label}</button>`).join('')
      + `<button class="chip${this.noDrag ? ' on' : ''}" data-x="drag">${icon('lift')}Geen sleeplift</button>`;
    $$('.chip', el).forEach((c) => c.addEventListener('click', () => {
      haptic();
      if (c.dataset.d) {
        const k = c.dataset.d;
        if (this.diffs.has(k)) this.diffs.delete(k); else this.diffs.add(k);
        if (k === 'novice' || k === 'easy') this.diffs.add('unknown');
        Prefs.set('diffs', [...this.diffs]);
      } else { this.noDrag = !this.noDrag; Prefs.set('noDrag', this.noDrag); }
      this.renderChips();
      this.drawNet();
      this.calc();
    }));
  },

  renderDir(msg, showMeHint) {
    const pointSeg = (which) => {
      const pt = this[which];
      if (!pt || pt.type !== 'place') return '';
      const p = this.placeByKey(pt.key);
      if (!p) return '';
      return `<div class="at-row"><span>${which === 'start' ? 'Start' : 'Naar'}: ${esc(this.placeTitle(p))}</span><div class="seg sm">${['top', 'bottom'].map((at) =>
        `<button data-w="${which}" data-at="${at}" class="${pt.at === at ? 'on' : ''}">${this.atLabel(p, at)}</button>`).join('')}</div></div>`;
    };
    if (msg) {
      $('dirCard').innerHTML = `<div class="sheet-top"><div class="msg">${msg}</div>${showMeHint ? '<button class="btn" id="dStartPick">Kies startpunt</button>' : ''}</div>${pointSeg('start')}${pointSeg('end')}`;
      const b = $('dStartPick'); if (b) b.addEventListener('click', () => this.openSearch('start'));
      this.bindAt();
      MapView.set('route', { type: 'FeatureCollection', features: [] });
      return;
    }
    const R = this.routes, cur = R[this.mode];
    const alt = (mode, label) => {
      const r = R[mode]; if (!r) return '';
      return `<button class="alt${this.mode === mode ? ' on' : ''}" data-m="${mode}">
        <span class="alt-l">${label}</span><span class="alt-t">${fmtMin(r.time)}</span>
        <span class="alt-s">${fmtDist(r.ski)} · ${r.lifts} ${r.lifts === 1 ? 'lift' : 'liften'}${r.maxDiff ? ' · max ' + diffDot(r.maxDiff) : ''}</span></button>`;
    };
    const arrive = fmtClock(Date.now() + cur.time * 1000);
    $('dirCard').innerHTML = `
      <div class="sheet-top">
        <div class="alts">${alt('fast', 'Snelste')}${alt('easy', 'Makkelijkste')}</div>
        <div class="go-row">
          <div class="go-info"><b>${fmtMin(cur.time)}</b><span>aankomst ${arrive}</span></div>
          <button class="btn primary big" id="dGo">${icon('nav')}Start</button>
        </div>
      </div>
      ${this.far ? '<div class="warn">Een van je punten ligt ver van een piste; de route begint/eindigt bij het dichtstbijzijnde punt.</div>' : ''}
      ${pointSeg('start')}${pointSeg('end')}
      <ol class="steps">${cur.steps.map((s, i) => { const inf = this.stepInfo(s, cur.steps[i + 1]); return `<li data-i="${i}">${inf.badge}<div><div class="t">${inf.title}</div><div class="s">${inf.sub}</div></div></li>`; }).join('')}
        <li class="end"><span class="badge fin">${icon('flag')}</span><div><div class="t">Aangekomen</div><div class="s">${esc(this.ptLabel(this.end))}</div></div></li></ol>`;
    $$('.alt', $('dirCard')).forEach((b) => b.addEventListener('click', () => {
      this.mode = b.dataset.m; Prefs.set('mode', this.mode); haptic(); this.renderDir(); this.drawRoute();
    }));
    $('dGo').addEventListener('click', () => this.startNav());
    $$('.steps li[data-i]', $('dirCard')).forEach((li) => li.addEventListener('click', () => {
      const s = cur.steps[+li.dataset.i], g = Area.graph;
      MapView.fit(this.bboxOf(s.nodes.map((n) => [g.lng[n], g.lat[n]])), { maxZoom: 16 });
      Sheet.snap('peek');
    }));
    this.bindAt();
  },
  bindAt() {
    $$('.at-row button', $('dirCard')).forEach((b) => b.addEventListener('click', () => {
      this[b.dataset.w].at = b.dataset.at; haptic(); this.calc(true);
    }));
  },

  // ---------- navigatie ----------
  startNav() {
    if (!Me.start('nav')) return;
    this.nav.on = true;
    Wake.on('nav');
    Me.setFollow('heading');
    if (Me.pos) MapView.map.easeTo({ center: [Me.pos.lng, Me.pos.lat], zoom: 16.5, pitch: 50, duration: 900, offset: MapView.offset() });
    else toast('Locatie zoeken…');
    this.setView('nav', 'peek');
    this.navUpdate();
  },
  stopNav() {
    this.nav.on = false;
    Wake.off('nav');
    Me.stop('nav');
    Me.setFollow(false);
    MapView.map.easeTo({ pitch: MapView.is3d ? 55 : 0, bearing: 0, duration: 600 });
    this.setView('dir', 'half');
    this.renderDir();
  },

  navUpdate() {
    const r = this.routes && this.routes[this.mode];
    const ban = $('navBanner');
    let main = '', sub = '', badge = placeBadge('walk'), remaining = 0, dist = 0;
    if (!r) { main = 'Geen route'; }
    else if (!Me.pos) { main = 'Locatie zoeken…'; badge = `<span class="badge me">${icon('locate')}</span>`; remaining = r.time; }
    else {
      const g = Area.graph, steps = r.steps;
      let best = { d: Infinity, i: 0, j: 0 };
      steps.forEach((st, i) => st.nodes.forEach((n, j) => {
        const d = haversine(Me.pos.lat, Me.pos.lng, g.lat[n], g.lng[n]);
        if (d < best.d) best = { d, i, j };
      }));
      const last = steps[steps.length - 1];
      if (best.i === steps.length - 1 && best.j >= last.nodes.length - 2 && best.d < 60) {
        ban.innerHTML = `<div class="nb-row"><span class="badge fin">${icon('flag')}</span><div><div class="nb-main">Je bent er!</div><div class="nb-sub">${esc(this.ptLabel(this.end))}</div></div></div>`;
        this.renderNavCard(0, 0, true);
        return;
      }
      if (best.d > 120) {
        this.nav.off++;
        main = `Van de route af (${fmtDist(best.d)})`;
        sub = this.start.type === 'me' ? 'Nieuwe route berekenen…' : 'Ga terug naar de route';
        if (this.nav.off >= 2 && Date.now() - this.nav.lastReroute > 15000 && best.d < 3000) {
          this.nav.lastReroute = Date.now();
          this.start = { type: 'me' };
          this.calc();
          return;
        }
      } else {
        this.nav.off = 0;
        const cur = steps[best.i], next = steps[best.i + 1];
        const frac = cur.nodes.length > 1 ? best.j / (cur.nodes.length - 1) : 0;
        const left = cur.dist * (1 - frac);
        const inf = this.stepInfo(cur, next);
        badge = inf.badge;
        main = inf.title;
        sub = `${fmtDist(left)}${next ? ' · daarna ' + this.stepInfo(next, steps[best.i + 2]).short : ''}`;
        remaining = cur.time * (1 - frac) + steps.slice(best.i + 1).reduce((a, s) => a + s.time, 0);
        dist = left + steps.slice(best.i + 1).reduce((a, s) => a + s.dist, 0);
      }
    }
    ban.innerHTML = `<div class="nb-row">${badge}<div><div class="nb-main">${main}</div>${sub ? `<div class="nb-sub">${sub}</div>` : ''}</div></div>`;
    this.renderNavCard(remaining || (r ? r.time : 0), dist || (r ? r.ski : 0));
  },

  renderNavCard(time, dist, arrived) {
    $('navCard').innerHTML = `<div class="sheet-top"><div class="nav-sum">
      <div>${arrived ? '<b class="ok">Aangekomen</b>' : `<b>${fmtMin(time)}</b><span>${fmtDist(dist)} · aankomst ${fmtClock(Date.now() + time * 1000)}</span>`}</div>
      <button class="btn danger" id="nStop">Stop</button></div></div>`;
    $('nStop').addEventListener('click', () => this.stopNav());
  },
};
