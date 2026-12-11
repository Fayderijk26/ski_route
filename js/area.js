/* Skigebied: pistes en liften ophalen (Overpass), bewaren en op de kaart tekenen. */
/* global buildGraph, buildPlaces, overpassQuery, DIFF, LIFT, MapView, Bus, DB, Prefs, toast, esc */

const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

// naam, land, lat, lng, halve breedte (lat, lng)
const PRESETS = [
  ['Val Thorens / Les 3 Vallées', 'Frankrijk', 45.330, 6.590, 0.09, 0.12],
  ['Tignes – Val d\'Isère', 'Frankrijk', 45.455, 6.950, 0.06, 0.09],
  ['Alpe d\'Huez', 'Frankrijk', 45.100, 6.080, 0.06, 0.08],
  ['Les Deux Alpes', 'Frankrijk', 45.010, 6.140, 0.05, 0.06],
  ['Chamonix', 'Frankrijk', 45.950, 6.900, 0.07, 0.09],
  ['La Plagne / Les Arcs', 'Frankrijk', 45.540, 6.740, 0.07, 0.10],
  ['Ischgl / Samnaun', 'Oostenrijk', 46.995, 10.300, 0.05, 0.08],
  ['St. Anton am Arlberg', 'Oostenrijk', 47.140, 10.200, 0.05, 0.10],
  ['Sölden', 'Oostenrijk', 46.950, 10.970, 0.05, 0.07],
  ['Obergurgl–Hochgurgl', 'Oostenrijk', 46.860, 11.040, 0.04, 0.06],
  ['Kitzbühel', 'Oostenrijk', 47.430, 12.380, 0.06, 0.09],
  ['SkiWelt Wilder Kaiser – Brixental', 'Oostenrijk', 47.475, 12.225, 0.065, 0.125],
  ['Saalbach Hinterglemm Leogang', 'Oostenrijk', 47.380, 12.600, 0.06, 0.12],
  ['Mayrhofen (Zillertal)', 'Oostenrijk', 47.160, 11.860, 0.05, 0.07],
  ['Serfaus-Fiss-Ladis', 'Oostenrijk', 47.045, 10.580, 0.04, 0.07],
  ['Flachau / Ski amadé', 'Oostenrijk', 47.330, 13.400, 0.05, 0.08],
  ['Zermatt', 'Zwitserland', 45.980, 7.730, 0.06, 0.08],
  ['Verbier', 'Zwitserland', 46.100, 7.250, 0.05, 0.08],
  ['Davos Klosters', 'Zwitserland', 46.810, 9.850, 0.06, 0.09],
  ['Laax', 'Zwitserland', 46.840, 9.230, 0.04, 0.07],
  ['Val Gardena / Sella Ronda', 'Italië', 46.540, 11.790, 0.06, 0.10],
  ['Livigno', 'Italië', 46.520, 10.120, 0.05, 0.08],
  ['Cervinia', 'Italië', 45.940, 7.660, 0.05, 0.06],
  ['Winterberg', 'Duitsland', 51.190, 8.520, 0.03, 0.05],
  ['Garmisch-Partenkirchen', 'Duitsland', 47.460, 11.040, 0.04, 0.07],
];

const Area = {
  elements: new Map(), // 'way/123' -> OSM element
  loaded: [],          // [s, w, n, e]
  graph: null,
  name: Prefs.get('areaName', ''),
  busy: 0,
  queue: Promise.resolve(),
  _places: null,

  places() {
    if (!this._places || this._places.g !== this.graph) this._places = { g: this.graph, list: this.graph ? buildPlaces(this.graph) : [] };
    return this._places.list;
  },

  covers(lat, lng) { return this.loaded.some(([s, w, n, e]) => lat >= s && lat <= n && lng >= w && lng <= e); },
  coversBox(s, w, n, e) { return this.loaded.some((b) => s >= b[0] && w >= b[1] && n <= b[2] && e <= b[3]); },

  goTo(p) { // preset of zoekresultaat
    const [name, , la, ln, dla, dln] = p;
    this.setName(name);
    MapView.fit([[ln - dln, la - dla], [ln + dln, la + dla]], { maxZoom: 14 });
    return this.load(la - dla, ln - dln, la + dla, ln + dln);
  },

  setName(n) { this.name = n; Prefs.set('areaName', n); Bus.emit('areaName', n); },

  loadAround(lat, lng, r = 0.05) { return this.load(lat - r, lng - r * 1.5, lat + r, lng + r * 1.5); },

  load(s, w, n, e) {
    this.busy++;
    Bus.emit('areaBusy', true);
    this.queue = this.queue.then(() => this.doLoad(s, w, n, e)).catch((err) => console.error(err))
      .finally(() => { this.busy--; if (!this.busy) Bus.emit('areaBusy', false); });
    return this.queue;
  },

  async doLoad(s, w, n, e) {
    if (this.coversBox(s, w, n, e)) return;
    Bus.emit('areaStatus', 'Pistes en liften ophalen…');
    const body = 'data=' + encodeURIComponent(overpassQuery(s.toFixed(4), w.toFixed(4), n.toFixed(4), e.toFixed(4)));
    let json = null;
    for (const url of OVERPASS) {
      try {
        const ctl = new AbortController();
        const to = setTimeout(() => ctl.abort(), 45000);
        const r = await fetch(url, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: ctl.signal });
        clearTimeout(to);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        json = await r.json();
        break;
      } catch (err) {
        Bus.emit('areaStatus', 'Server druk, andere server proberen…');
      }
    }
    if (!json) { Bus.emit('areaStatus', ''); toast('Kon de pistes niet laden. Controleer je internet en probeer het zo nog eens.'); return; }
    for (const el of json.elements) this.elements.set(el.type + '/' + el.id, el);
    this.loaded.push([s, w, n, e]);
    this.rebuild();
    Bus.emit('areaStatus', '');
    if (!this.graph || !this.graph.ways.length) { toast('Geen pistes gevonden in dit gebied.'); return; }
    if (!this.name) this.guessName((s + n) / 2, (w + e) / 2);
    this.save();
  },

  rebuild() {
    this.graph = this.elements.size ? buildGraph([...this.elements.values()]) : null;
    Bus.emit('graph', this.graph);
  },

  async guessName(lat, lng) {
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&accept-language=nl&lat=${lat}&lon=${lng}`);
      const j = await r.json();
      const a = j.address || {};
      const n = a.village || a.town || a.city || a.municipality || a.county || (j.display_name || '').split(',')[0];
      if (n && !this.name) this.setName(n);
    } catch (e) { /* offline */ }
  },

  stats() {
    const g = this.graph;
    if (!g) return null;
    let pistes = 0, km = 0, lifts = 0;
    const seen = new Set();
    for (const w of g.ways) {
      if (w.kind === 'piste') { km += w.len; const k = w.name + '|' + w.ref; if (!seen.has(k) || !(w.name || w.ref)) { seen.add(k); pistes++; } } else lifts++;
    }
    return { pistes: this.places().filter((p) => p.kind === 'piste').length || pistes, lifts, km };
  },

  bounds() {
    if (!this.loaded.length) return null;
    const s = Math.min(...this.loaded.map((b) => b[0])), w = Math.min(...this.loaded.map((b) => b[1]));
    const n = Math.max(...this.loaded.map((b) => b[2])), e = Math.max(...this.loaded.map((b) => b[3]));
    return [[w, s], [e, n]];
  },

  save() { DB.set('data', { elements: [...this.elements.values()], loaded: this.loaded }); },

  async restore() {
    const d = await DB.get('data');
    if (!d || !d.elements || !d.elements.length || this.graph) return false;
    for (const el of d.elements) this.elements.set(el.type + '/' + el.id, el);
    // oud formaat (Leaflet-bounds) of nieuw
    this.loaded = (d.loaded || []).map((b) => (Array.isArray(b) ? b : null)).filter(Boolean);
    this.rebuild();
    return true;
  },

  forget() {
    this.elements.clear(); this.loaded = []; this.setName('');
    this.rebuild(); DB.set('data', null);
  },

  // ---------- tekenen ----------
  draw(allowed) {
    const g = this.graph;
    if (!g) { MapView.set('net', { type: 'FeatureCollection', features: [] }); return; }
    const feats = [];
    g.ways.forEach((w, i) => {
      const coords = w.nodes.map((n) => [g.lng[n], g.lat[n]]);
      const on = allowed ? !!allowed[i] : true;
      if (w.kind === 'piste') {
        const d = DIFF[w.diff];
        feats.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: coords },
          properties: { kind: 'piste', wi: i, color: d.color, light: !!d.light, dash: !!d.dash, on, label: w.ref || w.name || '' } });
      } else {
        feats.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: coords },
          properties: { kind: 'lift', wi: i, on, label: wayName(w) } });
        for (const c of [coords[0], coords[coords.length - 1]]) feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: c }, properties: { kind: 'station' } });
      }
    });
    MapView.set('net', { type: 'FeatureCollection', features: feats });
  },

  // automatisch bijladen als je naar een stuk kaart scrolt dat nog niet geladen is
  autoLoad() {
    const m = MapView.map;
    if (!this.graph || m.getZoom() < 12.5) return;
    const b = m.getBounds();
    const pts = [[b.getNorth(), b.getWest()], [b.getNorth(), b.getEast()], [b.getSouth(), b.getWest()], [b.getSouth(), b.getEast()], [m.getCenter().lat, m.getCenter().lng]];
    if (pts.every(([la, ln]) => this.covers(la, ln))) return;
    const c = m.getCenter();
    const dla = Math.min((b.getNorth() - b.getSouth()) * 0.65, 0.12), dln = Math.min((b.getEast() - b.getWest()) * 0.65, 0.18);
    this.load(c.lat - dla, c.lng - dln, c.lat + dla, c.lng + dln);
  },

  async searchAreas(q) {
    const nq = q.toLowerCase();
    const local = PRESETS.filter((p) => p[0].toLowerCase().includes(nq) || p[1].toLowerCase().includes(nq))
      .map((p) => ({ preset: p, title: p[0], sub: p[1] }));
    let remote = [];
    try {
      const r = await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&accept-language=nl&q=' + encodeURIComponent(q));
      const res = await r.json();
      remote = res.map((it) => {
        const [first, ...rest] = it.display_name.split(', ');
        return { preset: [first, '', +it.lat, +it.lon, 0.06, 0.09], title: first, sub: rest.slice(-3).join(', ') };
      });
    } catch (e) { /* offline */ }
    const seen = new Set(local.map((l) => l.title.toLowerCase()));
    return [...local, ...remote.filter((r) => !seen.has(r.title.toLowerCase()))].slice(0, 8);
  },
};
