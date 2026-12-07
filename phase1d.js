/* =====================================================================
   Phase 1D — multi-floor indoor ISP, shell X-ray, floor UI and trace/cut
   ---------------------------------------------------------------------
   This phase intentionally keeps the P3 library as the single renderer for
   indoor equipment.  It only owns:
     • derived floor/room records and the local building frame
     • the demo indoor network (placed_items + terminals + cables)
     • floor slabs, outlines, labels and shell transparency
     • the floor selector, 2D overlay, trace and riser-cut simulation
   All indoor Y values go through P3.itemFloorY(), whose input comes from
   ISP.floorById.  No indoor object uses the building roof height.
   ===================================================================== */
(function () {
  'use strict';

  const $i = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
  const num = (v, d) => { const n = parseFloat(v); return isFinite(n) ? n : d; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const D2R = Math.PI / 180;
  const fa = (v, d) => { const n = Number(v); return isFinite(n) ? n.toLocaleString('fa-IR', { maximumFractionDigits: d == null ? 1 : d }) : '—'; };
  const faInt = v => fa(v, 0);
  const now = () => Date.now();
  const EMPTY_FC = { type: 'FeatureCollection', features: [] };
  const FLOOR_COLORS = ['#22d3ee', '#4fd9a3', '#ffb02e', '#a78bfa', '#4aa3ff', '#ff8a65', '#f472b6'];

  const ISP = {
    version: 1, ready: false, active: false, dataReady: false,
    buildings: [], floors: [], rooms: [], allFloors: [], allRooms: [], buildingById: new Map(), floorById: new Map(), roomById: new Map(),
    buildingId: null, p0Building: null, bld3d: null, frame: null,
    activeFloorId: null, mode: 'single', rangeEnd: 0,
    root: null, floorGroups: new Map(), roomGroup: null, riserGroup: null, markerGroup: null,
    labels: [], equipLabels: [], railEl: null, shellBefore: null, mapBldBefore: null, mapHifBefore: null, syncBefore: null,
    p2IndoorBefore: null, groundBefore: null,
    traceItems: new Set(), traceCables: new Set(), traceRoot: null,
    cut: null, cutRoot: null, isolated: new Set(),
    fly: null, raf: 0, status: 'برای شروع، یک طبقه را انتخاب کنید.',
    lastError: null, seeded: false, keepActive: false, exploded: false,
    sectionOn: false, sectionRatio: .55, sectionPlane: null
  };
  window.ISP = ISP;

  /* ------------------------------------------------------------------ */
  function toastMsg(msg) { try { if (typeof toast === 'function') toast(msg); } catch (_) {} }
  function waitFor(fn, tries, ms) {
    return new Promise(resolve => {
      let n = 0;
      const tick = () => {
        let ok = false;
        try { ok = !!fn(); } catch (_) {}
        if (ok) return resolve(true);
        if (++n > (tries || 240)) return resolve(false);
        setTimeout(tick, ms || 100);
      };
      tick();
    });
  }
  function defOf(libId) {
    try { return (window.P3 && P3.catalog && P3.catalog.get(libId)) || null; } catch (_) { return null; }
  }
  function cityBuildings() {
    try { return (window.CITY && Array.isArray(CITY.buildings)) ? CITY.buildings : []; } catch (_) { return []; }
  }
  function cityBuildingFor(p0b) {
    if (!p0b) return null;
    const list = cityBuildings();
    return list.find(x => String(x.id) === String(p0b.sourceId)) || null;
  }
  function bld3dFor(p0b) {
    if (!p0b) return null;
    try { return (BLD || []).find(b => b.id === 'BL:' + p0b.sourceId) || null; } catch (_) { return null; }
  }
  function ll2xz(lon, lat) { try { return ll2loc(+lon, +lat); } catch (_) { return null; } }
  function xz2ll(x, z) { try { return loc2ll(+x, +z); } catch (_) { return null; } }
  function pointInPoly(p, poly) {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if (((a[1] > p[1]) !== (b[1] > p[1])) &&
          (p[0] < (b[0] - a[0]) * (p[1] - a[1]) / ((b[1] - a[1]) || 1e-12) + a[0])) c = !c;
    }
    return c;
  }
  function closestOnSegment(p, a, b) {
    const dx = b[0] - a[0], dz = b[1] - a[1], l = dx * dx + dz * dz;
    let t = l ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l : 0;
    t = clamp(t, 0, 1);
    return [a[0] + t * dx, a[1] + t * dz];
  }
  function closestInside(p, poly) {
    if (pointInPoly(p, poly)) return p;
    let best = null, bd = Infinity;
    for (let i = 1; i < poly.length; i++) {
      const q = closestOnSegment(p, poly[i - 1], poly[i]);
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (d < bd) { bd = d; best = q; }
    }
    return best || poly[0];
  }

  /* ------------------------------------------------------------------ */
  /* Local frame: x/z in metres, anchored at footprint centroid and rotated
     with the longest footprint edge.  This is the same frame used by the
     user-facing local positions and by every indoor element. */
  function makeFrame(bld) {
    if (!bld || !bld.pts || bld.pts.length < 3) return null;
    const pts2 = bld.pts.map(p => [p[0], -p[1]]);
    const cx = bld.cen[0], cz = -bld.cen[1];
    let best = 0, bx = 1, bz = 0;
    for (let i = 1; i < pts2.length; i++) {
      const dx = pts2[i][0] - pts2[i - 1][0], dz = pts2[i][1] - pts2[i - 1][1];
      const d = dx * dx + dz * dz;
      if (d > best) { best = d; bx = dx; bz = dz; }
    }
    const len = Math.hypot(bx, bz) || 1;
    const ang = Math.atan2(bz / len, bx / len);
    const cos = Math.cos(ang), sin = Math.sin(ang);
    const toLocal = (wx, wz) => [
      (wx - cx) * cos + (wz - cz) * sin,
      (wz - cz) * cos - (wx - cx) * sin
    ];
    const toWorld = (lx, lz) => [
      cx + lx * cos - lz * sin,
      cz + lx * sin + lz * cos
    ];
    const localPts = pts2.map(p => toLocal(p[0], p[1]));
    const xs = localPts.map(p => p[0]), zs = localPts.map(p => p[1]);
    const bx0 = Math.min(...xs), bx1 = Math.max(...xs);
    const bz0 = Math.min(...zs), bz1 = Math.max(...zs);
    return {
      cx, cz, angle: ang, cos, sin,
      toLocal, toWorld, localPts,
      bounds: { x0: bx0, x1: bx1, z0: bz0, z1: bz1 },
      width: bx1 - bx0, depth: bz1 - bz0,
      localToLL: (lx, lz) => { const w = toWorld(lx, lz); return xz2ll(w[0], w[1]); },
      llToLocal: (lon, lat) => { const w = ll2xz(lon, lat); return w ? toLocal(w[0], w[1]) : null; }
    };
  }

  function deriveFloors(p0b, cb, bld) {
    const frame = makeFrame(bld);
    if (!frame) return null;
    const levels = Math.max(1, Math.round(num(cb && cb.levels, 0) ||
      (num(cb && cb.height, num(p0b && p0b.height, 9)) / 3.5)));
    const totalH = num(cb && cb.height, levels * 3.5);
    let fh = totalH > 0 ? totalH / levels : 3.5;
    const hasOsmLevels = !!(cb && (num(cb.levels, 0) > 0 || num(cb.height, 0) > 0));
    let assumed = !hasOsmLevels;
    if (fh < 3.0) { fh = 3.0; assumed = true; }
    const floors = [], rooms = [];
    const t0 = now();
    const planPoly = (cb && cb.ring && cb.ring.length > 2) ? cb.ring : null;
    for (let i = 0; i < levels; i++) {
      const fid = p0b.id + ':F' + i;
      const name = i === 0 ? 'همکف' : 'طبقه ' + faInt(i);
      const use = i === 0 ? 'لابی و اتاق مخابرات اصلی'
        : (i === levels - 1 ? 'تأسیسات و اتاق مخابرات طبقه ' + faInt(i) : 'اداری و اتاق مخابرات طبقه ' + faInt(i));
      floors.push({
        id: fid, buildingId: p0b.id, level: i, name,
        elevation: i * fh, height: fh,
        planPolygon: planPoly, source: hasOsmLevels ? 'OSM-derived' : 'DEMO-derived', assumed,
        use, createdAt: t0
      });
    }
    /* These four demo buildings get one underground technical basement.  It is
       a real negative-elevation floor so itemFloorY(), risers, tracing and the
       floor selector all work without special cases. */
    const basementHeight = clamp(fh, 3.0, 5.0);
    floors.push({
      id: p0b.id + ':B1', buildingId: p0b.id, level: -1, name: 'زیرزمین',
      elevation: -basementHeight, height: basementHeight,
      planPolygon: planPoly, source: 'DEMO-derived', assumed: true,
      use: 'تأسیسات و اتاق مخابرات زیرزمین', createdAt: t0
    });

    /* Generate the same four-room grid on every floor, including the
       basement.  Kept as a helper so room names and heights follow the floor
       record rather than duplicating the above-ground assumptions. */
    const addRooms = fl => {
      const rw = Math.max(2.4, frame.width * 0.38), rd = Math.max(2.4, frame.depth * 0.38);
      const cell = [
        [frame.bounds.x0 + frame.width * 0.23, frame.bounds.z0 + frame.depth * 0.25],
        [frame.bounds.x0 + frame.width * 0.72, frame.bounds.z0 + frame.depth * 0.25],
        [frame.bounds.x0 + frame.width * 0.23, frame.bounds.z0 + frame.depth * 0.72],
        [frame.bounds.x0 + frame.width * 0.72, frame.bounds.z0 + frame.depth * 0.72]
      ];
      cell.forEach((c, ri) => {
        const rid = fl.id + ':R' + (ri + 1);
        const hw = Math.min(rw, frame.width * 0.34) / 2, hd = Math.min(rd, frame.depth * 0.34) / 2;
        const lx0 = c[0] - hw, lx1 = c[0] + hw, lz0 = c[1] - hd, lz1 = c[1] + hd;
        const local = [[lx0, lz0], [lx1, lz0], [lx1, lz1], [lx0, lz1], [lx0, lz0]];
        if (!pointInPoly([c[0], c[1]], frame.localPts)) return;
        const poly = local.map(p => frame.localToLL(p[0], p[1]));
        rooms.push({
          id: rid, floorId: fl.id, buildingId: p0b.id,
          name: (ri === 0 ? 'اتاق مخابرات ' : 'اتاق ') + fl.name + ' ' + faInt(ri + 1),
          polygon: poly, localPolygon: local,
          height: Math.max(2.4, num(fl.height, 3) - 0.4),
          use: fl.level < 0 ? (ri === 0 ? 'مخابرات' : 'تأسیسات') : (ri === 0 ? 'مخابرات' : 'اداری'),
          lon: c[0], lat: c[1], createdAt: t0
        });
      });
    };
    floors.forEach(addRooms);
    return { frame, levels, floorHeight: fh, assumed, floors, rooms };
  }

  async function refreshData() {
    ISP.buildings = await P0.getAll('buildings');
    ISP.floors = await P0.getAll('floors');
    ISP.rooms = await P0.getAll('rooms');
    ISP.buildingById = new Map(ISP.buildings.map(b => [b.id, b]));
    ISP.allFloors = ISP.floors.slice();
    ISP.allRooms = ISP.rooms.slice();
    ISP.floorById = new Map(ISP.floors.map(f => [f.id, f]));
    ISP.roomById = new Map(ISP.rooms.map(r => [r.id, r]));
    ISP.buildings.forEach(b => { b.baseElevationLocal = 0; });
  }

  async function ensureFloors() {
    const demo = ISP.buildings.slice(0, 4);
    let changed = false;
    for (const p0b of demo) {
      const cb = cityBuildingFor(p0b);
      const bld = bld3dFor(p0b);
      if (!bld) continue;
      const d = deriveFloors(p0b, cb, bld);
      if (!d) continue;
      const oldFloors = ISP.floors.filter(f => f.buildingId === p0b.id).map(f => f.id);
      const oldRooms = ISP.rooms.filter(r => r.buildingId === p0b.id || oldFloors.includes(r.floorId)).map(r => r.id);
      const same = oldFloors.length === d.floors.length &&
        d.floors.every(f => { const o = ISP.floorById.get(f.id); return o && Math.abs(num(o.elevation, 0) - f.elevation) < 0.01 && o.planPolygon; });
      if (same) continue;
      if (oldFloors.length) await P0.delMany('floors', oldFloors);
      if (oldRooms.length) await P0.delMany('rooms', oldRooms);
      await P0.putMany('floors', d.floors);
      await P0.putMany('rooms', d.rooms);
      changed = true;
    }
    if (changed) await refreshData();
  }

  /* ------------------------------------------------------------------ */
  /* Demo indoor network.  It is idempotent and only owns source=isp-demo. */
  function defaultProps(def) {
    const out = {};
    (def && def.propertiesSchema || []).forEach(p => {
      let v = p.default;
      if (v == null) v = p.type === 'boolean' ? false : p.type === 'number' ? 0 : '';
      out[p.key] = v;
    });
    return out;
  }
  function makeTerms(def, itemId, item) {
    return (def.terminalsSchema || []).map((t, i) => {
      const tid = 'TRM:' + itemId + ':' + (t.name || ('P' + (i + 1)));
      return {
        id: tid, equipmentId: itemId, name: t.name || ('PORT-' + (i + 1)),
        type: t.type || 'fiber', capacity: t.capacity || 1,
        direction: t.direction || 'bidirectional',
        position: t.position || { x: 0, y: 0, z: 0 },
        status: 'free', used: 0, placed: true
      };
    });
  }
  function demoItem(def, p0b, floor, room, lx, lz, localY, role, mount, key) {
    if (!def || !floor || !ISP.frame) return null;
    if (!pointInPoly([lx, lz], ISP.frame.localPts)) {
      console.warn('[ISP] demo item outside floor plan; clamped', key, p0b.id, floor.id, lx, lz);
      const q = closestInside([lx, lz], ISP.frame.localPts);
      lx = q[0]; lz = q[1];
    }
    const ll = ISP.frame.localToLL(lx, lz);
    if (!ll) return null;
    const fidTag = String(p0b.id).replace(/[^A-Za-z0-9]/g, '-');
    const id = 'PL:ISP:' + fidTag + ':F' + floor.level + ':' + key;
    const props = defaultProps(def);
    props.role = role;
    const zAbs = 1700 + num(floor.elevation, 0) + num(localY, 0);
    const it = {
      id, libraryId: def.id, name: (def.nameFa || def.id) + ' — ' + floor.name,
      lon: +ll[0], lat: +ll[1], z: zAbs, heightOffset: num(localY, 0),
      rotation: 0, scale: clamp(num(ISP.frame && ISP.frame.width, 40) / 55, 1, 1.6), properties: props, status: 'installed',
      groupId: null, locked: false, visible: true,
      category: def.category || 'indoor', subcategory: def.subcategory || '',
      type: def.category || 'indoor', eqType: def.category || 'indoor',
      code: null, cost: null, height: (def.dims || {}).h || null, dims: def.dims || null,
      buildingId: p0b.id, floorId: floor.id, roomId: room ? room.id : null,
      localX: +lx, localZ: +lz, localY: num(localY, 0), mount: mount || 'floor', role,
      terminalIds: [], source: 'isp-demo', createdAt: now(), updatedAt: now(),
      catalogVersion: def.catalogVersion || 1, author: 'USR:admin'
    };
    const terms = makeTerms(def, id, it);
    it.terminalIds = terms.map(t => t.id);
    return { item: it, terms };
  }
  function makeCable(id, a, b, opts) {
    if (!a || !b) return null;
    opts = opts || {};
    const yA = num(opts.yA, 1700), yB = num(opts.yB, yA);
    const midLon = (a.lon + b.lon) / 2, midLat = (a.lat + b.lat) / 2;
    const la = ll2xz(a.lon, a.lat), lb = ll2xz(b.lon, b.lat);
    let len = null;
    if (la && lb) len = +Math.hypot(lb[0] - la[0], lb[1] - la[1], yB - yA).toFixed(1);
    return {
      id, name: opts.name || ('کابل ' + (a.name || a.id) + ' — ' + (b.name || b.id)),
      type: opts.type || 'fiber', medium: opts.type || 'fiber',
      fromItemId: a.id, toItemId: b.id,
      fromTerminalId: opts.fromTerminalId || null, toTerminalId: opts.toTerminalId || null,
      buildingId: opts.buildingId || a.buildingId || b.buildingId || null,
      floorIds: opts.floorIds || [a.floorId, b.floorId].filter(Boolean),
      isRiser: !!opts.isRiser, isEntrance: !!opts.isEntrance,
      ospNode: opts.ospNode || null,
      route: {
        type: 'LineString',
        coordinates: [
          [a.lon, a.lat, yA],
          [midLon, midLat, opts.yMid != null ? opts.yMid : Math.max(yA, yB)],
          [b.lon, b.lat, yB]
        ]
      },
      diameter: .015, length: len, status: 'installed',
      enclosureIds: [], source: 'isp-demo', placed: true,
      createdBy: 'USR:admin', createdAt: now()
    };
  }

  function linkCableToTerms(c, a, b, terms) {
    if (!c || !a || !b || !terms) return;
    const pick = obj => (obj.terminalIds || []).map(id => terms.find(t => t && t.id === id)).find(t => t && !t.used);
    const ta = pick(a), tb = pick(b);
    if (ta && tb) {
      ta.used = 1; tb.used = 1;
      c.fromTerminalId = ta.id; c.toTerminalId = tb.id;
    }
  }
  async function archiveLegacyIndoor() {
    try {
      const eq = await P0.getAll('equipment');
      const upd = eq.filter(e => e && e.floorId && !e.archivedIndoor);
      if (upd.length) { upd.forEach(e => { e.archivedIndoor = true; }); await P0.putMany('equipment', upd); }
    } catch (_) {}
  }
  async function seedDemo() {
    const meta = await P0.getAll('meta');
    if (meta.some(m => m && m.id === 'ispSeedVersion' && num(m.value, 0) >= 6)) return false;
    const oldPlaced = (await P0.getAll('placed_items')).filter(x => x && x.source === 'isp-demo');
    const oldTerms = (await P0.getAll('terminals')).filter(t => t && String(t.equipmentId || '').startsWith('PL:ISP:'));
    const oldCables = (await P0.getAll('cables')).filter(c => c && (c.source === 'isp-demo' || String(c.id || '').startsWith('CBL:PL:ISP:')));
    if (oldPlaced.length) await P0.delMany('placed_items', oldPlaced.map(x => x.id));
    if (oldTerms.length) await P0.delMany('terminals', oldTerms.map(x => x.id));
    if (oldCables.length) await P0.delMany('cables', oldCables.map(x => x.id));

    const placed = [], terms = [], cables = [];
    const defs = {
      rack: defOf('LIB:RACK-42'), odf: defOf('LIB:ODF'), sw: defOf('LIB:SWITCH-ISP'),
      patch: defOf('LIB:PATCH-FIBER'), outlet: defOf('LIB:OUTLET'), ap: defOf('LIB:AP-CEILING'),
      camera: defOf('LIB:CAMERA'), riser: defOf('LIB:DUCT-RISER'), idf: defOf('LIB:CAB-WALL')
    };
    const demoBuildings = ISP.buildings.slice(0, 4);
    for (const p0b of demoBuildings) {
      const cb = cityBuildingFor(p0b);
      const bld = bld3dFor(p0b);
      if (!bld) continue;
      const frame = makeFrame(bld);
      if (!frame) continue;
      ISP.frame = frame;
      const fls = ISP.floors.filter(f => f.buildingId === p0b.id).sort((a, b) => a.level - b.level);
      if (!fls.length) continue;
      const roomsOf = fid => ISP.rooms.filter(r => r.floorId === fid);
      const byFloor = {};
      fls.forEach((fl, fi) => {
        const rooms = roomsOf(fl.id);
        const room = rooms[0] || null;
        const w = Math.max(2, frame.width), d = Math.max(2, frame.depth);
        const cx = (frame.bounds.x0 + frame.bounds.x1) / 2;
        const cz = (frame.bounds.z0 + frame.bounds.z1) / 2;
        const sx = clamp(w * .16, 1.2, 4.2), sz = clamp(d * .08, .6, 2.4);
        const rackX = cx - sx, rackZ = cz + sz;
        const odfX = rackX + 1.4, odfZ = rackZ;
        const swX = rackX + 2.8, swZ = rackZ;
        const patchX = rackX + 4.2, patchZ = rackZ;
        const baseY = num(fl.elevation, 0);
        const idfX = cx + sx, idfZ = cz - sz;
        const outX = cx + w * .28, outZ = cz - d * .18;
        const apX = cx, apZ = cz - d * .26;
        const camX = cx - w * .24, camZ = cz + d * .24;
        const riserX = clamp(frame.bounds.x0 + w * .10, frame.bounds.x0 + 1, frame.bounds.x1 - 1);
        const riserZ = clamp(frame.bounds.z0 + d * .10, frame.bounds.z0 + 1, frame.bounds.z1 - 1);
        const add = (key, lib, lx, lz, ly, role, mount) => {
          const made = demoItem(lib, p0b, fl, room, lx, lz, ly, role, mount, key);
          if (!made) return null;
          placed.push(made.item); terms.push(...made.terms);
          return made.item;
        };
        const rack = add('rack', defs.rack, rackX, rackZ, 0, 'rack', 'floor');
        const odf = add('odf', defs.odf, odfX, odfZ, 0, 'odf', 'floor');
        const sw = add('switch', defs.sw, swX, swZ, 1.05, 'switch', 'shelf');
        const patch = add('patch', defs.patch, patchX, patchZ, 1.25, 'patch', 'shelf');
        const idf = add('idf', defs.idf, idfX, idfZ, 1.4, 'idf', 'wall');
        const outlet = add('outlet', defs.outlet, outX, outZ, .3, 'outlet', 'wall');
        const ap = add('ap', defs.ap, apX, apZ, 2.8, 'ap', 'ceiling');
        const camera = add('camera', defs.camera, camX, camZ, 2.8, 'camera', 'ceiling');
        const riser = add('riser', defs.riser, riserX, riserZ, 0, 'riser', 'floor');
        byFloor[fl.level] = { fl, rack, odf, sw, patch, idf, outlet, ap, camera, riser, room, baseY, riserX, riserZ };
        const cid = (a, b, key) => 'CBL:PL:ISP:' + String(p0b.id).replace(/[^A-Za-z0-9]/g, '-') + ':F' + fl.level + ':' + key;
        const linkCable = (c, a, b) => linkCableToTerms(c, a, b, terms);
        const addCable = (a, b, key, type, o) => {
          if (!a || !b) return;
          const c = makeCable(cid(a, b, key), a, b, Object.assign({
            buildingId: p0b.id, floorIds: [fl.id], type: type || 'fiber',
            yA: baseY + 2.55, yB: baseY + 2.55, yMid: baseY + 2.75
          }, o || {}));
          if (c) { linkCable(c, a, b); cables.push(c); }
        };
        addCable(outlet, patch, 'outlet-patch', 'copper');
        addCable(patch, sw, 'patch-switch', 'fiber');
        addCable(sw, odf, 'switch-odf', 'fiber');
        addCable(ap, sw, 'ap-switch', 'copper');
        addCable(camera, sw, 'camera-switch', 'copper');
        addCable(idf, sw, 'idf-switch', 'copper');
        addCable(odf, riser, 'odf-riser', 'fiber');
      });
      /* vertical risers between adjacent floors */
      for (let i = 1; i < fls.length; i++) {
        const a = byFloor[fls[i - 1].level], b = byFloor[fls[i].level];
        if (!a || !b || !a.riser || !b.riser) continue;
        const c = makeCable(
          'CBL:PL:ISP:' + String(p0b.id).replace(/[^A-Za-z0-9]/g, '-') + ':RISER:' + i,
          a.riser, b.riser, {
            buildingId: p0b.id, floorIds: [a.fl.id, b.fl.id], type: 'fiber',
            isRiser: true, name: 'رایزر عمودی ' + a.fl.name + ' ← ' + b.fl.name,
            yA: num(a.baseY, 0) + num(a.fl.height, 3) - .2,
            yB: num(b.baseY, 0) + .2, yMid: (num(a.baseY, 0) + num(b.baseY, 0)) / 2
          }
        );
        if (c) { linkCableToTerms(c, a.riser, b.riser, terms); cables.push(c); }
      }
      /* outdoor entrance: ground ODF → nearest city terminal */
      const groundFloor = fls.find(f => f.level === 0) || fls[0];
      const ground = byFloor[0] && byFloor[0].odf;
      if (ground && groundFloor && typeof TM !== 'undefined' && TM && TM.length) {
        let best = null, bd = Infinity;
        TM.forEach(t => {
          if (!t || !t.geometry || !t.geometry.coordinates) return;
          const q = t.geometry.coordinates;
          const d = Math.hypot((q[0] - p0b.lon) * 111320 * Math.cos(p0b.lat * Math.PI / 180), (q[1] - p0b.lat) * 110950);
          if (d < bd) { bd = d; best = t; }
        });
        if (best) {
          const q = best.geometry.coordinates;
          const fake = { id: 'OSP:ENTRANCE', lon: q[0], lat: q[1], name: best.properties && best.properties.name, buildingId: p0b.id, floorId: groundFloor.id };
          const c = makeCable('CBL:PL:ISP:' + String(p0b.id).replace(/[^A-Za-z0-9]/g, '-') + ':ENTRANCE', ground, fake, {
            buildingId: p0b.id, floorIds: [groundFloor.id], type: 'fiber', isEntrance: true,
            name: 'ورودی شبکه به OSP — ' + (best.properties && best.properties.name || best.id),
            ospNode: best.id, yA: num(groundFloor.elevation, 0) + 2.2, yB: .35, yMid: .35
          });
          if (c) cables.push(c);
        }
      }
    }
    if (placed.length) await P0.putMany('placed_items', placed);
    if (terms.length) await P0.putMany('terminals', terms);
    if (cables.length) await P0.putMany('cables', cables);
    await P0.put('meta', { id: 'ispSeedVersion', value: 6, at: now() });
    await P0.put('meta', { id: 'ispSeedCounts', value: { buildings: demoBuildings.length, placed: placed.length, terminals: terms.length, cables: cables.length } });
    /* Legacy equipment records are also hidden from the indoor panel so they
       do not double-count.  The records are preserved for audit. */
    try {
      const eq = await P0.getAll('equipment');
      const upd = eq.filter(e => e && e.floorId && !e.archivedIndoor);
      if (upd.length) { upd.forEach(e => { e.archivedIndoor = true; }); await P0.putMany('equipment', upd); }
    } catch (_) {}
    ISP.seeded = true;
    return true;
  }

  /* ------------------------------------------------------------------ */
  function ensure2D() {
    if (!map || !map.getSource) return;
    try {
      if (map.getSource('isp-floors')) return;
      map.addSource('isp-floors', { type: 'geojson', data: EMPTY_FC });
      map.addSource('isp-rooms', { type: 'geojson', data: EMPTY_FC });
      map.addSource('isp-items', { type: 'geojson', data: EMPTY_FC });
      map.addSource('isp-cables', { type: 'geojson', data: EMPTY_FC });
      map.addLayer({
        id: 'isp-floor-fill', type: 'fill', source: 'isp-floors',
        paint: { 'fill-color': ['coalesce', ['get', 'color'], '#facc15'], 'fill-opacity': .18 }
      });
      map.addLayer({
        id: 'isp-floor-line', type: 'line', source: 'isp-floors',
        paint: { 'line-color': ['coalesce', ['get', 'color'], '#facc15'], 'line-width': 2.2, 'line-opacity': .9 }
      });
      map.addLayer({
        id: 'isp-room-line', type: 'line', source: 'isp-rooms',
        paint: { 'line-color': '#f8e7a1', 'line-width': 1, 'line-dasharray': [3, 3], 'line-opacity': .75 }
      });
      map.addLayer({
        id: 'isp-cable-line', type: 'line', source: 'isp-cables',
        paint: {
          'line-color': ['case', ['get', 'riser'], '#ff8a00', ['get', 'entrance'], '#ff6b6b', '#22d3ee'],
          'line-width': ['case', ['get', 'riser'], 3, 1.8], 'line-opacity': .95
        }
      });
      map.addLayer({
        id: 'isp-item-halo', type: 'circle', source: 'isp-items',
        paint: {
          'circle-radius': ['case', ['get', 'selected'], 8, 5.5],
          'circle-color': ['coalesce', ['get', 'color'], '#22d3ee'],
          'circle-opacity': .18, 'circle-stroke-width': 0
        }
      });
      map.addLayer({
        id: 'isp-item-dot', type: 'circle', source: 'isp-items',
        paint: {
          'circle-radius': ['case', ['get', 'riser'], 4.8, 3.2],
          'circle-color': ['coalesce', ['get', 'color'], '#22d3ee'],
          'circle-stroke-color': '#06121f', 'circle-stroke-width': 1.2
        }
      });
      map.addLayer({
        id: 'isp-item-label', type: 'symbol', source: 'isp-items',
        layout: {
          'text-field': ['get', 'name'], 'text-size': 9, 'text-offset': [0, .8],
          'text-anchor': 'top', 'text-allow-overlap': false, 'text-ignore-placement': false
        },
        paint: { 'text-color': '#e8f4ff', 'text-halo-color': '#06121f', 'text-halo-width': 1.4 },
        minzoom: 16
      });
    } catch (e) { console.warn('[ISP] 2D layers', e); }
  }
  function itemColor(role) {
    return role === 'riser' ? '#ff8a00' : role === 'odf' ? '#22d3ee' : role === 'switch' ? '#4fd9a3'
      : role === 'patch' ? '#a78bfa' : role === 'ap' ? '#4aa3ff' : role === 'camera' ? '#ff6b8a'
      : role === 'outlet' ? '#facc15' : role === 'idf' ? '#ffb02e' : '#b8c6d6';
  }
  function activeScopeIds() {
    if (!ISP.floors.length) return new Set();
    if (ISP.mode === 'all') return new Set(ISP.floors.map(f => f.id));
    if (ISP.mode === 'range') {
      const sorted = ISP.floors.slice().sort((a, b) => a.level - b.level);
      return new Set(sorted.slice(0, clamp(ISP.rangeEnd + 1, 1, sorted.length)).map(f => f.id));
    }
    return new Set(ISP.activeFloorId ? [ISP.activeFloorId] : []);
  }
  const P2_INDOOR_LAYERS = ['p2-indoor-fill', 'p2-indoor-label'];
  function p2IndoorVisibility() {
    const out = {};
    try {
      if (typeof map === 'undefined' || !map.getLayer) return out;
      P2_INDOOR_LAYERS.forEach(id => {
        if (map.getLayer(id)) out[id] = map.getLayoutProperty(id, 'visibility') || 'visible';
      });
    } catch (_) {}
    return out;
  }
  function hideP2Indoor() {
    try {
      if (typeof map === 'undefined' || !map.getLayer) return;
      P2_INDOOR_LAYERS.forEach(id => {
        if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'none');
      });
    } catch (_) {}
  }
  function restoreP2Indoor() {
    try {
      const before = ISP.p2IndoorBefore;
      if (before && typeof map !== 'undefined' && map.getLayer) {
        P2_INDOOR_LAYERS.forEach(id => {
          if (map.getLayer(id) && before[id]) map.setLayoutProperty(id, 'visibility', before[id]);
        });
      }
    } catch (_) {}
    ISP.p2IndoorBefore = null;
  }
  function syncSelectedBuilding(p0b) {
    try {
      if (typeof S === 'undefined' || !p0b || !p0b.sourceId) return;
      if (!String(S.sel || '').startsWith('BL:')) return;
      const bid = 'BL:' + p0b.sourceId;
      if (S.sel === bid) return;
      S.sel = bid;
      if (typeof paintBld === 'function') paintBld();
      if (typeof hi2d === 'function') hi2d();
    } catch (_) {}
  }
  function update2D() {
    if (!map || !map.getSource) return;
    ensure2D();
    try {
      const scope = activeScopeIds();
      const active = ISP.floorById.get(ISP.activeFloorId);
      const floorFeature = active ? {
        type: 'Feature', properties: { floorId: active.id, name: active.name, color: '#facc15' },
        geometry: { type: 'Polygon', coordinates: [active.planPolygon || buildingRing(ISP.p0Building)] }
      } : null;
      const srcF = map.getSource('isp-floors');
      if (srcF) srcF.setData(floorFeature ? { type: 'FeatureCollection', features: [floorFeature] } : EMPTY_FC);
      const rooms = active ? ISP.rooms.filter(r => r.floorId === active.id) : [];
      const srcR = map.getSource('isp-rooms');
      if (srcR) srcR.setData({
        type: 'FeatureCollection',
        features: rooms.map(r => ({ type: 'Feature', properties: { id: r.id, name: r.name }, geometry: { type: 'Polygon', coordinates: [r.polygon] } }))
      });
      const items = (window.P3 ? P3.items : []).filter(it => it && it.buildingId === ISP.buildingId && scope.has(it.floorId));
      const srcI = map.getSource('isp-items');
      if (srcI) srcI.setData({
        type: 'FeatureCollection',
        features: items.map(it => ({
          type: 'Feature', id: it.id,
          properties: {
            id: it.id, name: it.name, role: it.role || '', selected: window.P3 && P3.selected === it.id,
            color: itemColor(it.role), riser: it.role === 'riser',
            floorId: it.floorId, floorName: (ISP.floorById.get(it.floorId) || {}).name || ''
          },
          geometry: { type: 'Point', coordinates: [it.lon, it.lat] }
        }))
      });
      const cables = (window.P3 ? P3.cables : []).filter(c => c && c.buildingId === ISP.buildingId &&
        (c.isEntrance || !c.floorIds || !c.floorIds.length || c.floorIds.some(f => scope.has(f))));
      const srcC = map.getSource('isp-cables');
      if (srcC) srcC.setData({
        type: 'FeatureCollection',
        features: cables.filter(c => c.route && c.route.coordinates).map(c => ({
          type: 'Feature', id: c.id,
          properties: { id: c.id, name: c.name, riser: !!c.isRiser, entrance: !!c.isEntrance },
          geometry: { type: 'LineString', coordinates: c.route.coordinates.map(p => [p[0], p[1]]) }
        }))
      });
      const vis = (ISP.active && mode !== '3d') ? 'visible' : 'none';
      ['isp-floor-fill', 'isp-floor-line', 'isp-room-line', 'isp-cable-line', 'isp-item-halo', 'isp-item-dot', 'isp-item-label'].forEach(id => {
        if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', vis);
      });
      if (ISP.active) hideP2Indoor();
    } catch (e) { console.warn('[ISP] update2D', e); }
  }
  function buildingRing(p0b) {
    const cb = cityBuildingFor(p0b);
    return cb && cb.ring ? cb.ring : null;
  }

  /* ------------------------------------------------------------------ */
  function clearGroup(g) {
    if (!g) return;
    while (g.children.length) {
      const o = g.children.pop();
      try { o.traverse ? o.traverse(x => { x.geometry && x.geometry.dispose(); x.material && (Array.isArray(x.material) ? x.material : [x.material]).forEach(m => m.dispose()); }) : (o.geometry && o.geometry.dispose()); } catch (_) {}
    }
  }
  function localShape(poly) {
    const pts = poly.slice(0, -1).map(p => new THREE.Vector2(p[0], -p[1]));
    return new THREE.Shape(pts);
  }
  function lineForLocal(poly, color, opacity, dashed) {
    const pts = poly.map(p => new THREE.Vector3(p[0], 0, p[1]));
    const g = new THREE.BufferGeometry().setFromPoints(pts);
    const m = dashed
      ? new THREE.LineDashedMaterial({ color, transparent: true, opacity, dashSize: .8, gapSize: .55, depthWrite: false })
      : new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
    const l = new THREE.Line(g, m);
    if (dashed) l.computeLineDistances();
    return l;
  }
  function buildRoot() {
    if (!ISP.frame || typeof THREE === 'undefined') return;
    if (ISP.root) { try { world.remove(ISP.root); } catch (_) {} clearGroup(ISP.root); }
    ISP.root = new THREE.Group(); ISP.root.name = 'ISP:indoor';
    ISP.floorGroups = new Map(); ISP.labels.forEach(x => x.el && x.el.remove()); ISP.labels = [];
    const f = ISP.frame;
    ISP.floors.slice().sort((a, b) => a.level - b.level).forEach((fl, i) => {
      const g = new THREE.Group(); g.name = 'ISP:floor:' + fl.id;
      g.position.set(f.cx, num(fl.elevation, 0), f.cz);
      /* localPts are expressed in the rotated building frame, not in world
         axes.  Rotate the floor group back by the frame angle; otherwise the
         yellow floor outline is drawn as a second, rotated footprint on top
         of the real building shell. */
      g.rotation.y = -f.angle;
      const shp = localShape(f.localPts);
      const geo = new THREE.ShapeGeometry(shp);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({
        color: i === 0 ? 0x22d3ee : 0x4aa3ff, transparent: true,
        opacity: .16, depthWrite: false, side: THREE.DoubleSide
      });
      const slab = new THREE.Mesh(geo, mat);
      slab.renderOrder = 2; slab.raycast = () => {};
      g.add(slab);
      const out = lineForLocal(f.localPts, i === 0 ? 0x22d3ee : 0x7dd3fc, .72, false);
      out.position.y = .015; out.renderOrder = 3;
      g.add(out);
      /* A basement has no city shell around it, so add a light excavation
         cage: vertical edges plus one top ring at ground level.  The floor
         outline itself already closes the bottom. */
      if (num(fl.level, 0) < 0) {
        const pts = [], h = num(fl.height, 3), poly = f.localPts;
        for (let pi = 1; pi < poly.length; pi++) {
          const a = poly[pi - 1], b = poly[pi];
          pts.push(a[0], 0, a[1], a[0], h, a[1]);
          pts.push(b[0], 0, b[1], b[0], h, b[1]);
          pts.push(a[0], h, a[1], b[0], h, b[1]);
        }
        const wg = new THREE.BufferGeometry();
        wg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
        const walls = new THREE.LineSegments(wg, new THREE.LineBasicMaterial({
          color: 0x7fb4d8, transparent: true, opacity: .48, depthWrite: false
        }));
        walls.renderOrder = 3; walls.raycast = () => {};
        g.add(walls);
      }
      ISP.root.add(g);
      ISP.floorGroups.set(fl.id, { group: g, slab, line: out, floor: fl });
      /* HTML floor label anchored to the left edge of each slab */
      const el = document.createElement('button');
      el.type = 'button'; el.className = 'isp-floor-label'; el.dataset.ispFloor = fl.id;
      el.innerHTML = '<b>' + esc(fl.name) + '</b><small>' + fa(fl.elevation, 1) + ' m</small>';
      el.onclick = () => setFloor(fl.id);
      const host = $i('view3d') || document.body;
      host.appendChild(el);
      const anchor = new THREE.Vector3(f.cx + (f.bounds.x0 - 1.2) * f.cos, num(fl.elevation, 0) + .4, f.cz + (f.bounds.x0 - 1.2) * f.sin);
      ISP.labels.push({ el, anchor, floorId: fl.id });
    });
    ISP.roomGroup = new THREE.Group(); ISP.roomGroup.name = 'ISP:rooms';
    ISP.roomGroup.position.set(f.cx, 0, f.cz);
    ISP.roomGroup.rotation.y = -f.angle;
    ISP.root.add(ISP.roomGroup);
    ISP.riserGroup = new THREE.Group(); ISP.riserGroup.name = 'ISP:risers';
    ISP.root.add(ISP.riserGroup);
    ISP.markerGroup = new THREE.Group(); ISP.markerGroup.name = 'ISP:markers';
    ISP.root.add(ISP.markerGroup);
    world.add(ISP.root);
    updateFloorVisuals();
    updateRiser3D();
    updateMarkers();
    updateLabels();
    ensure2D();
    update2D();
  }
  function floorOffset(fid) {
    if (!ISP.exploded) return 0;
    const fl = ISP.floorById.get(fid);
    return fl ? num(fl.level, 0) * 1.35 : 0;
  }
  function updateFloorVisuals() {
    if (!ISP.floorGroups.size) return;
    const activeFloorRecord = ISP.floorById.get(ISP.activeFloorId);
    setBasementView(!!activeFloorRecord && num(activeFloorRecord.elevation, 0) < -0.01);
    const scope = activeScopeIds();
    ISP.floorGroups.forEach((o, fid) => {
      const selected = fid === ISP.activeFloorId;
      const inScope = scope.has(fid);
      o.group.position.y = num(o.floor.elevation, 0) + floorOffset(fid);
      const mat = o.slab.material;
      mat.opacity = selected ? .26 : (inScope ? .12 : .035);
      mat.color.set(selected ? 0xfacc15 : (o.floor.level === 0 ? 0x22d3ee : 0x4aa3ff));
      o.line.material.opacity = selected ? .98 : (inScope ? .55 : .08);
      o.line.material.color.set(selected ? 0xffe600 : 0x7dd3fc);
      o.group.visible = true;
    });
    ISP.labels.forEach(x => {
      const inScope = scope.has(x.floorId);
      x.anchor.y = num((ISP.floorById.get(x.floorId) || {}).elevation, 0) + floorOffset(x.floorId) + .4;
      x.el.classList.toggle('on', x.floorId === ISP.activeFloorId);
      x.el.classList.toggle('ghost', !inScope);
      x.el.style.display = inScope ? '' : 'none';
    });
    /* room outlines only for the selected plan */
    if (ISP.roomGroup) {
      clearGroup(ISP.roomGroup);
      const fl = ISP.floorById.get(ISP.activeFloorId);
      if (fl) {
        ISP.rooms.filter(r => r.floorId === fl.id).forEach(r => {
          const poly = r.localPolygon || [];
          if (poly.length < 3) return;
          const l = lineForLocal(poly, 0xffe7a0, .62, true);
          l.position.y = num(fl.elevation, 0) + floorOffset(fl.id) + .03;
          ISP.roomGroup.add(l);
        });
      }
    }
    updateMarkers();
    if (ISP.status) $i('ispStatus') && ($i('ispStatus').textContent = ISP.status);
  }
  function clearEquipBadges() {
    (ISP.equipLabels || []).forEach(rec => { try { rec.el.remove(); } catch (_) {} });
    ISP.equipLabels = [];
  }
  function syncEquipBadges(items) {
    if (!ISP.active) { clearEquipBadges(); return; }
    const host = $i('view3d');
    if (!host) return;
    const wanted = new Set();
    items.forEach(it => {
      if (!it || it.floorId !== ISP.activeFloorId) return;
      if (!['rack', 'odf', 'switch', 'patch', 'idf'].includes(it.role)) return;
      const id = it.id;
      wanted.add(id);
      let rec = ISP.equipLabels.find(x => x.id === id);
      if (!rec) {
        const el = document.createElement('span');
        el.className = 'isp-eq-badge';
        el.style.setProperty('--c', itemColor(it.role));
        el.textContent = roleFa(it.role);
        host.appendChild(el);
        rec = { id, el };
        ISP.equipLabels.push(rec);
      }
      rec.item = it;
    });
    ISP.equipLabels = ISP.equipLabels.filter(rec => {
      if (wanted.has(rec.id)) return true;
      try { rec.el.remove(); } catch (_) {}
      return false;
    });
  }
  function ispRectsOverlap(a, b, pad) {
    const p = num(pad, 0);
    return a.x < b.x + b.w + p && a.x + a.w + p > b.x && a.y < b.y + b.h + p && a.y + a.h + p > b.y;
  }
  function updateEquipBadgePositions() {
    if (!ISP.active || !ISP.equipLabels.length) return;
    const host = $i('view3d');
    if (!host) return;
    const hostRect = host.getBoundingClientRect();
    const w = host.clientWidth, h = host.clientHeight, v = new THREE.Vector3();
    const records = [];
    ISP.equipLabels.forEach(rec => {
      const it = rec.item, el = rec.el;
      if (!it || !el) return;
      const p = ll2xz(it.lon, it.lat);
      if (!p) { el.style.display = 'none'; return; }
      const top = P3.itemFloorY(it) + Math.max(.8, num(it.height, (it.dims || {}).h || 1) * num(it.scale, 1) * .82) + .55;
      v.set(p[0], top, p[1]).project(cam);
      const visible = v.z < 1 && v.x > -1.05 && v.x < 1.05 && v.y > -1.05 && v.y < 1.05;
      if (!visible) { el.style.display = 'none'; return; }
      el.style.display = '';
      el.classList.remove('shifted-up', 'shifted-down');
      el.style.setProperty('--isp-leader', '0px');
      const baseLeft = (v.x * .5 + .5) * w;
      const baseTop = (-v.y * .5 + .5) * h;
      el.style.left = baseLeft + 'px';
      el.style.top = baseTop + 'px';
      const r = el.getBoundingClientRect();
      records.push({
        id: rec.id, el, baseLeft, baseTop,
        x: r.left - hostRect.left, y: r.top - hostRect.top,
        w: r.width || el.offsetWidth || 24, h: r.height || el.offsetHeight || 16
      });
    });
    if (!records.length) return;

    /* Floor labels are visual obstacles too.  Use their rendered boxes so the
       collision pass also works when the mobile scale transform is active. */
    const placed = [];
    (ISP.labels || []).forEach(x => {
      const el = x && x.el;
      if (!el || el.style.display === 'none') return;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return;
      placed.push({ x: r.left - hostRect.left, y: r.top - hostRect.top, w: r.width, h: r.height });
    });

    records.sort((a, b) => a.y - b.y || a.x - b.x || String(a.id).localeCompare(String(b.id)));
    records.forEach(rec => {
      const stepY = rec.h + 4, stepX = rec.w + 6;
      const attempts = [[0, 0]];
      for (let i = 1; i < 24; i++) attempts.push([0, -i * stepY]);
      for (let i = 1; i < 10; i++) {
        attempts.push([i * stepX, 0]);
        attempts.push([-i * stepX, 0]);
      }
      let chosen = null;
      for (const [dx, dy] of attempts) {
        const x = rec.x + dx, y = rec.y + dy;
        if (x < 2 || y < 2 || x + rec.w > w - 2 || y + rec.h > h - 2) continue;
        const candidate = { x, y, w: rec.w, h: rec.h };
        if (placed.some(b => ispRectsOverlap(candidate, b, 4))) continue;
        chosen = { dx, dy, x, y };
        break;
      }
      if (!chosen) chosen = { dx: 0, dy: 0, x: rec.x, y: rec.y };
      rec.el.style.left = (rec.baseLeft + chosen.dx) + 'px';
      rec.el.style.top = (rec.baseTop + chosen.dy) + 'px';
      if (chosen.dy !== 0) {
        rec.el.classList.add(chosen.dy < 0 ? 'shifted-up' : 'shifted-down');
        rec.el.style.setProperty('--isp-leader', Math.abs(chosen.dy) + 'px');
      }
      placed.push({ x: chosen.x, y: chosen.y, w: rec.w, h: rec.h });
    });
  }
  function updateMarkers() {
    if (!ISP.markerGroup) return;
    clearGroup(ISP.markerGroup);
    if (!ISP.active) { clearEquipBadges(); return; }
    const scope = activeScopeIds();
    const items = (window.P3 ? P3.items : []).filter(it => it && it.buildingId === ISP.buildingId && it.floorId && scope.has(it.floorId));
    items.forEach(it => {
      const p = ll2xz(it.lon, it.lat);
      if (!p) return;
      const d = it.dims || {};
      const s = Math.max(.05, num(it.scale, 1));
      const y = P3.itemFloorY(it) + Math.max(.35, num(d.h, 1) * s * .78);
      const col = itemColor(it.role);
      const big = ['rack', 'odf', 'switch', 'riser'].includes(it.role);
      const geo = big ? new THREE.SphereGeometry(.5, 12, 9) : new THREE.SphereGeometry(.3, 9, 7);
      const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
        color: new THREE.Color(col), transparent: false, opacity: 1,
        depthTest: false, depthWrite: false, fog: false, toneMapped: false
      }));
      mesh.position.set(p[0], y, p[1]);
      mesh.renderOrder = 987;
      mesh.raycast = () => {};
      ISP.markerGroup.add(mesh);
      if (big) {
        const g = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(p[0], P3.itemFloorY(it) + .05, p[1]), new THREE.Vector3(p[0], y, p[1])
        ]);
        const ln = new THREE.Line(g, new THREE.LineBasicMaterial({ color: new THREE.Color(col), transparent: true, opacity: .72, depthTest: false, depthWrite: false, fog: false, toneMapped: false }));
        ln.renderOrder = 986; ln.raycast = () => {};
        ISP.markerGroup.add(ln);
      }
    });
    syncEquipBadges(items);
  }
  function sectionMaterials() {
    const out = [];
    try { if (typeof bMat !== 'undefined' && bMat) out.push(bMat); } catch (_) {}
    try { (P3.batches || []).forEach(b => b.material && out.push(b.material)); } catch (_) {}
    try {
      if (ISP.root) ISP.root.traverse(o => {
        if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => out.push(m));
      });
    } catch (_) {}
    return [...new Set(out)];
  }
  function applySection() {
    const mats = sectionMaterials();
    if (!ISP.sectionOn) {
      mats.forEach(m => { try { m.clippingPlanes = []; m.needsUpdate = true; } catch (_) {} });
      ISP.sectionPlane = null;
      return;
    }
    const ys = ISP.floors.map(f => num(f.elevation, 0) + floorOffset(f.id));
    const top = Math.max(...ys.map((y, i) => y + num((ISP.floors[i] || {}).height, 3)), 10);
    const y = Math.min(...ys) + clamp(ISP.sectionRatio, 0, 1) * Math.max(4, top - Math.min(...ys));
    ISP.sectionPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), y);
    try { if (typeof ren !== 'undefined') ren.localClippingEnabled = true; } catch (_) {}
    mats.forEach(m => { try { m.clippingPlanes = [ISP.sectionPlane]; m.clipShadows = true; m.needsUpdate = true; } catch (_) {} });
  }
  function updateRiser3D() {
    if (!ISP.riserGroup) return;
    clearGroup(ISP.riserGroup);
    const risers = (window.P3 ? P3.items : []).filter(it => it.buildingId === ISP.buildingId && it.role === 'riser');
    const minY = Math.min(0, ...ISP.floors.map(f => num(f.elevation, 0) + floorOffset(f.id)));
    const maxY = Math.max(0, ...ISP.floors.map(f => num(f.elevation, 0) + floorOffset(f.id) + num(f.height, 3)));
    risers.forEach(it => {
      const p = ll2xz(it.lon, it.lat);
      if (!p) return;
      const g = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(p[0], minY, p[1]), new THREE.Vector3(p[0], maxY, p[1])
      ]);
      const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xff8a00, transparent: true, opacity: .95, depthTest: false, fog: false, toneMapped: false }));
      l.renderOrder = 980; l.raycast = () => {};
      ISP.riserGroup.add(l);
      const s = new THREE.Mesh(new THREE.SphereGeometry(.22, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff8a00, depthTest: false, fog: false, toneMapped: false }));
      s.position.set(p[0], num((ISP.floorById.get(it.floorId) || {}).elevation, 0) + floorOffset(it.floorId) + .3, p[1]);
      s.renderOrder = 981; s.raycast = () => {};
      ISP.riserGroup.add(s);
    });
  }
  function updateLabels() {
    if (!ISP.active || typeof cam === 'undefined') return;
    const host = $i('view3d');
    if (!host) return;
    const w = host.clientWidth, h = host.clientHeight;
    const v = new THREE.Vector3();
    ISP.labels.forEach(x => {
      const allowed = !x.el.classList.contains('ghost');
      v.copy(x.anchor).project(cam);
      const visible = allowed && v.z < 1 && v.x > -1.2 && v.x < 1.2 && v.y > -1.2 && v.y < 1.2;
      x.el.style.display = visible ? '' : 'none';
      if (!visible) return;
      x.el.style.left = ((v.x * .5 + .5) * w) + 'px';
      x.el.style.top = ((-v.y * .5 + .5) * h) + 'px';
    });
    updateEquipBadgePositions();
  }
  function tick() {
    if (!ISP.active) return;
    updateLabels();
    if (ISP.fly) {
      const t = clamp((performance.now() - ISP.fly.t0) / ISP.fly.dur, 0, 1);
      const e = t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      try {
        cam.position.lerpVectors(ISP.fly.fromP, ISP.fly.toP, e);
        ctl.target.lerpVectors(ISP.fly.fromT, ISP.fly.toT, e);
        ctl.update();
      } catch (_) {}
      if (t >= 1) ISP.fly = null;
    }
    requestAnimationFrame(tick);
  }
  function flyToBuilding() {
    if (!ISP.frame || !ISP.bld3d) return;
    const f = ISP.frame, b = ISP.bld3d;
    const top = Math.max(10, num(b.h, 12));
    const dist = Math.max(24, Math.max(f.width, f.depth) * 1.45);
    const fromP = cam.position.clone(), fromT = ctl.target.clone();
    const toT = new THREE.Vector3(f.cx, top * .42, f.cz);
    const toP = new THREE.Vector3(f.cx + dist * .8, top + dist * .62, f.cz + dist * .9);
    ISP.fly = { fromP, fromT, toP, toT, t0: performance.now(), dur: 650 };
    try { ctl.maxPolarAngle = Math.PI * .54; } catch (_) {}
  }
  function focusFloor(fid) {
    if (!ISP.frame) return;
    const fl = ISP.floorById.get(fid) || ISP.floors[0];
    if (!fl) return;
    const f = ISP.frame;
    const floorItems = (window.P3 ? P3.items : []).filter(it =>
      it && it.buildingId === ISP.buildingId && it.floorId === fid && it.role !== 'riser');
    /* The active floor usually has one equipment room and a few wall/ceiling
       endpoints.  Focus the room core first so rack/ODF/switch are readable;
       fall back to all floor items if the room is empty. */
    const coreRoles = ['rack', 'odf', 'switch', 'patch', 'idf'];
    const core = floorItems.filter(it => coreRoles.includes(it.role));
    const focusItems = core.length ? core : floorItems;
    let cx = f.cx, cz = f.cz, spread = 0;
    if (focusItems.length) {
      let sx = 0, sz = 0, n = 0;
      focusItems.forEach(it => {
        const p = ll2xz(it.lon, it.lat);
        if (!p) return;
        sx += p[0]; sz += p[1]; n++;
      });
      if (n) { cx = sx / n; cz = sz / n; }
      focusItems.forEach(it => {
        const p = ll2xz(it.lon, it.lat);
        if (p) spread = Math.max(spread, Math.hypot(p[0] - cx, p[1] - cz));
      });
    }
    const dist = clamp(Math.max(spread * 2.8, 12), 12, 28);
    const y = num(fl.elevation, 0) + floorOffset(fid);
    const fromP = cam.position.clone(), fromT = ctl.target.clone();
    const toT = new THREE.Vector3(cx, y + 1.25, cz);
    const toP = new THREE.Vector3(cx + dist * .66, y + dist * .48 + 1.8, cz + dist * .9);
    ISP.fly = { fromP, fromT, toP, toT, t0: performance.now(), dur: 560 };
    try { ctl.maxPolarAngle = Math.PI * .52; ctl.minDistance = 6; ctl.maxDistance = 260; } catch (_) {}
  }

  /* ------------------------------------------------------------------ */
  function enterBuilding(p0b, opts) {
    if (!p0b) { toastMsg('ساختمان انتخاب نشد.'); return; }
    if (ISP.active && ISP.buildingId === p0b.id) { syncSelectedBuilding(p0b); openTool('isp'); return; }
    if (ISP.active) exit(true);
    ISP.p0Building = p0b; ISP.buildingId = p0b.id;
    ISP.bld3d = bld3dFor(p0b);
    if (!ISP.bld3d) { toastMsg('مدل سه‌بعدی این ساختمان پیدا نشد.'); return; }
    ISP.frame = makeFrame(ISP.bld3d);
    if (!ISP.frame) { toastMsg('هندسهٔ ساختمان برای ساخت طبقات کافی نیست.'); return; }
    ISP.floors = ISP.allFloors.filter(f => f.buildingId === p0b.id).sort((a, b) => a.level - b.level);
    ISP.rooms = ISP.allRooms.filter(r => r.buildingId === p0b.id || ISP.floors.some(f => f.id === r.floorId));
    if (!ISP.floors.length) { toastMsg('طبقات این ساختمان تعریف نشده است.'); return; }
    try { ISP.groundBefore = { gnd: gnd.visible, grid: grid.visible }; } catch (_) { ISP.groundBefore = null; }
    syncSelectedBuilding(p0b);
    /* Camera sync is intentionally paused in indoor mode: the 2D map must fit
       the floor plan without pulling the 3D camera back to city scale. */
    try {
      const syncEl = $i('sync');
      if (syncEl) { ISP.syncBefore = syncEl.checked; syncEl.checked = false; }
    } catch (_) {}
    try {
      if (typeof map !== 'undefined' && map.getLayer && map.getLayer('bld')) {
        ISP.mapBldBefore = map.getPaintProperty('bld', 'fill-opacity');
        map.setPaintProperty('bld', 'fill-opacity', .08);
      }
      if (typeof map !== 'undefined' && map.getLayer && map.getLayer('hif')) {
        ISP.mapHifBefore = map.getPaintProperty('hif', 'fill-opacity');
        map.setPaintProperty('hif', 'fill-opacity', .04);
      }
    } catch (_) {}
    ISP.p2IndoorBefore = p2IndoorVisibility();
    hideP2Indoor();
    ISP.active = true;
    ISP.mode = 'single';
    ISP.exploded = false;
    ISP.sectionOn = false;
    const exEl = $i('ispExplode'); if (exEl) exEl.checked = false;
    const secEl = $i('ispSection'); if (secEl) secEl.checked = false;
    ISP.rangeEnd = Math.max(0, ISP.floors.length - 1);
    let savedFloor = null;
    try { savedFloor = localStorage.getItem('isp:lastFloor:' + p0b.id); } catch (_) {}
    const saved = ISP.floors.find(f => f.id === savedFloor);
    ISP.activeFloorId = (opts && opts.floorId && ISP.floorById.has(opts.floorId)) ? opts.floorId
      : (saved ? saved.id : ISP.floors[0].id);
    try { localStorage.setItem('isp:lastBuilding', p0b.id); } catch (_) {}
    ISP.traceItems = new Set(); ISP.traceCables = new Set(); ISP.cut = null; ISP.isolated = new Set();
    applyShell(true);
    buildRoot();
    applyScope();
    if (typeof setMode === 'function' && window.innerWidth > 900) setMode('split');
    else if (typeof setMode === 'function') setMode('3d');
    openTool('isp');
    bindUI();
    renderPanels();
    focusFloor(ISP.activeFloorId);
    applySection();
    fit2D();
    setTimeout(() => { try { P3.setScope({ buildingId: p0b.id, floors: activeScopeIds() }); P3.refresh(); } catch (_) {} }, 20);
    const activeFloorName = (ISP.floorById.get(ISP.activeFloorId) || {}).name || 'همکف';
    ISP.status = 'طبقهٔ «' + activeFloorName + '» فعال است؛ برای تغییر طبقه از فهرست یا کلیدهای ↑/↓ استفاده کنید.';
    const stEl = $i('ispStatus'); if (stEl) stEl.textContent = ISP.status;
    toastMsg('شبکهٔ داخلی «' + (p0b.name || p0b.id) + '» باز شد.');
    requestAnimationFrame(tick);
  }
  function enterByFeature(fid) {
    const b = ISP.buildings.find(x => 'BL:' + x.sourceId === fid || x.id === fid);
    if (!b) { toastMsg('این ساختمان در داده‌های داخلی موجود نیست.'); return; }
    enterBuilding(b);
  }
  function enterFirstAvailable() {
    let last = null;
    try { last = localStorage.getItem('isp:lastBuilding'); } catch (_) {}
    const b = ISP.buildings.find(x => x.id === last && bld3dFor(x)) ||
      ISP.buildings.find(x => bld3dFor(x));
    if (b) enterBuilding(b);
    else toastMsg('ساختمان واجد شرایطی برای شبکهٔ داخلی پیدا نشد.');
  }
  function applyShell(on) {
    if (typeof bMat === 'undefined' || !bMat) return;
    if (on) {
      if (!ISP.shellBefore) ISP.shellBefore = { opacity: bMat.opacity, depthWrite: bMat.depthWrite, transparent: bMat.transparent };
      bMat.transparent = true; bMat.opacity = .19; bMat.depthWrite = false; bMat.needsUpdate = true;
      try { bMat.clippingPlanes = []; } catch (_) {}
      if (typeof blMesh !== 'undefined' && blMesh) blMesh.renderOrder = 2;
    } else if (ISP.shellBefore) {
      bMat.opacity = ISP.shellBefore.opacity; bMat.depthWrite = ISP.shellBefore.depthWrite;
      bMat.transparent = ISP.shellBefore.transparent; bMat.needsUpdate = true;
      if (typeof blMesh !== 'undefined' && blMesh) blMesh.renderOrder = 0;
      ISP.shellBefore = null;
    }
  }
  function setBasementView(on) {
    try {
      if (typeof gnd !== 'undefined' && gnd) {
        gnd.visible = on ? false : (ISP.groundBefore ? !!ISP.groundBefore.gnd : gnd.visible);
      }
      if (typeof grid !== 'undefined' && grid) {
        grid.visible = on ? false : (ISP.groundBefore ? !!ISP.groundBefore.grid : grid.visible);
      }
    } catch (_) {}
  }
  function applyScope() {
    if (!window.P3) return;
    const scope = activeScopeIds();
    try { P3.setScope({ buildingId: ISP.buildingId, floors: scope }); } catch (_) {}
    updateRiser3D();
    update2D();
  }
  function setFloor(fid) {
    if (!ISP.active || !ISP.floorById.has(fid)) return;
    ISP.activeFloorId = fid;
    const fl = ISP.floorById.get(fid);
    if (ISP.mode === 'range') {
      const fs = ISP.floors.slice().sort((a, b) => a.level - b.level);
      ISP.rangeEnd = clamp(fs.findIndex(f => f.id === fid), 0, Math.max(0, fs.length - 1));
    }
    try { localStorage.setItem('isp:lastFloor:' + ISP.buildingId, fid); } catch (_) {}
    ISP.status = 'طبقه «' + fl.name + '» انتخاب شد؛ تجهیزات همان طبقه نمایش داده می‌شوند.';
    if (ISP.mode !== 'all') applyScope();
    updateFloorVisuals();
    renderPanels();
    update2D();
    if (ISP.mode !== 'all') focusFloor(fid);
    setTimeout(fit2D, 60);
  }
  function setIspMode(m) {
    if (!['all', 'single', 'range'].includes(m)) return;
    ISP.mode = m;
    if (m === 'single' && !ISP.activeFloorId && ISP.floors.length) ISP.activeFloorId = ISP.floors[0].id;
    if (m === 'range') {
      const fs = ISP.floors.slice().sort((a, b) => a.level - b.level);
      const i = fs.findIndex(f => f.id === ISP.activeFloorId);
      ISP.rangeEnd = clamp(i >= 0 ? i : ISP.rangeEnd, 0, Math.max(0, fs.length - 1));
    }
    applyScope();
    updateFloorVisuals();
    renderPanels();
    update2D();
    if (m === 'all') flyToBuilding(); else focusFloor(ISP.activeFloorId);
    ISP.status = m === 'all' ? 'همهٔ طبقات نمایش داده می‌شوند؛ رایزرها برای ردگیری مسیر عمودی فعال‌اند.'
      : m === 'range' ? 'محدودهٔ طبقات از همکف تا طبقهٔ انتخابی نمایش داده می‌شود.'
      : 'نمای تک‌طبقه فعال است؛ سایر طبقات شفاف و غیرقابل‌انتخاب‌اند.';
  }
  function exit(silent) {
    if (!ISP.active) return;
    applyShell(false);
    setBasementView(false);
    ISP.groundBefore = null;
    if (ISP.root) { try { world.remove(ISP.root); } catch (_) {} clearGroup(ISP.root); ISP.root = null; }
    ISP.floorGroups = new Map(); ISP.labels.forEach(x => x.el && x.el.remove()); ISP.labels = [];
    try { if (ISP.railEl) ISP.railEl.remove(); } catch (_) {}
    const railEl = $i('ispFloorRail');
    if (railEl) { try { railEl.remove(); } catch (_) {} }
    ISP.railEl = null;
    clearEquipBadges();
    ISP.active = false; ISP.buildingId = null; ISP.p0Building = null; ISP.bld3d = null; ISP.frame = null;
    ISP.floors = ISP.allFloors.slice(); ISP.rooms = ISP.allRooms.slice();
    ISP.exploded = false;
    ISP.sectionOn = false; ISP.sectionPlane = null;
    sectionMaterials().forEach(m => { try { m.clippingPlanes = []; m.needsUpdate = true; } catch (_) {} });
    ISP.traceItems = new Set(); ISP.traceCables = new Set(); ISP.cut = null; ISP.isolated = new Set();
    try { P3.setScope(null); P3.setTrace(null); P3.clearSelection(); } catch (_) {}
    ['isp-floor-fill', 'isp-floor-line', 'isp-room-line', 'isp-cable-line', 'isp-item-halo', 'isp-item-dot', 'isp-item-label'].forEach(id => {
      if (typeof map !== 'undefined' && map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'none');
    });
    restoreP2Indoor();
    try {
      const syncEl = $i('sync');
      if (syncEl && ISP.syncBefore != null) { syncEl.checked = ISP.syncBefore; ISP.syncBefore = null; }
    } catch (_) {}
    try {
      if (typeof map !== 'undefined' && map.getLayer && map.getLayer('bld') && ISP.mapBldBefore != null) {
        map.setPaintProperty('bld', 'fill-opacity', ISP.mapBldBefore);
        ISP.mapBldBefore = null;
      }
      if (typeof map !== 'undefined' && map.getLayer && map.getLayer('hif') && ISP.mapHifBefore != null) {
        map.setPaintProperty('hif', 'fill-opacity', ISP.mapHifBefore);
        ISP.mapHifBefore = null;
      }
    } catch (_) {}
    const tool = $i('tool'); if (tool) tool.classList.remove('open');
    setTimeout(() => { try { if (typeof map !== 'undefined') map.resize(); if (typeof setMode === 'function') setMode('split'); } catch (_) {} }, 50);
    if (!silent) toastMsg('از نمای داخلی خارج شدید.');
  }

  /* ------------------------------------------------------------------ */
  function fly2D() { fit2D(); }
  function fit2D() {
    if (!ISP.p0Building || typeof map === 'undefined') return;
    const ring = buildingRing(ISP.p0Building);
    if (!ring || ring.length < 3) return;
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    ring.forEach(p => { minx = Math.min(minx, p[0]); miny = Math.min(miny, p[1]); maxx = Math.max(maxx, p[0]); maxy = Math.max(maxy, p[1]); });
    const apply = () => {
      try {
        map.resize();
        map.fitBounds([[minx, miny], [maxx, maxy]], { padding: 55, duration: 0, maxZoom: 19 });
      } catch (_) {}
    };
    apply();
    setTimeout(apply, 90);
    setTimeout(apply, 260);
  }

  /* ------------------------------------------------------------------ */
  function stats() {
    const items = (window.P3 ? P3.items : []).filter(it => it && it.buildingId === ISP.buildingId);
    const cables = (window.P3 ? P3.cables : []).filter(c => c && c.buildingId === ISP.buildingId);
    const activeItems = items.filter(it => it.floorId === ISP.activeFloorId);
    const activeSet = new Set(activeItems.map(it => it.id));
    const activeCables = cables.filter(c => c.floorIds && c.floorIds.includes(ISP.activeFloorId));
    const byRole = {}, floorRole = {};
    let ports = 0, used = 0, cableLen = 0, fPorts = 0, fUsed = 0, fCableLen = 0;
    items.forEach(it => { byRole[it.role || 'other'] = (byRole[it.role || 'other'] || 0) + 1; });
    activeItems.forEach(it => { floorRole[it.role || 'other'] = (floorRole[it.role || 'other'] || 0) + 1; });
    try {
      (P3.placedTerminals || []).forEach(t => {
        if (!items.some(it => it.id === t.equipmentId)) return;
        const cap = num(t.capacity, 0), u = num(t.used, 0);
        ports += cap; used += u;
        if (activeSet.has(t.equipmentId)) { fPorts += cap; fUsed += u; }
      });
    } catch (_) {}
    cables.forEach(c => { cableLen += num(c.length, 0); });
    activeCables.forEach(c => { fCableLen += num(c.length, 0); });
    return {
      items: items.length, cables: cables.length, byRole, ports, used, cableLen,
      rooms: ISP.rooms.length,
      floor: {
        items: activeItems.length, byRole: floorRole, ports: fPorts, used: fUsed,
        cables: activeCables.length, cableLen: fCableLen,
        rooms: ISP.rooms.filter(r => r.floorId === ISP.activeFloorId).length
      }
    };
  }
  function roleFa(role) {
    return ({ rack: 'رک', odf: 'ODF', switch: 'سوییچ', patch: 'پچ‌پنل', outlet: 'پریز', ap: 'اکسس‌پوینت', camera: 'دوربین', riser: 'رایزر', idf: 'IDF', other: 'سایر' }[role] || role);
  }
  function renderPanels() {
    if (!ISP.active) return;
    const b = ISP.p0Building; if (!b) return;
    const st = stats();
    const sel = $i('ispBld'); if (sel) {
      sel.innerHTML = ISP.buildings.map(x => '<option value="' + esc(x.id) + '"' + (x.id === b.id ? ' selected' : '') + '>' + esc(x.name || x.id) + '</option>').join('');
    }
    const chips = $i('ispSummary');
    if (chips) chips.innerHTML = [
      ['تجهیز', faInt(st.items)], ['رک/ODF/سوییچ', faInt((st.byRole.rack || 0) + (st.byRole.odf || 0) + (st.byRole.switch || 0))],
      ['کابل داخلی', faInt(st.cables)], ['پورت', '<span dir="ltr">' + faInt(st.used) + ' / ' + faInt(st.ports) + '</span>']
    ].map(x => '<span class="isp-chip"><small>' + x[0] + '</small><b>' + x[1] + '</b></span>').join('');
    const floors = ISP.floors.slice().sort((a, b) => a.level - b.level);
    const list = $i('ispFloors');
    if (list) {
      list.innerHTML = floors.map(f => {
        const active = f.id === ISP.activeFloorId;
        const n = (window.P3 ? P3.items : []).filter(it => it.floorId === f.id).length;
        return '<button type="button" class="isp-floor-card' + (active ? ' on' : '') + '" data-isf="' + esc(f.id) + '">' +
          '<span class="ifc-top"><b>' + esc(f.name) + '</b><em>' + fa(f.elevation, 1) + ' m</em></span>' +
          '<span class="ifc-use">' + esc(f.use || '—') + '</span>' +
          '<span class="ifc-meta">ارتفاع ' + fa(f.height, 1) + ' m · ' + faInt(n) + ' تجهیز</span>' +
          '</button>';
      }).join('');
    }
    const range = $i('ispRange');
    if (range) {
      range.max = String(Math.max(0, ISP.floors.length - 1));
      range.value = String(ISP.rangeEnd);
      const label = $i('ispRangeLabel');
      if (label) label.textContent = 'تا ' + ((floors[ISP.rangeEnd] || {}).name || '—');
    }
    document.querySelectorAll('[data-isp-mode]').forEach(b => b.classList.toggle('on', b.dataset.ispMode === ISP.mode));
    const note = $i('ispNote');
    if (note) {
      const assumed = floors.filter(f => f.assumed).length;
      note.textContent = 'طبقات مشتق از OSM — ' +
        (assumed ? faInt(assumed) + ' طبقه با ارتفاع فرضی (حداقل ۳ متر)' : 'ارتفاع و تعداد از OSM');
    }
    const statBox = $i('ispStats');
    if (statBox) {
      const f = st.floor;
      statBox.innerHTML = '<span class="isp-stat-title">این طبقه</span>' +
        Object.keys(f.byRole).sort().map(k => '<span>' + esc(roleFa(k)) + ' <b>' + faInt(f.byRole[k]) + '</b></span>').join('') +
        '<span>پورت <b>' + faInt(f.used) + '/' + faInt(f.ports) + '</b></span>' +
        '<span>کابل <b>' + faInt(f.cables) + '</b></span>' +
        '<span>طول <b>' + fa(f.cableLen, 1) + ' m</b></span>' +
        '<span>اتاق <b>' + faInt(f.rooms) + '</b></span>';
    }
    const cutBox = $i('ispCut');
    if (cutBox) cutBox.textContent = ISP.cut ? ('رایزر ' + ISP.cut.name + ' قطع شده؛ ' + faInt(ISP.isolated.size) + ' تجهیز در طبقات بالاتر ایزوله است.') : 'برای شبیه‌سازی، یک رایزر را انتخاب و «قطع رایزر» را بزنید.';
    const status = $i('ispStatus'); if (status) status.textContent = ISP.status;
    renderRail();
    updateMarkers();
  }
  function renderRail() {
    if (!ISP.active) return;
    const host = $i('view3d'); if (!host) return;
    let rail = $i('ispFloorRail');
    if (!rail) { rail = document.createElement('div'); rail.id = 'ispFloorRail'; rail.className = 'isp-floor-rail'; host.appendChild(rail); }
    const floors = ISP.floors.slice().sort((a, b) => a.level - b.level);
    rail.innerHTML = floors.map(f => '<button type="button" data-isf="' + esc(f.id) + '" class="' + (f.id === ISP.activeFloorId ? 'on' : '') + '"><b>' + esc(f.name) + '</b><small>' + fa(f.elevation, 1) + 'm</small></button>').join('');
    ISP.railEl = rail;
  }

  /* ------------------------------------------------------------------ */
  function trace(id) {
    if (!id) return;
    const items = new Map((window.P3 ? P3.items : []).map(it => [it.id, it]));
    const itemByTerm = new Map();
    try { (P3.placedTerminals || []).forEach(t => itemByTerm.set(t.id, t.equipmentId)); } catch (_) {}
    const edges = new Map();
    const cables = (window.P3 ? P3.cables : []).filter(c => c && c.buildingId === ISP.buildingId);
    const addEdge = (a, b, c) => {
      if (!a || !b) return;
      if (!edges.has(a)) edges.set(a, []); if (!edges.has(b)) edges.set(b, []);
      edges.get(a).push([b, c]); edges.get(b).push([a, c]);
    };
    cables.forEach(c => {
      const a = c.fromItemId || itemByTerm.get(c.fromTerminalId);
      const b = c.toItemId || itemByTerm.get(c.toTerminalId);
      addEdge(a, b, c);
    });
    const seen = new Set([id]), q = [id], cablesFound = new Set(), itemFound = new Set([id]);
    while (q.length) {
      const x = q.pop();
      (edges.get(x) || []).forEach(([y, c]) => {
        if (c && c.id) cablesFound.add(c.id);
        if (!seen.has(y)) { seen.add(y); itemFound.add(y); q.push(y); }
      });
    }
    ISP.traceItems = itemFound; ISP.traceCables = cablesFound;
    try { P3.setTrace({ items: itemFound, cables: cablesFound }); } catch (_) {}
    const ent = cables.find(c => c.isEntrance);
    if (ent && ent.ospNode) {
      ISP.keepActive = true;
      try { if (typeof traceNetwork === 'function') traceNetwork(ent.ospNode); } catch (_) {}
      finally {
        ISP.keepActive = false;
        setTimeout(() => { try { if (ISP.active && typeof openTool === 'function') openTool('isp'); } catch (_) {} }, 20);
      }
    }
    drawTrace();
    const it = items.get(id);
    ISP.status = 'ردیابی از «' + ((it && it.name) || id) + '»: ' + faInt(itemFound.size) + ' تجهیز، ' + faInt(cablesFound.size) + ' کابل' + (ent ? '، متصل به OSP' : '') + '.';
    renderPanels();
  }
  function drawTrace() {
    if (ISP.traceRoot && ISP.traceRoot.parent) { try { world.remove(ISP.traceRoot); } catch (_) {} }
    ISP.traceRoot = new THREE.Group(); ISP.traceRoot.name = 'ISP:trace';
    const items = (window.P3 ? P3.items : []).filter(it => ISP.traceItems.has(it.id));
    items.forEach(it => {
      const d = it.dims || { w: .6, d: .6, h: 2 };
      const y = P3.itemFloorY(it);
      const p = ll2xz(it.lon, it.lat);
      if (!p) return;
      const g = new THREE.EdgesGeometry(new THREE.BoxGeometry(num(d.w, .6) + .3, num(d.h, 2) + .3, num(d.d, .6) + .3));
      const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: .95, depthTest: false }));
      l.position.set(p[0], y + num(d.h, 2) / 2, p[1]); l.renderOrder = 990; l.raycast = () => {};
      ISP.traceRoot.add(l);
    });
    world.add(ISP.traceRoot);
  }
  function cutRiser(id) {
    const it = (window.P3 ? P3.itemById : new Map()).get(id) || ((window.P3 ? P3.items : []).find(x => x.id === id));
    if (!it || it.role !== 'riser') { toastMsg('برای قطع رایزر، یک رایزر را انتخاب کنید.'); return; }
    const fl = ISP.floorById.get(it.floorId);
    if (!fl) return;
    ISP.cut = { id: it.id, name: it.name, level: fl.level };
    ISP.isolated = new Set((P3.items || []).filter(x => x.buildingId === ISP.buildingId &&
      (ISP.floorById.get(x.floorId) || {}).level > fl.level).map(x => x.id));
    drawCut();
    ISP.status = 'قطع رایزر «' + it.name + '»: ' + faInt(ISP.isolated.size) + ' تجهیز در طبقات بالاتر ایزوله شد.';
    renderPanels();
    const isolatedCables = (P3.cables || []).filter(c => c.buildingId === ISP.buildingId && c.floorIds &&
      c.floorIds.some(fid => (ISP.floorById.get(fid) || {}).level > fl.level)).map(c => c.id);
    try { P3.setTrace({ items: ISP.isolated, cables: new Set(isolatedCables) }); } catch (_) {}
    toastMsg('شبیه‌سازی قطع رایزر انجام شد.');
  }
  function drawCut() {
    if (ISP.cutRoot && ISP.cutRoot.parent) { try { world.remove(ISP.cutRoot); } catch (_) {} }
    ISP.cutRoot = new THREE.Group(); ISP.cutRoot.name = 'ISP:cut';
    (P3.items || []).filter(it => ISP.isolated.has(it.id)).forEach(it => {
      const d = it.dims || { w: .6, d: .6, h: 2 };
      const y = P3.itemFloorY(it), p = ll2xz(it.lon, it.lat);
      if (!p) return;
      const m = new THREE.Mesh(new THREE.BoxGeometry(num(d.w, .6) + .25, num(d.h, 2) + .25, num(d.d, .6) + .25),
        new THREE.MeshBasicMaterial({ color: 0xff3b4b, transparent: true, opacity: .22, depthWrite: false }));
      m.position.set(p[0], y + num(d.h, 2) / 2, p[1]); m.renderOrder = 995; m.raycast = () => {};
      ISP.cutRoot.add(m);
    });
    world.add(ISP.cutRoot);
  }
  function clearTraceCut() {
    ISP.traceItems = new Set(); ISP.traceCables = new Set(); ISP.cut = null; ISP.isolated = new Set();
    try { P3.setTrace(null); } catch (_) {}
    [ISP.traceRoot, ISP.cutRoot].forEach(g => { if (g && g.parent) { try { world.remove(g); } catch (_) {} } });
    ISP.traceRoot = ISP.cutRoot = null;
    ISP.status = 'ردیابی/شبیه‌سازی پاک شد.';
    renderPanels();
  }

  /* ------------------------------------------------------------------ */
  function placementAt(lon, lat) {
    if (!ISP.active || !ISP.frame) return {};
    const s = snapIndoor(lon, lat, {});
    if (!s) return {};
    return { buildingId: s.buildingId, floorId: s.floorId, roomId: s.roomId, localX: s.localX, localZ: s.localZ, localY: s.localY };
  }
  function roomAt(lx, lz) {
    for (const r of ISP.rooms) {
      if (r.floorId !== ISP.activeFloorId || !r.localPolygon) continue;
      if (pointInPoly([lx, lz], r.localPolygon)) return r.id;
    }
    return null;
  }
  function snapIndoor(lon, lat, opts) {
    if (!ISP.active || !ISP.frame) return null;
    const p = ll2xz(lon, lat); if (!p) return null;
    let l = ISP.frame.toLocal(p[0], p[1]);
    const poly = ISP.frame.localPts;
    let outside = false;
    if (!pointInPoly(l, poly)) {
      console.warn('[ISP] placement outside floor plan; clamped to footprint', lon, lat, l);
      l = closestInside(l, poly); outside = true;
    }
    /* grid + room/wall snap: 0.5 m grid is predictable and keeps equipment
       on a usable coordinate system without hiding the building frame. */
    const grid = .5;
    l = [Math.round(l[0] / grid) * grid, Math.round(l[1] / grid) * grid];
    const ll = ISP.frame.localToLL(l[0], l[1]);
    const def = (window.P3 && P3.armed) ? defOf(P3.armed.libId) : null;
    const localY = num(def && def.heightOffset, 0);
    const fl = ISP.floorById.get(ISP.activeFloorId);
    return {
      lon: ll[0], lat: ll[1], worldY: num(fl && fl.elevation, 0) + localY,
      localX: l[0], localZ: l[1], localY, grid: [l[0], l[1]], outside,
      buildingId: ISP.buildingId, floorId: fl ? fl.id : null,
      roomId: fl ? roomAt(l[0], l[1]) : null
    };
  }
  function groundPoint(e) {
    if (!ISP.active) return null;
    const fl = ISP.floorById.get(ISP.activeFloorId); if (!fl) return null;
    try {
      pointerRay(e);
      const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -num(fl.elevation, 0));
      const p = new THREE.Vector3();
      return ray.ray.intersectPlane(plane, p) ? p : null;
    } catch (_) { return null; }
  }

  /* ------------------------------------------------------------------ */
  function bindUI() {
    const b = $i('ispBld');
    if (b && !b._ispBound) { b._ispBound = true; b.onchange = () => { const x = ISP.buildings.find(y => y.id === b.value); if (x) enterBuilding(x); }; }
    const ex = $i('ispExit');
    if (ex && !ex._ispBound) { ex._ispBound = true; ex.onclick = () => exit(); }
    document.querySelectorAll('[data-isp-mode]').forEach(el => {
      if (el._ispBound) return; el._ispBound = true;
      el.onclick = () => setIspMode(el.dataset.ispMode);
    });
    const range = $i('ispRange');
    if (range && !range._ispBound) {
      range._ispBound = true;
      range.oninput = () => { ISP.rangeEnd = +range.value; if (ISP.mode !== 'range') setIspMode('range'); else { applyScope(); renderPanels(); update2D(); } };
    }
    const list = $i('ispFloors');
    if (list && !list._ispBound) {
      list._ispBound = true;
      list.addEventListener('click', e => { const x = e.target.closest('[data-isf]'); if (x) setFloor(x.dataset.isf); });
    }
    const rail = $i('view3d');
    if (rail && !rail._ispRailBound) {
      rail._ispRailBound = true;
      rail.addEventListener('click', e => { const x = e.target.closest('[data-isf]'); if (x) setFloor(x.dataset.isf); });
    }
    const clearTrace = $i('ispClearTrace');
    if (clearTrace && !clearTrace._ispBound) { clearTrace._ispBound = true; clearTrace.onclick = clearTraceCut; }
    const clearCut = $i('ispClearCut');
    if (clearCut && !clearCut._ispBound) { clearCut._ispBound = true; clearCut.onclick = clearTraceCut; }
    const adv = $i('ispXray');
    if (adv && !adv._ispBound) { adv._ispBound = true; adv.onchange = () => { if (adv.checked) applyShell(true); else applyShell(false); }; }
    const sec = $i('ispSection');
    if (sec && !sec._ispBound) {
      sec._ispBound = true;
      sec.onchange = () => { ISP.sectionOn = !!sec.checked; applySection(); };
    }
    const secY = $i('ispSectionY');
    if (secY && !secY._ispBound) {
      secY._ispBound = true;
      secY.oninput = () => { ISP.sectionRatio = +secY.value; if (ISP.sectionOn) applySection(); };
    }
    const exp = $i('ispExplode');
    if (exp && !exp._ispBound) {
      exp._ispBound = true;
      exp.onchange = () => {
        ISP.exploded = !!exp.checked;
        try { P3.refresh(); } catch (_) {}
        updateFloorVisuals();
        updateRiser3D();
        update2D();
        applySection();
        focusFloor(ISP.activeFloorId);
        ISP.status = ISP.exploded ? 'نمای انفجاری فعال است؛ هر طبقه با فاصلهٔ عمودی نمایش داده می‌شود.' : 'نمای انباشته فعال است.';
        renderPanels();
      };
    }
    const traceBtn = $i('ispTrace');
    if (traceBtn && !traceBtn._ispBound) { traceBtn._ispBound = true; traceBtn.onclick = () => { if (P3.selected) trace(P3.selected); else toastMsg('ابتدا یک تجهیز داخلی را انتخاب کنید.'); }; }
    const floorBtn = $i('ispFloorBtn');
    if (floorBtn && !floorBtn._ispBound) { floorBtn._ispBound = true; floorBtn.onclick = () => setFloor(ISP.activeFloorId); }
  }

  function onTool(t) {
    if (t === 'isp') {
      if (!ISP.active) enterFirstAvailable();
      else { bindUI(); renderPanels(); if (ISP.frame) fit2D(); }
    } else if (t === 'library' && ISP.active) {
      /* Placement stays indoor: P3 keeps the ISP scope and the floor-aware Y
         hooks while the library drawer is open. */
      bindUI();
    } else if (ISP.active && !ISP.keepActive) exit(true);
  }
  function onMapClick(e) {
    if (!ISP.active) return false;
    try { if ((window.P3 && (P3.armed || P3.cableFrom)) || (window.S && S.activeTool === 'library')) return false; } catch (_) {}
    if (!map || !map.queryRenderedFeatures) return false;
    const box = [[e.point.x - 10, e.point.y - 10], [e.point.x + 10, e.point.y + 10]];
    let hits = [];
    try { hits = map.queryRenderedFeatures(box, { layers: ['isp-item-dot', 'isp-item-halo'] }); } catch (_) {}
    const hit = hits.find(x => x.properties && x.properties.id);
    if (hit) { try { P3.select(hit.properties.id, false); } catch (_) {} return true; }
    try { hits = map.queryRenderedFeatures(box, { layers: ['isp-floor-fill'] }); } catch (_) {}
    if (hits[0] && hits[0].properties && hits[0].properties.floorId) { setFloor(hits[0].properties.floorId); return true; }
    /* A click anywhere outside the active building footprint means the user
       left the indoor view.  Return false afterwards so the ordinary map
       handler can still select the newly clicked building/feature. */
    if (!ISP.keepActive) {
      let inside = false;
      try {
        const local = ISP.frame && ISP.frame.llToLocal
          ? ISP.frame.llToLocal(e.lngLat.lng, e.lngLat.lat) : null;
        inside = !!(local && pointInPoly(local, ISP.frame.localPts));
      } catch (_) {}
      if (!inside) exit(true);
    }
    return false;
  }
  function onKey(e) {
    if (!ISP.active) return false;
    const tag = e.target && e.target.tagName;
    if (tag && /INPUT|SELECT|TEXTAREA/.test(tag)) return false;
    if (e.key === 'Escape') { exit(); return true; }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const fs = ISP.floors.slice().sort((a, b) => a.level - b.level);
      const i = fs.findIndex(x => x.id === ISP.activeFloorId);
      const n = clamp(i + (e.key === 'ArrowUp' ? 1 : -1), 0, fs.length - 1);
      if (fs[n]) { e.preventDefault(); setFloor(fs[n].id); return true; }
    }
    if (e.key.toLowerCase() === 'a') { setIspMode('all'); return true; }
    if (e.key.toLowerCase() === 's') { setIspMode('single'); return true; }
    if (e.key.toLowerCase() === 'r') { setIspMode('range'); return true; }
    return false;
  }

  /* ------------------------------------------------------------------ */
  async function boot() {
    try {
      await waitFor(() => window.P0 && P0.ready, 300);
      await waitFor(() => window.P3 && P3.ready, 400);
      await waitFor(() => typeof BLD !== 'undefined' && BLD && BLD.length, 400);
      if (typeof P3 === 'undefined') return;
      await refreshData();
      await ensureFloors();
      const seeded = await seedDemo();
      await archiveLegacyIndoor();
      await refreshData();
      if (seeded || (await P0.getAll('placed_items')).some(x => x && x.source === 'isp-demo')) {
        try { await P3.reload(); } catch (e) { console.warn('[ISP] P3 reload', e); }
      }
      bindUI();
      ensure2D();
      ISP.ready = true;
      window.addEventListener('keydown', onKey, false);
      try { map.on('styledata', () => setTimeout(() => { ensure2D(); update2D(); }, 120)); } catch (_) {}
      console.info('[ISP] ready', { buildings: ISP.buildings.length, floors: ISP.floors.length, rooms: ISP.rooms.length });
    } catch (e) {
      ISP.lastError = e; console.warn('[ISP] boot failed', e);
    }
  }

  /* public API used by phase1c/app.js/phase1b */
  ISP.enter = enterBuilding;
  ISP.enterByFeature = enterByFeature;
  ISP.fit2D = fit2D;
  ISP.buildingRing = buildingRing;
  ISP.exit = exit;
  ISP.setFloor = setFloor;
  ISP.setMode = setIspMode;
  ISP.trace = trace;
  ISP.cutRiser = cutRiser;
  ISP.clearTraceCut = clearTraceCut;
  ISP.floorOffset = floorOffset;
  ISP.placementAt = placementAt;
  ISP.snapIndoor = snapIndoor;
  ISP.groundPoint = groundPoint;
  ISP.onTool = onTool;
  ISP.onMapClick = onMapClick;
  ISP.onKey = onKey;
  ISP.renderPanels = renderPanels;
  ISP.refreshIndoor = () => { updateFloorVisuals(); updateRiser3D(); renderPanels(); update2D(); };
  ISP.update2D = update2D;
  ISP.statusText = () => ISP.active ? ISP.status : '';

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
