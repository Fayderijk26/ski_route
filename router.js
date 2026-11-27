// Kernlogica: OSM-data omzetten naar een routeerbaar netwerk van pistes + liften,
// en de snelste/makkelijkste route berekenen (Dijkstra). Geen DOM-code hier.

const DIFF = {
  novice:       { label: 'Oefenpiste',  color: '#2e9e44', speed: 3.5, easyMul: 1 },
  easy:         { label: 'Blauw',       color: '#1f6fe0', speed: 5.0, easyMul: 1 },
  intermediate: { label: 'Rood',        color: '#d62828', speed: 6.0, easyMul: 1.8 },
  advanced:     { label: 'Zwart',       color: '#1a1a1a', speed: 5.5, easyMul: 4 },
  expert:       { label: 'Expert',      color: '#1a1a1a', speed: 4.5, easyMul: 7, dash: '7 5' },
  freeride:     { label: 'Freeride',    color: '#f08c00', speed: 4.0, easyMul: 7, dash: '2 6' },
  unknown:      { label: 'Onbekend',    color: '#8a8a8a', speed: 5.0, easyMul: 1.6 },
};

// speed in m/s (horizontaal), drag = sleeplift
const LIFT = {
  cable_car:    { label: 'Kabelbaan',      speed: 9 },
  gondola:      { label: 'Gondel',         speed: 5 },
  mixed_lift:   { label: 'Combi-lift',     speed: 5 },
  chair_lift:   { label: 'Stoeltjeslift',  speed: 3.5 },
  drag_lift:    { label: 'Sleeplift',      speed: 3, drag: true },
  't-bar':      { label: 'T-beugel',       speed: 3, drag: true },
  'j-bar':      { label: 'Ankerlift',      speed: 3, drag: true },
  platter:      { label: 'Schotellift',    speed: 3, drag: true },
  rope_tow:     { label: 'Touwlift',       speed: 2, drag: true },
  magic_carpet: { label: 'Lopende band',   speed: 0.8, drag: true },
};

const LIFT_WAIT = 120;   // s gemiddelde wachttijd bij instappen
const WALK_SPEED = 0.8;  // m/s (lopen/schaatsen met ski's)
const SNAP_RADIUS = 120; // m: piste-uiteinden koppelen aan liften/pistes in de buurt (bijv. door het dal naar de lift)
const SNAP_EASY = 40;     // m: tot hier telt lopen normaal, daarboven zwaarder

function overpassQuery(s, w, n, e) {
  const bb = `${s},${w},${n},${e}`;
  const lifts = Object.keys(LIFT).join('|');
  return `[out:json][timeout:90];
(
  way["piste:type"="downhill"](${bb});
  way["aerialway"~"^(${lifts})$"](${bb});
)->.w;
rel["piste:type"="downhill"](${bb})->.r;
way(r.r)->.rw;
(.w; .rw;);
out body geom;
.r out body;`;
}

function haversine(lat1, lng1, lat2, lng2) {
  const R = 6371000, toR = Math.PI / 180;
  const dLat = (lat2 - lat1) * toR, dLng = (lng2 - lng1) * toR;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toR) * Math.cos(lat2 * toR) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function normDiff(v) {
  if (!v) return 'unknown';
  v = String(v).toLowerCase().split(';')[0].trim();
  if (v === 'extreme') return 'expert';
  return DIFF[v] ? v : 'unknown';
}

function parseDuration(v) { // -> seconden of null
  if (!v) return null;
  v = String(v).trim();
  let m;
  if ((m = v.match(/^(\d+):(\d{1,2})$/))) return +m[1] * 60 + +m[2];
  if ((m = v.match(/^PT(?:(\d+)M)?(?:(\d+)S)?$/i))) return (+(m[1] || 0)) * 60 + (+(m[2] || 0));
  if ((m = v.match(/^(\d+(?:\.\d+)?)$/))) return parseFloat(m[1]) * 60;
  return null;
}

const REL_KEYS = ['name', 'ref', 'piste:name', 'piste:ref', 'piste:difficulty', 'piste:type', 'piste:grooming'];

function buildGraph(elements) {
  // Relatie-tags doorgeven aan ways die zelf geen naam/moeilijkheid hebben
  const relTags = new Map();
  for (const el of elements) {
    if (el.type !== 'relation' || !el.members) continue;
    for (const m of el.members) if (m.type === 'way' && !relTags.has(m.ref)) relTags.set(m.ref, el.tags || {});
  }

  const nodeIdx = new Map();
  const lat = [], lng = [], adj = [], nodeWays = [];
  const ways = [];
  const seen = new Set();

  const getNode = (id, p) => {
    let i = nodeIdx.get(id);
    if (i === undefined) {
      i = lat.length; nodeIdx.set(id, i);
      lat.push(p.lat); lng.push(p.lon); adj.push([]); nodeWays.push([]);
    }
    return i;
  };

  for (const el of elements) {
    if (el.type !== 'way' || !el.geometry || !el.nodes || seen.has(el.id)) continue;
    if (el.geometry.length !== el.nodes.length || el.geometry.some(g => !g)) continue;
    seen.add(el.id);

    const rt = relTags.get(el.id) || {};
    const t = {};
    for (const k of REL_KEYS) if (rt[k] !== undefined) t[k] = rt[k];
    Object.assign(t, el.tags || {});

    let kind;
    if (t.aerialway && LIFT[t.aerialway]) kind = 'lift';
    else if (t['piste:type'] === 'downhill' && t.area !== 'yes') kind = 'piste';
    else continue;

    const nodes = el.nodes.map((id, k) => getNode(id, el.geometry[k]));
    const segD = [];
    let len = 0;
    for (let k = 0; k < nodes.length - 1; k++) {
      const d = haversine(lat[nodes[k]], lng[nodes[k]], lat[nodes[k + 1]], lng[nodes[k + 1]]);
      segD.push(d); len += d;
    }
    if (len < 1) continue;

    const wi = ways.length;
    const way = {
      id: el.id, kind, tags: t, nodes, len,
      name: t['piste:name'] || t.name || '',
      ref: t['piste:ref'] || t.ref || '',
    };
    let totalTime;
    if (kind === 'piste') {
      way.diff = normDiff(t['piste:difficulty']);
      if (t['piste:grooming'] === 'backcountry' && way.diff === 'unknown') way.diff = 'freeride';
      totalTime = len / DIFF[way.diff].speed;
    } else {
      way.liftType = t.aerialway;
      let sp = LIFT[t.aerialway].speed;
      if (t.aerialway === 'chair_lift') {
        if (t['aerialway:detachable'] === 'yes') sp = 5;
        else if (t['aerialway:detachable'] === 'no') sp = 2.3;
      }
      totalTime = parseDuration(t['aerialway:duration']) || len / sp;
    }
    way.time = totalTime;
    ways.push(way);

    const twoWay = kind === 'piste' && (t['piste:oneway'] === 'no' || t.oneway === 'no');
    for (let k = 0; k < nodes.length - 1; k++) {
      const a = nodes[k], b = nodes[k + 1];
      let c = totalTime * (segD[k] / len);
      if (kind === 'lift' && k === 0) c += LIFT_WAIT;
      adj[a].push({ to: b, w: wi, d: segD[k], c });
      if (twoWay) adj[b].push({ to: a, w: wi, d: segD[k], c: totalTime * (segD[k] / len) });
    }
    for (const n of nodes) if (!nodeWays[n].includes(wi)) nodeWays[n].push(wi);
  }

  // Ruimtelijk raster voor dichtbij-zoeken
  const CELL = 0.0012; // ~130 m: groter dan SNAP_RADIUS
  const grid = new Map();
  const key = (la, ln) => Math.floor(la / CELL) + ',' + Math.floor(ln / CELL);
  for (let i = 0; i < lat.length; i++) {
    const k = key(lat[i], lng[i]);
    let arr = grid.get(k); if (!arr) grid.set(k, arr = []);
    arr.push(i);
  }
  const near = (la, ln, cb) => {
    const cy = Math.floor(la / CELL), cx = Math.floor(ln / CELL);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const arr = grid.get((cy + dy) + ',' + (cx + dx));
      if (arr) for (const i of arr) cb(i);
    }
  };

  // Loop-verbindingen: uiteinden van pistes/liften koppelen aan andere pistes/liften vlakbij
  const added = new Set();
  let walkEdges = 0;
  ways.forEach((way, wi) => {
    for (const e of [way.nodes[0], way.nodes[way.nodes.length - 1]]) {
      const best = new Map();
      near(lat[e], lng[e], n => {
        if (n === e) return;
        const d = haversine(lat[e], lng[e], lat[n], lng[n]);
        if (d > SNAP_RADIUS) return;
        for (const ow of nodeWays[n]) {
          if (ow === wi || nodeWays[e].includes(ow)) continue;
          const b = best.get(ow);
          if (!b || d < b.d) best.set(ow, { n, d });
        }
      });
      for (const { n, d } of best.values()) {
        const k = e < n ? e + ':' + n : n + ':' + e;
        if (added.has(k)) continue;
        added.add(k);
        const c = 10 + (d / WALK_SPEED) * (d > SNAP_EASY ? 2 : 1);
        adj[e].push({ to: n, w: -1, d, c });
        adj[n].push({ to: e, w: -1, d, c });
        walkEdges++;
      }
    }
  });

  return { ways, lat, lng, adj, nodeWays, grid, near, CELL, walkEdges };
}

// opts: { diffs: Set, noDrag: bool, mode: 'fast'|'easy' }
function allowedWays(g, opts) {
  return g.ways.map(w => w.kind === 'piste'
    ? opts.diffs.has(w.diff)
    : !(opts.noDrag && LIFT[w.liftType].drag));
}

function nearestNode(g, la, ln, allowed, needOut) {
  let best = -1, bestD = Infinity;
  for (let i = 0; i < g.lat.length; i++) {
    // alleen punten op een toegestane piste, of het begin/eind van een lift (niet halverwege uitstappen)
    if (!g.nodeWays[i].some(w => allowed[w] && (g.ways[w].kind === 'piste' ||
        g.ways[w].nodes[0] === i || g.ways[w].nodes[g.ways[w].nodes.length - 1] === i))) continue;
    if (needOut === true && !g.adj[i].some(e => e.w >= 0 && allowed[e.w])) continue;
    const d = haversine(la, ln, g.lat[i], g.lng[i]);
    if (d < bestD) { bestD = d; best = i; }
  }
  return { node: best, dist: bestD };
}

function dijkstra(g, s, t, allowed, mode) {
  const N = g.lat.length;
  const dist = new Float64Array(N).fill(Infinity);
  const prev = new Array(N);
  dist[s] = 0;
  const heap = [[0, s]];
  const push = (x) => {
    heap.push(x); let i = heap.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last; let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1; let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]]; i = m;
      }
    }
    return top;
  };
  while (heap.length) {
    const [d, u] = pop();
    if (d > dist[u]) continue;
    if (u === t) break;
    for (const e of g.adj[u]) {
      if (e.w >= 0 && !allowed[e.w]) continue;
      let c = e.c;
      if (mode === 'easy' && e.w >= 0 && g.ways[e.w].kind === 'piste') c *= DIFF[g.ways[e.w].diff].easyMul;
      const nd = d + c;
      if (nd < dist[e.to]) { dist[e.to] = nd; prev[e.to] = { from: u, e }; push([nd, e.to]); }
    }
  }
  if (dist[t] === Infinity) return null;
  const path = [];
  for (let v = t; v !== s; v = prev[v].from) path.push({ from: prev[v].from, to: v, e: prev[v].e });
  path.reverse();
  return path;
}

// Pad -> stappen (aaneengesloten stukken per piste/lift, zelfde piste samengevoegd)
function stepKey(g, w) {
  if (w < 0) return 'walk';
  const way = g.ways[w];
  if (way.kind === 'lift') return 'l' + w;
  if (!way.name && !way.ref) return 'p' + w;
  return 'p:' + way.name + '|' + way.ref + '|' + way.diff;
}

function toSteps(g, path) {
  const steps = [];
  for (const p of path) {
    const w = p.e.w, k = stepKey(g, w);
    let last = steps[steps.length - 1];
    if (!last || last.key !== k) {
      last = { key: k, w, kind: w < 0 ? 'walk' : g.ways[w].kind, way: w < 0 ? null : g.ways[w], dist: 0, time: 0, nodes: [p.from] };
      steps.push(last);
    }
    last.dist += p.e.d;
    last.time += p.e.c;
    last.nodes.push(p.to);
  }
  // korte naamloze verbindingsstukjes en mini-loopstukjes opnemen in de vorige stap
  const out = [];
  for (const s of steps) {
    const prev = out[out.length - 1];
    const tinyWalk = s.kind === 'walk' && s.dist < 15;
    const tinyLink = s.kind === 'piste' && !s.way.name && !s.way.ref && s.dist < 80;
    if (prev && prev.kind === 'piste' && (tinyWalk || tinyLink)) {
      prev.dist += s.dist; prev.time += s.time; prev.nodes.push(...s.nodes.slice(1));
    } else out.push(s);
  }
  return out;
}

if (typeof module !== 'undefined') {
  module.exports = { DIFF, LIFT, overpassQuery, buildGraph, allowedWays, nearestNode, dijkstra, toSteps, haversine };
}
