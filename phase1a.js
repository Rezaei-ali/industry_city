/* =====================================================================
   Phase 1A — spatial import/export, CAD georeferencing, column mapping,
   topology quality checks and imported-layer management.
   ===================================================================== */
(function () {
  'use strict';

  const P1 = { ready: false, layers: [], pending: null, pick: null, mapReady: false, history: [], future: [], lastImport: null, placement: null, settingsLayer: null };
  window.P1 = P1;

  const $i = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
  const toast = m => { try { if (typeof window.toast === 'function') window.toast(m); } catch (_) {} };
  const fmt = n => (typeof n === 'number' && isFinite(n)) ? n.toLocaleString('fa-IR', { maximumFractionDigits: 2 }) : String(n == null ? '—' : n);
  const uid = p => p + ':' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const round = (v, d) => +Number(v).toFixed(d == null ? 6 : d);
  const distM = (a, b) => Math.hypot(
    (b[0] - a[0]) * 111320 * Math.cos((a[1] + b[1]) / 2 * Math.PI / 180),
    (b[1] - a[1]) * 110950
  );
  const b64ToU8 = s => {
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };
  const decodeText = (buf, enc) => {
    try { return new TextDecoder(enc || 'utf-8', { fatal: false }).decode(buf); }
    catch (_) { return new TextDecoder('utf-8').decode(buf); }
  };
  const decodeTextSmart = buf => {
    const utf = decodeText(buf, 'utf-8');
    if (!utf.includes('\uFFFD')) return utf;
    try { return decodeText(buf, 'windows-1256'); } catch (_) { return utf; }
  };
  const toU8 = data => data instanceof Uint8Array ? data : new Uint8Array(data);
  const toBlob = (data, mime) => {
    if (data instanceof Blob) return data;
    if (typeof data === 'string') return new Blob([data], { type: mime || 'text/plain;charset=utf-8' });
    return new Blob([data], { type: mime || 'application/octet-stream' });
  };
  const download = (blob, name) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 8000);
  };
  const fc = features => ({ type: 'FeatureCollection', features: features || [] });
  const toFeatures = input => {
    if (!input) return [];
    if (input.type === 'FeatureCollection') return input.features || [];
    if (input.type === 'Feature') return [input];
    if (input.type && input.coordinates) return [{ type: 'Feature', properties: {}, geometry: input }];
    if (Array.isArray(input)) return input.flatMap(toFeatures);
    return [];
  };
  const collectColumns = features => {
    const set = new Set();
    features.forEach(f => Object.keys(f.properties || {}).forEach(k => set.add(k)));
    return [...set];
  };
  const geomBBox = geom => {
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity, minz = Infinity, maxz = -Infinity;
    const walk = c => {
      if (typeof c[0] === 'number') {
        minx = Math.min(minx, c[0]); maxx = Math.max(maxx, c[0]);
        miny = Math.min(miny, c[1]); maxy = Math.max(maxy, c[1]);
        if (c[2] != null) { minz = Math.min(minz, c[2]); maxz = Math.max(maxz, c[2]); }
      } else c.forEach(walk);
    };
    if (geom) { if (geom.coordinates) walk(geom.coordinates); else if (geom.geometries) geom.geometries.forEach(g => { const b = geomBBox(g); if (b) { minx = Math.min(minx, b[0]); miny = Math.min(miny, b[1]); maxx = Math.max(maxx, b[2]); maxy = Math.max(maxy, b[3]); } }); }
    if (!isFinite(minx)) return null;
    return [minx, miny, maxx, maxy, isFinite(minz) ? minz : 0, isFinite(maxz) ? maxz : 0];
  };
  const layerBBox = features => {
    let out = null;
    features.forEach(f => {
      const b = geomBBox(f.geometry); if (!b) return;
      if (!out) out = b.slice();
      else { out[0] = Math.min(out[0], b[0]); out[1] = Math.min(out[1], b[1]); out[2] = Math.max(out[2], b[2]); out[3] = Math.max(out[3], b[3]); out[4] = Math.min(out[4], b[4]); out[5] = Math.max(out[5], b[5]); }
    });
    return out;
  };
  const mapGeom = (g, fn) => {
    if (!g) return null;
    const t = g.type;
    if (t === 'Point') return { type: t, coordinates: fn(g.coordinates) };
    if (t === 'LineString' || t === 'MultiPoint') return { type: t, coordinates: g.coordinates.map(fn) };
    if (t === 'Polygon' || t === 'MultiLineString') return { type: t, coordinates: g.coordinates.map(r => r.map(fn)) };
    if (t === 'MultiPolygon') return { type: t, coordinates: g.coordinates.map(p => p.map(r => r.map(fn))) };
    if (t === 'GeometryCollection') return { type: t, geometries: g.geometries.map(x => mapGeom(x, fn)) };
    return g;
  };

  /* ---------------- CRS ---------------- */
  const UNIT = { m: 1, mm: 0.001, cm: 0.01, ft: 0.3048 };
  const CRS_LABEL = { 'EPSG:4326': 'WGS84', 'EPSG:32639': 'UTM 39N', 'EPSG:3857': 'Web Mercator', LOCAL: 'محلی CAD' };
  function sourceToWgs(coord, crs, opts) {
    opts = opts || {};
    const unit = opts.unit && opts.unit !== 'auto' ? (UNIT[opts.unit] || 1) : 1;
    let x = Number(coord[0]) * unit, y = Number(coord[1]) * unit, z = coord[2] == null ? 0 : Number(coord[2]) * unit;
    if (!isFinite(x) || !isFinite(y)) return [0, 0, 0];
    if (crs === 'EPSG:4326') return [x, y, z];
    if (crs === 'EPSG:3857') return [x / 6378137 * 180 / Math.PI, (2 * Math.atan(Math.exp(y / 6378137)) - Math.PI / 2) * 180 / Math.PI, z];
    if (crs === 'EPSG:32639') { const p = inv(x, y); return [p[0], p[1], z]; }
    if (crs === 'LOCAL') {
      let lx = x, ly = y;
      if (opts.flipY) ly = -ly;
      const s = opts.scale || 1, r = (opts.rot || 0) * Math.PI / 180;
      const E = (opts.anchorX || 0) + s * (lx * Math.cos(r) - ly * Math.sin(r));
      const N = (opts.anchorY || 0) + s * (lx * Math.sin(r) + ly * Math.cos(r));
      const p = inv(E, N); return [p[0], p[1], z];
    }
    return [x, y, z];
  }
  function wgsToTarget(coord, crs, opts) {
    opts = opts || {};
    const lon = Number(coord[0]), lat = Number(coord[1]), z = coord[2] == null ? 0 : Number(coord[2]);
    const unit = opts.unit && opts.unit !== 'auto' ? (UNIT[opts.unit] || 1) : 1;
    if (crs === 'EPSG:4326') return [lon, lat, z];
    if (crs === 'EPSG:32639') { const p = fwd(lon, lat); return [p[0] / unit, p[1] / unit, z / unit]; }
    if (crs === 'LOCAL') {
      const p = fwd(lon, lat);
      const s = opts.scale || 1, r = -(opts.rot || 0) * Math.PI / 180;
      const dx = p[0] - (opts.anchorX || 0), dy = p[1] - (opts.anchorY || 0);
      let lx = (dx * Math.cos(r) - dy * Math.sin(r)) / s;
      let ly = (dx * Math.sin(r) + dy * Math.cos(r)) / s;
      if (opts.flipY) ly = -ly;
      return [lx / unit, ly / unit, z / unit];
    }
    return [lon, lat, z];
  }
  function detectCrs(features, fallback) {
    let maxAbs = 0;
    features.slice(0, 30).forEach(f => {
      const b = geomBBox(f.geometry); if (!b) return;
      maxAbs = Math.max(maxAbs, Math.abs(b[0]), Math.abs(b[1]), Math.abs(b[2]), Math.abs(b[3]));
    });
    if (maxAbs > 1000) return 'EPSG:32639';
    if (maxAbs > 180) return 'EPSG:3857';
    return fallback || 'EPSG:4326';
  }
  /* Recognition tuned for the Isfahan project.  A local CAD drawing often has
     small metre values (0…300) which the old maxAbs test accidentally called
     WGS84.  Keep this separate from the legacy helper used by exporters. */
  function bboxOf(features) {
    let out = null;
    features.forEach(f => {
      const b = geomBBox(f.geometry); if (!b) return;
      if (!out) out = b.slice();
      else { out[0] = Math.min(out[0], b[0]); out[1] = Math.min(out[1], b[1]); out[2] = Math.max(out[2], b[2]); out[3] = Math.max(out[3], b[3]); }
    });
    return out;
  }
  function looksUtm39(features) {
    const b = bboxOf(features); if (!b) return false;
    const w = b[2] - b[0], h = b[3] - b[1];
    return b[0] > 100000 && b[2] < 900000 && b[1] > 3000000 && b[3] < 4500000 && w < 600000 && h < 600000;
  }
  function looksProjectWgs84(features) {
    const b = bboxOf(features); if (!b) return false;
    return b[0] >= 44 && b[2] <= 64 && b[1] >= 25 && b[3] <= 40 && (b[2] - b[0]) < 20 && (b[3] - b[1]) < 20;
  }
  function looksWgs84(features) {
    const b = bboxOf(features); if (!b) return false;
    return b[0] >= -180 && b[2] <= 180 && b[1] >= -90 && b[3] <= 90 && (b[2] - b[0]) < 30 && (b[3] - b[1]) < 30;
  }
  function detectCadCrs(features) {
    if (looksUtm39(features)) return 'EPSG:32639';
    if (looksProjectWgs84(features)) return 'EPSG:4326';
    return 'LOCAL';
  }

  /* ---------------- GeoJSON ---------------- */
  async function parseGeoJSON(buf, name) {
    const text = decodeTextSmart(buf);
    let obj;
    try { obj = JSON.parse(text); } catch (e) { throw new Error('GeoJSON معتبر نیست: ' + e.message); }
    if (obj && obj.format === 'jay-spatial-workspace') throw new Error('این فایل فضای کاری است؛ از بخش «داده‌ها» وارد کنید.');
    const features = toFeatures(obj).filter(f => f && f.geometry);
    if (!features.length) throw new Error('هیچ عارضهٔ هندسی در GeoJSON پیدا نشد.');
    let crs = 'EPSG:4326';
    const cname = obj && obj.crs && obj.crs.properties && obj.crs.properties.name;
    if (cname && /32639|UTM.*39/i.test(cname)) crs = 'EPSG:32639';
    else if (cname && /3857|900913/i.test(cname)) crs = 'EPSG:3857';
    else if (cname && /4326|CRS84/i.test(cname)) crs = 'EPSG:4326';
    else crs = detectCrs(features, 'EPSG:4326');
    return { layers: [{ name, features, crs, format: 'geojson', metadata: {} }], columns: collectColumns(features), warnings: [] };
  }

  /* ---------------- KML / KMZ / GPX ---------------- */
  function parseKMLText(text, name) {
    const doc = new DOMParser().parseFromString(text, 'text/xml');
    if (doc.querySelector('parsererror')) throw new Error('KML معتبر نیست.');
    const gj = window.TOGEO && TOGEO.kml ? TOGEO.kml(doc) : null;
    if (!gj) throw new Error('خوانندهٔ KML در دسترس نیست.');
    const features = toFeatures(gj).filter(f => f && f.geometry);
    return { layers: [{ name, features, crs: 'EPSG:4326', format: 'kml', metadata: {} }], columns: collectColumns(features), warnings: [] };
  }
  async function parseKMZ(buf, name) {
    if (!window.FF) throw new Error('خوانندهٔ ZIP در دسترس نیست.');
    const files = FF.unzipSync(toU8(buf));
    const key = Object.keys(files).find(k => /\.kml$/i.test(k));
    if (!key) throw new Error('فایل KML داخل KMZ پیدا نشد.');
    return parseKMLText(decodeTextSmart(files[key]), name);
  }
  function parseGPXText(text, name) {
    const doc = new DOMParser().parseFromString(text, 'text/xml');
    if (doc.querySelector('parsererror')) throw new Error('GPX معتبر نیست.');
    const gj = window.TOGEO && TOGEO.gpx ? TOGEO.gpx(doc) : null;
    if (!gj) throw new Error('خوانندهٔ GPX در دسترس نیست.');
    const features = toFeatures(gj).filter(f => f && f.geometry);
    return { layers: [{ name, features, crs: 'EPSG:4326', format: 'gpx', metadata: {} }], columns: collectColumns(features), warnings: [] };
  }

  /* ---------------- CSV ---------------- */
  function parseCSV(text) {
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += c;
      } else {
        if (c === '"') q = true;
        else if (c === ',') { row.push(cell); cell = ''; }
        else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
        else if (c === '\r') { /* ignore */ }
        else cell += c;
      }
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(r => r.some(x => String(x).trim() !== ''));
  }
  function parseCSVText(text, name) {
    const rows = parseCSV(text);
    if (rows.length < 2) throw new Error('CSV باید سرستون و حداقل یک ردیف داده داشته باشد.');
    const headers = rows[0].map(h => String(h).trim());
    const lower = headers.map(h => h.toLowerCase());
    const find = re => lower.findIndex(h => re.test(h));
    let xCol = find(/^(lon|lng|longitude|x|easting|east)$/i);
    let yCol = find(/^(lat|latitude|y|northing|north)$/i);
    if (xCol < 0) xCol = lower.findIndex(h => h.includes('easting') || h === 'x');
    if (yCol < 0) yCol = lower.findIndex(h => h.includes('northing') || h === 'y');
    if (xCol < 0 || yCol < 0) {
      const numeric = headers.map((h, i) => rows.slice(1, 8).every(r => isFinite(Number(r[i]))) ? i : -1).filter(i => i >= 0);
      if (numeric.length >= 2) { xCol = numeric[0]; yCol = numeric[1]; }
    }
    if (xCol < 0 || yCol < 0) throw new Error('ستون مختصات (lon/lat یا x/y) پیدا نشد.');
    const features = [];
    rows.slice(1).forEach((r, ri) => {
      const x = Number(r[xCol]), y = Number(r[yCol]);
      if (!isFinite(x) || !isFinite(y)) return;
      const props = {};
      headers.forEach((h, i) => { if (i !== xCol && i !== yCol && h) props[h] = r[i] == null ? '' : r[i]; });
      features.push({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: [x, y, 0] } });
    });
    if (!features.length) throw new Error('هیچ ردیف مختصات معتبری در CSV پیدا نشد.');
    const explicitGeo = /^(lon|lng|longitude|long)$/i.test(headers[xCol]) || /^(lat|latitude)$/i.test(headers[yCol]);
    let crs = 'EPSG:4326';
    if (explicitGeo) crs = 'EPSG:4326';
    else if (looksUtm39(features)) crs = 'EPSG:32639';
    else if (looksProjectWgs84(features)) crs = 'EPSG:4326';
    else if (/^(x|easting|east)$/i.test(headers[xCol]) && /^(y|northing|north)$/i.test(headers[yCol])) crs = 'LOCAL';
    else if (looksWgs84(features)) crs = 'EPSG:4326';
    else crs = 'LOCAL';
    return { layers: [{ name, features, crs, format: 'csv', metadata: { xCol: headers[xCol], yCol: headers[yCol] } }], columns: headers.filter((h, i) => i !== xCol && i !== yCol), warnings: [] };
  }

  /* ---------------- Shapefile ---------------- */
  async function parseShapefile(buf, name) {
    if (!window.SHP) throw new Error('خوانندهٔ Shapefile در دسترس نیست.');
    let crs = 'EPSG:4326', warnings = [], hasPrj = false, prjText = '';
    try {
      const files = FF.unzipSync(toU8(buf));
      const prjKey = Object.keys(files).find(k => /\.prj$/i.test(k));
      if (prjKey) {
        hasPrj = true;
        prjText = decodeTextSmart(files[prjKey]);
        if (/32639|UTM[_\s]*zone[_\s]*39/i.test(prjText)) crs = 'EPSG:32639';
        else if (/3857|900913/i.test(prjText)) crs = 'EPSG:3857';
        else if (/4326|WGS[_\s]*84|CRS84/i.test(prjText)) crs = 'EPSG:4326';
        else {
          const m = prjText.match(/AUTHORITY\["EPSG","(\d+)"\]/i);
          if (m && m[1] === '32639') crs = 'EPSG:32639';
          else warnings.push('سیستم مختصات فایل .prj ناشناخته بود؛ از محدودهٔ مختصات حدس زده شد.');
        }
      } else warnings.push('فایل Shapefile فایل .prj ندارد؛ سیستم مختصات از محدودهٔ مختصات حدس زده شد.');
    } catch (_) {}
    let gj;
    try { gj = await SHP.parseZip(toU8(buf)); } catch (e) { throw new Error('Shapefile خوانده نشد: ' + e.message); }
    if (Array.isArray(gj)) gj = fc(gj.flatMap(x => (x && x.features) || []));
    const features = toFeatures(gj).filter(f => f && f.geometry);
    if (!features.length) throw new Error('هیچ عارضه‌ای در Shapefile پیدا نشد.');
    if (!hasPrj || (crs === 'EPSG:4326' && !/4326|WGS[_\s]*84|CRS84/i.test(prjText))) {
      if (looksUtm39(features)) crs = 'EPSG:32639';
      else if (looksProjectWgs84(features)) crs = 'EPSG:4326';
      else if (looksWgs84(features)) crs = 'EPSG:4326';
      else crs = 'LOCAL';
    }
    return { layers: [{ name, features, crs, format: 'shapefile', metadata: { hasPrj } }], columns: collectColumns(features), warnings };
  }

  /* ---------------- CAD (DXF / DWG) ---------------- */
  const ACI = { 1: '#ff0000', 2: '#ffff00', 3: '#00ff00', 4: '#00ffff', 5: '#0000ff', 6: '#ff00ff', 7: '#ffffff', 8: '#808080', 9: '#c0c0c0', 250: '#333333', 251: '#5b5b5b', 252: '#848484', 253: '#adadad', 254: '#d6d6d6', 255: '#ffffff' };
  function aciColor(i) { return ACI[i] || '#2f8cff'; }
  function entityLayer(e) { try { return (e.layer && e.layer.name) || '0'; } catch (_) { return '0'; } }
  function entityColor(e) {
    try {
      const c = e.color;
      if (c && c.isTrueColor && c.isTrueColor()) { const rgb = c.getTrueColorRgb ? c.getTrueColorRgb() : c.rgb; if (rgb != null) return '#' + (Number(rgb) & 0xffffff).toString(16).padStart(6, '0'); }
      const idx = c && (c.index != null ? c.index : c._color);
      if (idx && idx > 0 && idx < 256) return aciColor(idx);
    } catch (_) {}
    return '#2f8cff';
  }
  function entityPoints(e) {
    try {
      if (typeof e.getPoints === 'function') {
        const pts = e.getPoints();
        if (pts && pts.length) return pts.map(p => [p.x || 0, p.y || 0, p.z || 0]);
      }
    } catch (_) {}
    try {
      let verts = e.vertices;
      if (verts && verts._entries) verts = [...verts._entries];
      if (Array.isArray(verts)) return verts.map(v => {
        const loc = v.location || v;
        return [loc.x || 0, loc.y || 0, loc.z || 0];
      });
    } catch (_) {}
    return [];
  }
  function arcPoints(cx, cy, r, a0, a1, n) {
    const out = [];
    let start = a0, end = a1;
    if (end < start) end += Math.PI * 2;
    const step = (end - start) / (n || 24);
    for (let i = 0; i <= (n || 24); i++) { const a = start + step * i; out.push([cx + r * Math.cos(a), cy + r * Math.sin(a), 0]); }
    return out;
  }
  function cadEntitiesToFeatures(doc, unitFactor) {
    const features = [], warnings = [];
    let skipped = 0;
    const ents = doc && doc.modelSpace && doc.modelSpace.entities;
    const list = ents && ents._entries ? [...ents._entries] : [];
    const f = unitFactor || 1;
    const add = (geometry, props) => {
      if (!geometry) return;
      features.push({ type: 'Feature', properties: props, geometry });
    };
    list.forEach(e => {
      const type = (e && (e.objectName || (e.constructor && e.constructor.name))) || '';
      const layer = entityLayer(e), color = entityColor(e), handle = e.handle;
      const base = { layer, entity: type, handle, color };
      try {
        if (type === 'LINE' || type === 'Line') {
          const a = e.startPoint, b = e.endPoint;
          if (a && b) add({ type: 'LineString', coordinates: [[a.x * f, a.y * f, (a.z || 0) * f], [b.x * f, b.y * f, (b.z || 0) * f]] }, base);
        } else if (type === 'LWPOLYLINE' || type === 'POLYLINE' || type === 'LwPolyline' || type === 'Polyline2D' || type === 'Polyline3D' || type === 'Polyline') {
          const pts = entityPoints(e).map(p => [p[0] * f, p[1] * f, p[2] * f]);
          if (pts.length >= 2) {
            const closed = !!(e.isClosed || (e.flags && (e.flags & 1)));
            if (closed && pts.length >= 3) add({ type: 'Polygon', coordinates: [pts.concat([pts[0]])] }, base);
            else add({ type: 'LineString', coordinates: pts }, base);
          }
        } else if (type === 'CIRCLE' || type === 'Circle') {
          const c = e.center, r = (e.radius || 0) * f;
          if (c && r > 0) add({ type: 'Polygon', coordinates: [arcPoints(c.x * f, c.y * f, r, 0, Math.PI * 2, 32).concat([[c.x * f + r, c.y * f, 0]])] }, base);
        } else if (type === 'ARC' || type === 'Arc') {
          const c = e.center, r = (e.radius || 0) * f;
          if (c && r > 0) add({ type: 'LineString', coordinates: arcPoints(c.x * f, c.y * f, r, e.startAngle || 0, e.endAngle || Math.PI * 2, 24) }, base);
        } else if (type === 'POINT' || type === 'Point') {
          const p = e.position;
          if (p) add({ type: 'Point', coordinates: [p.x * f, p.y * f, (p.z || 0) * f] }, base);
        } else if (type === 'TEXT' || type === 'MTEXT' || type === 'ATTRIB' || type === 'TextEntity' || type === 'MText' || type === 'AttributeEntity') {
          const p = e.insertPoint;
          if (p) add({ type: 'Point', coordinates: [p.x * f, p.y * f, (p.z || 0) * f] }, Object.assign({}, base, { text: e.value || e.text || '', height: (e.height || 0) * f, rotation: e.rotation || 0 }));
        } else if (type === '3DFACE' || type === 'Face3D') {
          const pts = [e.firstCorner, e.secondCorner, e.thirdCorner, e.fourthCorner].filter(Boolean).map(p => [p.x * f, p.y * f, (p.z || 0) * f]);
          if (pts.length >= 3) add({ type: 'Polygon', coordinates: [pts.concat([pts[0]])] }, base);
        } else if (type === 'INSERT' || type === 'BlockReference' || type === 'Insert') {
          const p = e.position || e.insertPoint;
          if (p) add({ type: 'Point', coordinates: [p.x * f, p.y * f, (p.z || 0) * f] }, Object.assign({}, base, { block: e.name || e.blockName || '' }));
        } else skipped++;
      } catch (err) { skipped++; }
    });
    if (skipped) warnings.push(fmt(skipped) + ' موجودیت CAD که هندسهٔ آن پشتیبانی نمی‌شود نادیده گرفته شد.');
    return { features, warnings };
  }
  async function parseCAD(buf, name, isDxf) {
    if (!window.ACAD) throw new Error('موتور CAD در دسترس نیست.');
    let doc;
    try {
      doc = isDxf ? ACAD.DxfReader.readFromStream(buf) : ACAD.DwgReader.readFromStream(buf);
    } catch (e) { throw new Error('فایل CAD خوانده نشد: ' + e.message); }
    let unitFactor = 1;
    try {
      const u = doc.header && doc.header.insUnits;
      unitFactor = u === 1 ? 0.0254 : u === 2 ? 0.3048 : u === 4 ? 0.001 : u === 5 ? 0.01 : 1;
    } catch (_) {}
    const res = cadEntitiesToFeatures(doc, unitFactor);
    if (!res.features.length) throw new Error('هیچ هندسهٔ قابل‌خواندنی در فایل CAD پیدا نشد.');
    const crs = detectCadCrs(res.features);
    return {
      layers: [{ name, features: res.features, crs, format: isDxf ? 'dxf' : 'dwg', metadata: { unitFactor, cad: true, unitAssumed: !(doc.header && doc.header.insUnits) } }],
      columns: ['layer', 'entity', 'handle', 'color', 'text', 'block'],
      warnings: res.warnings
    };
  }

  /* ---------------- GeoPackage ---------------- */
  let sqlPromise = null;
  async function getSql() {
    if (!window.SQLJS || !SQLJS.initSqlJs) throw new Error('موتور GeoPackage در دسترس نیست.');
    if (!sqlPromise) sqlPromise = SQLJS.initSqlJs({ wasmBinary: b64ToU8(window.SQL_WASM_BASE64 || '') });
    return sqlPromise;
  }
  function sqlRows(db, sql, params) {
    const stmt = db.prepare(sql);
    if (params) stmt.bind(params);
    const out = [];
    while (stmt.step()) out.push(stmt.getAsObject());
    stmt.free();
    return out;
  }
  function readWKB(view, off) {
    off = off || 0;
    const little = view.getUint8(off) === 1; off += 1;
    const rd = () => { const v = little ? view.getFloat64(off, true) : view.getFloat64(off, false); off += 8; return v; };
    const ri = () => { const v = little ? view.getUint32(off, true) : view.getUint32(off, false); off += 4; return v; };
    let type = ri();
    const hasZ = type >= 1000 && type < 2000, hasM = type >= 2000 && type < 3000, hasZM = type >= 3000;
    if (hasZ || hasM || hasZM) type = type % 1000;
    const pt = () => { const x = rd(), y = rd(); let z = 0; if (hasZ || hasZM) z = rd(); if (hasM || hasZM) rd(); return [x, y, z]; };
    const ring = () => { const n = ri(), out = []; for (let i = 0; i < n; i++) out.push(pt()); return out; };
    if (type === 1) return { geom: { type: 'Point', coordinates: pt() }, off };
    if (type === 2) { const n = ri(), out = []; for (let i = 0; i < n; i++) out.push(pt()); return { geom: { type: 'LineString', coordinates: out }, off }; }
    if (type === 3) { const n = ri(), out = []; for (let i = 0; i < n; i++) out.push(ring()); return { geom: { type: 'Polygon', coordinates: out }, off }; }
    if (type === 4) { const n = ri(), out = []; for (let i = 0; i < n; i++) { const r = readWKB(view, off); out.push(r.geom.coordinates); off = r.off; } return { geom: { type: 'MultiPoint', coordinates: out }, off }; }
    if (type === 5) { const n = ri(), out = []; for (let i = 0; i < n; i++) { const r = readWKB(view, off); out.push(r.geom.coordinates); off = r.off; } return { geom: { type: 'MultiLineString', coordinates: out }, off }; }
    if (type === 6) { const n = ri(), out = []; for (let i = 0; i < n; i++) { const r = readWKB(view, off); out.push(r.geom.coordinates); off = r.off; } return { geom: { type: 'MultiPolygon', coordinates: out }, off }; }
    if (type === 7) { const n = ri(), out = []; for (let i = 0; i < n; i++) { const r = readWKB(view, off); out.push(r.geom); off = r.off; } return { geom: { type: 'GeometryCollection', geometries: out }, off }; }
    throw new Error('نوع هندسهٔ WKB پشتیبانی نمی‌شود: ' + type);
  }
  function gpkgBlobToGeom(bytes) {
    if (!bytes || bytes.length < 8 || bytes[0] !== 0x47 || bytes[1] !== 0x50) return null;
    const flags = bytes[3], env = (flags >> 1) & 7;
    const envSize = { 0: 0, 1: 32, 2: 48, 3: 48, 4: 64 }[env] || 0;
    const off = 8 + envSize;
    const view = new DataView(bytes.buffer, bytes.byteOffset + off, bytes.byteLength - off);
    return readWKB(view, 0).geom;
  }
  async function parseGPKG(buf, name) {
    const SQL = await getSql();
    let db;
    try { db = new SQL.Database(toU8(buf)); } catch (e) { throw new Error('GeoPackage خوانده نشد: ' + e.message); }
    const contents = sqlRows(db, "SELECT table_name, data_type, srs_id FROM gpkg_contents WHERE data_type='features'");
    if (!contents.length) throw new Error('جدول عارضهٔ GeoPackage پیدا نشد.');
    const layers = [], warnings = [];
    for (const c of contents) {
      const t = c.table_name;
      let gcol = 'geom';
      try { const g = sqlRows(db, 'SELECT column_name FROM gpkg_geometry_columns WHERE table_name=?', [t]); if (g.length) gcol = g[0].column_name; } catch (_) {}
      let rows;
      try { rows = sqlRows(db, 'SELECT * FROM "' + String(t).replace(/"/g, '""') + '"'); } catch (e) { warnings.push('جدول ' + t + ' خوانده نشد.'); continue; }
      const features = [];
      rows.forEach(r => {
        const geom = gpkgBlobToGeom(r[gcol]);
        if (!geom) return;
        const props = {};
        Object.keys(r).forEach(k => { if (k !== gcol && k !== 'fid') props[k] = r[k]; });
        features.push({ type: 'Feature', properties: props, geometry: geom });
      });
      if (features.length) {
        let crs = 'EPSG:4326';
        if (Number(c.srs_id) === 32639) crs = 'EPSG:32639';
        else if (Number(c.srs_id) === 3857) crs = 'EPSG:3857';
        else if (Number(c.srs_id) === 4326) crs = 'EPSG:4326';
        else if (!c.srs_id) crs = 'LOCAL';
        layers.push({ name: t, features, crs, format: 'gpkg', metadata: { srsId: c.srs_id } });
      }
    }
    if (!layers.length) throw new Error('هیچ عارضهٔ هندسی در GeoPackage پیدا نشد.');
    return { layers, columns: collectColumns(layers.flatMap(l => l.features)), warnings };
  }

  /* ---------------- IFC (metadata) ---------------- */
  function splitStepAttrs(s) {
    const out = []; let cur = '', depth = 0, q = false;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) { cur += c; if (c === "'" && s[i + 1] === "'") { cur += s[i + 1]; i++; } else if (c === "'") q = false; continue; }
      if (c === "'") { q = true; cur += c; continue; }
      if (c === '(') depth++;
      if (c === ')') depth--;
      if (c === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
      cur += c;
    }
    out.push(cur.trim());
    return out;
  }
  function stepStr(v) {
    if (v == null) return '';
    v = String(v).trim();
    if (v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
    return v;
  }
  function parseIFCText(text, name) {
    const lines = text.split(/\r?\n/);
    const ents = [];
    lines.forEach(line => {
      const m = line.match(/^#(\d+)\s*=\s*([A-Z0-9_]+)\s*\((.*)\);\s*$/i);
      if (!m) return;
      ents.push({ id: m[1], type: m[2].toUpperCase(), attrs: splitStepAttrs(m[3]) });
    });
    const wanted = new Set(['IFCBUILDING', 'IFCBUILDINGSTOREY', 'IFCSPACE', 'IFCSITE', 'IFCPROJECT']);
    const picked = ents.filter(e => wanted.has(e.type));
    if (!picked.length) throw new Error('موجودیت ساختمانی قابل‌خواندنی در IFC پیدا نشد.');
    const city = window.CITY || {}, center = (city.meta && city.meta.center) || [51.509403, 32.715519];
    const features = picked.map((e, i) => {
      const nm = stepStr(e.attrs[2]) || stepStr(e.attrs[0]) || e.type;
      const off = (i - picked.length / 2) * 0.00008;
      return {
        type: 'Feature',
        properties: { ifcType: e.type, name: nm, globalId: stepStr(e.attrs[0]), stepId: '#' + e.id },
        geometry: { type: 'Point', coordinates: [center[0] + off, center[1] + off * 0.6, 0] }
      };
    });
    return {
      layers: [{ name, features, crs: 'EPSG:4326', format: 'ifc', metadata: { ifc: true } }],
      columns: ['ifcType', 'name', 'globalId', 'stepId'],
      warnings: ['هندسهٔ IFC در این نسخه به‌صورت فراداده (ساختمان/طبقه/فضا) وارد می‌شود؛ مدل سه‌بعدی IFC در فاز کتابخانه تکمیل می‌شود.']
    };
  }

  /* ---------------- writers ---------------- */
  const xmlEsc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
  function writeKML(layers, opts) {
    opts = opts || {};
    const parts = [];
    layers.forEach(layer => {
      const color = (layer.style && layer.style.color) || '#2f8cff';
      const kmlColor = 'ff' + color.slice(5, 7) + color.slice(3, 5) + color.slice(1, 3);
      layer.features.forEach(f => {
        const g = f.geometry; if (!g) return;
        const p = f.properties || {};
        const name = p.name || p.NAME || p.title || p.layer || 'عارضه';
        const desc = Object.keys(p).slice(0, 12).map(k => k + ': ' + p[k]).join(' | ');
        const coords = c => c.map(x => x[0].toFixed(7) + ',' + x[1].toFixed(7) + ',' + (x[2] || 0)).join(' ');
        let geo = '';
        if (g.type === 'Point') geo = '<Point><coordinates>' + coords([g.coordinates]) + '</coordinates></Point>';
        else if (g.type === 'MultiPoint') geo = '<MultiGeometry>' + g.coordinates.map(c => '<Point><coordinates>' + coords([c]) + '</coordinates></Point>').join('') + '</MultiGeometry>';
        else if (g.type === 'LineString') geo = '<LineString><tessellate>1</tessellate><coordinates>' + coords(g.coordinates) + '</coordinates></LineString>';
        else if (g.type === 'MultiLineString') geo = '<MultiGeometry>' + g.coordinates.map(r => '<LineString><coordinates>' + coords(r) + '</coordinates></LineString>').join('') + '</MultiGeometry>';
        else if (g.type === 'Polygon') geo = '<Polygon><outerBoundaryIs><LinearRing><coordinates>' + coords(g.coordinates[0]) + '</coordinates></LinearRing></outerBoundaryIs>' + g.coordinates.slice(1).map(r => '<innerBoundaryIs><LinearRing><coordinates>' + coords(r) + '</coordinates></LinearRing></innerBoundaryIs>').join('') + '</Polygon>';
        else if (g.type === 'MultiPolygon') geo = '<MultiGeometry>' + g.coordinates.map(poly => '<Polygon><outerBoundaryIs><LinearRing><coordinates>' + coords(poly[0]) + '</coordinates></LinearRing></outerBoundaryIs></Polygon>').join('') + '</MultiGeometry>';
        if (!geo) return;
        parts.push('<Placemark><name>' + xmlEsc(name) + '</name><description>' + xmlEsc(desc) + '</description><styleUrl>#ly_' + xmlEsc(layer.id) + '</styleUrl>' + geo + '</Placemark>');
      });
    });
    const styles = layers.map(l => {
      const c = (l.style && l.style.color) || '#2f8cff';
      const kc = 'ff' + c.slice(5, 7) + c.slice(3, 5) + c.slice(1, 3);
      return '<Style id="ly_' + xmlEsc(l.id) + '"><LineStyle><color>' + kc + '</color><width>2</width></LineStyle><PolyStyle><color>' + kc + '</color></PolyStyle><IconStyle><color>' + kc + '</color></IconStyle></Style>';
    }).join('');
    return '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>' + xmlEsc(opts.name || 'خروجی مکانی') + '</name>' + styles + parts.join('') + '</Document></kml>';
  }

  function writeCSV(layers, opts) {
    opts = opts || {};
    const crs = opts.crs || 'EPSG:4326';
    const keys = [];
    layers.forEach(l => l.features.forEach(f => Object.keys(f.properties || {}).forEach(k => { if (!keys.includes(k)) keys.push(k); })));
    const xName = crs === 'EPSG:4326' ? 'lon' : 'x', yName = crs === 'EPSG:4326' ? 'lat' : 'y';
    const escCell = v => {
      const s = v == null ? '' : String(v);
      return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const rows = [[xName, yName, 'z'].concat(keys).join(',')];
    layers.forEach(l => l.features.forEach(f => {
      if (!f.geometry) return;
      let c = null;
      if (f.geometry.type === 'Point') c = f.geometry.coordinates;
      else if (f.geometry.type === 'LineString') c = f.geometry.coordinates[0];
      else if (f.geometry.type === 'Polygon') c = f.geometry.coordinates[0][0];
      if (!c) return;
      const t = wgsToTarget(c, crs, opts);
      rows.push([t[0], t[1], t[2] || 0].concat(keys.map(k => (f.properties || {})[k])).map(escCell).join(','));
    }));
    return rows.join('\n');
  }

  async function writeShapefile(layers, opts) {
    if (!window.SHPW) throw new Error('نویسندهٔ Shapefile در دسترس نیست.');
    const features = [];
    layers.forEach(l => l.features.forEach(f => {
      if (!f || !f.geometry) return;
      const p = Object.assign({}, f.properties || {});
      if (!p.layer) p.layer = l.name;
      features.push({ type: 'Feature', properties: p, geometry: mapGeom(f.geometry, c => [c[0], c[1], c[2] || 0]) });
    }));
    const out = SHPW.zip(fc(features), { folder: opts && opts.name ? String(opts.name) : 'export', types: { point: 'points', line: 'lines', polygon: 'polygons' } });
    if (typeof out === 'string') {
      try {
        const bin = atob(out);
        const u = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        return u;
      } catch (_) {
        const u = new Uint8Array(out.length);
        for (let i = 0; i < out.length; i++) u[i] = out.charCodeAt(i) & 0xff;
        return u;
      }
    }
    return toU8(out);
  }

  function dxfPair(code, value) { return String(code) + '\n' + String(value == null ? '' : value) + '\n'; }
  function dxfText(s) {
    return String(s == null ? '' : s).replace(/[^\x00-\x7F]/g, ch => '\\U+' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')).replace(/\n/g, '\\P');
  }
  function dxfColor(hex) {
    try { const n = parseInt(String(hex).replace('#', ''), 16); return isFinite(n) ? n : 0x2f8cff; } catch (_) { return 0x2f8cff; }
  }
  function writeDXF(layers, opts) {
    opts = opts || {};
    const crs = opts.crs || 'EPSG:32639';
    const unit = opts.unit || 'm';
    const unitCode = unit === 'mm' ? 4 : unit === 'cm' ? 5 : unit === 'ft' ? 2 : 6;
    const layerNames = [], layerColors = {};
    const pushLayer = (name, color) => { if (!layerNames.includes(name)) { layerNames.push(name); layerColors[name] = color || '#2f8cff'; } };
    layers.forEach(l => {
      const base = opts.layerMode === 'single' ? (opts.name || l.name) : l.name;
      pushLayer(base, (l.style && l.style.color) || '#2f8cff');
      l.features.forEach(f => { const ln = (f.properties && f.properties.layer) || base; pushLayer(ln, (f.properties && f.properties.color) || (l.style && l.style.color)); });
    });
    let out = '';
    out += dxfPair(0, 'SECTION') + dxfPair(2, 'HEADER') + dxfPair(9, '$ACADVER') + dxfPair(1, 'AC1015') + dxfPair(9, '$INSUNITS') + dxfPair(70, unitCode) + dxfPair(9, '$DWGCODEPAGE') + dxfPair(3, 'UTF-8') + dxfPair(0, 'ENDSEC');
    out += dxfPair(0, 'SECTION') + dxfPair(2, 'TABLES') + dxfPair(0, 'TABLE') + dxfPair(2, 'LAYER') + dxfPair(70, layerNames.length);
    layerNames.forEach(n => { out += dxfPair(0, 'LAYER') + dxfPair(2, n) + dxfPair(70, 0) + dxfPair(62, 7) + dxfPair(420, dxfColor(layerColors[n])) + dxfPair(6, 'CONTINUOUS'); });
    out += dxfPair(0, 'ENDTAB') + dxfPair(0, 'ENDSEC') + dxfPair(0, 'SECTION') + dxfPair(2, 'ENTITIES');
    const addPoint = (c, layer, color, text) => {
      const t = wgsToTarget(c, crs, opts);
      out += dxfPair(0, text ? 'MTEXT' : 'POINT') + dxfPair(8, layer) + dxfPair(62, 7) + dxfPair(420, dxfColor(color));
      out += dxfPair(10, t[0]) + dxfPair(20, t[1]) + dxfPair(30, t[2] || 0);
      if (text) out += dxfPair(40, 2.5) + dxfPair(1, dxfText(text));
    };
    const addLine = (coords, layer, color, closed) => {
      if (!coords || coords.length < 2) return;
      const pts = coords.map(c => wgsToTarget(c, crs, opts));
      out += dxfPair(0, 'LWPOLYLINE') + dxfPair(8, layer) + dxfPair(90, pts.length) + dxfPair(70, closed ? 1 : 0) + dxfPair(38, pts[0][2] || 0) + dxfPair(62, 7) + dxfPair(420, dxfColor(color));
      pts.forEach(p => { out += dxfPair(10, p[0]) + dxfPair(20, p[1]); });
    };
    layers.forEach(l => {
      const base = opts.layerMode === 'single' ? (opts.name || l.name) : l.name;
      l.features.forEach(f => {
        const g = f.geometry; if (!g) return;
        const layer = (f.properties && f.properties.layer) || base;
        const color = (f.properties && f.properties.color) || (l.style && l.style.color) || '#2f8cff';
        const walk = geom => {
          if (!geom) return;
          if (geom.type === 'Point') addPoint(geom.coordinates, layer, color, f.properties && (f.properties.text || f.properties.name));
          else if (geom.type === 'MultiPoint') geom.coordinates.forEach(c => addPoint(c, layer, color, f.properties && f.properties.text));
          else if (geom.type === 'LineString') addLine(geom.coordinates, layer, color, false);
          else if (geom.type === 'MultiLineString') geom.coordinates.forEach(r => addLine(r, layer, color, false));
          else if (geom.type === 'Polygon') { addLine(geom.coordinates[0], layer, color, true); geom.coordinates.slice(1).forEach(r => addLine(r, layer, color, true)); }
          else if (geom.type === 'MultiPolygon') geom.coordinates.forEach(p => { addLine(p[0], layer, color, true); p.slice(1).forEach(r => addLine(r, layer, color, true)); });
          else if (geom.type === 'GeometryCollection') geom.geometries.forEach(walk);
        };
        walk(g);
      });
    });
    out += dxfPair(0, 'ENDSEC') + dxfPair(0, 'EOF');
    return out;
  }

  function writeDWG(layers, opts) {
    if (!window.ACAD) throw new Error('موتور DWG در دسترس نیست.');
    opts = opts || {};
    const crs = opts.crs || 'EPSG:32639';
    const doc = new ACAD.CadDocument();
    const layerCache = new Map();
    const getLayer = (name, color) => {
      const key = String(name || '0');
      if (layerCache.has(key)) return layerCache.get(key);
      let layer;
      try { layer = new ACAD.Layer(key); doc.layers.add(layer); } catch (_) { layer = doc.layers.tryGetValue ? doc.layers.tryGetValue(key) : null; }
      if (layer) { try { const c = new ACAD.Color(); c.rgb = dxfColor(color); layer.color = c; } catch (_) {} }
      layerCache.set(key, layer);
      return layer;
    };
    const setColor = (e, color) => { try { const c = new ACAD.Color(); c.rgb = dxfColor(color); e.color = c; } catch (_) {} };
    const addPoint = (c, layer, color, text) => {
      const t = wgsToTarget(c, crs, opts);
      if (text) {
        const e = new ACAD.TextEntity();
        e.value = String(text); e.insertPoint = new ACAD.XYZ(t[0], t[1], t[2] || 0); e.height = 2.5;
        const l = getLayer(layer, color); if (l) e.layer = l; setColor(e, color); doc.modelSpace.entities.add(e);
      } else {
        const e = new ACAD.Point(); e.position = new ACAD.XYZ(t[0], t[1], t[2] || 0);
        const l = getLayer(layer, color); if (l) e.layer = l; setColor(e, color); doc.modelSpace.entities.add(e);
      }
    };
    const addLine = (coords, layer, color, closed) => {
      if (!coords || coords.length < 2) return;
      const pts = coords.map(c => wgsToTarget(c, crs, opts));
      const e = new ACAD.LwPolyline();
      pts.forEach(p => { const v = new ACAD.LwPolylineVertex(); v.location = new ACAD.XY(p[0], p[1]); e.vertices.push(v); });
      e.elevation = pts[0][2] || 0;
      e.flags = closed ? 1 : 0;
      const l = getLayer(layer, color); if (l) e.layer = l; setColor(e, color); doc.modelSpace.entities.add(e);
    };
    layers.forEach(l => {
      const base = opts.layerMode === 'single' ? (opts.name || l.name) : l.name;
      l.features.forEach(f => {
        const g = f.geometry; if (!g) return;
        const layer = (f.properties && f.properties.layer) || base;
        const color = (f.properties && f.properties.color) || (l.style && l.style.color) || '#2f8cff';
        const walk = geom => {
          if (!geom) return;
          if (geom.type === 'Point') addPoint(geom.coordinates, layer, color, f.properties && (f.properties.text || f.properties.name));
          else if (geom.type === 'MultiPoint') geom.coordinates.forEach(c => addPoint(c, layer, color, f.properties && f.properties.text));
          else if (geom.type === 'LineString') addLine(geom.coordinates, layer, color, false);
          else if (geom.type === 'MultiLineString') geom.coordinates.forEach(r => addLine(r, layer, color, false));
          else if (geom.type === 'Polygon') { addLine(geom.coordinates[0], layer, color, true); geom.coordinates.slice(1).forEach(r => addLine(r, layer, color, true)); }
          else if (geom.type === 'MultiPolygon') geom.coordinates.forEach(p => { addLine(p[0], layer, color, true); p.slice(1).forEach(r => addLine(r, layer, color, true)); });
          else if (geom.type === 'GeometryCollection') geom.geometries.forEach(walk);
        };
        walk(g);
      });
    });
    return ACAD.DwgWriter.writeToBuffer(doc);
  }

  /* ---------------- GeoPackage writer ---------------- */
  function BufW() {
    this.buf = new ArrayBuffer(256); this.view = new DataView(this.buf); this.pos = 0;
  }
  BufW.prototype.ensure = function (n) {
    if (this.pos + n <= this.buf.byteLength) return;
    let cap = this.buf.byteLength * 2;
    while (cap < this.pos + n) cap *= 2;
    const nb = new ArrayBuffer(cap), nv = new DataView(nb);
    new Uint8Array(nb).set(new Uint8Array(this.buf));
    this.buf = nb; this.view = nv;
  };
  BufW.prototype.u8 = function (v) { this.ensure(1); this.view.setUint8(this.pos, v); this.pos += 1; };
  BufW.prototype.u32 = function (v) { this.ensure(4); this.view.setUint32(this.pos, v, true); this.pos += 4; };
  BufW.prototype.f64 = function (v) { this.ensure(8); this.view.setFloat64(this.pos, v, true); this.pos += 8; };
  BufW.prototype.bytes = function () { return new Uint8Array(this.buf, 0, this.pos); };
  function wkbType(geom) {
    const t = geom.type;
    return t === 'Point' ? 1 : t === 'LineString' ? 2 : t === 'Polygon' ? 3 : t === 'MultiPoint' ? 4 : t === 'MultiLineString' ? 5 : t === 'MultiPolygon' ? 6 : 7;
  }
  function hasZ(geom) {
    let z = false;
    const walk = c => { if (typeof c[0] === 'number') { if (c[2] != null) z = true; } else c.forEach(walk); };
    if (geom && geom.coordinates) walk(geom.coordinates);
    return z;
  }
  function writeWKB(geom) {
    const w = new BufW();
    const z = hasZ(geom);
    const type = wkbType(geom) + (z ? 1000 : 0);
    const pt = c => { w.f64(c[0]); w.f64(c[1]); if (z) w.f64(c[2] || 0); };
    const ring = r => { w.u32(r.length); r.forEach(pt); };
    w.u8(1); w.u32(type);
    if (geom.type === 'Point') pt(geom.coordinates);
    else if (geom.type === 'LineString') { w.u32(geom.coordinates.length); geom.coordinates.forEach(pt); }
    else if (geom.type === 'Polygon') { w.u32(geom.coordinates.length); geom.coordinates.forEach(ring); }
    else if (geom.type === 'MultiPoint') { w.u32(geom.coordinates.length); geom.coordinates.forEach(c => { w.u8(1); w.u32(1 + (z ? 1000 : 0)); pt(c); }); }
    else if (geom.type === 'MultiLineString') { w.u32(geom.coordinates.length); geom.coordinates.forEach(r => { w.u8(1); w.u32(2 + (z ? 1000 : 0)); w.u32(r.length); r.forEach(pt); }); }
    else if (geom.type === 'MultiPolygon') { w.u32(geom.coordinates.length); geom.coordinates.forEach(p => { w.u8(1); w.u32(3 + (z ? 1000 : 0)); w.u32(p.length); p.forEach(ring); }); }
    else if (geom.type === 'GeometryCollection') { w.u32(geom.geometries.length); geom.geometries.forEach(g => { const b = writeWKB(g); w.ensure(b.length); new Uint8Array(w.buf).set(b, w.pos); w.pos += b.length; }); }
    return w.bytes();
  }
  function geomToGpkgBlob(geom, srsId) {
    const bbox = geomBBox(geom) || [0, 0, 0, 0, 0, 0];
    const z = hasZ(geom);
    const wkb = writeWKB(geom);
    const w = new BufW();
    w.u8(0x47); w.u8(0x50); w.u8(0); w.u8(z ? 0x14 : 0x12);
    w.u32(srsId || 4326);
    w.f64(bbox[0]); w.f64(bbox[2]); w.f64(bbox[1]); w.f64(bbox[3]);
    if (z) { w.f64(bbox[4]); w.f64(bbox[5]); }
    w.ensure(wkb.length); new Uint8Array(w.buf).set(wkb, w.pos); w.pos += wkb.length;
    return w.bytes();
  }
  function sanitizeCol(k, i) {
    let s = String(k == null ? '' : k).replace(/[^\w\u0600-\u06FF]/g, '_').replace(/^_+/, '');
    if (!s || /^\d/.test(s)) s = 'col_' + (i + 1);
    return s.slice(0, 60);
  }
  async function writeGPKG(layers, opts) {
    const SQL = await getSql();
    const db = new SQL.Database();
    db.run('PRAGMA application_id=1196444487; PRAGMA user_version=10200;');
    db.run('CREATE TABLE gpkg_spatial_ref_sys (srs_name TEXT NOT NULL, srs_id INTEGER PRIMARY KEY, organization TEXT NOT NULL, organization_coordsys_id INTEGER NOT NULL, definition TEXT NOT NULL, description TEXT);');
    db.run('CREATE TABLE gpkg_contents (table_name TEXT PRIMARY KEY, data_type TEXT NOT NULL, identifier TEXT UNIQUE, description TEXT DEFAULT \'\', last_change DATETIME NOT NULL DEFAULT (strftime(\'%Y-%m-%dT%H:%M:%fZ\',\'now\')), min_x DOUBLE, min_y DOUBLE, max_x DOUBLE, max_y DOUBLE, srs_id INTEGER);');
    db.run('CREATE TABLE gpkg_geometry_columns (table_name TEXT NOT NULL, column_name TEXT NOT NULL, geometry_type_name TEXT NOT NULL, srs_id INTEGER NOT NULL, z TINYINT NOT NULL, m TINYINT NOT NULL, CONSTRAINT pk_geom_cols PRIMARY KEY (table_name, column_name));');
    const wkt4326 = 'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]';
    const wkt32639 = 'PROJCS["WGS 84 / UTM zone 39N",GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",0],PARAMETER["central_meridian",51],PARAMETER["scale_factor",0.9996],PARAMETER["false_easting",500000],PARAMETER["false_northing",0],UNIT["metre",1]]';
    db.run('INSERT INTO gpkg_spatial_ref_sys VALUES (?,?,?,?,?,?)', ['WGS 84', 4326, 'EPSG', 4326, wkt4326, '']);
    db.run('INSERT INTO gpkg_spatial_ref_sys VALUES (?,?,?,?,?,?)', ['WGS 84 / UTM zone 39N', 32639, 'EPSG', 32639, wkt32639, '']);
    db.run('INSERT INTO gpkg_spatial_ref_sys VALUES (?,?,?,?,?,?)', ['Undefined Cartesian', -1, 'NONE', -1, 'undefined', '']);
    const srsId = (opts && opts.crs === 'EPSG:4326') ? 4326 : 32639;
    const usedTables = new Set();
    layers.forEach((layer, li) => {
      let table = sanitizeCol(layer.name || ('layer_' + (li + 1)), li);
      if (usedTables.has(table)) { let n = 2; while (usedTables.has(table + '_' + n)) n++; table = table + '_' + n; }
      usedTables.add(table);
      const keys = [];
      layer.features.forEach(f => Object.keys(f.properties || {}).forEach(k => { if (!keys.includes(k)) keys.push(k); }));
      const cols = keys.map((k, i) => ({ src: k, name: sanitizeCol(k, i), type: layer.features.some(f => typeof (f.properties || {})[k] === 'number') ? 'REAL' : 'TEXT' }));
      const seen = new Set();
      cols.forEach(c => { if (seen.has(c.name)) c.name = c.name + '_' + (seen.size + 1); seen.add(c.name); });
      db.run('CREATE TABLE "' + table + '" (fid INTEGER PRIMARY KEY AUTOINCREMENT, geom BLOB' + cols.map(c => ', "' + c.name + '" ' + c.type).join('') + ');');
      const targetFeatures = layer.features.map(f => ({ type: 'Feature', properties: f.properties || {}, geometry: mapGeom(f.geometry, c => wgsToTarget(c, (opts && opts.crs) || 'EPSG:4326', opts)) }));
      const bbox = layerBBox(targetFeatures) || [0, 0, 0, 0, 0, 0];
      db.run('INSERT INTO gpkg_contents (table_name,data_type,identifier,description,min_x,min_y,max_x,max_y,srs_id) VALUES (?,?,?,?,?,?,?,?,?)', [table, 'features', table, layer.name || '', bbox[0], bbox[1], bbox[2], bbox[3], srsId]);
      db.run('INSERT INTO gpkg_geometry_columns VALUES (?,?,?,?,?,?)', [table, 'geom', 'GEOMETRY', srsId, 1, 0]);
      const sql = 'INSERT INTO "' + table + '" (geom' + cols.map(c => ', "' + c.name + '"').join('') + ') VALUES (?' + cols.map(() => ',?').join('') + ')';
      targetFeatures.forEach(f => {
        if (!f.geometry) return;
        const blob = geomToGpkgBlob(f.geometry, srsId);
        const vals = [blob].concat(cols.map(c => { const v = (f.properties || {})[c.src]; return v == null ? null : (c.type === 'REAL' ? Number(v) : String(v)); }));
        db.run(sql, vals);
      });
    });
    const out = db.export();
    db.close();
    return out;
  }

  /* ---------------- topology ---------------- */
  async function buildTopology(layer, tol) {
    tol = tol == null ? 2 : tol;
    const [terms, eqs] = await Promise.all([P0.getAll('terminals'), P0.getAll('equipment')]);
    const eqById = new Map(eqs.map(e => [e.id, e]));
    const candidates = [];
    terms.forEach(t => {
      const e = eqById.get(t.equipmentId);
      if (e) candidates.push({ id: t.id, name: t.name, type: t.type, lon: e.lon, lat: e.lat, z: e.z, source: 'terminal' });
    });
    layer.features.forEach((f, fi) => {
      if (f.geometry && f.geometry.type === 'Point') {
        const p = f.properties || {};
        const kind = String(p.kind || p.type || p.entity || '').toLowerCase();
        if (/terminal|manhole|box|cabinet|handhole|ترمینال|منهول/.test(kind)) {
          candidates.push({ id: 'F:' + fi, name: p.name || p.text || ('عارضه ' + fi), type: kind, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], z: f.geometry.coordinates[2] || 0, source: 'imported' });
        }
      }
    });
    const report = { tolerance: tol, candidates: candidates.length, lines: 0, snapped: 0, freeEnds: [], multiple: [], mismatches: [] };
    layer.features.forEach((f, fi) => {
      const g = f.geometry;
      if (!g || (g.type !== 'LineString' && g.type !== 'MultiLineString')) return;
      report.lines++;
      const lines = g.type === 'LineString' ? [g.coordinates] : g.coordinates;
      lines.forEach((coords, ci) => {
        if (!coords || coords.length < 2) return;
        [0, coords.length - 1].forEach(endIdx => {
          const c = coords[endIdx];
          const near = candidates.map(t => ({ t, d: distM(c, [t.lon, t.lat]) })).filter(x => x.d <= tol).sort((a, b) => a.d - b.d);
          if (!near.length) { report.freeEnds.push({ feature: fi, part: ci, end: endIdx ? 'to' : 'from', lon: c[0], lat: c[1], z: c[2] || 0 }); return; }
          if (near.length > 1) report.multiple.push({ feature: fi, part: ci, end: endIdx ? 'to' : 'from', count: near.length, nearest: near[0].t.name });
          const best = near[0].t;
          const lineType = String((f.properties || {}).type || (f.properties || {}).medium || '').toLowerCase();
          const termType = String(best.type || '').toLowerCase();
          if (lineType && termType && !lineType.includes(termType) && !termType.includes(lineType)) report.mismatches.push({ feature: fi, lineType, terminalType: termType, terminal: best.name });
          coords[endIdx] = [best.lon, best.lat, best.z || c[2] || 0];
          report.snapped++;
        });
      });
    });
    report.freeEndCount = report.freeEnds.length;
    report.multipleCount = report.multiple.length;
    report.mismatchCount = report.mismatches.length;
    layer.metadata = layer.metadata || {};
    layer.metadata.topology = report;
    return report;
  }

  /* ---------------- layer store / map / 3D ---------------- */
  const mapObj = () => (typeof map !== 'undefined' ? map : null);
  const safeId = s => String(s).replace(/[^a-zA-Z0-9_-]/g, '_');
  const srcId = l => 'imp-src-' + safeId(l.id);
  const lid = (l, k) => 'imp-' + k + '-' + safeId(l.id);
  const hasType = (l, types) => l.features.some(f => f.geometry && types.includes(f.geometry.type));
  const imp3d = new Map();
  let popup = null;

  function ensureMap(cb) {
    const m = mapObj();
    if (!m) return;
    if (m.isStyleLoaded()) { cb(); return; }
    let done = false;
    const run = () => { if (done) return; done = true; cb(); };
    try { m.once('load', run); } catch (_) {}
    setTimeout(() => { try { if (m.isStyleLoaded()) run(); } catch (_) {} }, 900);
  }
  function removeMapLayer(l) {
    const m = mapObj(); if (!m) return;
    ['fill', 'line', 'circle', 'extrude', 'label'].forEach(k => { const id = lid(l, k); try { if (m.getLayer(id)) m.removeLayer(id); } catch (_) {} });
    try { if (m.getSource(srcId(l))) m.removeSource(srcId(l)); } catch (_) {}
  }
  function addMapLayer(l) {
    const m = mapObj(); if (!m) return;
    ensureMap(() => {
      removeMapLayer(l);
      try { m.addSource(srcId(l), { type: 'geojson', data: fc(l.features) }); } catch (_) { return; }
      const color = (l.style && l.style.color) || '#2f8cff';
      const opacity = l.style && l.style.opacity != null ? l.style.opacity : 0.85;
      const vis = l.style && l.style.visible === false ? 'none' : 'visible';
      const zr = [l.style && l.style.minzoom != null ? l.style.minzoom : 0, l.style && l.style.maxzoom != null ? l.style.maxzoom : 22];
      if (hasType(l, ['Polygon', 'MultiPolygon'])) {
        m.addLayer({ id: lid(l, 'fill'), type: 'fill', source: srcId(l), filter: ['in', ['geometry-type'], ['literal', ['Polygon', 'MultiPolygon']]], paint: { 'fill-color': color, 'fill-opacity': opacity * 0.65, 'fill-outline-color': color }, layout: { visibility: vis } });
        if (l.style && l.style.extrude > 0) {
          m.addLayer({ id: lid(l, 'extrude'), type: 'fill-extrusion', source: srcId(l), filter: ['in', ['geometry-type'], ['literal', ['Polygon', 'MultiPolygon']]], paint: { 'fill-extrusion-color': color, 'fill-extrusion-height': l.style.extrude, 'fill-extrusion-opacity': opacity * 0.8 }, layout: { visibility: vis } });
        }
      }
      if (hasType(l, ['LineString', 'MultiLineString'])) {
        m.addLayer({ id: lid(l, 'line'), type: 'line', source: srcId(l), filter: ['in', ['geometry-type'], ['literal', ['LineString', 'MultiLineString']]], layout: { 'line-cap': 'round', 'line-join': 'round', visibility: vis }, paint: { 'line-color': color, 'line-width': 2.2, 'line-opacity': opacity } });
      }
      if (hasType(l, ['Point', 'MultiPoint'])) {
        m.addLayer({ id: lid(l, 'circle'), type: 'circle', source: srcId(l), filter: ['in', ['geometry-type'], ['literal', ['Point', 'MultiPoint']]], paint: { 'circle-color': color, 'circle-radius': 5, 'circle-opacity': opacity, 'circle-stroke-width': 1.5, 'circle-stroke-color': '#071018' }, layout: { visibility: vis } });
      }
      ['fill', 'line', 'circle', 'extrude'].forEach(k => { const id = lid(l, k); try { if (m.getLayer(id)) m.setLayerZoomRange(id, zr[0], zr[1]); } catch (_) {} });
    });
  }
  function refreshMapStyle(l) {
    const m = mapObj(); if (!m) return;
    const color = (l.style && l.style.color) || '#2f8cff';
    const opacity = l.style && l.style.opacity != null ? l.style.opacity : 0.85;
    const vis = l.style && l.style.visible === false ? 'none' : 'visible';
    ['fill', 'line', 'circle', 'extrude'].forEach(k => {
      const id = lid(l, k);
      try {
        if (!m.getLayer(id)) return;
        m.setLayoutProperty(id, 'visibility', vis);
        if (k === 'fill') { m.setPaintProperty(id, 'fill-color', color); m.setPaintProperty(id, 'fill-opacity', opacity * 0.65); m.setPaintProperty(id, 'fill-outline-color', color); }
        if (k === 'line') { m.setPaintProperty(id, 'line-color', color); m.setPaintProperty(id, 'line-opacity', opacity); }
        if (k === 'circle') { m.setPaintProperty(id, 'circle-color', color); m.setPaintProperty(id, 'circle-opacity', opacity); }
        if (k === 'extrude') { m.setPaintProperty(id, 'fill-extrusion-color', color); m.setPaintProperty(id, 'fill-extrusion-opacity', opacity * 0.8); m.setPaintProperty(id, 'fill-extrusion-height', (l.style && l.style.extrude) || 0); }
      } catch (_) {}
    });
  }
  function dispose3D(l) {
    const g = imp3d.get(l.id);
    if (!g) return;
    G.imp.remove(g);
    g.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) { if (Array.isArray(o.material)) o.material.forEach(m => m.dispose()); else o.material.dispose(); } });
    imp3d.delete(l.id);
  }
  function build3D(l) {
    if (typeof G === 'undefined' || !G.imp) return;
    dispose3D(l);
    const group = new THREE.Group();
    group.name = 'imp-' + l.id;
    const color = new THREE.Color((l.style && l.style.color) || '#2f8cff');
    const opacity = l.style && l.style.opacity != null ? l.style.opacity : 0.85;
    const extrude = (l.style && l.style.extrude) || 0;
    const mat = new THREE.MeshStandardMaterial({ color, transparent: opacity < 1, opacity: Math.max(0.15, opacity), side: THREE.DoubleSide, metalness: 0.05, roughness: 0.85 });
    const lineMat = new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity: Math.max(0.2, opacity) });
    const addPoint = c => {
      const [x, z] = ll2loc(c[0], c[1]);
      const m = new THREE.Mesh(new THREE.SphereGeometry(2.2, 10, 8), mat.clone());
      m.position.set(x, (c[2] || 0) + 2.2, z);
      group.add(m);
    };
    const addLine = coords => {
      if (!coords || coords.length < 2) return;
      const pts = coords.map(c => { const [x, z] = ll2loc(c[0], c[1]); return new THREE.Vector3(x, (c[2] || 0) + 0.5, z); });
      group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lineMat.clone()));
    };
    const addPoly = rings => {
      if (!rings || !rings.length) return;
      const shape = new THREE.Shape();
      rings[0].forEach((c, i) => { const [x, z] = ll2loc(c[0], c[1]); if (i === 0) shape.moveTo(x, -z); else shape.lineTo(x, -z); });
      rings.slice(1).forEach(r => {
        const hole = new THREE.Path();
        r.forEach((c, i) => { const [x, z] = ll2loc(c[0], c[1]); if (i === 0) hole.moveTo(x, -z); else hole.lineTo(x, -z); });
        shape.holes.push(hole);
      });
      const depth = extrude > 0 ? extrude : 0.08;
      const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, steps: 1 });
      geo.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(geo, mat.clone());
      mesh.position.y = 0.4;
      group.add(mesh);
    };
    l.features.forEach(f => {
      const g = f.geometry; if (!g) return;
      const walk = geom => {
        if (!geom) return;
        if (geom.type === 'Point') addPoint(geom.coordinates);
        else if (geom.type === 'MultiPoint') geom.coordinates.forEach(addPoint);
        else if (geom.type === 'LineString') addLine(geom.coordinates);
        else if (geom.type === 'MultiLineString') geom.coordinates.forEach(addLine);
        else if (geom.type === 'Polygon') addPoly(geom.coordinates);
        else if (geom.type === 'MultiPolygon') geom.coordinates.forEach(addPoly);
        else if (geom.type === 'GeometryCollection') geom.geometries.forEach(walk);
      };
      walk(g);
    });
    group.visible = !(l.style && l.style.visible === false);
    G.imp.add(group);
    imp3d.set(l.id, group);
  }
  function refresh3D(l) { build3D(l); }
  function zoomToLayer(l) {
    const m = mapObj(); if (!m) return;
    const b = layerBBox(l.features); if (!b) return;
    m.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 50, duration: 650, maxZoom: 19 });
  }
  async function saveLayer(l) { await P0.put('importedLayers', l); }
  async function loadLayers() {
    const rows = await P0.getAll('importedLayers');
    P1.layers = rows.sort((a, b) => (a.order || 0) - (b.order || 0));
    return P1.layers;
  }
  async function deleteLayer(l) {
    if (!confirm('لایهٔ «' + l.name + '» حذف شود؟')) return;
    try { await P0.del('importedLayers', l.id); } catch (_) {}
    P1.layers = P1.layers.filter(x => x.id !== l.id);
    for (const x of P1.layers) if (!x.sessionOnly) await P0.put('importedLayers', x);
    removeMapLayer(l); dispose3D(l);
    await P0.audit('delete', 'importedLayer', l.id, { name: l.name }, null);
    renderLayerManager();
    toast('لایه حذف شد.');
  }
  async function reorderLayer(l, dir) {
    const i = P1.layers.findIndex(x => x.id === l.id), j = i + dir;
    if (i < 0 || j < 0 || j >= P1.layers.length) return;
    const tmp = P1.layers[i]; P1.layers[i] = P1.layers[j]; P1.layers[j] = tmp;
    for (let k = 0; k < P1.layers.length; k++) { P1.layers[k].order = k; await P0.put('importedLayers', P1.layers[k]); }
    applyMapOrder();
    renderLayerManager();
  }
  function applyMapOrder() {
    const m = mapObj(); if (!m) return;
    P1.layers.forEach(l => ['fill', 'line', 'circle', 'extrude'].forEach(k => {
      const id = lid(l, k);
      try { if (m.getLayer(id)) m.moveLayer(id); } catch (_) {}
    }));
  }
  async function renameLayer(l) {
    const n = prompt('نام جدید لایه:', l.name);
    if (!n || !n.trim()) return;
    l.name = n.trim(); await saveLayer(l); renderLayerManager();
  }
  async function updateStyle(l, patch) {
    l.style = Object.assign({}, l.style || {}, patch);
    await saveLayer(l);
    refreshMapStyle(l); refresh3D(l); renderLayerManager();
  }

  function renderLayerManager() {
    const host = $i('impLayers');
    if (host) {
      host.innerHTML = P1.layers.length ? P1.layers.map(l => {
        const st = l.style || {};
        return '<div class="imp-row" data-id="' + esc(l.id) + '">' +
          '<input type="checkbox" data-act="vis" ' + (st.visible === false ? '' : 'checked') + ' title="نمایش">' +
          '<input type="color" data-act="color" value="' + esc(st.color || '#2f8cff') + '" title="رنگ">' +
          '<span class="imp-name" title="' + esc(l.name) + '">' + esc(l.name) + '</span>' +
          '<input type="range" data-act="op" min="0" max="1" step="0.05" value="' + (st.opacity == null ? 0.85 : st.opacity) + '" title="شفافیت">' +
          '<button class="imp-btn" data-act="zoom" title="تمرکز">⌖</button>' +
          '<button class="imp-btn" data-act="up" title="بالا">↑</button>' +
          '<button class="imp-btn" data-act="down" title="پایین">↓</button>' +
          '<button class="imp-btn" data-act="rename" title="تغییر نام">✎</button>' +
          '<button class="imp-btn" data-act="settings" title="تنظیمات لایه">⚙</button>' +
          '<button class="imp-btn" data-act="del" title="حذف">×</button>' +
          '</div>';
      }).join('') : '<div class="p0-muted">لایه‌ای وارد نشده است.</div>';
      host.querySelectorAll('[data-act]').forEach(el => {
        el.onchange = el.onclick = async ev => {
          const row = el.closest('.imp-row'); if (!row) return;
          const l = P1.layers.find(x => x.id === row.dataset.id); if (!l) return;
          const act = el.dataset.act;
          if (act === 'vis') await updateStyle(l, { visible: el.checked });
          else if (act === 'color') await updateStyle(l, { color: el.value });
          else if (act === 'op') await updateStyle(l, { opacity: Number(el.value) });
          else if (act === 'zoom') zoomToLayer(l);
          else if (act === 'up') await reorderLayer(l, -1);
          else if (act === 'down') await reorderLayer(l, 1);
          else if (act === 'rename') await renameLayer(l);
          else if (act === 'settings') openLayerSettings(l);
          else if (act === 'del') await deleteLayer(l);
        };
      });
    }
    if ($i('impCount')) $i('impCount').textContent = P1.layers.length ? fmt(P1.layers.length) + ' لایه' : '';
    const sel = $i('eoLayer');
    if (sel) {
      const selected = new Set([...sel.selectedOptions].map(o => o.value));
      sel.innerHTML = P1.layers.map(l => '<option value="' + esc(l.id) + '"' + (selected.has(l.id) ? ' selected' : '') + '>' + esc(l.name) + ' · ' + fmt(l.features.length) + ' عارضه</option>').join('');
    }
  }

  /* ---------------- import pipeline ---------------- */
  function extOf(name) { const m = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/); return m ? m[1] : ''; }
  async function parseFile(file, opts) {
    opts = opts || {};
    const ext = extOf(file.name);
    let format = opts.format && opts.format !== 'auto' ? opts.format : '';
    const buf = await file.arrayBuffer();
    if (!format) {
      if (ext === 'geojson' || ext === 'json') format = 'geojson';
      else if (ext === 'kml') format = 'kml';
      else if (ext === 'kmz') format = 'kmz';
      else if (ext === 'gpx') format = 'gpx';
      else if (ext === 'csv') format = 'csv';
      else if (ext === 'dxf') format = 'dxf';
      else if (ext === 'dwg') format = 'dwg';
      else if (ext === 'gpkg') format = 'gpkg';
      else if (ext === 'ifc') format = 'ifc';
      else if (ext === 'zip') {
        if (!window.FF) throw new Error('خوانندهٔ ZIP در دسترس نیست.');
        const files = FF.unzipSync(toU8(buf));
        const names = Object.keys(files);
        if (names.some(k => /\.shp$/i.test(k))) format = 'shapefile';
        else if (names.some(k => /\.kml$/i.test(k))) format = 'kmz';
        else if (names.some(k => /\.gpkg$/i.test(k))) format = 'gpkg';
        else throw new Error('محتوای ZIP شناسایی نشد (Shapefile/KML/GeoPackage).');
      } else throw new Error('پسوند فایل پشتیبانی نمی‌شود: ' + (ext || 'بدون پسوند'));
    }
    const name = opts.name || file.name.replace(/\.[^.]+$/, '') || 'دادهٔ واردشده';
    if (format === 'geojson') return parseGeoJSON(buf, name);
    if (format === 'kml') return parseKMLText(decodeTextSmart(buf), name);
    if (format === 'kmz') return parseKMZ(buf, name);
    if (format === 'gpx') return parseGPXText(decodeTextSmart(buf), name);
    if (format === 'csv') return parseCSVText(decodeTextSmart(buf), name);
    if (format === 'shapefile') return parseShapefile(buf, name);
    if (format === 'dxf') return parseCAD(buf, name, true);
    if (format === 'dwg') return parseCAD(buf, name, false);
    if (format === 'gpkg') return parseGPKG(buf, name);
    if (format === 'ifc') return parseIFCText(decodeTextSmart(buf), name);
    throw new Error('قالب پشتیبانی نمی‌شود: ' + format);
  }
  function applyColumnMapping(features, mapping) {
    const titles = {};
    mapping.forEach(m => { if (m.titleFa) titles[m.technicalName] = m.titleFa; });
    features.forEach(f => {
      const old = f.properties || {}, np = {};
      mapping.forEach(m => { if (old[m.source] !== undefined) np[m.technicalName] = old[m.source]; });
      Object.keys(old).forEach(k => { if (!mapping.some(m => m.source === k)) np[k] = old[k]; });
      f.properties = np;
    });
    return titles;
  }
  function prepareLayers(parsed, opts) {
    const out = [];
    parsed.layers.forEach(l => {
      const features = l.features.map(f => ({ type: 'Feature', properties: Object.assign({}, f.properties || {}), geometry: f.geometry }));
      const crs = opts.srcCrs && opts.srcCrs !== 'auto' ? opts.srcCrs : l.crs;
      const transformOpts = Object.assign({}, opts);
      if (l.metadata && l.metadata.cad) transformOpts.unit = 'm';
      const transformed = features.map(f => ({ type: 'Feature', properties: f.properties, geometry: mapGeom(f.geometry, c => sourceToWgs(c, crs, transformOpts)) }));
      let titles = {};
      if (opts.columnMapping && opts.columnMapping.length) titles = applyColumnMapping(transformed, opts.columnMapping);
      out.push({ name: l.name, features: transformed, crs: 'EPSG:4326', sourceCrs: crs, format: l.format, metadata: Object.assign({}, l.metadata || {}, { columnTitles: titles }), columnTitles: titles });
    });
    return out;
  }
  async function importParsed(parsed, opts) {
    opts = opts || {};
    const layers = prepareLayers(parsed, opts);
    const orderBase = P1.layers.length;
    for (let i = 0; i < layers.length; i++) {
      const l = layers[i];
      if (opts.topology) {
        try { await buildTopology(l, opts.tolerance); } catch (e) { console.warn('[P1] topology', e); }
      }
      const rec = {
        id: 'IMP:' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        name: layers.length > 1 ? (opts.name ? opts.name + ' — ' + l.name : l.name) : (opts.name || l.name),
        format: l.format, crs: 'EPSG:4326', sourceCrs: l.sourceCrs,
        features: l.features,
        style: { color: opts.color || '#2f8cff', opacity: opts.opacity == null ? 0.85 : opts.opacity, extrude: opts.extrude || 0, visible: true, minzoom: 0, maxzoom: 22 },
        order: orderBase + i, createdAt: Date.now(),
        metadata: Object.assign({}, l.metadata || {}, opts.importMeta || {}, {
          columnMappings: opts.columnMapping || [],
          topologyEnabled: !!opts.topology,
          tolerance: opts.tolerance == null ? 2 : opts.tolerance
        }), columnTitles: l.columnTitles || {},
        placement: opts.placement || null,
        sourceFileName: opts.sourceFileName || null,
        sourceLayerIndex: i,
        sessionOnly: opts.persist === false
      };
      if (opts.persist !== false) await saveLayer(rec);
      P1.layers.push(rec);
      addMapLayer(rec);
      if (opts.persist !== false) build3D(rec);
    }
    renderLayerManager();
    await P0.audit('import', 'importedLayer', layers.map(l => l.name).join(','), null, { count: layers.length, features: layers.reduce((s, l) => s + l.features.length, 0) });
    return layers;
  }
  async function exportLayers(layers, format, opts) {
    opts = opts || {};
    const base = opts.name || 'isfahan-spatial-export';
    if (format === 'geojson') return { blob: toBlob(JSON.stringify(fc(layers.flatMap(l => l.features)), null, 2), 'application/geo+json'), name: base + '.geojson' };
    if (format === 'kml') return { blob: toBlob(writeKML(layers, opts), 'application/vnd.google-earth.kml+xml;charset=utf-8'), name: base + '.kml' };
    if (format === 'csv') return { blob: toBlob(writeCSV(layers, opts), 'text/csv;charset=utf-8'), name: base + '.csv' };
    if (format === 'shapefile') return { blob: toBlob(await writeShapefile(layers, opts), 'application/zip'), name: base + '-shp.zip' };
    if (format === 'dxf') return { blob: toBlob(writeDXF(layers, opts), 'application/dxf;charset=utf-8'), name: base + '.dxf' };
    if (format === 'dwg') return { blob: toBlob(writeDWG(layers, opts), 'application/acad'), name: base + '.dwg' };
    if (format === 'gpkg') return { blob: toBlob(await writeGPKG(layers, opts), 'application/geopackage+sqlite3'), name: base + '.gpkg' };
    throw new Error('قالب خروجی پشتیبانی نمی‌شود: ' + format);
  }

  /* ---------------- column mapping UI ---------------- */
  function renderColumns(columns, existing, hostId) {
    const host = $i(hostId || 'ioColumns'); if (!host) return;
    if (!columns || !columns.length) { host.innerHTML = '<div class="p0-muted">ستونی برای نگاشت پیدا نشد.</div>'; return; }
    const map = new Map((existing || []).map(m => [m.source, m]));
    host.innerHTML = columns.map((k, i) => {
      const m = map.get(k) || { source: k, technicalName: k, titleFa: k, type: 'text', enum: '' };
      return '<div class="p0-row" data-col="' + esc(k) + '">' +
        '<span class="p0-muted" title="' + esc(k) + '">' + esc(k) + '</span>' +
        '<input data-f="tech" value="' + esc(m.technicalName) + '" placeholder="نام فنی">' +
        '<input data-f="title" value="' + esc(m.titleFa) + '" placeholder="عنوان فارسی">' +
        '<select data-f="type"><option value="text"' + (m.type === 'text' ? ' selected' : '') + '>متنی</option><option value="number"' + (m.type === 'number' ? ' selected' : '') + '>عددی</option><option value="date"' + (m.type === 'date' ? ' selected' : '') + '>تاریخ</option><option value="enum"' + (m.type === 'enum' ? ' selected' : '') + '>انتخابی</option></select>' +
        '<input data-f="enum" value="' + esc(Array.isArray(m.enum) ? m.enum.join('|') : (m.enum || '')) + '" placeholder="گزینه‌ها با |">' +
        '</div>';
    }).join('');
  }
  function readColumns(hostId) {
    const host = $i(hostId || 'ioColumns'); if (!host) return [];
    return [...host.querySelectorAll('[data-col]')].map(row => {
      const g = f => { const el = row.querySelector('[data-f="' + f + '"]'); return el ? el.value : ''; };
      return { source: row.dataset.col, technicalName: g('tech') || row.dataset.col, titleFa: g('title') || row.dataset.col, type: g('type') || 'text', enum: g('enum') ? g('enum').split('|').map(s => s.trim()).filter(Boolean) : null };
    });
  }
  async function renderMappingTemplates(selId, columns, hostId) {
    const sel = $i(selId || 'ioMappingTpl'); if (!sel) return;
    const rows = await P0.getAll('columnTemplates');
    sel.innerHTML = '<option value="">قالب نگاشت…</option>' + rows.map(t => '<option value="' + esc(t.id) + '">' + esc(t.nameFa) + '</option>').join('');
    sel.onchange = async () => {
      const t = rows.find(x => x.id === sel.value); if (!t) return;
      renderColumns(columns || (P1.pending && P1.pending.parsed.columns) || [], t.mappings, hostId || 'ioColumns');
      toast('قالب نگاشت بارگذاری شد.');
    };
  }
  async function saveMappingTemplate(hostId, selId, columns) {
    const mappings = readColumns(hostId || 'ioColumns'); if (!mappings.length) { toast('ستونی برای ذخیره وجود ندارد.'); return; }
    const name = prompt('نام قالب نگاشت:', 'نگاشت ' + new Date().toLocaleDateString('fa-IR'));
    if (!name) return;
    const t = { id: 'MAP:' + Date.now().toString(36), nameFa: name, sourceSchema: (P1.pending && P1.pending.fileName) || (P1.settingsLayer && P1.settingsLayer.sourceFileName) || 'custom', mappings, createdAt: Date.now() };
    await P0.put('columnTemplates', t);
    await renderMappingTemplates(selId || 'ioMappingTpl', columns, hostId || 'ioColumns');
    toast('قالب نگاشت ذخیره شد.');
  }

  /* ---------------- georeferencing / placement ---------------- */
  const IMPORT_TIPS_KEY = 'foolad-import-tips-seen';
  function crsName(c) { return CRS_LABEL[c] || c || '—'; }
  function hasLines(layers) { return (layers || []).some(l => (l.features || []).some(f => f.geometry && /LineString|Polygon/.test(f.geometry.type))); }
  function allFeatures(parsed) { return (parsed && parsed.layers || []).flatMap(l => l.features || []); }
  function allBBox(parsed) { return bboxOf(allFeatures(parsed)); }
  function fmtSize(n) { return fmt(Math.max(0, n), 1); }
  function deepCopy(o) { try { return JSON.parse(JSON.stringify(o)); } catch (_) { return o; } }

  function detectionFor(parsed) {
    const layers = parsed.layers || [];
    const formats = [...new Set(layers.map(l => l.format).filter(Boolean))];
    const crss = [...new Set(layers.map(l => l.crs || 'EPSG:4326'))];
    const primary = crss.length === 1 ? crss[0] : (crss[0] || 'EPSG:4326');
    const fmt = formats[0] || 'unknown';
    const local = crss.includes('LOCAL');
    const b = allBBox(parsed);
    const cad = layers.some(l => l.metadata && l.metadata.cad);
    const unit = cad ? 'm' : 'auto';
    const size = b ? { w: (b[2] - b[0]) * (UNIT[unit] || 1), h: (b[3] - b[1]) * (UNIT[unit] || 1) } : { w: 0, h: 0 };
    let banner = false, bannerText = '';
    if (!local) {
      if (fmt === 'shapefile') {
        const hasPrj = layers.every(l => l.metadata && l.metadata.hasPrj);
        if (!hasPrj) { banner = true; bannerText = 'Shapefile فایل .prj ندارد؛ محدودهٔ مختصات به‌صورت خودکار تفسیر شد.'; }
      } else if (fmt === 'dxf' || fmt === 'dwg' || fmt === 'csv') {
        if (primary !== 'EPSG:4326') { banner = true; bannerText = 'سیستم مختصات به‌صورت خودکار تشخیص داده شد.'; }
      }
    }
    return {
      mode: local ? 'place' : 'direct', crs: primary, crss, formats, format: fmt, unit,
      local, size, maxDim: Math.max(size.w, size.h), banner, bannerText,
      reason: local ? 'مختصات جغرافیایی قابل‌تشخیص ندارد.' : 'مختصات جغرافیایی تشخیص داده شد.'
    };
  }

  function detectSpatial(parsed) { return detectionFor(parsed); }

  function baseImportOpts(fileName, parsed, detection) {
    const defaults = {
      name: String(fileName || '').replace(/\.[^.]+$/, '') || 'دادهٔ واردشده',
      color: '#2f8cff', opacity: 0.85, extrude: 0,
      srcCrs: detection.mode === 'place' ? 'LOCAL' : 'auto',
      unit: detection.unit || 'auto',
      anchorX: 0, anchorY: 0, rot: 0, scale: 1, flipY: false,
      topology: hasLines(parsed.layers), tolerance: 2, persist: true,
      columnMapping: [], sourceFileName: fileName || null,
      importMeta: { autoDetectedCrs: detection.crs, autoImported: detection.mode === 'direct' }
    };
    return defaults;
  }

  function setStatus(html, cls) {
    const el = $i('ioStatusLine'); if (!el) return;
    el.className = 'io-status-line' + (cls ? ' ' + cls : '');
    el.innerHTML = html || 'آمادهٔ ورود';
  }
  function setBusy(on, text, pct) {
    const box = $i('ioBusy');
    if (box) box.classList.toggle('hidden', !on);
    if ($i('ioBusyText')) $i('ioBusyText').textContent = text || 'در حال خواندن فایل…';
    if ($i('ioProgressBar')) $i('ioProgressBar').style.width = Math.max(6, Math.min(100, pct || 8)) + '%';
    if (on) {
      ['ioEmpty', 'ioResult', 'ioError', 'ioBanner'].forEach(id => { if ($i(id)) $i(id).classList.add('hidden'); });
      if ($i('ioPlacement')) $i('ioPlacement').classList.add('hidden');
    }
  }
  function showTips(show) {
    const el = $i('ioTips'); if (!el) return;
    el.classList.toggle('hidden', !show);
  }
  function initializeTips() {
    let seen = false;
    try { seen = localStorage.getItem(IMPORT_TIPS_KEY) === '1'; } catch (_) {}
    showTips(!seen);
  }
  function dismissTips() {
    showTips(false);
    try { localStorage.setItem(IMPORT_TIPS_KEY, '1'); } catch (_) {}
  }

  function showError(file, err) {
    const ext = extOf(file && file.name);
    const msg = String(err && err.message || err || 'خطای ناشناخته');
    const dwg = ext === 'dwg' || /dwg/i.test(msg);
    let title = 'فایل خوانده نشد.', body = 'نوع فایل یا سالم‌بودن آن را بررسی کنید.', action = '';
    if (dwg) {
      title = 'فایل DWG در مرورگر باز نشد.';
      body = 'این نسخه DWG را مستقیماً باز نمی‌کند. فایل را در AutoCAD یا برنامهٔ مشابه به DXF تبدیل کنید و دوباره وارد کنید.';
      action = '<details class="io-dxf-help"><summary>چگونه DXF بسازم؟</summary><ol><li>فایل را در AutoCAD باز کنید.</li><li>Save As را بزنید و فرمت AutoCAD DXF (*.dxf) را انتخاب کنید.</li><li>فایل DXF را همین‌جا رها کنید.</li></ol></details>';
    } else if (ext === 'zip') {
      title = 'Shapefile کامل نیست.';
      body = 'فایل ZIP باید شامل .shp و .dbf باشد. اگر .prj هم همراه باشد، سیستم مختصات دقیق‌تر تشخیص داده می‌شود.';
    } else if (/gpkg|sqlite/i.test(msg)) {
      title = 'GeoPackage خوانده نشد.';
      body = 'فایل را در QGIS باز کنید و به‌صورت GeoPackage یا GeoJSON خروجی بگیرید.';
    }
    const box = $i('ioError'); if (!box) return;
    box.innerHTML = '<h4>' + esc(title) + '</h4><p>' + esc(body) + '</p>' + action +
      '<details class="io-dxf-help"><summary>جزئیات فنی</summary><div class="p0-muted" style="word-break:break-word">' + esc(msg) + '</div></details>' +
      '<div class="io-actions"><button class="pri" data-io="another">انتخاب فایل دیگر</button></div>';
    box.classList.remove('hidden');
    if ($i('ioEmpty')) $i('ioEmpty').classList.add('hidden');
    if ($i('ioResult')) $i('ioResult').classList.add('hidden');
    if ($i('ioBanner')) $i('ioBanner').classList.add('hidden');
    if ($i('ioPlacement')) $i('ioPlacement').classList.add('hidden');
    setStatus('ورود انجام نشد. یک راه‌حل پیشنهادی در کادر خطا آمده است.', 'bad');
  }

  function showBanner(detection, message) {
    const el = $i('ioBanner'); if (!el) return;
    if (!detection || (!detection.banner && !message)) { el.classList.add('hidden'); return; }
    const label = crsName(detection.crs);
    const extra = message || (detection.bannerText || 'سیستم مختصات به‌صورت خودکار تشخیص داده شد.');
    el.innerHTML = 'ⓘ <b>' + esc(extra) + '</b> <span>' + esc(label) + '</span> — ' +
      '<button data-io="crs-toggle">تغییر</button><button class="io-banner-x" data-io="banner-close" title="بستن">×</button>' +
      '<div id="ioCrsEdit" class="hidden" style="margin-top:6px">' +
      '<select id="ioCrsSel"><option value="EPSG:4326">WGS84 (EPSG:4326)</option><option value="EPSG:32639">UTM 39N (EPSG:32639)</option><option value="EPSG:3857">Web Mercator (EPSG:3857)</option></select>' +
      '<button class="pri" data-io="crs-apply">اعمال</button></div>';
    const sel = $i('ioCrsSel');
    if (sel && detection.crs) { sel.value = detection.crs; if (![...sel.options].some(o => o.value === detection.crs)) sel.value = 'EPSG:4326'; }
    el.classList.remove('hidden');
  }

  function renderResult(records, detection, opts) {
    records = records || [];
    const total = records.reduce((s, l) => s + l.features.length, 0);
    const types = new Set();
    records.forEach(l => l.features.forEach(f => f.geometry && types.add(f.geometry.type)));
    const first = records[0];
    const reposition = !!(detection && detection.reposition);
    const topo = records.map(l => l.metadata && l.metadata.topology).filter(Boolean);
    let html = '<h4>' + (reposition ? '✓ جای لایه به‌روزرسانی شد' : '✓ ورود کامل شد') + '</h4><div class="io-summary">' +
      (reposition ? 'جای <b>' + esc((first && first.name) || 'لایه') + '</b> روی نقشه ذخیره شد' : '<b>' + fmt(records.length) + '</b> لایه و <b>' + fmt(total) + '</b> عارضه وارد شد') +
      (types.size ? ' · ' + esc([...types].join('، ')) : '') +
      '<br>سیستم مختصات: <b>' + esc(detection && detection.placed ? 'جای‌گذاری‌شده · WGS84' : crsName(detection && detection.crs)) + '</b>' +
      '</div><div class="io-actions">' +
      '<button data-io="zoom">نمایش روی نقشه</button>' +
      '<button data-io="settings">تنظیمات لایه</button>' +
      '<button data-io="another">' + (reposition ? 'بستن' : 'فایل دیگر') + '</button>' +
      '<button data-io="undo">واگرد</button></div>' +
      '<div class="io-chip">' + (reposition ? 'جای‌گذاری مجدد از تنظیمات لایه' : 'مرحله ۱ از ۱ · بدون جادوگر') + '</div>';
    if (topo.length) {
      html += '<details class="adv" style="margin-top:8px"><summary>گزارش اتصال توپولوژی</summary>' +
        topo.map(t => '<div class="p0-muted">اتصال: ' + fmt(t.snapped) + ' · سر آزاد: ' + fmt(t.freeEndCount) + ' · چند گزینه: ' + fmt(t.multipleCount) + '</div>').join('') + '</details>';
    }
    const box = $i('ioResult'); if (box) { box.innerHTML = html; box.classList.remove('hidden'); }
    if ($i('ioEmpty')) $i('ioEmpty').classList.add('hidden');
    if ($i('ioError')) $i('ioError').classList.add('hidden');
    if ($i('ioPlacement')) $i('ioPlacement').classList.add('hidden');
    if ($i('ioOther')) $i('ioOther').classList.add('hidden');
    if ($i('ioReport')) $i('ioReport').classList.add('hidden');
    showBanner(detection);
    setStatus('ورود کامل شد · ' + fmt(records.length) + ' لایه روی نقشه است. تنظیمات لایه هر زمان قابل تغییر است.', 'ok');
    updateHistoryButtons();
  }

  function renderImportIdle() {
    if (P1.placement && P1.placement.active) return;
    const hasResult = !!(P1.lastImport && P1.lastImport.records && P1.lastImport.records.length);
    if ($i('ioEmpty')) $i('ioEmpty').classList.toggle('hidden', hasResult);
    if ($i('ioResult')) $i('ioResult').classList.toggle('hidden', !hasResult);
    if ($i('ioError')) $i('ioError').classList.add('hidden');
    if ($i('ioPlacement')) $i('ioPlacement').classList.add('hidden');
    if ($i('ioBusy')) $i('ioBusy').classList.add('hidden');
    const banner = $i('ioBanner');
    if (banner) {
      if (hasResult && P1.lastImport && P1.lastImport.detection && P1.lastImport.detection.banner) {
        showBanner(P1.lastImport.detection);
      } else if (!hasResult && P1.cancelledPlacement && P1.pending && P1.pending.detection && P1.pending.detection.mode === 'place') {
        banner.innerHTML = 'ⓘ <b>جای‌گذاری ناتمام است.</b> فایل حفظ شده است؛ می‌توانید جای آن را انتخاب کنید.' +
          '<div style="margin-top:6px"><button class="pri" data-io="resume-place">ادامهٔ جای‌گذاری</button><button data-io="another">فایل دیگر</button></div>';
        banner.classList.remove('hidden');
      } else if (!banner.dataset.keep) banner.classList.add('hidden');
    }
    if (!hasResult) setStatus('آمادهٔ ورود · فایل را رها کنید');
    else setStatus('آمادهٔ ورود فایل بعدی');
    updateHistoryButtons();
  }

  function hideEmptyPanels() {
    ['ioEmpty', 'ioResult', 'ioError', 'ioBanner'].forEach(id => { if ($i(id)) $i(id).classList.add('hidden'); });
  }

  function resetImport() {
    if (P1.placement && P1.placement.active) cancelPlacement();
    P1.pending = null;
    P1.lastImport = null;
    P1.cancelledPlacement = false;
    if ($i('ioFile')) $i('ioFile').value = '';
    if ($i('ioBanner')) { $i('ioBanner').classList.add('hidden'); $i('ioBanner').dataset.keep = ''; }
    if ($i('ioResult')) $i('ioResult').classList.add('hidden');
    if ($i('ioError')) $i('ioError').classList.add('hidden');
    if ($i('ioBusy')) $i('ioBusy').classList.add('hidden');
    if ($i('ioPlacement')) $i('ioPlacement').classList.add('hidden');
    if ($i('ioEmpty')) $i('ioEmpty').classList.remove('hidden');
    if ($i('ioReport')) $i('ioReport').classList.add('hidden');
    setStatus('آمادهٔ ورود · فایل را رها کنید');
    updateHistoryButtons();
  }

  function placementSize() {
    const p = P1.placement; if (!p) return { w: 0, h: 0 };
    const b = p.srcBBox || { 0: 0, 1: 0, 2: 0, 3: 0 };
    const f = UNIT[p.opts.unit] || 1;
    const s = p.opts.scale || 1;
    return { w: Math.abs((b[2] - b[0]) * f * s), h: Math.abs((b[3] - b[1]) * f * s) };
  }
  function updatePlacementSize() {
    const sz = placementSize();
    const el = $i('ioPlaceSize');
    if (el) el.innerHTML = 'اندازهٔ فایل: <b>' + fmtSize(sz.w) + ' × ' + fmtSize(sz.h) + ' متر</b>';
    const warn = $i('ioPlaceWarn'); if (!warn) return;
    const max = Math.max(sz.w, sz.h);
    if (max > 800) {
      warn.innerHTML = '⚠ اندازهٔ فایل بزرگ‌تر از حد معمول است. اگر فایل با میلی‌متر رسم شده، یک‌بار اصلاح کنید.<br><button data-io="fix-size">اصلاح یک‌کلیکی اندازه</button>';
      warn.classList.remove('hidden');
    } else if (max > 0 && max < 0.5) {
      warn.innerHTML = '⚠ اندازهٔ فایل بسیار کوچک است. اگر واحد فایل سانتی‌متر یا میلی‌متر است، یک‌بار اصلاح کنید.<br><button data-io="fix-size">اصلاح یک‌کلیکی اندازه</button>';
      warn.classList.remove('hidden');
    } else { warn.innerHTML = ''; warn.classList.add('hidden'); }
  }
  function fixPlacementSize() {
    const p = P1.placement; if (!p) return;
    const sz = placementSize(), max = Math.max(sz.w, sz.h);
    if (max > 800) p.opts.scale = (p.opts.scale || 1) * 0.001;
    else if (max > 0 && max < 0.5) p.opts.scale = (p.opts.scale || 1) * 1000;
    p.opts.scale = clamp(p.opts.scale, 0.000001, 1000000);
    syncPlacementInputs(); updatePlacementPreview();
    toast('اندازهٔ فایل اصلاح شد. اگر درست نیست، از تنظیم دقیق استفاده کنید.');
  }
  function syncPlacementInputs(force) {
    const p = P1.placement; if (!p) return;
    const set = (id, val) => { const el = $i(id); if (el && (force || document.activeElement !== el)) el.value = val; };
    set('plUnit', p.opts.unit || 'auto');
    set('plAnchorX', Number(p.opts.anchorX || 0).toFixed(3));
    set('plAnchorY', Number(p.opts.anchorY || 0).toFixed(3));
    set('plRot', Number(p.opts.rot || 0).toFixed(3));
    set('plScale', Number(p.opts.scale || 1).toFixed(6));
    const fl = $i('plFlipY'); if (fl) fl.checked = !!p.opts.flipY;
  }
  function setGeoInfo() {
    const a = P1.geoA, b = P1.geoB;
    const el = $i('plGeoInfo'); if (!el) return;
    el.innerHTML = 'A: ' + (a ? fmt(a.E, 1) + ' / ' + fmt(a.N, 1) : '—') + ' · B: ' + (b ? fmt(b.E, 1) + ' / ' + fmt(b.N, 1) : '—');
  }
  function fitTwoPoint() {
    const p = P1.placement; if (!p) return;
    const a = P1.geoA, b = P1.geoB;
    const ax = Number($i('plLocalAx') && $i('plLocalAx').value), ay = Number($i('plLocalAy') && $i('plLocalAy').value);
    const bx = Number($i('plLocalBx') && $i('plLocalBx').value), by = Number($i('plLocalBy') && $i('plLocalBy').value);
    if (!a || !b || [ax, ay, bx, by].some(v => !isFinite(v))) { toast('ابتدا دو نقطهٔ نقشه و دو مختصات محلی را کامل کنید.'); return; }
    const dx = bx - ax, dy = by - ay, dE = b.E - a.E, dN = b.N - a.N;
    const l1 = Math.hypot(dx, dy), l2 = Math.hypot(dE, dN);
    if (!l1 || !l2) { toast('فاصلهٔ نقاط صفر است.'); return; }
    const scale = l2 / l1;
    const rot = (Math.atan2(dN, dE) - Math.atan2(dy, dx)) * 180 / Math.PI;
    const r = rot * Math.PI / 180;
    p.opts.scale = scale;
    p.opts.rot = rot;
    p.opts.anchorX = a.E - scale * (ax * Math.cos(r) - ay * Math.sin(r));
    p.opts.anchorY = a.N - scale * (ax * Math.sin(r) + ay * Math.cos(r));
    p.opts.unit = 'm';
    syncPlacementInputs(true); updatePlacementPreview();
    setGeoInfo();
    if ($i('plRms')) $i('plRms').textContent = 'RMS: ۰٫۰۰ متر (برازش دو نقطه‌ای)';
    toast('برازش دو نقطه‌ای اعمال شد.');
  }

  /* ---------------- placement overlay ---------------- */
  function createPlacementOverlay() {
    if (P1.placeOverlay) return P1.placeOverlay;
    const host = $i('map2d'); if (!host) return null;
    const o = document.createElement('div');
    o.id = 'placeOverlay'; o.className = 'hidden'; o.tabIndex = 0;
    o.setAttribute('role', 'application'); o.setAttribute('aria-label', 'جای‌گذاری فایل روی نقشه');
    o.innerHTML = '<svg aria-hidden="true"><polygon class="place-poly" points=""></polygon><circle class="place-dot" r="3" cx="-10" cy="-10"></circle></svg>' +
      '<div class="place-hint-bubble hidden"></div>' +
      '<div class="place-center-ghost" style="left:-20px;top:-20px"></div>' +
      '<div class="place-handle nw" data-h="nw" title="تغییر اندازه"></div>' +
      '<div class="place-handle ne" data-h="ne" title="تغییر اندازه"></div>' +
      '<div class="place-handle sw" data-h="sw" title="تغییر اندازه"></div>' +
      '<div class="place-handle se" data-h="se" title="تغییر اندازه"></div>' +
      '<div class="place-handle rot" data-h="rot" title="چرخش"></div>';
    host.appendChild(o);
    P1.placeOverlay = o;
    o.addEventListener('pointerdown', onPlacementPointerDown);
    o.addEventListener('pointermove', onPlacementPointerMove);
    o.addEventListener('pointerup', onPlacementPointerUp);
    o.addEventListener('pointercancel', onPlacementPointerUp);
    o.addEventListener('wheel', onPlacementWheel, { passive: false });
    o.addEventListener('contextmenu', e => { if (P1.placement && P1.placement.active) e.preventDefault(); });
    return o;
  }

  function clientToMap(e) {
    const m = mapObj(); const o = P1.placeOverlay;
    if (!m || !o) return null;
    const r = o.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const ll = m.unproject([x, y]);
    const p = fwd(ll.lng, ll.lat);
    return { x, y, lon: ll.lng, lat: ll.lat, E: p[0], N: p[1] };
  }

  function placeAt(pt) {
    const p = P1.placement; if (!p || !pt) return;
    const b = p.srcBBox || { 0: 0, 1: 0, 2: 0, 3: 0 };
    const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
    const s = p.opts.scale || 1, r = (p.opts.rot || 0) * Math.PI / 180;
    p.opts.anchorX = pt.E - s * (cx * Math.cos(r) - cy * Math.sin(r));
    p.opts.anchorY = pt.N - s * (cx * Math.sin(r) + cy * Math.cos(r));
    p.dropped = true;
    p.preview.style.opacity = 0.6;
    const ov = P1.placeOverlay;
    if (ov) { ov.classList.add('ready'); ov.focus({ preventScroll: true }); }
    if ($i('ioPlaceConfirm')) $i('ioPlaceConfirm').disabled = false;
    if ($i('ioPlaceStep')) $i('ioPlaceStep').textContent = 'مرحله ۲ از ۲';
    setStatus('مرحله ۲ از ۲: جای فایل را تنظیم کنید؛ سپس تأیید بزنید.', 'ok');
    const hint = ov && ov.querySelector('.place-hint-bubble');
    if (hint) { hint.textContent = 'بکشید تا جابه‌جا شود · دسته‌ها: اندازه و چرخش'; hint.classList.remove('hidden'); }
    updatePlacementPreview();
  }

  function placementCenterScreen() {
    const p = P1.placement, m = mapObj();
    if (!p || !m) return null;
    const b = p.srcBBox || { 0: 0, 1: 0, 2: 0, 3: 0 };
    const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
    const w = sourceToWgs([cx, cy], 'LOCAL', p.opts);
    return m.project(w);
  }

  function onPlacementPointerDown(e) {
    const p = P1.placement; if (!p || !p.active) return;
    const pt = clientToMap(e); if (!pt) return;
    if (p.pick) {
      const rec = { lon: pt.lon, lat: pt.lat, E: pt.E, N: pt.N };
      const which = p.pick;
      if (which === 'A') P1.geoA = rec; else P1.geoB = rec;
      p.pick = null; setGeoInfo(); toast('نقطهٔ ' + which + ' ثبت شد.');
      e.preventDefault(); return;
    }
    p.pointers = p.pointers || new Map();
    p.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { P1.placeOverlay.setPointerCapture(e.pointerId); } catch (_) {}
    if (p.pointers.size === 1) {
      const handle = e.target && e.target.closest ? e.target.closest('.place-handle') : null;
      if (!p.dropped) {
        placeAt(pt);
        p.drag = { kind: 'move', startE: pt.E, startN: pt.N, startX: p.opts.anchorX, startY: p.opts.anchorY };
      } else if (handle && handle.dataset.h) {
        if (handle.dataset.h === 'rot') {
          const c = placementCenterScreen();
          p.drag = { kind: 'rot', startRot: p.opts.rot || 0, startAngle: Math.atan2(pt.y - c.y, pt.x - c.x), center: c };
        } else {
          const c = placementCenterScreen();
          const d = Math.hypot(pt.x - c.x, pt.y - c.y);
          p.drag = { kind: 'scale', startScale: p.opts.scale || 1, startDist: Math.max(8, d), center: c };
        }
      } else {
        p.drag = { kind: 'move', startE: pt.E, startN: pt.N, startX: p.opts.anchorX, startY: p.opts.anchorY };
      }
    } else if (p.pointers.size === 2) {
      const arr = [...p.pointers.values()];
      const dx = arr[1].x - arr[0].x, dy = arr[1].y - arr[0].y;
      const c = placementCenterScreen();
      p.drag = {
        kind: 'gesture', startDist: Math.max(8, Math.hypot(dx, dy)), startAngle: Math.atan2(dy, dx),
        startScale: p.opts.scale || 1, startRot: p.opts.rot || 0, startX: p.opts.anchorX, startY: p.opts.anchorY,
        startMid: { x: (arr[0].x + arr[1].x) / 2, y: (arr[0].y + arr[1].y) / 2 }, center: c
      };
    }
    e.preventDefault();
  }

  function onPlacementPointerMove(e) {
    const p = P1.placement; if (!p || !p.active) return;
    const pt = clientToMap(e); if (!pt) return;
    const hint = P1.placeOverlay && P1.placeOverlay.querySelector('.place-hint-bubble');
    if (hint) { hint.style.left = pt.x + 'px'; hint.style.top = pt.y + 'px'; }
    if (p.pointers) p.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!p.dropped) {
      const b = p.srcBBox || { 0: 0, 1: 0, 2: 0, 3: 0 };
      const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
      const s = p.opts.scale || 1, r = (p.opts.rot || 0) * Math.PI / 180;
      p.opts.anchorX = pt.E - s * (cx * Math.cos(r) - cy * Math.sin(r));
      p.opts.anchorY = pt.N - s * (cx * Math.sin(r) + cy * Math.cos(r));
      if ($i('ioPlaceConfirm')) $i('ioPlaceConfirm').disabled = true;
      if ($i('ioPlaceStep')) $i('ioPlaceStep').textContent = 'مرحله ۱ از ۲';
      if (hint) { hint.textContent = 'برای قرار دادن کلیک کنید'; hint.classList.remove('hidden'); }
      updatePlacementPreview();
      e.preventDefault(); return;
    }
    if (!p.drag) return;
    const d = p.drag;
    if (d.kind === 'move') {
      p.opts.anchorX = d.startX + (pt.E - d.startE);
      p.opts.anchorY = d.startY + (pt.N - d.startN);
    } else if (d.kind === 'rot') {
      const c = d.center || placementCenterScreen();
      const a = Math.atan2(pt.y - c.y, pt.x - c.x);
      p.opts.rot = d.startRot + (a - d.startAngle) * 180 / Math.PI;
    } else if (d.kind === 'scale') {
      const c = d.center || placementCenterScreen();
      const dist = Math.max(4, Math.hypot(pt.x - c.x, pt.y - c.y));
      p.opts.scale = clamp(d.startScale * (dist / d.startDist), 0.000001, 1000000);
    } else if (d.kind === 'gesture' && p.pointers.size >= 2) {
      const arr = [...p.pointers.values()].slice(0, 2);
      const dx = arr[1].x - arr[0].x, dy = arr[1].y - arr[0].y;
      const dist = Math.max(4, Math.hypot(dx, dy));
      const ang = Math.atan2(dy, dx);
      p.opts.scale = clamp(d.startScale * (dist / d.startDist), 0.000001, 1000000);
      p.opts.rot = d.startRot + (ang - d.startAngle) * 180 / Math.PI;
      const mid = { x: (arr[0].x + arr[1].x) / 2, y: (arr[0].y + arr[1].y) / 2 };
      const mm = mapObj();
      if (mm) {
        const ll = mm.unproject([mid.x, mid.y]); const q = fwd(ll.lng, ll.lat);
        const ll0 = mm.unproject([d.startMid.x, d.startMid.y]); const q0 = fwd(ll0.lng, ll0.lat);
        p.opts.anchorX = d.startX + (q[0] - q0[0]);
        p.opts.anchorY = d.startY + (q[1] - q0[1]);
      }
    }
    syncPlacementInputs(); updatePlacementSize(); schedulePlacementPreview();
    e.preventDefault();
  }
  function schedulePlacementPreview() {
    if (P1.placeRaf) return;
    P1.placeRaf = (window.requestAnimationFrame || (cb => setTimeout(cb, 16)))(() => {
      P1.placeRaf = 0;
      if (P1.placement && P1.placement.active) updatePlacementPreview();
    });
  }
  function onPlacementPointerUp(e) {
    const p = P1.placement; if (!p) return;
    if (p.pointers) p.pointers.delete(e.pointerId);
    if (!p.pointers || p.pointers.size === 0) p.drag = null;
  }
  function onPlacementWheel(e) {
    const p = P1.placement, m = mapObj();
    if (!p || !p.active || !m) return;
    e.preventDefault();
    const dir = e.deltaY > 0 ? -1 : 1;
    try { m.zoomTo(clamp(m.getZoom() + dir * 0.25, m.getMinZoom(), m.getMaxZoom()), { duration: 0 }); } catch (_) {}
    setTimeout(() => { if (P1.placement && P1.placement.active) updatePlacementPreview(); }, 30);
  }

  function updatePlacementPreview() {
    const p = P1.placement; if (!p) return;
    const prepared = prepareLayers(p.parsed, p.opts);
    const features = prepared.flatMap(l => l.features);
    p.preview.features = features;
    const m = mapObj();
    if (m) {
      const src = m.getSource(srcId(p.preview));
      if (src && src.setData) { try { src.setData(fc(features)); } catch (_) {} }
      else {
        addMapLayer(p.preview);
        setTimeout(() => {
          const s = m.getSource(srcId(p.preview));
          if (s && s.setData) { try { s.setData(fc(features)); } catch (_) {} }
        }, 120);
      }
    }
    updatePlacementHandles();
    updatePlacementSize();
  }

  function placementCorners() {
    const p = P1.placement, m = mapObj();
    if (!p || !m) return null;
    const b = p.srcBBox; if (!b) return null;
    const pts = [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]];
    return pts.map(c => { const w = sourceToWgs(c, 'LOCAL', p.opts); return m.project(w); });
  }
  function updatePlacementHandles() {
    const p = P1.placement, o = P1.placeOverlay;
    if (!p || !o) return;
    const pts = placementCorners(); if (!pts) return;
    const poly = o.querySelector('.place-poly');
    if (poly) poly.setAttribute('points', pts.map(q => q.x.toFixed(1) + ',' + q.y.toFixed(1)).join(' '));
    const dot = o.querySelector('.place-dot');
    const c = placementCenterScreen();
    if (dot && c) { dot.setAttribute('cx', c.x.toFixed(1)); dot.setAttribute('cy', c.y.toFixed(1)); }
    const ghost = o.querySelector('.place-center-ghost');
    if (ghost && c) { ghost.style.left = c.x + 'px'; ghost.style.top = c.y + 'px'; }
    const mapH = { nw: pts[0], ne: pts[1], se: pts[2], sw: pts[3] };
    Object.keys(mapH).forEach(k => {
      const el = o.querySelector('.place-handle.' + k);
      if (el) { el.style.left = mapH[k].x + 'px'; el.style.top = mapH[k].y + 'px'; el.style.display = p.dropped ? 'block' : 'none'; }
    });
    const rot = o.querySelector('.place-handle.rot');
    if (rot && c) {
      const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      let nx = mid.x - c.x, ny = mid.y - c.y;
      const n = Math.hypot(nx, ny) || 1; nx /= n; ny /= n;
      rot.style.left = (mid.x + nx * 28) + 'px';
      rot.style.top = (mid.y + ny * 28) + 'px';
      rot.style.display = p.dropped ? 'flex' : 'none';
    }
    o.classList.toggle('ready', !!p.dropped);
  }

  function startPlacement(parsed, detection, options) {
    options = options || {};
    const m = mapObj();
    if (!m) { toast('نقشه هنوز آماده نیست؛ چند لحظه بعد دوباره تلاش کنید.'); return; }
    if (typeof setMode === 'function') { try { if (typeof mode !== 'undefined' && mode === '3d') setMode('2d'); } catch (_) {} }
    const begin = () => {
      if (P1.placement && P1.placement.active) cancelPlacement(true);
      if (options.mode === 'existing' && options.target) {
        const l = options.target;
        const b = layerBBox(l.features); if (!b) { toast('محدودهٔ لایه پیدا نشد.'); return; }
        const cLon = (b[0] + b[2]) / 2, cLat = (b[1] + b[3]) / 2;
        const origin = fwd(cLon, cLat);
        const localFeatures = l.features.map(f => ({ type: 'Feature', properties: Object.assign({}, f.properties || {}), geometry: mapGeom(f.geometry, c => { const q = fwd(c[0], c[1]); return [q[0] - origin[0], q[1] - origin[1], c[2] || 0]; }) }));
        parsed = { layers: [{ name: l.name, features: localFeatures, crs: 'LOCAL', format: 'existing', metadata: { cad: true } }], columns: collectColumns(localFeatures), warnings: [] };
        detection = { mode: 'place', crs: 'LOCAL', format: 'existing', unit: 'm', local: true, size: { w: b[2] - b[0], h: b[3] - b[1] }, maxDim: Math.max(b[2] - b[0], b[3] - b[1]), banner: false };
        options = Object.assign({}, options, { mode: 'existing', target: l });
        options.opts = Object.assign({}, baseImportOpts(l.name, parsed, detection), { srcCrs: 'LOCAL', unit: 'm', anchorX: origin[0], anchorY: origin[1], rot: 0, scale: 1, flipY: false, color: (l.style && l.style.color) || '#2f8cff', opacity: l.style && l.style.opacity != null ? l.style.opacity : 0.85, name: l.name });
      }
      const b = allBBox(parsed);
      if (!b) { toast('هندسهٔ قابل‌جای‌گذاری پیدا نشد.'); return; }
      let c = m.getCenter();
      if (window.innerWidth <= 900) {
        const host = $i('map2d');
        if (host) {
          const r = host.getBoundingClientRect();
          if (r.width > 20 && r.height > 20) c = m.unproject([r.width / 2, r.height * 0.28]);
        }
      }
      const centerUtm = fwd(c.lng, c.lat);
      const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
      const opts = options.opts || Object.assign({}, baseImportOpts(options.fileName || (P1.pending && P1.pending.fileName), parsed, detection), {
        srcCrs: 'LOCAL', unit: detection.unit || 'auto',
        anchorX: centerUtm[0] - cx, anchorY: centerUtm[1] - cy, rot: 0, scale: 1, flipY: false
      });
      const p = {
        active: true, parsed, detection, opts, mode: options.mode || 'new', targetId: options.target ? options.target.id : null,
        dropped: false, drag: null, pointers: new Map(), pick: null,
        srcBBox: b, fileName: options.fileName || (P1.pending && P1.pending.fileName) || '',
        preview: null
      };
      p.preview = { id: 'PLACE-PENDING', name: opts.name || 'پیش‌نمایش', features: [], style: { color: opts.color || '#2f8cff', opacity: 0.55, extrude: 0, visible: true, minzoom: 0, maxzoom: 22 } };
      P1.placement = p;
      P1.geoA = null; P1.geoB = null;
      addMapLayer(p.preview);
      const ov = createPlacementOverlay();
      if (ov) { ov.classList.remove('hidden'); ov.style.display = 'block'; ov.classList.remove('ready'); }
      ['ioEmpty', 'ioResult', 'ioError', 'ioBanner', 'ioBusy', 'ioOther'].forEach(id => { if ($i(id)) $i(id).classList.add('hidden'); });
      if ($i('ioPlacement')) $i('ioPlacement').classList.remove('hidden');
      if ($i('ioPlaceConfirm')) $i('ioPlaceConfirm').disabled = true;
      if ($i('ioPlaceStep')) $i('ioPlaceStep').textContent = 'مرحله ۱ از ۲';
      if ($i('ioPlaceTitle')) $i('ioPlaceTitle').textContent = options.mode === 'existing' ? 'جای لایه را روی نقشه تنظیم کنید' : 'این فایل مختصات جغرافیایی ندارد. آن را روی نقشه بگذارید';
      setStatus('مرحله ۱ از ۲: جای فایل را روی نقشه انتخاب کنید.', '');
      if ($i('plRms')) $i('plRms').textContent = 'RMS: —';
      if ($i('plGeoInfo')) $i('plGeoInfo').textContent = 'برای برازش، دو نقطه از نقشه و دو مختصات محلی متناظر وارد کنید.';
      syncPlacementInputs(true);
      updatePlacementPreview();
      setTimeout(() => { try { m.resize(); } catch (_) {} updatePlacementPreview(); }, 90);
      const hint = ov && ov.querySelector('.place-hint-bubble');
      if (hint) { hint.textContent = 'برای قرار دادن کلیک کنید'; hint.classList.remove('hidden'); }
    };
    ensureMap(begin);
  }

  function removePlacementPreview() {
    if (P1.placeRaf) {
      const cancel = window.cancelAnimationFrame || window.clearTimeout;
      try { cancel(P1.placeRaf); } catch (_) {}
      P1.placeRaf = 0;
    }
    const p = P1.placement;
    if (p && p.preview) removeMapLayer(p.preview);
    if (P1.placeOverlay) { P1.placeOverlay.classList.add('hidden'); P1.placeOverlay.style.display = 'none'; }
  }

  function closePlacementUI() {
    removePlacementPreview();
    P1.placement = null;
    if ($i('ioPlacement')) $i('ioPlacement').classList.add('hidden');
    if ($i('ioPlaceConfirm')) $i('ioPlaceConfirm').disabled = true;
  }

  async function confirmPlacement() {
    const p = P1.placement;
    if (!p || !p.dropped) { toast('ابتدا روی نقشه کلیک کنید تا جای فایل مشخص شود.'); return; }
    const opts = Object.assign({}, p.opts, {
      srcCrs: 'LOCAL', sourceFileName: p.fileName,
      placement: { unit: p.opts.unit, anchorX: p.opts.anchorX, anchorY: p.opts.anchorY, rot: p.opts.rot, scale: p.opts.scale, flipY: !!p.opts.flipY, mode: p.mode },
      importMeta: { autoDetectedCrs: 'LOCAL', autoImported: false, placed: true }
    });
    if (p.mode === 'existing') {
      const l = P1.layers.find(x => x.id === p.targetId);
      if (!l) { closePlacementUI(); toast('لایه پیدا نشد.'); return; }
      const prepared = prepareLayers(p.parsed, opts);
      const features = prepared.flatMap(x => x.features);
      const before = deepCopy(l.features);
      l.features = features;
      l.placement = opts.placement;
      l.metadata = Object.assign({}, l.metadata || {}, { placedAt: Date.now() });
      await saveLayer(l);
      removeMapLayer(l); addMapLayer(l); build3D(l);
      pushHistory({ type: 'placement', id: l.id, before, after: deepCopy(features) });
      closePlacementUI();
      renderLayerManager();
      toast('جای لایه ذخیره شد.');
      const resultDetection = { crs: 'EPSG:4326', placed: true, reposition: true, banner: false };
      P1.lastImport = { records: [l], parsed: p.parsed, detection: resultDetection, opts };
      renderResult([l], resultDetection, opts);
      setStatus('جای لایه به‌روزرسانی شد. تنظیمات دیگر از «تنظیمات لایه» در دسترس است.', 'ok');
      return;
    }
    try {
      setBusy(true, 'در حال افزودن لایه به نقشه…', 88);
      const beforeIds = new Set(P1.layers.map(l => l.id));
      await importParsed(p.parsed, opts);
      const records = P1.layers.filter(l => !beforeIds.has(l.id));
      closePlacementUI();
      setBusy(false);
      const resultDetection = Object.assign({}, p.detection, { placed: true, crs: 'EPSG:4326', banner: false, bannerText: '' });
      P1.lastImport = { records, parsed: p.parsed, detection: resultDetection, opts };
      if (P1.pending) P1.pending.opts = opts;
      pushHistory({ type: 'import', layers: records, detection: resultDetection, opts, parsed: p.parsed });
      renderResult(records, resultDetection, opts);
      toast('لایه روی نقشه قرار گرفت.');
    } catch (e) {
      console.warn('[P1] placement import', e);
      setBusy(false);
      showError({ name: (p.fileName || 'file') }, e);
    }
  }

  function cancelPlacement(silent) {
    const p = P1.placement;
    closePlacementUI();
    if (!silent) {
      if (p && p.mode === 'existing') {
        setStatus('تغییر جایگاه لغو شد؛ لایه بدون تغییر ماند.', '');
        renderImportIdle();
        toast('تغییر جایگاه لغو شد.');
      } else {
        P1.cancelledPlacement = true;
        const el = $i('ioBanner');
        if (el) {
          el.innerHTML = 'ⓘ <b>جای‌گذاری لغو شد؛ فایل حفظ شده است.</b> هر زمان می‌توانید دوباره جای آن را انتخاب کنید.' +
            '<div style="margin-top:6px"><button class="pri" data-io="resume-place">جای‌گذاری دوباره</button><button data-io="another">فایل دیگر</button></div>';
          el.classList.remove('hidden');
        }
        if ($i('ioEmpty')) $i('ioEmpty').classList.add('hidden');
        if ($i('ioResult')) $i('ioResult').classList.add('hidden');
        setStatus('جای‌گذاری لغو شد. فایل در حافظهٔ همین جلسه باقی مانده است.', '');
      }
    }
    updateHistoryButtons();
  }

  function startPlacementForLayer(l) {
    if (!l) return;
    if (typeof openTool === 'function') openTool('import');
    setTimeout(() => startPlacement(null, null, { mode: 'existing', target: l, fileName: l.sourceFileName || l.name }), 60);
  }

  /* ---------------- history ---------------- */
  function pushHistory(entry) {
    if (!Array.isArray(P1.history)) P1.history = [];
    P1.history.push(entry);
    P1.future = [];
    updateHistoryButtons();
  }
  async function removeRecords(records) {
    for (const l of records) {
      const cur = P1.layers.find(x => x.id === l.id);
      if (cur) { removeMapLayer(cur); dispose3D(cur); }
      P1.layers = P1.layers.filter(x => x.id !== l.id);
      try { await P0.del('importedLayers', l.id); } catch (_) {}
    }
  }
  async function addRecords(records) {
    for (const l of records) {
      if (!P1.layers.some(x => x.id === l.id)) P1.layers.push(l);
      if (!l.sessionOnly) await saveLayer(l);
      addMapLayer(l); build3D(l);
    }
  }
  async function undoAction() {
    if (!Array.isArray(P1.history) || !P1.history.length) { toast('چیزی برای واگرد نیست.'); return; }
    const e = P1.history.pop();
    try {
      if (e.type === 'import') {
        await removeRecords(e.layers);
        if (P1.lastImport && e.layers.some(l => (P1.lastImport.records || []).some(r => r.id === l.id))) P1.lastImport = null;
        renderLayerManager(); renderImportIdle();
      } else if (e.type === 'placement') {
        const l = P1.layers.find(x => x.id === e.id);
        if (l) { l.features = deepCopy(e.before); await saveLayer(l); removeMapLayer(l); addMapLayer(l); build3D(l); }
        if (P1.lastImport && P1.lastImport.detection && P1.lastImport.detection.reposition) { P1.lastImport = null; renderImportIdle(); }
        renderLayerManager();
      } else if (e.type === 'settings') {
        const l = P1.layers.find(x => x.id === e.id);
        if (l) { Object.assign(l, deepCopy(e.before)); await saveLayer(l); removeMapLayer(l); addMapLayer(l); build3D(l); }
        renderLayerManager();
      }
      P1.future = P1.future || []; P1.future.push(e);
      toast('واگرد انجام شد.');
    } catch (err) { console.warn('[P1] undo', err); toast('واگرد انجام نشد.'); }
    updateHistoryButtons();
  }
  async function redoAction() {
    if (!Array.isArray(P1.future) || !P1.future.length) { toast('چیزی برای ازنو نیست.'); return; }
    const e = P1.future.pop();
    try {
      if (e.type === 'import') {
        await addRecords(e.layers);
        if (e.detection) {
          P1.lastImport = { records: e.layers, parsed: e.parsed, detection: e.detection, opts: e.opts };
          renderResult(e.layers, e.detection, e.opts);
        } else renderImportIdle();
        renderLayerManager();
      }
      else if (e.type === 'placement') {
        const l = P1.layers.find(x => x.id === e.id);
        if (l) { l.features = deepCopy(e.after); await saveLayer(l); removeMapLayer(l); addMapLayer(l); build3D(l); }
        renderLayerManager();
      } else if (e.type === 'settings') {
        const l = P1.layers.find(x => x.id === e.id);
        if (l) { Object.assign(l, deepCopy(e.after)); await saveLayer(l); removeMapLayer(l); addMapLayer(l); build3D(l); }
        renderLayerManager();
      }
      P1.history.push(e);
      toast('ازنو انجام شد.');
    } catch (err) { console.warn('[P1] redo', err); toast('ازنو انجام نشد.'); }
    updateHistoryButtons();
  }
  function updateHistoryButtons() {
    const canUndo = !!(P1.history && P1.history.length), canRedo = !!(P1.future && P1.future.length);
    ['ioUndoLast', 'ioUndoBtn', 'lsUndo'].forEach(id => { const b = $i(id); if (b) b.disabled = !canUndo; });
    ['ioRedoBtn', 'lsRedo'].forEach(id => { const b = $i(id); if (b) b.disabled = !canRedo; });
    const bar = $i('ioHistoryBar'); if (bar) bar.classList.toggle('hidden', !canUndo && !canRedo);
  }

  /* ---------------- direct import ---------------- */
  async function ingestFile(file) {
    if (!file) return;
    if (P1.importBusy) { toast('یک فایل در حال پردازش است.'); return; }
    P1.importBusy = true;
    P1.cancelledPlacement = false;
    try {
      hideEmptyPanels();
      setBusy(true, 'در حال خواندن فایل…', 18);
      setStatus('در حال تشخیص قالب و سیستم مختصات…', '');
      const parsed = await parseFile(file, { format: 'auto' });
      if ($i('ioProgressBar')) $i('ioProgressBar').style.width = '58%';
      const detection = detectSpatial(parsed);
      const opts = baseImportOpts(file.name, parsed, detection);
      P1.pending = { file, fileName: file.name, parsed, detection, opts };
      if ($i('ioProgressBar')) $i('ioProgressBar').style.width = '76%';
      if (detection.mode === 'place') {
        setBusy(false);
        startPlacement(parsed, detection, { mode: 'new', fileName: file.name });
        return;
      }
      setBusy(true, 'در حال افزودن لایه به نقشه…', 88);
      const beforeIds = new Set(P1.layers.map(l => l.id));
      const directOpts = Object.assign({}, opts, { srcCrs: 'auto', sourceFileName: file.name });
      await importParsed(parsed, directOpts);
      const records = P1.layers.filter(l => !beforeIds.has(l.id));
      P1.pending.opts = directOpts;
      P1.lastImport = { records, parsed, detection, opts: directOpts };
      pushHistory({ type: 'import', layers: records, detection, opts: directOpts, parsed });
      setBusy(false);
      renderResult(records, detection, directOpts);
      toast('دادهٔ مکانی روی نقشه نشست.');
    } catch (e) {
      console.warn('[P1] ingest', e);
      P1.pending = null;
      setBusy(false);
      showError(file, e);
    } finally {
      P1.importBusy = false;
    }
  }

  async function applyCrsChange(newCrs) {
    const pending = P1.pending, last = P1.lastImport;
    if (!pending || !last) { toast('برای تغییر سیستم مختصات، فایل را دوباره وارد کنید.'); return; }
    try {
      const prepared = prepareLayers(pending.parsed, Object.assign({}, pending.opts, { srcCrs: newCrs }));
      const records = last.records || [];
      if (!records.length) return;
      for (let i = 0; i < records.length; i++) {
        const rec = records[i], src = prepared[i] || prepared[0];
        rec.features = src.features; rec.sourceCrs = newCrs;
        await saveLayer(rec); removeMapLayer(rec); addMapLayer(rec); build3D(rec);
      }
      last.detection = Object.assign({}, last.detection, { crs: newCrs, banner: false });
      pending.opts.srcCrs = newCrs;
      if (last.opts) last.opts.srcCrs = newCrs;
      renderResult(records, last.detection, last.opts);
      const el = $i('ioBanner'); if (el) el.classList.add('hidden');
      toast('سیستم مختصات اصلاح شد.');
    } catch (e) { console.warn('[P1] crs', e); toast('تغییر سیستم مختصات انجام نشد.'); }
  }

  /* ---------------- export ---------------- */
  async function doExport() {
    const sel = $i('eoLayer');
    const ids = sel ? [...sel.selectedOptions].map(o => o.value) : [];
    const layers = P1.layers.filter(l => ids.includes(l.id));
    if (!layers.length) { if ($i('eoStatus')) $i('eoStatus').textContent = 'حداقل یک لایه انتخاب کنید.'; return; }
    const format = ($i('eoFormat') && $i('eoFormat').value) || 'geojson';
    const opts = {
      crs: ($i('eoCrs') && $i('eoCrs').value) || 'EPSG:4326',
      unit: ($i('eoUnit') && $i('eoUnit').value) || 'm',
      layerMode: ($i('eoLayerMode') && $i('eoLayerMode').value) || 'source',
      color: !!($i('eoColor') && $i('eoColor').checked),
      text: !!($i('eoText') && $i('eoText').checked),
      name: 'isfahan-spatial-export'
    };
    if ($i('eoStatus')) $i('eoStatus').textContent = 'در حال ساخت خروجی…';
    try {
      const res = await exportLayers(layers, format, opts);
      download(res.blob, res.name);
      if ($i('eoStatus')) $i('eoStatus').innerHTML = '<span class="io-ok">خروجی ' + esc(format) + ' آماده شد · ' + fmt(res.blob.size) + ' بایت</span>';
      await P0.audit('export', 'importedLayer', layers.map(l => l.id).join(','), null, { format, count: layers.length });
      toast('خروجی گرفته شد.');
    } catch (e) {
      console.warn('[P1] export', e);
      if ($i('eoStatus')) $i('eoStatus').innerHTML = '<span class="io-bad">خطا: ' + esc(e.message || e) + '</span>';
    }
  }

  /* ---------------- layer settings ---------------- */
  function applyMappingToLayer(l, mapping) {
    const titles = {};
    (mapping || []).forEach(m => { if (m.titleFa) titles[m.technicalName] = m.titleFa; });
    if (mapping && mapping.length) {
      l.features.forEach(f => {
        const old = f.properties || {}, np = {};
        mapping.forEach(m => {
          const v = old[m.technicalName] !== undefined ? old[m.technicalName] : old[m.source];
          if (v !== undefined) np[m.technicalName] = v;
        });
        Object.keys(old).forEach(k => { if (!mapping.some(m => m.source === k || m.technicalName === k)) np[k] = old[k]; });
        f.properties = np;
      });
    }
    l.columnTitles = titles;
    l.metadata = Object.assign({}, l.metadata || {}, { columnMappings: mapping || [] });
  }

  function layerColumns(l) {
    const fromPending = P1.pending && P1.pending.parsed && P1.pending.parsed.columns;
    if (fromPending && fromPending.length && (!l || !l.sourceFileName || P1.pending.fileName === l.sourceFileName)) return fromPending;
    return collectColumns((l && l.features) || []);
  }

  function openLayerSettings(l) {
    if (!l) return;
    P1.settingsLayer = l;
    const modal = $i('lsModal'); if (!modal) return;
    modal.classList.remove('hidden');
    if ($i('lsTitle')) $i('lsTitle').textContent = 'تنظیمات لایه · ' + l.name;
    if ($i('lsName')) $i('lsName').value = l.name || '';
    if ($i('lsColor')) $i('lsColor').value = (l.style && l.style.color) || '#2f8cff';
    if ($i('lsOpacity')) { $i('lsOpacity').value = l.style && l.style.opacity != null ? l.style.opacity : 0.85; if ($i('lsOpacityV')) $i('lsOpacityV').textContent = Number($i('lsOpacity').value).toFixed(2); }
    if ($i('lsExtrude')) $i('lsExtrude').value = (l.style && l.style.extrude) || 0;
    if ($i('lsVisible')) $i('lsVisible').checked = !(l.style && l.style.visible === false);
    if ($i('lsCrs')) { $i('lsCrs').value = l.sourceCrs || 'EPSG:4326'; if (![...$i('lsCrs').options].some(o => o.value === $i('lsCrs').value)) $i('lsCrs').value = 'EPSG:4326'; }
    const placed = !!l.placement;
    const canCrs = !placed && !!(P1.pending && P1.pending.fileName && P1.pending.fileName === l.sourceFileName);
    if ($i('lsCrs')) $i('lsCrs').disabled = !canCrs;
    if ($i('lsCrsNote')) $i('lsCrsNote').textContent = placed
      ? 'این لایه با جای‌گذاری روی نقشه قرار گرفته است؛ برای تغییر مبدأ از «تغییر جایگاه» استفاده کنید.'
      : (canCrs ? 'تغییر CRS با استفاده از فایل اصلی همین جلسه اعمال می‌شود.' : 'برای تغییر CRS، فایل اصلی را دوباره وارد کنید.');
    if ($i('lsSpatialInfo')) {
      const b = layerBBox(l.features || []);
      $i('lsSpatialInfo').innerHTML = 'عارضه: <b>' + fmt(l.features.length) + '</b> · CRS مبدأ: <b>' + esc(crsName(l.sourceCrs)) + '</b>' +
        (b ? '<br>محدوده (WGS84): ' + fmt(b[0], 5) + ' … ' + fmt(b[2], 5) + ' / ' + fmt(b[1], 5) + ' … ' + fmt(b[3], 5) : '');
    }
    if ($i('lsUnit')) $i('lsUnit').value = l.placement && l.placement.unit ? l.placement.unit : (l.metadata && l.metadata.cad ? 'متر' : 'متر');
    if ($i('lsRotInfo')) $i('lsRotInfo').value = l.placement && l.placement.rot != null ? l.placement.rot : 0;
    if ($i('lsScaleInfo')) $i('lsScaleInfo').value = l.placement && l.placement.scale != null ? l.placement.scale : 1;
    if ($i('lsTopo')) $i('lsTopo').checked = !!(l.metadata && l.metadata.topologyEnabled);
    if ($i('lsTol')) $i('lsTol').value = (l.metadata && l.metadata.tolerance) || 2;
    if ($i('lsPersist')) $i('lsPersist').checked = !l.sessionOnly;
    const topo = l.metadata && l.metadata.topology;
    if ($i('lsTopoReport')) $i('lsTopoReport').innerHTML = topo ? 'اتصال: ' + fmt(topo.snapped) + ' · سر آزاد: ' + fmt(topo.freeEndCount) + ' · چند گزینه: ' + fmt(topo.multipleCount) + ' · ناسازگاری: ' + fmt(topo.mismatchCount) : 'هنوز توپولوژی برای این لایه اجرا نشده است.';
    if ($i('lsMeta')) $i('lsMeta').innerHTML = 'قالب: <b>' + esc(l.format || '—') + '</b><br>فایل مبدأ: <b>' + esc(l.sourceFileName || '—') + '</b><br>عارضه: <b>' + fmt(l.features.length) + '</b><br>ساخته‌شده: ' + (l.createdAt ? new Date(l.createdAt).toLocaleString('fa-IR') : '—');
    const cols = layerColumns(l);
    renderColumns(cols, (l.metadata && l.metadata.columnMappings) || [], 'lsColumns');
    renderMappingTemplates('lsMappingTpl', cols, 'lsColumns');
    selectSettingsTab('appearance');
    updateHistoryButtons();
  }

  function closeLayerSettings() {
    const modal = $i('lsModal'); if (modal) modal.classList.add('hidden');
    P1.settingsLayer = null;
  }
  function selectSettingsTab(tab) {
    document.querySelectorAll('#lsModal [data-ls-tab]').forEach(b => b.classList.toggle('on', b.dataset.lsTab === tab));
    document.querySelectorAll('#lsModal [data-ls-panel]').forEach(s => s.classList.toggle('hidden', s.dataset.lsPanel !== tab));
  }

  async function saveLayerSettings() {
    const l = P1.settingsLayer; if (!l) return;
    const before = deepCopy({ name: l.name, style: l.style, features: l.features, columnTitles: l.columnTitles, metadata: l.metadata });
    try {
      if ($i('lsName')) l.name = ($i('lsName').value || '').trim() || l.name;
      l.style = Object.assign({}, l.style || {}, {
        color: ($i('lsColor') && $i('lsColor').value) || '#2f8cff',
        opacity: Number(($i('lsOpacity') && $i('lsOpacity').value) || 0.85),
        extrude: Number(($i('lsExtrude') && $i('lsExtrude').value) || 0),
        visible: !!($i('lsVisible') && $i('lsVisible').checked)
      });
      const mapping = readColumns('lsColumns');
      if (mapping.length) applyMappingToLayer(l, mapping);
      if ($i('lsCrs') && !$i('lsCrs').disabled && $i('lsCrs').value && $i('lsCrs').value !== l.sourceCrs) {
        const newCrs = $i('lsCrs').value;
        const prepared = prepareLayers(P1.pending.parsed, Object.assign({}, P1.pending.opts, { srcCrs: newCrs }));
        const idx = l.sourceLayerIndex != null ? l.sourceLayerIndex : Math.max(0, P1.layers.findIndex(x => x.id === l.id));
        const src = prepared[idx] || prepared[0];
        if (src) { l.features = src.features; l.sourceCrs = newCrs; }
      }
      l.metadata = Object.assign({}, l.metadata || {}, {
        topologyEnabled: !!($i('lsTopo') && $i('lsTopo').checked),
        tolerance: Number(($i('lsTol') && $i('lsTol').value) || 2)
      });
      const persist = !($i('lsPersist') && !$i('lsPersist').checked);
      l.sessionOnly = !persist;
      if (persist) await saveLayer(l);
      else { try { await P0.del('importedLayers', l.id); } catch (_) {} }
      removeMapLayer(l); addMapLayer(l); build3D(l);
      renderLayerManager();
      pushHistory({ type: 'settings', id: l.id, before, after: deepCopy({ name: l.name, style: l.style, features: l.features, columnTitles: l.columnTitles, metadata: l.metadata }) });
      closeLayerSettings();
      toast('تنظیمات لایه ذخیره شد.');
    } catch (e) { console.warn('[P1] settings', e); toast('ذخیرهٔ تنظیمات انجام نشد.'); }
  }

  async function rerunTopology() {
    const l = P1.settingsLayer; if (!l) return;
    const tol = Number(($i('lsTol') && $i('lsTol').value) || 2);
    try {
      l.metadata = Object.assign({}, l.metadata || {}, { topologyEnabled: true, tolerance: tol });
      await buildTopology(l, tol);
      await saveLayer(l); removeMapLayer(l); addMapLayer(l); build3D(l); renderLayerManager();
      if ($i('lsTopoReport')) {
        const t = l.metadata.topology || {};
        $i('lsTopoReport').innerHTML = 'اتصال: ' + fmt(t.snapped) + ' · سر آزاد: ' + fmt(t.freeEndCount) + ' · چند گزینه: ' + fmt(t.multipleCount) + ' · ناسازگاری: ' + fmt(t.mismatchCount);
      }
      toast('توپولوژی به‌روزرسانی شد.');
    } catch (e) { console.warn('[P1] topology', e); toast('اجرای توپولوژی انجام نشد.'); }
  }

  async function reloadSource() {
    const l = P1.settingsLayer;
    closeLayerSettings();
    resetImport();
    setStatus('فایل اصلی را دوباره انتخاب کنید تا سیستم مختصات/واحد از نو خوانده شود.', '');
    toast(l ? 'فایل «' + l.name + '» را دوباره انتخاب کنید.' : 'فایل را دوباره انتخاب کنید.');
  }

  /* ---------------- import pane wiring ---------------- */
  function importPaneAction(e) {
    const b = e.target && e.target.closest ? e.target.closest('[data-io]') : null;
    if (!b) return;
    const act = b.dataset.io;
    if (act === 'another') resetImport();
    else if (act === 'undo') undoAction();
    else if (act === 'redo') redoAction();
    else if (act === 'crs-toggle') { const ed = $i('ioCrsEdit'); if (ed) ed.classList.toggle('hidden'); }
    else if (act === 'banner-close') { const el = $i('ioBanner'); if (el) el.classList.add('hidden'); }
    else if (act === 'crs-apply') { const s = $i('ioCrsSel'); if (s) applyCrsChange(s.value); }
    else if (act === 'zoom') { const l = P1.lastImport && P1.lastImport.records && P1.lastImport.records[0]; if (l) zoomToLayer(l); }
    else if (act === 'settings') { const l = P1.lastImport && P1.lastImport.records && P1.lastImport.records[0]; if (l) openLayerSettings(l); }
    else if (act === 'resume-place') { if (P1.pending) startPlacement(P1.pending.parsed, P1.pending.detection, { mode: 'new', fileName: P1.pending.fileName }); }
    else if (act === 'fix-size') fixPlacementSize();
  }

  function bind() {
    const fileInput = $i('ioFile');
    if (fileInput) fileInput.onchange = () => { const f = fileInput.files && fileInput.files[0]; if (f) ingestFile(f); };
    const drop = $i('ioDrop');
    if (drop) {
      drop.onclick = () => fileInput && fileInput.click();
      drop.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput && fileInput.click(); } };
      drop.ondragover = e => { e.preventDefault(); drop.classList.add('drag'); };
      drop.ondragleave = () => drop.classList.remove('drag');
      drop.ondrop = e => { e.preventDefault(); drop.classList.remove('drag'); const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (f) ingestFile(f); };
    }
    const pane = document.querySelector('.tp[data-t="import"]');
    if (pane) pane.addEventListener('click', importPaneAction);
    if ($i('ioTipsClose')) $i('ioTipsClose').onclick = dismissTips;
    if ($i('ioHelpBtn')) $i('ioHelpBtn').onclick = () => showTips(true);
    if ($i('ioAnother')) $i('ioAnother').onclick = resetImport;
    if ($i('ioUndoLast')) $i('ioUndoLast').onclick = undoAction;
    if ($i('ioUndoBtn')) $i('ioUndoBtn').onclick = undoAction;
    if ($i('ioRedoBtn')) $i('ioRedoBtn').onclick = redoAction;
    if ($i('ioPlaceConfirm')) $i('ioPlaceConfirm').onclick = confirmPlacement;
    if ($i('ioPlaceCancel')) $i('ioPlaceCancel').onclick = () => cancelPlacement(false);
    if ($i('plPickA')) $i('plPickA').onclick = () => { if (P1.placement) { P1.placement.pick = 'A'; setStatus('روی نقشه نقطهٔ A را انتخاب کنید.', ''); } };
    if ($i('plPickB')) $i('plPickB').onclick = () => { if (P1.placement) { P1.placement.pick = 'B'; setStatus('روی نقشه نقطهٔ B را انتخاب کنید.', ''); } };
    if ($i('plFit')) $i('plFit').onclick = fitTwoPoint;
    ['plUnit', 'plAnchorX', 'plAnchorY', 'plRot', 'plScale', 'plFlipY'].forEach(id => {
      const el = $i(id); if (!el) return;
      const apply = () => {
        const p = P1.placement; if (!p) return;
        if (id === 'plUnit') p.opts.unit = el.value || 'auto';
        else if (id === 'plFlipY') p.opts.flipY = !!el.checked;
        else p.opts[id.replace('pl', '').replace(/^./, c => c.toLowerCase())] = Number(el.value || 0);
        updatePlacementPreview();
      };
      el.onchange = apply; el.oninput = apply;
    });
    if ($i('lsClose')) $i('lsClose').onclick = closeLayerSettings;
    if ($i('lsCancel')) $i('lsCancel').onclick = closeLayerSettings;
    if ($i('lsSave')) $i('lsSave').onclick = saveLayerSettings;
    if ($i('lsDelete')) $i('lsDelete').onclick = async () => { const l = P1.settingsLayer; closeLayerSettings(); if (l) await deleteLayer(l); };
    if ($i('lsReposition')) $i('lsReposition').onclick = () => { const l = P1.settingsLayer; closeLayerSettings(); startPlacementForLayer(l); };
    if ($i('lsReloadSource')) $i('lsReloadSource').onclick = reloadSource;
    if ($i('lsTopoRun')) $i('lsTopoRun').onclick = rerunTopology;
    if ($i('lsUndo')) $i('lsUndo').onclick = async () => { closeLayerSettings(); await undoAction(); };
    if ($i('lsRedo')) $i('lsRedo').onclick = async () => { closeLayerSettings(); await redoAction(); };
    if ($i('lsSaveMapping')) $i('lsSaveMapping').onclick = () => saveMappingTemplate('lsColumns', 'lsMappingTpl', layerColumns(P1.settingsLayer || { features: [] }));
    if ($i('lsOpacity')) $i('lsOpacity').oninput = () => { if ($i('lsOpacityV')) $i('lsOpacityV').textContent = Number($i('lsOpacity').value).toFixed(2); };
    document.querySelectorAll('#lsModal [data-ls-tab]').forEach(b => b.onclick = () => selectSettingsTab(b.dataset.lsTab));
    const modal = $i('lsModal');
    if (modal) modal.onclick = e => { if (e.target === modal) closeLayerSettings(); };
    if ($i('eoAll')) $i('eoAll').onclick = () => { const s = $i('eoLayer'); if (s) [...s.options].forEach(o => o.selected = true); };
    if ($i('eoNone')) $i('eoNone').onclick = () => { const s = $i('eoLayer'); if (s) [...s.options].forEach(o => o.selected = false); };
    if ($i('eoRun')) $i('eoRun').onclick = () => doExport();
    document.addEventListener('keydown', e => {
      if (!P1.placement || !P1.placement.active) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelPlacement(false); }
      else if (e.key === 'Enter' && P1.placement.dropped) { e.preventDefault(); e.stopPropagation(); confirmPlacement(); }
    }, true);
    initializeTips();
    updateHistoryButtons();
  }
  function hookTool() {
    if (typeof window.openTool !== 'function' || window.openTool.__p1) return;
    const orig = window.openTool;
    const wrapped = function (t) {
      if (P1.placement && P1.placement.active && t !== 'import') { P1.cancelledPlacement = true; cancelPlacement(true); }
      orig(t);
      if (t === 'import') renderImportIdle();
      else if (t === 'export') renderLayerManager();
      else if (t === 'layers') renderLayerManager();
    };
    wrapped.__p1 = true;
    window.openTool = wrapped;
  }

  /* ---------------- public API ---------------- */
  P1.parseFile = parseFile;
  P1.importParsed = importParsed;
  P1.prepareLayers = prepareLayers;
  P1.exportLayers = exportLayers;
  P1.detectSpatial = detectSpatial;
  P1.ingestFile = ingestFile;
  P1.openLayerSettings = openLayerSettings;
  P1.undo = undoAction;
  P1.redo = redoAction;
  P1.getLayers = () => P1.layers.slice();
  P1.buildTopology = buildTopology;
  P1.addMapLayer = addMapLayer;
  P1.build3D = build3D;
  P1.saveLayer = saveLayer;
  P1.refreshLayer = rec => { addMapLayer(rec); build3D(rec); renderLayerManager(); };
  P1.createLayer = async rec => { await saveLayer(rec); P1.layers.push(rec); addMapLayer(rec); build3D(rec); renderLayerManager(); return rec; };
  P1.findLayer = id => P1.layers.find(l => l.id === id);
  P1.importBuffer = async (name, buf, opts) => {
    const file = { name, arrayBuffer: async () => buf };
    const parsed = await parseFile(file, opts || {});
    return importParsed(parsed, opts || {});
  };
  P1.clearLayers = async () => {
    if (P1.placement && P1.placement.active) cancelPlacement(true);
    for (const l of P1.layers) { removeMapLayer(l); dispose3D(l); }
    P1.layers = [];
    P1.history = []; P1.future = []; P1.lastImport = null; P1.pending = null;
    await P0.clearStore('importedLayers');
    renderLayerManager();
    renderImportIdle();
    updateHistoryButtons();
  };

  function initPopup() {
    const m = mapObj(); if (!m) return;
    m.on('click', e => {
      if (window.P2 && P2.mode) return;
      if (P1.placement && P1.placement.active) return;
      const ids = [];
      P1.layers.forEach(l => ['fill', 'line', 'circle', 'extrude'].forEach(k => { const id = lid(l, k); try { if (m.getLayer(id)) ids.push(id); } catch (_) {} }));
      if (!ids.length) return;
      let feats = [];
      try { feats = m.queryRenderedFeatures(e.point, { layers: ids }); } catch (_) { return; }
      if (!feats.length) return;
      const f = feats[0];
      const layer = P1.layers.find(l => f.layer && f.layer.id.includes(safeId(l.id)));
      const props = f.properties || {};
      const titles = (layer && layer.columnTitles) || {};
      const keys = Object.keys(props).filter(k => !/^__/.test(k)).slice(0, 14);
      const html = '<div class="p0-muted" style="margin-bottom:4px">' + esc(layer ? layer.name : 'لایه') + '</div>' + keys.map(k => '<div><b>' + esc(titles[k] || k) + ':</b> ' + esc(props[k]) + '</div>').join('');
      if (popup) popup.remove();
      popup = new maplibregl.Popup({ closeButton: true, maxWidth: '320px' }).setLngLat(e.lngLat).setHTML(html).addTo(m);
    });
  }

  /* ---------------- init ---------------- */
  async function init() {
    try {
      await P0.openDB();
      await loadLayers();
      bind();
      hookTool();
      ensureMap(() => { P1.mapReady = true; P1.layers.forEach(addMapLayer); });
      P1.layers.forEach(build3D);
      initPopup();
      await renderMappingTemplates();
      renderLayerManager();
      P1.ready = true;
      console.info('[P1] ready', P1.layers.length);
    } catch (e) {
      console.warn('[P1] init failed', e);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
