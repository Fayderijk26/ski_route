/* Skitrack-analyse: ruwe GPS-punten -> afdalingen, liftritten en statistieken.
   Puur rekenwerk (geen DOM), zodat het ook in Node getest kan worden.
   Punt = [tijd(ms), lat, lng, hoogte|null, nauwkeurigheid(m), snelheid(m/s)|null] */
/* global haversine, DIFF */

const T_ = { t: 0, lat: 1, lng: 2, alt: 3, acc: 4, spd: 5 };

// ---------- ruimtelijke index van piste- en liftsegmenten ----------
function wayIndex(g) {
  if (!g) return null;
  if (g._wayIndex) return g._wayIndex;
  const CELL = 0.001;
  const grid = new Map();
  const add = (k, v) => { let a = grid.get(k); if (!a) grid.set(k, a = []); a.push(v); };
  const cum = []; // per way: cumulatieve lengte per knoop
  g.ways.forEach((w, wi) => {
    const c = [0];
    for (let k = 0; k < w.nodes.length - 1; k++) {
      const a = w.nodes[k], b = w.nodes[k + 1];
      const d = haversine(g.lat[a], g.lng[a], g.lat[b], g.lng[b]);
      c.push(c[k] + d);
      const steps = Math.max(1, Math.ceil(d / 40));
      const seen = new Set();
      for (let s = 0; s <= steps; s++) {
        const la = g.lat[a] + (g.lat[b] - g.lat[a]) * s / steps, ln = g.lng[a] + (g.lng[b] - g.lng[a]) * s / steps;
        const key = Math.floor(la / CELL) + ',' + Math.floor(ln / CELL);
        if (!seen.has(key)) { seen.add(key); add(key, [wi, k]); }
      }
    }
    cum.push(c);
  });
  g._wayIndex = { grid, CELL, cum };
  return g._wayIndex;
}

// dichtstbijzijnde piste en lift bij een punt -> { lift: {wi, d, frac}, piste: {wi, d} }
function matchPoint(g, idx, lat, lng, maxD = 40) {
  const cy = Math.floor(lat / idx.CELL), cx = Math.floor(lng / idx.CELL);
  const cosL = Math.cos(lat * Math.PI / 180);
  let lift = null, piste = null;
  const seen = new Set();
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const arr = idx.grid.get((cy + dy) + ',' + (cx + dx));
    if (!arr) continue;
    for (const [wi, k] of arr) {
      const key = wi * 100000 + k;
      if (seen.has(key)) continue;
      seen.add(key);
      const w = g.ways[wi], a = w.nodes[k], b = w.nodes[k + 1];
      // projectie in een lokaal plat vlak (meters)
      const ax = (g.lng[a] - lng) * cosL * 111320, ay = (g.lat[a] - lat) * 110540;
      const bx = (g.lng[b] - lng) * cosL * 111320, by = (g.lat[b] - lat) * 110540;
      const vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy;
      let u = L2 ? -(ax * vx + ay * vy) / L2 : 0;
      u = Math.max(0, Math.min(1, u));
      const px = ax + u * vx, py = ay + u * vy;
      const d = Math.sqrt(px * px + py * py);
      if (d > maxD) continue;
      if (w.kind === 'lift') {
        if (!lift || d < lift.d) {
          const c = idx.cum[wi];
          lift = { wi, d, frac: (c[k] + u * (c[k + 1] - c[k])) / (c[c.length - 1] || 1) };
        }
      } else if (!piste || d < piste.d) piste = { wi, d };
    }
  }
  return { lift, piste };
}

function median(arr) {
  const s = arr.filter((x) => x != null && !isNaN(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  return s.length % 2 ? s[(s.length - 1) >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
}

// ---------- opschonen ----------
function cleanPoints(raw) {
  const out = [];
  for (const p of raw) {
    if (!p || p[T_.acc] > 65) continue;
    const prev = out[out.length - 1];
    if (prev) {
      const dt = (p[T_.t] - prev[T_.t]) / 1000;
      if (dt <= 0.2) continue;
      const d = haversine(prev[T_.lat], prev[T_.lng], p[T_.lat], p[T_.lng]);
      if (d / dt > 42 && dt < 60) continue; // > 150 km/h: GPS-sprong
    }
    out.push(p);
  }
  return out;
}

// ---------- hoofdanalyse ----------
function analyzeTrack(raw, g) {
  const P = cleanPoints(raw);
  const n = P.length;
  const res = {
    points: P, kind: [], spd: [], alt: [], runs: [], lifts: [],
    stats: { skiDist: 0, vertical: 0, topSpeed: 0, avgSpeed: 0, runs: 0, lifts: 0, liftDist: 0, liftVert: 0,
      skiTime: 0, liftTime: 0, duration: 0, maxAlt: null, minAlt: null, longestRun: 0, totalDist: 0 },
  };
  if (n < 2) return res;

  // snelheid per punt: GPS-snelheid of berekend, daarna mediaan van 5 tegen uitschieters
  const d = new Float64Array(n), dt = new Float64Array(n), rawSpd = new Array(n);
  for (let i = 0; i < n; i++) {
    if (i) {
      d[i] = haversine(P[i - 1][1], P[i - 1][2], P[i][1], P[i][2]);
      dt[i] = (P[i][0] - P[i - 1][0]) / 1000;
    }
    const calc = i && dt[i] > 0 ? d[i] / dt[i] : 0;
    const gs = P[i][T_.spd];
    // GPS-snelheid alleen vertrouwen als hij ongeveer klopt met de afgelegde afstand
    rawSpd[i] = gs != null && gs >= 0 && (dt[i] > 8 || Math.abs(gs - calc) < Math.max(4, calc * 0.6)) ? gs : calc;
  }
  const spd = new Array(n);
  for (let i = 0; i < n; i++) spd[i] = Math.min(median(rawSpd.slice(Math.max(0, i - 2), i + 3)) || 0, 42);
  res.spd = spd;

  // hoogte: gaten opvullen en gladstrijken (venster ±12 s)
  const altRaw = P.map((p) => (p[T_.alt] == null || isNaN(p[T_.alt]) ? null : p[T_.alt]));
  const hasAlt = altRaw.filter((a) => a != null).length > n * 0.3;
  const alt = new Array(n).fill(null);
  if (hasAlt) {
    let last = altRaw.find((a) => a != null);
    const filled = altRaw.map((a) => (a == null ? last : (last = a)));
    let lo = 0, hi = 0, sum = 0;
    for (let i = 0; i < n; i++) {
      const t = P[i][0];
      while (hi < n && P[hi][0] <= t + 12000) { sum += filled[hi]; hi++; }
      while (P[lo][0] < t - 12000) { sum -= filled[lo]; lo++; }
      alt[i] = sum / (hi - lo);
    }
  }
  res.alt = alt;

  // ---- liftritten via OSM-liftlijnen ----
  const kind = new Array(n).fill('idle');
  const idx = wayIndex(g);
  const match = idx ? P.map((p) => matchPoint(g, idx, p[1], p[2], 40)) : P.map(() => ({ lift: null, piste: null }));
  const liftRides = [];
  if (idx) {
    let i = 0;
    while (i < n) {
      const m = match[i].lift;
      if (!m) { i++; continue; }
      const wi = m.wi;
      let j = i, lastHit = i, gapT = 0;
      while (j + 1 < n) {
        const mm = match[j + 1].lift;
        if (mm && mm.wi === wi) { j++; lastHit = j; gapT = 0; continue; }
        gapT += dt[j + 1];
        if (gapT > 25) break;
        j++;
      }
      j = lastHit;
      // voortgang langs de lift (van dal- naar bergstation)
      const fr = [];
      for (let k = i; k <= j; k++) if (match[k].lift && match[k].lift.wi === wi) fr.push(match[k].lift.frac);
      const f0 = median(fr.slice(0, 3)), f1 = median(fr.slice(-3));
      const dur = (P[j][0] - P[i][0]) / 1000;
      const w = g.ways[wi];
      const progress = f1 - f0;
      const altGain = hasAlt ? alt[j] - alt[i] : null;
      const avg = dur > 0 ? (progress * w.len) / dur : 0;
      const ok = progress >= 0.35 && dur >= 30 && avg > 0.4 && avg < 13 && (altGain == null || altGain > -5 || w.len < 150);
      if (ok) {
        // naar achteren/voren uitbreiden zolang we bij het station stilstaan of nog op de lijn zitten
        liftRides.push({ i, j, wi, progress });
        i = j + 1;
      } else i++;
    }
  }

  // ---- liftritten zonder OSM-lijn: lang gestaag stijgen ----
  if (hasAlt) {
    const covered = (k) => liftRides.some((r) => k >= r.i && k <= r.j);
    let i = 0;
    while (i < n) {
      if (covered(i)) { i++; continue; }
      // zoek venster van >= 90 s met >= 0.25 m/s stijgen
      let j = i;
      while (j + 1 < n && !covered(j + 1) && P[j + 1][0] - P[i][0] < 90000) j++;
      const dur = (P[j][0] - P[i][0]) / 1000;
      if (dur < 80) { i = j + 1; continue; }
      const rate = (alt[j] - alt[i]) / dur;
      if (rate < 0.25) { i++; continue; }
      // uitbreiden zolang het blijft stijgen
      let k = j;
      while (k + 1 < n && !covered(k + 1)) {
        const back = Math.max(i, k - 30);
        const r2 = (alt[k + 1] - alt[back]) / Math.max(1, (P[k + 1][0] - P[back][0]) / 1000);
        if (r2 < 0.12) break;
        k++;
      }
      liftRides.push({ i, j: k, wi: -1, progress: 1 });
      i = k + 1;
    }
    liftRides.sort((a, b) => a.i - b.i);
  }

  for (const r of liftRides) for (let k = r.i; k <= r.j; k++) kind[k] = 'lift';
  for (let i = 0; i < n; i++) if (kind[i] !== 'lift') kind[i] = spd[i] >= 1.6 ? 'ski' : 'idle';
  res.kind = kind;

  // ---- liften ----
  for (const r of liftRides) {
    const w = r.wi >= 0 ? g.ways[r.wi] : null;
    let dist = 0;
    for (let k = r.i + 1; k <= r.j; k++) dist += d[k];
    res.lifts.push({
      i: r.i, j: r.j, wi: r.wi, start: P[r.i][0], end: P[r.j][0],
      name: w ? ((r0, n0) => (!r0 ? n0 : (!n0 || n0.toLowerCase() === r0.toLowerCase()) ? (n0 || r0) : r0 + ' ' + n0))((w.ref || '').trim(), (w.name || '').trim()) : '', type: w ? w.liftType : null,
      dist: w ? w.len * Math.min(1, r.progress) : dist,
      vert: hasAlt ? Math.max(0, alt[r.j] - alt[r.i]) : null,
    });
  }

  // ---- afdalingen: alles tussen liften, gesplitst bij lange pauzes ----
  const blocks = [];
  let s = 0;
  for (const r of liftRides) { blocks.push([s, r.i - 1]); s = r.j + 1; }
  blocks.push([s, n - 1]);
  const runBlocks = [];
  for (const [a, b] of blocks) {
    if (b - a < 2) continue;
    let st = a, idleStart = null;
    for (let k = a; k <= b; k++) {
      if (kind[k] === 'idle') {
        if (idleStart === null) idleStart = k;
        if ((P[k][0] - P[idleStart][0]) > 240000 && idleStart > st) { runBlocks.push([st, idleStart]); st = k; }
      } else {
        if (idleStart !== null && (P[k][0] - P[idleStart][0]) > 240000) st = Math.max(st, k - 1);
        idleStart = null;
      }
    }
    runBlocks.push([st, b]);
  }
  for (let [a, b] of runBlocks) {
    while (a < b && kind[a] !== 'ski') a++;
    while (b > a && kind[b] !== 'ski') b--;
    if (b - a < 3) continue;
    let dist = 0, mt = 0, drop = 0, top = 0, topAt = a;
    const per = new Map();
    for (let k = a + 1; k <= b; k++) {
      if (kind[k] === 'ski') { dist += d[k]; mt += Math.min(dt[k], 30); }
      if (spd[k] > top && kind[k] === 'ski') { top = spd[k]; topAt = k; }
      if (hasAlt && alt[k] < alt[k - 1]) drop += alt[k - 1] - alt[k];
      const pm = match[k].piste;
      if (pm && pm.d < 35) {
        const w = g.ways[pm.wi];
        const key = (w.name || w.ref) ? 'n:' + w.ref + '|' + w.name : 'w:' + pm.wi;
        const e = per.get(key) || { w, dist: 0 };
        e.dist += d[k];
        per.set(key, e);
      }
    }
    if (dist < 150 || (hasAlt && drop < 20 && dist < 600)) continue;
    const named = [...per.values()].filter((e) => e.w.name || e.w.ref).sort((x, y) => y.dist - x.dist);
    const nm = (w) => { const r = (w.ref || '').trim(), x = (w.name || '').trim(); return !r ? x : (!x || x.toLowerCase() === r.toLowerCase() || x.toLowerCase().startsWith(r.toLowerCase() + ' ')) ? (x || r) : r + ' ' + x; };
    const pistes = [];
    for (const e of named.filter((q) => q.dist >= Math.min(250, dist * 0.15))) {
      const name = nm(e.w);
      if (!pistes.some((q) => q.name === name)) pistes.push({ name, diff: e.w.diff, first: 1e18 });
    }
    // in volgorde van rijden
    for (let k = a; k <= b; k++) {
      const pm = match[k].piste;
      if (!pm || pm.d >= 35) continue;
      const q = pistes.find((x) => x.name === nm(g.ways[pm.wi]));
      if (q && q.first === 1e18) q.first = k;
    }
    pistes.sort((x, y) => x.first - y.first);
    pistes.splice(3);
    pistes.forEach((q) => delete q.first);
    const diffLen = {};
    for (const e of per.values()) diffLen[e.w.diff] = (diffLen[e.w.diff] || 0) + e.dist;
    const diff = Object.keys(diffLen).sort((x, y) => diffLen[y] - diffLen[x])[0] || null;
    res.runs.push({
      i: a, j: b, start: P[a][0], end: P[b][0], dist, time: mt,
      vert: hasAlt ? drop : null, top, topAt, avg: mt ? dist / mt : 0, pistes, diff,
      startAlt: hasAlt ? alt[a] : null, endAlt: hasAlt ? alt[b] : null,
    });
  }

  // ---- totalen ----
  const st = res.stats;
  for (const r of res.runs) {
    st.skiDist += r.dist; st.skiTime += r.time; if (r.vert) st.vertical += r.vert;
    if (r.top > st.topSpeed) { st.topSpeed = r.top; st.topAt = r.topAt; }
    st.longestRun = Math.max(st.longestRun, r.dist);
  }
  for (const l of res.lifts) { st.liftDist += l.dist; st.liftTime += (l.end - l.start) / 1000; if (l.vert) st.liftVert += l.vert; }
  for (let k = 1; k < n; k++) st.totalDist += d[k];
  st.runs = res.runs.length;
  st.lifts = res.lifts.length;
  st.avgSpeed = st.skiTime ? st.skiDist / st.skiTime : 0;
  st.duration = (P[n - 1][0] - P[0][0]) / 1000;
  if (hasAlt) { st.maxAlt = Math.max(...alt); st.minAlt = Math.min(...alt); }
  return res;
}

// wat doe je nu? (voor het live-scherm)
function liveState(points, g, analysis) {
  const n = points.length;
  if (!n) return { kind: 'wait' };
  const p = points[n - 1];
  if (Date.now() - p[0] > 30000) return { kind: 'lost' };
  const idx = wayIndex(g);
  const m = idx ? matchPoint(g, idx, p[1], p[2], 30) : { lift: null, piste: null };
  // in de lift? recente punten op dezelfde liftlijn met toenemende voortgang
  if (m.lift) {
    const fr = [];
    for (let k = Math.max(0, n - 25); k < n; k++) {
      const mm = matchPoint(g, idx, points[k][1], points[k][2], 35).lift;
      if (mm && mm.wi === m.lift.wi) fr.push(mm.frac);
    }
    if (fr.length >= 8 && fr[fr.length - 1] - fr[0] > 0.02) {
      const w = g.ways[m.lift.wi];
      return { kind: 'lift', way: w, frac: m.lift.frac, left: (1 - m.lift.frac) * w.len };
    }
  }
  const last = analysis && analysis.kind.length ? analysis.kind[analysis.kind.length - 1] : null;
  if (last === 'lift') return { kind: 'lift', way: null };
  const v = analysis && analysis.spd.length ? analysis.spd[analysis.spd.length - 1] : (p[5] || 0);
  if (v >= 1.6) return { kind: 'ski', way: m.piste ? g.ways[m.piste.wi] : null };
  return { kind: 'idle' };
}

if (typeof module !== 'undefined') module.exports = { analyzeTrack, liveState, cleanPoints, wayIndex, matchPoint };
