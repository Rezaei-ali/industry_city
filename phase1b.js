/* =====================================================================
   Phases 1B-4 — topology review, terminal-based drawing, library/3D
   admin, indoor mapping, no-code rules scan and pilot validation.
   Backend-free; all state lives in the Phase 0 IndexedDB + imported layers.
   ===================================================================== */
(function () {
  'use strict';

  const P2 = { ready: false, tx: null, mode: null, sel: null, pickPlace: false, placeLib: null, ruleSource: 'city', vioCatCollapsed: new Set(), vioPeerIdx: null };
  window.P2 = P2;

  const $i = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = n => (typeof n === 'number' && isFinite(n)) ? n.toLocaleString('fa-IR', { maximumFractionDigits: 2 }) : String(n == null ? '—' : n);
  const now = () => Date.now();
  const uid = p => p + ':' + now().toString(36) + Math.random().toString(36).slice(2, 6);
  const toast = m => { try { if (typeof window.toast === 'function') window.toast(m); } catch (_) {} };
  const mapObj = () => (typeof map !== 'undefined' ? map : null);
  const safeId = s => String(s).replace(/[^a-zA-Z0-9_-]/g, '_');
  const distM = (a, b) => Math.hypot(
    (b[0] - a[0]) * 111320 * Math.cos((a[1] + b[1]) / 2 * Math.PI / 180),
    (b[1] - a[1]) * 110950
  );
  const deep = o => JSON.parse(JSON.stringify(o));
  const status = (id, html, cls) => { const el = $i(id); if (el) el.innerHTML = cls ? '<span class="' + cls + '">' + html + '</span>' : html; };
  const statusText = (id, text) => { const el = $i(id); if (el) el.textContent = text; };
  async function saveLayer(layer) { if (window.P0) await P0.put('importedLayers', layer); }
  const layers = () => (window.P1 && P1.getLayers ? P1.getLayers() : []);
  const featureGeoms = l => l.features || [];
  const centerOf = geom => {
    if (!geom) return null;
    if (geom.type === 'Point') return geom.coordinates;
    if (geom.type === 'LineString') return geom.coordinates[Math.floor(geom.coordinates.length / 2)];
    if (geom.type === 'Polygon') return geom.coordinates[0][0];
    if (geom.type === 'MultiPolygon') return geom.coordinates[0][0][0];
    if (geom.type === 'MultiLineString') return geom.coordinates[0][0];
    if (geom.type === 'MultiPoint') return geom.coordinates[0];
    return null;
  };
  const bboxOf = geoms => {
    let b = null;
    const walk = c => {
      if (typeof c[0] === 'number') {
        if (!b) b = [c[0], c[1], c[0], c[1]];
        else { b[0] = Math.min(b[0], c[0]); b[1] = Math.min(b[1], c[1]); b[2] = Math.max(b[2], c[0]); b[3] = Math.max(b[3], c[1]); }
      } else c.forEach(walk);
    };
    geoms.forEach(g => { if (g && g.coordinates) walk(g.coordinates); });
    return b;
  };

  /* ================= Phase 1B — topology review ================= */
  function topoIssues() {
    const out = [];
    layers().forEach(l => {
      const t = l.metadata && l.metadata.topology;
      if (!t) return;
      (t.freeEnds || []).forEach(x => out.push({ kind: 'free', layer: l, lon: x.lon, lat: x.lat, label: 'سر آزاد' }));
      (t.multiple || []).forEach((x, i) => {
        const fe = l.features[x.feature];
        const c = fe && centerOf(fe.geometry);
        if (c) out.push({ kind: 'multi', layer: l, lon: c[0], lat: c[1], label: 'چند ترمینال نزدیک (' + x.count + ')' });
      });
      (t.mismatches || []).forEach(x => {
        const fe = l.features[x.feature];
        const c = fe && centerOf(fe.geometry);
        if (c) out.push({ kind: 'mismatch', layer: l, lon: c[0], lat: c[1], label: 'ناسازگاری نوع: ' + (x.lineType || '—') + ' / ' + (x.terminalType || '—') });
      });
    });
    return out;
  }
  function renderTopologyMap(issues) {
    const m = mapObj(); if (!m || !m.isStyleLoaded()) return;
    const fc = { type: 'FeatureCollection', features: issues.map(x => ({ type: 'Feature', properties: { kind: x.kind, label: x.label }, geometry: { type: 'Point', coordinates: [x.lon, x.lat, 0] } })) };
    try {
      if (m.getSource('p2-topo')) m.getSource('p2-topo').setData(fc);
      else {
        m.addSource('p2-topo', { type: 'geojson', data: fc });
        m.addLayer({ id: 'p2-topo-free', type: 'circle', source: 'p2-topo', filter: ['==', ['get', 'kind'], 'free'], paint: { 'circle-color': '#ff5d6c', 'circle-radius': 6, 'circle-stroke-width': 2, 'circle-stroke-color': '#2a0a0f' } });
        m.addLayer({ id: 'p2-topo-multi', type: 'circle', source: 'p2-topo', filter: ['==', ['get', 'kind'], 'multi'], paint: { 'circle-color': '#ffb02e', 'circle-radius': 6, 'circle-stroke-width': 2, 'circle-stroke-color': '#2a1f06' } });
        m.addLayer({ id: 'p2-topo-mismatch', type: 'circle', source: 'p2-topo', filter: ['==', ['get', 'kind'], 'mismatch'], paint: { 'circle-color': '#a78bfa', 'circle-radius': 6, 'circle-stroke-width': 2, 'circle-stroke-color': '#1b1030' } });
      }
    } catch (_) {}
  }
  function clearTopologyMap() {
    const m = mapObj(); if (!m) return;
    ['p2-topo-free', 'p2-topo-multi', 'p2-topo-mismatch'].forEach(id => { try { if (m.getLayer(id)) m.removeLayer(id); } catch (_) {} });
    try { if (m.getSource('p2-topo')) m.removeSource('p2-topo'); } catch (_) {}
  }
  function renderTopology() {
    const issues = topoIssues();
    const free = issues.filter(i => i.kind === 'free').length;
    const multi = issues.filter(i => i.kind === 'multi').length;
    const mism = issues.filter(i => i.kind === 'mismatch').length;
    if ($i('tpStats')) $i('tpStats').innerHTML =
      '<span>لایه <b>' + fmt(layers().filter(l => l.metadata && l.metadata.topology).length) + '</b></span>' +
      '<span>سر آزاد <b class="io-bad">' + fmt(free) + '</b></span>' +
      '<span>چند گزینه <b class="io-warn">' + fmt(multi) + '</b></span>' +
      '<span>ناسازگاری <b class="io-warn">' + fmt(mism) + '</b></span>';
    const rows = layers().filter(l => l.metadata && l.metadata.topology);
    if ($i('tpList')) $i('tpList').innerHTML = rows.length ? rows.map(l => {
      const t = l.metadata.topology;
      return '<div class="p2-tree-row"><b>' + esc(l.name) + '</b><span class="p0-muted">اتصال ' + fmt(t.snapped) + ' · سر آزاد ' + fmt(t.freeEndCount) + ' · چند ' + fmt(t.multipleCount) + ' · ناسازگاری ' + fmt(t.mismatchCount) + '</span></div>';
    }).join('') : '<div class="p0-muted">هنوز توپولوژی‌ای ساخته نشده است. یک لایه بکشید یا «بررسی همهٔ لایه‌ها» را بزنید.</div>';
    if ($i('tpReport')) $i('tpReport').innerHTML = issues.slice(0, 120).map(x =>
      '<div class="p2-tree-row"><span class="p2-sev ' + (x.kind === 'free' ? 'forbidden' : 'warning') + '">' + esc(x.kind === 'free' ? 'سر آزاد' : x.kind === 'multi' ? 'چند گزینه' : 'ناسازگاری') + '</span><span>' + esc(x.label) + '</span><span class="p0-muted">' + esc(x.layer.name) + '</span></div>'
    ).join('');
    renderTopologyMap(issues);
    return issues;
  }
  async function runTopologyAll(tol) {
    const list = layers().filter(l => featureGeoms(l).some(f => f.geometry && /LineString/.test(f.geometry.type)));
    if (!list.length) { toast('لایهٔ خطی برای بررسی نیست.'); return; }
    if (!window.P1 || !P1.buildTopology) return;
    for (const l of list) { try { await P1.buildTopology(l, tol); await saveLayer(l); if (P1.refreshLayer) P1.refreshLayer(l); } catch (e) { console.warn('[P2] topo', e); } }
    renderTopology();
    toast('توپولوژی ' + fmt(list.length) + ' لایه بررسی شد.');
  }
  function focusTopology() {
    const m = mapObj(); if (!m) return;
    const issues = topoIssues();
    if (!issues.length) { toast('خطایی برای تمرکز نیست.'); return; }
    const b = bboxOf(issues.map(i => ({ type: 'Point', coordinates: [i.lon, i.lat] })));
    if (b) m.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 70, duration: 650, maxZoom: 19 });
  }

  /* ================= Phase 1C — terminal-based drawing ================= */
  async function loadEquip() {
    if (P2.equip) return P2.equip;
    try { P2.equip = await P0.getAll('equipment'); } catch (_) { P2.equip = []; }
    return P2.equip;
  }
  async function ensureEditorLayer() {
    let l = window.P1 && P1.findLayer ? P1.findLayer('IMP:EDITOR') : null;
    if (l) { P2.editor = l; return l; }
    l = {
      id: 'IMP:EDITOR', name: 'لایهٔ ویرایش ترسیم', format: 'editor', crs: 'EPSG:4326', sourceCrs: 'EPSG:4326',
      features: [], style: { color: '#22d3ee', opacity: 0.95, extrude: 0, visible: true, minzoom: 0, maxzoom: 22 },
      order: 999, createdAt: now(), metadata: { editor: true }, columnTitles: {}
    };
    if (window.P1 && P1.createLayer) await P1.createLayer(l);
    P2.editor = l;
    return l;
  }
  function currentEditLayer() {
    const id = $i('teLayer') ? $i('teLayer').value : '';
    const l = id && window.P1 && P1.findLayer ? P1.findLayer(id) : null;
    return l || P2.editor;
  }
  function reindex(layer) {
    layer.features.forEach((f, i) => { f.properties = Object.assign({}, f.properties || {}, { __idx: i }); });
  }
  function refreshEditor() {
    const l = currentEditLayer();
    if (!l) return;
    reindex(l);
    if (window.P1 && P1.refreshLayer) P1.refreshLayer(l);
    renderEditorPanel();
    validateEditor();
  }
  function nearestSnap(layer, coord, tol) {
    const cands = [];
    (layer.features || []).forEach(f => { if (f.geometry && f.geometry.type === 'Point') cands.push({ id: f.properties && f.properties.name, c: f.geometry.coordinates }); });
    (P2.equip || []).forEach(e => cands.push({ id: e.id, c: [e.lon, e.lat, e.z || 0] }));
    let best = null, bd = Infinity;
    cands.forEach(x => { const d = distM(coord, x.c); if (d < bd) { bd = d; best = x; } });
    if (best && bd <= (tol || 2)) return { coord: [best.c[0], best.c[1], best.c[2] || 0], id: best.id, snapped: true, d: bd };
    return { coord: [coord[0], coord[1], Number($i('teZ') && $i('teZ').value) || 0], id: null, snapped: false, d: bd };
  }
  const PREVIEW_SRC = 'p2-tedit-preview';
  let previewWaiting = false;
  function cablePreviewMap() {
    const m = mapObj();
    if (!m) return null;
    if (!m.isStyleLoaded || !m.isStyleLoaded()) {
      if (!previewWaiting) {
        previewWaiting = true;
        try { m.once('load', () => { previewWaiting = false; if (P2.mode === 'addCable' && P2.cableStart) setCablePreview(P2.cableStart, null); }); }
        catch (_) { previewWaiting = false; }
      }
      return null;
    }
    try {
      if (!m.getSource(PREVIEW_SRC)) m.addSource(PREVIEW_SRC, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      if (!m.getLayer('p2-tedit-preview-line')) m.addLayer({
        id: 'p2-tedit-preview-line', type: 'line', source: PREVIEW_SRC,
        filter: ['==', ['get', 'kind'], 'line'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#22d3ee', 'line-width': 2.4, 'line-dasharray': [2, 1.4], 'line-opacity': 0.95 }
      });
      if (!m.getLayer('p2-tedit-preview-start')) m.addLayer({
        id: 'p2-tedit-preview-start', type: 'circle', source: PREVIEW_SRC,
        filter: ['==', ['get', 'kind'], 'start'],
        paint: { 'circle-color': '#ffe600', 'circle-radius': 6, 'circle-stroke-width': 2, 'circle-stroke-color': '#071018' }
      });
      return m;
    } catch (_) { return null; }
  }
  function setCablePreview(start, end) {
    const m = cablePreviewMap();
    if (!m) return;
    const features = [];
    if (start && start.coord) {
      const a = [start.coord[0], start.coord[1], start.coord[2] || 0];
      features.push({ type: 'Feature', properties: { kind: 'start' }, geometry: { type: 'Point', coordinates: a } });
      if (end && end.length >= 2) {
        const b = [end[0], end[1], end[2] == null ? a[2] : end[2]];
        features.push({ type: 'Feature', properties: { kind: 'line' }, geometry: { type: 'LineString', coordinates: [a, b] } });
      }
    }
    try { m.getSource(PREVIEW_SRC).setData({ type: 'FeatureCollection', features: features }); } catch (_) {}
  }
  function clearCablePreview() {
    const m = mapObj();
    if (!m || !m.getSource || !m.getSource(PREVIEW_SRC)) return;
    try { m.getSource(PREVIEW_SRC).setData({ type: 'FeatureCollection', features: [] }); } catch (_) {}
  }
  function onMapMove(e) {
    if (P2.mode !== 'addCable' || !P2.cableStart) return;
    setCablePreview(P2.cableStart, [e.lngLat.lng, e.lngLat.lat, P2.cableStart.coord[2] || 0]);
  }
  function beginTx() {
    const l = currentEditLayer(); if (!l) return null;
    if (!P2.tx || P2.tx.layerId !== l.id) P2.tx = { layerId: l.id, before: deep(l.features) };
    statusText('teStatus', 'تراکنش فعال است — در پایان «ثبت» را بزنید.');
    return l;
  }
  function cancelTx() {
    const l = currentEditLayer();
    if (l && P2.tx && P2.tx.layerId === l.id) l.features = deep(P2.tx.before);
    P2.tx = null; P2.sel = null; P2.cableStart = null;
    clearCablePreview();
    refreshEditor();
    statusText('teStatus', 'تراکنش لغو شد.');
  }
  async function commitTx() {
    const l = currentEditLayer();
    if (!l || !P2.tx) { statusText('teStatus', 'تراکنشی برای ثبت نیست.'); return; }
    const rep = validateEditor(true);
    try { await P1.saveLayer(l); } catch (_) {}
    if (window.P0) await P0.audit('update', 'layer', l.id, { features: P2.tx.before.length }, { features: l.features.length, violations: rep.freeEnds.length });
    P2.tx = null; P2.sel = null; P2.cableStart = null;
    clearCablePreview();
    statusText('teStatus', 'تراکنش ثبت شد.');
    toast('تغییرات ثبت شد.');
  }
  function addTerminal(layer, coord) {
    const type = ($i('teType') && $i('teType').value) || 'fiber';
    const n = layer.features.filter(f => f.geometry && f.geometry.type === 'Point').length + 1;
    layer.features.push({
      type: 'Feature',
      properties: { kind: 'terminal', type: type, name: 'ترمینال ' + n, z: coord[2] || 0 },
      geometry: { type: 'Point', coordinates: [coord[0], coord[1], coord[2] || 0] }
    });
    P2.sel = layer.features.length - 1;
  }
  async function addCable(layer, a, b) {
    const type = ($i('teType') && $i('teType').value) || 'fiber';
    const n = layer.features.filter(f => f.geometry && /LineString/.test(f.geometry.type)).length + 1;
    const coords = [[a.coord[0], a.coord[1], a.coord[2] || 0], [b.coord[0], b.coord[1], b.coord[2] || 0]];
    const candidate = {
      id: 'CBL:EDIT-CANDIDATE', name: 'کابل ' + n, type, fromTerminalId: a.id || null, toTerminalId: b.id || null,
      route: { type: 'LineString', coordinates: coords }, diameter: 0.02,
      length: distM(coords[0], coords[1]), status: 'planned', enclosureIds: []
    };
    setCablePreview(a, b.coord);
    let check;
    let allowed = false;
    try {
      check = await validateCandidates([{ kind: 'cable', row: candidate }], { label: 'افزودن کابل' });
      allowed = await showRuleCheckReport(check, { label: 'افزودن کابل' });
    } catch (err) {
      setCablePreview(a, null);
      throw err;
    }
    if (!allowed) { setCablePreview(a, null); return false; }
    clearCablePreview();
    layer.features.push({
      type: 'Feature',
      properties: { kind: 'cable', type: type, name: 'کابل ' + n, from: a.id, to: b.id },
      geometry: { type: 'LineString', coordinates: coords }
    });
    P2.sel = layer.features.length - 1;
    return true;
  }
  function renderEditorPanel() {
    const sel = $i('teLayer');
    if (sel) {
      const cur = sel.value;
      sel.innerHTML = '<option value="IMP:EDITOR">لایهٔ ویرایش ترسیم</option>' + layers().filter(l => l.id !== 'IMP:EDITOR').map(l => '<option value="' + esc(l.id) + '">' + esc(l.name) + '</option>').join('');
      if (cur) sel.value = cur;
    }
    const l = currentEditLayer();
    const host = $i('teEdit');
    if (!host) return;
    if (!l || P2.sel == null || !l.features[P2.sel]) { host.innerHTML = '<div class="p0-muted">موردی انتخاب نشده است.</div>'; return; }
    const f = l.features[P2.sel];
    const p = f.properties || {};
    if (f.geometry.type === 'Point') {
      host.innerHTML =
        '<div><b>X (lon)</b><br><input data-f="x" value="' + f.geometry.coordinates[0] + '" style="width:100%"></div>' +
        '<div><b>Y (lat)</b><br><input data-f="y" value="' + f.geometry.coordinates[1] + '" style="width:100%"></div>' +
        '<div><b>Z (m)</b><br><input data-f="z" value="' + (f.geometry.coordinates[2] || 0) + '" style="width:100%"></div>' +
        '<div><b>چرخش</b><br><input data-f="rot" value="' + (p.rotation || 0) + '" style="width:100%"></div>' +
        '<div><b>نام</b><br><input data-f="name" value="' + esc(p.name || '') + '" style="width:100%"></div>' +
        '<div><b>نوع</b><br><input data-f="type" value="' + esc(p.type || '') + '" style="width:100%"></div>';
    } else {
      const cs = f.geometry.coordinates;
      host.innerHTML = '<div><b>طول (m)</b><br><span class="p0-muted">' + fmt(distM(cs[0], cs[cs.length - 1])) + '</span></div>' +
        '<div><b>Z ابتدا</b><br><input data-f="z0" value="' + (cs[0][2] || 0) + '" style="width:100%"></div>' +
        '<div><b>Z انتها</b><br><input data-f="z1" value="' + (cs[cs.length - 1][2] || 0) + '" style="width:100%"></div>' +
        '<div><b>نام</b><br><input data-f="name" value="' + esc(p.name || '') + '" style="width:100%"></div>' +
        '<div><b>نوع</b><br><input data-f="type" value="' + esc(p.type || '') + '" style="width:100%"></div>';
    }
    host.oninput = () => {
      const g = f2 => { const el = host.querySelector('[data-f="' + f2 + '"]'); return el ? el.value : ''; };
      const fe = l.features[P2.sel];
      if (fe.geometry.type === 'Point') {
        fe.geometry.coordinates = [Number(g('x')), Number(g('y')), Number(g('z')) || 0];
        fe.properties.rotation = Number(g('rot')) || 0;
      } else {
        const cs = fe.geometry.coordinates;
        cs[0][2] = Number(g('z0')) || 0;
        cs[cs.length - 1][2] = Number(g('z1')) || 0;
      }
      fe.properties.name = g('name') || fe.properties.name;
      fe.properties.type = g('type') || fe.properties.type;
      if (window.P1 && P1.refreshLayer) P1.refreshLayer(l);
    };
  }
  function validateEditor(silent) {
    const l = currentEditLayer();
    const out = { freeEnds: [], mismatches: [], ok: true };
    if (!l) return out;
    const tol = Number($i('teSnap') && $i('teSnap').value) || 2;
    const terms = (l.features || []).filter(f => f.geometry && f.geometry.type === 'Point' && String((f.properties || {}).kind || '').includes('terminal'));
    (l.features || []).forEach((f, i) => {
      if (!f.geometry || !/LineString/.test(f.geometry.type)) return;
      const cs = f.geometry.coordinates;
      [0, cs.length - 1].forEach(e => {
        const hit = terms.some(t => distM(cs[e], t.geometry.coordinates) <= tol);
        if (!hit) out.freeEnds.push({ feature: i, end: e ? 'to' : 'from' });
      });
      const pType = String((f.properties || {}).type || '').toLowerCase();
      const nearT = terms.map(t => ({ t, d: distM(cs[0], t.geometry.coordinates) })).sort((a, b) => a.d - b.d)[0];
      if (pType && nearT && nearT.d <= tol) {
        const tType = String((nearT.t.properties || {}).type || '').toLowerCase();
        if (tType && pType !== tType) out.mismatches.push({ feature: i, lineType: pType, terminalType: tType });
      }
    });
    out.ok = !out.freeEnds.length && !out.mismatches.length;
    const el = $i('teValidate');
    if (el) el.innerHTML =
      (out.ok ? '<div class="io-ok">اتصالات معتبر است.</div>' : '') +
      out.freeEnds.map(x => '<div><span class="p2-sev forbidden">سر آزاد</span> عارضه ' + fmt(x.feature + 1) + ' سر ' + (x.end ? 'پایان' : 'ابتدا') + '</div>').join('') +
      out.mismatches.map(x => '<div><span class="p2-sev warning">ناسازگاری</span> ' + esc(x.lineType) + ' / ' + esc(x.terminalType) + '</div>').join('');
    return out;
  }
  function onMapClick(e) {
    if (P2.pickPlace) { placeInstance(e.lngLat.lng, e.lngLat.lat); return; }
    if (!P2.mode) return;
    const l = currentEditLayer(); if (!l) return;
    const tol = Number($i('teSnap') && $i('teSnap').value) || 2;
    if (P2.mode === 'addTerm') {
      beginTx();
      const s = nearestSnap(l, [e.lngLat.lng, e.lngLat.lat], tol);
      addTerminal(l, s.coord);
      refreshEditor();
      statusText('teStatus', s.snapped ? 'ترمینال روی نقطهٔ موجود اتصال یافت.' : 'ترمینال افزوده شد.');
    } else if (P2.mode === 'addCable') {
      beginTx();
      const s = nearestSnap(l, [e.lngLat.lng, e.lngLat.lat], tol);
      if (!P2.cableStart) { P2.cableStart = s; setCablePreview(s, null); statusText('teStatus', s.snapped ? 'ابتدا متصل شد؛ انتهای کابل را روی نقشه بزنید.' : 'ابتدا ثبت شد (بدون اتصال)؛ انتها را بزنید.'); }
      else {
        const start = P2.cableStart;
        P2.cableStart = null;
        addCable(l, start, s).then(ok => {
          if (ok) { refreshEditor(); statusText('teStatus', 'کابل افزوده شد.'); }
          else { P2.cableStart = start; setCablePreview(start, null); statusText('teStatus', 'کابل افزوده نشد؛ قواعد نقض‌شده را بررسی کنید.'); }
        }).catch(err => { console.warn('[P2] addCable failed', err); P2.cableStart = start; setCablePreview(start, null); statusText('teStatus', 'افزودن کابل انجام نشد.'); });
      }
    } else if (P2.mode === 'select') {
      const m = mapObj();
      const sid = safeId(l.id);
      const ids = ['imp-circle-' + sid, 'imp-line-' + sid, 'imp-fill-' + sid].filter(id => { try { return m.getLayer(id); } catch (_) { return false; } });
      let feats = [];
      try { feats = m.queryRenderedFeatures(e.point, { layers: ids }); } catch (_) {}
      if (feats.length) { P2.sel = Number((feats[0].properties || {}).__idx); renderEditorPanel(); statusText('teStatus', 'عارضه انتخاب شد.'); }
      else { P2.sel = null; renderEditorPanel(); statusText('teStatus', 'موردی نزدیک نقطهٔ کلیک نبود.'); }
    }
  }

  /* ================= Phase 1D — library & custom 3D models ================= */
  const CAT_FA = { antenna: 'آنتن', tower: 'دکل', manhole: 'منهول', cabinet: 'کابینت', landscape: 'محوطه', pole: 'تیر', light: 'روشنایی', indoor: 'داخلی', other: 'سایر' };
  function modelInfo(buf, fileName) {
    const ext = String(fileName).toLowerCase().split('.').pop();
    const out = { format: ext, size: buf.byteLength, bbox: null, note: '' };
    try {
      if (ext === 'obj') {
        const text = new TextDecoder('utf-8', { fatal: false }).decode(buf);
        let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity], n = 0;
        text.split(/\r?\n/).forEach(line => {
          if (line.startsWith('v ')) {
            const p = line.trim().split(/\s+/).slice(1, 4).map(Number);
            if (p.length === 3 && p.every(isFinite)) {
              n++;
              for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], p[i]); max[i] = Math.max(max[i], p[i]); }
            }
          }
        });
        if (n) { out.bbox = [min, max]; out.note = fmt(n) + ' رأس OBJ'; }
      } else if (ext === 'gltf') {
        const json = JSON.parse(new TextDecoder('utf-8').decode(buf));
        const mins = [], maxs = [];
        (json.accessors || []).forEach(a => { if (a.min && a.max && a.min.length >= 3) { mins.push(a.min); maxs.push(a.max); } });
        if (mins.length) out.bbox = [mins[0].slice(0, 3), maxs[0].slice(0, 3)];
        out.note = (json.meshes || []).length + ' مش glTF';
      } else if (ext === 'glb') {
        const dv = new DataView(buf);
        if (dv.getUint32(0, true) === 0x46546C67) {
          const jsonLen = dv.getUint32(12, true);
          const json = JSON.parse(new TextDecoder('utf-8').decode(new Uint8Array(buf, 20, jsonLen)));
          out.note = (json.meshes || []).length + ' مش GLB · نسخهٔ ' + (json.asset && json.asset.version);
        }
      } else if (ext === 'ifc') {
        const text = new TextDecoder('utf-8', { fatal: false }).decode(buf);
        out.note = fmt((text.match(/^#\d+\s*=/gm) || []).length) + ' موجودیت IFC';
      }
    } catch (err) { out.note = 'فرادادهٔ مدل خوانده نشد: ' + (err.message || err); }
    return out;
  }
  async function renderLibAdmin() {
    const rows = await P0.getAll('library');
    const q = ($i('laSearch') && $i('laSearch').value || '').trim().toLowerCase();
    const list = rows.filter(r => !q || (r.nameFa + ' ' + r.nameEn + ' ' + r.category).toLowerCase().includes(q));
    if ($i('laList')) $i('laList').innerHTML = list.length ? list.map(r =>
      '<div class="p0-row" data-lib="' + esc(r.id) + '"><b>' + esc(r.nameFa) + '</b>' +
      (r.modelBlob ? '<span class="p0-badge">مدل سه‌بعدی</span>' : '') +
      '<span class="p0-muted">' + esc(CAT_FA[r.category] || r.category) + ' · ' + esc(r.format || '') + ' · v' + fmt(r.version) + '</span></div>'
    ).join('') : '<div class="p0-muted">موردی یافت نشد.</div>';
    if ($i('laList')) $i('laList').onclick = ev => {
      const row = ev.target.closest('[data-lib]'); if (!row) return;
      const r = rows.find(x => x.id === row.dataset.lib); if (r) showLibDef(r);
    };
  }
  function showLibDef(r) {
    P2.def = r;
    const mi = r.modelBlob ? '<div class="p0-muted">مدل: ' + esc(r.modelName || '') + ' · ' + esc(r.modelFormat || '') + ' · ' + fmt(r.modelSize || 0) + ' بایت' + (r.modelNote ? ' · ' + esc(r.modelNote) : '') + '</div>' : '';
    if ($i('laDetail')) $i('laDetail').innerHTML =
      '<b>' + esc(r.nameFa) + '</b> <span class="p0-badge">' + esc(r.nameEn) + '</span>' +
      '<div class="p0-muted">' + esc(CAT_FA[r.category] || r.category) + ' · ' + esc(r.format || '') + ' · ' + esc(r.status || '') + '</div>' + mi +
      '<div class="p0-kv">' + (r.propertiesSchema || []).map(p => '<div><b>' + esc(p.titleFa) + '</b><br><span class="p0-muted">' + esc(p.key) + ' · ' + esc(p.type) + (p.unit ? ' · ' + esc(p.unit) : '') + '</span></div>').join('') + '</div>' +
      '<div class="p0-muted" style="margin-top:6px">ترمینال‌ها: ' + (r.terminalsSchema || []).map(t => esc(t.name) + ' (' + esc(t.type) + ')').join('، ') + '</div>';
    statusText('laStatus', '');
  }
  async function newLibDef() {
    const nameFa = prompt('نام فارسی تعریف:', 'تجهیز جدید'); if (!nameFa) return;
    const nameEn = prompt('نام فنی (انگلیسی):', 'NewAsset') || 'NewAsset';
    const category = prompt('دسته (antenna/tower/manhole/cabinet/pole/light/indoor/other):', 'other') || 'other';
    const rec = { id: uid('LIB'), nameFa, nameEn, category, format: 'custom', modelUri: null, propertiesSchema: [], terminalsSchema: [], version: 1, author: (P0.currentUser || 'USR:admin'), status: 'draft', updatedAt: now() };
    await P0.put('library', rec);
    await P0.audit('create', 'library', rec.id, null, { nameFa });
    await renderLibAdmin();
    showLibDef(rec);
    toast('تعریف جدید ثبت شد. مدل سه‌بعدی را بارگذاری کنید.');
  }
  function uploadModel() { if ($i('laFile')) $i('laFile').click(); }
  async function handleModelFile(file) {
    if (!P2.def) { toast('ابتدا یک تعریف را انتخاب کنید.'); return; }
    const buf = await file.arrayBuffer();
    const info = modelInfo(buf, file.name);
    P2.def.modelBlob = new Blob([buf], { type: file.type || 'application/octet-stream' });
    P2.def.modelName = file.name;
    P2.def.modelFormat = info.format;
    P2.def.modelSize = info.size;
    P2.def.modelBbox = info.bbox;
    P2.def.modelNote = info.note;
    P2.def.format = info.format;
    await P0.put('library', P2.def);
    await P0.audit('update', 'library', P2.def.id, null, { model: file.name, size: info.size });
    await renderLibAdmin();
    showLibDef(P2.def);
    status('laStatus', 'مدل بارگذاری شد: ' + esc(file.name) + ' · ' + fmt(info.size) + ' بایت' + (info.note ? ' · ' + esc(info.note) : ''), 'io-ok');
  }
  function beginPlace() {
    if (!P2.def) { toast('ابتدا یک تعریف انتخاب کنید.'); return; }
    P2.placeLib = P2.def;
    P2.pickPlace = true;
    status('laStatus', 'روی نقشه کلیک کنید تا نمونهٔ «' + esc(P2.def.nameFa) + '» جانمایی شود.');
  }
  function placementWarnings(lon, lat, z) {
    const out = [];
    const eq = P2.equip || [];
    const powerPoles = eq.filter(e => e.libraryId === 'LIB:POLE');
    powerPoles.forEach(p => { const d = distM([lon, lat], [p.lon, p.lat]); if (d < 30) out.push('فاصله از تیر برق ' + fmt(d, 1) + ' متر (کمتر از حریم ۳۰ متر).'); });
    if (!isFinite(z)) out.push('ارتفاع Z نامعتبر است.');
    return out;
  }
  async function placeInstance(lon, lat) {
    P2.pickPlace = false;
    const def = P2.placeLib; if (!def) return;
    const z = Number(prompt('ارتفاع Z (متر):', String(($i('teZ') && $i('teZ').value) || 1700)));
    const rot = Number(prompt('چرخش (درجه):', String(($i('teRot') && $i('teRot').value) || 0))) || 0;
    const warns = placementWarnings(lon, lat, z);
    const seq = (P2.equip ? P2.equip.length : 0) + 1;
    const rec = {
      id: 'EQ:EDIT' + String(seq).padStart(3, '0') + '-' + Math.random().toString(36).slice(2, 4),
      libraryId: def.id, name: def.nameFa + ' (ویرایش)', lon: +lon.toFixed(7), lat: +lat.toFixed(7), z: isFinite(z) ? z : 1700,
      rotation: rot, scale: 1, properties: {}, buildingId: null, floorId: null, roomId: null,
      source: { layer: 'LIBADMIN', handle: null, file: 'library-admin' }, terminals: [], warnings: warns
    };
    (def.propertiesSchema || []).forEach(p => { if (p.type === 'number') rec.properties[p.key] = 0; else if (p.type === 'enum') rec.properties[p.key] = (p.enum || ['—'])[0]; else rec.properties[p.key] = '—'; });
    const check = await validateCandidates([{ kind: 'equipment', row: rec }], { label: 'جانمایی تجهیز' });
    const allowed = await showRuleCheckReport(check, { label: 'جانمایی تجهیز' });
    if (!allowed) {
      P2.pickPlace = true;
      P2.placeLib = def;
      statusText('laStatus', 'جانمایی انجام نشد؛ قواعد نقض‌شده را بررسی کنید.');
      return;
    }
    await P0.put('equipment', rec);
    if (P2.equip) P2.equip.push(rec);
    await P0.audit('create', 'equipment', rec.id, null, { libraryId: def.id, lon, lat, z });
    const l = currentEditLayer() || await ensureEditorLayer();
    beginTx();
    l.features.push({ type: 'Feature', properties: { kind: 'equipment', libraryId: def.id, name: rec.name, z: rec.z, rotation: rot }, geometry: { type: 'Point', coordinates: [rec.lon, rec.lat, rec.z] } });
    refreshEditor();
    status('laStatus', 'نمونه جانمایی شد: ' + esc(rec.name) + (warns.length ? '<br><span class="io-warn">هشدار: ' + warns.map(esc).join(' ') + '</span>' : ''), warns.length ? '' : 'io-ok');
    toast('نمونه جانمایی شد.' + (warns.length ? ' با هشدار قواعد.' : ''));
  }

  /* ================= Phase 2 — indoor mapping ================= */
  async function loadData(force) {
    if (P2.data && !force) return P2.data;
    const keys = ['sites', 'buildings', 'floors', 'rooms', 'library', 'equipment', 'terminals', 'cables', 'enclosures', 'penetrations', 'rules', 'violations', 'placed_items'];
    const d = {};
    for (const k of keys) d[k] = await P0.getAll(k);
    const placed = (d.placed_items || []).map(p => Object.assign({}, p, {
      placed: true,
      terminals: p.terminalIds || p.terminals || [],
      roomId: p.roomId || null
    }));
    d.placed = placed;
    d.placedById = new Map(placed.map(x => [x.id, x]));
    /* Legacy demo equipment superseded by the floor-aware placed_items store.
       Keep the rows for audit/export, but never count them twice indoors. */
    d.equipment = (d.equipment || []).filter(e => e && !e.archivedIndoor).concat(placed);
    d.libraryById = new Map(d.library.map(x => [x.id, x]));
    placed.forEach(p => {
      const lib = d.libraryById.get(p.libraryId);
      if (lib) {
        p.category = p.category || lib.category || 'other';
        p.subcategory = p.subcategory || lib.subcategory || '';
        p.type = p.type || lib.category || 'other';
        p.eqType = p.eqType || p.type;
        p.code = p.code == null ? (lib.code == null ? null : lib.code) : p.code;
        p.cost = p.cost == null ? (lib.cost == null ? null : lib.cost) : p.cost;
        p.height = p.height == null ? ((lib.dims && lib.dims.h) || null) : p.height;
      }
    });
    d.equipById = new Map(d.equipment.map(x => [x.id, x]));
    d.termById = new Map(d.terminals.map(x => [x.id, x]));
    d.floorById = new Map(d.floors.map(x => [x.id, x]));
    d.city = buildCityRuleData(d.rules);
    P2.data = d;
    return d;
  }

  /* ================= existing city network as a rule source =================
     The rules must be evaluated against the network that is already visible on
     the map.  This adapter only reads window.CITY; it never writes or invents
     city features.  All IDs and geometry are the original city IDs.
     ======================================================================== */
  const CITY_UTIL_FA = { electricity: 'برق', telecom: 'مخابرات', water: 'آب', gas: 'گاز' };
  const CITY_RULE_INFO = {
    'RULE:FREE-END': { ok: true, note: 'خطوط و گره‌های موجود مخابرات/برق' },
    'RULE:UNUSED-TERM': { ok: true, note: '۴۰ ترمینال مخابرات و خطوط متصل' },
    'RULE:ZERO-LENGTH': { ok: true, note: 'طول واقعی خطوط شبکهٔ موجود' },
    'RULE:DUCT-CAP': { ok: false, reason: 'شبکهٔ موجود تخصیص کابل به داکت ندارد؛ پرشدگی قابل محاسبه نیست.' },
    'RULE:TRAY-CAP': { ok: false, reason: 'در شبکهٔ موجود سینی کابل و تخصیص کابل به آن وجود ندارد.' },
    'RULE:CHANNEL-CAP': { ok: false, reason: 'تعداد کابل داخل کانال در دادهٔ موجود ثبت نشده است.' },
    'RULE:TERM-CAP': { ok: false, reason: 'ظرفیت ترمینال‌ها در دادهٔ موجود ثبت نشده است.' },
    'RULE:ROOM-CAP': { ok: false, reason: 'دادهٔ موجود ساختمان دارد اما اتاق/تجهیزات اتاقی ندارد.' },
    'RULE:TERM-COUNT': { ok: false, reason: 'کتابخانهٔ تجهیزات و تعداد ترمینال تجهیز در دادهٔ شهر نیست.' },
    'RULE:EMPTY-ENC': { ok: false, reason: 'محفظهٔ مستقل (داکت/سینی) در دادهٔ موجود وجود ندارد.' },
    'RULE:SEP-POWER': { ok: true, note: 'خطوط مخابرات در برابر خطوط برق موجود' },
    'RULE:TOWER-EASEMENT': { ok: false, reason: 'دکل/آنتن مخابراتی در دادهٔ موجود ثبت نشده است.' },
    'RULE:TOWER-BLD': { ok: false, reason: 'دکل مخابراتی در دادهٔ موجود ثبت نشده است.' },
    'RULE:CAB-BLD': { ok: true, note: 'جعبه‌های توزیع برق در برابر ساختمان‌های موجود' },
    'RULE:MH-SPACING': { ok: true, note: '۶۲۰ منهول مخابرات موجود' },
    'RULE:PARALLEL-CABLE': { ok: true, note: 'خطوط موجود با کاربری‌های متفاوت' },
    'RULE:CROSS-Z': { ok: true, note: 'تقاطع واقعی خطوط و عمق ثبت‌شده' },
    'RULE:BEND-RADIUS': { ok: true, note: 'هندسهٔ خطوط موجود؛ خطوط دوشکستی خم ندارند' },
    'RULE:DEPTH': { ok: true, note: 'عمق واقعی خطوط موجود' },
    'RULE:SLOPE': { ok: true, note: 'شیب مسیر بر اساس هندسه و عمق موجود' },
    'RULE:CABLE-LENGTH': { ok: true, note: 'طول واقعی خطوط موجود' },
    'RULE:CABLE-DIAMETER': { ok: false, reason: 'قطر کابل در دادهٔ موجود نیست؛ قطر مجرا جایگزین قطر کابل نمی‌شود.' },
    'RULE:ENC-DEPTH': { ok: true, note: 'عمق کانال‌های مخابراتی موجود' },
    'RULE:OUT-OF-BOUNDS': { ok: true, note: 'مختصات گره‌ها و خطوط موجود' },
    'RULE:ORPHAN-LIB': { ok: false, reason: 'دارایی‌های شهر به کتابخانهٔ تجهیزات متصل نیستند.' },
    'RULE:INVALID-Z': { ok: true, note: 'عمق ثبت‌شدهٔ گره‌ها و خطوط موجود' },
    'RULE:CABLE-NO-ENC': { ok: false, reason: 'کانال‌های مخابراتی خود مسیر عبور هستند؛ تخصیص محفظهٔ جدا ندارند.' }
  };
  function cityRuleApplicability(rule) {
    const id = typeof rule === 'string' ? rule : (rule && rule.id);
    if (!id) return { ok: true, note: 'قاعده روی دادهٔ موجود اجرا می‌شود.' };
    if (CITY_RULE_INFO[id]) return CITY_RULE_INFO[id];
    if (String(id).indexOf('RULE:USR:') === 0) return { ok: true, note: 'قاعدهٔ سفارشی روی شبکهٔ موجود' };
    return { ok: true, note: 'قاعده روی دادهٔ موجود اجرا می‌شود.' };
  }
  P2.cityRuleApplicability = cityRuleApplicability;

  function cityRuleSource() {
    const sel = $i('rsSource');
    if (sel && (sel.value === 'city' || sel.value === 'workspace')) return sel.value;
    return P2.ruleSource === 'workspace' ? 'workspace' : 'city';
  }

  function buildCityRuleData(rules) {
    const C = window.CITY || {};
    const U = C.utilities || {};
    const meta = C.meta || {};
    const ground = 1700;
    const bbox = meta.bbox || null;
    const typeOf = util => util === 'electricity' ? 'power' : util === 'telecom' ? 'fiber' : util;
    const lines = [], nodes = [], services = [];
    ['water', 'electricity', 'gas', 'telecom'].forEach(util => {
      const u = U[util] || {};
      (u.lines || []).forEach(l => {
        if (!l || !Array.isArray(l.geometry)) return;
        const coords = l.geometry.filter(p => Array.isArray(p) && isFinite(p[0]) && isFinite(p[1]));
        if (coords.length < 2) return;
        const depth = isFinite(Number(l.depth)) ? Number(l.depth) : null;
        const z = ground - (depth == null ? 0 : depth);
        const route = { type: 'LineString', coordinates: coords.map(p => [p[0], p[1], z]) };
        lines.push({
          id: l.id, featureType: 'city-line', kind: 'line', source: 'city',
          utility: util, utilityFa: CITY_UTIL_FA[util] || util, type: typeOf(util),
          subtype: l.subtype || '', name: l.name || l.id, route,
          depth: depth, length: isFinite(Number(l.length)) ? Number(l.length) : 0,
          from: l.from || null, to: l.to || null, attrs: l.attrs || {}, z: z, ground: ground
        });
      });
      (u.nodes || []).forEach(n => {
        if (!n || !isFinite(n.lon) || !isFinite(n.lat)) return;
        const depth = isFinite(Number(n.depth)) ? Number(n.depth) : null;
        const z = ground - (depth == null ? 0 : depth);
        nodes.push({
          id: n.id, featureType: 'city-node', kind: 'node', source: 'city',
          utility: util, utilityFa: CITY_UTIL_FA[util] || util, type: typeOf(util),
          subtype: n.subtype || '', name: n.name || n.id, lon: n.lon, lat: n.lat,
          depth: depth, z: z, degree: isFinite(Number(n.degree)) ? Number(n.degree) : 0,
          isSource: !!n.source, attrs: n.attrs || {}, ground: ground
        });
      });
      (u.services || []).forEach(s => {
        if (!s || !Array.isArray(s.geometry)) return;
        const coords = s.geometry.filter(p => Array.isArray(p) && isFinite(p[0]) && isFinite(p[1]));
        if (coords.length < 2) return;
        const depth = isFinite(Number(s.depth)) ? Number(s.depth) : null;
        const z = ground - (depth == null ? 0 : depth);
        services.push({
          id: s.id, featureType: 'city-service', kind: 'line', source: 'city',
          utility: util, utilityFa: CITY_UTIL_FA[util] || util, type: typeOf(util),
          subtype: 'اتصال ساختمان', name: 'اتصال ' + (s.building || s.id),
          building: s.building || null, node: s.node || null, depth: depth,
          route: { type: 'LineString', coordinates: coords.map(p => [p[0], p[1], z]) },
          length: 0, attrs: {}, z: z, ground: ground
        });
      });
    });
    const buildings = (C.buildings || []).map(b => {
      const ring = (b.ring || []).filter(p => Array.isArray(p) && isFinite(p[0]) && isFinite(p[1]));
      const cen = Array.isArray(b.cen) ? b.cen : (ring.length ? [ring[0][0], ring[0][1]] : null);
      return {
        id: b.id, featureType: 'city-building', kind: 'building', source: 'city',
        name: b.name || b.id, lon: cen ? cen[0] : null, lat: cen ? cen[1] : null,
        ring: ring, route: ring.length ? { type: 'LineString', coordinates: ring.map(p => [p[0], p[1], ground]) } : null,
        area: b.area || 0, height: b.height || 0, levels: b.levels || 0,
        services: b.services || {}, ground: ground
      };
    });
    const conflicts = (C.conflicts || []).map(c => Object.assign({}, c, {
      featureType: 'city-conflict', kind: 'conflict', source: 'city', ground: ground
    }));
    return {
      source: 'city', rules: rules || [], ground: ground, bbox: bbox,
      lines: lines, nodes: nodes, services: services, buildings: buildings, conflicts: conflicts,
      lineById: new Map(lines.map(x => [x.id, x])),
      nodeById: new Map(nodes.map(x => [x.id, x])),
      buildingById: new Map(buildings.map(x => [x.id, x])),
      serviceById: new Map(services.map(x => [x.id, x]))
    };
  }

  function candidateLineType(type) {
    if (type === 'power') return 'power';
    if (type === 'copper') return 'copper';
    return 'fiber';
  }
  function applyCityCandidates(city, candidates) {
    const draft = Object.assign({}, city);
    draft.lines = (city.lines || []).slice();
    draft.nodes = (city.nodes || []).slice();
    draft.services = (city.services || []).slice();
    (candidates || []).forEach(c => {
      if (!c || !c.row) return;
      if (c.kind === 'cable') {
        const row = c.row;
        const raw = (row.route && row.route.coordinates) || [];
        const coords = raw.filter(p => Array.isArray(p) && isFinite(p[0]) && isFinite(p[1]));
        if (coords.length < 2) return;
        const zs = coords.map(p => isFinite(p[2]) ? p[2] : city.ground).filter(isFinite);
        const z = zs.length ? zs.reduce((a, b) => a + b, 0) / zs.length : city.ground;
        const aerial = z >= city.ground - 0.01;
        const depth = aerial ? null : city.ground - z;
        let length = isFinite(row.length) ? Number(row.length) : 0;
        if (!length) {
          for (let i = 1; i < coords.length; i++) length += distM(coords[i - 1], coords[i]);
        }
        draft.lines.push({
          id: row.id, featureType: 'city-line', kind: 'line', source: 'candidate', candidate: true,
          utility: row.type === 'power' ? 'electricity' : 'telecom',
          utilityFa: row.type === 'power' ? 'برق' : 'مخابرات', type: candidateLineType(row.type),
          subtype: row.type || 'cable', name: row.name || row.id,
          route: { type: 'LineString', coordinates: coords.map(p => [p[0], p[1], isFinite(p[2]) ? p[2] : z]) },
          depth: depth, aerial: aerial, length: length, from: row.fromTerminalId || null, to: row.toTerminalId || null,
          attrs: row.properties || {}, z: z, ground: city.ground
        });
      } else if (c.kind === 'equipment') {
        const row = c.row;
        if (!isFinite(row.lon) || !isFinite(row.lat)) return;
        const z = isFinite(row.z) ? Number(row.z) : city.ground;
        const category = row.category || row.type || row.eqType || 'equipment';
        draft.nodes.push({
          id: row.id, featureType: 'city-node', kind: 'node', source: 'candidate', candidate: true,
          utility: 'telecom', utilityFa: 'مخابرات', type: category,
          subtype: category, name: row.name || row.id, lon: row.lon, lat: row.lat,
          depth: city.ground - z, z: z, degree: 0, isSource: false,
          attrs: row.properties || {}, ground: city.ground
        });
      }
    });
    return draft;
  }
  function floorRooms(d, floorId) { return d.rooms.filter(r => r.floorId === floorId); }
  function roomEquip(d, roomId) { return d.equipment.filter(e => e.roomId === roomId); }
  async function renderIndoor() {
    const d = await loadData(true);
    const bsel = $i('inBld');
    if (bsel) {
      const cur = bsel.value;
      bsel.innerHTML = d.buildings.map(b => '<option value="' + esc(b.id) + '">' + esc(b.name) + '</option>').join('') || '<option value="">—</option>';
      if (cur && d.buildings.some(b => b.id === cur)) bsel.value = cur;
    }
    const bid = bsel && bsel.value;
    const fsel = $i('inFloor');
    const floors = d.floors.filter(f => f.buildingId === bid);
    if (fsel) {
      const cur = fsel.value;
      fsel.innerHTML = floors.map(f => '<option value="' + esc(f.id) + '">' + esc(f.name) + '</option>').join('') || '<option value="">—</option>';
      if (cur && floors.some(f => f.id === cur)) fsel.value = cur;
    }
    const fid = fsel && fsel.value;
    const rooms = fid ? floorRooms(d, fid) : d.rooms.filter(r => r.buildingId === bid);
    const eCount = fid ? rooms.reduce((s, r) => s + roomEquip(d, r.id).length, 0) : d.equipment.length;
    /* Keep an already-visible floor-plan overlay in sync with building/floor changes.
       Otherwise the old room polygons and map fit remain on the previous building. */
    const mapNow = mapObj();
    if (mapNow && mapNow.getLayer && mapNow.getLayer('p2-indoor-fill')) {
      if (rooms.length) renderIndoorMap(rooms);
      else if (mapNow.getSource('p2-indoor')) {
        try { mapNow.getSource('p2-indoor').setData({ type: 'FeatureCollection', features: [] }); } catch (_) {}
      }
    }
    if ($i('inStats')) $i('inStats').innerHTML =
      '<span>ساختمان <b>' + fmt(d.buildings.length) + '</b></span><span>طبقه <b>' + fmt(d.floors.length) + '</b></span>' +
      '<span>اتاق <b>' + fmt(rooms.length) + '</b></span><span>تجهیز <b>' + fmt(eCount) + '</b></span>' +
      '<span>نفوذ <b>' + fmt(d.penetrations.length) + '</b></span>';
    if ($i('inTree')) {
      const rows = [];
      rooms.forEach(r => {
        const eq = roomEquip(d, r.id);
        rows.push('<div class="p2-tree-row"><span class="p2-lvl">اتاق</span><b>' + esc(r.name) + '</b><span class="p0-muted">' + fmt(eq.length) + ' تجهیز · ارتفاع ' + fmt(r.height) + ' م</span></div>');
        eq.slice(0, 8).forEach(e => rows.push('<div class="p2-tree-row" style="padding-inline-start:22px"><span class="p2-lvl">تجهیز</span><span>' + esc(e.name) + '</span><span class="p0-muted">Z ' + fmt(e.z) + '</span></div>'));
      });
      $i('inTree').innerHTML = rows.join('') || '<div class="p0-muted">اتاقی ثبت نشده است.</div>';
    }
    if ($i('inFill')) {
      $i('inFill').innerHTML = d.enclosures.slice(0, 10).map(en => {
        const ratio = en.capacity ? (en.cableIds || []).length / en.capacity : 0;
        const cls = ratio > 0.8 ? 'bad' : ratio > 0.7 ? 'warn' : '';
        return '<div class="p2-fill-row"><span>' + esc(en.name) + '</span> <span class="p0-muted">' + fmt((en.cableIds || []).length) + '/' + fmt(en.capacity) + ' (' + fmt(ratio * 100, 0) + '%)</span><div class="p2-bar"><i class="' + cls + '" style="width:' + Math.min(100, ratio * 100) + '%"></i></div></div>';
      }).join('') || '<div class="p0-muted">محفظه‌ای ثبت نشده است.</div>';
    }
    const osel = $i('inOutage');
    if (osel) {
      osel.innerHTML = '<optgroup label="کابل">' + d.cables.slice(0, 80).map(c => '<option value="C:' + esc(c.id) + '">' + esc(c.name) + '</option>').join('') + '</optgroup>' +
        '<optgroup label="محفظه">' + d.enclosures.map(e => '<option value="E:' + esc(e.id) + '">' + esc(e.name) + '</option>').join('') + '</optgroup>';
    }
    return d;
  }
  function renderIndoorMap(rooms) {
    const m = mapObj(); if (!m || !m.isStyleLoaded()) return;
    const fc = { type: 'FeatureCollection', features: rooms.filter(r => r.polygon).map(r => ({ type: 'Feature', properties: { name: r.name }, geometry: { type: 'Polygon', coordinates: [r.polygon.map(p => [p[0], p[1], 0])] } })) };
    try {
      if (m.getSource('p2-indoor')) m.getSource('p2-indoor').setData(fc);
      else {
        m.addSource('p2-indoor', { type: 'geojson', data: fc });
        m.addLayer({ id: 'p2-indoor-fill', type: 'fill', source: 'p2-indoor', paint: { 'fill-color': '#a78bfa', 'fill-opacity': 0.25, 'fill-outline-color': '#a78bfa' } });
        m.addLayer({ id: 'p2-indoor-label', type: 'symbol', source: 'p2-indoor', layout: { 'text-field': ['get', 'name'], 'text-size': 11 }, paint: { 'text-color': '#e9f1fb', 'text-halo-color': '#101a2b', 'text-halo-width': 1.2 } });
      }
    } catch (_) {}
    /* The indoor ISP view owns the 3D/split map; do not let the legacy
       room overlay reappear or refit the camera while inside a building. */
    if (window.ISP && ISP.active) {
      ['p2-indoor-fill', 'p2-indoor-label'].forEach(id => {
        if (m.getLayer(id)) m.setLayoutProperty(id, 'visibility', 'none');
      });
      return;
    }
    const b = bboxOf(fc.features.map(f => f.geometry));
    if (b) m.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 60, duration: 650, maxZoom: 20 });
  }
  async function showFloorRooms() {
    const d = await loadData();
    const bid = $i('inBld') && $i('inBld').value;
    const fid = $i('inFloor') && $i('inFloor').value;
    const rooms = fid ? floorRooms(d, fid) : d.rooms.filter(r => r.buildingId === bid);
    renderIndoorMap(rooms);
    if (!rooms.length) toast('اتاقی برای نمایش نیست.');
  }
  async function importFloorPlan(file) {
    const d = await loadData();
    const fid = $i('inFloor') && $i('inFloor').value;
    const fl = d.floorById.get(fid);
    if (!fl) { toast('ابتدا طبقه را انتخاب کنید.'); return; }
    try {
      const parsed = await P1.parseFile(file, { format: 'auto', name: 'نقشهٔ ' + fl.name });
      const before = new Set(layers().map(l => l.id));
      await P1.importParsed(parsed, { name: 'نقشهٔ ' + fl.name, color: '#a78bfa', opacity: 0.6, topology: false, persist: true });
      const added = layers().filter(l => !before.has(l.id));
      for (const rec of added) { rec.metadata = Object.assign({}, rec.metadata || {}, { floorId: fl.id, indoor: true }); await P1.saveLayer(rec); }
      toast('نقشهٔ طبقه وارد شد.');
    } catch (e) { toast('خطا: ' + (e.message || e)); }
  }
  async function exportFloorPlan() {
    const d = await loadData();
    const fid = $i('inFloor') && $i('inFloor').value;
    const rooms = fid ? floorRooms(d, fid) : d.rooms;
    const feats = rooms.filter(r => r.polygon).map(r => ({ type: 'Feature', properties: { name: r.name, floorId: r.floorId, height: r.height }, geometry: { type: 'Polygon', coordinates: [r.polygon.map(p => [p[0], p[1], 0])] } }));
    if (!feats.length) { toast('هندسه‌ای برای خروجی نیست.'); return; }
    const layer = { id: 'INDOOR:EXPORT', name: 'نقشهٔ داخلی', features: feats, style: { color: '#a78bfa' }, metadata: {} };
    const res = await P1.exportLayers([layer], 'geojson', { name: 'indoor-floor' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(res.blob); a.download = res.name; document.body.appendChild(a); a.click(); a.remove();
    toast('خروجی نقشه گرفته شد.');
  }
  function equipmentOfTerminal(d, tid) { const t = d.termById.get(tid); return t ? d.equipById.get(t.equipmentId) : null; }
  function outageAnalysis(d, sel) {
    const affectedEquip = new Set(), affectedCables = new Set(), rootEnclosures = new Set();
    const addCable = cid => {
      if (affectedCables.has(cid)) return;
      affectedCables.add(cid);
      const c = d.cables.find(x => x.id === cid);
      if (!c) return;
      [c.fromTerminalId, c.toTerminalId].forEach(tid => { const e = equipmentOfTerminal(d, tid); if (e) affectedEquip.add(e.id); });
      (c.enclosureIds || []).forEach(eid => rootEnclosures.add(eid));
    };
    if (sel.startsWith('C:')) addCable(sel.slice(2));
    else if (sel.startsWith('E:')) {
      const en = d.enclosures.find(x => x.id === sel.slice(2));
      if (en) { rootEnclosures.add(en.id); (en.cableIds || []).forEach(addCable); }
    }
    affectedCables.forEach(cid => {
      const c = d.cables.find(x => x.id === cid); if (!c) return;
      d.cables.forEach(o => { if (o.id !== cid && (o.fromTerminalId === c.fromTerminalId || o.toTerminalId === c.fromTerminalId || o.fromTerminalId === c.toTerminalId || o.toTerminalId === c.toTerminalId)) addCable(o.id); });
    });
    const rooms = new Set([...affectedEquip].map(id => (d.equipById.get(id) || {}).roomId).filter(Boolean));
    return { equip: [...affectedEquip], cables: [...affectedCables], enclosures: [...rootEnclosures], rooms: [...rooms] };
  }
  async function runIndoorOutage() {
    const d = await loadData();
    const sel = $i('inOutage') && $i('inOutage').value;
    if (!sel) { statusText('inOutageRes', 'موردی انتخاب نشده است.'); return; }
    const r = outageAnalysis(d, sel);
    const roomNames = r.rooms.map(id => (d.rooms.find(x => x.id === id) || {}).name).filter(Boolean);
    status('inOutageRes', 'تجهیزات تحت تأثیر: <b>' + fmt(r.equip.length) + '</b> · کابل‌ها: <b>' + fmt(r.cables.length) + '</b> · اتاق‌ها: <b>' + fmt(r.rooms.length) + '</b>' + (roomNames.length ? '<br><span class="p0-muted">' + roomNames.slice(0, 20).map(esc).join('، ') + '</span>' : ''));
  }

  /* ================= Phase 3 — no-code rules scan ================= */
  const QUICK_RULE_IDS = new Set([
    'RULE:FREE-END',
    'RULE:DUCT-CAP', 'RULE:TRAY-CAP', 'RULE:CHANNEL-CAP', 'RULE:TERM-CAP',
    'RULE:SEP-POWER', 'RULE:DEPTH',
    'RULE:OUT-OF-BOUNDS', 'RULE:ORPHAN-LIB'
  ]);
  const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  function segX(a, b, c, d) {
    const o1 = orient(a, b, c), o2 = orient(a, b, d), o3 = orient(c, d, a), o4 = orient(c, d, b);
    return (o1 > 0) !== (o2 > 0) && (o3 > 0) !== (o4 > 0);
  }
  function segsOf(route) {
    const out = [], cs = (route && route.coordinates) || [];
    for (let i = 1; i < cs.length; i++) out.push([cs[i - 1], cs[i]]);
    return out;
  }
  function geomCoords(g) {
    if (!g) return [];
    if (g.type === 'Point') return [g.coordinates];
    return Array.isArray(g.coordinates) ? g.coordinates : [];
  }
  function localXY(p, lon0, lat0) {
    const R = 6378137, rad = Math.PI / 180;
    return [(p[0] - lon0) * rad * R * Math.cos(lat0 * rad), (p[1] - lat0) * rad * R];
  }
  function pointSegDist(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    if (!len2) return Math.hypot(p[0] - a[0], p[1] - a[1]);
    let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
  }
  function segSegDist(a, b, c, d) {
    const o1 = orient(a, b, c), o2 = orient(a, b, d), o3 = orient(c, d, a), o4 = orient(c, d, b);
    if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) return 0;
    return Math.min(pointSegDist(a, c, d), pointSegDist(b, c, d), pointSegDist(c, a, b), pointSegDist(d, a, b));
  }
  function minDistGeoms(a, b) {
    const ca = geomCoords(a), cb = geomCoords(b);
    if (!ca.length || !cb.length) return Infinity;
    const lon0 = ca[0][0], lat0 = ca[0][1];
    const A = ca.map(p => localXY(p, lon0, lat0));
    const B = cb.map(p => localXY(p, lon0, lat0));
    if (A.length === 1 && B.length === 1) return Math.hypot(A[0][0] - B[0][0], A[0][1] - B[0][1]);
    if (A.length === 1) {
      let best = Infinity;
      for (let j = 1; j < B.length; j++) best = Math.min(best, pointSegDist(A[0], B[j - 1], B[j]));
      return best;
    }
    if (B.length === 1) {
      let best = Infinity;
      for (let i = 1; i < A.length; i++) best = Math.min(best, pointSegDist(B[0], A[i - 1], A[i]));
      return best;
    }
    let best = Infinity;
    for (let i = 1; i < A.length; i++) for (let j = 1; j < B.length; j++) {
      const d = segSegDist(A[i - 1], A[i], B[j - 1], B[j]);
      if (d < best) best = d;
    }
    return best;
  }
  function minDistRoutes(a, b) { return minDistGeoms(a, b); }
  function geomOfRecord(kind, row) {
    if (!row) return null;
    if (kind === 'cable' || kind === 'enclosure') return row.route || null;
    if (kind === 'equipment' || kind === 'building') {
      if (!isFinite(row.lon) || !isFinite(row.lat)) return null;
      return { type: 'Point', coordinates: [row.lon, row.lat, isFinite(row.z) ? row.z : 0] };
    }
    return null;
  }
  function evaluateCityRules(city, full = true, opts) {
    opts = opts || {};
    const out = [];
    const onlyRuleId = opts.onlyRuleId || null;
    const rules = (city.rules || []).filter(r => r.status !== 'disabled'
      && (full || QUICK_RULE_IDS.has(r.id) || r.quickScan === true)
      && (!onlyRuleId || r.id === onlyRuleId)
      && (!opts.enforce || r.enforceOnCreate !== false)
      && cityRuleApplicability(r).ok);
    const related = (featureType, row, distanceM) => ({
      featureType, featureId: row.id,
      distanceM: distanceM == null || !isFinite(distanceM) ? null : Math.round(distanceM * 100) / 100
    });
    const push = (rule, featureType, featureId, messageFa, value, extra) => {
      out.push(Object.assign({
        id: 'VIO:CITY:' + rule.id.replace(/[^A-Z0-9]/gi, '') + ':' + featureId + ':' + out.length,
        ruleId: rule.id, featureType, featureId, severity: rule.severity,
        messageFa, status: 'open', detectedAt: now(),
        value: value == null ? null : value, source: 'scan', dataSource: 'city'
      }, extra || {}));
    };
    const cap = Math.max(1, Number(opts.cap) || 60);
    const ground = city.ground == null ? 1700 : city.ground;
    const bbox = city.bbox;
    const nodeGeom = n => ({ type: 'Point', coordinates: [n.lon, n.lat, n.z] });
    const isCabinet = n => /جعبه|کابینت|cabinet/i.test(String(n.subtype || '') + ' ' + String(n.type || ''));
    const isManhole = n => n.utility === 'telecom' && (String(n.id).indexOf(':MH:') !== -1 || /منهول/.test(String(n.subtype || '')));
    const isTerminal = n => n.utility === 'telecom' && (String(n.id).indexOf(':TM:') !== -1 || /ترمینال/.test(String(n.subtype || '')));
    const lineLabel = l => (l.name || l.id) + (l.utilityFa ? ' · ' + l.utilityFa : '');
    const nodeLabel = n => (n.name || n.id) + (n.utilityFa ? ' · ' + n.utilityFa : '');
    const pointInRing = (p, ring) => {
      if (!ring || ring.length < 3) return false;
      let inside = false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
        if (((yi > p[1]) !== (yj > p[1])) && p[0] < (xj - xi) * (p[1] - yi) / ((yj - yi) || 1e-12) + xi) inside = !inside;
      }
      return inside;
    };

    rules.forEach(rule => {
      const ex = rule.expression || {};
      let n = 0;
      const room = () => n < cap;

      if (ex.type === 'distance') {
        const tgtType = ex.target || 'power';
        const target = city.lines.filter(c => c.type === tgtType);
        const subjects = city.lines.filter(c => (c.utility === 'telecom' || c.type === 'fiber' || c.type === 'copper')
          && (!ex.from || c.type === ex.from) && c.type !== tgtType);
        for (const c of subjects) {
          if (!room()) break;
          const matches = [];
          for (const p of target) {
            if (p.id === c.id) continue;
            const dd = minDistGeoms(c.route, p.route);
            if (dd < ex.minM) matches.push({ row: p, d: dd });
          }
          if (matches.length) {
            matches.sort((a, b) => a.d - b.d);
            const who = matches[0].row, best = matches[0].d;
            push(rule, 'city-line', c.id,
              rule.nameFa + ' — ' + lineLabel(c) + ' / ' + lineLabel(who) + ' (فاصله ' + best.toFixed(1) + ' م)' +
              (matches.length > 1 ? ' · ' + fmt(matches.length) + ' عنصر مقابل' : ''), best,
              { related: matches.map(m => related('city-line', m.row, m.d)) });
            n++;
          }
        }
      } else if (ex.type === 'proximity') {
        const subj = ex.subject || {};
        const subjKind = subj.kind === 'equipment' ? 'equipment' : 'cable';
        const subjTypes = Array.isArray(subj.types) ? subj.types : [];
        const subjCats = Array.isArray(subj.categories) ? subj.categories : [];
        const subjects = subjKind === 'cable'
          ? city.lines.filter(c => !subjTypes.length || subjTypes.indexOf(c.type) !== -1)
          : city.nodes.filter(e => !subjCats.length || subjCats.indexOf(e.subtype) !== -1 || subjCats.indexOf(e.type) !== -1);
        const targetCfg = ex.target || {};
        const targetKinds = Array.isArray(targetCfg.kinds) ? targetCfg.kinds : ['cable', 'equipment'];
        const targetCableTypes = Array.isArray(targetCfg.cableTypes) ? targetCfg.cableTypes : [];
        const targetEqCats = Array.isArray(targetCfg.equipmentCategories) ? targetCfg.equipmentCategories : [];
        const maxM = ex.maxM == null ? 20 : Number(ex.maxM);
        subjects.forEach(s => {
          if (!room()) return;
          const sg = subjKind === 'cable' ? s.route : nodeGeom(s);
          if (!sg) return;
          let nearest = null, count = 0;
          const matches = [];
          const consider = (kind, row, geom) => {
            if (!geom) return;
            if (subjKind === 'cable' && kind === 'cable' && row.id === s.id) return;
            if (subjKind === 'equipment' && kind === 'equipment' && row.id === s.id) return;
            const dd = minDistGeoms(sg, geom);
            if (!(dd <= maxM)) return;
            count++;
            matches.push({ kind, row, d: dd });
            if (!nearest || dd < nearest.d) nearest = { kind, row, d: dd };
          };
          if (targetKinds.indexOf('cable') !== -1) city.lines.forEach(c => {
            if (targetCableTypes.length && targetCableTypes.indexOf(c.type) === -1) return;
            consider('cable', c, c.route);
          });
          if (targetKinds.indexOf('equipment') !== -1) city.nodes.forEach(e => {
            if (targetEqCats.length && targetEqCats.indexOf(e.subtype) === -1 && targetEqCats.indexOf(e.type) === -1) return;
            consider('equipment', e, nodeGeom(e));
          });
          if (targetKinds.indexOf('building') !== -1) city.buildings.forEach(b => consider('building', b, b.route));
          if (count && nearest) {
            const label = nearest.row.name || nearest.row.id;
            matches.sort((a, b) => a.d - b.d);
            push(rule, subjKind === 'cable' ? 'city-line' : 'city-node', s.id,
              rule.nameFa + ' — ' + (s.name || s.id) + ' (' + fmt(count) + ' مورد در شعاع ' + fmt(maxM) + ' متر؛ نزدیک‌ترین: ' + label + ' در ' + fmt(nearest.d) + ' متر)',
              nearest.d,
              { related: matches.map(m => related(m.kind === 'cable' ? 'city-line' : m.kind === 'equipment' ? 'city-node' : 'city-building', m.row, m.d)) });
            n++;
          }
        });
      } else if (ex.type === 'crossing') {
        const list = city.lines.filter(c => c.route && c.route.coordinates && c.route.coordinates.length > 1);
        outerCross:
        for (let i = 0; i < list.length; i++) {
          for (let j = i + 1; j < list.length; j++) {
            const A = list[i], B = list[j];
            if (A.type === B.type) continue;
            const sa = segsOf(A.route), sb = segsOf(B.route);
            let hit = false;
            for (const x of sa) { for (const y of sb) { if (segX(x[0], x[1], y[0], y[1])) { hit = true; break; } } if (hit) break; }
            if (!hit) continue;
            const za = (A.route.coordinates[0][2] || 0), zb = (B.route.coordinates[0][2] || 0);
            const dz = Math.abs(za - zb);
            if (dz < ex.minDeltaZ) {
              push(rule, 'city-line', A.id, rule.nameFa + ' — ' + lineLabel(A) + ' / ' + lineLabel(B) + ' (ΔZ ' + dz.toFixed(2) + ')', dz,
                { related: [related('city-line', B, null)] });
              n++;
              if (!room()) break outerCross;
            }
          }
        }
      } else if (ex.type === 'bend') {
        city.lines.forEach(c => {
          if (!room()) return;
          const cs = (c.route && c.route.coordinates) || [];
          let bad = false, worst = Infinity;
          for (let i = 1; i < cs.length - 1; i++) {
            const a = cs[i - 1], b = cs[i], e = cs[i + 1];
            const v1 = [a[0] - b[0], a[1] - b[1]], v2 = [e[0] - b[0], e[1] - b[1]];
            const n1 = Math.hypot(v1[0], v1[1]), n2 = Math.hypot(v2[0], v2[1]);
            if (!n1 || !n2) continue;
            const ang = Math.acos(Math.max(-1, Math.min(1, (v1[0] * v2[0] + v1[1] * v2[1]) / (n1 * n2))));
            const rad = Math.min(n1, n2) * 111320 / Math.max(0.02, ang);
            if (rad < ex.factor * (c.diameter || 0.01)) { bad = true; worst = Math.min(worst, rad); }
          }
          if (bad) { push(rule, 'city-line', c.id, rule.nameFa + ' — ' + lineLabel(c) + ' (شعاع ' + worst.toFixed(2) + ' م)', worst); n++; }
        });
      } else if (ex.type === 'depth') {
        city.lines.forEach(c => {
          if (!room()) return;
          if (c.depth == null) return;
          if (c.depth < ex.minM || c.depth > ex.maxM) {
            push(rule, 'city-line', c.id, rule.nameFa + ' — ' + lineLabel(c) + ' (عمق ' + c.depth.toFixed(2) + ' م)', c.depth);
            n++;
          }
        });
      } else if (ex.type === 'easement') {
        let fromList = [];
        if (ex.from && ex.from.indexOf('cabinet') !== -1) fromList = city.nodes.filter(isCabinet);
        else if (ex.from && ex.from.indexOf('manhole') !== -1) fromList = city.nodes.filter(isManhole);
        if (!fromList.length) return;
        let tgt = [];
        if ((ex.target || '') === 'building') tgt = city.buildings;
        else if ((ex.target || '') === 'pole') tgt = city.nodes.filter(n => /تیر|pole/i.test(String(n.subtype || '')));
        fromList.forEach(e => {
          if (!room()) return;
          const matches = [];
          tgt.forEach(t => {
            if (t.id === e.id) return;
            const dd = (t.ring && pointInRing([e.lon, e.lat], t.ring)) ? 0 : minDistGeoms(nodeGeom(e), t.route || nodeGeom(t));
            if (dd < ex.minM) matches.push({ row: t, d: dd });
          });
          if (matches.length) {
            matches.sort((a, b) => a.d - b.d);
            const best = matches[0].d, who = matches[0].row;
            const peerType = (ex.target || '') === 'building' ? 'city-building' : 'city-node';
            push(rule, 'city-node', e.id, rule.nameFa + ' — ' + nodeLabel(e) + (who ? ' / ' + (who.name || who.id) : '') + ' (فاصله ' + best.toFixed(1) + ' م)' +
              (matches.length > 1 ? ' · ' + fmt(matches.length) + ' عنصر مقابل' : ''), best,
              { related: matches.map(m => related(peerType, m.row, m.d)) });
            n++;
          }
        });
      } else if (ex.type === 'spacing') {
        const fromList = city.nodes.filter(isManhole);
        outerSpace:
        for (let i = 0; i < fromList.length; i++) {
          for (let j = i + 1; j < fromList.length; j++) {
            const a = fromList[i], b = fromList[j];
            const dd = distM([a.lon, a.lat], [b.lon, b.lat]);
            if (dd < ex.minM) {
              push(rule, 'city-node', a.id, rule.nameFa + ' — ' + nodeLabel(a) + ' / ' + nodeLabel(b) + ' (فاصله ' + dd.toFixed(1) + ' م)', dd,
                { related: [related('city-node', b, dd)] });
              n++;
              if (!room()) break outerSpace;
            }
          }
        }
      } else if (ex.type === 'parallelSpacing') {
        const types = ex.types || ['fiber', 'copper', 'power'];
        const list = city.lines.filter(c => types.indexOf(c.type) !== -1);
        outerPar:
        for (let i = 0; i < list.length; i++) {
          for (let j = i + 1; j < list.length; j++) {
            const A = list[i], B = list[j];
            if (A.type === B.type) continue;
            const dd = minDistGeoms(A.route, B.route);
            if (dd < ex.minM) {
              push(rule, 'city-line', A.id, rule.nameFa + ' — ' + lineLabel(A) + ' / ' + lineLabel(B) + ' (' + dd.toFixed(2) + ' م)', dd,
                { related: [related('city-line', B, dd)] });
              n++;
              if (!room()) break outerPar;
            }
          }
        }
      } else if (ex.type === 'freeEnd') {
        const nodeSet = new Set(city.nodes.map(x => x.id));
        city.lines.filter(c => c.source === 'city').forEach(c => {
          if (!room()) return;
          if (!c.from || !c.to || !nodeSet.has(c.from) || !nodeSet.has(c.to)) {
            push(rule, 'city-line', c.id, rule.nameFa + ' — ' + lineLabel(c), null);
            n++;
          }
        });
      } else if (ex.type === 'unusedTerminal') {
        const used = new Set();
        city.lines.forEach(c => { if (c.from) used.add(c.from); if (c.to) used.add(c.to); });
        city.services.forEach(s => { if (s.node) used.add(s.node); });
        city.nodes.filter(isTerminal).forEach(t => {
          if (!room()) return;
          if (!used.has(t.id)) { push(rule, 'city-node', t.id, rule.nameFa + ' — ' + nodeLabel(t), 0); n++; }
        });
      } else if (ex.type === 'zeroLength') {
        city.lines.forEach(c => {
          if (!room()) return;
          const len = isFinite(c.length) ? c.length : 0;
          if (len < (ex.minM || 0.5)) { push(rule, 'city-line', c.id, rule.nameFa + ' — ' + lineLabel(c) + ' (' + len.toFixed(2) + ' م)', len); n++; }
        });
      } else if (ex.type === 'slope') {
        city.lines.forEach(c => {
          if (!room()) return;
          const cs = (c.route && c.route.coordinates) || [];
          let worst = 0;
          for (let i = 1; i < cs.length; i++) {
            const h = distM(cs[i - 1], cs[i]);
            const v = Math.abs((cs[i][2] || 0) - (cs[i - 1][2] || 0));
            const pct = h > 0.05 ? (v / h) * 100 : 0;
            if (pct > worst) worst = pct;
          }
          if (worst > (ex.maxPct || 25)) { push(rule, 'city-line', c.id, rule.nameFa + ' — ' + lineLabel(c) + ' (' + worst.toFixed(0) + '٪)', worst); n++; }
        });
      } else if (ex.type === 'cableLength') {
        city.lines.forEach(c => {
          if (!room()) return;
          if ((c.length || 0) > (ex.maxM || 250)) { push(rule, 'city-line', c.id, rule.nameFa + ' — ' + lineLabel(c) + ' (' + Math.round(c.length) + ' م)', c.length); n++; }
        });
      } else if (ex.type === 'enclosureDepth') {
        city.lines.filter(c => c.utility === 'telecom').forEach(c => {
          if (!room()) return;
          if (c.depth == null) return;
          if (c.depth < ex.minM || c.depth > ex.maxM) {
            push(rule, 'city-line', c.id, rule.nameFa + ' — ' + lineLabel(c) + ' (عمق ' + c.depth.toFixed(2) + ' م)', c.depth);
            n++;
          }
        });
      } else if (ex.type === 'outOfBounds') {
        if (!bbox) return;
        city.nodes.forEach(nn => {
          if (!room()) return;
          if (nn.lon < bbox[0] || nn.lon > bbox[2] || nn.lat < bbox[1] || nn.lat > bbox[3]) {
            push(rule, 'city-node', nn.id, rule.nameFa + ' — ' + nodeLabel(nn), null);
            n++;
          }
        });
        city.lines.forEach(c => {
          if (!room()) return;
          const bad = ((c.route && c.route.coordinates) || []).some(p => p[0] < bbox[0] || p[0] > bbox[2] || p[1] < bbox[1] || p[1] > bbox[3]);
          if (bad) { push(rule, 'city-line', c.id, rule.nameFa + ' — ' + lineLabel(c), null); n++; }
        });
      } else if (ex.type === 'invalidZ') {
        city.nodes.forEach(nn => {
          if (!room()) return;
          if (nn.depth == null || !isFinite(nn.depth) || nn.depth <= 0) {
            push(rule, 'city-node', nn.id, rule.nameFa + ' — ' + nodeLabel(nn), nn.depth);
            n++;
          }
        });
        city.lines.forEach(c => {
          if (!room()) return;
          if (c.candidate && c.aerial) return;
          if (c.depth == null || !isFinite(c.depth) || c.depth <= 0) {
            push(rule, 'city-line', c.id, rule.nameFa + ' — ' + lineLabel(c), c.depth);
            n++;
          }
        });
      }
    });
    return out;
  }

  function evaluateRules(d, full = true, opts) {
    opts = opts || {};
    const out = [];
    const onlyRuleId = opts.onlyRuleId || null;
    const rules = d.rules.filter(r => r.status !== 'disabled'
      && (full || QUICK_RULE_IDS.has(r.id) || r.quickScan === true)
      && (!onlyRuleId || r.id === onlyRuleId)
      && (!opts.enforce || r.enforceOnCreate !== false));
    const related = (featureType, row, distanceM) => ({
      featureType, featureId: row.id,
      distanceM: distanceM == null || !isFinite(distanceM) ? null : Math.round(distanceM * 100) / 100
    });
    const push = (rule, featureType, featureId, messageFa, value, extra) => {
      out.push(Object.assign({
        id: 'VIO:SCAN:' + rule.id.replace(/[^A-Z0-9]/gi, '') + ':' + featureId + ':' + out.length,
        ruleId: rule.id, featureType, featureId, severity: rule.severity,
        messageFa, status: 'open', detectedAt: now(),
        value: value == null ? null : value, source: 'scan', dataSource: 'workspace'
      }, extra || {}));
    };
    const cap = Math.max(1, Number(opts.cap) || 60);
    const site = d.sites[0] || {};
    const ground = isFinite(site.groundElevation) ? site.groundElevation : 1700;
    const bbox = site.bbox;
    const libCat = e => { const l = d.libraryById.get(e.libraryId); return l ? l.category : ''; };
    const eqOfCats = cats => d.equipment.filter(e => cats.indexOf(libCat(e)) !== -1);
    const targetPoints = target => {
      if (target === 'building') return d.buildings.map(b => ({ id: b.id, name: b.name, lon: b.lon, lat: b.lat, kind: 'building' }));
      const cats = Array.isArray(target) ? target : [target];
      return eqOfCats(cats).map(e => ({ id: e.id, name: e.name, lon: e.lon, lat: e.lat, kind: 'equipment' }));
    };
    const termUse = {};
    d.cables.forEach(c => {
      if (c.fromTerminalId) termUse[c.fromTerminalId] = (termUse[c.fromTerminalId] || 0) + 1;
      if (c.toTerminalId) termUse[c.toTerminalId] = (termUse[c.toTerminalId] || 0) + 1;
    });
    const pairDist = {};
    const pd = (a, b) => {
      const k = a.id < b.id ? a.id + '|' + b.id : b.id + '|' + a.id;
      if (!(k in pairDist)) pairDist[k] = minDistRoutes(a.route, b.route);
      return pairDist[k];
    };
    const routeZ = c => {
      const cs = (c.route && c.route.coordinates) || [];
      return cs.length ? cs.reduce((s, p) => s + (p[2] || 0), 0) / cs.length : 0;
    };

    rules.forEach(rule => {
      const ex = rule.expression || {};
      let n = 0;
      const room = () => n < cap;

      if (ex.type === 'distance') {
        const tgtType = ex.target || 'power';
        const target = d.cables.filter(c => c.type === tgtType);
        d.cables.filter(c => (!ex.from || c.type === ex.from) && c.type !== tgtType).forEach(c => {
          if (!room()) return;
          const matches = [];
          target.forEach(p => { if (p.id === c.id) return; const dd = pd(c, p); if (dd < ex.minM) matches.push({ row: p, d: dd }); });
          if (matches.length) {
            matches.sort((a, b) => a.d - b.d);
            const best = matches[0].d;
            push(rule, 'cable', c.id, rule.nameFa + ' — ' + c.name + ' (فاصله ' + best.toFixed(1) + ' م)' +
              (matches.length > 1 ? ' · ' + fmt(matches.length) + ' عنصر مقابل' : ''), best,
              { related: matches.map(m => related('cable', m.row, m.d)) });
            n++;
          }
        });
      } else if (ex.type === 'proximity') {
        const subj = ex.subject || {};
        const subjKind = subj.kind === 'equipment' ? 'equipment' : 'cable';
        const subjTypes = Array.isArray(subj.types) ? subj.types : [];
        const subjCats = Array.isArray(subj.categories) ? subj.categories : [];
        const subjects = subjKind === 'cable'
          ? d.cables.filter(c => !subjTypes.length || subjTypes.indexOf(c.type) !== -1)
          : d.equipment.filter(e => !subjCats.length || subjCats.indexOf(e.category || libCat(e)) !== -1);
        const targetCfg = ex.target || {};
        const targetKinds = Array.isArray(targetCfg.kinds) ? targetCfg.kinds : ['cable', 'equipment'];
        const targetCableTypes = Array.isArray(targetCfg.cableTypes) ? targetCfg.cableTypes : [];
        const targetEqCats = Array.isArray(targetCfg.equipmentCategories) ? targetCfg.equipmentCategories : [];
        const maxM = ex.maxM == null ? 20 : Number(ex.maxM);
        const ignoreConnected = ex.ignoreConnected !== false;
        const ignoreSameEnclosure = !!ex.ignoreSameEnclosure;
        subjects.forEach(s => {
          if (!room()) return;
          const sg = geomOfRecord(subjKind, s);
          if (!sg) return;
          const connectedTerms = new Set(), connectedEquipment = new Set(), connectedCables = new Set();
          if (subjKind === 'cable') {
            [s.fromTerminalId, s.toTerminalId].forEach(tid => {
              if (!tid) return;
              connectedTerms.add(tid);
              const t = d.termById && d.termById.get(tid);
              if (t && t.equipmentId) connectedEquipment.add(t.equipmentId);
            });
            if (ignoreConnected) d.cables.forEach(o => {
              if (o.id === s.id) return;
              if (connectedTerms.has(o.fromTerminalId) || connectedTerms.has(o.toTerminalId)) connectedCables.add(o.id);
            });
          }
          let nearest = null, count = 0;
          const matches = [];
          const consider = (kind, row, geom) => {
            if (!geom) return;
            if (subjKind === 'cable' && kind === 'cable' && row.id === s.id) return;
            if (subjKind === 'equipment' && kind === 'equipment' && row.id === s.id) return;
            if (subjKind === 'cable' && ignoreConnected) {
              if (kind === 'equipment' && connectedEquipment.has(row.id)) return;
              if (kind === 'cable' && connectedCables.has(row.id)) return;
            }
            if (subjKind === 'cable' && kind === 'cable' && ignoreSameEnclosure) {
              const a = s.enclosureIds || [], b = row.enclosureIds || [];
              if (a.length && b.length && a.some(id => b.indexOf(id) !== -1)) return;
            }
            const dd = minDistGeoms(sg, geom);
            if (!(dd <= maxM)) return;
            count++;
            matches.push({ kind, row, d: dd });
            if (!nearest || dd < nearest.d) nearest = { kind, row, d: dd };
          };
          if (targetKinds.indexOf('cable') !== -1) d.cables.forEach(c => {
            if (targetCableTypes.length && targetCableTypes.indexOf(c.type) === -1) return;
            consider('cable', c, geomOfRecord('cable', c));
          });
          if (targetKinds.indexOf('equipment') !== -1) d.equipment.forEach(e => {
            const cat = e.category || libCat(e);
            if (targetEqCats.length && targetEqCats.indexOf(cat) === -1) return;
            consider('equipment', e, geomOfRecord('equipment', e));
          });
          if (targetKinds.indexOf('building') !== -1) (d.buildings || []).forEach(b => consider('building', b, geomOfRecord('building', b)));
          if (count && nearest) {
            const label = nearest.row.name || nearest.row.id;
            const msg = rule.nameFa + ' — ' + (s.name || s.id) + ' (' + fmt(count) + ' مورد در شعاع ' + fmt(maxM) + ' متر؛ نزدیک‌ترین: ' + label + ' در ' + fmt(nearest.d) + ' متر)';
            matches.sort((a, b) => a.d - b.d);
            push(rule, subjKind, s.id, msg, nearest.d,
              { related: matches.map(m => related(m.kind, m.row, m.d)) });
            n++;
          }
        });
      } else if (ex.type === 'fill') {
        d.enclosures.filter(en => !ex.enclosureType || en.type === ex.enclosureType).forEach(en => {
          if (!room()) return;
          const ratio = en.capacity ? (en.cableIds || []).length / en.capacity : 0;
          if (ratio > ex.maxRatio) { push(rule, 'enclosure', en.id, rule.nameFa + ' — ' + en.name + ' (' + Math.round(ratio * 100) + '%)', ratio); n++; }
        });
      } else if (ex.type === 'capacity') {
        d.terminals.forEach(t => {
          if (!room()) return;
          const u = termUse[t.id] || 0;
          if (u > (ex.max || 1)) { push(rule, 'terminal', t.id, rule.nameFa + ' — ' + t.name + ' (' + u + ' اتصال)', u); n++; }
        });
      } else if (ex.type === 'crossing') {
        const list = d.cables.filter(c => c.route && c.route.coordinates && c.route.coordinates.length > 1).slice(0, 140);
        for (let i = 0; i < list.length && room(); i++) {
          for (let j = i + 1; j < list.length && room(); j++) {
            const A = list[i], B = list[j];
            if (A.type === B.type) continue;
            const sa = segsOf(A.route), sb = segsOf(B.route);
            let hit = false;
            for (const x of sa) { for (const y of sb) { if (segX(x[0], x[1], y[0], y[1])) { hit = true; break; } } if (hit) break; }
            if (hit) {
              const za = (A.route.coordinates[0][2] || 0), zb = (B.route.coordinates[0][2] || 0);
              if (Math.abs(za - zb) < ex.minDeltaZ) { push(rule, 'cable', A.id, rule.nameFa + ' — ' + A.name + ' / ' + B.name + ' (ΔZ ' + Math.abs(za - zb).toFixed(2) + ')', Math.abs(za - zb),
                { related: [related('cable', B, null)] }); n++; }
            }
          }
        }
      } else if (ex.type === 'bend') {
        d.cables.forEach(c => {
          if (!room()) return;
          const cs = (c.route && c.route.coordinates) || [];
          let bad = false, worst = Infinity;
          for (let i = 1; i < cs.length - 1; i++) {
            const a = cs[i - 1], b = cs[i], e = cs[i + 1];
            const v1 = [a[0] - b[0], a[1] - b[1]], v2 = [e[0] - b[0], e[1] - b[1]];
            const n1 = Math.hypot(v1[0], v1[1]), n2 = Math.hypot(v2[0], v2[1]);
            if (!n1 || !n2) continue;
            const ang = Math.acos(Math.max(-1, Math.min(1, (v1[0] * v2[0] + v1[1] * v2[1]) / (n1 * n2))));
            const rad = Math.min(n1, n2) * 111320 / Math.max(0.02, ang);
            if (rad < ex.factor * (c.diameter || 0.01)) { bad = true; worst = Math.min(worst, rad); }
          }
          if (bad) { push(rule, 'cable', c.id, rule.nameFa + ' — ' + c.name + ' (شعاع ' + worst.toFixed(2) + ' م)', worst); n++; }
        });
      } else if (ex.type === 'depth') {
        d.cables.forEach(c => {
          if (!room()) return;
          const z = routeZ(c);
          if (z > ground + 0.5) return; // aerial span; depth rule applies to buried routes
          const depth = ground - z;
          if (depth < ex.minM || depth > ex.maxM) { push(rule, 'cable', c.id, rule.nameFa + ' — ' + c.name + ' (عمق ' + depth.toFixed(2) + ' م)', depth); n++; }
        });
      } else if (ex.type === 'easement' || ex.type === 'spacing') {
        const fromList = eqOfCats(ex.from || ['tower', 'antenna']);
        const tgt = (ex.type === 'spacing' && !ex.target) ? fromList : targetPoints(ex.target || 'pole');
        fromList.forEach(e => {
          if (!room()) return;
          const matches = [];
          tgt.forEach(t => {
            if (t.id === e.id) return;
            const dd = distM([e.lon, e.lat], [t.lon, t.lat]);
            if (dd < ex.minM) matches.push({ row: t, d: dd });
          });
          if (matches.length) {
            matches.sort((a, b) => a.d - b.d);
            const best = matches[0].d, who = matches[0].row;
            push(rule, 'equipment', e.id, rule.nameFa + ' — ' + e.name + (who ? ' / ' + who.name : '') + ' (فاصله ' + best.toFixed(1) + ' م)' +
              (matches.length > 1 ? ' · ' + fmt(matches.length) + ' عنصر مقابل' : ''), best,
              { related: matches.map(m => related(m.row.kind || 'equipment', m.row, m.d)) });
            n++;
          }
        });
      } else if (ex.type === 'parallelSpacing') {
        const types = ex.types || ['fiber', 'copper', 'power'];
        const list = d.cables.filter(c => types.indexOf(c.type) !== -1).slice(0, 120);
        for (let i = 0; i < list.length && room(); i++) {
          for (let j = i + 1; j < list.length && room(); j++) {
            const A = list[i], B = list[j];
            if (A.type === B.type) continue;
            const dd = pd(A, B);
            if (dd < ex.minM) { push(rule, 'cable', A.id, rule.nameFa + ' — ' + A.name + ' / ' + B.name + ' (' + dd.toFixed(2) + ' م)', dd,
              { related: [related('cable', B, dd)] }); n++; }
          }
        }
      } else if (ex.type === 'freeEnd') {
        d.cables.forEach(c => {
          if (!room()) return;
          if (!c.fromTerminalId || !c.toTerminalId) { push(rule, 'cable', c.id, rule.nameFa + ' — ' + c.name, null); n++; }
        });
      } else if (ex.type === 'roomCapacity') {
        d.rooms.forEach(r => {
          if (!room()) return;
          const cnt = d.equipment.filter(e => e.roomId === r.id).length;
          if (cnt > (ex.max || 8)) { push(rule, 'room', r.id, rule.nameFa + ' — ' + r.name + ' (' + cnt + ' تجهیز)', cnt); n++; }
        });
      } else if (ex.type === 'unusedTerminal') {
        d.terminals.forEach(t => {
          if (!room()) return;
          if ((termUse[t.id] || 0) === 0) { push(rule, 'terminal', t.id, rule.nameFa + ' — ' + t.name, 0); n++; }
        });
      } else if (ex.type === 'zeroLength') {
        d.cables.forEach(c => {
          if (!room()) return;
          const len = isFinite(c.length) ? c.length : 0;
          if (len < (ex.minM || 0.5)) { push(rule, 'cable', c.id, rule.nameFa + ' — ' + c.name + ' (' + len.toFixed(2) + ' م)', len); n++; }
        });
      } else if (ex.type === 'terminalCount') {
        d.equipment.forEach(e => {
          if (!room()) return;
          const lib = d.libraryById.get(e.libraryId);
          const limit = ex.max != null ? ex.max : ((lib && lib.terminalsSchema) ? lib.terminalsSchema.length : 0);
          const cnt = (e.terminals || []).length;
          if (cnt > limit) { push(rule, 'equipment', e.id, rule.nameFa + ' — ' + e.name + ' (' + cnt + ' ترمینال)', cnt); n++; }
        });
      } else if (ex.type === 'emptyEnclosure') {
        d.enclosures.forEach(en => {
          if (!room()) return;
          if (!(en.cableIds || []).length) { push(rule, 'enclosure', en.id, rule.nameFa + ' — ' + en.name, 0); n++; }
        });
      } else if (ex.type === 'slope') {
        d.cables.forEach(c => {
          if (!room()) return;
          const cs = (c.route && c.route.coordinates) || [];
          let worst = 0;
          for (let i = 1; i < cs.length; i++) {
            const h = distM(cs[i - 1], cs[i]);
            const v = Math.abs((cs[i][2] || 0) - (cs[i - 1][2] || 0));
            const pct = h > 0.05 ? (v / h) * 100 : 0;
            if (pct > worst) worst = pct;
          }
          if (worst > (ex.maxPct || 25)) { push(rule, 'cable', c.id, rule.nameFa + ' — ' + c.name + ' (' + worst.toFixed(0) + '٪)', worst); n++; }
        });
      } else if (ex.type === 'cableLength') {
        d.cables.forEach(c => {
          if (!room()) return;
          if ((c.length || 0) > (ex.maxM || 250)) { push(rule, 'cable', c.id, rule.nameFa + ' — ' + c.name + ' (' + Math.round(c.length) + ' م)', c.length); n++; }
        });
      } else if (ex.type === 'diameter') {
        d.cables.forEach(c => {
          if (!room()) return;
          const dm = c.diameter || 0;
          if (dm < (ex.minM || 0) || dm > (ex.maxM || Infinity)) { push(rule, 'cable', c.id, rule.nameFa + ' — ' + c.name + ' (' + dm + ' م)', dm); n++; }
        });
      } else if (ex.type === 'enclosureDepth') {
        d.enclosures.filter(en => !ex.types || ex.types.indexOf(en.type) !== -1).forEach(en => {
          if (!room()) return;
          const zs = ((en.route && en.route.coordinates) || []).map(p => p[2]).filter(isFinite);
          if (!zs.length) return;
          const depth = ground - zs.reduce((a, b) => a + b, 0) / zs.length;
          if (depth < ex.minM || depth > ex.maxM) { push(rule, 'enclosure', en.id, rule.nameFa + ' — ' + en.name + ' (عمق ' + depth.toFixed(2) + ' م)', depth); n++; }
        });
      } else if (ex.type === 'outOfBounds') {
        if (bbox) d.equipment.forEach(e => {
          if (!room()) return;
          if (e.lon < bbox[0] || e.lon > bbox[2] || e.lat < bbox[1] || e.lat > bbox[3]) { push(rule, 'equipment', e.id, rule.nameFa + ' — ' + e.name, null); n++; }
        });
      } else if (ex.type === 'orphanLibrary') {
        d.equipment.forEach(e => {
          if (!room()) return;
          if (!e.libraryId || !d.libraryById.get(e.libraryId)) { push(rule, 'equipment', e.id, rule.nameFa + ' — ' + e.name, null); n++; }
        });
      } else if (ex.type === 'invalidZ') {
        d.equipment.forEach(e => {
          if (!room()) return;
          if (!isFinite(e.z) || e.z <= 0) { push(rule, 'equipment', e.id, rule.nameFa + ' — ' + e.name, e.z); n++; }
        });
      } else if (ex.type === 'cableEnclosure') {
        d.cables.forEach(c => {
          if (!room()) return;
          if (!(c.enclosureIds || []).length) { push(rule, 'cable', c.id, rule.nameFa + ' — ' + c.name, null); n++; }
        });
      }
    });
    return out;
  }
  function violationKey(v) {
    const peers = (v.related || []).map(r => (r.featureType || '') + ':' + (r.featureId || '')).join(',');
    return [v.ruleId, v.featureType, v.featureId, v.messageFa, peers].join('|');
  }
  function applyCandidates(d, candidates) {
    const draft = Object.assign({}, d);
    draft.cables = (d.cables || []).slice();
    draft.equipment = (d.equipment || []).slice();
    draft.terminals = (d.terminals || []).slice();
    draft.enclosures = (d.enclosures || []).slice();
    draft.rooms = (d.rooms || []).slice();
    (candidates || []).forEach(c => {
      if (!c || !c.row) return;
      if (c.kind === 'cable') draft.cables.push(c.row);
      else if (c.kind === 'equipment') {
        draft.equipment.push(c.row);
        (c.terminals || []).forEach(t => draft.terminals.push(t));
      } else if (c.kind === 'terminal') draft.terminals.push(c.row);
      else if (c.kind === 'enclosure') draft.enclosures.push(c.row);
      else if (c.kind === 'room') draft.rooms.push(c.row);
    });
    draft.termById = new Map(draft.terminals.map(t => [t.id, t]));
    draft.equipById = new Map(draft.equipment.map(e => [e.id, e]));
    return draft;
  }
  async function validateCityCandidates(candidates, opts) {
    opts = opts || {};
    const d = await loadData(true);
    const base = buildCityRuleData(d.rules);
    const draft = applyCityCandidates(base, candidates);
    const cap = 10000;
    const baseV = evaluateCityRules(base, true, { enforce: true, cap });
    const afterV = evaluateCityRules(draft, true, { enforce: true, cap });
    const baseKeys = new Set(baseV.map(violationKey));
    const seen = new Set();
    const fresh = [];
    afterV.forEach(v => {
      const k = violationKey(v);
      if (baseKeys.has(k) || seen.has(k)) return;
      seen.add(k);
      fresh.push(v);
    });
    attachCandidateSubjectLabels(fresh, candidates);
    const byRule = new Map();
    fresh.forEach(v => {
      if (!byRule.has(v.ruleId)) byRule.set(v.ruleId, { rule: d.rules.find(r => r.id === v.ruleId) || null, violations: [] });
      byRule.get(v.ruleId).violations.push(v);
    });
    const failedRules = [...byRule.values()];
    const blocked = fresh.some(v => v.severity === 'forbidden');
    const checked = (d.rules || []).filter(r => r.status !== 'disabled'
      && r.enforceOnCreate !== false
      && cityRuleApplicability(r).ok).length;
    return { ok: !blocked, blocked, violations: fresh, failedRules, checked, label: opts.label || '', dataSource: 'city' };
  }
  async function validateCandidates(candidates, opts) {
    opts = opts || {};
    if ((opts.source || opts.mode || cityRuleSource()) === 'city') {
      return await validateCityCandidates(candidates, opts);
    }
    const d = await loadData(true);
    const cap = 10000;
    const base = evaluateRules(d, true, { enforce: true, cap });
    const draft = applyCandidates(d, candidates);
    const after = evaluateRules(draft, true, { enforce: true, cap });
    const baseKeys = new Set(base.map(violationKey));
    const seen = new Set();
    const fresh = [];
    after.forEach(v => {
      const k = violationKey(v);
      if (baseKeys.has(k) || seen.has(k)) return;
      seen.add(k);
      fresh.push(v);
    });
    attachCandidateSubjectLabels(fresh, candidates);
    const byRule = new Map();
    fresh.forEach(v => {
      if (!byRule.has(v.ruleId)) byRule.set(v.ruleId, { rule: d.rules.find(r => r.id === v.ruleId) || null, violations: [] });
      byRule.get(v.ruleId).violations.push(v);
    });
    const failedRules = [...byRule.values()];
    const blocked = fresh.some(v => v.severity === 'forbidden');
    const checked = d.rules.filter(r => r.status !== 'disabled' && r.enforceOnCreate !== false).length;
    return { ok: !blocked, blocked, violations: fresh, failedRules, checked, label: opts.label || '' };
  }
  function attachCandidateSubjectLabels(violations, candidates) {
    const rows = new Map();
    (candidates || []).forEach(c => {
      if (c && c.row && c.row.id != null) rows.set(String(c.row.id), c.row);
    });
    (violations || []).forEach(v => {
      const row = rows.get(String(v.featureId));
      if (!row) return;
      v.subjectLabel = row.name || (row.properties && row.properties.name) || row.id;
      v.subjectCode = shortElementCode(row.id);
    });
  }
  function ruleLimitInfo(rule) {
    const ex = (rule && rule.expression) || {};
    const m = value => (value == null || !isFinite(Number(value))) ? '' : fmt(Number(value)) + ' متر';
    if (ex.type === 'depth' && ex.minM != null && ex.maxM != null) return { label: 'محدودهٔ مجاز', value: m(ex.minM) + ' تا ' + m(ex.maxM) };
    if (ex.type === 'crossing' && ex.minDeltaZ != null) return { label: 'حداقل اختلاف ارتفاع', value: m(ex.minDeltaZ) };
    if (ex.type === 'cableLength' && ex.maxM != null) return { label: 'حداکثر مجاز', value: m(ex.maxM) };
    if (ex.type === 'proximity' && ex.maxM != null) return { label: 'حداقل مجاز', value: m(ex.maxM) };
    if (ex.minM != null) return { label: 'حداقل مجاز', value: m(ex.minM) };
    if (ex.maxM != null) return { label: 'حد مجاز', value: m(ex.maxM) };
    return null;
  }
  function ruleMetricValue(v, rule) {
    const ex = (rule && rule.expression) || {};
    const metricTypes = ['distance', 'proximity', 'easement', 'spacing', 'parallelSpacing', 'crossing', 'depth'];
    if (metricTypes.indexOf(ex.type) === -1) return null;
    const raw = v && v.value != null ? Number(v.value) : NaN;
    if (isFinite(raw)) return fmt(raw) + ' متر';
    const rel = violationRelatedInfo(v, P2.data).filter(x => x.distanceM != null).sort((a, b) => a.distanceM - b.distanceM);
    return rel.length ? fmt(rel[0].distanceM) + ' متر' : null;
  }
  function ruleMetricLabel(rule) {
    const ex = (rule && rule.expression) || {};
    if (ex.type === 'crossing') return 'اختلاف ارتفاع فعلی';
    if (ex.type === 'depth') return 'عمق فعلی';
    if (ex.type === 'cableLength') return 'طول فعلی';
    return 'فاصلهٔ فعلی';
  }
  function relatedKindLabel(peer) {
    const ft = String((peer && peer.featureType) || '');
    if (ft === 'cable') return 'کابل متخلف';
    if (ft === 'city-line') return peer && peer.type === 'power' ? 'خط برق متخلف' : 'کابل/خط متخلف';
    if (ft === 'city-node' || ft === 'equipment') return 'تجهیز متخلف';
    if (ft === 'city-building' || ft === 'building') return 'ساختمان متخلف';
    if (ft === 'terminal') return 'ترمینال متخلف';
    return 'عنصر مقابل';
  }
  function violationSubjectInfo(v, d) {
    const info = elementInfo(d || P2.data || {}, v.featureType, v.featureId);
    return {
      label: (v && (v.subjectLabel || v.subjectName)) || info.label || v.featureId,
      code: (v && v.subjectCode) || info.code || ''
    };
  }
  function showRuleCheckReport(result, opts) {
    opts = opts || {};
    const label = opts.label || result.label || 'ثبت عنصر';
    if (!result || !result.violations || !result.violations.length) {
      if (!opts.silentSuccess) toast(label + ' انجام شد؛ قواعد بررسی شد و موردی نقض نشد.');
      return Promise.resolve(true);
    }
    if (!result.blocked) {
      // Warnings still need an explicit confirmation, but only if the user is placing a new element.
      if (opts.warningsOnly === false) return Promise.resolve(true);
    }
    return new Promise(resolve => {
      const old = document.querySelector('.p2-rule-report-overlay');
      if (old) old.remove();
      const ov = document.createElement('div');
      ov.className = 'p2-rule-report-overlay';
      const failed = result.failedRules || [];
      const blocks = failed.map(f => {
        const r = f.rule || {};
        const bad = r.severity === 'forbidden';
        const limit = ruleLimitInfo(r);
        const rows = f.violations.slice(0, 3).map(v => {
          const rel = violationRelatedInfo(v, P2.data).slice().sort((a, b) => {
            const da = a.distanceM == null ? Infinity : a.distanceM;
            const db = b.distanceM == null ? Infinity : b.distanceM;
            return da - db;
          });
          const peer = rel[0] || null;
          const subj = violationSubjectInfo(v, P2.data);
          const current = ruleMetricValue(v, r);
          const showMetric = !!(limit || current);
          const peerHtml = peer ? '<span class="p2-rule-sep">|</span>' +
            '<span class="p2-rule-lbl">' + esc(relatedKindLabel(peer)) + ':</span>' +
            '<b>' + esc(peer.label || peer.featureId) + '</b>' +
            (peer.code ? '<i class="p2-rule-code">' + esc(peer.code) + '</i>' : '') : '';
          const metricHtml = showMetric ? '<div class="p2-rule-dist">' +
            '<span>' + esc(ruleMetricLabel(r)) + ': <b>' + (current ? esc(current) : '—') + '</b></span>' +
            '<span>' + esc(limit ? limit.label : 'حد مجاز') + ': <b>' + (limit ? esc(limit.value) : '—') + '</b></span>' +
            '</div>' : '';
          const msgHtml = (!showMetric || !peer) && v.messageFa ? '<div class="p2-rule-msg">' + esc(v.messageFa) + '</div>' : '';
          return '<div class="p2-rule-vio">' +
            '<div class="p2-rule-vio-line"><span class="p2-rule-lbl">المان:</span>' +
            '<b>' + esc(subj.label || v.featureId) + '</b>' +
            (subj.code ? '<i class="p2-rule-code">' + esc(subj.code) + '</i>' : '') +
            peerHtml + '</div>' + metricHtml + msgHtml + '</div>';
        }).join('');
        const more = f.violations.length > 3 ? '<div class="p2-rule-more">و ' + fmt(f.violations.length - 3) + ' مورد دیگر</div>' : '';
        return '<div class="p2-rule-fail ' + (bad ? 'bad' : 'warn') + '">' +
          '<div class="p2-rule-fail-h"><b>تخلف: ' + esc(r.nameFa || f.violations[0].ruleId) + '</b>' +
          '<span class="p2-sev ' + (bad ? 'forbidden' : 'warning') + '">' + (bad ? 'ممنوع' : 'هشدار') + '</span></div>' +
          (r.descriptionFa ? '<div class="p2-rule-law"><span>قانون:</span> «' + esc(r.descriptionFa) + '»</div>' : '') +
          rows + more + '</div>';
      }).join('');
      const title = result.blocked ? 'ثبت انجام نشد' : 'هشدار قواعد';
      const sub = label + ' · ' + (result.dataSource === 'city' ? 'شبکهٔ موجود · ' : 'دادهٔ طراحی · ') +
        fmt(result.checked || 0) + ' قاعده بررسی شد' +
        ' · ' + fmt(failed.length) + ' قاعده نقض شد' +
        (result.blocked ? ' · ثبت متوقف شد.' : ' · با هشدار ادامه می‌دهید؟');
      ov.innerHTML = '<div class="p2-rule-report" role="dialog" aria-modal="true" aria-labelledby="p2RuleReportTitle">' +
        '<div class="p2-rule-report-head"><b id="p2RuleReportTitle" class="' + (result.blocked ? 'bad' : 'warn') + '">' + title + '</b><button type="button" data-close aria-label="بستن">×</button></div>' +
        '<div class="p2-rule-report-sub">' + esc(sub) + '</div>' +
        '<div class="p2-rule-report-list">' + blocks + '</div>' +
        '<div class="p2-rule-report-foot">' +
        (result.blocked ? '' : '<button type="button" data-cancel>انصراف</button>') +
        '<button type="button" class="pri" data-ok>' + (result.blocked ? 'باشه' : 'ثبت با هشدار') + '</button></div>' +
        '</div>';
      document.body.appendChild(ov);
      const close = val => {
        document.removeEventListener('keydown', onKey);
        ov.remove();
        resolve(val);
      };
      const onKey = e => { if (e.key === 'Escape') close(false); };
      document.addEventListener('keydown', onKey);
      ov.addEventListener('click', e => { if (e.target === ov) close(false); });
      ov.querySelectorAll('[data-close]').forEach(el => { el.onclick = () => close(false); });
      ov.querySelectorAll('[data-cancel]').forEach(el => { el.onclick = () => close(false); });
      ov.querySelectorAll('[data-ok]').forEach(el => { el.onclick = () => close(!result.blocked); });
      setTimeout(() => { const b = ov.querySelector('[data-ok]'); if (b) b.focus(); }, 30);
    });
  }
  async function runRuleCheck(ruleId, opts) {
    opts = opts || {};
    const source = cityRuleSource();
    const d = await loadData(true);
    const rule = d.rules.find(r => r.id === ruleId);
    if (!rule) return { rule: null, count: 0, violations: [] };
    const old = (await P0.getAll('violations')).filter(v => v.ruleId === ruleId && (v.dataSource || 'workspace') === source);
    if (old.length) { try { await P0.delMany('violations', old.map(v => v.id)); } catch (_) {} }
    const fresh = source === 'city'
      ? evaluateCityRules(buildCityRuleData(d.rules), true, { onlyRuleId: ruleId, cap: 1000 })
      : evaluateRules(d, true, { onlyRuleId: ruleId, cap: 1000 });
    await P0.putMany('violations', fresh);
    P2.invalidate();
    try { if (window.P0 && P0.renderRules) await P0.renderRules(); } catch (_) {}
    try { await renderRules(); } catch (_) {}
    if (!opts.silent) toast('بررسی قاعده انجام شد: ' + fmt(fresh.length) + ' تخلف.');
    return { rule, count: fresh.length, violations: fresh };
  }
  /* ============ violation evidence: resolve every involved element ============ */
  function shortElementCode(id) {
    return String(id == null ? '' : id)
      .replace(/^[LNS]:(telecom|electricity|water|gas):/, '');
  }
  function elementInfo(d, featureType, featureId) {
    const ft = String(featureType || '');
    const fid = String(featureId || '');
    const make = (label, name, code, extra) => Object.assign({
      featureType: ft, featureId: fid,
      label: label || fid, name: name || label || fid,
      code: code || shortElementCode(fid)
    }, extra || {});
    if (d && d.city) {
      if (ft === 'city-line' || ft === 'city-service' || (!ft && (fid.indexOf('L:') === 0 || fid.indexOf('S:') === 0))) {
        const c = d.city.lineById.get(fid) || d.city.serviceById.get(fid);
        if (c) return make((c.name || c.id) + (c.utilityFa ? ' · ' + c.utilityFa : ''), c.name || c.id, shortElementCode(c.id), { utilityFa: c.utilityFa || '', type: c.type || '' });
      }
      if (ft === 'city-node' || (!ft && fid.indexOf('N:') === 0)) {
        const n = d.city.nodeById.get(fid);
        if (n) return make((n.name || n.id) + (n.utilityFa ? ' · ' + n.utilityFa : ''), n.name || n.id, shortElementCode(n.id), { utilityFa: n.utilityFa || '', type: n.type || '' });
      }
      if (ft === 'city-building' || (d.city.buildingById && d.city.buildingById.has(fid))) {
        const b = d.city.buildingById.get(fid);
        if (b) return make(b.name || b.id, b.name || b.id, shortElementCode(b.id), { type: 'building' });
      }
    }
    if (d) {
      if (ft === 'cable') {
        const c = (d.cables || []).find(x => x.id === fid);
        if (c) return make(c.name || c.id, c.name || c.id, shortElementCode(c.id), { type: c.type || '' });
      }
      if (ft === 'equipment') {
        const e = d.equipById && d.equipById.get(fid);
        if (e) return make(e.name || e.id, e.name || e.id, shortElementCode(e.id), { type: e.type || e.category || '' });
      }
      if (ft === 'enclosure') {
        const en = (d.enclosures || []).find(x => x.id === fid);
        if (en) return make(en.name || en.id, en.name || en.id, shortElementCode(en.id), { type: en.type || '' });
      }
      if (ft === 'terminal') {
        const t = d.termById && d.termById.get(fid);
        if (t) return make(t.name || t.id, t.name || t.id, shortElementCode(t.id), { type: t.type || '' });
      }
      if (ft === 'room') {
        const r = (d.rooms || []).find(x => x.id === fid);
        if (r) return make(r.name || r.id, r.name || r.id, shortElementCode(r.id), { type: 'room' });
      }
      if (ft === 'building') {
        const b = (d.buildings || []).find(x => x.id === fid);
        if (b) return make(b.name || b.id, b.name || b.id, shortElementCode(b.id), { type: 'building' });
      }
    }
    return make(fid, fid, shortElementCode(fid));
  }
  function violationRelatedInfo(v, d) {
    const list = v && Array.isArray(v.related) ? v.related : [];
    return list.map(r => Object.assign({}, elementInfo(d, r.featureType, r.featureId), {
      distanceM: r.distanceM == null ? null : Number(r.distanceM)
    }));
  }

  /* ============ violation focus: highlight the offending feature on 2D + 3D ============ */
  const VIO_SRC = 'p2-vio';
  const VIO_COLOR = { forbidden: '#ff3b4b', warning: '#f5a623' };
  let vio3d = null;

  function vioMidCoord(raw) {
    if (!raw || !raw.length) return null;
    if (raw.length === 1) return [raw[0][0], raw[0][1]];
    const segs = [];
    let total = 0;
    for (let i = 1; i < raw.length; i++) {
      const dx = (raw[i][0] - raw[i - 1][0]) * 111320 * Math.cos(raw[i][1] * Math.PI / 180);
      const dy = (raw[i][1] - raw[i - 1][1]) * 111320;
      const dist = Math.hypot(dx, dy);
      segs.push(dist); total += dist;
    }
    let half = total / 2;
    for (let i = 0; i < segs.length; i++) {
      if (half <= segs[i]) {
        const t = segs[i] ? half / segs[i] : 0;
        return [raw[i][0] + (raw[i + 1][0] - raw[i][0]) * t, raw[i][1] + (raw[i + 1][1] - raw[i][1]) * t];
      }
      half -= segs[i];
    }
    const last = raw[raw.length - 1];
    return [last[0], last[1]];
  }

  function vioCentroid(raw) {
    if (!raw || !raw.length) return null;
    const closed = raw.length > 2 && raw[0][0] === raw[raw.length - 1][0] && raw[0][1] === raw[raw.length - 1][1];
    const pts = closed ? raw.slice(0, -1) : raw;
    let sx = 0, sy = 0;
    pts.forEach(p => { sx += p[0]; sy += p[1]; });
    return [sx / pts.length, sy / pts.length];
  }

  function resolveViolationElement(d, featureType, featureId) {
    const ft = String(featureType || '');
    const fid = String(featureId || '');
    const mk = (geom, raw, name, extra) => Object.assign({
      geom, raw, name,
      labelAt: geom.type === 'Point' ? geom.coordinates : (geom.type === 'Polygon' ? vioCentroid(raw) : vioMidCoord(raw))
    }, extra || {});
    const city = d.city;
    if (city) {
      if (ft === 'city-line' || ft === 'city-service' || fid.indexOf('L:') === 0 || fid.indexOf('S:') === 0) {
        const c = city.lineById.get(fid) || city.serviceById.get(fid);
        if (c && c.route && c.route.coordinates && c.route.coordinates.length) {
          return mk({ type: 'LineString', coordinates: c.route.coordinates.map(p => [p[0], p[1]]) }, c.route.coordinates, (c.name || c.id) + (c.utilityFa ? ' · ' + c.utilityFa : ''));
        }
      }
      if (ft === 'city-node' || fid.indexOf('N:') === 0) {
        const n = city.nodeById.get(fid);
        if (n && isFinite(n.lon) && isFinite(n.lat)) {
          return mk({ type: 'Point', coordinates: [n.lon, n.lat] }, [[n.lon, n.lat, n.z || city.ground]], (n.name || n.id) + (n.utilityFa ? ' · ' + n.utilityFa : ''));
        }
      }
      if (ft === 'city-building' || city.buildingById.has(fid)) {
        const b = city.buildingById.get(fid);
        if (b && b.ring && b.ring.length > 2) {
          return mk({ type: 'Polygon', coordinates: [b.ring.map(p => [p[0], p[1]])] },
            b.ring.map(p => [p[0], p[1], city.ground]), b.name, { height: b.height || 0 });
        }
        if (b && isFinite(b.lon) && isFinite(b.lat)) {
          return mk({ type: 'Point', coordinates: [b.lon, b.lat] }, [[b.lon, b.lat, city.ground]], b.name, { height: b.height || 0 });
        }
      }
    }
    if (ft === 'cable' || fid.indexOf('CBL:') === 0) {
      const c = d.cables.find(x => x.id === fid);
      if (c && c.route && c.route.coordinates && c.route.coordinates.length) {
        return mk({ type: 'LineString', coordinates: c.route.coordinates.map(p => [p[0], p[1]]) }, c.route.coordinates, c.name);
      }
    }
    if (ft === 'enclosure' || fid.indexOf('ENC:') === 0) {
      const en = d.enclosures.find(x => x.id === fid);
      if (en && en.route && en.route.coordinates && en.route.coordinates.length) {
        return mk({ type: 'LineString', coordinates: en.route.coordinates.map(p => [p[0], p[1]]) }, en.route.coordinates, en.name);
      }
    }
    if (ft === 'equipment' || fid.indexOf('EQ:') === 0) {
      const e = d.equipById.get(fid) || d.equipment.find(x => x.id === fid);
      if (e && isFinite(e.lon) && isFinite(e.lat)) {
        return mk({ type: 'Point', coordinates: [e.lon, e.lat] }, [[e.lon, e.lat, e.z || 1700]], e.name);
      }
    }
    if (ft === 'terminal' || fid.indexOf('TRM:') === 0) {
      const t = d.termById.get(fid);
      const e = t && d.equipById.get(t.equipmentId);
      if (e) {
        return mk({ type: 'Point', coordinates: [e.lon, e.lat] }, [[e.lon, e.lat, e.z || 1700]], e.name + ' / ' + t.name);
      }
    }
    if (ft === 'building') {
      const b = (d.buildings || []).find(x => x.id === fid);
      if (b && isFinite(b.lon) && isFinite(b.lat)) {
        return mk({ type: 'Point', coordinates: [b.lon, b.lat] }, [[b.lon, b.lat, 1700]], b.name || b.id, { height: b.height || 0 });
      }
    }
    const rm = d.rooms.find(x => x.id === fid);
    if (ft === 'room' || rm) {
      const r = rm;
      if (r) {
        if (r.polygon && r.polygon.length > 2) {
          return mk({ type: 'Polygon', coordinates: [r.polygon.map(p => [p[0], p[1]])] },
            r.polygon.map(p => [p[0], p[1], 1700]), r.name, { height: r.height || 3.2 });
        }
        if (isFinite(r.lon) && isFinite(r.lat)) {
          return mk({ type: 'Point', coordinates: [r.lon, r.lat] }, [[r.lon, r.lat, 1700 + (r.height || 0)]], r.name, { height: r.height || 3.2 });
        }
      }
    }
    return null;
  }
  function violationResolve(v, d) {
    const rule = d.rules.find(r => r.id === v.ruleId);
    const subject = resolveViolationElement(d, v.featureType, v.featureId);
    if (!subject) return null;
    const found = Object.assign({}, subject, {
      label: [rule ? rule.nameFa : '', subject.name || ''].filter(Boolean).join(' — ')
    });
    found.related = violationRelatedInfo(v, d).map(info => {
      const el = resolveViolationElement(d, info.featureType, info.featureId);
      if (!el) return null;
      return Object.assign({}, el, {
        featureType: info.featureType, featureId: info.featureId,
        label: info.label, distanceM: info.distanceM, isPeer: true
      });
    }).filter(Boolean);
    return found;
  }

  function violLayers(m) {
    if (!m) return false;
    if (m.getSource(VIO_SRC)) return true;
    if (!m.getStyle || !m.getStyle()) return false;
    try {
      m.addSource(VIO_SRC, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      m.addLayer({ id: 'p2-vio-fill', type: 'fill', source: VIO_SRC, filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.3, 'fill-outline-color': ['get', 'color'] } });
      m.addLayer({ id: 'p2-vio-line-halo', type: 'line', source: VIO_SRC, filter: ['!=', ['geometry-type'], 'Point'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#0a1422', 'line-width': 10, 'line-opacity': 0.7 } });
      m.addLayer({ id: 'p2-vio-line', type: 'line', source: VIO_SRC, filter: ['!=', ['geometry-type'], 'Point'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 4.5, 'line-opacity': 1 } });
      m.addLayer({ id: 'p2-vio-halo', type: 'circle', source: VIO_SRC, filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 24, 'circle-color': ['get', 'color'], 'circle-opacity': 0.18, 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': 1.5 } });
      m.addLayer({ id: 'p2-vio-circle', type: 'circle', source: VIO_SRC, filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 10, 'circle-color': ['get', 'color'], 'circle-opacity': 0.95, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2.5 } });
      return true;
    } catch (e) { console.warn('[P2] vio layers', e); return false; }
  }

  function vioDispose(group) {
    if (!group) return;
    group.traverse(o => {
      if (o.geometry) { try { o.geometry.dispose(); } catch (_) {} }
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        mats.forEach(mm => { try { if (mm.map) mm.map.dispose(); mm.dispose(); } catch (_) {} });
      }
    });
    try { if (group.parent) group.parent.remove(group); } catch (_) {}
    try { if (typeof scene !== 'undefined') scene.remove(group); } catch (_) {}
  }

  function removeVioMarker() {
    if (P2.vioMarker) {
      try { P2.vioMarker.remove(); } catch (_) {}
      P2.vioMarker = null;
    }
  }

  function setVioMarker(found, sev) {
    removeVioMarker();
    if (!found.labelAt) return;
    if (typeof maplibregl === 'undefined' || !maplibregl.Marker) return;
    const el = document.createElement('div');
    el.className = 'vio-flag ' + (sev === 'forbidden' ? 'bad' : 'warn');
    el.textContent = found.label;
    try {
      P2.vioMarker = new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, -12] })
        .setLngLat(found.labelAt).addTo(map);
    } catch (e) { console.warn('[P2] vio marker', e); }
  }

  function removeVioPopup() {
    try { if (P2.vioPopup) P2.vioPopup.remove(); } catch (_) {}
    P2.vioPopup = null;
    try { if (P2.vioCard && P2.vioCard.parentNode) P2.vioCard.parentNode.removeChild(P2.vioCard); } catch (_) {}
    P2.vioCard = null;
  }
  function vioPopupHTML(found, v, d) {
    const rule = d.rules.find(r => r.id === v.ruleId);
    const subject = elementInfo(d, v.featureType, v.featureId);
    const rel = Array.isArray(found.related) ? found.related : [];
    const bad = v.severity === 'forbidden';
    const peers = rel.map((r, i) =>
      '<button type="button" class="vio-pop-peer" data-peer-idx="' + i + '" aria-pressed="false" title="نمایش این عنصر روی نقشه">' +
        '<span class="vio-pop-name">' + esc(r.label || r.name || r.featureId) + '</span>' +
        '<i class="vio-pop-code">' + esc(r.code || shortElementCode(r.featureId)) + '</i>' +
        (r.distanceM == null ? '' : '<b class="vio-pop-dist">' + fmt(r.distanceM) + ' م</b>') +
        '<span class="vio-pop-badge" hidden>انتخاب‌شده</span>' +
      '</button>').join('');
    return '<div class="vio-pop ' + (bad ? 'is-bad' : 'is-warn') + '" dir="rtl">' +
      '<div class="vio-pop-h">' + esc(rule ? rule.nameFa : v.ruleId) + '</div>' +
      '<div class="vio-pop-sub"><span>موضوع</span><b>' + esc(subject.label || v.featureId) + '</b><i>' + esc(subject.code || shortElementCode(v.featureId)) + '</i></div>' +
      (rel.length ? '<div class="vio-pop-list-h">عناصر مقابل (' + fmt(rel.length) + ')</div><div class="vio-pop-list">' + peers + '</div>' : '') +
      '<button type="button" class="vio-pop-reset" data-vio-reset hidden>نمایش کامل تخلف</button>' +
      (rel.length ? '' : '<div class="vio-pop-foot">' + esc(v.messageFa || '') + '</div>') +
      '</div>';
  }
  function setVioEvidenceFeatures(found, v, selectedIdx) {
    const m = mapObj();
    if (!m || !violLayers(m)) return;
    const color = VIO_COLOR[v.severity] || VIO_COLOR.warning;
    const peerColor = '#38bdf8';
    const selectedColor = '#facc15';
    const dimPeerColor = '#2f7f9b';
    const related = Array.isArray(found.related) ? found.related : [];
    const features = [{ type: 'Feature', properties: { color, label: found.label, sev: v.severity, role: 'subject', selected: false }, geometry: found.geom }]
      .concat(related.map((r, idx) => {
        const selected = selectedIdx != null && idx === selectedIdx;
        return { type: 'Feature', properties: {
          color: selectedIdx == null ? peerColor : (selected ? selectedColor : dimPeerColor),
          label: r.label, sev: v.severity, role: selected ? 'selected-peer' : 'peer', selected
        }, geometry: r.geom };
      }));
    try {
      m.getSource(VIO_SRC).setData({ type: 'FeatureCollection', features });
      ['p2-vio-fill', 'p2-vio-line-halo', 'p2-vio-line', 'p2-vio-halo', 'p2-vio-circle'].forEach(id => { if (m.getLayer(id)) m.moveLayer(id); });
    } catch (e) { console.warn('[P2] vio data', e); }
  }
  function fitVioEvidence(found, selectedIdx) {
    const m = mapObj();
    if (!m) return;
    const related = Array.isArray(found.related) ? found.related : [];
    const target = selectedIdx != null ? related[selectedIdx] : null;
    const items = target ? [target.geom] : [found.geom].concat(related.map(r => r.geom));
    const b = bboxOf(items);
    const mobile = window.innerWidth <= 900;
    if (target && target.geom.type === 'Point') {
      m.easeTo({ center: target.geom.coordinates, zoom: Math.max(m.getZoom(), 17.6), duration: 550 });
      return;
    }
    if (b) {
      m.fitBounds([[b[0], b[1]], [b[2], b[3]]], {
        padding: mobile ? { top: 24, bottom: 340, left: 24, right: 24 } : (target ? 60 : 44),
        duration: 550, maxZoom: 18.6
      });
    } else if (found.geom.type === 'Point') {
      m.easeTo({ center: found.geom.coordinates, zoom: Math.max(m.getZoom(), 17.4), duration: 550 });
    }
  }
  function updateVioPopupSelection(root, found, idx) {
    if (!root) return;
    const related = Array.isArray(found.related) ? found.related : [];
    root.querySelectorAll('[data-peer-idx]').forEach(btn => {
      const on = idx != null && Number(btn.dataset.peerIdx) === idx;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      const badge = btn.querySelector('.vio-pop-badge');
      if (badge) badge.hidden = !on;
    });
    const reset = root.querySelector('[data-vio-reset]');
    if (reset) reset.hidden = idx == null;
  }
  function applyVioSelection(found, v, d, root, idx) {
    P2.vioPeerIdx = idx;
    setVioEvidenceFeatures(found, v, idx);
    fitVioEvidence(found, idx);
    updateVioPopupSelection(root, found, idx);
    try {
      const pop = P2.vioPopup;
      if (pop && pop.setLngLat) {
        const target = idx != null && found.related ? found.related[idx] : null;
        const at = target ? target.labelAt : found.labelAt;
        if (at) pop.setLngLat(at);
      }
    } catch (_) {}
    if (typeof THREE !== 'undefined' && typeof scene !== 'undefined') violation3D(found, v, idx);
  }
  function bindPeerButtons(root, found, v, d) {
    if (!root) return;
    root.querySelectorAll('[data-peer-idx]').forEach(btn => {
      btn.onclick = ev => {
        ev.stopPropagation();
        const idx = Number(btn.dataset.peerIdx);
        const r = found.related && found.related[idx];
        if (!r) return;
        applyVioSelection(found, v, d, root, idx);
        toast('عنصر انتخاب شد: ' + (r.label || r.code || r.featureId));
      };
    });
    const reset = root.querySelector('[data-vio-reset]');
    if (reset) reset.onclick = ev => {
      ev.stopPropagation();
      applyVioSelection(found, v, d, root, null);
      toast('نمایش کامل تخلف');
    };
  }
  function showVioPopup(found, v, d) {
    removeVioPopup();
    const html = vioPopupHTML(found, v, d);
    if (typeof mode !== 'undefined' && mode === '3d') {
      const host = $i('view3d') || document.body;
      const card = document.createElement('div');
      card.className = 'vio-3d-card';
      card.innerHTML = '<button type="button" class="vio-3d-close" aria-label="بستن">×</button>' + html;
      host.appendChild(card);
      P2.vioCard = card;
      const close = card.querySelector('.vio-3d-close');
      if (close) close.onclick = removeVioPopup;
      bindPeerButtons(card, found, v, d);
      return true;
    }
    if (typeof maplibregl === 'undefined' || !maplibregl.Popup) return false;
    const m = mapObj();
    if (!m || !found.labelAt) return false;
    try {
      P2.vioPopup = new maplibregl.Popup({ closeButton: true, maxWidth: '370px', offset: 16, className: 'vio-popup' })
        .setLngLat(found.labelAt).setHTML(html).addTo(m);
      const popEl = P2.vioPopup.getElement();
      const closeBtn = popEl && popEl.querySelector('.maplibregl-popup-close-button');
      if (closeBtn) { closeBtn.setAttribute('aria-label', 'بستن'); closeBtn.title = 'بستن'; }
      bindPeerButtons(popEl, found, v, d);
      return true;
    } catch (e) { console.warn('[P2] vio popup', e); return false; }
  }

  function clearVioHighlight() {
    P2.vioSel = null;
    P2.vioPeerIdx = null;
    removeVioMarker();
    removeVioPopup();
    const m = mapObj();
    try { if (m && m.getSource(VIO_SRC)) m.getSource(VIO_SRC).setData({ type: 'FeatureCollection', features: [] }); } catch (_) {}
    if (vio3d) { vioDispose(vio3d); vio3d = null; }
  }

  function vioLabelSprite(text, color, hhIn) {
    const c = document.createElement('canvas');
    const fs = 30;
    let ctx = c.getContext('2d');
    ctx.font = 'bold ' + fs + 'px Tahoma, sans-serif';
    const w = Math.max(160, Math.ceil(ctx.measureText(text).width) + 44);
    c.width = w; c.height = 62;
    ctx = c.getContext('2d');
    ctx.font = 'bold ' + fs + 'px Tahoma, sans-serif';
    ctx.fillStyle = 'rgba(8,16,28,.9)';
    ctx.strokeStyle = color; ctx.lineWidth = 4;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(3, 3, c.width - 6, c.height - 6, 12);
    else ctx.rect(3, 3, c.width - 6, c.height - 6);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, c.width / 2, c.height / 2 + 1);
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
    const hh = hhIn || 7.5;
    spr.scale.set(hh * c.width / c.height, hh, 1);
    spr.renderOrder = 1002;
    return spr;
  }

  function violation3D(found, v, selectedIdx) {
    if (typeof THREE === 'undefined' || typeof scene === 'undefined' || typeof ll2loc !== 'function') return false;
    if (vio3d) { vioDispose(vio3d); vio3d = null; }
    const color = VIO_COLOR[v.severity] || VIO_COLOR.warning;
    const peerColor = '#38bdf8';
    const selectedColor = '#facc15';
    const dimPeerColor = '#2f7f9b';
    const items = [found].concat(Array.isArray(found.related) ? found.related : []);
    const sel = selectedIdx == null ? -1 : selectedIdx + 1;
    const focusItems = (sel >= 0 && items[sel]) ? [items[sel]] : items;
    const g = new THREE.Group();
    const vb = bboxOf(focusItems.map(x => x.geom));
    const vspan = (!vb) ? 120 : Math.max((vb[3] - vb[1]) * 111320, (vb[2] - vb[0]) * 111320 * Math.cos(((vb[1] + vb[3]) / 2) * Math.PI / 180), 40);
    const labelH = Math.min(11, Math.max(5, vspan * 0.022));
    const tubeR = Math.min(5, Math.max(1.1, vspan * 0.004));
    const sphR = Math.min(9, Math.max(2.4, vspan * 0.008));
    const mat = (c, opacity) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: opacity == null ? 0.9 : opacity, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
    const to3 = p => { const q = ll2loc(p[0], p[1]); return new THREE.Vector3(q[0], Math.max(0.4, (p[2] || 1700) - 1700), q[1]); };
    const addItem = (item, itemColor, showLabel, emphasized) => {
      const raw = (item.raw && item.raw.length) ? item.raw : [item.geom.coordinates];
      const labelText = item.isPeer ? 'مقابل: ' + item.label : item.label;
      if (item.geom.type === 'Point') {
        const p = raw[0] || item.geom.coordinates;
        const q = to3(p);
        const beamH = Math.max(4, q.y);
        const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, beamH, 10), mat(itemColor, 0.5));
        beam.position.set(q.x, beamH / 2, q.z); beam.renderOrder = 990; g.add(beam);
        const ring = new THREE.Mesh(new THREE.TorusGeometry(emphasized ? 6.2 : item.isPeer ? 3.4 : 5, emphasized ? 0.65 : 0.5, 8, 36), mat(itemColor, 0.95));
        ring.rotation.x = Math.PI / 2; ring.position.set(q.x, Math.max(0.6, q.y), q.z); ring.renderOrder = 991; g.add(ring);
        if (!item.isPeer || emphasized) {
          const ring2 = new THREE.Mesh(new THREE.TorusGeometry(emphasized ? 3.2 : 2.2, 0.32, 8, 28), mat(itemColor, 0.95));
          ring2.rotation.x = Math.PI / 2; ring2.position.set(q.x, Math.max(0.7, q.y), q.z); ring2.renderOrder = 991; g.add(ring2);
        }
        const orb = new THREE.Mesh(new THREE.SphereGeometry(emphasized ? 1.8 : item.isPeer ? 1 : 1.5, 12, 10), mat(itemColor, 1));
        orb.position.set(q.x, Math.max(0.9, q.y), q.z); orb.renderOrder = 992; g.add(orb);
        if (showLabel) {
          const spr = vioLabelSprite(labelText, itemColor, labelH);
          spr.position.set(q.x, Math.max(10, q.y + 7), q.z); g.add(spr);
        }
      } else {
        const pts = raw.map(to3);
        if (pts.length > 1) {
          const curve = new THREE.CatmullRomCurve3(pts);
          const seg = Math.max(16, pts.length * 8);
          if (!item.isPeer || emphasized) {
            const halo = new THREE.Mesh(new THREE.TubeGeometry(curve, seg, tubeR * (emphasized ? 2.2 : 1.8), 8, false), new THREE.MeshBasicMaterial({ color: '#0a1422', transparent: true, opacity: emphasized ? 0.95 : 0.85, depthTest: false, depthWrite: false }));
            halo.renderOrder = 989; g.add(halo);
          }
          const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, seg, emphasized ? tubeR * 1.35 : item.isPeer ? tubeR * 0.7 : tubeR, 8, false), mat(itemColor, emphasized ? 1 : item.isPeer ? 0.8 : 0.95));
          tube.renderOrder = item.isPeer && !emphasized ? 988 : 990; g.add(tube);
          [pts[0], pts[pts.length - 1]].forEach(p => {
            const s = new THREE.Mesh(new THREE.SphereGeometry(sphR * (emphasized ? 0.95 : item.isPeer ? 0.65 : 1), 12, 10), mat(itemColor, 0.95));
            s.position.copy(p); s.renderOrder = 992; g.add(s);
          });
        }
        if (item.geom.type === 'Polygon') {
          const ring = item.geom.coordinates[0].map(p => { const q = ll2loc(p[0], p[1]); return new THREE.Vector3(q[0], 0.7, q[1]); });
          if (ring.length > 2) {
            const lg = new THREE.BufferGeometry().setFromPoints(ring.concat([ring[0]]));
            const line = new THREE.Line(lg, new THREE.LineBasicMaterial({ color: itemColor, transparent: true, opacity: 1, depthTest: false }));
            line.renderOrder = 991; g.add(line);
            const shape = new THREE.Shape(ring.map(p => new THREE.Vector2(p.x, p.z)));
            const plane = new THREE.Mesh(new THREE.ShapeGeometry(shape), mat(itemColor, 0.3));
            plane.rotation.x = -Math.PI / 2; plane.position.y = 0.75; plane.renderOrder = 989; g.add(plane);
          }
        }
        if (showLabel) {
          const mid = pts[Math.floor(pts.length / 2)] || new THREE.Vector3();
          const spr = vioLabelSprite(labelText, itemColor, labelH);
          spr.position.set(mid.x, mid.y + labelH * (item.geom.type === 'Polygon' ? 1.6 : 1.2), mid.z); g.add(spr);
        }
      }
    };
    items.forEach((item, idx) => {
      let itemColor = idx === 0 ? color : peerColor;
      let showLabel = idx <= 1;
      let emphasized = false;
      if (sel >= 0) {
        if (idx === sel) { itemColor = selectedColor; showLabel = true; emphasized = true; }
        else if (idx > 0) { itemColor = dimPeerColor; showLabel = false; }
        else { showLabel = false; }
      }
      addItem(item, itemColor, showLabel, emphasized);
    });
    scene.add(g);
    vio3d = g;
    g.userData = { label: found.label, featureId: v.featureId, kind: found.geom.type, related: items.length - 1, selected: selectedIdx == null ? null : selectedIdx };
    const is2d = typeof mode !== 'undefined' && mode === '2d';
    if (is2d && typeof SY !== 'undefined' && SY.enabled()) return true;
    try {
      if (typeof SY !== 'undefined' && typeof map !== 'undefined' && typeof cam !== 'undefined' && vb) {
        const center = [(vb[0] + vb[2]) / 2, (vb[1] + vb[3]) / 2];
        let z = 17.5;
        if (vspan > 2) {
          z = SY.zoomForDistance(center[1], vspan / (2 * Math.tan(cam.fov * Math.PI / 360)), SY.viewHeight());
          z = Math.min(18.6, Math.max(13.5, z));
        }
        SY.applyCamera(center, z, map.getBearing());
      }
    } catch (e) { console.warn('[P2] vio camera', e); }
    return true;
  }

  async function focusViolation(v) {
    if (!v) return;
    const d = await loadData();
    const found = violationResolve(v, d);
    if (!found) { toast('هندسهٔ این تخلف در داده‌های پایه یافت نشد.'); return; }
    P2.vioSel = v.id;
    P2.vioPeerIdx = null;
    removeVioMarker();
    const m = mapObj();
    if (m && violLayers(m)) {
      setVioEvidenceFeatures(found, v, null);
      if (typeof mode === 'undefined' || mode !== '3d') fitVioEvidence(found, null);
    }
    if (typeof THREE !== 'undefined' && typeof scene !== 'undefined') violation3D(found, v, null);
    const popupShown = showVioPopup(found, v, d);
    if (!popupShown) setVioMarker(found, v.severity);
    toast('تخلف روی نقشه نمایش داده شد: ' + (found.name || v.featureId));
  }

  async function runRuleScan(full = false) {
    if (P2.scanning) { toast('پویش در حال اجراست.'); return; }
    P2.scanning = true;
    clearVioHighlight();
    try {
    const d = await loadData(true);
    const source = cityRuleSource();
    const old = (await P0.getAll('violations')).filter(v =>
      (v.source === 'scan' || String(v.id).startsWith('VIO:SCAN') || String(v.id).startsWith('VIO:CITY')) &&
      (v.dataSource || 'workspace') === source);
    try { await P0.delMany('violations', old.map(v => v.id)); } catch (_) {}
    const city = source === 'city' ? buildCityRuleData(d.rules) : null;
    const fresh = city ? evaluateCityRules(city, full) : evaluateRules(d, full);
    const scanned = d.rules.filter(r => r.status !== 'disabled'
      && (full || QUICK_RULE_IDS.has(r.id) || r.quickScan === true)
      && (source !== 'city' || cityRuleApplicability(r).ok)).length;
    await P0.putMany('violations', fresh);
    await P0.audit('scan', 'rule', null, { scanned, mode: full ? 'full' : 'quick', dataSource: source }, { violations: fresh.length });
    toast((full ? 'پویش کامل' : 'پویش سریع') + ' (' + (source === 'city' ? 'شبکهٔ موجود' : 'دادهٔ طراحی') + ') انجام شد: ' + fmt(fresh.length) + ' تخلف.');
    await renderRules();
    if (window.P0 && P0.renderAll) { try { P0.renderAll(); } catch (_) {} }
    } finally { P2.scanning = false; }
  }
  const VIO_OTHER_CAT = { key: 'other', fa: 'سایر', icon: '•' };
  function vioCatList() {
    const base = (window.P0 && P0.RULE_CATEGORIES) ? P0.RULE_CATEGORIES : [];
    return base.concat([VIO_OTHER_CAT]);
  }
  function vioCatMeta(key) {
    return vioCatList().find(c => c.key === key) || VIO_OTHER_CAT;
  }
  function vioStateBtn(v) {
    const done = v.status === 'resolved';
    return '<button type="button" class="vio-state ' + (done ? 'done' : 'open') + '" data-res="' + esc(v.id) + '" aria-pressed="' + (done ? 'true' : 'false') + '" title="' +
      (done ? 'بازگردانی به رفع‌نشده' : 'علامت‌گذاری به‌عنوان رفع‌شده') + '">' +
      (done ? '✓ رفع شده' : '○ رفع نشده') + '</button>';
  }
  let rsSearchTimer = 0;
  function closeRsMore() {
    const el = document.querySelector('.rs-more[open]');
    if (el) el.open = false;
  }
  function setRsTab(scan) {
    const scanPane = $i('rsScanPane'), rulesPane = $i('rsRulesPane');
    if (!scanPane || !rulesPane) return;
    scanPane.hidden = !scan;
    rulesPane.hidden = scan;
    [['rsTabScan', scan], ['rsTabRules', !scan]].forEach(([id, on]) => {
      const b = $i(id);
      if (!b) return;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
    });
  }
  async function renderRules() {
    const d = await loadData(true);
    const chipOn = $i('rsSevChips') && $i('rsSevChips').querySelector('button.on');
    const sev = chipOn ? (chipOn.dataset.sev || '') : '';
    const q = (($i('rsSearch') && $i('rsSearch').value) || '').trim().toLowerCase();
    const source = cityRuleSource();
    const all = d.violations.filter(v => (v.dataSource || 'workspace') === source);
    const ruleById = new Map(d.rules.map(r => [r.id, r]));
    const catOf = v => { const r = ruleById.get(v.ruleId); return r && r.category ? r.category : 'other'; };
    const cats = vioCatList();
    const catIdx = new Map(cats.map((c, i) => [c.key, i]));
    const rank = v => catIdx.has(catOf(v)) ? catIdx.get(catOf(v)) : 99;
    const sevRank = v => v.severity === 'forbidden' ? 0 : 1;
    const shown = all.filter(v => {
      if (sev && v.severity !== sev) return false;
      if (!q) return true;
      const r = ruleById.get(v.ruleId);
      const c = vioCatMeta(catOf(v));
      const relHay = violationRelatedInfo(v, d).map(x => x.label + ' ' + x.code).join(' ');
      const hay = (v.messageFa || '') + ' ' + (r ? r.nameFa + ' ' + (r.descriptionFa || '') : '') + ' ' + c.fa + ' ' + relHay;
      return hay.toLowerCase().includes(q);
    });
    const sorted = shown.slice().sort((a, b) =>
      (rank(a) - rank(b)) || (sevRank(a) - sevRank(b)) ||
      String(a.messageFa || '').localeCompare(String(b.messageFa || ''), 'fa'));
    const unresolved = all.filter(v => v.status !== 'resolved').length;
    const resolved = all.length - unresolved;
    if ($i('rsSevChips')) {
      $i('rsSevChips').querySelectorAll('[data-sev]').forEach(btn => {
        const s = btn.dataset.sev || '';
        btn.classList.toggle('on', s === sev);
        const n = btn.querySelector('b');
        if (n) n.textContent = fmt(s ? all.filter(v => v.severity === s).length : all.length);
      });
    }
    if ($i('rsStats')) {
      let stats =
        '<span>منبع <b>' + (source === 'city' ? 'شبکهٔ موجود' : 'دادهٔ طراحی') + '</b></span>' +
        '<span>تخلف <b>' + fmt(all.length) + '</b></span>' +
        '<span>رفع‌نشده <b class="io-bad">' + fmt(unresolved) + '</b></span>' +
        '<span>رفع‌شده <b class="io-ok">' + fmt(resolved) + '</b></span>' +
        '<span>ممنوع <b>' + fmt(all.filter(v => v.severity === 'forbidden').length) + '</b></span>' +
        '<span>هشدار <b>' + fmt(all.filter(v => v.severity === 'warning').length) + '</b></span>';
      if (source === 'city') {
        const applicable = d.rules.filter(r => r.status !== 'disabled' && cityRuleApplicability(r).ok).length;
        stats += '<span>قابل اجرا <b>' + fmt(applicable) + '</b></span>';
      }
      if (sev || q) stats += '<span>نمایش <b>' + fmt(shown.length) + '</b></span>';
      $i('rsStats').innerHTML = stats;
    }
    if ($i('rsList')) {
      const relHtml = v => {
        const rel = violationRelatedInfo(v, d);
        if (!rel.length) return '';
        const items = rel.map(r =>
          '<span class="vio-peer" title="' + esc(r.featureId) + '">' +
            '<span class="vio-peer-name">' + esc(r.label || r.featureId) + '</span>' +
            '<i class="vio-peer-code">' + esc(r.code || shortElementCode(r.featureId)) + '</i>' +
            (r.distanceM == null ? '' : '<b class="vio-peer-dist">' + fmt(r.distanceM) + ' م</b>') +
          '</span>').join('');
        if (rel.length <= 3) {
          return '<span class="vio-related"><span class="vio-related-h">عناصر مقابل:</span>' + items + '</span>';
        }
        return '<details class="vio-related"><summary>عناصر مقابل (' + fmt(rel.length) + ')</summary>' +
          '<div class="vio-peer-list">' + items + '</div></details>';
      };
      const row = v =>
        '<div class="p2-tree-row vio-row' + (v.id === P2.vioSel ? ' on' : '') + '" data-vio="' + esc(v.id) + '" role="button" tabindex="0" title="نمایش روی نقشه">' +
          '<span class="p2-sev ' + (v.severity === 'forbidden' ? 'forbidden' : 'warning') + '">' + (v.severity === 'forbidden' ? 'ممنوع' : 'هشدار') + '</span>' +
          '<span class="vio-msg"><span class="vio-main">' + esc(v.messageFa) + '</span>' + relHtml(v) + '</span>' +
          '<span class="vio-map" aria-hidden="true">⌖</span>' +
          vioStateBtn(v) + '</div>';
      let html = '';
      if (sorted.length) {
        html = cats.map(c => ({ c, list: sorted.filter(v => catOf(v) === c.key) })).filter(g => g.list.length).map(g => {
          const collapsed = P2.vioCatCollapsed.has(g.c.key);
          const bad = g.list.filter(v => v.severity === 'forbidden').length;
          const warn = g.list.length - bad;
          return '<div class="rule-cat vio-cat-group' + (collapsed ? ' collapsed' : '') + '">' +
            '<button type="button" class="rule-cat-h" data-cat-toggle="' + esc(g.c.key) + '" aria-expanded="' + (collapsed ? 'false' : 'true') + '">' +
            '<span class="rule-cat-chev">' + (collapsed ? '▸' : '▾') + '</span>' +
            '<b>' + esc((g.c.icon ? g.c.icon + ' ' : '') + g.c.fa) + '</b>' +
            '<span class="rule-cat-n">' + fmt(g.list.length) + '</span>' +
            '<span class="rule-cat-sev"><i class="dot bad"></i>' + fmt(bad) + '<i class="dot warn"></i>' + fmt(warn) + '</span>' +
            '</button><div class="rule-cat-body">' + g.list.map(row).join('') + '</div></div>';
        }).join('');
      } else {
        html = '<div class="p0-muted">' + ((sev || q) ? 'تخلفی با این فیلتر یافت نشد.' : 'تخلفی یافت نشد. «پویش سریع» را بزنید.') + '</div>';
      }
      $i('rsList').innerHTML = html;
      $i('rsList').onclick = async ev => {
        const h = ev.target.closest('[data-cat-toggle]');
        if (h) {
          const k = h.dataset.catToggle;
          if (P2.vioCatCollapsed.has(k)) P2.vioCatCollapsed.delete(k); else P2.vioCatCollapsed.add(k);
          const box = h.closest('.rule-cat');
          if (box) {
            const col = box.classList.toggle('collapsed');
            h.setAttribute('aria-expanded', String(!col));
            const chev = h.querySelector('.rule-cat-chev');
            if (chev) chev.textContent = col ? '▸' : '▾';
          }
          return;
        }
        if (ev.target.closest('.vio-related')) return;
        const b = ev.target.closest('[data-res]');
        if (b) {
          const id = b.dataset.res;
          const v = (await P0.getAll('violations')).find(x => x.id === id);
          if (!v) return;
          const wasDone = v.status === 'resolved';
          v.status = wasDone ? 'open' : 'resolved';
          if (wasDone) delete v.resolvedAt; else v.resolvedAt = now();
          await P0.put('violations', v);
          await P0.audit(wasDone ? 'reopen' : 'resolve', 'violation', id, { status: wasDone ? 'resolved' : 'open' }, { status: v.status });
          await renderRules();
          return;
        }
        const rowEl = ev.target.closest('[data-vio]');
        if (!rowEl) return;
        const v = (await P0.getAll('violations')).find(x => x.id === rowEl.dataset.vio);
        if (!v) return;
        $i('rsList').querySelectorAll('.vio-row.on').forEach(x => x.classList.remove('on'));
        rowEl.classList.add('on');
        await focusViolation(v);
      };
      $i('rsList').onkeydown = ev => {
        if (ev.key !== 'Enter' && ev.key !== ' ') return;
        if (ev.target.closest('[data-res],[data-cat-toggle],.vio-related')) return;
        const rowEl = ev.target.closest('[data-vio]');
        if (!rowEl) return;
        ev.preventDefault();
        rowEl.click();
      };
    }
    if ($i('rsReport')) {
      const byRule = {};
      all.forEach(v => { byRule[v.ruleId] = (byRule[v.ruleId] || 0) + 1; });
      $i('rsReport').innerHTML = Object.keys(byRule).map(rid => {
        const r = ruleById.get(rid);
        return { rid, r, n: byRule[rid], cat: (r && r.category) || 'other' };
      }).sort((a, b) =>
        (catIdx.has(a.cat) ? catIdx.get(a.cat) : 99) - (catIdx.has(b.cat) ? catIdx.get(b.cat) : 99) ||
        (b.n - a.n) || String(a.rid).localeCompare(String(b.rid))
      ).slice(0, 24).map(x => {
        const meta = vioCatMeta(x.cat);
        const catFa = (window.P0 && P0.ruleCatFa) ? P0.ruleCatFa(x.cat) : meta.fa;
        return '<div class="p2-tree-row"><b>' + esc(x.r ? x.r.nameFa : x.rid) + '</b><span class="p0-muted">' +
          (catFa ? esc((meta.icon ? meta.icon + ' ' : '') + catFa) + ' · ' : '') + fmt(x.n) + ' تخلف</span></div>';
      }).join('');
    }
  }
  async function resolveAllRules() {
    const all = await P0.getAll('violations');
    const source = cityRuleSource();
    const open = all.filter(v => v.status !== 'resolved' && (v.dataSource || 'workspace') === source);
    if (!open.length) { toast('تخلف رفع‌نشده‌ای وجود ندارد.'); return; }
    open.forEach(v => { v.status = 'resolved'; v.resolvedAt = now(); });
    await P0.putMany('violations', open);
    await P0.audit('resolve', 'violation', null, { open: open.length }, { open: 0 });
    toast(fmt(open.length) + ' تخلف رفع شد.');
    await renderRules();
  }
  async function exportRules() {
    const d = await loadData();
    const source = cityRuleSource();
    const rows = [['ruleId', 'severity', 'featureType', 'featureId', 'subjectLabel', 'status', 'dataSource', 'messageFa', 'relatedCount', 'related']].concat(
      d.violations.filter(v => (v.dataSource || 'workspace') === source)
        .map(v => {
          const subj = elementInfo(d, v.featureType, v.featureId);
          const rel = violationRelatedInfo(v, d);
          const relText = rel.map(x => (x.label || x.featureId) + ' [' + (x.code || x.featureId) + ']' +
            (x.distanceM == null ? '' : ' @ ' + x.distanceM + 'm')).join(' | ');
          return [v.ruleId, v.severity, v.featureType, v.featureId, subj.label, v.status, v.dataSource || 'workspace', v.messageFa, rel.length, relText];
        })
    );
    const csv = '\uFEFF' + rows.map(r => r.map(x => '"' + String(x == null ? '' : x).replace(/"/g, '""') + '"').join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'rule-violations.csv'; document.body.appendChild(a); a.click(); a.remove();
    toast('گزارش تخلفات خروجی گرفته شد.');
  }

  /* ================= Phase 4 — pilot audit ================= */
  function auditData(d) {
    const items = [];
    const add = (sev, cat, msg, fix) => items.push({ sev, cat, msg, fix });
    const noZ = d.equipment.filter(e => !isFinite(e.z) || e.z <= 0);
    if (noZ.length) add('forbidden', 'ارتفاع', fmt(noZ.length) + ' تجهیز بدون Z معتبر', 'ارتفاع از نقشهٔ مبنایی یا برداشت میدانی تکمیل شود.');
    const noLib = d.equipment.filter(e => !e.libraryId || !d.libraryById.get(e.libraryId));
    if (noLib.length) add('forbidden', 'کتابخانه', fmt(noLib.length) + ' تجهیز بدون تعریف کتابخانه', 'به تعریف معتبر کتابخانه متصل شود.');
    const freeCables = d.cables.filter(c => !c.fromTerminalId || !c.toTerminalId);
    if (freeCables.length) add('forbidden', 'توپولوژی', fmt(freeCables.length) + ' کابل با سر آزاد', 'انتهای کابل به ترمینال صحیح متصل شود.');
    const overCap = d.terminals.filter(t => (t.used || 0) > (t.capacity || 1));
    if (overCap.length) add('forbidden', 'ظرفیت', fmt(overCap.length) + ' ترمینال بیش از ظرفیت', 'کابل اضافی به ترمینال آزاد منتقل شود.');
    const emptyRooms = d.rooms.filter(r => !d.equipment.some(e => e.roomId === r.id));
    if (emptyRooms.length) add('warning', 'داخلی', fmt(emptyRooms.length) + ' اتاق بدون تجهیز', 'نقشهٔ داخلی و جانمایی تجهیزات تکمیل شود.');
    const noModel = d.library.filter(l => !l.modelBlob && !l.modelUri && l.format !== 'parametric' && !(l.model && l.model.kind === 'parametric'));
    if (noModel.length) add('warning', 'کتابخانه', fmt(noModel.length) + ' تعریف بدون مدل سه‌بعدی', 'مدل glTF/GLB/OBJ/IFC بارگذاری شود.');
    const noCrs = layers().filter(l => !l.crs);
    if (noCrs.length) add('warning', 'لایه', fmt(noCrs.length) + ' لایهٔ واردشده بدون CRS', 'سامانهٔ مختصات لایه تعیین شود.');
    const dup = {};
    d.equipment.forEach(e => { dup[e.name] = (dup[e.name] || 0) + 1; });
    const dups = Object.keys(dup).filter(k => dup[k] > 1);
    if (dups.length) add('warning', 'نام', fmt(dups.length) + ' نام تجهیز تکراری', 'نام‌گذاری یکتا اعمال شود.');
    const openVio = d.violations.filter(v => v.status === 'open');
    if (openVio.length) add('forbidden', 'قواعد', fmt(openVio.length) + ' تخلف باز قواعد', 'طبق گزارش اصلاح رفع شود.');
    return items;
  }
  async function runPilotAudit() {
    const d = await loadData(true);
    const items = auditData(d);
    P2.audit = items;
    const bad = items.filter(i => i.sev === 'forbidden').length;
    const warn = items.filter(i => i.sev === 'warning').length;
    if ($i('piStats')) $i('piStats').innerHTML =
      '<span>سنجه <b>' + fmt(items.length) + '</b></span><span>ممنوع <b class="io-bad">' + fmt(bad) + '</b></span><span>هشدار <b class="io-warn">' + fmt(warn) + '</b></span>';
    if ($i('piList')) $i('piList').innerHTML = items.map(i =>
      '<div class="p2-tree-row"><span class="p2-sev ' + (i.sev === 'forbidden' ? 'forbidden' : 'warning') + '">' + (i.sev === 'forbidden' ? 'ممنوع' : 'هشدار') + '</span><b>' + esc(i.cat) + '</b><span>' + esc(i.msg) + '</span><span class="p0-muted">' + esc(i.fix) + '</span></div>'
    ).join('') || '<div class="io-ok">داده از نظر سنجه‌های پایلوت سالم است.</div>';
    await P0.audit('audit', 'pilot', null, null, { items: items.length, forbidden: bad, warning: warn });
    return items;
  }
  async function pilotReport() {
    const d = await loadData(true);
    const items = P2.audit || auditData(d);
    const open = d.violations.filter(v => v.status === 'open');
    const byRule = {};
    open.forEach(v => { byRule[v.ruleId] = (byRule[v.ruleId] || 0) + 1; });
    if ($i('piList')) $i('piList').innerHTML =
      '<div class="p2-tree-row"><b>گزارش اصلاح — ' + fmt(items.length) + ' سنجه</b></div>' +
      items.map(i => '<div class="p2-tree-row"><span class="p2-sev ' + (i.sev === 'forbidden' ? 'forbidden' : 'warning') + '">' + (i.sev === 'forbidden' ? 'ممنوع' : 'هشدار') + '</span><b>' + esc(i.cat) + '</b><span>' + esc(i.msg) + '</span><span class="p0-muted">اقدام: ' + esc(i.fix) + '</span></div>').join('') +
      Object.keys(byRule).map(rid => { const r = d.rules.find(x => x.id === rid); return '<div class="p2-tree-row"><span class="p2-lvl">قاعده</span><b>' + esc(r ? r.nameFa : rid) + '</b><span class="p0-muted">' + fmt(byRule[rid]) + ' تخلف باز — ' + esc(r ? r.descriptionFa : '') + '</span></div>'; }).join('');
    toast('گزارش اصلاح آماده شد.');
    await pilotOutage();
  }
  async function pilotOutage() {
    const d = await loadData(true);
    const results = [];
    const sampleCable = d.cables[0];
    const sampleEnc = d.enclosures[0];
    if (sampleCable) { const r = outageAnalysis(d, 'C:' + sampleCable.id); results.push({ label: 'کابل ' + sampleCable.name, ...r }); }
    if (sampleEnc) { const r = outageAnalysis(d, 'E:' + sampleEnc.id); results.push({ label: 'محفظه ' + sampleEnc.name, ...r }); }
    if ($i('piOutage')) $i('piOutage').innerHTML = results.map(r =>
      '<div><b>' + esc(r.label) + '</b> — تجهیز <b>' + fmt(r.equip.length) + '</b> · کابل <b>' + fmt(r.cables.length) + '</b> · اتاق <b>' + fmt(r.rooms.length) + '</b></div>'
    ).join('') || '<div class="p0-muted">داده‌ای برای سناریو نیست.</div>';
    await P0.audit('validate', 'pilot', null, null, { scenarios: results.length });
  }
  async function exportPilot() {
    const d = await loadData(true);
    const items = P2.audit || auditData(d);
    const payload = {
      generatedAt: new Date().toISOString(), user: P0.currentUser,
      counts: { buildings: d.buildings.length, floors: d.floors.length, rooms: d.rooms.length, equipment: d.equipment.length, terminals: d.terminals.length, cables: d.cables.length, enclosures: d.enclosures.length, rules: d.rules.length, violations: d.violations.length },
      audit: items, violations: d.violations
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'pilot-report.json'; document.body.appendChild(a); a.click(); a.remove();
    toast('خروجی پایلوت گرفته شد.');
  }

  /* ================= wiring & boot ================= */
  function exitDrawMode() {
    const active = !!(P2.mode || P2.cableStart);
    P2.mode = null;
    P2.cableStart = null;
    clearCablePreview();
    ['teAddTerm', 'teAddCable', 'teSelect'].forEach(id => { const el = $i(id); if (el) el.classList.remove('p2-active'); });
    if (active) statusText('teStatus', 'حالت ترسیم غیرفعال است.');
  }
  function setMode(m) {
    P2.mode = P2.mode === m ? null : m;
    P2.cableStart = null;
    clearCablePreview();
    ['teAddTerm', 'teAddCable', 'teSelect'].forEach(id => { const el = $i(id); if (el) el.classList.toggle('p2-active', P2.mode === (id === 'teAddTerm' ? 'addTerm' : id === 'teAddCable' ? 'addCable' : 'select')); });
    const label = P2.mode === 'addTerm' ? 'روی نقشه بزنید تا ترمینال افزوده شود.' : P2.mode === 'addCable' ? 'ابتدا و انتهای کابل را روی نقشه بزنید.' : P2.mode === 'select' ? 'روی عارضه بزنید تا انتخاب شود.' : 'حالت ترسیم غیرفعال است.';
    statusText('teStatus', label);
    if (P2.mode) beginTx();
  }
  function deleteSelected() {
    const l = currentEditLayer();
    if (!l || P2.sel == null || !l.features[P2.sel]) { statusText('teStatus', 'موردی برای حذف انتخاب نشده است.'); return; }
    beginTx();
    l.features.splice(P2.sel, 1);
    P2.sel = null;
    refreshEditor();
    statusText('teStatus', 'عارضه حذف شد (در تراکنش).');
  }
  function bind() {
    if (P2.bound) return;
    P2.bound = true;
    const on = (id, ev, fn) => { const el = $i(id); if (el) el.addEventListener(ev, fn); };
    on('tpRun', 'click', () => runTopologyAll(Number(($i('tpTol') || {}).value) || 2));
    on('tpFocus', 'click', focusTopology);
    on('tpClear', 'click', () => { clearTopologyMap(); toast('نشانه‌های توپولوژی پاک شد.'); });

    on('teAddTerm', 'click', () => setMode('addTerm'));
    on('teAddCable', 'click', () => setMode('addCable'));
    on('teSelect', 'click', () => setMode('select'));
    on('teDelete', 'click', deleteSelected);
    on('teCommit', 'click', commitTx);
    on('teCancel', 'click', cancelTx);
    on('toolClose', 'click', exitDrawMode);
    on('teLayer', 'change', () => {
      const l = P1.findLayer($i('teLayer').value);
      if (l) P2.editor = l;
      P2.sel = null; P2.tx = null; P2.cableStart = null;
      clearCablePreview();
      renderEditorPanel();
      statusText('teStatus', 'لایهٔ ویرایش تغییر کرد.');
    });

    on('laNew', 'click', newLibDef);
    on('laUpload', 'click', uploadModel);
    on('laFile', 'change', ev => { const f = ev.target.files && ev.target.files[0]; if (f) handleModelFile(f); ev.target.value = ''; });
    on('laSearch', 'input', renderLibAdmin);
    on('laPlace', 'click', beginPlace);

    on('inBld', 'change', renderIndoor);
    on('inFloor', 'change', renderIndoor);
    on('inShowRooms', 'click', showFloorRooms);
    on('inPlanIn', 'click', () => { const el = $i('inPlanFile'); if (el) el.click(); });
    on('inPlanFile', 'change', ev => { const f = ev.target.files && ev.target.files[0]; if (f) importFloorPlan(f); ev.target.value = ''; });
    on('inPlanOut', 'click', exportFloorPlan);
    on('inOutageRun', 'click', runIndoorOutage);

    on('rsTabScan', 'click', () => setRsTab(true));
    on('rsTabRules', 'click', () => setRsTab(false));
    on('rsSource', 'change', async () => {
      const sel = $i('rsSource');
      P2.ruleSource = sel && sel.value === 'workspace' ? 'workspace' : 'city';
      try { localStorage.setItem('p2.ruleSource', P2.ruleSource); } catch (_) {}
      clearVioHighlight();
      await renderRules();
      try { if (window.P0 && P0.renderRules) await P0.renderRules(); } catch (_) {}
    });
    on('rsRun', 'click', () => runRuleScan(false));
    on('rsFull', 'click', () => runRuleScan(true));
    on('rsExport', 'click', () => { closeRsMore(); exportRules(); });
    on('rsResolveAll', 'click', () => { closeRsMore(); resolveAllRules(); });
    document.addEventListener('click', ev => {
      const d = document.querySelector('.rs-more[open]');
      if (d && !d.contains(ev.target)) d.open = false;
    });
    on('rsSearch', 'input', () => { clearTimeout(rsSearchTimer); rsSearchTimer = setTimeout(renderRules, 120); });
    on('rsSevChips', 'click', ev => {
      const b = ev.target.closest('[data-sev]');
      if (!b) return;
      $i('rsSevChips').querySelectorAll('[data-sev]').forEach(x => x.classList.toggle('on', x === b));
      renderRules();
    });

    on('piAudit', 'click', runPilotAudit);
    on('piReport', 'click', pilotReport);
    on('piExport', 'click', exportPilot);
  }
  function hookTool() {
    if (typeof window.openTool !== 'function' || window.openTool.__p2) return;
    const orig = window.openTool;
    const wrapped = function (t) {
      if (t !== 'tedit' && (P2.mode || P2.cableStart)) exitDrawMode();
      orig(t);
      if (t === 'topology') renderTopology();
      else if (t === 'tedit') { ensureEditorLayer().then(() => { renderEditorPanel(); validateEditor(); }); }
      else if (t === 'libadmin') renderLibAdmin();
      else if (t === 'indoor') renderIndoor();
      else if (t === 'rulescan') { setRsTab(true); renderRules(); }
      else if (t === 'pilot') { if (!P2.audit) runPilotAudit(); }
      if (t !== 'rulescan' && P2.vioSel) clearVioHighlight();
    };
    wrapped.__p2 = true;
    window.openTool = wrapped;
  }
  async function waitFor(fn, tries) {
    for (let i = 0; i < (tries || 60); i++) { try { if (fn()) return true; } catch (_) {} await new Promise(r => setTimeout(r, 200)); }
    return false;
  }
  async function scanRules() { return evaluateRules(await loadData(true)); }
  P2.scanRules = scanRules;
  P2.evaluateRules = evaluateRules;
  P2.buildCityRuleData = buildCityRuleData;
  P2.evaluateCityRules = evaluateCityRules;
  P2.cityRuleSource = cityRuleSource;
  P2.validateCandidates = validateCandidates;
  P2.showRuleCheckReport = showRuleCheckReport;
  P2.runRuleCheck = runRuleCheck;
  P2.invalidate = () => { P2.data = null; P2.equip = null; };
  P2.exitMode = exitDrawMode;
  P2.getScanData = () => loadData(true);
  P2.renderTopology = renderTopology;
  P2.renderIndoor = renderIndoor;
  P2.renderLibAdmin = renderLibAdmin;
  P2.renderRules = renderRules;
  P2.focusViolation = focusViolation;
  P2.elementInfo = elementInfo;
  P2.violationRelated = violationRelatedInfo;
  P2.clearViolation = clearVioHighlight;
  P2.vio3dInfo = () => vio3d ? { children: vio3d.children.length, data: vio3d.userData || null } : null;
  P2.runPilotAudit = runPilotAudit;
  P2.outageAnalysis = outageAnalysis;
  async function init() {
    await waitFor(() => window.P0 && P0.ready && window.P1 && P1.ready, 120);
    try { await P0.openDB(); } catch (_) {}
    await ensureEditorLayer();
    await loadEquip();
    await loadData(true);
    try {
      const saved = localStorage.getItem('p2.ruleSource');
      if (saved === 'city' || saved === 'workspace') P2.ruleSource = saved;
    } catch (_) {}
    const srcSel = $i('rsSource');
    if (srcSel) srcSel.value = P2.ruleSource;
    bind();
    hookTool();
    const m = await waitFor(() => !!mapObj(), 60) ? mapObj() : null;
    if (m) {
      m.on('click', onMapClick);
      m.on('mousemove', onMapMove);
      m.on('load', () => { try { renderTopology(); } catch (_) {} });
    }
    renderTopology();
    renderLibAdmin();
    renderIndoor();
    renderRules();
    try { if (window.P0 && P0.renderRules) await P0.renderRules(); } catch (_) {}
    P2.ready = true;
    console.log('[P2] ready — phases 1B–4 wired');
  }
  function boot() {
    if (window.P0 && P0.ready && window.P1 && P1.ready) { init().catch(e => console.warn('[P2] init', e)); return; }
    setTimeout(boot, 250);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(boot, 300));
  else setTimeout(boot, 300);
})();
