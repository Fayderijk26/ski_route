/* Kaart (MapLibre): donkere vectorkaart, reliëf, 3D, en de lagen voor pistes, route en track. */
/* global maplibregl, DIFF, LIFT, Bus, Prefs, $, icon, toast */

const GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
const FONT = ['Noto Sans Bold'];
const DEM_TILES = ['https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png'];

const BASEMAPS = {
  dark: { label: 'Donker', url: 'https://tiles.openfreemap.org/styles/dark' },
  sat: {
    label: 'Satelliet',
    style: {
      version: 8, glyphs: GLYPHS,
      sources: { sat: { type: 'raster', tileSize: 256, maxzoom: 19, attribution: 'Beelden © Esri, Maxar, Earthstar Geographics',
        tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'] } },
      layers: [{ id: 'sat', type: 'raster', source: 'sat', paint: { 'raster-brightness-max': 0.85, 'raster-saturation': -0.15 } }],
    },
  },
  topo: {
    label: 'Bergkaart',
    style: {
      version: 8, glyphs: GLYPHS,
      sources: { topo: { type: 'raster', tileSize: 256, maxzoom: 17, attribution: '© OpenStreetMap-bijdragers, SRTM | © OpenTopoMap',
        tiles: ['https://a.tile.opentopomap.org/{z}/{x}/{y}.png', 'https://b.tile.opentopomap.org/{z}/{x}/{y}.png', 'https://c.tile.opentopomap.org/{z}/{x}/{y}.png'] } },
      layers: [{ id: 'topo', type: 'raster', source: 'topo', paint: { 'raster-brightness-max': 0.92 } }],
    },
  },
};

const EMPTY = { type: 'FeatureCollection', features: [] };

const MapView = {
  map: null,
  base: Prefs.get('base', 'dark'),
  is3d: Prefs.get('3d', false),
  data: { net: EMPTY, hl: EMPTY, route: EMPTY, track: EMPTY, live: EMPTY },
  ready: false,

  init() {
    const view = Prefs.get('view', { center: [10.6, 46.9], zoom: 6.3 });
    this.map = new maplibregl.Map({
      container: 'map',
      style: this.styleFor(this.base),
      center: view.center, zoom: view.zoom,
      attributionControl: { compact: true },
      maxPitch: 75,
      dragRotate: true,
      pitchWithRotate: true,
      fadeDuration: 0,
    });
    const m = this.map;
    m.touchZoomRotate.enableRotation();
    m.on('style.load', () => { this.addOwnLayers(); this.ready = true; Bus.emit('mapStyle'); });
    m.once('load', () => { const a = document.querySelector('.maplibregl-ctrl-attrib'); if (a) a.classList.remove('maplibregl-compact-show'); });
    m.on('moveend', () => {
      Prefs.set('view', { center: m.getCenter().toArray(), zoom: m.getZoom() });
      Bus.emit('mapMoved');
    });
    m.on('rotate', () => this.updateCompass());
    m.on('pitch', () => this.updateCompass());
    m.on('dragstart', () => Bus.emit('userPanned'));

    // tikken op piste/lift
    m.on('click', (e) => {
      const f = m.queryRenderedFeatures(this.box(e.point, 14), { layers: ['x-net-hit'] })[0];
      if (f) Bus.emit('wayTap', f.properties.wi, e.lngLat);
      else Bus.emit('mapTap', e.lngLat);
    });
    // lang drukken = punt op de kaart kiezen
    let lpTimer = null, lpStart = null;
    const cancel = () => { clearTimeout(lpTimer); lpTimer = null; };
    m.on('touchstart', (e) => {
      if (e.originalEvent.touches.length !== 1) return cancel();
      lpStart = e.point;
      lpTimer = setTimeout(() => { lpTimer = null; Bus.emit('longPress', e.lngLat); }, 550);
    });
    m.on('touchmove', (e) => { if (lpStart && (Math.abs(e.point.x - lpStart.x) > 8 || Math.abs(e.point.y - lpStart.y) > 8)) cancel(); });
    m.on('touchend', cancel);
    m.on('contextmenu', (e) => Bus.emit('longPress', e.lngLat));
    m.on('mousemove', (e) => {
      if (!this.ready) return;
      const f = m.queryRenderedFeatures(this.box(e.point, 6), { layers: ['x-net-hit'] })[0];
      m.getCanvas().style.cursor = f ? 'pointer' : '';
    });
    this.setupButtons();
  },

  box(p, r) { return [[p.x - r, p.y - r], [p.x + r, p.y + r]]; },

  styleFor(key) {
    const b = BASEMAPS[key] || BASEMAPS.dark;
    return b.url || JSON.parse(JSON.stringify(b.style));
  },

  setBase(key) {
    if (key === this.base) return;
    this.base = key; Prefs.set('base', key);
    this.ready = false;
    this.map.setStyle(this.styleFor(key), { diff: false });
    $$('.base-opt').forEach((b) => b.classList.toggle('on', b.dataset.base === key));
  },

  // eigen lagen; worden na elke stijlwissel opnieuw toegevoegd
  addOwnLayers() {
    const m = this.map;
    const firstSymbol = (m.getStyle().layers.find((l) => l.type === 'symbol') || {}).id;

    m.addSource('x-dem', { type: 'raster-dem', tiles: DEM_TILES, encoding: 'terrarium', tileSize: 256, maxzoom: 14 });
    m.addSource('x-hillsrc', { type: 'raster-dem', tiles: DEM_TILES, encoding: 'terrarium', tileSize: 256, maxzoom: 14 });
    const dark = this.base === 'dark';
    m.addLayer({
      id: 'x-hill', type: 'hillshade', source: 'x-hillsrc',
      paint: {
        'hillshade-exaggeration': dark ? 0.55 : 0.25,
        'hillshade-shadow-color': dark ? '#000000' : '#1b2330',
        'hillshade-highlight-color': dark ? 'rgba(190,205,230,0.3)' : 'rgba(255,255,255,0.15)',
        'hillshade-accent-color': '#000000',
      },
    }, dark ? this.firstRoadOrSymbol() : undefined);
    if (dark) this.tuneDark();

    for (const id of ['net', 'hl', 'route', 'track', 'live']) m.addSource('x-' + id, { type: 'geojson', data: this.data[id], lineMetrics: id === 'live' });

    const isLift = ['==', ['get', 'kind'], 'lift'];
    const isPiste = ['==', ['get', 'kind'], 'piste'];
    const op = ['case', ['get', 'on'], 1, 0.28];
    const w = (a, b) => ['interpolate', ['linear'], ['zoom'], 11, a, 16, b];

    // pistes
    m.addLayer({ id: 'x-net-casing', type: 'line', source: 'x-net', filter: isPiste,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['case', ['get', 'light'], 'rgba(255,255,255,0.85)', 'rgba(0,0,0,0.55)'], 'line-width': w(2.6, 7.5), 'line-opacity': op } }, firstSymbol);
    m.addLayer({ id: 'x-net-piste', type: 'line', source: 'x-net', filter: ['all', isPiste, ['!', ['get', 'dash']]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['get', 'color'], 'line-width': w(1.4, 4.6), 'line-opacity': op } }, firstSymbol);
    m.addLayer({ id: 'x-net-piste-dash', type: 'line', source: 'x-net', filter: ['all', isPiste, ['get', 'dash']],
      paint: { 'line-color': ['get', 'color'], 'line-width': w(1.4, 4.6), 'line-opacity': op, 'line-dasharray': [2, 1.2] } }, firstSymbol);
    // liften
    m.addLayer({ id: 'x-net-lift-casing', type: 'line', source: 'x-net', filter: isLift,
      paint: { 'line-color': 'rgba(0,0,0,0.6)', 'line-width': w(2.5, 5), 'line-opacity': op } }, firstSymbol);
    m.addLayer({ id: 'x-net-lift', type: 'line', source: 'x-net', filter: isLift,
      paint: { 'line-color': '#f4f6fa', 'line-width': w(1, 2.2), 'line-opacity': op, 'line-dasharray': [3, 1.5] } }, firstSymbol);
    m.addLayer({ id: 'x-net-station', type: 'circle', source: 'x-net', filter: ['==', ['get', 'kind'], 'station'], minzoom: 12.5,
      paint: { 'circle-radius': w(2, 4.5), 'circle-color': '#f4f6fa', 'circle-stroke-color': '#0b0d10', 'circle-stroke-width': 1.5 } });
    // onzichtbare brede laag om makkelijk te kunnen tikken
    m.addLayer({ id: 'x-net-hit', type: 'line', source: 'x-net', filter: ['any', isLift, isPiste],
      paint: { 'line-color': '#000', 'line-width': 18, 'line-opacity': 0.001 } });
    // geselecteerde piste/lift
    m.addLayer({ id: 'x-hl-glow', type: 'line', source: 'x-hl', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#c6ff3d', 'line-width': w(8, 16), 'line-opacity': 0.35, 'line-blur': 3 } });
    m.addLayer({ id: 'x-hl', type: 'line', source: 'x-hl', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#c6ff3d', 'line-width': w(2.5, 5) } });

    // route
    m.addLayer({ id: 'x-route-glow', type: 'line', source: 'x-route', layout: { 'line-cap': 'round', 'line-join': 'round' },
      filter: ['==', ['get', 'part'], 'all'],
      paint: { 'line-color': '#c6ff3d', 'line-width': w(10, 20), 'line-opacity': 0.28, 'line-blur': 2 } });
    m.addLayer({ id: 'x-route-casing', type: 'line', source: 'x-route', layout: { 'line-cap': 'round', 'line-join': 'round' },
      filter: ['==', ['get', 'part'], 'all'],
      paint: { 'line-color': '#c6ff3d', 'line-width': w(5.5, 11) } });
    m.addLayer({ id: 'x-route-line', type: 'line', source: 'x-route', layout: { 'line-cap': 'round', 'line-join': 'round' },
      filter: ['all', ['==', ['get', 'part'], 'seg'], ['!=', ['get', 'kind'], 'walk']],
      paint: { 'line-color': ['get', 'color'], 'line-width': w(2.5, 6) } });
    m.addLayer({ id: 'x-route-walk', type: 'line', source: 'x-route',
      filter: ['all', ['==', ['get', 'part'], 'seg'], ['==', ['get', 'kind'], 'walk']],
      paint: { 'line-color': '#0b0d10', 'line-width': w(2, 4), 'line-dasharray': [1, 1.5] } });

    // opgenomen track (gekleurd op snelheid)
    m.addLayer({ id: 'x-track-casing', type: 'line', source: 'x-track', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#000', 'line-width': w(4, 8), 'line-opacity': 0.5 } });
    m.addLayer({ id: 'x-track', type: 'line', source: 'x-track', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['case', ['==', ['get', 'kind'], 'lift'], '#f4f6fa',
          ['interpolate', ['linear'], ['get', 'v'], 0, '#38bdf8', 25, '#c6ff3d', 45, '#facc15', 65, '#f97316', 85, '#ef4444']],
        'line-width': w(2.2, 4.8),
        'line-dasharray': ['case', ['==', ['get', 'kind'], 'lift'], ['literal', [1, 1.5]], ['literal', [1, 0]]],
      } });
    // live track tijdens opnemen
    m.addLayer({ id: 'x-live', type: 'line', source: 'x-live', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-width': w(3, 6), 'line-gradient': ['interpolate', ['linear'], ['line-progress'], 0, 'rgba(198,255,61,0.15)', 1, '#c6ff3d'] } });

    // labels
    m.addLayer({ id: 'x-net-label', type: 'symbol', source: 'x-net', minzoom: 13,
      filter: ['all', ['any', isLift, isPiste], ['!=', ['get', 'label'], '']],
      layout: {
        'symbol-placement': 'line', 'text-field': ['get', 'label'], 'text-font': FONT,
        'text-size': ['interpolate', ['linear'], ['zoom'], 13, 10, 17, 13], 'symbol-spacing': 320, 'text-max-angle': 35,
        'text-keep-upright': true,
      },
      paint: { 'text-color': '#ffffff', 'text-halo-color': ['case', isLift, '#0b0d10', ['get', 'color']], 'text-halo-width': 2.2 } });

    if (this.is3d) this.set3d(true, true);
  },

  firstRoadOrSymbol() {
    const ls = this.map.getStyle().layers;
    const l = ls.find((x) => /road|highway|transportation|building/.test(x.id) || x.type === 'symbol');
    return l && l.id;
  },

  // donkere stijl iets bergachtiger: bos en gletsjers zichtbaar
  tuneDark() {
    const m = this.map;
    for (const l of m.getStyle().layers) {
      if (l.type === 'background') m.setPaintProperty(l.id, 'background-color', '#101318');
      if (l.id === 'landcover_glacier') {
        m.setLayerZoomRange(l.id, 0, 24);
        m.setPaintProperty(l.id, 'fill-color', '#1c2430');
        m.setPaintProperty(l.id, 'fill-opacity', 0.9);
      }
      if (/landcover_wood|landuse_forest|park/.test(l.id) && l.type === 'fill') m.setPaintProperty(l.id, 'fill-color', '#121a16');
    }
  },

  set(id, data) {
    this.data[id] = data;
    const s = this.ready && this.map.getSource('x-' + id);
    if (s) s.setData(data);
  },

  set3d(on, silent) {
    this.is3d = on; Prefs.set('3d', on);
    const m = this.map;
    $('btn3d').classList.toggle('on', on);
    if (!this.ready && !silent) return;
    if (on) {
      m.setTerrain({ source: 'x-dem', exaggeration: 1.25 });
      if (m.setSky) m.setSky({ 'sky-color': '#0b1220', 'horizon-color': '#1f2a3d', 'fog-color': '#101318', 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.4 });
      if (!silent) m.easeTo({ pitch: 62, duration: 900 });
    } else {
      m.setTerrain(null);
      if (!silent) m.easeTo({ pitch: 0, duration: 700 });
    }
  },

  updateCompass() {
    const c = $('compass');
    const b = this.map.getBearing(), p = this.map.getPitch();
    c.hidden = Math.abs(b) < 1 && p < 1;
    c.querySelector('.needle').style.transform = `rotate(${-b}deg)`;
  },

  setupButtons() {
    $('btn3d').innerHTML = '<span>3D</span>';
    $('btn3d').addEventListener('click', () => this.set3d(!this.is3d));
    $('btn3d').classList.toggle('on', this.is3d);
    $('compass').addEventListener('click', () => this.map.easeTo({ bearing: 0, pitch: this.is3d ? 0 : 0, duration: 500 }));
    $('btnLayers').innerHTML = icon('layers');
    $('btnLayers').addEventListener('click', (e) => { e.stopPropagation(); $('layerMenu').classList.toggle('open'); });
    document.addEventListener('click', (e) => { if (!e.target.closest('#layerMenu')) $('layerMenu').classList.remove('open'); });
    $('layerMenu').innerHTML = Object.entries(BASEMAPS).map(([k, b]) =>
      `<button class="base-opt${k === this.base ? ' on' : ''}" data-base="${k}"><span class="thumb t-${k}"></span>${b.label}</button>`).join('');
    $$('.base-opt').forEach((b) => b.addEventListener('click', () => { this.setBase(b.dataset.base); $('layerMenu').classList.remove('open'); }));
  },

  fit(bounds, opts = {}) {
    // bounds: [[w,s],[e,n]]
    const pad = this.padding();
    this.map.fitBounds(bounds, { padding: pad, maxZoom: opts.maxZoom || 16, duration: opts.duration ?? 800 });
  },

  // verschuiving zodat een punt midden in het vrije stuk kaart staat (niet blijvend, anders dan padding)
  offset() {
    const p = this.padding();
    return [(p.left - p.right) / 2, (p.top - p.bottom) / 2];
  },

  // ruimte die het paneel/de balken innemen, zodat de route zichtbaar blijft
  padding() {
    const h = window.innerHeight;
    const top = ($('topBar').getBoundingClientRect().bottom || 80) + 20;
    const sheetTop = $('sheet').getBoundingClientRect().top || h * 0.6;
    const bottom = Math.max(40, h - sheetTop + 20);
    if (window.innerWidth >= 900) return { top: 40, bottom: 40, left: 440, right: 60 };
    return { top, bottom: Math.max(20, Math.min(bottom, h - top - 140)), left: 30, right: 30 };
  },
};

// ---------- mijn locatie (blauwe stip met kijkrichting) ----------
const Me = {
  marker: null, pos: null, heading: null, acc: null, watchers: new Set(), watch: null, follow: false,
  el: null,

  start(who) {
    this.watchers.add(who);
    if (this.watch !== null) return true;
    if (!navigator.geolocation) { toast('Locatie wordt niet ondersteund door deze browser.'); return false; }
    this.watch = navigator.geolocation.watchPosition((p) => this.onPos(p), (err) => {
      Bus.emit('geoError', err);
      toast(err.code === 1 ? 'Geef de app toestemming voor je locatie (Instellingen → Privacy → Locatievoorzieningen).' : 'Kon je locatie niet bepalen.');
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
    return true;
  },
  stop(who) {
    this.watchers.delete(who);
    if (this.watchers.size || this.watch === null) return;
    navigator.geolocation.clearWatch(this.watch);
    this.watch = null;
    if (this.marker) { this.marker.remove(); this.marker = null; }
    this.setFollow(false);
    $('btnLocate').classList.remove('on');
  },
  onPos(p) {
    const c = p.coords;
    this.pos = { lat: c.latitude, lng: c.longitude, alt: c.altitude, acc: c.accuracy, spd: c.speed, hdg: c.heading, t: p.timestamp || Date.now() };
    if (c.heading != null && !isNaN(c.heading) && (c.speed || 0) > 1) this.heading = c.heading;
    if (!this.marker) {
      this.el = document.createElement('div');
      this.el.className = 'me-loc';
      this.el.innerHTML = '<div class="me-cone"></div><div class="me-dot"></div>';
      this.marker = new maplibregl.Marker({ element: this.el, rotationAlignment: 'map', pitchAlignment: 'map' })
        .setLngLat([c.longitude, c.latitude]).addTo(MapView.map);
    } else this.marker.setLngLat([c.longitude, c.latitude]);
    this.el.classList.toggle('has-hdg', this.heading != null);
    if (this.heading != null) this.el.querySelector('.me-cone').style.transform = `translate(-50%,-100%) rotate(${this.heading}deg)`;
    this.el.classList.toggle('weak', c.accuracy > 40);
    $('btnLocate').classList.add('on');
    if (this.follow) this.center();
    Bus.emit('pos', this.pos, p);
  },
  center(zoom) {
    if (!this.pos) return;
    const m = MapView.map;
    const opts = { center: [this.pos.lng, this.pos.lat], duration: 600, offset: MapView.offset() };
    if (zoom) opts.zoom = zoom; else if (m.getZoom() < 14) opts.zoom = 15.5;
    if (this.follow === 'heading' && this.heading != null) opts.bearing = this.heading;
    m.easeTo(opts);
  },
  setFollow(mode) {
    this.follow = mode;
    const b = $('btnLocate');
    b.classList.toggle('follow', !!mode);
    b.classList.toggle('heading', mode === 'heading');
  },
};

Bus.on('userPanned', () => { if (Me.follow) Me.setFollow(false); });

function setupLocateButton() {
  const b = $('btnLocate');
  b.innerHTML = icon('locate');
  b.addEventListener('click', () => {
    if (!Me.start('map')) return;
    if (!Me.follow) { Me.setFollow(true); Me.center(); if (!Me.pos) toast('Locatie zoeken…', 1800); }
    else if (Me.follow === true) { Me.setFollow('heading'); Me.center(); }
    else { Me.setFollow(true); MapView.map.easeTo({ bearing: 0, duration: 500 }); }
  });
}
