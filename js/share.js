/* Replay van een skidag op de kaart, en een deelbare afbeelding. */
/* global maplibregl, $, $$, esc, icon, fmtKm, fmtNum, fmtDur, fmtClock, fmtDay, kmh, toast, haptic, MapView, Sheet, Track */

const Replay = {
  on: false, playing: false, t: 0, mult: 60, marker: null, o: null, raf: null,

  start(o) {
    this.o = o;
    const P = o.an.points;
    this.t0 = P[0][0]; this.t1 = P[P.length - 1][0];
    this.t = this.t0;
    this.on = true;
    document.body.classList.add('replaying');
    $('replayBar').hidden = false;
    $('rpPlay').innerHTML = icon('pause');
    $('rpClose').innerHTML = icon('close');
    if (!this.bound) {
      this.bound = true;
      $('rpPlay').addEventListener('click', () => this.toggle());
      $('rpClose').addEventListener('click', () => this.stop());
      $('rpSlider').addEventListener('input', (e) => { this.t = this.t0 + (this.t1 - this.t0) * (+e.target.value / 1000); this.frame(0, true); });
      $('rpSpeed').addEventListener('click', () => {
        const opts = [30, 60, 120, 300];
        this.mult = opts[(opts.indexOf(this.mult) + 1) % opts.length];
        $('rpSpeed').textContent = this.mult + '×';
        haptic();
      });
    }
    const el = document.createElement('div');
    el.className = 'rp-dot';
    el.innerHTML = '<span class="rp-lbl"></span>';
    if (this.marker) this.marker.remove();
    this.marker = new maplibregl.Marker({ element: el }).setLngLat([P[0][2], P[0][1]]).addTo(MapView.map);
    Sheet.snap('peek');
    MapView.map.easeTo({ center: [P[0][2], P[0][1]], zoom: 15, pitch: MapView.is3d ? 60 : 0, duration: 800 });
    this.idx = 0;
    this.playing = true;
    this.last = performance.now();
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame((ts) => this.loop(ts));
  },

  toggle() {
    this.playing = !this.playing;
    if (this.playing && this.t >= this.t1) { this.t = this.t0; this.idx = 0; }
    $('rpPlay').innerHTML = icon(this.playing ? 'pause' : 'play');
    this.last = performance.now();
  },

  loop(ts) {
    if (!this.on) return;
    const dt = ts - this.last;
    this.last = ts;
    if (this.playing) {
      // stilstand (lunch, wachten) versneld overslaan
      const k = this.kindAt(this.idx);
      const boost = k === 'idle' ? 6 : 1;
      this.t += dt * this.mult * boost;
      if (this.t >= this.t1) { this.t = this.t1; this.playing = false; $('rpPlay').innerHTML = icon('play'); }
    }
    this.frame(dt, false);
    this.raf = requestAnimationFrame((t2) => this.loop(t2));
  },

  kindAt(i) { return this.o.an.kind[i] || 'idle'; },

  frame(dt, seek) {
    const { points: P, spd, alt, kind } = this.o.an;
    if (seek) this.idx = 0;
    while (this.idx < P.length - 2 && P[this.idx + 1][0] <= this.t) this.idx++;
    while (this.idx > 0 && P[this.idx][0] > this.t) this.idx--;
    const a = P[this.idx], b = P[Math.min(this.idx + 1, P.length - 1)];
    const f = b[0] > a[0] ? Math.max(0, Math.min(1, (this.t - a[0]) / (b[0] - a[0]))) : 0;
    const lng = a[2] + (b[2] - a[2]) * f, lat = a[1] + (b[1] - a[1]) * f;
    this.marker.setLngLat([lng, lat]);
    const v = Math.round(kmh(spd[this.idx] || 0));
    const k = kind[this.idx];
    this.marker.getElement().classList.toggle('lift', k === 'lift');
    this.marker.getElement().querySelector('.rp-lbl').textContent = k === 'lift' ? 'lift' : v + ' km/u';
    if ((this.playing || seek) && (!this.lastCam || performance.now() - this.lastCam > 120 || seek)) {
      this.lastCam = performance.now();
      MapView.map.easeTo({ center: [lng, lat], duration: seek ? 0 : 150, easing: (x) => x });
    }
    $('rpSlider').value = Math.round(((this.t - this.t0) / Math.max(1, this.t1 - this.t0)) * 1000);
    // statistieken tot nu toe
    const runsDone = this.o.an.runs.filter((r) => r.end <= this.t);
    const km = runsDone.reduce((s, r) => s + r.dist, 0);
    $('rpStats').innerHTML = `<span><b>${fmtClock(this.t)}</b></span><span><b>${v}</b>km/u</span><span><b>${alt[this.idx] ? fmtNum(alt[this.idx]) : '–'}</b>m</span><span><b>${fmtKm(km)}</b>km</span><span><b>${runsDone.length}</b>runs</span>`;
  },

  stop() {
    if (!this.on) return;
    this.on = false; this.playing = false;
    cancelAnimationFrame(this.raf);
    if (this.marker) { this.marker.remove(); this.marker = null; }
    $('replayBar').hidden = true;
    document.body.classList.remove('replaying');
    Sheet.snap('half');
  },
};

// ---------- deelafbeelding ----------
const Share = {
  style: 'neon',
  styles: { neon: 'Neon', ice: 'IJs', mono: 'Mono' },

  async open(o) {
    this.o = o;
    $('shareOv').hidden = false;
    $('shareBack').innerHTML = icon('back');
    $('shareGo').innerHTML = icon('share') + 'Delen';
    if (!this.bound) {
      this.bound = true;
      $('shareBack').addEventListener('click', () => { $('shareOv').hidden = true; });
      $('shareGo').addEventListener('click', () => this.share());
    }
    $('shareStyles').innerHTML = Object.entries(this.styles).map(([k, l]) => `<button class="chip${k === this.style ? ' on' : ''}" data-s="${k}">${l}</button>`).join('');
    $$('#shareStyles .chip').forEach((b) => b.addEventListener('click', () => { this.style = b.dataset.s; this.open(o); }));
    try { await document.fonts.load('800 100px "Barlow Condensed"'); await document.fonts.load('600 40px Inter'); } catch (e) { /* standaardfont */ }
    this.draw();
  },

  palette() {
    return {
      neon: { bg1: '#0b0d10', bg2: '#16202b', fg: '#ffffff', mut: '#8b93a1', acc: '#c6ff3d', line: ['#38bdf8', '#c6ff3d', '#facc15', '#f97316', '#ef4444'] },
      ice: { bg1: '#0c1b2e', bg2: '#1d3b5c', fg: '#ffffff', mut: '#a9c3de', acc: '#7dd3fc', line: ['#e0f2fe', '#7dd3fc', '#38bdf8', '#818cf8', '#c084fc'] },
      mono: { bg1: '#f4f4f2', bg2: '#e6e6e1', fg: '#0b0d10', mut: '#6b7280', acc: '#0b0d10', line: ['#9ca3af', '#6b7280', '#374151', '#111827', '#000000'] },
    }[this.style];
  },

  draw() {
    const o = this.o, c = $('shareCanvas'), x = c.getContext('2d');
    const W = c.width, H = c.height, pal = this.palette();
    const st = o.an ? o.an.stats : o.meta.stats;
    const g = x.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, pal.bg1); g.addColorStop(1, pal.bg2);
    x.fillStyle = g; x.fillRect(0, 0, W, H);

    // subtiele hoogtelijnen-achtergrond
    x.globalAlpha = 0.06; x.strokeStyle = pal.fg; x.lineWidth = 2;
    for (let i = 0; i < 14; i++) {
      x.beginPath();
      for (let px = 0; px <= W; px += 20) { const py = 120 + i * 90 + Math.sin(px / 140 + i) * 26 + Math.sin(px / 53 + i * 2) * 9; px ? x.lineTo(px, py) : x.moveTo(px, py); }
      x.stroke();
    }
    x.globalAlpha = 1;

    // kop
    const pad = 72;
    x.fillStyle = pal.acc;
    x.beginPath(); x.moveTo(pad, 128); x.lineTo(pad + 30, 78); x.lineTo(pad + 46, 102); x.lineTo(pad + 58, 86); x.lineTo(pad + 80, 128); x.closePath(); x.fill();
    x.fillStyle = pal.fg; x.font = '800 54px "Barlow Condensed", sans-serif'; x.textBaseline = 'alphabetic';
    x.fillText('PISTE', pad + 100, 126);
    x.font = '600 32px Inter, sans-serif'; x.fillStyle = pal.mut; x.textAlign = 'right';
    const d = new Date(o.meta.start).toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long' });
    x.fillText(d, W - pad, 100);
    if (o.meta.area) { x.fillStyle = pal.fg; x.font = '700 34px Inter, sans-serif'; x.fillText(o.meta.area, W - pad, 142); }
    x.textAlign = 'left';

    // track
    if (o.an && o.an.points.length > 1) {
      const P = o.an.points, spd = o.an.spd, kind = o.an.kind;
      const box = { x: pad, y: 200, w: W - pad * 2, h: 640 };
      const merc = (lat, lng) => [lng, Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * 180 / Math.PI];
      const pts = P.map((p) => merc(p[1], p[2]));
      let mnx = Infinity, mny = Infinity, mxx = -Infinity, mxy = -Infinity;
      for (const [a, b] of pts) { mnx = Math.min(mnx, a); mxx = Math.max(mxx, a); mny = Math.min(mny, b); mxy = Math.max(mxy, b); }
      const sc = Math.min(box.w / Math.max(1e-9, mxx - mnx), box.h / Math.max(1e-9, mxy - mny));
      const ox = box.x + (box.w - (mxx - mnx) * sc) / 2, oy = box.y + (box.h - (mxy - mny) * sc) / 2;
      const XY = pts.map(([a, b]) => [ox + (a - mnx) * sc, oy + (mxy - b) * sc]);
      const col = (v) => { const k = Math.min(pal.line.length - 1, Math.floor(kmh(v) / 20)); return pal.line[k]; };
      x.lineCap = 'round'; x.lineJoin = 'round';
      // gloed
      x.save(); x.shadowColor = pal.acc; x.shadowBlur = 28; x.strokeStyle = pal.acc; x.globalAlpha = 0.25; x.lineWidth = 10;
      x.beginPath(); XY.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b))); x.stroke(); x.restore();
      for (let i = 1; i < XY.length; i++) {
        x.beginPath(); x.moveTo(...XY[i - 1]); x.lineTo(...XY[i]);
        if (kind[i] === 'lift') { x.setLineDash([6, 10]); x.strokeStyle = pal.mut; x.lineWidth = 3; } else { x.setLineDash([]); x.strokeStyle = col(spd[i]); x.lineWidth = 6; }
        x.stroke();
      }
      x.setLineDash([]);
      // topsnelheid-punt
      const ti = st.topAt != null ? st.topAt : spd.indexOf(Math.max(...spd));
      if (XY[ti]) {
        const [tx, ty] = XY[ti];
        x.fillStyle = pal.acc; x.beginPath(); x.arc(tx, ty, 13, 0, Math.PI * 2); x.fill();
        x.strokeStyle = pal.bg1; x.lineWidth = 4; x.stroke();
        const label = Math.round(kmh(st.topSpeed)) + ' km/u';
        x.font = '800 34px "Barlow Condensed", sans-serif';
        const tw = x.measureText(label).width + 28;
        const lx = Math.min(W - pad - tw, Math.max(pad, tx - tw / 2)), ly = ty - 66;
        x.fillStyle = pal.acc; this.round(x, lx, ly, tw, 46, 23); x.fill();
        x.fillStyle = this.style === 'mono' ? '#fff' : '#0b0d10'; x.fillText(label, lx + 14, ly + 34);
      }
    }

    // grote topsnelheid
    const y0 = 930;
    x.fillStyle = pal.mut; x.font = '600 30px Inter, sans-serif'; x.fillText('TOPSNELHEID', pad, y0);
    x.fillStyle = pal.fg; x.font = '800 170px "Barlow Condensed", sans-serif';
    const big = String(Math.round(kmh(st.topSpeed)));
    x.fillText(big, pad - 6, y0 + 150);
    const bw = x.measureText(big).width;
    x.fillStyle = pal.acc; x.font = '700 48px "Barlow Condensed", sans-serif'; x.fillText('KM/U', pad + bw + 10, y0 + 150);

    // raster met cijfers
    const cells = [['SKI-KM', fmtKm(st.skiDist)], ['RUNS', String(st.runs)], ['LIFTEN', String(st.lifts)], ['HOOGTEMETERS', fmtNum(st.vertical)]];
    const cw = (W - pad * 2) / 4;
    cells.forEach(([k, v], i) => {
      const cx = pad + i * cw;
      x.fillStyle = pal.fg; x.font = '800 74px "Barlow Condensed", sans-serif'; x.fillText(v, cx, y0 + 270);
      x.fillStyle = pal.mut; x.font = '600 24px Inter, sans-serif'; x.fillText(k, cx, y0 + 306);
    });
    x.fillStyle = pal.mut; x.font = '500 24px Inter, sans-serif'; x.textAlign = 'right';
    x.fillText('getrackt met Piste', W - pad, H - 40);
    x.textAlign = 'left';
  },

  round(x, a, b, w, h, r) {
    x.beginPath(); x.moveTo(a + r, b); x.arcTo(a + w, b, a + w, b + h, r); x.arcTo(a + w, b + h, a, b + h, r);
    x.arcTo(a, b + h, a, b, r); x.arcTo(a, b, a + w, b, r); x.closePath();
  },

  async share() {
    const c = $('shareCanvas');
    const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
    const name = `piste-${new Date(this.o.meta.start).toISOString().slice(0, 10)}.png`;
    const file = new File([blob], name, { type: 'image/png' });
    const st = this.o.meta.stats;
    const text = `${fmtKm(st.skiDist)} km, ${st.runs} runs en topsnelheid ${Math.round(kmh(st.topSpeed))} km/u${this.o.meta.area ? ' in ' + this.o.meta.area : ''} ⛷️`;
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], text }); return; }
    } catch (e) { if (e.name === 'AbortError') return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast('Afbeelding opgeslagen');
  },
};
