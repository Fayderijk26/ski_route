/* global L, DIFF, LIFT, overpassQuery, buildGraph, allowedWays, nearestNode, dijkstra, toSteps */

const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

// naam, lat, lng, halve breedte in graden (lat, lng)
const PRESETS = [
  ['Frankrijk', [
    ['Val Thorens / Les 3 Vallées', 45.330, 6.590, 0.09, 0.12],
    ['Tignes – Val d\'Isère', 45.455, 6.950, 0.06, 0.09],
    ['Alpe d\'Huez', 45.100, 6.080, 0.06, 0.08],
    ['Les Deux Alpes', 45.010, 6.140, 0.05, 0.06],
    ['Chamonix', 45.950, 6.900, 0.07, 0.09],
    ['La Plagne / Les Arcs', 45.540, 6.740, 0.07, 0.10],
  ]],
  ['Oostenrijk', [
    ['Ischgl / Samnaun', 46.995, 10.300, 0.05, 0.08],
    ['St. Anton am Arlberg', 47.140, 10.200, 0.05, 0.10],
    ['Sölden', 46.950, 10.970, 0.05, 0.07],
    ['Obergurgl–Hochgurgl', 46.860, 11.040, 0.04, 0.06],
    ['Kitzbühel', 47.430, 12.380, 0.06, 0.09],
    ['Saalbach Hinterglemm Leogang', 47.380, 12.600, 0.06, 0.12],
    ['Mayrhofen (Zillertal)', 47.160, 11.860, 0.05, 0.07],
    ['Serfaus-Fiss-Ladis', 47.045, 10.580, 0.04, 0.07],
    ['Flachau / Ski amadé', 47.330, 13.400, 0.05, 0.08],
  ]],
  ['Zwitserland', [
    ['Zermatt', 45.980, 7.730, 0.06, 0.08],
    ['Verbier', 46.100, 7.250, 0.05, 0.08],
    ['Davos Klosters', 46.810, 9.850, 0.06, 0.09],
    ['Laax', 46.840, 9.230, 0.04, 0.07],
  ]],
  ['Italië', [
    ['Val Gardena / Sella Ronda', 46.540, 11.790, 0.06, 0.10],
    ['Livigno', 46.520, 10.120, 0.05, 0.08],
    ['Cervinia', 45.940, 7.660, 0.05, 0.06],
  ]],
  ['Duitsland', [
    ['Winterberg', 51.190, 8.520, 0.03, 0.05],
    ['Garmisch-Partenkirchen', 47.460, 11.040, 0.04, 0.07],
  ]],
];

const $ = (id) => document.getElementById(id);

// ---------- kaart ----------
const map = L.map('map', { zoomControl: false, preferCanvas: true }).setView([46.6, 10.4], 7);
L.control.zoom({ position: 'topright' }).addTo(map);
L.control.scale({ imperial: false, position: 'bottomright' }).addTo(map);

const topo = L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
  maxZoom: 17, maxNativeZoom: 17, attribution: '© OpenStreetMap, SRTM | © OpenTopoMap',
});
const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19, attribution: '© OpenStreetMap-bijdragers',
});
const snow = L.tileLayer('https://tiles.opensnowmap.org/pistes/{z}/{x}/{y}.png', {
  maxZoom: 18, attribution: '© OpenSnowMap',
});
topo.addTo(map);
snow.addTo(map);
L.control.layers({ 'Bergkaart': topo, 'Straatkaart': osm }, { 'Pistes (OpenSnowMap)': snow }, { position: 'topright' }).addTo(map);

const renderer = L.canvas({ tolerance: 6 });
const netLayer = L.layerGroup().addTo(map);
const routeLayer = L.layerGroup().addTo(map);
const pinLayer = L.layerGroup().addTo(map);

// ---------- state ----------
const state = {
  graph: null,
  start: null, // {lat, lng}
  end: null,
  diffs: new Set(['novice', 'easy', 'intermediate', 'unknown']),
  mode: 'fast',
  noDrag: false,
};

// ---------- UI opbouw ----------
for (const [country, list] of PRESETS) {
  const og = document.createElement('optgroup'); og.label = country;
  list.forEach((p) => {
    const o = document.createElement('option');
    o.value = JSON.stringify(p.slice(1)); o.textContent = p[0];
    og.appendChild(o);
  });
  $('preset').appendChild(og);
}

const DIFF_ORDER = ['novice', 'easy', 'intermediate', 'advanced', 'expert', 'freeride', 'unknown'];
for (const k of DIFF_ORDER) {
  const d = DIFF[k];
  const lab = document.createElement('label');
  lab.className = 'chip' + (state.diffs.has(k) ? ' on' : '');
  lab.dataset.diff = k;
  const sw = k === 'expert'
    ? `background: repeating-linear-gradient(45deg, ${d.color} 0 3px, #fff 3px 5px)`
    : `background:${d.color}`;
  lab.innerHTML = `<input type="checkbox" ${state.diffs.has(k) ? 'checked' : ''}><span class="sw" style="${sw}"></span>${d.label}`;
  lab.querySelector('input').addEventListener('change', (ev) => {
    ev.target.checked ? state.diffs.add(k) : state.diffs.delete(k);
    lab.classList.toggle('on', ev.target.checked);
    drawNetwork();
    computeRoute();
  });
  $('diffs').appendChild(lab);
}

document.querySelectorAll('.seg button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('.seg button').forEach((x) => x.classList.toggle('on', x === b));
  state.mode = b.dataset.mode;
  computeRoute();
}));
$('noDrag').addEventListener('change', (e) => { state.noDrag = e.target.checked; drawNetwork(); computeRoute(); });

function setStatus(html, cls = '') { const s = $('status'); s.className = 'status ' + cls; s.innerHTML = html; }

// ---------- zoeken ----------
$('searchForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = $('q').value.trim();
  if (!q) return;
  const ul = $('results');
  ul.innerHTML = '<li class="muted">Zoeken…</li>';
  try {
    const r = await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&accept-language=nl&q=' + encodeURIComponent(q));
    const res = await r.json();
    ul.innerHTML = '';
    if (!res.length) { ul.innerHTML = '<li class="muted">Niets gevonden</li>'; return; }
    for (const it of res) {
      const li = document.createElement('li');
      const [first, ...rest] = it.display_name.split(', ');
      li.innerHTML = `${esc(first)}<small>${esc(rest.join(', '))}</small>`;
      li.addEventListener('click', () => {
        ul.innerHTML = '';
        goToArea(+it.lat, +it.lon, 0.08, 0.12);
      });
      ul.appendChild(li);
    }
  } catch (err) {
    ul.innerHTML = '<li class="muted">Zoeken mislukt – controleer je internetverbinding</li>';
  }
});

$('preset').addEventListener('change', (e) => {
  if (!e.target.value) return;
  const [la, ln, dla, dln] = JSON.parse(e.target.value);
  goToArea(la, ln, dla, dln);
});

$('loadView').addEventListener('click', () => {
  const b = map.getBounds();
  if (b.getNorth() - b.getSouth() > 0.3 || b.getEast() - b.getWest() > 0.45) {
    setStatus('Zoom eerst verder in op één skigebied.', 'err');
    return;
  }
  loadArea(b.getSouth(), b.getWest(), b.getNorth(), b.getEast());
});

function goToArea(la, ln, dla, dln) {
  sheet(false);
  const bounds = L.latLngBounds([la - dla, ln - dln], [la + dla, ln + dln]);
  map.fitBounds(bounds);
  loadArea(bounds.getSouth(), bounds.getWest(), bounds.getNorth(), bounds.getEast());
}

// ---------- data laden ----------
// Alles wat geladen is wordt samengevoegd, zodat je een heel skigebied stukje voor stukje kunt laden.
const elements = new Map();   // 'way/123' -> OSM element
const loaded = [];            // L.LatLngBounds van geladen gebieden
let queue = Promise.resolve();
let busy = 0;

function isCovered(ll) { return loaded.some((b) => b.contains(ll)); }
function viewCovered() {
  const b = map.getBounds();
  return [b.getNorthWest(), b.getNorthEast(), b.getSouthWest(), b.getSouthEast(), b.getCenter()].every(isCovered);
}

function loadArea(s, w, n, e) {
  busy++;
  queue = queue.then(() => doLoad(s, w, n, e)).catch(() => {}).finally(() => { busy--; if (!busy) computeRoute(); });
  return queue;
}

async function doLoad(s, w, n, e) {
  const bounds = L.latLngBounds([s, w], [n, e]);
  if (loaded.some((b) => b.contains(bounds))) return;
  setStatus('<span class="spin"></span>Pistes en liften ophalen… (kan 10–30 sec duren)');
  const body = 'data=' + encodeURIComponent(overpassQuery(s.toFixed(4), w.toFixed(4), n.toFixed(4), e.toFixed(4)));
  let json = null, lastErr;
  for (const url of OVERPASS) {
    try {
      const r = await fetch(url, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      json = await r.json();
      break;
    } catch (err) {
      lastErr = err;
      setStatus('<span class="spin"></span>Server druk, andere server proberen…');
    }
  }
  if (!json) { setStatus('Kon de pistes niet laden (' + esc(lastErr && lastErr.message) + '). Probeer het zo nog eens.', 'err'); return; }

  for (const el of json.elements) elements.set(el.type + '/' + el.id, el);
  loaded.push(bounds);
  const g = buildGraph([...elements.values()]);
  const nP = g.ways.filter((x) => x.kind === 'piste').length;
  const nL = g.ways.length - nP;
  if (!g.ways.length) { setStatus('Geen pistes gevonden in dit gebied.', 'err'); return; }
  state.graph = g;
  setStatus(`${nP} pistes en ${nL} liften geladen. Klik op de kaart voor start (A) en bestemming (B). Scroll je verder, dan laad ik automatisch bij. <a href="#" id="forget">Vergeten</a>`);
  saveData();
  map.removeLayer(snow); // eigen pistes tekenen i.p.v. de tegel-overlay
  drawNetwork();
}

// automatisch bijladen als je naar een stuk kaart scrolt dat nog niet geladen is
let moveTimer;
map.on('moveend', () => {
  clearTimeout(moveTimer);
  moveTimer = setTimeout(() => {
    if (!state.graph || map.getZoom() < 12 || viewCovered()) return;
    const b = map.getBounds().pad(0.3);
    const c = b.getCenter();
    const dla = Math.min((b.getNorth() - b.getSouth()) / 2, 0.12), dln = Math.min((b.getEast() - b.getWest()) / 2, 0.18);
    loadArea(c.lat - dla, c.lng - dln, c.lat + dla, c.lng + dln);
  }, 700);
});

function wayLabel(w) {
  if (w.kind === 'lift') return `${LIFT[w.liftType].label}${w.name || w.ref ? ' ' + [w.ref, w.name].filter(Boolean).join(' – ') : ''}`;
  const nm = [w.ref, w.name].filter(Boolean).join(' ');
  return `${nm || 'Naamloze piste'} (${DIFF[w.diff].label.toLowerCase()})`;
}

function drawNetwork() {
  netLayer.clearLayers();
  const g = state.graph;
  if (!g) return;
  const allowed = allowedWays(g, state);
  g.ways.forEach((w, i) => {
    const ll = w.nodes.map((n) => [g.lat[n], g.lng[n]]);
    const on = allowed[i];
    let line;
    if (w.kind === 'piste') {
      const d = DIFF[w.diff];
      if (w.diff === 'expert' && on) L.polyline(ll, { renderer, color: '#fff', weight: 4, interactive: false }).addTo(netLayer);
      line = L.polyline(ll, { renderer, color: d.color, weight: on ? 3.5 : 2, opacity: on ? 0.9 : 0.25, dashArray: d.dash });
    } else {
      L.polyline(ll, { renderer, color: '#fff', weight: 4.5, opacity: on ? 0.9 : 0.3, interactive: false }).addTo(netLayer);
      line = L.polyline(ll, { renderer, color: '#3b4250', weight: 2, opacity: on ? 1 : 0.3, dashArray: '10 4' });
    }
    line.bindTooltip(esc(wayLabel(w)), { sticky: true, className: 'tt' }).addTo(netLayer);
  });
}

// ---------- start / eind kiezen ----------
map.on('click', (e) => {
  if (!state.graph) {
    setStatus('Kies eerst een skigebied (of laad de pistes in het huidige kaartbeeld).', 'err');
    return;
  }
  const p = { lat: e.latlng.lat, lng: e.latlng.lng };
  closeLists();
  if (!state.start || (state.start && state.end)) { state.start = p; state.end = null; }
  else state.end = p;
  if (!isCovered(e.latlng)) loadArea(p.lat - 0.05, p.lng - 0.08, p.lat + 0.05, p.lng + 0.08); // rekent daarna opnieuw
  computeRoute();
});

$('swap').addEventListener('click', () => { [state.start, state.end] = [state.end, state.start]; state.fitNext = true; computeRoute(); });
$('clear').addEventListener('click', () => { state.start = state.end = null; computeRoute(); });
$('locBtn').addEventListener('click', useMyLocation);

function pinIcon(cls, letter) {
  return L.divIcon({ className: '', html: `<div class="pin ${cls}"><span>${letter}</span></div>`, iconSize: [30, 30], iconAnchor: [15, 30] });
}

function nodeLabel(g, n, allowed) {
  const w = g.nodeWays[n].map((i) => g.ways[i]).find((x, k) => allowed[g.nodeWays[n][k]]) || g.ways[g.nodeWays[n][0]];
  return w ? wayLabel(w) : 'Punt op de kaart';
}

// punt (kaartklik of gekozen piste/lift) -> knooppunt in het netwerk
function resolvePoint(pt, allowed, isStart) {
  const g = state.graph;
  if (pt.placeKey) {
    const pl = getPlaces().find((x) => x.key === pt.placeKey);
    if (pl) return { node: pt.at === 'bottom' ? pl.bottom : pl.top, dist: 0, place: pl };
  }
  return nearestNode(g, pt.lat, pt.lng, allowed, isStart);
}

function showPt(which, pt, res, allowed) {
  const inp = $(which + 'In');
  let txt = '';
  if (pt && res && res.node >= 0) {
    txt = res.place ? placeLabel(res.place) + ' · ' + atLabel(res.place, pt.at).toLowerCase() : 'Bij ' + nodeLabel(state.graph, res.node, allowed);
  } else if (pt) txt = 'Geen piste in de buurt';
  if (document.activeElement !== inp) inp.value = txt;
  renderAt(which, pt, res && res.place);
}

function computeRoute() {
  pinLayer.clearLayers();
  routeLayer.clearLayers();
  state.route = null;
  $('sheetTxt').textContent = state.graph ? 'Kies start (A) en bestemming (B)' : 'Kies een skigebied';
  $('routeCard').hidden = true;
  const g = state.graph;
  if (!g) { showPt('start', null); showPt('end', null); return; }

  const allowed = allowedWays(g, state);
  // de zelf gekozen piste/lift altijd toestaan
  for (const pt of [state.start, state.end]) {
    const pl = pt && pt.placeKey && getPlaces().find((x) => x.key === pt.placeKey);
    if (pl) pl.ways.forEach((w) => { allowed[w] = true; });
  }
  const s = state.start ? resolvePoint(state.start, allowed, true) : null;
  const t = state.end ? resolvePoint(state.end, allowed, false) : null;
  showPt('start', state.start, s, allowed);
  showPt('end', state.end, t, allowed);
  if (s && s.node >= 0) L.marker([g.lat[s.node], g.lng[s.node]], { icon: pinIcon('a', 'A'), interactive: false }).addTo(pinLayer);
  if (t && t.node >= 0) L.marker([g.lat[t.node], g.lng[t.node]], { icon: pinIcon('b', 'B'), interactive: false }).addTo(pinLayer);
  if (!s || !t || s.node < 0 || t.node < 0) return;

  const path = s.node === t.node ? [] : dijkstra(g, s.node, t.node, allowed, state.mode);
  $('routeCard').hidden = false;
  if (!path) {
    $('summary').innerHTML = busy
      ? '<div class="warn">Nog bezig met het laden van het gebied ertussen…</div>'
      : '<div class="warn">Geen route gevonden. Mogelijk ontbreekt een stuk skigebied tussen A en B: scroll/zoom de kaart over het hele stuk ertussen (dan laad ik het bij), of zet moeilijkere pistes aan.</div>';
    $('steps').innerHTML = '';
    return;
  }
  renderRoute(g, path, s.dist > 150 || t.dist > 150);
  if (state.fitNext && routeLayer.getLayers().length) {
    state.fitNext = false;
    if (!nav.on) map.fitBounds(routeLayer.getLayers()[0].getBounds(), { padding: [40, 40] });
  }
}

// ---------- start/bestemming typen ----------
let placesCache = { g: null, list: [] };
function getPlaces() {
  if (placesCache.g !== state.graph) placesCache = { g: state.graph, list: state.graph ? buildPlaces(state.graph) : [] };
  return placesCache.list;
}
function placeLabel(p) { return [p.ref, p.name].filter(Boolean).join(' '); }
function atLabel(p, at) {
  if (p.kind === 'lift') return at === 'bottom' ? 'Bergstation' : 'Dalstation';
  return at === 'bottom' ? 'Onderaan' : 'Bovenaan';
}
function placeIcon(p) {
  if (p.kind === 'lift') return '<span class="ic lift">🚡</span>';
  const d = DIFF[p.diff];
  return `<span class="ic" style="background:${d.color}">⛷</span>`;
}
function placeSub(p) {
  const kind = p.kind === 'lift' ? LIFT[p.liftType].label : 'Piste ' + DIFF[p.diff].label.toLowerCase();
  return [kind, fmtDist(p.len), p.hint].filter(Boolean).join(' · ');
}

function renderAt(which, pt, place) {
  const box = $(which + 'At');
  if (!place) { box.hidden = true; box.innerHTML = ''; return; }
  box.hidden = false;
  box.innerHTML = '';
  for (const at of ['top', 'bottom']) {
    const b = document.createElement('button');
    b.textContent = atLabel(place, at);
    b.className = (pt.at || 'top') === at ? 'on' : '';
    b.addEventListener('click', () => { pt.at = at; state.fitNext = true; computeRoute(); });
    box.appendChild(b);
  }
}

function closeLists() { ['start', 'end'].forEach((w) => { $(w + 'List').hidden = true; }); }

function choosePlace(which, p) {
  // gekozen piste moeilijker dan je filters? alleen díe piste wordt toegestaan, de rest volgt je filters
  if (p.kind === 'piste') {
    const extra = p.diffs.filter((d) => !state.diffs.has(d)).map((d) => DIFF[d].label.toLowerCase());
    if (extra.length) setStatus(`Let op: ${esc(placeLabel(p))} is (deels) ${extra.join('/')}. Die piste neem ik mee; voor de rest volg ik je pistekeuze.`);
  }
  const node = p.top;
  state[which] = { placeKey: p.key, at: 'top', lat: state.graph.lat[node], lng: state.graph.lng[node] };
  state.fitNext = true;
  $(which + 'In').blur();
  closeLists();
  computeRoute();
  if (which === 'start' && !state.end) $('endIn').focus();
}

function useMyLocation() {
  closeLists();
  if (!navigator.geolocation) return setStatus('Locatie wordt niet ondersteund door deze browser.', 'err');
  $('startIn').blur();
  $('startIn').value = 'Locatie zoeken…';
  navigator.geolocation.getCurrentPosition((pos) => {
    state.start = { lat: pos.coords.latitude, lng: pos.coords.longitude };
    state.fitNext = true;
    computeRoute();
  }, () => { setStatus('Kon je locatie niet bepalen.', 'err'); computeRoute(); }, { enableHighAccuracy: true, timeout: 10000 });
}

function setupAC(which) {
  const inp = $(which + 'In'), list = $(which + 'List');
  let items = [], sel = 0;
  const render = () => {
    list.innerHTML = '';
    if (!state.graph) {
      list.innerHTML = '<li class="empty">Kies eerst een skigebied hierboven</li>';
      list.hidden = false; items = []; return;
    }
    const q = inp.value.trim();
    items = q ? searchPlaces(getPlaces(), q, 8).map((p) => ({ p })) : [];
    if (which === 'start' && !q) items.unshift({ me: true });
    if (!q && which === 'end') { list.hidden = true; return; }
    if (q && !items.length) { list.innerHTML = '<li class="empty">Geen piste of lift gevonden in het geladen gebied</li>'; list.hidden = false; return; }
    items.forEach((it, i) => {
      const li = document.createElement('li');
      if (i === sel) li.className = 'sel';
      li.innerHTML = it.me
        ? '<span class="ic me">◎</span><div class="lbl">Mijn locatie</div>'
        : `${placeIcon(it.p)}<div class="lbl">${esc(placeLabel(it.p))}<small>${esc(placeSub(it.p))}</small></div>`;
      li.addEventListener('pointerdown', (e) => { e.preventDefault(); pick(it); });
      list.appendChild(li);
    });
    list.hidden = false;
  };
  const pick = (it) => (it.me ? useMyLocation() : choosePlace(which, it.p));
  inp.addEventListener('focus', () => { inp.value = ''; sel = 0; render(); });
  inp.addEventListener('input', () => { sel = 0; render(); });
  inp.addEventListener('keydown', (e) => {
    if (list.hidden || !items.length) return;
    if (e.key === 'ArrowDown') { sel = Math.min(sel + 1, items.length - 1); render(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { sel = Math.max(sel - 1, 0); render(); e.preventDefault(); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(items[sel]); }
    else if (e.key === 'Escape') { inp.blur(); }
  });
  inp.addEventListener('blur', () => setTimeout(() => { list.hidden = true; computeRoute(); }, 150));
}
setupAC('start');
setupAC('end');

function fmtMin(sec) {
  const m = Math.max(1, Math.round(sec / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} u ${m % 60} min`;
}
function fmtDist(m) { return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`; }

function renderRoute(g, path, farAway) {
  // lijn tekenen: wit/geel randje + kleur per piste
  const all = path.length ? [[g.lat[path[0].from], g.lng[path[0].from]], ...path.map((p) => [g.lat[p.to], g.lng[p.to]])] : [];
  L.polyline(all, { renderer, color: '#0b5cd6', weight: 13, opacity: 0.35, interactive: false }).addTo(routeLayer);
  L.polyline(all, { renderer, color: '#fff', weight: 8, interactive: false }).addTo(routeLayer);
  let run = null;
  const flush = () => {
    if (!run) return;
    const w = run.w >= 0 ? g.ways[run.w] : null;
    const color = !w ? '#9aa5b4' : w.kind === 'lift' ? '#3b4250' : DIFF[w.diff].color;
    L.polyline(run.ll, { renderer, color, weight: 5, dashArray: !w ? '2 6' : w.kind === 'lift' ? '10 5' : null, interactive: false }).addTo(routeLayer);
  };
  for (const p of path) {
    if (!run || run.w !== p.e.w) { flush(); run = { w: p.e.w, ll: [[g.lat[p.from], g.lng[p.from]]] }; }
    run.ll.push([g.lat[p.to], g.lng[p.to]]);
  }
  flush();

  const steps = toSteps(g, path);
  const total = steps.reduce((a, s) => a + s.time, 0);
  const skiDist = steps.filter((s) => s.kind === 'piste').reduce((a, s) => a + s.dist, 0);
  const lifts = steps.filter((s) => s.kind === 'lift').length;
  const hardest = steps.filter((s) => s.kind === 'piste').map((s) => DIFF_ORDER.indexOf(s.way.diff)).filter((i) => i < 6);
  const maxDiff = hardest.length ? DIFF[DIFF_ORDER[Math.max(...hardest)]].label.toLowerCase() : null;

  $('summary').innerHTML = `<span class="big">${fmtMin(total)}</span>
    <span class="meta">${fmtDist(skiDist)} skiën · ${lifts} ${lifts === 1 ? 'lift' : 'liften'}${maxDiff ? ' · max. ' + maxDiff : ''}</span>
    ${farAway ? '<div class="warn">Let op: een van je punten ligt ver van een piste of lift; de route begint/eindigt bij het dichtstbijzijnde punt.</div>' : ''}`;

  state.route = { g, steps };
  const ol = $('steps');
  ol.innerHTML = '';
  for (const st of steps) {
    const li = document.createElement('li');
    const info = stepInfo(st);
    li.innerHTML = `${info.ic}<div><div class="t">${info.title}</div><div class="s">${info.sub}</div></div>`;
    li.addEventListener('click', () => {
      stopFollow();
      map.fitBounds(L.latLngBounds(st.nodes.map((n) => [g.lat[n], g.lng[n]])), { padding: [60, 60], maxZoom: 16 });
      sheet(false);
    });
    ol.appendChild(li);
  }
  const end = document.createElement('li');
  end.className = 'end';
  end.innerHTML = '<span class="ic" style="background:var(--b)">B</span><div><div class="t">Aangekomen</div></div>';
  ol.appendChild(end);
  $('sheetTxt').textContent = `${fmtMin(total)} · ${lifts} ${lifts === 1 ? 'lift' : 'liften'}`;
  if (nav.on) navUpdate();
}

function stepInfo(s) {
  if (s.kind === 'piste') {
    const d = DIFF[s.way.diff];
    const nm = [s.way.ref, s.way.name].filter(Boolean).join(' ');
    return {
      ic: `<span class="ic" style="background:${d.color}">⛷</span>`,
      title: nm ? `Skiën via ${esc(nm)}` : 'Skiën via verbindingspiste',
      sub: `${d.label} · ${fmtDist(s.dist)} · ~${fmtMin(s.time)}`,
    };
  }
  if (s.kind === 'lift') {
    const nm = [s.way.ref, s.way.name].filter(Boolean).join(' – ');
    return {
      ic: '<span class="ic lift">🚡</span>',
      title: `Neem de ${LIFT[s.way.liftType].label.toLowerCase()}${nm ? ' ' + esc(nm) : ''}`,
      sub: `${fmtDist(s.way.len)} · ~${fmtMin(s.time)} incl. wachten`,
    };
  }
  return { ic: '<span class="ic walk">🚶</span>', title: 'Stukje lopen / schaatsen', sub: fmtDist(s.dist) };
}

// ---------- live locatie & navigatie ----------
const nav = { on: false, watch: null, follow: false, pos: null, lastReroute: 0, marker: null, circle: null };

function startWatch() {
  if (nav.watch !== null) return true;
  if (!navigator.geolocation) { setStatus('Locatie wordt niet ondersteund door deze browser.', 'err'); return false; }
  nav.watch = navigator.geolocation.watchPosition(onPos, (err) => {
    setStatus('Kon je locatie niet bepalen' + (err.code === 1 ? ' (geef de browser toestemming voor locatie).' : '.'), 'err');
  }, { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 });
  return true;
}
function stopWatch() {
  if (nav.watch !== null) navigator.geolocation.clearWatch(nav.watch);
  nav.watch = null;
  if (nav.marker) { map.removeLayer(nav.marker); map.removeLayer(nav.circle); nav.marker = nav.circle = null; }
  locCtl.classList.remove('on', 'follow');
}
function stopFollow() { nav.follow = false; locCtl.classList.remove('follow'); }

function onPos(p) {
  const ll = L.latLng(p.coords.latitude, p.coords.longitude);
  nav.pos = ll;
  if (!nav.marker) {
    nav.circle = L.circle(ll, { radius: p.coords.accuracy, color: '#1a73e8', weight: 1, fillOpacity: 0.12, interactive: false }).addTo(map);
    nav.marker = L.marker(ll, { icon: L.divIcon({ className: '', html: '<div class="me"></div>', iconSize: [22, 22], iconAnchor: [11, 11] }), interactive: false, zIndexOffset: 1000 }).addTo(map);
  } else {
    nav.marker.setLatLng(ll); nav.circle.setLatLng(ll).setRadius(p.coords.accuracy);
  }
  locCtl.classList.add('on');
  if (nav.follow) map.setView(ll, Math.max(map.getZoom(), 15), { animate: true });
  if (nav.on) navUpdate();
}

// waar op de route ben ik? -> huidige stap, volgende stap, resterende tijd
function navUpdate() {
  const r = state.route;
  const banner = $('navBanner');
  if (!nav.on) { banner.hidden = true; return; }
  banner.hidden = false;
  if (!nav.pos) { banner.innerHTML = '<div class="nb-main">Locatie zoeken…</div>'; return; }
  if (!r) { banner.innerHTML = '<div class="nb-main">Geen route</div>'; return; }
  const { g, steps } = r;
  let best = { d: Infinity, i: 0, j: 0 };
  steps.forEach((st, i) => st.nodes.forEach((n, j) => {
    const d = nav.pos.distanceTo([g.lat[n], g.lng[n]]);
    if (d < best.d) best = { d, i, j };
  }));
  const last = steps[steps.length - 1];
  const atEnd = best.i === steps.length - 1 && best.j >= last.nodes.length - 2 && best.d < 60;
  if (atEnd) {
    banner.innerHTML = '<div class="nb-main">🏁 Je bent er!</div><div class="nb-sub">Je hebt je bestemming bereikt.</div>';
    return;
  }
  if (best.d > 150) {
    banner.innerHTML = `<div class="nb-main">Je bent van de route af (${fmtDist(best.d)})</div><div class="nb-sub">Nieuwe route berekenen…</div>`;
    if (Date.now() - nav.lastReroute > 20000 && state.graph) {
      nav.lastReroute = Date.now();
      state.start = { lat: nav.pos.lat, lng: nav.pos.lng };
      computeRoute();
    }
    return;
  }
  const cur = steps[best.i];
  const frac = cur.nodes.length > 1 ? best.j / (cur.nodes.length - 1) : 0;
  const remaining = cur.time * (1 - frac) + steps.slice(best.i + 1).reduce((a, st) => a + st.time, 0);
  const next = steps[best.i + 1];
  const ci = stepInfo(cur);
  banner.innerHTML = `${ci.ic}<div class="nb-txt"><div class="nb-main">${ci.title}</div>
    <div class="nb-sub">${next ? 'Daarna: ' + stepInfo(next).title : 'Daarna: aankomst'} · nog ${fmtMin(remaining)}</div></div>`;
}

function startNav() {
  if (!startWatch()) return;
  nav.on = true; nav.follow = true;
  locCtl.classList.add('follow');
  $('navBtn').textContent = '■ Stop navigatie';
  $('navBtn').classList.add('stop');
  if (nav.pos) map.setView(nav.pos, 16);
  sheet(false);
  navUpdate();
  if (navigator.wakeLock) navigator.wakeLock.request('screen').then((l) => { nav.wake = l; }).catch(() => {});
}
function stopNav() {
  nav.on = false;
  $('navBtn').textContent = '▶ Start navigatie';
  $('navBtn').classList.remove('stop');
  $('navBanner').hidden = true;
  if (nav.wake) { nav.wake.release().catch(() => {}); nav.wake = null; }
}
$('navBtn').addEventListener('click', () => (nav.on ? stopNav() : startNav()));
document.addEventListener('visibilitychange', () => {
  if (nav.on && document.visibilityState === 'visible' && navigator.wakeLock) navigator.wakeLock.request('screen').then((l) => { nav.wake = l; }).catch(() => {});
});

// knop op de kaart: mijn locatie tonen / volgen
const LocCtl = L.Control.extend({
  options: { position: 'topright' },
  onAdd() {
    const b = L.DomUtil.create('button', 'loc-ctl');
    b.title = 'Mijn locatie';
    b.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 2 4.5 20.3l.7.7L12 18l6.8 3 .7-.7z" fill="currentColor"/></svg>';
    L.DomEvent.disableClickPropagation(b);
    L.DomEvent.on(b, 'click', () => {
      if (!startWatch()) return;
      nav.follow = true; b.classList.add('follow');
      if (nav.pos) map.setView(nav.pos, Math.max(map.getZoom(), 15));
    });
    return b;
  },
});
const locCtl = new LocCtl().addTo(map).getContainer();
map.on('dragstart', stopFollow);

// ---------- mobiel: uitschuifbaar paneel ----------
function sheet(open) { document.body.classList.toggle('sheet-open', open); setTimeout(() => map.invalidateSize(), 260); }
$('sheetHandle').addEventListener('click', () => sheet(!document.body.classList.contains('sheet-open')));

// ---------- geladen gebieden bewaren (werkt daarna ook zonder bereik) ----------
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
    return new Promise((res) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); });
  },
  async set(k, v) {
    const db = await this.open(); if (!db) return;
    return new Promise((res) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, k); tx.oncomplete = res; tx.onerror = res; });
  },
};
function saveData() {
  DB.set('data', { elements: [...elements.values()], loaded: loaded.map((b) => [b.getSouth(), b.getWest(), b.getNorth(), b.getEast()]) });
}
async function restoreData() {
  const d = await DB.get('data');
  if (!d || !d.elements || !d.elements.length || state.graph) return;
  for (const el of d.elements) elements.set(el.type + '/' + el.id, el);
  for (const b of d.loaded) loaded.push(L.latLngBounds([b[0], b[1]], [b[2], b[3]]));
  state.graph = buildGraph([...elements.values()]);
  map.removeLayer(snow);
  drawNetwork();
  const all = loaded.reduce((a, b) => a.extend(b), L.latLngBounds(loaded[0].getSouthWest(), loaded[0].getNorthEast()));
  map.fitBounds(all);
  setStatus('Eerder geladen gebied hersteld (werkt ook zonder internet). <a href="#" id="forget">Vergeten</a>');
}
document.addEventListener('click', (e) => {
  if (e.target.id !== 'forget') return;
  e.preventDefault();
  elements.clear(); loaded.length = 0; state.graph = null; state.start = state.end = null;
  netLayer.clearLayers(); snow.addTo(map); computeRoute();
  DB.set('data', null);
  setStatus('Geladen gebieden gewist.');
});
restoreData();

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});

function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
