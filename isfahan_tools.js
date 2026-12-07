/* =====================================================================
   Isfahan Science and Research Town integration layer
   Adds the four-utility city model (water / electricity / gas + the
   generated site telecom network), 2D/3D city layers, dashboard, conflicts and LOS.
   This file is intentionally a separate module so the v2 telecom runtime
   remains intact and all v2 tools keep working.
   ===================================================================== */
(function () {
  'use strict';
  const CITY = window.CITY;
  if (!CITY) { console.warn('[JAY] CITY data missing'); return; }
  const U = CITY.utilities || {};
  const CONF = (CITY.conflicts || []).slice();
  const BLDG = CITY.buildings || [];
  const ROADS = CITY.roads || [];
  const WATERS = CITY.water_polys || [];
  const PARKS = CITY.parks || [];
  const TREES = CITY.trees || [];
  const META = CITY.meta || {};
  const QA = CITY.qa || {};

  const UCOL = { telecom: '#2f8cff', water: '#22b8cf', electricity: '#f59f00', gas: '#e64980' };
  const UNAME = { telecom: 'مخابرات', water: 'آب', electricity: 'برق', gas: 'گاز' };
  const UORDER = ['telecom', 'water', 'electricity', 'gas'];
  const JAYKIND = {
    'utility-line': 'خط شبکه', 'utility-node': 'گره شبکه', 'utility-service': 'انشعاب',
    conflict: 'تداخل', 'city-road': 'معبر', 'water-area': 'پهنهٔ آبی', park: 'پارک', tree: 'درخت',
  };
  try { Object.assign(KINDNAME, JAYKIND); } catch (_) {}

  const V = {
    active: new Set(UORDER),
    conflictFilter: new Set(['all']),
    losPick: null,
    losSrc: null,
    losDst: null,
    losH: 1.7,
    groups: {},
    mapReady: false,
    lod: 'full',
    clickGuard: 0,
  };
  window.JAY = { state: V, info: cityInfo, infoAction: cityInfoAction, onTool: onTool, data: CITY };

  /* ---------------- register city features for unified search/info ---------------- */
  const lodOf = (s, m = 3) => { let h = 0; const t = String(s || ''); for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) >>> 0; return h % m; };
  function addFeature(id, geometry, properties) {
    const f = { type: 'Feature', id, properties: properties || {}, geometry };
    byId.set(id, f);
    return f;
  }
  function lineFeature(l) {
    return addFeature(l.id, { type: 'LineString', coordinates: l.geometry }, {
      kind: 'utility-line', id: l.id, utility: l.utility, name: l.name,
      subtype: l.subtype, depth: l.depth, length: l.length, from: l.from, to: l.to,
      attrs: l.attrs || {}, color: UCOL[l.utility] || '#8aa',
    });
  }
  function nodeFeature(n) {
    return addFeature(n.id, { type: 'Point', coordinates: [n.lon, n.lat] }, {
      kind: 'utility-node', id: n.id, utility: n.utility, name: n.name, subtype: n.subtype,
      depth: n.depth, degree: n.degree, source: n.source, attrs: n.attrs || {},
    });
  }

  Object.keys(KINDNAME).forEach(k => { KINDNAME[k] = KINDNAME[k] || k; });
  ['utility-line', 'utility-node', 'utility-service', 'conflict', 'city-road', 'water-area', 'park', 'tree']
    .forEach(k => { KINDNAME[k] = KINDNAME[k]; });

  ['water', 'electricity', 'gas'].forEach(u => {
    (U[u] && U[u].lines || []).forEach(lineFeature);
    (U[u] && U[u].nodes || []).forEach(nodeFeature);
    (U[u] && U[u].services || []).forEach(s => addFeature(s.id, {
      type: 'LineString', coordinates: s.geometry,
    }, {
      kind: 'utility-service', id: s.id, utility: u, name: 'انشعاب ' + UNAME[u],
      building: s.building, node: s.node, depth: s.depth,
    }));
  });
  ROADS.forEach(r => addFeature('R:city:' + r.id, { type: 'LineString', coordinates: r.line }, {
    kind: 'city-road', id: 'R:city:' + r.id, name: r.name || r.id, roadClass: r.class,
    width: r.width, length: r.length,
  }));
  WATERS.forEach(w => addFeature('WP:city:' + w.id, { type: 'Polygon', coordinates: [w.ring] }, {
    kind: 'water-area', id: 'WP:city:' + w.id, name: w.name || w.kind, areaKind: w.kind,
  }));
  PARKS.forEach(p => addFeature('P:city:' + p.id, { type: 'Polygon', coordinates: [p.ring] }, {
    kind: 'park', id: 'P:city:' + p.id, name: p.name || p.kind,
  }));
  TREES.forEach((p, i) => addFeature('T:city:' + i, { type: 'Point', coordinates: p }, {
    kind: 'tree', id: 'T:city:' + i, name: 'درخت',
  }));
  CONF.forEach(c => addFeature('C:' + c.id, { type: 'Point', coordinates: [c.lon, c.lat] }, {
    kind: 'conflict', id: 'C:' + c.id, conflict: c,
    name: 'تداخل ' + c.id + ' — ' + c.utilities.map(u => UNAME[u] || u).join(' / '),
    utilities: c.utilities, clearance: c.clearance_m, severity: c.severity,
  }));

  // KINDNAME is a const object owned by app.js; mutate it so search result chips
  // can show Persian labels for the new city assets.
  try {
    Object.keys(KINDNAME).forEach(k => { KINDNAME[k] = KINDNAME[k] || k; });
  } catch (_) {}

  /* ---------------- 2D layers ---------------- */
  function fc(features) { return { type: 'FeatureCollection', features }; }
  function cityFeaturesByKind() {
    const out = { site: [], roads: [], water: [], power: [], gas: [], services: [], nodes: [], conflicts: [], waterAreas: [], parks: [], trees: [] };
    if (CITY.district && CITY.district.coordinates) out.site.push({ type: 'Feature', geometry: CITY.district, properties: { id: 'D:site', name: META.district || 'محدودهٔ شهرک' } });
    ROADS.forEach(r => out.roads.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: r.line }, properties: { id: 'R:city:' + r.id, name: r.name || '', w: r.width || 7 } }));
    WATERS.forEach(w => out.waterAreas.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [w.ring] }, properties: { id: 'WP:city:' + w.id, name: w.name || '' } }));
    PARKS.forEach(p => out.parks.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [p.ring] }, properties: { id: 'P:city:' + p.id, name: p.name || '' } }));
    TREES.forEach((p, i) => out.trees.push({ type: 'Feature', geometry: { type: 'Point', coordinates: p }, properties: { id: 'T:city:' + i } }));
    (U.water && U.water.lines || []).forEach(l => out.water.push(lineFC(l)));
    (U.electricity && U.electricity.lines || []).forEach(l => out.power.push(lineFC(l)));
    (U.gas && U.gas.lines || []).forEach(l => out.gas.push(lineFC(l)));
    ['water', 'electricity', 'gas'].forEach(u => (U[u] && U[u].services || []).forEach(s => out.services.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: s.geometry }, properties: { id: s.id, u } })));
    ['water', 'electricity', 'gas'].forEach(u => (U[u] && U[u].nodes || []).forEach(n => out.nodes.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [n.lon, n.lat] }, properties: { id: n.id, u, s: n.subtype || '', lod: lodOf(n.id, 2) } })));
    CONF.forEach(c => out.conflicts.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [c.lon, c.lat] }, properties: { id: 'C:' + c.id, sev: c.severity || '', u: (c.utilities || []).join('/') } }));
    return out;
  }
  function lineFC(l) {
    return { type: 'Feature', geometry: { type: 'LineString', coordinates: l.geometry }, properties: { id: l.id, u: l.utility, lod: lodOf(l.id) } };
  }

  function addSourceAndLayers() {
    if (V.mapReady || !map || !map.isStyleLoaded || !map.isStyleLoaded()) return;
    const F = cityFeaturesByKind();
    const add = (id, data, type) => { if (!map.getSource(id)) map.addSource(id, { type: type || 'geojson', data: fc(data) }); };
    add('jay-site', F.site);
    add('jay-roads', F.roads); add('jay-water', F.water); add('jay-power', F.power); add('jay-gas', F.gas);
    add('jay-services', F.services); add('jay-nodes', F.nodes); add('jay-conflicts', F.conflicts);
    add('jay-water-areas', F.waterAreas); add('jay-parks', F.parks); add('jay-trees', F.trees);

    const has = id => !!map.getLayer(id);
    const layer = (id, spec) => { if (!has(id)) map.addLayer(spec); };
    layer('jay-site-fill', { id: 'jay-site-fill', type: 'fill', source: 'jay-site', paint: { 'fill-color': '#ff8c1a', 'fill-opacity': .045 } });
    layer('jay-site-line', { id: 'jay-site-line', type: 'line', source: 'jay-site', paint: { 'line-color': '#ffb020', 'line-width': 2.4, 'line-opacity': .95, 'line-dasharray': [4, 2] } });
    layer('jay-roads-line', { id: 'jay-roads-line', type: 'line', source: 'jay-roads', paint: { 'line-color': '#67788a', 'line-opacity': .72, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.4, 14, 3, 17, 7] } });
    layer('jay-water-areas-fill', { id: 'jay-water-areas-fill', type: 'fill', source: 'jay-water-areas', paint: { 'fill-color': '#1f7396', 'fill-opacity': .40, 'fill-outline-color': '#4cc9f0' } });
    layer('jay-parks-fill', { id: 'jay-parks-fill', type: 'fill', source: 'jay-parks', paint: { 'fill-color': '#25744c', 'fill-opacity': .34, 'fill-outline-color': '#4fd18b' } });
    layer('jay-water-line', { id: 'jay-water-line', type: 'line', source: 'jay-water', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#22b8cf', 'line-opacity': ['interpolate', ['linear'], ['zoom'], 15, ['case', ['==', ['get', 'lod'], 0], .94, .10], 18, .94], 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.6, 15, 3.4, 18, 6] } });
    layer('jay-power-line', { id: 'jay-power-line', type: 'line', source: 'jay-power', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#f59f00', 'line-opacity': ['interpolate', ['linear'], ['zoom'], 15, ['case', ['==', ['get', 'lod'], 0], .92, .10], 18, .92], 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.4, 15, 3.1, 18, 5.5] } });
    layer('jay-gas-line', { id: 'jay-gas-line', type: 'line', source: 'jay-gas', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#e64980', 'line-opacity': ['interpolate', ['linear'], ['zoom'], 15, ['case', ['==', ['get', 'lod'], 0], .92, .10], 18, .92], 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.4, 15, 3.1, 18, 5.5] } });
    layer('jay-services-line', { id: 'jay-services-line', type: 'line', source: 'jay-services', layout: { visibility: 'none' }, paint: { 'line-color': ['match', ['get', 'u'], 'water', '#22b8cf', 'electricity', '#f59f00', 'gas', '#e64980', '#aaa'], 'line-opacity': .55, 'line-width': 1.2, 'line-dasharray': [2, 2] } });
    layer('jay-nodes-circle', { id: 'jay-nodes-circle', type: 'circle', source: 'jay-nodes', paint: { 'circle-color': ['match', ['get', 'u'], 'water', '#22b8cf', 'electricity', '#f59f00', 'gas', '#e64980', '#aaa'], 'circle-opacity': ['interpolate', ['linear'], ['zoom'], 15, ['case', ['==', ['get', 'lod'], 0], 1, .10], 18, 1], 'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 2, 17, 4.5], 'circle-stroke-width': 1, 'circle-stroke-color': '#071018' } });
    layer('jay-conflicts-circle', { id: 'jay-conflicts-circle', type: 'circle', source: 'jay-conflicts', paint: { 'circle-color': ['match', ['get', 'sev'], 'بالا', '#ff3b4b', '#ff9f1c'], 'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 3.2, 17, 7], 'circle-stroke-width': 1.4, 'circle-stroke-color': '#fff' } });
    layer('jay-trees-circle', { id: 'jay-trees-circle', type: 'circle', source: 'jay-trees', minzoom: 14, paint: { 'circle-color': '#3fa56b', 'circle-radius': 2.3, 'circle-opacity': .75 } });

    /* Single, prioritized click handler for city assets. Telecom assets are
       handled by the v2 engine first; this only claims clicks that no
       telecom asset took. */
    function cityPickAt(e) {
      if (window.P2 && P2.mode) return false;
      if (!e || !e.point || V.losPick || M.active || S.draw) return false;
      const b = [[e.point.x - 8, e.point.y - 8], [e.point.x + 8, e.point.y + 8]];
      for (const l of ['eqp', 'tm', 'cab', 'mh', 'ch']) {
        if (map.getLayer(l) && map.queryRenderedFeatures(b, { layers: [l] }).length) return true;
      }
      if (S.activeTool === 'cut') {
        const cutOrder = [
          ['jay-water-line', f => f.properties.id],
          ['jay-power-line', f => f.properties.id],
          ['jay-gas-line', f => f.properties.id],
          ['jay-services-line', f => f.properties.id],
        ];
        for (const [lid, getId] of cutOrder) {
          if (!map.getLayer(lid)) continue;
          const hits = map.queryRenderedFeatures(b, { layers: [lid] });
          if (!hits.length) continue;
          const id = getId(hits[0]);
          if (id && byId.has(id)) {
            V.clickGuard = performance.now();
            if (typeof selectCityForFailure === 'function') selectCityForFailure(id, false);
            else select(id, false);
            return true;
          }
        }
      }
      const order = [
        ['jay-conflicts-circle', f => f.properties.id || null],
        ['jay-nodes-circle', f => f.properties.id],
        ['jay-water-line', f => f.properties.id],
        ['jay-power-line', f => f.properties.id],
        ['jay-gas-line', f => f.properties.id],
        ['jay-roads-line', f => f.properties.id],
        ['jay-water-areas-fill', f => f.properties.id],
        ['jay-parks-fill', f => f.properties.id],
      ];
      for (const [lid, getId] of order) {
        if (!map.getLayer(lid)) continue;
        const hits = map.queryRenderedFeatures(b, { layers: [lid] });
        if (!hits.length) continue;
        // Several networks can share the same OSM node. Prefer the first
        // active utility so a filtered network wins; otherwise water wins.
        if (lid === 'jay-nodes-circle') {
          const pri = UORDER.filter(u => u !== 'telecom');
          hits.sort((a, b) => pri.indexOf(a.properties.u) - pri.indexOf(b.properties.u));
        }
        const id = getId(hits[0]);
        if (id && byId.has(id)) {
          V.clickGuard = performance.now();
          select(id, false);
          return true;
        }
      }
      return false;
    }
    function _cutSegDist(px, py, ax, ay, bx, by) {
      const dx = bx - ax, dy = by - ay, d = dx * dx + dy * dy;
      let t = d ? ((px - ax) * dx + (py - ay) * dy) / d : 0;
      t = Math.max(0, Math.min(1, t));
      return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
    }
    function _cutFeatureDist(p, f) {
      try {
        const g = f.geometry; if (!g) return 999;
        const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [[g.coordinates]];
        let best = 999;
        for (const line of lines) {
          for (let i = 1; i < line.length; i++) {
            const a = map.project(line[i - 1]), b = map.project(line[i]);
            best = Math.min(best, _cutSegDist(p.x, p.y, a.x, a.y, b.x, b.y));
          }
        }
        return best;
      } catch (_) { return 999; }
    }
    function cityCutPick(e) {
      if (!e || !e.point || V.losPick || M.active || S.draw || S.activeTool !== 'cut') return false;
      const b = [[e.point.x - 8, e.point.y - 8], [e.point.x + 8, e.point.y + 8]];
      const layers = ['cab', 'ch', 'jay-water-line', 'jay-power-line', 'jay-gas-line', 'jay-services-line'].filter(id => map.getLayer(id));
      const hits = map.queryRenderedFeatures(b, { layers });
      const cand = [], seen = new Set();
      for (const f of hits) {
        const p = f.properties || {}, lid = f.layer.id;
        let id = null, kind = null;
        if (lid === 'cab' && p.i != null) { id = 'CAB:' + p.i; kind = 'cable'; }
        else if (lid === 'ch') {
          const ci = (usage.get(p.id) || [])[0];
          if (ci != null) { id = 'CAB:' + ci; kind = 'cable'; }
        } else if (p.id && CITY_ASSET.has(p.id)) { id = p.id; kind = 'city'; }
        if (!id || seen.has(id)) continue;
        seen.add(id);
        cand.push({ id, kind, d: _cutFeatureDist(e.point, f) });
      }
      if (!cand.length) return false;
      cand.sort((a, b) => a.d - b.d);
      const now = performance.now();
      let idx = 0;
      const ll = e.lngLat || (map.unproject(e.point));
      if (V.cutCycle && now - V.cutCycle.t < 1800 &&
          Math.abs(ll.lng - V.cutCycle.lng) < 4e-6 && Math.abs(ll.lat - V.cutCycle.lat) < 4e-6) {
        idx = (V.cutCycle.i + 1) % cand.length;
      }
      V.cutCycle = { lng: ll.lng, lat: ll.lat, i: idx, t: now };
      const pick = cand[idx];
      V.clickGuard = now;
      if (pick.kind === 'cable') selectCableForFailure(pick.id, false);
      else selectCityForFailure(pick.id, false);
      if (cand.length > 1) toast(`دارایی ${nf(idx + 1, 0)} از ${nf(cand.length, 0)} · برای دارایی بعدی دوباره کلیک کنید.`);
      return true;
    }
    window.JAY.pickCityCut = cityCutPick;
    window.JAY.pickAt = cityPickAt;
    map.on('click', e => { try { cityPickAt(e); } catch (_) {} });
    applyUtilityFilter(false);
    V.mapReady = true;
  }

  if (map.loaded()) addSourceAndLayers();
  else map.once('load', addSourceAndLayers);
  [300, 900, 1800, 3200].forEach(ms => setTimeout(() => { try { addSourceAndLayers(); } catch (e) { console.warn('[JAY] layer init retry', e); } }, ms));
  map.on('click', e => {
    if (window.P2 && P2.mode) return;
    if (!V.losPick) return;
    setLosPoint(e.lngLat.lng, e.lngLat.lat);
  });

  /* ---------------- 3D city layers ---------------- */
  const jayRoot = new THREE.Group();
  jayRoot.name = 'jay-city';
  world.add(jayRoot);
  try {
    if (CITY.district && CITY.district.coordinates && CITY.district.coordinates[0]) {
      const pts = CITY.district.coordinates[0].map(p => {
        const [x, z] = ll2loc(p[0], p[1]);
        return new THREE.Vector3(x, 1.4, z);
      });
      const line = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: 0xffb020, transparent: true, opacity: .95, depthTest: false })
      );
      line.name = 'site-boundary';
      line.renderOrder = 40;
      jayRoot.add(line);
    }
  } catch (_) {}
  const G3 = {
    roads: new THREE.Group(), water: new THREE.Group(), power: new THREE.Group(), gas: new THREE.Group(),
    nodes: new THREE.Group(), services: new THREE.Group(), conflicts: new THREE.Group(),
    areas: new THREE.Group(), trees: new THREE.Group(), los: new THREE.Group(), footprints: new THREE.Group(),
  };
  Object.keys(G3).forEach(k => { G3[k].name = 'jay-' + k; jayRoot.add(G3[k]); V.groups[k] = G3[k]; });
  window.JAY.pick3DTargets = () => [G3.water, G3.power, G3.gas, G3.services, G3.nodes, G3.conflicts].filter(g => g && g.visible);
  const utilRoot = new THREE.Group(); jayRoot.add(utilRoot);
  utilRoot.add(G3.water, G3.power, G3.gas, G3.nodes, G3.services);
  const DEPTH_BASE = 5;

  function linePositions(lines, useDepth) {
    const P = [], C = [], segIds = [];
    lines.forEach(l => {
      const pts = (l.geometry || []).map(p => ll2loc(p[0], p[1]));
      const y = useDepth ? -((l.depth == null ? 1.5 : l.depth) * DEPTH_SCALE) : (l.y == null ? 0.1 : l.y);
      const col = new THREE.Color(UCOL[l.utility] || '#aaa');
      for (let i = 1; i < pts.length; i++) {
        P.push(pts[i - 1][0], y, pts[i - 1][1], pts[i][0], y, pts[i][1]);
        C.push(col.r, col.g, col.b, col.r, col.g, col.b);
        segIds.push(l.id);
      }
    });
    return { P, C, segIds };
  }
  function addLineGroup(group, lines, useDepth, colorOverride) {
    if (!lines.length) return null;
    const { P, C, segIds } = linePositions(lines, useDepth);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    if (C.length) g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
    const m = new THREE.LineBasicMaterial({ color: colorOverride || 0xffffff, vertexColors: !colorOverride, transparent: true, opacity: .92 });
    const mesh = new THREE.LineSegments(g, m);
    mesh.renderOrder = 3;
    mesh.userData.segIds = segIds;
    group.add(mesh);
    return mesh;
  }

  function buildRoads3D() {
    const P = [], N = [];
    const addQuad = (a, b, w) => {
      const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1;
      const nx = -dz / L * w / 2, nz = dx / L * w / 2, y = .028;
      const ax = a[0] + nx, az = a[1] + nz, bx = b[0] + nx, bz = b[1] + nz;
      const cx = b[0] - nx, cz = b[1] - nz, ex = a[0] - nx, ez = a[1] - nz;
      P.push(ax, y, az, bx, y, bz, cx, y, cz, ax, y, az, cx, y, cz, ex, y, ez);
      for (let i = 0; i < 6; i++) N.push(0, 1, 0);
    };
    ROADS.forEach(r => {
      const pts = r.line.map(p => ll2loc(p[0], p[1]));
      for (let i = 1; i < pts.length; i++) addQuad(pts[i - 1], pts[i], r.width || 7);
    });
    if (!P.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    const m = new THREE.MeshStandardMaterial({ color: 0x4f5d6b, roughness: 1, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2 });
    const mesh = new THREE.Mesh(g, m); mesh.receiveShadow = true; G3.roads.add(mesh);
  }

  function buildAreas3D() {
    const mk = (ring, color, opacity) => {
      try {
        const pts = ring.slice(0, -1).map(p => ll2loc(p[0], p[1]));
        if (pts.length < 3) return;
        const shape = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1])));
        const g = new THREE.ShapeGeometry(shape); g.rotateX(-Math.PI / 2);
        const m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false });
        const mesh = new THREE.Mesh(g, m); mesh.position.y = .018; G3.areas.add(mesh);
      } catch (_) {}
    };
    WATERS.forEach(w => mk(w.ring, 0x1f7396, .38));
    PARKS.forEach(p => mk(p.ring, 0x25744c, .32));
  }

  function buildTrees3D() {
    if (!TREES.length) return;
    const geo = new THREE.ConeGeometry(1.7, 5.2, 6);
    const mat = new THREE.MeshStandardMaterial({ color: 0x3fa56b, roughness: .9 });
    const im = new THREE.InstancedMesh(geo, mat, TREES.length);
    const d = new THREE.Object3D();
    TREES.forEach((p, i) => { const q = ll2loc(p[0], p[1]); d.position.set(q[0], 2.6, q[1]); d.updateMatrix(); im.setMatrixAt(i, d.matrix); });
    im.instanceMatrix.needsUpdate = true; G3.trees.add(im);
  }

  function buildUtilities3D() {
    ['water', 'electricity', 'gas'].forEach(u => {
      const gkey = u === 'electricity' ? 'power' : u;
      addLineGroup(G3[gkey], (U[u] && U[u].lines) || [], true, new THREE.Color(UCOL[u]).getHex());
      const nodes = (U[u] && U[u].nodes) || [];
      if (nodes.length) {
        const ng = new THREE.Group(); ng.name = 'jay-nodes-' + u; G3.nodes.add(ng);
        const geo = new THREE.CylinderGeometry(.62, .62, 1.35, 8);
        const mat = new THREE.MeshStandardMaterial({ color: UCOL[u], roughness: .55, metalness: .15 });
        const im = new THREE.InstancedMesh(geo, mat, nodes.length);
        const d = new THREE.Object3D();
        nodes.forEach((n, i) => {
          const q = ll2loc(n.lon, n.lat); d.position.set(q[0], -((n.depth == null ? 1.3 : n.depth) * DEPTH_SCALE), q[1]);
          d.updateMatrix(); im.setMatrixAt(i, d.matrix);
        });
        im.instanceMatrix.needsUpdate = true; ng.add(im);
        im.userData.ids = nodes.map(n => n.id);
        im.userData.kind = 'utility-node';
        V['nodes_' + u] = ng;
      }
      const svc = ((U[u] && U[u].services) || []).map(s => ({ geometry: s.geometry, utility: u, y: .12 }));
      const sg = new THREE.Group(); sg.name = 'jay-services-' + u; G3.services.add(sg);
      addLineGroup(sg, svc, false, new THREE.Color(UCOL[u]).getHex());
      V['services_' + u] = sg;
    });
    G3.services.visible = false;
    utilRoot.scale.y = DEPTH_SCALE / DEPTH_BASE;
  }

  function buildConflicts3D() {
    if (!CONF.length) return;
    const geo = new THREE.SphereGeometry(.75, 10, 8);
    const mat = new THREE.MeshBasicMaterial({ color: 0xff4d5e });
    const im = new THREE.InstancedMesh(geo, mat, CONF.length);
    const d = new THREE.Object3D();
    CONF.forEach((c, i) => { const q = ll2loc(c.lon, c.lat); d.position.set(q[0], .9, q[1]); d.updateMatrix(); im.setMatrixAt(i, d.matrix); });
    im.instanceMatrix.needsUpdate = true; G3.conflicts.add(im);
    im.userData.ids = CONF.map(c => 'C:' + c.id);
    im.userData.kind = 'conflict';
    // thin vertical beacons
    const P = [];
    CONF.forEach(c => { const q = ll2loc(c.lon, c.lat); P.push(q[0], .1, q[1], q[0], 4.5, q[1]); });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    G3.conflicts.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xff9f1c, transparent: true, opacity: .65 })));
  }

  function buildFootprints() {
    G3.footprints.clear();
    const P = [], N = [];
    (BLD || []).forEach(b => {
      const pts = b.pts || [];
      if (pts.length < 4) return;
      const y = .045;
      for (let i = 1; i < pts.length - 1; i++) {
        P.push(pts[0][0], y, -pts[0][1], pts[i][0], y, -pts[i][1], pts[i + 1][0], y, -pts[i + 1][1]);
        for (let k = 0; k < 3; k++) N.push(0, 1, 0);
      }
    });
    if (!P.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    const m = new THREE.MeshBasicMaterial({ color: 0x60758c, transparent: true, opacity: .82, side: THREE.DoubleSide });
    G3.footprints.add(new THREE.Mesh(g, m));
    G3.footprints.visible = V.lod === 'low';
  }

  buildRoads3D(); buildAreas3D(); buildTrees3D(); buildUtilities3D(); buildConflicts3D(); buildFootprints();

  // Rebuild footprints whenever the v2 building renderer replaces BLD.
  try {
    const _setBuildings = window.setBuildings || setBuildings;
    window.setBuildings = function (list, src) {
      _setBuildings(list, src);
      setTimeout(() => { buildFootprints(); applyLOD(V.lod); }, 0);
    };
  } catch (_) {}

  /* ---------------- utility filter ---------------- */
  function mapVis(id, on) {
    try { if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); } catch (_) {}
  }
  function applyUtilityFilter(updateChips) {
    const A = V.active;
    mapVis('jay-water-line', A.has('water') && $('lCityWater') && $('lCityWater').checked !== false);
    mapVis('jay-power-line', A.has('electricity') && $('lCityPower') && $('lCityPower').checked !== false);
    mapVis('jay-gas-line', A.has('gas') && $('lCityGas') && $('lCityGas').checked !== false);
    mapVis('jay-services-line', $('lCitySvc') && $('lCitySvc').checked);
    mapVis('jay-nodes-circle', A.size > 0 && $('lCityNodes') && $('lCityNodes').checked !== false);
    mapVis('jay-conflicts-circle', $('lCityConflict') && $('lCityConflict').checked !== false);
    mapVis('jay-roads-line', $('lCityRoad') && $('lCityRoad').checked !== false);
    mapVis('jay-water-areas-fill', $('lCityWaterPoly') && $('lCityWaterPoly').checked !== false);
    mapVis('jay-parks-fill', $('lCityWaterPoly') && $('lCityWaterPoly').checked !== false);
    mapVis('jay-trees-circle', $('lCityTrees') && $('lCityTrees').checked !== false);

    G3.water.visible = A.has('water');
    G3.power.visible = A.has('electricity');
    G3.gas.visible = A.has('gas');
    ['water', 'electricity', 'gas'].forEach(u => {
      if (V['nodes_' + u]) V['nodes_' + u].visible = A.has(u);
      if (V['services_' + u]) V['services_' + u].visible = A.has(u) && !!($('lCitySvc') && $('lCitySvc').checked);
    });
    try {
      if (map.getLayer('jay-nodes-circle')) map.setFilter('jay-nodes-circle', ['in', ['get', 'u'], ['literal', [...A].filter(u => u !== 'telecom')]]);
    } catch (_) {}
    G3.nodes.visible = A.size > 0 && (!($('lCityNodes')) || $('lCityNodes').checked);
    G3.services.visible = !!($('lCitySvc') && $('lCitySvc').checked);
    G3.conflicts.visible = !($('lCityConflict')) || $('lCityConflict').checked;
    G3.roads.visible = !($('lCityRoad')) || $('lCityRoad').checked;
    G3.areas.visible = !($('lCityWaterPoly')) || $('lCityWaterPoly').checked;
    G3.trees.visible = !($('lCityTrees')) || $('lCityTrees').checked;

    // Telecom layers are owned by the v2 runtime. Toggle them with the chip.
    const tOn = A.has('telecom');
    ['ch', 'cab', 'mh', 'tm', 'eq', 'eqp'].forEach(id => mapVis(id, tOn));
    ['ch', 'cab', 'term', 'eq'].forEach(k => { if (G[k]) G[k].visible = tOn; });
    if (G.ug) G.ug.visible = tOn;
    if (updateChips !== false) {
      document.querySelectorAll('#utilityChips button').forEach(b => b.classList.toggle('on', A.has(b.dataset.u)));
    }
  }

  $('utilityChips') && $('utilityChips').querySelectorAll('button').forEach(b => {
    b.onclick = () => {
      const u = b.dataset.u;
      if (V.active.size === UORDER.length) { V.active = new Set([u]); }
      else if (V.active.size === 1 && V.active.has(u)) { V.active = new Set(UORDER); }
      else if (V.active.has(u)) { if (V.active.size > 1) V.active.delete(u); }
      else { V.active.add(u); }
      applyUtilityFilter(true);
      renderUtilitiesPanel();
      const label = V.active.size === UORDER.length ? 'همهٔ شبکه‌ها' : [...V.active].map(x => UNAME[x]).join('، ');
      toast('نمایش: ' + label);
    };
  });

  ['lCityRoad', 'lCityWater', 'lCityPower', 'lCityGas', 'lCitySvc', 'lCityNodes', 'lCityConflict', 'lCityWaterPoly', 'lCityTrees']
    .forEach(id => { const el = $(id); if (el) el.addEventListener('change', () => applyUtilityFilter(false)); });

  /* ---------------- depth scaling ---------------- */
  const vex = $('vex');
  if (vex) vex.addEventListener('input', () => {
    if (utilRoot) utilRoot.scale.y = (DEPTH_SCALE || 5) / DEPTH_BASE;
  });

  /* ---------------- building LOD ---------------- */
  function applyLOD(level) {
    V.lod = level;
    const show = level !== 'off';
    if (typeof blMesh !== 'undefined' && blMesh) blMesh.visible = show && level !== 'low';
    G3.footprints.visible = show && level === 'low';
    if (G && G.bld) G.bld.visible = show;
    if (G && G.eq) G.eq.visible = show && level !== 'low';
    if (G && G.tree) G.tree.visible = show && level === 'full';
    if (G && G.road) G.road.visible = show;
    if (G3.roads) G3.roads.visible = show && (!(document.getElementById('lCityRoad')) || $('lCityRoad').checked);
    if (G3.areas) G3.areas.visible = show && (!(document.getElementById('lCityWaterPoly')) || $('lCityWaterPoly').checked);
    if (G3.trees) G3.trees.visible = show && level !== 'low' && (!(document.getElementById('lCityTrees')) || $('lCityTrees').checked);
    if (level === 'low' && typeof bMat !== 'undefined' && bMat) bMat.opacity = .8;
    if (level === 'full' && $('bop')) { try { bMat.opacity = +$('bop').value; } catch (_) {} }
    const el = $('jayLod'); if (el && el.value !== level) el.value = level;
  }
  const lod = $('jayLod'); if (lod) lod.onchange = () => applyLOD(lod.value);

  /* ---------------- dashboard ---------------- */
  const dashStats = () => {
    const c = META.counts || {};
    const utilCount = (u, k) => ((U[u] && U[u][k]) || []).length;
    return [
      ['ساختمان‌ها', c.buildings || BLDG.length],
      ['معابر محدوده', c.roads || ROADS.length],
      ['منهول مخابرات', (typeof MH !== 'undefined' ? MH.length : utilCount('telecom', 'nodes'))],
      ['کانال مخابرات', (typeof CH !== 'undefined' ? CH.length : utilCount('telecom', 'lines'))],
      ['خط آب', utilCount('water', 'lines')], ['خط برق', utilCount('electricity', 'lines')],
      ['خط گاز', utilCount('gas', 'lines')], ['تداخل زیرساختی', CONF.length],
    ];
  };
  function renderDashboard() {
    const el = $('jayDash'); if (!el) return;
    const stats = dashStats();
    const qa = QA.utilities || {};
    const rows = stats.map(([k, v]) => `<div class="jay-stat"><small>${k}</small><b>${nf(v, 0)}</b></div>`).join('');
    const cards = ['telecom', 'water', 'electricity', 'gas'].map(u => {
      const q = qa[u] || {};
      const isTel = u === 'telecom';
      const lines = isTel && typeof CH !== 'undefined' ? CH.length : (q.lines || 0);
      const nodes = isTel && typeof MH !== 'undefined' ? MH.length + (typeof TM !== 'undefined' ? TM.length : 0) : (q.nodes || 0);
      const km = isTel && typeof CH !== 'undefined' ? CH.reduce((a, c) => a + (c.len || 0), 0) / 1000 : (q.length_km || 0);
      return `<div class="jay-util-card" style="--uc:${UCOL[u]}"><div class="jay-util-head"><b>${UNAME[u]}</b></div>
        <div class="jay-util-nums"><span>خط <b>${nf(lines, 0)}</b></span><span>گره <b>${nf(nodes, 0)}</b></span><span>طول <b>${nf(km, 1)} km</b></span></div>
        <div class="jay-util-bar"><i style="width:${Math.min(100, Math.max(4, km / 35 * 100))}%"></i></div></div>`;
    }).join('');
    const sev = CONF.reduce((a, c) => { a[c.severity || '—'] = (a[c.severity || '—'] || 0) + 1; return a; }, {});
    el.innerHTML = `<div class="jay-stats">${rows}</div>
      <div class="jay-section-title">شبکه‌ها</div><div class="jay-util-grid">${cards}</div>
      <div class="jay-section-title">هشدارها و اقدام‌های سریع</div>
      <div class="jay-alert"><b>${nf(CONF.length, 0)}</b> تداخل/حریم ثبت‌شده <span>${Object.entries(sev).map(([k, v]) => k + ': ' + v).join(' · ')}</span></div>
      <p class="hint">${META.telecom_note || ''}</p>
      <div class="btns"><button data-jay-tool="utilities" class="pri">مدیریت شبکه‌ها</button><button data-jay-tool="conflicts">بررسی تداخل</button><button data-jay-tool="los">تحلیل LOS</button><button data-jay-tool="layers">لایه‌ها</button></div>
      <div class="jay-src">منبع زمینه: OpenStreetMap (ODbL) · شبکه‌های مخابرات، آب، برق و گاز مختص شهرک علمی تحقیقاتی اصفهان</div>`;
    el.querySelectorAll('[data-jay-tool]').forEach(b => b.onclick = () => openTool(b.dataset.jayTool));
  }

  /* ---------------- utilities panel ---------------- */
  function renderUtilitiesPanel() {
    const s = $('jayUtilStats'); if (!s) return;
    const qa = QA.utilities || {};
    s.innerHTML = ['telecom', 'water', 'electricity', 'gas'].map(u => {
      const q = qa[u] || {};
      const lines = u === 'telecom' && typeof CH !== 'undefined' ? CH.length : (q.lines || 0);
      const nodes = u === 'telecom' && typeof MH !== 'undefined' ? MH.length + (typeof TM !== 'undefined' ? TM.length : 0) : (q.nodes || 0);
      return `<span style="border-color:${UCOL[u]}">${UNAME[u]} <b>${nf(lines, 0)}</b> خط / <b>${nf(nodes, 0)}</b> گره</span>`;
    }).join('');
    const t = $('jayUtilToggles');
    if (t) {
      t.innerHTML = ['telecom', 'water', 'electricity', 'gas'].map(u =>
        `<button data-ju="${u}" class="${V.active.has(u) ? 'on' : ''}" style="--uc:${UCOL[u]}"><i></i>${UNAME[u]}<small>${V.active.has(u) ? 'روشن' : 'خاموش'}</small></button>`).join('');
      t.querySelectorAll('[data-ju]').forEach(b => b.onclick = () => {
        const u = b.dataset.ju;
        if (V.active.has(u) && V.active.size > 1) V.active.delete(u); else V.active.add(u);
        applyUtilityFilter(true); renderUtilitiesPanel();
      });
    }
    const note = $('jayUtilNote');
    if (note) {
      note.innerHTML = `<b>یادداشت داده:</b> شبکهٔ مخابرات مختص همین محدوده و بر پایهٔ گراف معابر OSM مدل‌سازی شده است. آب، برق و گاز نیز روی معابر OSM مدل‌سازی شده‌اند.`;
    }
  }
  ['jayUtilAll', 'jayUtilNone', 'jayUtilFit'].forEach(id => {
    const b = $(id); if (!b) return;
    b.onclick = () => {
      if (id === 'jayUtilAll') V.active = new Set(UORDER);
      else if (id === 'jayUtilNone') V.active = new Set(['telecom']);
      else if (id === 'jayUtilFit') { fitAll(); return; }
      applyUtilityFilter(true); renderUtilitiesPanel();
    };
  });

  /* ---------------- conflicts panel ---------------- */
  function conflictPairs() {
    const m = new Map();
    CONF.forEach(c => { const k = (c.utilities || []).slice().sort().join('+'); m.set(k, (m.get(k) || 0) + 1); });
    return m;
  }
  function renderConflictsPanel() {
    const f = $('jayConflictFilter'), s = $('jayConflictStats'), l = $('jayConflictList');
    if (!f || !s || !l) return;
    const pairs = conflictPairs();
    f.innerHTML = `<button data-cf="all" class="${V.conflictFilter.has('all') ? 'on' : ''}">همه <small>${CONF.length}</small></button>` +
      [...pairs.entries()].map(([k, v]) => `<button data-cf="${k}" class="${V.conflictFilter.has(k) ? 'on' : ''}">${k.split('+').map(u => UNAME[u] || u).join(' / ')} <small>${v}</small></button>`).join('');
    f.querySelectorAll('[data-cf]').forEach(b => b.onclick = () => {
      const k = b.dataset.cf;
      if (k === 'all') V.conflictFilter = new Set(['all']);
      else V.conflictFilter = new Set([k]);
      renderConflictsPanel();
    });
    const list = CONF.filter(c => V.conflictFilter.has('all') || V.conflictFilter.has((c.utilities || []).slice().sort().join('+')));
    s.innerHTML = `<span>نمایش <b>${nf(list.length, 0)}</b></span><span>بالا <b>${nf(list.filter(c => c.severity === 'بالا').length, 0)}</b></span><span>متوسط <b>${nf(list.filter(c => c.severity !== 'بالا').length, 0)}</b></span>`;
    l.innerHTML = list.map(c => `<div data-cid="${c.id}" class="${c.severity === 'بالا' ? 'bad' : ''}"><b>${c.id} · ${(c.utilities || []).map(u => UNAME[u] || u).join(' / ')}</b><span class="res-meta">${c.clearance_m} m · ${c.severity}</span></div>`).join('') || '<div class="muted" style="padding:8px">موردی نیست.</div>';
    l.querySelectorAll('[data-cid]').forEach(d => d.onclick = () => select('C:' + d.dataset.cid, true));
  }

  /* ---------------- LOS ---------------- */
  const losRay = new THREE.Raycaster();
  const losGeo = new THREE.BufferGeometry();
  let losLine = null, losMarkers = [];
  function setLosPoint(lon, lat) {
    if (V.losPick === 'src') V.losSrc = [lon, lat];
    else if (V.losPick === 'dst') V.losDst = [lon, lat];
    V.losPick = null;
    try { map.getCanvas().style.cursor = ''; ren.domElement.style.cursor = ''; } catch (_) {}
    renderLosPanel();
    if (V.losSrc && V.losDst) runLOS();
  }
  function renderLosPanel() {
    const i = $('jayLosInfo'); if (!i) return;
    i.innerHTML = `<div class="kv"><span>مبدأ</span><b>${V.losSrc ? V.losSrc[0].toFixed(6) + ' , ' + V.losSrc[1].toFixed(6) : 'انتخاب نشده'}</b></div>
      <div class="kv"><span>مقصد</span><b>${V.losDst ? V.losDst[0].toFixed(6) + ' , ' + V.losDst[1].toFixed(6) : 'انتخاب نشده'}</b></div>`;
  }
  function makeLosLine(src, dst, blocked) {
    G3.los.clear();
    const a = ll2loc(src[0], src[1]), b = ll2loc(dst[0], dst[1]);
    const h = Math.max(0.2, +($('jayLosH') && $('jayLosH').value || V.losH) || 1.7);
    const P = [a[0], h, a[1], b[0], h, b[1]];
    losGeo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    const m = new THREE.LineBasicMaterial({ color: blocked ? 0xff3b4b : 0x38d39f, transparent: true, opacity: .98 });
    losLine = new THREE.Line(losGeo, m); G3.los.add(losLine);
    [[a, h], [b, h]].forEach(([p, y]) => {
      const s = new THREE.Mesh(new THREE.SphereGeometry(2.2, 10, 8), new THREE.MeshBasicMaterial({ color: blocked ? 0xff3b4b : 0x38d39f }));
      s.position.set(p[0], y, p[1]); G3.los.add(s); losMarkers.push(s);
    });
    // Map line
    try {
      const src2 = map.getSource('jay-los');
      if (!src2) map.addSource('jay-los', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      if (!map.getLayer('jay-los-line')) map.addLayer({ id: 'jay-los-line', type: 'line', source: 'jay-los', filter: ['==', '$type', 'LineString'], paint: { 'line-color': blocked ? '#ff3b4b' : '#38d39f', 'line-width': 3, 'line-dasharray': [2, 1] } });
      if (!map.getLayer('jay-los-point')) map.addLayer({ id: 'jay-los-point', type: 'circle', source: 'jay-los', filter: ['==', '$type', 'Point'], paint: { 'circle-color': blocked ? '#ff3b4b' : '#38d39f', 'circle-radius': 6, 'circle-stroke-width': 2, 'circle-stroke-color': '#fff' } });
      const lc2 = blocked ? '#ff3b4b' : '#38d39f';
      map.setPaintProperty('jay-los-line', 'line-color', lc2);
      map.setPaintProperty('jay-los-point', 'circle-color', lc2);
      map.getSource('jay-los').setData({ type: 'FeatureCollection', features: [
        { type: 'Feature', geometry: { type: 'LineString', coordinates: [src, dst] }, properties: {} },
        { type: 'Feature', geometry: { type: 'Point', coordinates: src }, properties: {} },
        { type: 'Feature', geometry: { type: 'Point', coordinates: dst }, properties: {} },
      ] });
    } catch (_) {}
  }
  function runLOS() {
    if (!V.losSrc || !V.losDst) { toast('ابتدا مبدأ و مقصد را انتخاب کنید.'); return; }
    const a = ll2loc(V.losSrc[0], V.losSrc[1]), b = ll2loc(V.losDst[0], V.losDst[1]);
    const h = Math.max(0.2, +($('jayLosH') && $('jayLosH').value || 1.7) || 1.7);
    const src = new THREE.Vector3(a[0], h, a[1]), dst = new THREE.Vector3(b[0], h, b[1]);
    const dist = src.distanceTo(dst);
    let blocked = false, hits = [];
    if (typeof blMesh !== 'undefined' && blMesh) {
      const dir = dst.clone().sub(src).normalize();
      losRay.set(src, dir); losRay.far = dist;
      hits = losRay.intersectObject(blMesh, false).filter(q => q.distance > 2 && q.distance < dist - 2);
      blocked = hits.length > 0;
    }
    makeLosLine(V.losSrc, V.losDst, blocked);
    const nearest = hits.length ? hits[0] : null;
    const res = $('jayLosRes');
    if (res) {
      res.innerHTML = `<div class="out ${blocked ? 'cable-picked' : ''}"><b>${blocked ? 'خط دید مسدود است' : 'خط دید باز است'}</b>
        <div class="kv"><span>فاصله</span><b>${fm(dist, ' m')}</b></div>
        <div class="kv"><span>ارتفاع نقاط</span><b>${fm(h, ' m')}</b></div>
        <div class="kv"><span>تعداد موانع</span><b>${nf(hits.length, 0)}</b></div>
        <div class="kv"><span>اولین مانع</span><b>${nearest ? fm(nearest.distance, ' m') : '—'}</b></div>
        <p class="hint">${blocked ? 'ساختمان/حجم در مسیر خط دید قرار دارد.' : 'در محدودهٔ مدل سه‌بعدی مانعی یافت نشد.'}</p></div>`;
    }
    V.losH = h;
    toast(blocked ? 'LOS: مسدود' : 'LOS: باز');
  }
  const ls = $('jayLosSrc'), ld = $('jayLosDst'), lr = $('jayLosRun'), lc = $('jayLosClear');
  function pickMode(m) {
    V.losPick = m;
    map.getCanvas().style.cursor = 'crosshair';
    ren.domElement.style.cursor = 'crosshair';
    toast(m === 'src' ? 'روی نقشه یا مدل، مبدأ را کلیک کنید.' : 'روی نقشه یا مدل، مقصد را کلیک کنید.');
  }
  if (ls) ls.onclick = () => pickMode('src');
  if (ld) ld.onclick = () => pickMode('dst');
  if (lr) lr.onclick = runLOS;
  if (lc) lc.onclick = () => {
    V.losSrc = V.losDst = V.losPick = null; G3.los.clear(); losMarkers = [];
    try { const s = map.getSource('jay-los'); if (s) s.setData({ type: 'FeatureCollection', features: [] }); } catch (_) {}
    const r = $('jayLosRes'); if (r) r.innerHTML = '';
    renderLosPanel(); toast('LOS پاک شد.');
  };
  // 3D click picking for LOS
  ren.domElement.addEventListener('click', ev => {
    if (window.P2 && P2.mode) return;
    if (!V.losPick) return;
    const rect = ren.domElement.getBoundingClientRect();
    const mouse = new THREE.Vector2(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
    losRay.setFromCamera(mouse, cam);
    let p = null;
    if (typeof blMesh !== 'undefined' && blMesh) {
      const hits = losRay.intersectObject(blMesh, false);
      if (hits.length) p = hits[0].point.clone();
    }
    if (!p) {
      const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
      const out = new THREE.Vector3();
      if (losRay.ray.intersectPlane(plane, out)) p = out;
    }
    if (!p) return;
    const ll = loc2ll(p.x, p.z);
    setLosPoint(ll[0], ll[1]);
  });

  /* ---------------- city info ---------------- */
  function row(k, v) { return `<tr><td>${k}</td><td>${v == null || v === '' ? '—' : v}</td></tr>`; }
  function cityInfo(f) {
    const p = f.properties || {}, k = p.kind;
    if (k === 'conflict') {
      const c = p.conflict || {};
      return {
        title: 'تداخل ' + c.id, badge: c.severity || 'تداخل', badgeClass: c.severity === 'بالا' ? 'bd' : 'wn',
        chips: [['شبکه‌ها', (c.utilities || []).map(u => UNAME[u] || u).join(' / ')], ['فاصله عمودی', fm(c.clearance_m, ' m')], ['شدت', c.severity], ['شناسه', c.id]],
        tabs: [['خلاصه', row('نوع', 'تداخل زیرساختی') + row('شبکه‌ها', (c.utilities || []).map(u => UNAME[u] || u).join(' / ')) + row('شدت', c.severity) + row('قاعده', c.rule)],
          ['فنی', row('فاصله عمودی', fm(c.clearance_m, ' m')) + row('عارضه اول', c.asset_a) + row('عارضه دوم', c.asset_b) + row('مختصات', c.lon + ' , ' + c.lat)],
          ['اقدام', 'برای بررسی، عارضه‌های درگیر را از فهرست جست‌وجو باز کنید.']],
        extra: '<button data-act="jay" data-x="conflict">نمایش در فهرست تداخل</button>',
      };
    }
    if (k === 'utility-line' || k === 'utility-node' || k === 'utility-service') {
      const u = p.utility, lab = UNAME[u] || u;
      const chips = k === 'utility-line' ? [['شبکه', lab], ['نوع', p.subtype], ['طول', fm(p.length, ' m')], ['عمق', fm(p.depth, ' m')]]
        : k === 'utility-node' ? [['شبکه', lab], ['نوع', p.subtype], ['عمق', fm(p.depth, ' m')], ['درجه', p.degree]]
          : [['شبکه', lab], ['نوع', 'انشعاب'], ['ساختمان', p.building], ['گره', p.node]];
      const tech = Object.entries(p.attrs || {}).map(([a, b]) => row(a, b)).join('') || '—';
      const cutStatus = !!(S && S.cityCut && S.cityCut.lineId === p.id);
      const cutAction = (k === 'utility-line' || k === 'utility-service') ? '<button data-act="jay" data-x="cut" class="danger">قطع و تحلیل</button>' : '';
      return {
        title: p.name || p.id, badge: lab, badgeClass: u === 'telecom' ? 'ok' : 'wn', chips,
        tabs: [['خلاصه', row('شناسه', p.id) + row('شبکه', lab) + row('نوع', p.subtype) + row('وضعیت', cutStatus ? '<span class="bad">قطع در تحلیل</span>' : 'در مدار')],
          ['فنی', tech], ['شبکه', row('مبدأ', p.from) + row('مقصد', p.to) + row('ساختمان', p.building) + row('گره', p.node)]],
        extra: (k === 'utility-node' ? '<button data-act="jay" data-x="los-src">مبدأ LOS</button><button data-act="jay" data-x="los-dst">مقصد LOS</button>' : '') + cutAction,
      };
    }
    if (k === 'city-road') {
      return { title: p.name || p.id, badge: 'معبر · OSM', badgeClass: 'ok', chips: [['کلاس', p.roadClass], ['عرض تقریبی', fm(p.width, ' m')], ['طول', fm(p.length, ' m')], ['شناسه', p.id]], tabs: [['خلاصه', row('شناسه', p.id) + row('نام', p.name) + row('کلاس', p.roadClass) + row('طول', fm(p.length, ' m'))], ['فنی', row('عرض', fm(p.width, ' m')) + row('منبع', 'OpenStreetMap (ODbL)')]], };
    }
    if (k === 'water-area' || k === 'park') {
      return { title: p.name || p.id, badge: (k === 'park' ? 'پارک' : 'پهنهٔ آبی') + ' · OSM', badgeClass: 'ok', chips: [['نوع', p.areaKind || (k === 'park' ? 'park' : 'water')], ['شناسه', p.id]], tabs: [['خلاصه', row('نام', p.name) + row('نوع', p.areaKind || k) + row('منبع', 'OpenStreetMap (ODbL)')]] };
    }
    if (k === 'tree') return { title: 'درخت', badge: 'OSM', badgeClass: 'ok', chips: [['نوع', 'درخت']], tabs: [['خلاصه', row('شناسه', p.id) + row('منبع', 'OpenStreetMap (ODbL)')]] };
    return null;
  }
  function cityInfoAction(f, action) {
    const p = f.properties || {};
    if (action === 'conflict') { openTool('conflicts'); }
    if (action === 'los-src') { V.losSrc = f.geometry.coordinates.slice(); openTool('los'); renderLosPanel(); toast('مبدأ LOS انتخاب شد.'); }
    if (action === 'los-dst') { V.losDst = f.geometry.coordinates.slice(); openTool('los'); renderLosPanel(); toast('مقصد LOS انتخاب شد.'); }
    if (action === 'cut') {
      if (typeof impactCityLine === 'function') impactCityLine(p.id, true);
      else if (typeof selectCityForFailure === 'function') selectCityForFailure(p.id, true);
      else toast('تحلیل قطع شبکهٔ شهری در دسترس نیست.');
    }
  }

  /* ---------------- tool hook ---------------- */
  function onTool(t) {
    if (t === 'dashboard') renderDashboard();
    else if (t === 'utilities') renderUtilitiesPanel();
    else if (t === 'conflicts') renderConflictsPanel();
    else if (t === 'los') renderLosPanel();
    else if (t === 'cut') {
      const svc = $('lCitySvc');
      if (svc && !svc.checked) svc.checked = true;
      applyUtilityFilter(false);
      setTimeout(() => { try { applyUtilityFilter(false); } catch (_) {} }, 0);
    }
    else if (t === 'layers') setTimeout(() => applyUtilityFilter(false), 0);
  }

  /* ---------------- search statistics for merged assets ---------------- */
  try {
    const _renderSearch = window.renderSearch || renderSearch;
    window.renderSearch = function () {
      _renderSearch();
      const q = $('q').value.trim();
      if (!q) return;
      const r = searchAll(q);
      const c = k => r.filter(f => (f.properties || {}).kind === k).length;
      $('qstats').innerHTML += `<span>ساختمان <b>${nf(c('building'), 0)}</b></span><span>خط شهری <b>${nf(c('utility-line'), 0)}</b></span><span>گره شهری <b>${nf(c('utility-node'), 0)}</b></span><span>تداخل <b>${nf(c('conflict'), 0)}</b></span>`;
    };
    $('q').oninput = window.renderSearch;
  } catch (_) {}

  /* ---------------- site overview / startup camera ---------------- */
  const CITY_BOUNDS = (function () {
    const b = META.bbox;
    if (b && b.length === 4) return [[b[0], b[1]], [b[2], b[3]]];
    return [[51.4984, 32.7089], [51.5204, 32.7221]];
  })();
  const CITY_CENTER = META.center || [51.509403, 32.715519];
  function jayFit() {
    try {
      if (mode === '3d') {
        SY.applyCamera(CITY_CENTER, 14.2, 0);
        map.jumpTo({ center: CITY_CENTER, zoom: 14.2, bearing: 0 });
        toast('نمای کلی شهرک علمی تحقیقاتی اصفهان');
      } else {
        map.fitBounds(CITY_BOUNDS, { padding: 28, duration: 650 });
        if (mode === 'split') {
          setTimeout(() => {
            try { SY.lastSource = 'map'; SY.lock3D = 0; SY.fromMap(); } catch (_) {}
          }, 700);
        }
        toast('نمای کلی شهرک علمی تحقیقاتی اصفهان');
      }
    } catch (_) {
      try { fitAll(); } catch (_) {}
    }
  }
  window.JAY.fit = jayFit;
  try {
    window.fitAll = jayFit;
    const fb = $('fitAll'); if (fb) fb.onclick = jayFit;
  } catch (_) {}

  /* ---------------- initial state ---------------- */
  applyUtilityFilter(true);
  renderDashboard(); renderUtilitiesPanel(); renderConflictsPanel(); renderLosPanel();
  applyLOD('full');
  setTimeout(() => {
    try {
      setMode('split');
      focusSiteOnMap();
    } catch (_) {}
  }, 180);
  setTimeout(() => { try { applyUtilityFilter(true); } catch (_) {} }, 800);

  console.info('[JAY] city layer ready:', {
    buildings: BLDG.length, roads: ROADS.length, utilities: Object.keys(U), conflicts: CONF.length,
    telecomLines: (U.telecom && U.telecom.lines || []).length,
  });
})();
