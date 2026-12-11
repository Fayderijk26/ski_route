/* Skitrack: opnemen, live dashboard, skidagen, vrienden en ranglijst. */
/* global maplibregl, analyzeTrack, liveState, haversine, DIFF, LIFT, $, $$, esc, icon, fmtDur, fmtHM, fmtKm, fmtNum, fmtDist,
   fmtClock, fmtDay, kmh, wayName, diffDot, placeBadge, toast, haptic, uuid, DB, Prefs, Bus, Wake, MapView, Me, Area, Cloud,
   App, Sheet, Replay, Share, Account */

const Track = {
  recording: !!Prefs.get('rec', null),
  paused: false,
  cur: null,          // { id, start, points, area }
  an: null,           // laatste analyse
  live: { kind: 'wait' },
  sessions: [],       // overzicht (zonder punten)
  view: 'track',
  open: null,         // geopende dag { meta, an }
  friendMarkers: new Map(),
  board: { period: 'day', metric: 'km' },

  async init() {
    this.sessions = (await DB.get('sessions')) || [];
    const rec = Prefs.get('rec', null);
    if (rec) {
      // na herladen/crash: opname hervatten
      const pts = (await DB.get('rec:' + rec.id)) || [];
      this.cur = { id: rec.id, start: rec.start, points: pts, area: rec.area || Area.name };
      this.resume();
    }
    Bus.on('pos', (pos, raw) => this.onPos(pos, raw));
    Bus.on('graph', () => { if (this.recording) this.analyze(true); if (this.view === 'session' && this.open) this.reanalyzeOpen(); });
    Bus.on('auth', () => { this.syncAll(); if (App.tab === 'track' && this.view === 'track') this.renderHome(); this.pollFriends(); });
    Bus.on('online', () => this.syncAll());
    Bus.on('mapStyle', () => { if (this.view === 'session' && this.open) this.drawSession(); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') this.persist(); });
    setInterval(() => this.pollFriends(), 20000);
    this.setupBlack();
  },

  show() {
    if (this.recording) this.setView('live');
    else if (this.view === 'session' && this.open) this.setView('session');
    else this.setView('track');
  },

  setView(v, snap) {
    this.view = v;
    $('searchPill').hidden = false;
    $('dirBox').hidden = true; $('chips').hidden = true; $('navBanner').hidden = true;
    if (v === 'track') { this.renderHome(); MapView.set('track', { type: 'FeatureCollection', features: [] }); }
    if (v === 'live') this.renderLive();
    App.view(v, snap || (v === 'live' ? 'half' : v === 'session' ? 'half' : 'half'));
    this.updateMini();
  },

  // ---------- opnemen ----------
  startRec() {
    if (!Me.start('track')) return;
    this.cur = { id: uuid(), start: Date.now(), points: [], area: Area.name };
    this.an = null; this.live = { kind: 'wait' };
    Prefs.set('rec', { id: this.cur.id, start: this.cur.start, area: this.cur.area });
    this.resume();
    haptic(30);
    toast(Wake.supported ? 'Opname gestart. Je scherm blijft aan – gebruik <b>Zwart scherm</b> om batterij te sparen.' : 'Opname gestart. Zet automatische vergrendeling tijdelijk uit (Instellingen → Scherm), anders stopt de GPS.', 5000);
    MapView.set('track', { type: 'FeatureCollection', features: [] });
  },

  resume() {
    this.recording = true;
    this.paused = false;
    Me.start('track');
    Wake.on('track');
    Me.setFollow(true);
    $('recDot').hidden = false;
    clearInterval(this.tick);
    this.tick = setInterval(() => this.onTick(), 1000);
    this.analyze(true);
  },

  togglePause() {
    this.paused = !this.paused;
    haptic();
    this.renderLive();
  },

  async stopRec() {
    if (!this.cur) return;
    clearInterval(this.tick);
    this.recording = false;
    $('recDot').hidden = true;
    Wake.off('track');
    Me.stop('track');
    Me.setFollow(false);
    Cloud.clearLive().catch(() => {});
    Prefs.set('rec', null);
    const s = this.cur;
    this.cur = null;
    const an = analyzeTrack(s.points, Area.graph);
    if (an.points.length < 5) {
      DB.del('rec:' + s.id);
      toast('Te weinig GPS-punten om een skidag op te slaan.');
      this.setView('track');
      return;
    }
    const meta = { id: s.id, start: s.start, end: an.points[an.points.length - 1][0], area: s.area || Area.name || '', stats: an.stats, runs: this.lightRuns(an), synced: false };
    await DB.set('trk:' + s.id, s.points);
    DB.del('rec:' + s.id);
    this.sessions = [meta, ...this.sessions.filter((x) => x.id !== s.id)];
    await DB.set('sessions', this.sessions);
    this.syncOne(meta, s.points);
    MapView.set('live', { type: 'FeatureCollection', features: [] });
    this.openSession(meta.id);
    toast('Skidag opgeslagen 🎉');
  },

  lightRuns(an) {
    return an.runs.map((r) => ({ start: r.start, end: r.end, dist: Math.round(r.dist), time: Math.round(r.time), vert: r.vert == null ? null : Math.round(r.vert),
      top: +r.top.toFixed(2), avg: +r.avg.toFixed(2), pistes: r.pistes, diff: r.diff }));
  },

  onPos(pos, raw) {
    if (!this.recording || this.paused || !this.cur) return;
    const c = raw.coords;
    const p = [pos.t, c.latitude, c.longitude, c.altitude == null ? null : +c.altitude.toFixed(1), Math.round(c.accuracy), c.speed == null || isNaN(c.speed) ? null : +c.speed.toFixed(2)];
    const pts = this.cur.points;
    const last = pts[pts.length - 1];
    if (last && p[0] - last[0] < 900) return;
    pts.push(p);
    // gebied automatisch laden voor namen van pistes en liften
    if (!Area.covers(c.latitude, c.longitude) && !Area.busy && Date.now() - (this.lastAreaTry || 0) > 60000) {
      this.lastAreaTry = Date.now();
      Area.loadAround(c.latitude, c.longitude, 0.06);
    }
    this.curSpeed = this.smoothSpeed();
    this.renderLiveFast();
    if (pts.length % 30 === 0) this.persist();
  },

  smoothSpeed() {
    const pts = this.cur.points, n = pts.length;
    if (!n) return 0;
    const last = pts[n - 1];
    if (Date.now() - last[0] > 8000) return 0;
    const v = [];
    for (let k = Math.max(1, n - 3); k < n; k++) {
      const a = pts[k - 1], b = pts[k];
      const dt = (b[0] - a[0]) / 1000;
      const calc = dt > 0 ? haversine(a[1], a[2], b[1], b[2]) / dt : 0;
      v.push(b[5] != null && b[5] >= 0 ? b[5] : calc);
    }
    v.sort((x, y) => x - y);
    return v[v.length >> 1] || 0;
  },

  onTick() {
    if (!this.recording) return;
    const now = Date.now();
    if (!this.lastAn || now - this.lastAn > (this.cur.points.length > 5000 ? 15000 : 6000)) this.analyze();
    if (now - (this.lastLive || 0) > 15000 && Me.pos && Cloud.signedIn) {
      this.lastLive = now;
      const st = this.live;
      Cloud.pushLive(Me.pos, { kind: st.kind, label: st.way ? wayName(st.way) : '' }).catch(() => {});
    }
    this.renderLiveFast();
  },

  analyze(force) {
    if (!this.cur) return;
    this.lastAn = Date.now();
    this.an = analyzeTrack(this.cur.points, Area.graph);
    this.live = liveState(this.cur.points, Area.graph, this.an);
    if (this.view === 'live' || force) this.renderLive();
    // live lijn op de kaart (laatste ~40 min)
    const pts = this.cur.points.slice(-2400);
    MapView.set('live', pts.length > 1 ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: pts.map((p) => [p[2], p[1]]) } }
      : { type: 'FeatureCollection', features: [] });
  },

  persist() {
    if (this.cur) DB.set('rec:' + this.cur.id, this.cur.points);
  },

  // ---------- live scherm ----------
  stateLine() {
    const st = this.live;
    if (this.paused) return { badge: `<span class="badge idle">${icon('pause')}</span>`, txt: 'Gepauzeerd' };
    switch (st.kind) {
      case 'lift': return { badge: placeBadge('lift'), txt: st.way ? `In de lift · ${esc(wayName(st.way) || LIFT[st.way.liftType].label)}` : 'In de lift', sub: st.left ? `nog ${fmtDist(st.left)} tot boven` : '' };
      case 'ski': return { badge: placeBadge('piste', st.way ? st.way.diff : 'unknown'), txt: st.way && wayName(st.way) ? `Skiën · ${esc(wayName(st.way))}` : 'Skiën' };
      case 'idle': return { badge: `<span class="badge idle">${icon('clock')}</span>`, txt: 'Stilstaan' };
      case 'lost': return { badge: `<span class="badge warn">${icon('wifi')}</span>`, txt: 'Geen GPS-signaal', sub: 'Houd de app open en het scherm aan' };
      default: return { badge: `<span class="badge me">${icon('locate')}</span>`, txt: 'GPS zoeken…' };
    }
  },

  renderLive() {
    if (!this.cur) return;
    const sl = this.stateLine();
    $('liveCard').innerHTML = `
      <div class="sheet-top">
        <div class="live-state">${sl.badge}<div><b id="lvState">${sl.txt}</b><small id="lvSub">${sl.sub || ''}</small></div><span class="rec-pill${this.paused ? ' paused' : ''}"><i></i>${this.paused ? 'PAUZE' : 'REC'}</span></div>
        <div class="speedo"><span id="lvSpeed">0</span><small>km/u</small></div>
        <div class="live-grid" id="lvGrid"></div>
      </div>
      <div class="live-actions">
        <button class="btn" id="lvPause">${icon(this.paused ? 'play' : 'pause')}${this.paused ? 'Verder' : 'Pauze'}</button>
        <button class="btn hold danger" id="lvStop"><span class="hold-fill"></span>${icon('stop')}Houd vast: stop</button>
      </div>
      <div class="live-actions">
        <button class="btn" id="lvBlack">${icon('moon')}Zwart scherm</button>
        <button class="btn" id="lvRoute">${icon('route')}Route plannen</button>
      </div>
      <div id="lvRuns"></div>`;
    $('lvPause').addEventListener('click', () => this.togglePause());
    $('lvBlack').addEventListener('click', () => this.black(true));
    $('lvRoute').addEventListener('click', () => App.setTab('route'));
    this.bindHold($('lvStop'), () => this.stopRec());
    this.renderLiveFast();
    this.renderLiveRuns();
  },

  renderLiveFast() {
    if (!this.cur) return;
    const st = (this.an && this.an.stats) || {};
    const elapsed = (Date.now() - this.cur.start) / 1000;
    const v = kmh(this.curSpeed || 0);
    const cells = [
      ['Topsnelheid', st.topSpeed ? kmh(st.topSpeed).toFixed(1).replace('.', ',') : '0', 'km/u'],
      ['Ski-afstand', fmtKm(st.skiDist || 0), 'km'],
      ['Liften', st.lifts || 0, ''],
      ['Runs', st.runs || 0, ''],
      ['Hoogtemeters', fmtNum(st.vertical || 0), 'm ↓'],
      ['Tijd', fmtDur(elapsed), ''],
    ];
    const sp = $('lvSpeed');
    if (sp) {
      sp.textContent = Math.round(v);
      $('lvGrid').innerHTML = cells.map(([k, val, u]) => `<div class="cell"><small>${k}</small><b>${val}<i>${u}</i></b></div>`).join('');
      const sl = this.stateLine();
      if ($('lvState').innerHTML !== sl.txt) {
        $('lvState').innerHTML = sl.txt; $('lvSub').textContent = sl.sub || '';
        const b = $('liveCard').querySelector('.live-state .badge');
        if (b) b.outerHTML = sl.badge;
      }
    }
    // zwart scherm
    if (!$('blackOv').hidden) {
      $('bkSpeed').textContent = Math.round(v);
      $('bkRow').innerHTML = `<span>${fmtKm(st.skiDist || 0)} km</span><span>${st.lifts || 0} liften</span><span>top ${st.topSpeed ? Math.round(kmh(st.topSpeed)) : 0}</span><span>${fmtDur(elapsed)}</span>`;
    }
    this.updateMini();
  },

  renderLiveRuns() {
    const box = $('lvRuns');
    if (!box || !this.an) return;
    const items = this.timeline(this.an.runs.map((r) => ({ ...r })), this.an.lifts).reverse().slice(0, 30);
    box.innerHTML = items.length ? `<h3 class="sec">Vandaag</h3><div class="tl">${items.map((it) => this.tlItem(it)).join('')}</div>` : '';
  },

  updateMini() {
    const m = $('liveMini');
    const show = this.recording && App.tab === 'route';
    m.hidden = !show;
    if (show) {
      const st = (this.an && this.an.stats) || {};
      m.innerHTML = `<span class="rec-pill"><i></i></span><b>${Math.round(kmh(this.curSpeed || 0))}</b><small>km/u</small><span class="sep"></span>${fmtKm(st.skiDist || 0)} km · ${st.lifts || 0} liften`;
      m.onclick = () => App.setTab('track');
    }
  },

  bindHold(btn, fn) {
    let t = null;
    const start = (e) => {
      e.preventDefault();
      btn.classList.add('holding');
      haptic(10);
      t = setTimeout(() => { t = null; btn.classList.remove('holding'); haptic(60); fn(); }, 1000);
    };
    const end = () => { if (t) { clearTimeout(t); t = null; btn.classList.remove('holding'); } };
    btn.addEventListener('pointerdown', start);
    btn.addEventListener('pointerup', end);
    btn.addEventListener('pointerleave', end);
    btn.addEventListener('pointercancel', end);
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
  },

  // ---------- zwart scherm ----------
  setupBlack() {
    let lastTap = 0;
    $('blackOv').addEventListener('click', () => {
      const now = Date.now();
      if (now - lastTap < 400) this.black(false);
      lastTap = now;
    });
  },
  black(on) {
    $('blackOv').hidden = !on;
    if (on) this.renderLiveFast();
  },

  // ---------- tijdlijn (runs + liften) ----------
  timeline(runs, lifts) {
    return [...runs.map((r) => ({ t: 'run', ...r })), ...(lifts || []).map((l) => ({ t: 'lift', ...l }))].sort((a, b) => a.start - b.start);
  },
  tlItem(it, i) {
    if (it.t === 'lift') {
      return `<div class="tl-item lift">${placeBadge('lift')}<div class="tl-txt"><b>${esc(it.name || 'Lift')}</b><small>${fmtClock(it.start)} · ${fmtDist(it.dist)}${it.vert ? ' · ↑' + fmtNum(it.vert) + ' m' : ''}</small></div></div>`;
    }
    const name = it.pistes && it.pistes.length ? it.pistes.map((p) => p.name).join(' → ') : 'Afdaling';
    return `<div class="tl-item run" ${i != null ? `data-run="${i}"` : ''}>${placeBadge('piste', it.diff || 'unknown')}<div class="tl-txt"><b>${esc(name)}</b>
      <small>${fmtClock(it.start)} · ${fmtDist(it.dist)}${it.vert ? ' · ↓' + fmtNum(it.vert) + ' m' : ''} · ${fmtDur(it.time)}</small></div>
      <div class="tl-speed"><b>${Math.round(kmh(it.top))}</b><small>km/u</small></div></div>`;
  },

  // ---------- overzicht ----------
  async renderHome() {
    const s = this.sessions;
    const today = s.filter((x) => new Date(x.start).toDateString() === new Date().toDateString());
    const sum = (arr, k) => arr.reduce((a, x) => a + (x.stats[k] || 0), 0);
    const signed = Cloud.signedIn;
    const season = this.seasonStart();
    const sea = s.filter((x) => x.start >= season);
    $('trackHome').innerHTML = `
      <div class="sheet-top">
        <div class="start-row">
          <div><div class="eyebrow">Skitrack</div><h2>${today.length ? 'Nog een rondje?' : 'Klaar om te gaan?'}</h2>
          <div class="sub">${today.length ? `Vandaag al ${fmtKm(sum(today, 'skiDist'))} km · top ${Math.round(kmh(Math.max(...today.map((x) => x.stats.topSpeed || 0))))} km/u` : 'Snelheid, runs, liften en hoogtemeters'}</div></div>
          <button class="rec-btn" id="tStart" aria-label="Start opname">${icon('play')}<span>Start</span></button>
        </div>
      </div>
      ${sea.length ? `<div class="season"><div><b>${sea.length}</b><small>dagen</small></div><div><b>${fmtKm(sum(sea, 'skiDist'), 0)}</b><small>km</small></div>
        <div><b>${fmtNum(sum(sea, 'vertical'))}</b><small>hoogtemeters</small></div><div><b>${Math.round(kmh(Math.max(0, ...sea.map((x) => x.stats.topSpeed || 0))))}</b><small>top km/u</small></div></div>` : ''}
      <h3 class="sec">Vrienden ${signed ? `<button class="link" id="tFriends">Beheren</button>` : ''}</h3>
      <div id="tBoard">${signed ? '<div class="muted"><span class="spin sm"></span></div>' : `<div class="cta-card">${icon('users')}<div><b>Ski samen met vrienden</b><small>Log in om elkaar live op de kaart te zien en te strijden om de hoogste topsnelheid.</small></div><button class="btn primary" id="tLogin">Inloggen</button></div>`}</div>
      <h3 class="sec">Mijn skidagen</h3>
      <div class="days">${s.length ? s.map((x) => this.dayCard(x)).join('') : '<div class="muted">Nog geen skidagen. Druk op Start als je de piste op gaat!</div>'}</div>`;
    $('tStart').addEventListener('click', () => { this.startRec(); this.setView('live'); });
    $$('.day', $('trackHome')).forEach((d) => d.addEventListener('click', () => this.openSession(d.dataset.id)));
    const lg = $('tLogin'); if (lg) lg.addEventListener('click', () => Account.open());
    const fr = $('tFriends'); if (fr) fr.addEventListener('click', () => Account.open('friends'));
    if (signed) this.renderBoard();
  },

  seasonStart() {
    const d = new Date();
    const y = d.getMonth() >= 7 ? d.getFullYear() : d.getFullYear() - 1;
    return new Date(y, 7, 1).getTime();
  },

  dayCard(x) {
    const st = x.stats;
    return `<button class="day" data-id="${x.id}">
      <div class="day-l"><b>${fmtDay(x.start)}</b><small>${esc(x.area || '')}${x.area ? ' · ' : ''}${fmtClock(x.start)}</small></div>
      <div class="day-s"><span><b>${fmtKm(st.skiDist)}</b>km</span><span><b>${Math.round(kmh(st.topSpeed))}</b>km/u</span><span><b>${st.runs}</b>runs</span></div>
      ${x.synced === false && Cloud.signedIn ? '<span class="unsync" title="Nog niet gesynchroniseerd"></span>' : ''}</button>`;
  },

  async renderBoard() {
    const box = $('tBoard');
    if (!box) return;
    const { period, metric } = this.board;
    const since = period === 'day' ? new Date(new Date().toDateString()).getTime() : period === 'week' ? Date.now() - 7 * 864e5 : this.seasonStart();
    const rows = await Cloud.leaderboard(since);
    if (!$('tBoard')) return;
    const val = (r) => (metric === 'km' ? r.km : metric === 'top' ? r.top : r.vert);
    const fmt = (r) => (metric === 'km' ? fmtKm(r.km) + ' km' : metric === 'top' ? Math.round(kmh(r.top)) + ' km/u' : fmtNum(r.vert) + ' m');
    rows.sort((a, b) => val(b) - val(a));
    const max = Math.max(1, ...rows.map(val));
    const seg = (key, opts) => `<div class="seg sm">${opts.map(([k, l]) => `<button data-${key}="${k}" class="${this.board[key] === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
    box.innerHTML = `
      <div class="board-ctl">${seg('period', [['day', 'Vandaag'], ['week', 'Week'], ['season', 'Seizoen']])}${seg('metric', [['km', 'Km'], ['top', 'Top'], ['vert', 'Hoogte']])}</div>
      ${rows.length > 1 ? '' : `<div class="cta-card slim">${icon('users')}<div><b>Nog geen vrienden</b><small>Deel je code <b>${esc(Cloud.profile ? Cloud.profile.friend_code : '')}</b> of voeg iemand toe.</small></div><button class="btn" id="bAddF">Toevoegen</button></div>`}
      <ol class="board">${rows.map((r, i) => `<li class="${r.me ? 'me' : ''}"><span class="rank">${i + 1}</span>${Account.avatar(r)}<span class="bn">${esc(r.me ? 'Jij' : r.name)}</span>
        <span class="bar"><i style="width:${(val(r) / max) * 100}%"></i></span><b>${fmt(r)}</b></li>`).join('')}</ol>
      <label class="switch-row"><span>${icon('pin')}Vrienden op de kaart</span><input type="checkbox" id="bShowF" ${Prefs.get('showFriends', true) ? 'checked' : ''}><i></i></label>
      <label class="switch-row"><span>${icon('locate')}Mijn locatie delen tijdens tracken</span><input type="checkbox" id="bShareLive" ${Prefs.get('shareLive', true) ? 'checked' : ''}><i></i></label>`;
    $$('[data-period]', box).forEach((b) => b.addEventListener('click', () => { this.board.period = b.dataset.period; this.renderBoard(); }));
    $$('[data-metric]', box).forEach((b) => b.addEventListener('click', () => { this.board.metric = b.dataset.metric; this.renderBoard(); }));
    const af = $('bAddF'); if (af) af.addEventListener('click', () => Account.open('friends'));
    $('bShowF').addEventListener('change', (e) => { Prefs.set('showFriends', e.target.checked); this.pollFriends(); });
    $('bShareLive').addEventListener('change', (e) => { Prefs.set('shareLive', e.target.checked); if (!e.target.checked) Cloud.clearLive(); });
  },

  // ---------- vrienden live op de kaart ----------
  async pollFriends() {
    if (document.visibilityState === 'hidden') return;
    const show = Cloud.signedIn && Prefs.get('showFriends', true);
    const list = show ? await Cloud.friendsLive() : [];
    const seen = new Set();
    for (const f of list) {
      seen.add(f.user_id);
      const p = f.profiles || {};
      const age = (Date.now() - new Date(f.updated_at).getTime()) / 60000;
      let m = this.friendMarkers.get(f.user_id);
      if (!m) {
        const el = document.createElement('div');
        el.className = 'friend';
        el.addEventListener('click', (e) => { e.stopPropagation(); el.classList.toggle('open'); });
        m = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([f.lng, f.lat]).addTo(MapView.map);
        this.friendMarkers.set(f.user_id, m);
      }
      m.setLngLat([f.lng, f.lat]);
      const el = m.getElement();
      el.classList.toggle('stale', age > 5);
      const what = f.state === 'lift' ? 'in de lift' : f.state === 'ski' ? `${Math.round(kmh(f.speed || 0))} km/u` : age > 2 ? `${Math.round(age)} min geleden` : 'staat stil';
      el.innerHTML = `${Account.avatar({ name: p.name, emoji: p.emoji, color: p.color })}<span class="fl"><b>${esc(p.name || 'Vriend')}</b><small>${esc(what)}${f.label ? ' · ' + esc(f.label) : ''}</small></span>`;
    }
    for (const [id, m] of this.friendMarkers) if (!seen.has(id)) { m.remove(); this.friendMarkers.delete(id); }
  },

  // ---------- skidag bekijken ----------
  async openSession(id) {
    const meta = this.sessions.find((x) => x.id === id);
    if (!meta) return;
    let pts = await DB.get('trk:' + id);
    if (!pts && Cloud.signedIn) {
      $('sessionCard').innerHTML = '<div class="sheet-top"><div class="msg"><span class="spin sm"></span> Track ophalen…</div></div>';
      this.setView('session');
      pts = await Cloud.getTrack(id);
      if (pts) DB.set('trk:' + id, pts);
    }
    const an = pts ? analyzeTrack(pts, Area.covers(pts[0][1], pts[0][2]) ? Area.graph : null) : null;
    // met kaartgegevens erbij zijn namen beter: bewaarde runs gebruiken als het gebied niet geladen is
    this.open = { meta, an, pts };
    Me.setFollow(false);
    this.renderSession();
    this.setView('session', 'half');
    this.drawSession(true);
  },

  reanalyzeOpen() {
    const o = this.open;
    if (!o || !o.pts || !Area.covers(o.pts[0][1], o.pts[0][2])) return;
    o.an = analyzeTrack(o.pts, Area.graph);
    this.renderSession();
  },

  renderSession() {
    const { meta, an } = this.open;
    const st = an ? an.stats : meta.stats;
    const runs = an ? an.runs : meta.runs;
    const lifts = an ? an.lifts : [];
    const cells = [
      ['Topsnelheid', Math.round(kmh(st.topSpeed)), 'km/u', 'hl'],
      ['Ski-afstand', fmtKm(st.skiDist), 'km'],
      ['Hoogtemeters', fmtNum(st.vertical), 'm'],
      ['Runs', st.runs, ''],
      ['Liften', st.lifts, ''],
      ['Gem. snelheid', Math.round(kmh(st.avgSpeed)), 'km/u'],
      ['Skitijd', fmtHM(st.skiTime), ''],
      ['Totale tijd', fmtHM(st.duration), ''],
      ['Hoogste punt', st.maxAlt ? fmtNum(st.maxAlt) : '–', st.maxAlt ? 'm' : ''],
    ];
    $('sessionCard').innerHTML = `
      <div class="sheet-top">
        <div class="place-head">
          <button class="icon-btn" id="sBack" aria-label="Terug">${icon('back')}</button>
          <div class="ph-txt"><h2>${fmtDay(meta.start)}${meta.area ? ' · ' + esc(meta.area) : ''}</h2>
          <div class="sub">${fmtClock(meta.start)}–${fmtClock(meta.end || meta.start)} · ${fmtKm(st.skiDist)} km · ${st.runs} runs</div></div>
        </div>
        <div class="actions">
          <button class="btn primary" id="sReplay" ${an ? '' : 'disabled'}>${icon('replay')}Replay</button>
          <button class="btn" id="sShare">${icon('share')}Delen</button>
        </div>
      </div>
      <div class="stat-grid">${cells.map(([k, v, u, c]) => `<div class="cell ${c || ''}"><small>${k}</small><b>${v}<i>${u}</i></b></div>`).join('')}</div>
      <div class="speed-legend"><span>0</span><i></i><span>80+ km/u</span><span class="sl-lift">┄ lift</span></div>
      <h3 class="sec">Runs en liften</h3>
      <div class="tl">${this.timeline(runs.map((r, i) => ({ ...r, idx: i })), lifts).map((it) => this.tlItem(it, it.t === 'run' ? it.idx : null)).join('') || '<div class="muted">Geen runs herkend.</div>'}</div>
      <button class="link danger" id="sDel">${icon('trash')}Skidag verwijderen</button>`;
    $('sBack').addEventListener('click', () => { this.open = null; Replay.stop(); this.setView('track'); });
    $('sReplay').addEventListener('click', () => an && Replay.start(this.open));
    $('sShare').addEventListener('click', () => Share.open(this.open));
    $('sDel').addEventListener('click', () => this.deleteSession(meta.id));
    $$('.tl-item.run', $('sessionCard')).forEach((el) => el.addEventListener('click', () => this.focusRun(+el.dataset.run)));
  },

  drawSession(fit) {
    const o = this.open;
    if (!o || !o.an) { MapView.set('track', { type: 'FeatureCollection', features: [] }); return; }
    const { points: P, spd, kind } = o.an;
    const feats = [];
    let cur = null;
    for (let i = 1; i < P.length; i++) {
      const k = kind[i] === 'lift' ? 'lift' : 'ski';
      const v = Math.round(kmh(spd[i]) / 5) * 5;
      if (!cur || cur.k !== k || cur.v !== v || cur.c.length > 40) {
        if (cur) feats.push({ type: 'Feature', properties: { kind: cur.k, v: cur.v }, geometry: { type: 'LineString', coordinates: cur.c } });
        cur = { k, v, c: [[P[i - 1][2], P[i - 1][1]]] };
      }
      cur.c.push([P[i][2], P[i][1]]);
    }
    if (cur) feats.push({ type: 'Feature', properties: { kind: cur.k, v: cur.v }, geometry: { type: 'LineString', coordinates: cur.c } });
    MapView.set('track', { type: 'FeatureCollection', features: feats });
    if (fit) {
      let w = 180, s = 90, e = -180, n = -90;
      for (const p of P) { w = Math.min(w, p[2]); e = Math.max(e, p[2]); s = Math.min(s, p[1]); n = Math.max(n, p[1]); }
      setTimeout(() => MapView.fit([[w, s], [e, n]], { maxZoom: 15 }), 300);
    }
  },

  focusRun(i) {
    const o = this.open;
    if (!o || !o.an || !o.an.runs[i]) return;
    const r = o.an.runs[i], P = o.an.points.slice(r.i, r.j + 1);
    let w = 180, s = 90, e = -180, n = -90;
    for (const p of P) { w = Math.min(w, p[2]); e = Math.max(e, p[2]); s = Math.min(s, p[1]); n = Math.max(n, p[1]); }
    MapView.fit([[w, s], [e, n]], { maxZoom: 16 });
    Sheet.snap('peek');
  },

  async deleteSession(id) {
    if (!confirm('Deze skidag verwijderen? Dit kan niet ongedaan worden.')) return;
    this.sessions = this.sessions.filter((x) => x.id !== id);
    await DB.set('sessions', this.sessions);
    DB.del('trk:' + id);
    Cloud.deleteSession(id).catch(() => {});
    this.open = null;
    this.setView('track');
  },

  // ---------- synchroniseren ----------
  async syncOne(meta, points) {
    if (!Cloud.signedIn) return;
    const ok = await Cloud.saveSession({ ...meta, points });
    if (ok) {
      meta.synced = true;
      await DB.set('sessions', this.sessions);
    }
  },
  async syncAll() {
    if (!Cloud.signedIn || this.syncing) return;
    this.syncing = true;
    try {
      for (const m of this.sessions.filter((x) => x.synced === false)) {
        const pts = await DB.get('trk:' + m.id);
        if (pts) await this.syncOne(m, pts);
      }
      // dagen van andere apparaten ophalen
      const remote = await Cloud.listSessions();
      let changed = false;
      for (const r of remote) {
        if (this.sessions.some((x) => x.id === r.id)) continue;
        this.sessions.push({ id: r.id, start: new Date(r.started_at).getTime(), end: r.ended_at ? new Date(r.ended_at).getTime() : null, area: r.area, stats: r.stats, runs: r.runs || [], synced: true });
        changed = true;
      }
      if (changed) {
        this.sessions.sort((a, b) => b.start - a.start);
        await DB.set('sessions', this.sessions);
        if (App.tab === 'track' && this.view === 'track') this.renderHome();
      }
    } finally { this.syncing = false; }
  },
};
