/* =====================================================================
   Phase 1C — data-driven element library, placement and lifecycle
   ---------------------------------------------------------------------
   The catalog itself lives in library_catalog.js. This file renders it
   in 2D and 3D, owns the `placed_items` collection, and integrates with
   the existing P0/P1/P2 runtime. No backend and no demo badge.
   ===================================================================== */
(function () {
  'use strict';

  const P3 = {
    ready: false, version: 1, catalog: new Map(), catalogRows: [], items: [],
    placedTerminals: [], cables: [], byId: new Map(), itemById: new Map(), selected: null, multi: new Set(),
    armed: null, cableFrom: null, tab: 'cat', group: '', editing: false, proxy: null,
    history: [], future: [], chain: Promise.resolve(), modelCache: new Map(),
    batches: [], mapReady: false, layersReady: false, uiBound: false,
    hover: null, lastSnap: null, groundElevation: 0, boundaryBlock: false, scope: null,
    trace: null, refreshRaf: 0, detailRaf: 0, fpsSamples: [], selObj: null, ghost: null, ghostRoot: null,
    batRoot: null, cableRoot: null, proxyRoot: null, customRoot: null, activeTab: 'catalog', tab: 'cat',
    thumbs: new Map(), thumbLoading: new Set(), thumbQueue: [], thumbTimer: 0, thumbObserver: null,
    thumbRenderer: null, customOpen: false
  };
  window.P3 = P3;

  const $p = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
  const D2R = Math.PI / 180;
  const uid = p => p + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 6).toUpperCase();
  const num = (v, d) => { const n = parseFloat(v); return isFinite(n) ? n : d; };
  /* Single source of truth for indoor Y.  Every indoor consumer (instanced
     library items, risers, trays and the ISP overlay) must use this helper. */
  function floorRecord(id) {
    try { return (window.ISP && ISP.floorById && ISP.floorById.get(id)) || null; } catch (_) { return null; }
  }
  function buildingRecord(id) {
    try { return (window.ISP && ISP.buildingById && ISP.buildingById.get(id)) || null; } catch (_) { return null; }
  }
  function itemFloorY(it) {
    if (!it || !it.floorId) return num(it && it.heightOffset, 0);
    const fl = floorRecord(it.floorId);
    if (!fl) return num(it.heightOffset, 0);
    const b = buildingRecord(it.buildingId) || {};
    const localY = num(it.localY, num(it.heightOffset, 0));
    const dims = it.dims || {};
    const centered = it.mount === 'center';
    const viewOffset = (window.ISP && ISP.active && typeof ISP.floorOffset === 'function') ? num(ISP.floorOffset(it.floorId), 0) : 0;
    return num(b.baseElevationLocal, 0) + num(fl.elevation, 0) + viewOffset + localY + (centered ? num(it.height, num(dims.h, 0)) / 2 : 0);
  }
  const faNum = (v, digits) => { const n = Number(v); return isFinite(n) ? n.toLocaleString('fa-IR', { maximumFractionDigits: digits == null ? 2 : digits }) : '—'; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const STATUS = {
    installed: { fa: 'نصب‌شده', cls: 'ok' },
    planned: { fa: 'طراحی‌شده', cls: 'wn' },
    faulty: { fa: 'خراب', cls: 'bd' },
    reserved: { fa: 'رزرو', cls: 'pur' },
    removed: { fa: 'جمع‌آوری', cls: '' }
  };
  const GROUP_FA = {
    'telecom-osp': 'مخابرات بیرونی', 'telecom-isp': 'مخابرات داخلی',
    urban: 'مبلمان شهری', buildings: 'ساختمان و احجام',
    landscape: 'فضای سبز', utilities: 'تأسیسات و انرژی',
    transport: 'حمل‌ونقل', safety: 'ایمنی و ترافیک', custom: 'مدل‌های من'
  };
  const GROUP_ORDER = ['telecom-osp', 'telecom-isp', 'urban', 'buildings', 'landscape', 'utilities', 'transport', 'safety', 'custom'];
  const TARGET_KIND = { manhole: 'manhole', duct: 'channel', terminal: 'terminal', building: 'building', cadVertex: '' };
  const DEFAULT_SYMBOL = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 44 56"><rect x="2" y="2" width="40" height="52" rx="9" fill="#a78bfa" fill-opacity=".16" stroke="#a78bfa" stroke-opacity=".6"/><rect x="11" y="15" width="22" height="31" rx="4" fill="#a78bfa"/></svg>';

  function toastMsg(msg, kind) {
    try { if (typeof toast === 'function') toast(msg); } catch (_) {}
    if (kind === 'error') console.warn('[P3]', msg);
  }
  function say(msg) {
    const el = $p('p3Msg');
    if (el) { el.textContent = msg; el.classList.remove('hidden'); }
  }
  function hideSay() { const el = $p('p3Msg'); if (el) el.classList.add('hidden'); }
  function statusBadge(s) {
    const st = STATUS[s] || STATUS.installed;
    return '<span class="badge ' + st.cls + '">' + st.fa + '</span>';
  }
  function symbolUrl(def) {
    if (def && def.thumb) return def.thumb;
    const svg = (def && def.symbol && def.symbol.svg) || DEFAULT_SYMBOL;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  /* ---------------- catalog thumbnails ----------------
     One shared offscreen renderer turns every built-in parametric model into
     a real isometric 3D preview. Previews are cached in IndexedDB and only
     rendered when their card is visible, so a 100+ item catalog stays light. */
  const THUMB_PREFIX = 'p3thumb:';
  const THUMB_W = 256, THUMB_H = 256;
  const THUMB = { renderer: null, scene: null, camera: null, shadow: null, canvas: null };
  function thumbKey(def) {
    const model = (def && def.model) || {};
    const d = (def && def.dims) || {};
    return [
      def && def.id, (window.ELEMENT_CATALOG && ELEMENT_CATALOG.version) || 1,
      model.builder || def.builder || 'box', d.w, d.d, d.h,
      JSON.stringify(model.params || {})
    ].join('|');
  }
  function thumbUrl(def) {
    if (!def) return symbolUrl(def);
    return P3.thumbs.get(def.id) || def.thumb || symbolUrl(def);
  }
  function ensureThumbRenderer() {
    if (THUMB.renderer) return THUMB;
    if (typeof THREE === 'undefined') return null;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = THUMB_W; canvas.height = THUMB_H;
      canvas.setAttribute('aria-hidden', 'true');
      canvas.style.cssText = 'position:fixed;left:-9999px;top:0;width:' + THUMB_W + 'px;height:' + THUMB_H + 'px;pointer-events:none;opacity:0;';
      document.body.appendChild(canvas);
      const r = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
      r.setPixelRatio(1);
      r.setSize(THUMB_W, THUMB_H, false);
      r.setClearColor(0x000000, 0);
      if ('outputColorSpace' in r && THREE.SRGBColorSpace) r.outputColorSpace = THREE.SRGBColorSpace;
      if ('toneMapping' in r && THREE.ACESFilmicToneMapping) { r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.12; }
      const scene = new THREE.Scene();
      scene.add(new THREE.HemisphereLight(0xffffff, 0x516274, 1.55));
      const key = new THREE.DirectionalLight(0xffffff, 2.15); key.position.set(7, 11, 8); scene.add(key);
      const fill = new THREE.DirectionalLight(0xffffff, 0.8); fill.position.set(-8, 5, -6); scene.add(fill);
      const rim = new THREE.DirectionalLight(0xffffff, 0.65); rim.position.set(-5, 6, 9); scene.add(rim);
      const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.05, 5000);
      /* Soft contact shadow: a radial-gradient plane is cheaper than shadow maps. */
      const sc = document.createElement('canvas'); sc.width = sc.height = 128;
      const ctx = sc.getContext('2d');
      const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
      grad.addColorStop(0, 'rgba(15,23,42,.32)');
      grad.addColorStop(0.55, 'rgba(15,23,42,.12)');
      grad.addColorStop(1, 'rgba(15,23,42,0)');
      ctx.fillStyle = grad; ctx.fillRect(0, 0, 128, 128);
      const tex = new THREE.CanvasTexture(sc);
      if ('colorSpace' in tex && THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
      const shadow = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: .9 })
      );
      shadow.rotation.x = -Math.PI / 2;
      shadow.renderOrder = -1;
      scene.add(shadow);
      THUMB.renderer = r; THUMB.scene = scene; THUMB.camera = cam; THUMB.shadow = shadow; THUMB.canvas = canvas;
      return THUMB;
    } catch (e) { console.warn('[P3] thumbnail renderer unavailable', e); return null; }
  }
  function renderThumbObject(object) {
    if (!object) return null;
    const T = ensureThumbRenderer();
    if (!T) return null;
    const scene = T.scene, camera = T.camera, renderer = T.renderer;
    try {
      object.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(object);
      if (box.isEmpty() || !isFinite(box.min.x) || !isFinite(box.max.y)) return null;
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const maxDim = Math.max(0.25, size.x, size.y, size.z);
      const half = Math.max(size.y * .56, Math.max(size.x, size.z) * .58) * 1.16 + maxDim * .03;
      camera.left = -half; camera.right = half; camera.top = half; camera.bottom = -half;
      camera.near = 0.05; camera.far = maxDim * 30 + 20;
      camera.updateProjectionMatrix();
      const dir = new THREE.Vector3(1, 0.92, 1.12).normalize();
      camera.position.copy(center).addScaledVector(dir, maxDim * 6 + 12);
      camera.lookAt(center);
      T.shadow.position.set(center.x, box.min.y + 0.01, center.z);
      T.shadow.scale.setScalar(Math.max(size.x, size.z, .5) * 1.65 + .45);
      scene.add(object);
      renderer.render(scene, camera);
      let url = '';
      try { url = renderer.domElement.toDataURL('image/webp', .86); } catch (_) {}
      if (!url || url.indexOf('data:image/webp') !== 0) url = renderer.domElement.toDataURL('image/png');
      scene.remove(object);
      return url;
    } catch (e) {
      try { scene.remove(object); } catch (_) {}
      console.warn('[P3] thumbnail render failed', e);
      return null;
    }
  }
  function objectForThumb(def) {
    if (!def) return null;
    if (def.custom) {
      const cached = P3.modelCache.get(def.id);
      return cached && cached.object ? cached.object.clone(true) : null;
    }
    const g = new THREE.Group();
    partsFor(def).forEach(part => {
      if (!part || !part.g || !GEO[part.g] || !MATS[part.mat]) return;
      const m = new THREE.Mesh(GEO[part.g], MATS[part.mat]);
      m.position.set(part.pos[0], part.pos[1], part.pos[2]);
      m.scale.set(part.scale[0], part.scale[1], part.scale[2]);
      m.rotation.set(part.rot[0], part.rot[1], part.rot[2]);
      g.add(m);
    });
    return g;
  }
  function renderDefThumb(def) {
    if (!def || def.custom) return null;
    return renderThumbObject(objectForThumb(def));
  }
  function makeThumb(object, dims) {
    /* Kept for custom model import; uses the same shared renderer. */
    return renderThumbObject(object);
  }
  function applyThumb(id, url) {
    if (!id || !url) return;
    P3.thumbs.set(id, url);
    document.querySelectorAll('img[data-p3thumb]').forEach(img => {
      if (img.dataset.p3thumb !== id) return;
      img.src = url;
      img.classList.add('ready');
      const box = img.closest('.p3-thumb');
      if (box) box.classList.add('ready');
    });
  }
  function finishThumb(def, url) {
    P3.thumbLoading.delete(def.id);
    if (!url) return;
    applyThumb(def.id, url);
    try {
      const p = P0.put('meta', { id: THUMB_PREFIX + def.id, value: url, key: thumbKey(def), at: Date.now() });
      if (p && p.catch) p.catch(() => {});
    } catch (_) {}
  }
  function pumpThumbQueue() {
    P3.thumbTimer = 0;
    const batch = P3.thumbQueue.splice(0, 2);
    batch.forEach(id => {
      const def = itemDef(id);
      if (!def) { P3.thumbLoading.delete(id); return; }
      try { finishThumb(def, renderDefThumb(def)); }
      catch (_) { P3.thumbLoading.delete(id); }
    });
    if (P3.thumbQueue.length) P3.thumbTimer = setTimeout(pumpThumbQueue, 55);
  }
  function queueThumb(def) {
    if (!def || def.custom || def.thumb) return;
    if (P3.thumbs.has(def.id) || P3.thumbLoading.has(def.id)) return;
    P3.thumbLoading.add(def.id);
    P3.thumbQueue.push(def.id);
    if (!P3.thumbTimer) P3.thumbTimer = setTimeout(pumpThumbQueue, 70);
  }
  function observeThumbs(root) {
    const scope = root || document;
    const imgs = scope.querySelectorAll ? scope.querySelectorAll('img[data-p3thumb]') : [];
    if (!imgs.length) return;
    if (!('IntersectionObserver' in window)) {
      imgs.forEach(img => queueThumb(itemDef(img.dataset.p3thumb)));
      return;
    }
    if (!P3.thumbObserver) {
      P3.thumbObserver = new IntersectionObserver(entries => {
        entries.forEach(en => {
          if (!en.isIntersecting) return;
          const img = en.target;
          if (!img || !img.dataset || !img.dataset.p3thumb) return;
          P3.thumbObserver.unobserve(img);
          queueThumb(itemDef(img.dataset.p3thumb));
        });
      }, { root: null, rootMargin: '180px 0px', threshold: 0.01 });
    }
    imgs.forEach(img => {
      const id = img.dataset.p3thumb;
      if (!id) return;
      if (P3.thumbs.has(id) || (itemDef(id) || {}).thumb) {
        const url = thumbUrl(itemDef(id));
        if (url) img.src = url;
        return;
      }
      P3.thumbObserver.observe(img);
    });
  }
  async function loadThumbCache() {
    try {
      const rows = await P0.getAll('meta');
      const byId = new Map(P3.catalog);
      (rows || []).forEach(row => {
        if (!row || !row.value || String(row.id || '').indexOf(THUMB_PREFIX) !== 0) return;
        const id = String(row.id).slice(THUMB_PREFIX.length);
        const def = byId.get(id);
        if (def && row.key === thumbKey(def)) P3.thumbs.set(id, row.value);
      });
      P3.catalog.forEach(def => { if (def && def.thumb) P3.thumbs.set(def.id, def.thumb); });
    } catch (e) { console.warn('[P3] thumbnail cache load failed', e); }
  }
  function iconName(id) { return 'p3-icon-' + id.replace(/[^A-Za-z0-9_-]/g, '_'); }
  function itemDef(id) { return P3.catalog.get(id) || null; }
  function currentItem() { return P3.selected ? (P3.itemById && P3.itemById.get(P3.selected)) : null; }
  function browserOn() { return !$p('lLib') || $p('lLib').checked; }

  async function waitFor(fn, tries) {
    for (let i = 0; i < (tries || 100); i++) {
      try { if (fn()) return true; } catch (_) {}
      await new Promise(r => setTimeout(r, 150));
    }
    return false;
  }

  /* ---------------- data load ---------------- */
  async function loadGround() {
    try {
      const sites = await P0.getAll('sites');
      const s = sites[0] || {};
      P3.groundElevation = isFinite(s.groundElevation) ? s.groundElevation : 0;
      P3.site = s;
    } catch (_) { P3.groundElevation = 0; }
  }

  async function loadCatalog() {
    const rows = await P0.getAll('library');
    P3.catalogRows = rows;
    const map = new Map();
    const seed = (window.ELEMENT_CATALOG && Array.isArray(window.ELEMENT_CATALOG.items))
      ? window.ELEMENT_CATALOG.items : [];
    seed.forEach(it => map.set(it.id, Object.assign({}, it)));
    rows.forEach(r => {
      if (!r || !r.id) return;
      if (r.custom || (r.model && r.model.kind === 'custom')) {
        map.set(r.id, Object.assign({}, r, { custom: true }));
      }
    });
    P3.catalog = map;
    return map;
  }

  async function loadPlaced() {
    try { P3.items = await P0.getAll('placed_items'); } catch (_) { P3.items = []; }
    P3.items = (P3.items || []).filter(x => x && x.id);
    let terms = [];
    try { terms = await P0.getAll('terminals'); } catch (_) {}
    P3.placedTerminals = terms.filter(t => t && String(t.equipmentId || '').startsWith('PL:'));
    try { P3.cables = (await P0.getAll('cables')).filter(c => c && (c.source === 'library' || String(c.id || '').startsWith('CBL:PL'))); } catch (_) { P3.cables = []; }
    rebuildById();
  }

  function featureFor(it) {
    return {
      type: 'Feature', id: it.id,
      geometry: { type: 'Point', coordinates: [it.lon, it.lat, it.z] },
      properties: {
        kind: 'placed', name: it.name, asset_id: it.id, libraryId: it.libraryId,
        status: it.status, groupId: it.groupId || null, locked: !!it.locked,
        visible: it.visible !== false, placed: true, heightOffset: it.heightOffset,
        buildingId: it.buildingId || null, floorId: it.floorId || null, roomId: it.roomId || null,
        floorName: (floorRecord(it.floorId) || {}).name || null,
        role: it.role || null, isRiser: it.role === 'riser',
        localX: it.localX == null ? null : it.localX, localZ: it.localZ == null ? null : it.localZ
      }
    };
  }
  function rebuildById() {
    P3.byId = new Map();
    P3.itemById = new Map();
    P3.items.forEach(it => {
      const f = featureFor(it);
      P3.itemById.set(it.id, it);
      P3.byId.set(it.id, f);
      try { byId.set(it.id, f); } catch (_) {}
    });
  }
  function syncFeature(it) {
    const f = featureFor(it);
    P3.itemById = P3.itemById || new Map();
    P3.itemById.set(it.id, it);
    P3.byId.set(it.id, f);
    try { byId.set(it.id, f); } catch (_) {}
    return f;
  }

  function defaultProps(def) {
    const out = {};
    (def && def.propertiesSchema || []).forEach(p => {
      let v = p.default;
      if (v == null) v = p.type === 'boolean' ? false : p.type === 'number' ? 0 : '';
      out[p.key] = v;
    });
    return out;
  }

  function termLocal(def, idx) {
    const t = (def && def.terminalsSchema || [])[idx] || {};
    return {
      name: t.name || ('PORT-' + (idx + 1)), type: t.type || 'fiber',
      capacity: t.capacity || 1, direction: t.direction || 'bidirectional',
      position: t.position || { x: 0, y: 0, z: 0 }, labelFa: t.labelFa || t.name || ''
    };
  }

  const ROLE_OF_SUB = {
    rack: 'rack', odf: 'odf', switch: 'switch', patch: 'patch', outlet: 'outlet',
    ap: 'ap', camera: 'camera', cctv: 'camera', riser: 'riser', idf: 'idf',
    wall: 'idf', cabinet: 'idf', router: 'switch'
  };
  function makeItem(def, lon, lat, opts) {
    opts = opts || {};
    const id = opts.id || uid('PL:');
    const props = defaultProps(def);
    Object.assign(props, opts.properties || {});
    const floor = floorRecord(opts.floorId);
    const localY = isFinite(opts.localY) ? num(opts.localY, 0) : (isFinite(opts.heightOffset) ? num(opts.heightOffset, 0) : num(def.heightOffset, 0));
    const hOff = floor ? localY : (isFinite(opts.heightOffset) ? opts.heightOffset : num(def.heightOffset, 0));
    const absFloor = floor ? num(floor.elevation, 0) : 0;
    const role = opts.role || (floor ? (ROLE_OF_SUB[def.subcategory] || null) : null);
    const item = {
      id, libraryId: def.id, name: opts.name || def.nameFa || def.nameEn || def.id,
      lon: +lon, lat: +lat, z: P3.groundElevation + absFloor + hOff, heightOffset: hOff,
      rotation: num(opts.rotation, 0), scale: clamp(num(opts.scale, 1), 0.05, 20),
      properties: props, status: opts.status || def.defaultStatus || 'installed',
      groupId: opts.groupId || null, locked: !!opts.locked, visible: opts.visible !== false,
      category: def.category || 'other', subcategory: def.subcategory || '', type: def.category || 'other',
      eqType: def.category || 'other', code: def.code || null, cost: def.cost == null ? null : def.cost,
      height: (def.dims || {}).h || null, dims: def.dims || null,
      buildingId: opts.buildingId || null, floorId: opts.floorId || null, roomId: opts.roomId || null,
      localX: isFinite(opts.localX) ? num(opts.localX, 0) : null,
      localZ: isFinite(opts.localZ) ? num(opts.localZ, 0) : null,
      localY, mount: opts.mount || 'floor', role,
      terminalIds: [], source: opts.source || 'library', createdAt: Date.now(), updatedAt: Date.now(),
      catalogVersion: def.catalogVersion || 1, author: P3.user || 'USR:admin'
    };
    const terms = [];
    (def.terminalsSchema || []).forEach((_, i) => {
      const tl = termLocal(def, i);
      terms.push({
        id: uid('TRM:PL:'), equipmentId: id, name: tl.name, type: tl.type,
        capacity: tl.capacity, direction: tl.direction, position: tl.position,
        status: 'free', used: 0, placed: true
      });
    });
    item.terminalIds = terms.map(t => t.id);
    return { item, terms };
  }

  function itemDims(it) {
    const def = itemDef(it.libraryId) || {};
    const d = def.dims || { w: 1, d: 1, h: 1 };
    return {
      w: num(d.w, 1), d: num(d.d, 1), h: num(d.h, 1),
      w2: num(d.w, 1), d2: num(d.d, 1), h2: num(d.h, 1)
    };
  }

  /* ---------------- shared low-poly kit ---------------- */
  const GEO = {
    box: new THREE.BoxGeometry(1, 1, 1),
    cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 10),
    cyl6: new THREE.CylinderGeometry(0.5, 0.5, 1, 6),
    cone: new THREE.ConeGeometry(0.5, 1, 10),
    cone6: new THREE.ConeGeometry(0.5, 1, 6),
    sph: new THREE.SphereGeometry(0.5, 10, 8),
    torus: new THREE.TorusGeometry(0.5, 0.08, 6, 16)
  };
  const MATS = {};
  function mkMat(name, color, metal, rough, extra) {
    MATS[name] = new THREE.MeshStandardMaterial(Object.assign({
      color, metalness: metal == null ? 0.35 : metal, roughness: rough == null ? 0.55 : rough
    }, extra || {}));
    return MATS[name];
  }
  mkMat('metal', 0xb7c2ce, 0.72, 0.3);
  mkMat('steel', 0x8e9aa8, 0.8, 0.28);
  mkMat('dark', 0x35404d, 0.55, 0.45);
  mkMat('black', 0x1d232b, 0.4, 0.6);
  mkMat('concrete', 0xa9b1bb, 0.05, 0.92);
  mkMat('white', 0xe8edf2, 0.15, 0.65);
  mkMat('glass', 0x69b6d8, 0.2, 0.15, { transparent: true, opacity: 0.42 });
  mkMat('green', 0x2f9e5f, 0.05, 0.9);
  mkMat('leaf', 0x237a4b, 0.02, 0.95);
  mkMat('trunk', 0x6b4f35, 0.02, 1);
  mkMat('accent', 0x031837, 0.5, 0.4);
  mkMat('cyan', 0x22a6b3, 0.4, 0.45);
  mkMat('yellow', 0xffc53d, 0.35, 0.5);
  mkMat('red', 0xff5d6c, 0.35, 0.5);
  mkMat('blue', 0x3f8cff, 0.45, 0.4);
  mkMat('orange', 0xe8742a, 0.35, 0.55);
  mkMat('wood', 0x9b6b3d, 0.03, 0.95);

  const P_ = (g, mat, pos, scale, rot, detail) => ({
    g, mat, pos: pos || [0, 0, 0], scale: scale || [1, 1, 1],
    rot: rot || [0, 0, 0], detail: !!detail
  });
  const boxp = (mat, x, y, z, w, h, d, detail) => P_('box', mat, [x, y, z], [w, h, d], null, detail);
  const cylp = (mat, x, y, z, dia, h, detail, seg) => P_(seg === 6 ? 'cyl6' : 'cyl', mat, [x, y, z], [dia, h, dia], null, detail);
  const conep = (mat, x, y, z, dia, h, detail, seg) => P_(seg === 6 ? 'cone6' : 'cone', mat, [x, y, z], [dia, h, dia], null, detail);
  const sph = (mat, x, y, z, dx, dy, dz, detail) => P_('sph', mat, [x, y, z], [dx, dy, dz], null, detail);

  const BUILDERS = {
    box(d) {
      return [boxp('concrete', 0, d.h / 2, 0, d.w, d.h, d.d)];
    },
    paramBox(d) {
      return [boxp('concrete', 0, d.h / 2, 0, d.w, d.h, d.d),
        boxp('metal', 0, d.h + 0.08, 0, d.w + .3, .16, d.d + .3, true),
        boxp('glass', 0, d.h * .55, d.d / 2 + .02, d.w * .72, d.h * .38, .06, true)];
    },
    building(d) {
      const out = [boxp('concrete', 0, d.h / 2, 0, d.w, d.h, d.d),
        boxp('dark', 0, d.h + .1, 0, d.w + .5, .2, d.d + .5, true)];
      const rows = Math.max(1, Math.round(d.h / 3));
      for (let i = 1; i <= rows; i++) {
        out.push(boxp('glass', 0, i * d.h / (rows + 1), d.d / 2 + .03, d.w * .74, .6, .06, true));
        out.push(boxp('glass', 0, i * d.h / (rows + 1), -d.d / 2 - .03, d.w * .74, .6, .06, true));
      }
      out.push(boxp('dark', 0, 1.05, d.d / 2 + .05, 1.2, 2.1, .08, true));
      return out;
    },
    tower(d) {
      const h = d.h, w = d.w;
      const out = [boxp('concrete', 0, .35, 0, w, .7, w),
        boxp('metal', 0, h * .72, 0, w * .72, .2, w * .72, true),
        boxp('metal', 0, h * .94, 0, w * .5, .16, w * .5, true)];
      const c = w * .31;
      [[-c, -c], [c, -c], [c, c], [-c, c]].forEach(([x, z]) => {
        out.push(cylp('steel', x, h / 2, z, .13, h, false, 6));
      });
      for (let i = 0; i < 5; i++) {
        const y = h * (.16 + i * .17);
        out.push(boxp('steel', 0, y, -c, w * .76, .07, .07, true));
        out.push(boxp('steel', 0, y, c, w * .76, .07, .07, true));
      }
      for (let i = 0; i < 3; i++) out.push(boxp('white', (i - 1) * 1.5, h * .9 + .5, 0, .16, 1.5, .55));
      out.push(sph('red', 0, h + .35, 0, .32, .32, .32, true));
      return out;
    },
    monopole(d) {
      const h = d.h;
      const out = [boxp('concrete', 0, .32, 0, d.w, .64, d.d),
        cylp('metal', 0, h / 2, 0, .34, h),
        boxp('metal', 0, h * .78, 0, 2.2, .2, 2.2, true),
        boxp('metal', 0, h * .93, 0, 1.6, .16, 1.6, true)];
      for (let i = 0; i < 3; i++) out.push(boxp('white', (i - 1) * 1.2, h * .86 + .4, 0, .32, 1.2, .7));
      out.push(sph('red', 0, h + .3, 0, .26, .26, .26, true));
      return out;
    },
    bts(d) {
      const h = d.h;
      return [boxp('concrete', 0, .12, 0, d.w, .24, d.d),
        boxp('white', 0, h * .35, 0, d.w * .82, h * .55, d.d * .82),
        boxp('dark', 0, h * .57, d.d * .41, .9, 1.5, .06, true),
        cylp('metal', d.w * .3, h * .33, -d.d * .25, .22, h * .55),
        boxp('white', d.w * .3, h * .59, -d.d * .25, .22, .75, .55),
        boxp('white', d.w * .3, h * .59, -d.d * .25, .55, .75, .22),
        boxp('blue', -d.w * .3, h * .25, d.d * .4, .55, .8, .08, true)];
    },
    antenna(d) {
      const h = d.h;
      return [boxp('concrete', 0, .12, 0, .7, .24, .7),
        cylp('metal', 0, h * .46, 0, .16, h * .92),
        boxp('metal', 0, h * .68, 0, .12, .12, 1.4, true),
        boxp('white', -.48, h * .72, 0, .18, 1.3, .55),
        boxp('white', .48, h * .72, 0, .18, 1.3, .55),
        P_('cyl', 'white', [0, h * .58, 0], [.7, .12, .7], [Math.PI / 2, 0, 0], true)];
    },
    cabinet(d) {
      const h = d.h;
      return [boxp('concrete', 0, .08, 0, d.w + .18, .16, d.d + .18),
        boxp('metal', 0, h / 2 + .16, 0, d.w, h, d.d),
        boxp('dark', 0, h * .55, d.d / 2 + .01, d.w * .82, h * .72, .04, true),
        boxp('metal', d.w * .35, h * .55, d.d / 2 + .04, .06, .22, .05, true),
        boxp('white', 0, h * .2, d.d / 2 + .035, d.w * .5, .12, .03, true),
        boxp('yellow', -d.w * .35, h * .84, d.d / 2 + .035, .18, .1, .03, true)];
    },
    shelter(d) {
      const h = d.h;
      return [boxp('concrete', 0, .1, 0, d.w + .25, .2, d.d + .25),
        boxp('white', 0, h / 2 + .2, 0, d.w, h, d.d),
        boxp('metal', 0, h + .28, 0, d.w + .35, .18, d.d + .35, true),
        boxp('dark', 0, h * .45, d.d / 2 + .01, d.w * .42, h * .7, .04, true),
        boxp('glass', d.w * .28, h * .58, d.d / 2 + .02, d.w * .22, h * .3, .03, true),
        boxp('metal', d.w * .32, h * .28, -d.d / 2 - .16, .75, .55, .3, true)];
    },
    pole(d) {
      const h = d.h;
      return [boxp('concrete', 0, .12, 0, .55, .24, .55),
        cylp('concrete', 0, h / 2 + .2, 0, .28, h),
        boxp('metal', 0, h * .88, 0, 1.8, .1, .12, true),
        cylp('white', -.7, h * .9, 0, .13, .22, true),
        cylp('white', .7, h * .9, 0, .13, .22, true)];
    },
    powerPole(d) {
      const h = d.h;
      const out = [boxp('concrete', 0, .12, 0, .6, .24, .6),
        cylp('concrete', 0, h / 2 + .2, 0, .3, h),
        boxp('metal', 0, h * .88, 0, 2.5, .12, .12, true),
        boxp('metal', 0, h * .75, 0, 1.8, .1, .1, true)];
      [-.95, 0, .95].forEach(x => out.push(cylp('white', x, h * .92, 0, .16, .26, true)));
      return out;
    },
    manhole(d) {
      const out = [cylp('dark', 0, .055, 0, Math.max(d.w, .8), .11),
        cylp('metal', 0, .115, 0, Math.max(d.w, .8) * .78, .05, true),
        boxp('concrete', 0, -.18, 0, d.w * .96, .36, d.d * .96, true)];
      return out;
    },
    closure(d) {
      const h = d.h;
      return [boxp('dark', 0, h * .12, 0, d.w * 1.15, .24, d.d * 1.15, true),
        cylp('metal', 0, h / 2 + .1, 0, d.w, h),
        cylp('black', 0, h + .12, 0, d.w * .92, .12, true),
        boxp('metal', 0, h * .5, d.d / 2, .12, h * .6, .06, true)];
    },
    wallBox(d) {
      const h = d.h;
      return [boxp('metal', 0, h / 2, 0, d.w, h, d.d),
        boxp('dark', 0, h * .55, d.d / 2 + .01, d.w * .82, h * .7, .04, true)];
    },
    rack(d) {
      const h = d.h, w = d.w, dep = d.d;
      const out = [boxp('dark', 0, h / 2, 0, w, h, dep),
        boxp('metal', 0, h / 2, dep / 2 + .01, w * .9, h * .9, .04, true),
        boxp('glass', 0, h / 2, dep / 2 + .04, w * .82, h * .82, .02, true)];
      for (let i = 1; i < 8; i++) out.push(boxp('dark', 0, i * h / 9, dep / 2 + .06, w * .74, .06, .02, true));
      return out;
    },
    switch(d) {
      const h = Math.max(d.h, .09), w = Math.max(d.w, .44);
      return [boxp('dark', 0, h / 2, 0, w, h, d.d),
        boxp('metal', 0, h / 2, d.d / 2 + .01, w * .92, h * .8, .02, true),
        boxp('green', -w * .35, h * .5, d.d / 2 + .03, .04, .025, .015, true),
        boxp('green', -w * .28, h * .5, d.d / 2 + .03, .04, .025, .015, true)];
    },
    panel(d) {
      const h = Math.max(d.h, .09), w = Math.max(d.w, .48);
      const out = [boxp('dark', 0, h / 2, 0, w, h, d.d),
        boxp('metal', 0, h / 2, d.d / 2 + .01, w * .9, h * .8, .02, true)];
      for (let i = 0; i < 12; i++) out.push(boxp('cyan', -w * .42 + i * w * .075, h * .5, d.d / 2 + .025, .025, .025, .01, true));
      return out;
    },
    ups(d) {
      const h = d.h;
      return [boxp('dark', 0, h / 2, 0, d.w, h, d.d),
        boxp('metal', 0, h * .78, d.d / 2 + .01, d.w * .8, h * .18, .03, true),
        boxp('cyan', 0, h * .78, d.d / 2 + .03, d.w * .35, .1, .02, true),
        boxp('black', 0, .06, 0, d.w * .9, .12, d.d * .9, true)];
    },
    outlet(d) {
      return [boxp('white', 0, d.h / 2, 0, d.w, d.h, d.d),
        boxp('dark', 0, d.h / 2, d.d / 2 + .01, d.w * .55, d.h * .45, .02, true)];
    },
    ap(d) {
      return [cylp('white', 0, d.h / 2, 0, d.w, d.h),
        P_('torus', 'cyan', [0, d.h * .55, 0], [d.w * .7, d.w * .7, d.w * .7], [Math.PI / 2, 0, 0], true)];
    },
    camera(d) {
      return [boxp('metal', 0, d.h * .85, 0, .22, .22, .22, true),
        boxp('white', 0, d.h * .7, .12, d.w, d.h, d.d * 1.4),
        cylp('black', 0, d.h * .7, d.d * .9, .16, .1, true),
        boxp('metal', 0, d.h * .35, -.05, .08, d.h * .7, .08, true)];
    },
    streetLight(d) {
      const h = d.h;
      return [boxp('concrete', 0, .1, 0, .45, .2, .45),
        cylp('metal', 0, h / 2, 0, .18, h),
        boxp('metal', 0, h * .92, .48, .12, .12, 1.0, true),
        boxp('white', 0, h * .95, 1.0, .5, .12, .28, true),
        boxp('yellow', 0, h * .88, 1.0, .38, .04, .2, true)];
    },
    trafficLight(d) {
      const h = d.h;
      return [cylp('metal', 0, h * .55, 0, .12, h * 1.1),
        boxp('black', 0, h * .86, .16, .28, .82, .22),
        sph('red', 0, h * .86 + .24, .3, .1, .1, .1, true),
        sph('yellow', 0, h * .86, .3, .1, .1, .1, true),
        sph('green', 0, h * .86 - .24, .3, .1, .1, .1, true),
        boxp('white', 0, h * .16, .16, .3, .32, .06, true)];
    },
    bench(d) {
      return [boxp('wood', 0, .45, 0, d.w, .1, d.d),
        boxp('wood', 0, .72, -.22, d.w, .35, .08),
        boxp('metal', -d.w * .38, .22, 0, .08, .44, d.d * .8),
        boxp('metal', d.w * .38, .22, 0, .08, .44, d.d * .8)];
    },
    bin(d) {
      return [cylp('metal', 0, d.h / 2, 0, d.w, d.h),
        cylp('dark', 0, d.h + .02, 0, d.w * 1.05, .08, true),
        boxp('dark', 0, d.h * .78, d.w / 2 + .01, d.w * .5, .06, .02, true)];
    },
    bollard(d) {
      return [cylp('metal', 0, d.h / 2, 0, d.w, d.h),
        cylp('yellow', 0, d.h * .8, 0, d.w * 1.05, .09, true)];
    },
    tree(d) {
      const h = d.h;
      return [cylp('trunk', 0, h * .28, 0, .32, h * .56),
        sph('leaf', 0, h * .68, 0, d.w, h * .6, d.d),
        sph('leaf', d.w * .22, h * .58, 0, d.w * .7, h * .4, d.d * .7, true),
        sph('leaf', -d.w * .2, h * .57, d.d * .18, d.w * .65, h * .38, d.d * .65, true)];
    },
    treeConifer(d) {
      const h = d.h;
      return [cylp('trunk', 0, h * .2, 0, .28, h * .4),
        P_('cone6', 'leaf', [0, h * .55, 0], [d.w, h * .55, d.d]),
        P_('cone6', 'leaf', [0, h * .74, 0], [d.w * .78, h * .42, d.d * .78], null, true),
        P_('cone6', 'leaf', [0, h * .9, 0], [d.w * .5, h * .28, d.d * .5], null, true)];
    },
    palm(d) {
      const h = d.h;
      return [cylp('trunk', 0, h * .42, 0, .32, h * .84),
        boxp('leaf', 0, h * .88, 0, d.w, .08, .34),
        boxp('leaf', 0, h * .88, 0, .34, .08, d.d, true),
        P_('cone6', 'leaf', [0, h * .95, 0], [d.w * .9, h * .16, d.d * .9], null, true),
        sph('orange', 0, h * .83, 0, .18, .18, .18, true)];
    },
    fence(d) {
      const w = d.w, h = d.h;
      return [boxp('metal', 0, h / 2, 0, .1, h, .1),
        boxp('metal', w / 2, h / 2, 0, .1, h, .1),
        boxp('metal', -w / 2, h / 2, 0, .1, h, .1),
        boxp('metal', 0, h * .7, 0, w, .06, .06, true),
        boxp('metal', 0, h * .35, 0, w, .06, .06, true)];
    },
    gate(d) {
      const w = d.w, h = d.h;
      const out = [boxp('metal', -w / 2, h / 2, 0, .16, h, .16),
        boxp('metal', w / 2, h / 2, 0, .16, h, .16)];
      for (let i = 0; i < 5; i++) out.push(boxp('metal', -w / 2 + i * w / 4, h * .55, 0, .05, h * .75, .05, true));
      out.push(boxp('metal', 0, h * .78, 0, w, .07, .07, true));
      return out;
    },
    sign(d) {
      const h = d.h;
      return [cylp('metal', 0, h / 2, 0, .12, h),
        boxp('white', 0, h * .82, 0, d.w, h * .28, d.d),
        boxp('blue', 0, h * .84, d.d / 2 + .01, d.w * .86, h * .17, .02, true)];
    },
    busStop(d) {
      const h = d.h, w = d.w, dep = d.d;
      return [boxp('metal', -w * .45, h / 2, 0, .1, h, .1),
        boxp('metal', w * .45, h / 2, 0, .1, h, .1),
        boxp('metal', 0, h + .02, 0, w + .2, .1, dep + .2),
        boxp('glass', 0, h * .55, -dep / 2, w * .92, h * .55, .06, true),
        boxp('wood', 0, .45, dep * .2, w * .72, .08, dep * .45, true),
        boxp('blue', w * .3, h * .72, dep / 2 + .01, .8, .6, .04, true)];
    },
    kiosk(d) {
      const h = d.h;
      return [boxp('concrete', 0, .08, 0, d.w + .2, .16, d.d + .2),
        boxp('white', 0, h / 2 + .16, 0, d.w, h, d.d),
        boxp('metal', 0, h + .25, 0, d.w + .3, .18, d.d + .3, true),
        boxp('glass', 0, h * .6, d.d / 2 + .01, d.w * .62, h * .38, .04, true),
        boxp('dark', 0, h * .3, d.d / 2 + .02, d.w * .42, h * .42, .03, true)];
    },
    transformer(d) {
      const h = d.h;
      return [boxp('concrete', 0, .1, 0, d.w + .3, .2, d.d + .3),
        boxp('metal', 0, h / 2 + .2, 0, d.w, h, d.d),
        boxp('dark', 0, h * .55, d.d / 2 + .01, d.w * .7, h * .5, .04, true),
        cylp('white', -d.w * .3, h + .42, 0, .16, .42, true),
        cylp('white', d.w * .3, h + .42, 0, .16, .42, true),
        boxp('metal', 0, h * .25, -d.d / 2 - .08, d.w * .9, .12, .18, true)];
    },
    hydrant(d) {
      return [cylp('red', 0, d.h / 2, 0, d.w, d.h),
        cylp('red', 0, d.h + .06, 0, d.w * 1.15, .12, true),
        P_('cyl', 'metal', [-d.w * .58, d.h * .55, 0], [.2, .38, .2], [0, 0, Math.PI / 2], true),
        P_('cyl', 'metal', [d.w * .58, d.h * .55, 0], [.2, .38, .2], [0, 0, Math.PI / 2], true)];
    },
    car(d) {
      const out = [boxp('blue', 0, .55, 0, d.w, .65, d.d),
        boxp('glass', 0, .92, 0, d.w * .82, .38, d.d * .55, true)];
      out.push(P_('cyl', 'black', [-d.w * .42, .26, d.d * .3], [.5, .18, .5], [0, 0, Math.PI / 2], true));
      out.push(P_('cyl', 'black', [d.w * .42, .26, d.d * .3], [.5, .18, .5], [0, 0, Math.PI / 2], true));
      out.push(P_('cyl', 'black', [-d.w * .42, .26, -d.d * .3], [.5, .18, .5], [0, 0, Math.PI / 2], true));
      out.push(P_('cyl', 'black', [d.w * .42, .26, -d.d * .3], [.5, .18, .5], [0, 0, Math.PI / 2], true));
      return out;
    },
    truck(d) {
      const out = [boxp('white', 0, 1.1, -d.d * .12, d.w, 2.0, d.d * .72),
        boxp('blue', 0, .95, d.d * .4, d.w * .92, 1.7, d.d * .24),
        boxp('glass', 0, 1.35, d.d * .52, d.w * .7, .55, .04, true)];
      [-d.d * .3, d.d * .32].forEach(z => {
        out.push(P_('cyl', 'black', [-d.w * .47, .42, z], [.58, .2, .58], [0, 0, Math.PI / 2], true));
        out.push(P_('cyl', 'black', [d.w * .47, .42, z], [.58, .2, .58], [0, 0, Math.PI / 2], true));
      });
      return out;
    },
    container(d) {
      const out = [boxp('orange', 0, d.h / 2 + .1, 0, d.w, d.h, d.d),
        boxp('dark', 0, .08, 0, d.w + .1, .16, d.d + .1)];
      for (let i = 1; i < 8; i++) out.push(boxp('dark', -d.w / 2 + i * d.w / 8, d.h / 2 + .1, d.d / 2 + .01, .05, d.h * .8, .03, true));
      return out;
    },
    booth(d) {
      const h = d.h;
      return [boxp('concrete', 0, .08, 0, d.w + .15, .16, d.d + .15),
        boxp('white', 0, h / 2 + .16, 0, d.w, h, d.d),
        boxp('dark', 0, h + .22, 0, d.w + .25, .14, d.d + .25, true),
        boxp('glass', 0, h * .6, d.d / 2 + .01, d.w * .68, h * .38, .04, true),
        boxp('dark', 0, h * .3, d.d / 2 + .02, d.w * .38, h * .5, .03, true)];
    },
    generator(d) {
      const out = [boxp('concrete', 0, .1, 0, d.w + .4, .2, d.d + .4),
        boxp('yellow', 0, d.h / 2 + .2, 0, d.w, d.h, d.d),
        boxp('dark', d.w * .3, d.h * .55, d.d / 2 + .01, d.w * .3, d.h * .35, .03, true),
        cylp('dark', -d.w * .3, d.h + .4, 0, .18, .6, true)];
      out.push(P_('cyl', 'black', [-d.w * .45, .32, d.d * .3], [.48, .16, .48], [0, 0, Math.PI / 2], true));
      out.push(P_('cyl', 'black', [d.w * .45, .32, d.d * .3], [.48, .16, .48], [0, 0, Math.PI / 2], true));
      return out;
    },
    marker(d) {
      return [cylp('orange', 0, d.h / 2, 0, .1, d.h),
        boxp('white', 0, d.h * .86, 0, .35, .22, .04, true)];
    },
    riser(d) {
      return [cylp('metal', 0, d.h / 2, 0, .26, d.h),
        cylp('orange', 0, d.h * .85, 0, .32, .12, true),
        boxp('concrete', 0, .06, 0, .55, .12, .55, true)];
    },
    ductBank(d) {
      const out = [boxp('concrete', 0, d.h / 2, 0, d.w, d.h, d.d)];
      [.28, .52, .76].forEach(f => out.push(
        P_('cyl', 'orange', [0, d.h * f, d.d / 2 + .02], [.18, d.d, .18], [Math.PI / 2, 0, 0], true)
      ));
      out.push(boxp('yellow', 0, d.h + .03, 0, d.w * .9, .05, .1, true));
      return out;
    },
    microwave(d) {
      const h = d.h;
      return [boxp('concrete', 0, .1, 0, .75, .2, .75),
        cylp('metal', 0, h * .46, 0, .17, h * .92),
        P_('cyl', 'white', [0, h * .82, .24], [d.w, .16, d.w], [Math.PI / 2, 0, 0], true),
        boxp('metal', 0, h * .64, 0, .08, .08, .55, true),
        boxp('dark', 0, h * .3, .12, .32, .22, .14, true)];
    },
    rru(d) {
      const out = [boxp('metal', 0, d.h / 2, 0, d.w, d.h, d.d),
        boxp('dark', 0, d.h * .5, d.d / 2 + .01, d.w * .78, d.h * .7, .03, true),
        boxp('cyan', 0, d.h * .82, d.d / 2 + .02, d.w * .4, .05, .02, true)];
      for (let i = 0; i < 4; i++) out.push(boxp('metal', -d.w * .4 + i * d.w * .26, d.h * .18, d.d / 2 + .03, .04, d.h * .4, .04, true));
      return out;
    },
    router(d) {
      const h = Math.max(d.h, .09);
      const out = [boxp('dark', 0, h / 2, 0, d.w, h, d.d),
        boxp('metal', 0, h / 2, d.d / 2 + .01, d.w * .9, h * .55, .02, true),
        boxp('green', d.w * .28, h * .5, d.d / 2 + .025, .035, .025, .01, true),
        boxp('cyan', d.w * .18, h * .5, d.d / 2 + .025, .035, .025, .01, true)];
      out.push(cylp('black', -d.w * .35, h + .18, 0, .035, .36, true));
      out.push(cylp('black', d.w * .35, h + .18, 0, .035, .36, true));
      return out;
    },
    server(d) {
      const h = Math.max(d.h, .09);
      const out = [boxp('dark', 0, h / 2, 0, d.w, h, d.d),
        boxp('metal', 0, h / 2, d.d / 2 + .01, d.w * .86, h * .7, .02, true)];
      for (let i = 0; i < 5; i++) out.push(boxp('black', -d.w * .32 + i * d.w * .16, h * .5, d.d / 2 + .025, .1, .025, .01, true));
      return out;
    },
    pdu(d) {
      const h = Math.max(d.h, .09);
      const out = [boxp('dark', 0, h / 2, 0, d.w, h, d.d),
        boxp('metal', 0, h / 2, d.d / 2 + .01, d.w * .92, h * .65, .02, true)];
      for (let i = 0; i < 7; i++) out.push(boxp('black', -d.w * .4 + i * d.w * .13, h * .5, d.d / 2 + .025, .055, .035, .01, true));
      return out;
    },
    streetLightDouble(d) {
      const h = d.h;
      return [boxp('concrete', 0, .1, 0, .5, .2, .5),
        cylp('metal', 0, h / 2, 0, .2, h),
        boxp('metal', 0, h * .92, 0, 2.2, .1, .12, true),
        boxp('white', -1.0, h * .95, 0, .62, .12, .32, true),
        boxp('white', 1.0, h * .95, 0, .62, .12, .32, true),
        boxp('yellow', -1.0, h * .88, 0, .44, .04, .22, true),
        boxp('yellow', 1.0, h * .88, 0, .44, .04, .22, true)];
    },
    streetLightPark(d) {
      const h = d.h;
      return [boxp('concrete', 0, .08, 0, .42, .16, .42),
        cylp('metal', 0, h * .48, 0, .16, h * .96),
        boxp('metal', 0, h * .93, 0, .4, .08, .4, true),
        sph('white', 0, h * .98, 0, .62, .56, .62, true),
        sph('yellow', 0, h * .98, 0, .4, .36, .4, true)];
    },
    streetLightDecor(d) {
      const h = d.h;
      return [boxp('concrete', 0, .08, 0, .46, .16, .46),
        cylp('dark', 0, h * .48, 0, .18, h * .96),
        boxp('metal', 0, h * .92, 0, .5, .08, .5, true),
        boxp('white', 0, h * .82, 0, .42, .25, .42, true),
        sph('yellow', 0, h * .82, 0, .3, .22, .3, true),
        conep('metal', 0, h * .99, 0, .5, .18, true)];
    },
    trafficPed(d) {
      const h = d.h;
      return [cylp('metal', 0, h * .5, 0, .11, h),
        boxp('black', 0, h * .85, .14, .24, .38, .18),
        sph('red', 0, h * .92, .24, .075, .075, .075, true),
        sph('green', 0, h * .8, .24, .075, .075, .075, true),
        boxp('white', 0, h * .28, .14, .18, .26, .06, true),
        cylp('yellow', .15, h * .24, .14, .08, .06, true)];
    },
    bikeRack(d) {
      const out = [];
      [-d.w * .28, d.w * .28].forEach(x => {
        out.push(cylp('metal', x, d.h * .45, -d.d * .25, .08, d.h * .9, false, 6));
        out.push(cylp('metal', x, d.h * .45, d.d * .25, .08, d.h * .9, false, 6));
        out.push(boxp('metal', x, d.h * .9, 0, .08, .08, d.d * .5, true));
      });
      return out;
    },
    planter(d) {
      return [boxp('concrete', 0, d.h * .4, 0, d.w, d.h * .8, d.d),
        boxp('trunk', 0, d.h * .82, 0, d.w * .82, .08, d.d * .82, true),
        sph('leaf', 0, d.h * 1.05, 0, d.w * .9, d.h * .45, d.d * .9, true),
        sph('leaf', d.w * .2, d.h * .98, .1, d.w * .55, d.h * .32, d.d * .55, true)];
    },
    taxiStand(d) {
      const h = d.h, w = d.w;
      return [boxp('metal', -w * .42, h / 2, 0, .1, h, .1),
        boxp('metal', w * .42, h / 2, 0, .1, h, .1),
        boxp('metal', 0, h + .02, 0, w + .2, .1, d.d + .2),
        boxp('blue', 0, h * .84, d.d / 2 + .01, w * .9, h * .18, .05, true),
        boxp('white', 0, h * .84, d.d / 2 + .04, w * .66, h * .1, .02, true),
        boxp('wood', 0, .45, 0, w * .7, .08, d.d * .5, true)];
    },
    flagPole(d) {
      const h = d.h;
      return [boxp('concrete', 0, .08, 0, .5, .16, .5),
        cylp('metal', 0, h / 2, 0, .14, h),
        boxp('blue', .62, h * .82, 0, 1.2, .7, .04, true),
        boxp('white', .62, h * .82, .02, 1.0, .1, .02, true)];
    },
    pergola(d) {
      const out = [boxp('concrete', 0, .06, 0, d.w, .12, d.d)];
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sz]) => out.push(
        boxp('wood', sx * d.w * .42, d.h / 2, sz * d.d * .42, .16, d.h, .16)
      ));
      out.push(boxp('wood', 0, d.h * .94, -d.d * .42, d.w, .14, .16, true));
      out.push(boxp('wood', 0, d.h * .94, d.d * .42, d.w, .14, .16, true));
      for (let i = 0; i < 5; i++) out.push(boxp('wood', -d.w * .38 + i * d.w * .19, d.h, 0, .08, .08, d.d, true));
      return out;
    },
    warehouse(d) {
      const out = [boxp('concrete', 0, .12, 0, d.w + .4, .24, d.d + .4),
        boxp('metal', 0, d.h * .48, 0, d.w, d.h, d.d),
        P_('box', 'dark', [0, d.h * .9, -d.d * .28], [d.w * .52, .1, d.d * .62], [.22, 0, 0], true),
        P_('box', 'dark', [0, d.h * .9, d.d * .28], [d.w * .52, .1, d.d * .62], [-.22, 0, 0], true),
        boxp('dark', 0, d.h * .3, d.d / 2 + .01, d.w * .32, d.h * .58, .06, true),
        boxp('white', 0, d.h * .72, d.d / 2 + .02, d.w * .18, .12, .04, true)];
      return out;
    },
    canopy(d) {
      const out = [];
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sz]) => out.push(
        boxp('metal', sx * d.w * .4, d.h * .45, sz * d.d * .38, .14, d.h * .9, .14)
      ));
      out.push(boxp('white', 0, d.h * .94, 0, d.w, .12, d.d, true));
      out.push(boxp('metal', 0, d.h * .99, 0, d.w + .2, .06, d.d + .2, true));
      return out;
    },
    parking(d) {
      const out = [boxp('dark', 0, .045, 0, d.w, .09, d.d),
        boxp('concrete', 0, .02, 0, d.w * .94, .04, d.d * .9, true)];
      for (let i = 1; i < 6; i++) out.push(boxp('white', -d.w * .42 + i * d.w * .17, .085, 0, .06, .01, d.d * .62, true));
      out.push(boxp('white', 0, .085, 0, d.w * .82, .01, .06, true));
      return out;
    },
    waterTank(d) {
      const h = d.h, r = Math.min(d.w, d.d) * .45;
      const out = [cylp('white', 0, h * .55, 0, r * 2, h * .72),
        sph('white', 0, h * .93, 0, r * 2, h * .2, r * 2, true),
        cylp('metal', 0, h * .18, 0, r * 2.15, .12, true)];
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sz]) => out.push(
        cylp('steel', sx * r * .7, h * .18, sz * r * .7, .1, h * .36, false, 6)
      ));
      for (let i = 0; i < 4; i++) out.push(boxp('metal', r + .12, h * .35 + i * h * .12, 0, .08, .04, .5, true));
      return out;
    },
    pumpHouse(d) {
      const h = d.h;
      return [boxp('concrete', 0, .08, 0, d.w + .2, .16, d.d + .2),
        boxp('white', 0, h * .5 + .16, 0, d.w, h, d.d),
        boxp('metal', 0, h + .22, 0, d.w + .25, .14, d.d + .25, true),
        boxp('dark', 0, h * .32, d.d / 2 + .01, d.w * .34, h * .6, .05, true),
        cylp('steel', -d.w * .32, h * .35, -d.d / 2 - .12, .16, .7, true)];
    },
    guardTower(d) {
      const h = d.h;
      const out = [boxp('concrete', 0, .08, 0, d.w + .2, .16, d.d + .2)];
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sz]) => out.push(
        cylp('steel', sx * d.w * .32, h * .32, sz * d.d * .32, .1, h * .64, false, 6)
      ));
      out.push(boxp('white', 0, h * .72, 0, d.w * .72, h * .28, d.d * .72));
      out.push(boxp('glass', 0, h * .75, d.d * .37, d.w * .5, h * .16, .03, true));
      out.push(boxp('dark', 0, h * .9, 0, d.w * .84, .1, d.d * .84, true));
      return out;
    },
    shrub(d) {
      return [sph('leaf', 0, d.h * .5, 0, d.w, d.h, d.d),
        sph('leaf', d.w * .22, d.h * .4, d.d * .15, d.w * .6, d.h * .6, d.d * .6, true),
        sph('leaf', -d.w * .2, d.h * .42, -d.d * .12, d.w * .55, d.h * .55, d.d * .55, true)];
    },
    hedge(d) {
      const out = [boxp('leaf', 0, d.h * .5, 0, d.w, d.h, d.d)];
      for (let i = 0; i < 5; i++) out.push(sph('leaf', -d.w * .4 + i * d.w * .2, d.h * .55, 0, d.w * .28, d.h * .68, d.d * .8, true));
      return out;
    },
    flowerBed(d) {
      const out = [boxp('concrete', 0, d.h * .4, 0, d.w, d.h * .8, d.d),
        boxp('trunk', 0, d.h * .82, 0, d.w * .9, .06, d.d * .9, true)];
      const cols = ['red', 'yellow', 'white', 'leaf'];
      for (let i = 0; i < 10; i++) out.push(sph(cols[i % 4], -d.w * .36 + (i % 5) * d.w * .18, d.h * .92, -d.d * .22 + Math.floor(i / 5) * d.d * .42, .16, .14, .16, true));
      return out;
    },
    grassPatch(d) {
      return [boxp('green', 0, .03, 0, d.w, .06, d.d),
        boxp('leaf', 0, .065, 0, d.w * .88, .01, d.d * .88, true)];
    },
    rock(d) {
      return [P_('sph', 'concrete', [0, d.h * .42, 0], [d.w, d.h * .9, d.d], [.18, .4, .1]),
        P_('sph', 'concrete', [d.w * .28, d.h * .28, .1], [d.w * .5, d.h * .5, d.d * .5], [0, 1, .2], true)];
    },
    pump(d) {
      const out = [boxp('dark', 0, .08, 0, d.w + .2, .16, d.d + .2),
        cylp('blue', 0, d.h * .48, 0, d.w * .55, d.h * .55),
        cylp('steel', 0, d.h * .72, 0, d.w * .4, d.h * .25, true),
        boxp('metal', d.w * .4, d.h * .38, 0, .16, d.h * .5, .16, true),
        boxp('red', -d.w * .35, d.h * .58, d.d * .3, .12, .3, .12, true)];
      return out;
    },
    gasRegulator(d) {
      const out = [boxp('metal', 0, d.h * .5, 0, d.w * .72, d.h, d.d * .7),
        boxp('yellow', 0, d.h * .78, d.d * .36, d.w * .5, .12, .03, true),
        cylp('steel', -d.w * .5, d.h * .35, 0, .14, d.h * .7, true),
        cylp('steel', d.w * .5, d.h * .35, 0, .14, d.h * .7, true),
        boxp('dark', 0, d.h * .2, d.d * .2, .3, .12, .3, true)];
      return out;
    },
    valveChamber(d) {
      return [boxp('concrete', 0, d.h * .32, 0, d.w, d.h * .64, d.d),
        boxp('metal', 0, d.h * .68, 0, d.w * .82, .06, d.d * .82, true),
        cylp('red', 0, d.h * .82, 0, .22, .28, true),
        boxp('metal', 0, d.h * .82, 0, .5, .05, .1, true)];
    },
    dieselTank(d) {
      const h = d.h;
      return [P_('cyl', 'yellow', [0, h * .55, 0], [d.w, d.d * .9, d.w], [Math.PI / 2, 0, 0]),
        boxp('concrete', 0, .08, 0, d.w + .3, .16, d.d + .3),
        boxp('dark', 0, .3, 0, d.w * .8, .2, d.d * .8, true),
        cylp('metal', 0, h * .55, d.d * .55, .12, .5, true),
        cylp('red', 0, h * .78, 0, .16, .3, true)];
    },
    van(d) {
      const out = [boxp('white', 0, d.h * .62, d.d * .12, d.w, d.h * .55, d.d * .7),
        boxp('blue', 0, d.h * .48, -d.d * .34, d.w * .94, d.h * .42, d.d * .25),
        boxp('glass', 0, d.h * .7, -d.d * .45, d.w * .72, d.h * .2, .04, true)];
      [-d.d * .32, d.d * .32].forEach(z => {
        out.push(P_('cyl', 'black', [-d.w * .48, .35, z], [.56, .18, .56], [0, 0, Math.PI / 2], true));
        out.push(P_('cyl', 'black', [d.w * .48, .35, z], [.56, .18, .56], [0, 0, Math.PI / 2], true));
      });
      return out;
    },
    bus(d) {
      const out = [boxp('blue', 0, d.h * .5, 0, d.w, d.h * .72, d.d),
        boxp('white', 0, d.h * .62, d.d / 2 + .01, d.w * .92, d.h * .22, .04, true),
        boxp('glass', 0, d.h * .45, -d.d / 2 - .01, d.w * .86, d.h * .25, .03, true)];
      for (let i = 0; i < 4; i++) out.push(boxp('glass', 0, d.h * .62, d.d / 2 + .04, d.w * .18, d.h * .16, .02, true));
      [-d.d * .32, d.d * .32].forEach(z => {
        out.push(P_('cyl', 'black', [-d.w * .47, .38, z], [.62, .2, .62], [0, 0, Math.PI / 2], true));
        out.push(P_('cyl', 'black', [d.w * .47, .38, z], [.62, .2, .62], [0, 0, Math.PI / 2], true));
      });
      return out;
    },
    motorcycle(d) {
      return [P_('torus', 'black', [0, .32, -d.d * .3], [.62, .62, .62], [0, Math.PI / 2, 0], true),
        P_('torus', 'black', [0, .32, d.d * .3], [.62, .62, .62], [0, Math.PI / 2, 0], true),
        boxp('red', 0, .55, 0, d.w * .5, .2, d.d * .45),
        boxp('black', 0, .7, -d.d * .05, .22, .1, .5, true),
        boxp('metal', 0, .48, d.d * .3, .06, .5, .06, true)];
    },
    bicycle(d) {
      return [P_('torus', 'black', [0, .35, -d.d * .28], [.7, .7, .7], [0, Math.PI / 2, 0], true),
        P_('torus', 'black', [0, .35, d.d * .28], [.7, .7, .7], [0, Math.PI / 2, 0], true),
        boxp('blue', 0, .55, 0, .05, .05, d.d * .48, true),
        boxp('blue', 0, .45, 0, .05, .3, .05, true),
        boxp('black', 0, .68, -d.d * .06, .1, .05, .32, true)];
    },
    trailer(d) {
      const out = [boxp('metal', 0, .45, 0, d.w, .12, d.d),
        boxp('white', 0, d.h * .55, 0, d.w * .92, d.h * .5, d.d * .82),
        boxp('dark', 0, .2, 0, d.w * .8, .12, d.d * .8, true)];
      [-d.d * .26, d.d * .26].forEach(z => {
        out.push(P_('cyl', 'black', [-d.w * .48, .3, z], [.55, .18, .55], [0, 0, Math.PI / 2], true));
        out.push(P_('cyl', 'black', [d.w * .48, .3, z], [.55, .18, .55], [0, 0, Math.PI / 2], true));
      });
      return out;
    },
    barrier(d) {
      const out = [boxp('metal', -d.w * .42, d.h * .5, 0, .1, d.h, .1),
        boxp('metal', d.w * .42, d.h * .5, 0, .1, d.h, .1),
        boxp('red', 0, d.h * .72, 0, d.w, .18, .1, true)];
      for (let i = 0; i < 4; i++) out.push(boxp(i % 2 ? 'white' : 'red', -d.w * .36 + i * d.w * .24, d.h * .72, 0, d.w * .16, .18, .12, true));
      return out;
    },
    trafficCone(d) {
      return [boxp('orange', 0, .04, 0, d.w, .08, d.d),
        conep('orange', 0, d.h * .5, 0, d.w * .72, d.h * .9, false, 6),
        P_('cyl', 'white', [0, d.h * .48, 0], [d.w * .48, .1, d.w * .48], null, true)];
    },
    constructionFence(d) {
      const out = [boxp('orange', 0, d.h * .5, 0, d.w, d.h, .06),
        boxp('metal', -d.w * .48, d.h * .5, 0, .08, d.h, .1),
        boxp('metal', d.w * .48, d.h * .5, 0, .08, d.h, .1)];
      for (let i = 0; i < 4; i++) out.push(boxp('white', -d.w * .36 + i * d.w * .24, d.h * .62, .04, d.w * .14, .12, .02, true));
      return out;
    },
    emergencyPhone(d) {
      const h = d.h;
      return [cylp('metal', 0, h * .5, 0, .16, h),
        boxp('blue', 0, h * .78, .12, .42, .58, .18),
        boxp('white', 0, h * .82, .22, .3, .18, .02, true),
        boxp('white', 0, h * .12, .12, .25, .18, .05, true)];
    },
    cctvPole(d) {
      const h = d.h;
      return [boxp('concrete', 0, .08, 0, .5, .16, .5),
        cylp('metal', 0, h * .5, 0, .18, h),
        boxp('metal', 0, h * .92, .4, .1, .1, .8, true),
        boxp('white', 0, h * .88, .78, .22, .22, .38, true),
        cylp('black', 0, h * .88, 1.0, .14, .1, true),
        boxp('dark', 0, h * .78, .78, .28, .18, .04, true)];
    }
  };

  function partsFor(def) {
    const d = (def && def.dims) || { w: 1, d: 1, h: 1 };
    const model = (def && def.model) || {};
    const params = model.params || (def && def.builderParams) || {};
    const f = BUILDERS[model.builder || (def && def.builder) || 'box'] || BUILDERS.box;
    try { return f(d, params, def) || []; } catch (e) { console.warn('[P3] builder failed', def && def.id, e); return [boxp('concrete', 0, d.h / 2, 0, d.w, d.h, d.d)]; }
  }


  /* ---------------- scene roots and 2D layers ---------------- */
  function sceneRoots() {
    if (P3.batRoot && P3.batRoot.parent) return;
    if (typeof world === 'undefined' || typeof THREE === 'undefined') return;
    P3.batRoot = P3.batRoot || new THREE.Group();
    P3.customRoot = P3.customRoot || new THREE.Group();
    P3.cableRoot = P3.cableRoot || new THREE.Group();
    P3.ghostRoot = P3.ghostRoot || new THREE.Group();
    P3.proxyRoot = P3.proxyRoot || new THREE.Group();
    [P3.batRoot, P3.customRoot, P3.cableRoot, P3.ghostRoot, P3.proxyRoot].forEach(g => { if (!g.parent) world.add(g); });
    P3.batRoot.name = 'P3:instances';
    P3.customRoot.name = 'P3:custom';
    P3.cableRoot.name = 'P3:cables';
    P3.ghostRoot.name = 'P3:ghost';
    P3.proxyRoot.name = 'P3:proxy';
  }
  function clearGroup(g) {
    if (!g) return;
    while (g.children.length) g.remove(g.children[0]);
  }
  function worldOf(lon, lat, y) {
    try { const p = ll2loc(lon, lat); return new THREE.Vector3(p[0], y || 0, p[1]); }
    catch (_) { return new THREE.Vector3(0, y || 0, 0); }
  }
  function llOf(x, z) {
    try { return loc2ll(x, z); } catch (_) { return [0, 0]; }
  }
  function addImageSafe(name, url) {
    if (!map || !map.hasImage || map.hasImage(name)) return;
    const img = new Image();
    img.onload = () => { try { if (!map.hasImage(name)) map.addImage(name, img); } catch (_) {} };
    img.onerror = () => {};
    img.src = url;
  }
  function ensureMapLayers() {
    if (!map || !map.getStyle || !map.getStyle()) return false;
    sceneRoots();
    P3.catalog.forEach(def => addImageSafe(iconName(def.id), symbolUrl(def)));
    addImageSafe('p3-icon-custom', symbolUrl({ symbol: { svg: DEFAULT_SYMBOL } }));
    try {
      if (!map.getSource('placed')) map.addSource('placed', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      if (!map.getSource('placed-ghost')) map.addSource('placed-ghost', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      if (!map.getSource('placed-cable')) map.addSource('placed-cable', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      if (!map.getLayer('placed-cable-line')) map.addLayer({
        id: 'placed-cable-line', type: 'line', source: 'placed-cable',
        paint: { 'line-color': '#22a6b3', 'line-width': 2.2, 'line-dasharray': [1.4, 1.2], 'line-opacity': .95 }
      });
      if (!map.getLayer('placed-halo')) map.addLayer({
        id: 'placed-halo', type: 'circle', source: 'placed',
        filter: ['==', ['get', 'selected'], true],
        paint: { 'circle-radius': 6, 'circle-color': '#ffe600', 'circle-opacity': .22, 'circle-stroke-width': 1.3, 'circle-stroke-color': '#ffe600', 'circle-stroke-opacity': .8 }
      });
      if (!map.getLayer('placed-sym')) map.addLayer({
        id: 'placed-sym', type: 'symbol', source: 'placed',
        filter: ['!=', ['get', 'selected'], true],
        layout: {
          'icon-image': ['get', 'icon'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 12, .16, 15, .25, 18, .42],
          'icon-anchor': 'bottom', 'icon-allow-overlap': true, 'icon-ignore-placement': true
        },
        paint: { 'icon-opacity': .98 },
        minzoom: 11
      });
      /* Selected items get their own symbol layer: MapLibre allows only one
         top-level zoom interpolate in icon-size, so the two sizes cannot share a layer. */
      if (!map.getLayer('placed-sym-sel')) map.addLayer({
        id: 'placed-sym-sel', type: 'symbol', source: 'placed',
        filter: ['==', ['get', 'selected'], true],
        layout: {
          'icon-image': ['get', 'icon'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 12, .21, 15, .33, 18, .56],
          'icon-anchor': 'bottom', 'icon-allow-overlap': true, 'icon-ignore-placement': true
        },
        paint: { 'icon-opacity': 1 },
        minzoom: 11
      });
      if (!map.getLayer('placed-label')) map.addLayer({
        id: 'placed-label', type: 'symbol', source: 'placed',
        layout: {
          'text-field': ['get', 'name'], 'text-size': 10, 'text-offset': [0, .95],
          'text-anchor': 'top', 'text-allow-overlap': true, 'text-ignore-placement': true
        },
        paint: { 'text-opacity': .96, 'text-color': '#dce6f2', 'text-halo-color': '#031837', 'text-halo-width': 1.4 }, minzoom: 15.8
      });
      if (!map.getLayer('placed-ghost')) map.addLayer({
        id: 'placed-ghost', type: 'symbol', source: 'placed-ghost',
        layout: {
          'icon-image': ['get', 'icon'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 12, .16, 15, .25, 18, .42],
          'icon-anchor': 'bottom', 'icon-allow-overlap': true, 'icon-ignore-placement': true
        },
        paint: { 'icon-opacity': .48 }
      });
      P3.layersReady = true;
      update2D();
      return true;
    } catch (e) {
      console.warn('[P3] 2D layer setup failed', e);
      return false;
    }
  }

  function placedFeatures() {
    return P3.items.filter(it => it && it.visible !== false && inP3Scope(it)).map(it => ({
      type: 'Feature', id: it.id,
      geometry: { type: 'Point', coordinates: [it.lon, it.lat] },
      properties: {
        id: it.id, name: it.name, icon: iconName(it.libraryId), selected: P3.selected === it.id,
        status: it.status, groupId: it.groupId || '', locked: !!it.locked,
        buildingId: it.buildingId || null, floorId: it.floorId || null,
        floorName: (floorRecord(it.floorId) || {}).name || null, role: it.role || null
      }
    }));
  }
  function update2D() {
    if (!P3.layersReady || !map || !map.getSource) return;
    try {
      const src = map.getSource('placed');
      if (src) src.setData({ type: 'FeatureCollection', features: placedFeatures() });
      const csrc = map.getSource('placed-cable');
      if (csrc) csrc.setData({
        type: 'FeatureCollection',
        features: P3.cables.filter(c => c.route && c.route.coordinates).map(c => ({
          type: 'Feature', id: c.id, geometry: c.route,
          properties: { id: c.id, name: c.name || 'کابل' }
        }))
      });
      const gsrc = map.getSource('placed-ghost');
      if (gsrc) {
        if (P3.armed && P3.hover && P3.hover.lon != null) {
          gsrc.setData({
            type: 'FeatureCollection', features: [{
              type: 'Feature', geometry: { type: 'Point', coordinates: [P3.hover.lon, P3.hover.lat] },
              properties: { icon: iconName(P3.armed.libId) }
            }]
          });
        } else gsrc.setData({ type: 'FeatureCollection', features: [] });
      }
      const vis = browserOn() ? 'visible' : 'none';
      ['placed-cable-line', 'placed-halo', 'placed-sym', 'placed-sym-sel', 'placed-label', 'placed-ghost'].forEach(id => {
        if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', vis);
      });
    } catch (_) {}
  }

  /* ---------------- 3D instancing ---------------- */
  function partsForItem(it) {
    const def = itemDef(it.libraryId);
    if (!def) return [];
    return partsFor(def);
  }
  function itemMatrix(it, out) {
    const p = worldOf(it.lon, it.lat, itemFloorY(it));
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), num(it.rotation, 0) * D2R);
    const s = Math.max(0.05, num(it.scale, 1));
    return (out || new THREE.Matrix4()).compose(p, q, new THREE.Vector3(s, s, s));
  }
  function localMatrix(part) {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(part.rot[0] || 0, part.rot[1] || 0, part.rot[2] || 0));
    return new THREE.Matrix4().compose(
      new THREE.Vector3(part.pos[0] || 0, part.pos[1] || 0, part.pos[2] || 0), q,
      new THREE.Vector3(part.scale[0] || 1, part.scale[1] || 1, part.scale[2] || 1)
    );
  }
  function inP3Scope(it) {
    if (!P3.scope) return true;
    if (!it || !it.floorId) return true; /* OSP / outdoor library items stay visible */
    if (it.buildingId !== P3.scope.buildingId) return false;
    return !P3.scope.floors || P3.scope.floors.has(it.floorId);
  }
  function refresh3D() {
    sceneRoots();
    if (!P3.batRoot) return;
    clearGroup(P3.batRoot);
    clearGroup(P3.customRoot);
    P3.batches = [];
    const buckets = new Map();
    P3.items.forEach(it => {
      if (!it || it.visible === false || !inP3Scope(it)) return;
      const def = itemDef(it.libraryId);
      if (!def) return;
      if (def.custom) { renderCustomItem(it, def); return; }
      const parts = partsFor(def);
      const im = itemMatrix(it);
      parts.forEach((part, pi) => {
        if (!part || !part.g) return;
        const key = def.id + '|' + part.g + '|' + part.mat + '|' + (part.detail ? 'd' : 'n');
        let b = buckets.get(key);
        if (!b) { b = { key, g: part.g, mat: part.mat, detail: part.detail, ids: [], mats: [] }; buckets.set(key, b); }
        const m = im.clone().multiply(localMatrix(part));
        b.ids.push(it.id); b.mats.push(m);
      });
    });
    buckets.forEach(b => {
      const geo = GEO[b.g];
      const mat = MATS[b.mat] || MATS.metal;
      if (!geo) return;
      try {
        const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, b.mats.length));
        b.mats.forEach((m, i) => mesh.setMatrixAt(i, m));
        mesh.count = b.mats.length;
        mesh.instanceMatrix.needsUpdate = true;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        /* Three.js r128 has no InstancedMesh bounding sphere; culling from the
           group origin hides instances placed anywhere else in the city. */
        mesh.frustumCulled = false;
        mesh.userData.p3Ids = b.ids;
        mesh.userData.p3Detail = !!b.detail;
        P3.batRoot.add(mesh);
        P3.batches.push(mesh);
      } catch (e) { console.warn('[P3] instance batch failed', e); }
    });
    P3.batRoot.visible = browserOn();
    P3.customRoot.visible = browserOn();
    P3.cableRoot.visible = browserOn();
    updateLOD();
    highlightSelected();
  }

  function renderCustomItem(it, def) {
    if (!P3.customRoot) return;
    const cached = P3.modelCache.get(def.id);
    if (!cached || !cached.object) {
      const d = itemDims(it);
      const ph = new THREE.Mesh(GEO.box, MATS.accent);
      ph.scale.set(d.w, d.h, d.d);
      ph.position.set(0, d.h / 2, 0);
      const g = new THREE.Group(); g.add(ph);
      g.position.copy(worldOf(it.lon, it.lat, itemFloorY(it)));
      g.rotation.y = num(it.rotation, 0) * D2R;
      g.scale.setScalar(Math.max(0.05, num(it.scale, 1)));
      g.userData.p3Id = it.id;
      ph.userData.p3Id = it.id;
      P3.customRoot.add(g);
      loadCustomModel(def).then(() => refresh3D()).catch(() => {});
      return;
    }
    try {
      const g = cached.object.clone(true);
      g.traverse(o => { if (o.isMesh) { o.userData.p3Id = it.id; o.castShadow = true; o.receiveShadow = true; } });
      g.position.copy(worldOf(it.lon, it.lat, itemFloorY(it)));
      g.rotation.y = num(it.rotation, 0) * D2R;
      g.scale.setScalar(Math.max(0.05, num(it.scale, 1)));
      g.userData.p3Id = it.id;
      P3.customRoot.add(g);
    } catch (e) { console.warn('[P3] custom render failed', e); }
  }

  function updateLOD() {
    if (!P3.batches.length) return;
    let dist = 0;
    try { dist = cam.position.distanceTo(ctl.target); } catch (_) { dist = 0; }
    const hideDetail = dist > 2600;
    P3.batches.forEach(m => { if (m.userData.p3Detail) m.visible = !hideDetail; });
    P3.lodHidden = hideDetail;
  }

  function pickTargets() {
    const out = P3.batches.slice();
    if (P3.customRoot) P3.customRoot.children.forEach(g => { if (g.userData && g.userData.p3Id) out.push(g); });
    return out;
  }
  function resolveHit(h) {
    if (!h) return null;
    let o = h.object;
    while (o) {
      if (o.userData && o.userData.p3Ids && h.instanceId != null) {
        const id = o.userData.p3Ids[h.instanceId];
        if (id) return id;
      }
      if (o.userData && o.userData.p3Id) return o.userData.p3Id;
      o = o.parent;
    }
    return null;
  }

  function highlightSelected() {
    if (P3.selObj && P3.selObj.parent) P3.selObj.parent.remove(P3.selObj);
    P3.selObj = null;
    const it = currentItem();
    if (!it) return;
    const d = itemDims(it);
    const s = Math.max(0.05, num(it.scale, 1));
    const geo = new THREE.EdgesGeometry(new THREE.BoxGeometry(d.w * s + .25, d.h * s + .25, d.d * s + .25));
    const mat = new THREE.LineBasicMaterial({ color: 0xffe600, transparent: true, opacity: .95, depthTest: false });
    const ln = new THREE.LineSegments(geo, mat);
    const p = worldOf(it.lon, it.lat, itemFloorY(it) + d.h * s / 2);
    ln.position.copy(p);
    ln.rotation.y = num(it.rotation, 0) * D2R;
    ln.renderOrder = 990;
    ln.userData.p3Id = it.id;
    sceneRoots();
    (P3.proxyRoot || world).add(ln);
    P3.selObj = ln;
  }


  /* ---------------- panel UI ---------------- */
  function switchTab(tab) {
    if (tab === 'custom') { showCustomDrawer(true); return; }
    P3.tab = tab === 'placed' ? 'placed' : 'cat';
    P3.customOpen = false;
    paintPanes();
    if (P3.tab === 'placed') renderPlacedList();
    else { renderCatalog(); observeThumbs($p('p3CatPane')); }
  }
  function paintPanes() {
    const cat = $p('p3CatPane'), placed = $p('p3PlacedPane'), custom = $p('p3CustomPane');
    if (cat) cat.classList.toggle('hidden', P3.customOpen || P3.tab !== 'cat');
    if (placed) placed.classList.toggle('hidden', P3.customOpen || P3.tab !== 'placed');
    if (custom) custom.classList.toggle('hidden', !P3.customOpen);
    document.querySelectorAll('[data-p3tab]').forEach(b => b.classList.toggle('on', !P3.customOpen && b.dataset.p3tab === P3.tab));
  }
  function showCustomDrawer(show) {
    P3.customOpen = !!show;
    if (P3.customOpen) P3.tab = 'cat';
    paintPanes();
    if (P3.customOpen) {
      const pane = $p('p3CustomPane');
      if (pane) { try { pane.scrollIntoView({ block: 'nearest' }); } catch (_) {} }
      const f = $p('p3ModelBtn'); if (f) setTimeout(() => { try { f.focus(); } catch (_) {} }, 30);
    } else {
      renderCatalog();
    }
  }

  function renderGroupChips() {
    const box = $p('p3Groups');
    if (!box) return;
    const groups = [['', 'همه']].concat(GROUP_ORDER.map(id => [id, GROUP_FA[id] || id]));
    box.innerHTML = groups.map(([id, label]) => {
      const n = id ? [...P3.catalog.values()].filter(x => (x.group || '') === id).length : P3.catalog.size;
      if (id === 'custom' && !n) return '';
      return '<button type="button" class="p3-chip' + (P3.group === id ? ' on' : '') + '" data-p3group="' + esc(id) + '">' + esc(label) + ' <small>' + faNum(n, 0) + '</small></button>';
    }).join('');
  }

  function favSet() {
    try { return new Set(JSON.parse(localStorage.getItem('p3-favs') || '[]')); } catch (_) { return new Set(); }
  }
  function recentList() {
    try { return JSON.parse(localStorage.getItem('p3-recent') || '[]'); } catch (_) { return []; }
  }
  function rememberRecent(id) {
    const a = recentList().filter(x => x !== id);
    a.unshift(id);
    try { localStorage.setItem('p3-recent', JSON.stringify(a.slice(0, 10))); } catch (_) {}
  }

  function renderRecent() {
    const box = $p('p3Recent');
    if (!box) return;
    const rows = recentList().map(id => P3.catalog.get(id)).filter(Boolean).slice(0, 6);
    box.innerHTML = rows.length ? '<span class="p3-recent-label">اخیر</span>' + rows.map(d =>
      '<button type="button" class="p3-mini" data-p3arm="' + esc(d.id) + '" title="' + esc(d.nameFa) + '">' +
      '<img src="' + thumbUrl(d) + '" data-p3thumb="' + esc(d.id) + '" alt=""><span>' + esc(d.nameFa) + '</span></button>').join('') : '';
    observeThumbs(box);
  }

  function renderCatalog() {
    renderGroupChips();
    renderRecent();
    const grid = $p('p3Grid');
    if (!grid) return;
    const q = (($p('p3Search') && $p('p3Search').value) || '').trim().toLowerCase();
    const favs = favSet();
    const rows = [...P3.catalog.values()].filter(d => {
      if (P3.group && (d.group || '') !== P3.group) return false;
      if (!q) return true;
      return [d.nameFa, d.nameEn, d.id, d.category, d.subcategory, GROUP_FA[d.group] || '', (d.tags || []).join(' ')].join(' ').toLowerCase().includes(q);
    }).sort((a, b) => String(a.nameFa || '').localeCompare(String(b.nameFa || ''), 'fa'));
    grid.innerHTML = rows.map(d => {
      const armed = P3.armed && P3.armed.libId === d.id;
      return '<div class="p3-card' + (armed ? ' armed' : '') + '" role="button" tabindex="0" draggable="true" data-lib="' + esc(d.id) + '" title="' + esc(d.nameFa + ' — ' + (d.nameEn || '')) + '">' +
        '<span class="p3-star' + (favs.has(d.id) ? ' on' : '') + '" data-p3fav="' + esc(d.id) + '" title="علاقه‌مندی">★</span>' +
        '<div class="p3-thumb"><img src="' + thumbUrl(d) + '" data-p3thumb="' + esc(d.id) + '" alt="" loading="lazy"></div>' +
        '<b>' + esc(d.nameFa) + '</b>' +
        '<small>' + esc(GROUP_FA[d.group] || d.group || '') + ' · ' + esc(d.nameEn || d.subcategory || d.category || '') + '</small>' +
        '<em>' + esc(d.dims ? faNum(d.dims.w) + '×' + faNum(d.dims.d) + '×' + faNum(d.dims.h) : '') + ' m</em>' +
        '</div>';
    }).join('');
    const empty = $p('p3Empty');
    if (empty) empty.classList.toggle('hidden', rows.length > 0);
    const catCount = $p('p3CatCount');
    if (catCount) catCount.textContent = rows.length.toLocaleString('fa-IR');
    observeThumbs(grid);
  }

  function renderPlacedList() {
    const box = $p('p3PlacedList');
    if (!box) return;
    const q = (($p('p3PlacedSearch') && $p('p3PlacedSearch').value) || '').trim().toLowerCase();
    const filter = ($p('p3PlacedFilter') && $p('p3PlacedFilter').value) || '';
    let rows = P3.items.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    if (filter) rows = rows.filter(it => it.status === filter);
    if (q) rows = rows.filter(it => [it.name, it.libraryId, it.id, it.groupId].join(' ').toLowerCase().includes(q));
    const stats = { total: P3.items.length, installed: 0, planned: 0, faulty: 0, reserved: 0, locked: 0 };
    P3.items.forEach(it => { if (stats[it.status] != null) stats[it.status]++; if (it.locked) stats.locked++; });
    const st = $p('p3PlacedStats');
    if (st) st.innerHTML = '<span>کل <b>' + stats.total.toLocaleString('fa-IR') + '</b></span><span>نصب <b>' + stats.installed.toLocaleString('fa-IR') + '</b></span><span>طراحی <b>' + stats.planned.toLocaleString('fa-IR') + '</b></span><span>خراب <b>' + stats.faulty.toLocaleString('fa-IR') + '</b></span><span>قفل <b>' + stats.locked.toLocaleString('fa-IR') + '</b></span>';
    const count = $p('p3Count');
    if (count) count.textContent = P3.items.length.toLocaleString('fa-IR');
    const toolbar = '<div class="p3-list-tools"><button type="button" data-p3multi="group">گروه‌بندی</button><button type="button" data-p3multi="ungroup">حذف گروه</button><button type="button" data-p3multi="lock">قفل</button><button type="button" data-p3multi="delete" class="danger">حذف انتخاب</button><span>انتخاب چندتایی: ' + P3.multi.size.toLocaleString('fa-IR') + '</span></div>';
    box.innerHTML = toolbar + (rows.length ? rows.map(it => {
      const d = itemDef(it.libraryId) || {};
      return '<div class="p3-row' + (P3.selected === it.id ? ' on' : '') + '" data-p3row="' + esc(it.id) + '">' +
        '<input type="checkbox" data-p3sel="' + esc(it.id) + '"' + (P3.multi.has(it.id) ? ' checked' : '') + ' aria-label="انتخاب">' +
        '<img src="' + thumbUrl(d) + '" data-p3thumb="' + esc(d.id) + '" alt="">' +
        '<button type="button" class="p3-row-main" data-p3focus="' + esc(it.id) + '"><b>' + esc(it.name) + '</b><small>' + esc((GROUP_FA[d.group] || '') + ' · ' + (d.nameFa || it.libraryId)) + '</small></button>' +
        statusBadge(it.status) + (it.locked ? '<span class="p3-lock" title="قفل">⌑</span>' : '') +
        '<button type="button" class="p3-row-x" data-p3del="' + esc(it.id) + '" title="حذف">×</button>' +
        '</div>';
    }).join('') : '<div class="empty">هنوز عنصری قرار نگرفته است.</div>');
    observeThumbs(box);
  }

  function defFieldHTML(def, it) {
    const props = it.properties || {};
    return (def.propertiesSchema || []).map(p => {
      const v = props[p.key] == null ? '' : props[p.key];
      const key = 'data-p3prop="' + esc(p.key) + '"';
      let input;
      if (p.type === 'enum' && Array.isArray(p.enum)) input = '<select ' + key + '>' + p.enum.map(x => '<option value="' + esc(x) + '"' + (String(x) === String(v) ? ' selected' : '') + '>' + esc(x) + '</option>').join('') + '</select>';
      else if (p.type === 'boolean') input = '<input type="checkbox" ' + key + (v ? ' checked' : '') + '>';
      else if (p.type === 'number') input = '<input type="number" ' + key + ' value="' + esc(v) + '" step="any">';
      else if (p.type === 'date') input = '<input type="date" ' + key + ' value="' + esc(v) + '">';
      else input = '<input type="text" ' + key + ' value="' + esc(v) + '">';
      return '<label class="p3-field"><span>' + esc(p.titleFa || p.key) + (p.unit ? ' <small>(' + esc(p.unit) + ')</small>' : '') + '</span>' + input + '</label>';
    }).join('');
  }

  function renderDetail() {
    const box = $p('p3Detail');
    if (!box) return;
    const it = currentItem();
    if (!it) { box.classList.add('hidden'); box.innerHTML = ''; return; }
    const def = itemDef(it.libraryId) || {};
    const en = (() => { try { const a = fwd(it.lon, it.lat); return [a[0], a[1]]; } catch (_) { return ['', '']; } })();
    const tIds = (it.terminalIds || []).length;
    box.classList.remove('hidden');
    box.innerHTML =
      '<div class="p3-detail-head"><b>' + esc(it.name) + '</b>' + statusBadge(it.status) + '<button type="button" data-p3act="unselect" title="بستن">×</button></div>' +
      '<div class="p3-detail-sub">' + esc(def.nameFa || it.libraryId) + ' · <code>' + esc(it.id) + '</code></div>' +
      '<div class="p3-detail-preview"><img src="' + thumbUrl(def) + '" data-p3thumb="' + esc(def.id || '') + '" alt=""></div>' +
      '<div class="p3-detail-grid">' +
      '<label class="p3-field"><span>نام</span><input id="p3DName" value="' + esc(it.name) + '"></label>' +
      '<label class="p3-field"><span>وضعیت</span><select id="p3DStatus">' + Object.keys(STATUS).map(k => '<option value="' + k + '"' + (it.status === k ? ' selected' : '') + '>' + STATUS[k].fa + '</option>').join('') + '</select></label>' +
      '<label class="p3-field"><span>گروه</span><input id="p3DGroup" value="' + esc(it.groupId || '') + '" placeholder="GRP:..."></label>' +
      '<label class="p3-field"><span>E (UTM)</span><input id="p3DE" type="number" step="0.1" value="' + (isFinite(en[0]) ? (+en[0]).toFixed(1) : '') + '"></label>' +
      '<label class="p3-field"><span>N (UTM)</span><input id="p3DN" type="number" step="0.1" value="' + (isFinite(en[1]) ? (+en[1]).toFixed(1) : '') + '"></label>' +
      '<label class="p3-field"><span>ارتفاع از زمین</span><input id="p3DY" type="number" step="0.1" value="' + num(it.heightOffset, 0).toFixed(1) + '"></label>' +
      '<label class="p3-field"><span>چرخش (درجه)</span><input id="p3DRot" type="number" step="5" value="' + num(it.rotation, 0).toFixed(1) + '"></label>' +
      '<label class="p3-field"><span>مقیاس</span><input id="p3DScale" type="number" step="0.05" min="0.05" value="' + num(it.scale, 1).toFixed(2) + '"></label>' +
      '</div>' +
      '<div class="p3-detail-checks"><label><input type="checkbox" id="p3DLocked"' + (it.locked ? ' checked' : '') + '> قفل</label><label><input type="checkbox" id="p3DVisible"' + (it.visible !== false ? ' checked' : '') + '> نمایش</label><span>پورت‌ها: <b>' + tIds.toLocaleString('fa-IR') + '</b></span></div>' +
      '<div class="p3-attrs">' + defFieldHTML(def, it) + '</div>' +
      '<div class="p3-detail-actions"><button type="button" class="pri" data-p3act="save">ذخیره</button>' +
      '<button type="button" data-p3act="edit3d">ویرایش سه‌بعدی</button>' +
      '<button type="button" data-p3act="focus">بزرگ‌نمایی</button>' +
      '<button type="button" data-p3act="duplicate">تکرار</button>' +
      '<button type="button" data-p3act="cable">اتصال کابل</button>' +
      '<button type="button" data-p3act="delete" class="danger">حذف</button></div>' +
      '<div id="p3DetailMsg" class="out hidden"></div>';
    bindDetail();
    observeThumbs(box);
  }

  function bindDetail() {
    const box = $p('p3Detail');
    if (!box || box.dataset.bound === '1') return;
    box.dataset.bound = '1';
    box.addEventListener('click', e => {
      const b = e.target.closest('[data-p3act]');
      if (b) { e.preventDefault(); detailAction(b.dataset.p3act); }
    });
  }

  function renderAll() {
    renderCatalog();
    renderPlacedList();
    renderDetail();
    update2D();
  }

  function bindUI() {
    if (P3.uiBound) return;
    P3.uiBound = true;
    document.querySelectorAll('[data-p3tab]').forEach(b => b.onclick = () => switchTab(b.dataset.p3tab));
    const addModel = $p('p3AddModel');
    if (addModel) addModel.onclick = () => showCustomDrawer(true);
    const closeModel = $p('p3CustomClose');
    if (closeModel) closeModel.onclick = () => showCustomDrawer(false);
    const backModel = $p('p3CustomBack');
    if (backModel) backModel.onclick = () => showCustomDrawer(false);
    const s = $p('p3Search');
    if (s) s.oninput = () => renderCatalog();
    const cs = $p('p3ClearSearch');
    if (cs) cs.onclick = () => { if (s) s.value = ''; renderCatalog(); };
    const ps = $p('p3PlacedSearch');
    if (ps) ps.oninput = () => renderPlacedList();
    const pf = $p('p3PlacedFilter');
    if (pf) pf.onchange = () => renderPlacedList();

    const groups = $p('p3Groups');
    if (groups) groups.addEventListener('click', e => {
      const b = e.target.closest('[data-p3group]');
      if (!b) return;
      P3.group = b.dataset.p3group || '';
      renderCatalog();
    });
    const grid = $p('p3Grid');
    if (grid) {
      grid.addEventListener('click', e => {
        const star = e.target.closest('[data-p3fav]');
        if (star) {
          e.preventDefault(); e.stopPropagation();
          const f = favSet(); const id = star.dataset.p3fav;
          if (f.has(id)) f.delete(id); else f.add(id);
          try { localStorage.setItem('p3-favs', JSON.stringify([...f])); } catch (_) {}
          renderCatalog();
          return;
        }
        const card = e.target.closest('[data-lib]');
        if (card) armItem(card.dataset.lib);
      });
      grid.addEventListener('keydown', e => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const card = e.target.closest('[data-lib]');
        if (card) { e.preventDefault(); armItem(card.dataset.lib); }
      });
      grid.addEventListener('dragstart', e => {
        const card = e.target.closest('[data-lib]');
        if (!card) return;
        try { e.dataTransfer.setData('text/p3lib', card.dataset.lib); e.dataTransfer.effectAllowed = 'copy'; } catch (_) {}
      });
    }
    const recent = $p('p3Recent');
    if (recent) recent.addEventListener('click', e => {
      const b = e.target.closest('[data-p3arm]');
      if (b) armItem(b.dataset.p3arm);
    });
    const list = $p('p3PlacedList');
    if (list) list.addEventListener('click', e => {
      const cb = e.target.closest('[data-p3sel]');
      if (cb) {
        const id = cb.dataset.p3sel;
        if (cb.checked) P3.multi.add(id); else P3.multi.delete(id);
        renderPlacedList(); return;
      }
      const del = e.target.closest('[data-p3del]');
      if (del) { e.preventDefault(); removeItem(del.dataset.p3del); return; }
      const focus = e.target.closest('[data-p3focus]');
      if (focus) { e.preventDefault(); selectItem(focus.dataset.p3focus, true); return; }
      const act = e.target.closest('[data-p3multi]');
      if (act) { multiAction(act.dataset.p3multi); return; }
    });

    const placeCancel = $p('p3PlaceCancel');
    if (placeCancel) placeCancel.onclick = () => setArmed(null);
    const placeDone = $p('p3PlaceDone');
    if (placeDone) placeDone.onclick = () => setArmed(null);
    const rotL = $p('p3RotL');
    if (rotL) rotL.onclick = () => rotateArmed(-15);
    const rotR = $p('p3RotR');
    if (rotR) rotR.onclick = () => rotateArmed(15);
    const sd = $p('p3ScaleDown');
    if (sd) sd.onclick = () => scaleArmed(0.9);
    const su = $p('p3ScaleUp');
    if (su) su.onclick = () => scaleArmed(1.1);
    const lin = $p('p3Linear');
    if (lin) lin.onclick = () => toggleLinear();
    ['p3Rot', 'p3Scale', 'p3Spacing'].forEach(id => {
      const el = $p(id);
      if (el) el.oninput = () => {
        if (!P3.armed) return;
        if (id === 'p3Rot') { P3.armed.rotation = num(el.value, 0); updateGhost3D(); }
        if (id === 'p3Scale') { P3.armed.scale = clamp(num(el.value, 1), .05, 20); updateGhost3D(); }
      };
    });
    const exp = $p('p3Export');
    if (exp) exp.onclick = () => exportGeoJSON();
    const expj = $p('p3ExportJson');
    if (expj) expj.onclick = () => exportJson();
    const imp = $p('p3ImportBtn');
    if (imp) imp.onclick = () => { const f = $p('p3ImportFile'); if (f) f.click(); };
    const impf = $p('p3ImportFile');
    if (impf) impf.onchange = () => { const f = impf.files && impf.files[0]; if (f) importFile(f); impf.value = ''; };
    const mb = $p('p3ModelBtn');
    if (mb) mb.onclick = () => { const f = $p('p3ModelFile'); if (f) f.click(); };
    const mf = $p('p3ModelFile');
    if (mf) mf.onchange = () => { const f = mf.files && mf.files[0]; if (f) importModelFile(f); mf.value = ''; };
    bindDetail();
  }


  /* ---------------- arming, ghost and placement ---------------- */
  function armItem(id) {
    const def = itemDef(id);
    if (!def) { toastMsg('این عنصر در کاتالوگ پیدا نشد.'); return; }
    if (P3.armed && P3.armed.libId === id) { setArmed(null); return; }
    setArmed(null);
    P3.armed = { libId: id, rotation: 0, scale: 1, linear: false, linearStart: null };
    rememberRecent(id);
    const bar = $p('p3PlaceBar');
    if (bar) bar.classList.remove('hidden');
    const nm = $p('p3PlaceName');
    if (nm) nm.textContent = def.nameFa;
    const rot = $p('p3Rot'); if (rot) rot.value = '0';
    const sc = $p('p3Scale'); if (sc) sc.value = '1';
    buildGhost(def);
    if (P3.layersReady) update2D();
    renderCatalog();
    hideSay();
    toastMsg('«' + def.nameFa + '» آمادهٔ جانمایی است؛ روی نقشه کلیک کنید.');
  }

  function setArmed(id) {
    if (!id) {
      P3.armed = null;
      const bar = $p('p3PlaceBar'); if (bar) bar.classList.add('hidden');
      const gsrc = map && map.getSource && map.getSource('placed-ghost');
      if (gsrc) gsrc.setData({ type: 'FeatureCollection', features: [] });
      if (P3.ghostRoot) clearGroup(P3.ghostRoot);
      P3.ghost = null;
      P3.hover = null;
      update2D();
      renderCatalog();
      return;
    }
    armItem(id);
  }

  function ghostMaterial(mat) {
    const m = (MATS[mat] || MATS.metal).clone();
    m.transparent = true; m.opacity = 0.5; m.depthWrite = false;
    if (m.emissive) { m.emissive = new THREE.Color(0x22a6b3); m.emissiveIntensity = .25; }
    return m;
  }
  function buildGhost(def) {
    sceneRoots();
    if (!P3.ghostRoot) return;
    clearGroup(P3.ghostRoot);
    const g = new THREE.Group();
    g.userData.ghost = true;
    if (def.custom) {
      const cached = P3.modelCache.get(def.id);
      if (cached && cached.object) {
        const obj = cached.object.clone(true);
        obj.traverse(o => {
          if (o.isMesh) { o.material = ghostMaterial('metal'); o.castShadow = false; }
        });
        g.add(obj);
      } else {
        const d = def.dims || { w: 1, d: 1, h: 2 };
        const b = new THREE.Mesh(GEO.box, ghostMaterial('accent'));
        b.scale.set(d.w, d.h, d.d); b.position.y = d.h / 2; g.add(b);
      }
    } else {
      const parts = partsFor(def);
      parts.forEach(part => {
        if (!part || !part.g) return;
        const m = new THREE.Mesh(GEO[part.g], ghostMaterial(part.mat));
        m.position.set(part.pos[0], part.pos[1], part.pos[2]);
        m.scale.set(part.scale[0], part.scale[1], part.scale[2]);
        m.rotation.set(part.rot[0], part.rot[1], part.rot[2]);
        m.renderOrder = 995;
        g.add(m);
      });
    }
    const p = P3.hover ? worldOf(P3.hover.lon, P3.hover.lat, num(def.heightOffset, 0)) : new THREE.Vector3();
    g.position.copy(p);
    g.rotation.y = (P3.armed ? P3.armed.rotation : 0) * D2R;
    g.scale.setScalar(P3.armed ? P3.armed.scale : 1);
    P3.ghostRoot.add(g);
    P3.ghost = g;
  }

  function updateGhost3D() {
    if (!P3.armed || !P3.ghost) return;
    const def = itemDef(P3.armed.libId) || {};
    if (P3.hover) P3.ghost.position.copy(worldOf(P3.hover.lon, P3.hover.lat, num(def.heightOffset, 0)));
    P3.ghost.rotation.y = num(P3.armed.rotation, 0) * D2R;
    P3.ghost.scale.setScalar(Math.max(0.05, num(P3.armed.scale, 1)));
    const rot = $p('p3Rot'); if (rot && document.activeElement !== rot) rot.value = num(P3.armed.rotation, 0).toFixed(0);
    const sc = $p('p3Scale'); if (sc && document.activeElement !== sc) sc.value = num(P3.armed.scale, 1).toFixed(2);
    update2D();
  }

  function rotateArmed(delta) {
    if (!P3.armed) return;
    P3.armed.rotation = ((num(P3.armed.rotation, 0) + delta) % 360 + 360) % 360;
    updateGhost3D();
  }
  function scaleArmed(k) {
    if (!P3.armed) return;
    P3.armed.scale = clamp(num(P3.armed.scale, 1) * k, .05, 20);
    updateGhost3D();
  }
  function toggleLinear() {
    if (!P3.armed) return;
    P3.armed.linear = !P3.armed.linear;
    P3.armed.linearStart = null;
    const b = $p('p3Linear');
    if (b) b.classList.toggle('on', P3.armed.linear);
    const h = $p('p3PlaceHint');
    if (h) h.textContent = P3.armed.linear ? 'چیدمان خطی: نقطهٔ شروع و پایان را کلیک کنید؛ فاصله از فیلد کنار تعیین می‌شود.' : 'کلیک: قرار دادن · R: چرخش · Shift+Wheel: مقیاس · Alt: بدون Snap · Esc: انصراف';
  }

  /* ---------------- snapping ---------------- */
  function outsideBoundary(lon, lat) {
    try {
      if (typeof bnd === 'undefined' || !bnd) return false;
      const a = bnd[0], b = bnd[1];
      return lon < a[0] || lon > b[0] || lat < a[1] || lat > b[1];
    } catch (_) { return false; }
  }
  function geometryCoords(g, out) {
    if (!g) return out;
    if (g.type === 'Point') out.push(g.coordinates);
    else if (g.type === 'MultiPoint' || g.type === 'LineString') g.coordinates.forEach(c => out.push(c));
    else if (g.type === 'MultiLineString' || g.type === 'Polygon') g.coordinates.forEach(r => r.forEach(c => out.push(c)));
    else if (g.type === 'MultiPolygon') g.coordinates.forEach(p => p.forEach(r => r.forEach(c => out.push(c))));
    else if (g.type === 'GeometryCollection') (g.geometries || []).forEach(x => geometryCoords(x, out));
    return out;
  }
  function geometrySegments(g, out) {
    if (!g) return out;
    if (g.type === 'LineString') { for (let i = 1; i < g.coordinates.length; i++) out.push([g.coordinates[i - 1], g.coordinates[i]]); }
    else if (g.type === 'MultiLineString' || g.type === 'Polygon') g.coordinates.forEach(r => { for (let i = 1; i < r.length; i++) out.push([r[i - 1], r[i]]); });
    else if (g.type === 'MultiPolygon') g.coordinates.forEach(p => p.forEach(r => { for (let i = 1; i < r.length; i++) out.push([r[i - 1], r[i]]); }));
    return out;
  }
  function allowedSnap(def, kind) {
    if (!def.snap || !def.snap.targets) return true;
    if (!kind) return true;
    return def.snap.targets.some(t => TARGET_KIND[t] === kind || (t === 'cadVertex' && kind === ''));
  }
  function nearestSnap(lon, lat, radius) {
    if (!map || !map.queryRenderedFeatures) return null;
    const p = map.project([lon, lat]);
    const box = [[p.x - radius, p.y - radius], [p.x + radius, p.y + radius]];
    let features = [];
    try { features = map.queryRenderedFeatures(box); } catch (_) { return null; }
    let best = null;
    const consider = (coord, kind, label, id) => {
      if (!coord || !isFinite(coord[0]) || !isFinite(coord[1])) return;
      const q = map.project(coord);
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d > radius) return;
      if (!best || d < best.d) best = { lon: coord[0], lat: coord[1], kind, label, id, d };
    };
    features.forEach(f => {
      const pr = f.properties || {};
      if (String(pr.id || '').startsWith('PL:')) return;
      const kind = pr.kind || '';
      const def = P3.armed ? itemDef(P3.armed.libId) : null;
      if (def && !allowedSnap(def, kind)) return;
      const label = pr.name || pr.asset_id || pr.label || pr.id || '';
      geometryCoords(f.geometry, []).forEach(c => consider(c, kind, label, pr.id));
      geometrySegments(f.geometry, []).forEach(s => {
        const a = map.project(s[0]), b = map.project(s[1]);
        const dx = b.x - a.x, dy = b.y - a.y;
        const len2 = dx * dx + dy * dy;
        if (!len2) return;
        let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
        t = clamp(t, 0, 1);
        const sx = a.x + t * dx, sy = a.y + t * dy;
        const d = Math.hypot(sx - p.x, sy - p.y);
        if (d <= radius && (!best || d < best.d)) {
          best = {
            lon: s[0][0] + t * (s[1][0] - s[0][0]),
            lat: s[0][1] + t * (s[1][1] - s[0][1]),
            kind, label, id: pr.id, d
          };
        }
      });
    });
    return best;
  }
  function snapPoint(lon, lat, opts) {
    opts = opts || {};
    if (window.ISP && ISP.active && typeof ISP.snapIndoor === 'function') {
      const indoor = ISP.snapIndoor(lon, lat, opts);
      if (indoor) return indoor;
    }
    const def = P3.armed ? itemDef(P3.armed.libId) : null;
    let out = { lon: +lon, lat: +lat, snap: null };
    const alt = !!opts.alt;
    if (!alt && def && def.snap && def.snap.point) {
      const best = nearestSnap(lon, lat, 18);
      if (best) { out.lon = best.lon; out.lat = best.lat; out.snap = best; }
    }
    if (!out.snap && !alt && (!def || def.snap === undefined || def.snap.grid)) {
      const w = ll2loc(out.lon, out.lat);
      const gx = Math.round(w[0]), gz = Math.round(w[1]);
      const ll = loc2ll(gx, gz);
      out.lon = ll[0]; out.lat = ll[1];
      out.grid = [gx, gz];
    }
    out.outside = outsideBoundary(out.lon, out.lat);
    return out;
  }

  function updateGhostAt(lon, lat, opts) {
    if (!P3.armed) return;
    const s = snapPoint(lon, lat, opts);
    P3.hover = s;
    P3.lastSnap = s;
    const def = itemDef(P3.armed.libId) || {};
    if (P3.ghost) {
      const gy = s.worldY != null ? num(s.worldY, 0) : num(def.heightOffset, 0);
      P3.ghost.position.copy(worldOf(s.lon, s.lat, gy));
      P3.ghost.rotation.y = num(P3.armed.rotation, 0) * D2R;
      P3.ghost.scale.setScalar(Math.max(0.05, num(P3.armed.scale, 1)));
    }
    const hint = $p('p3PlaceHint');
    if (hint) {
      let txt = 'کلیک: قرار دادن · R: چرخش · Shift+Wheel: مقیاس · Alt: بدون Snap · Esc: انصراف';
      if (s.snap) txt = 'Snap: ' + (s.snap.label || s.snap.kind || 'عارضه') + ' · ' + txt;
      else if (s.grid) txt = 'شبکه: ' + s.grid[0].toLocaleString('fa-IR') + ' / ' + s.grid[1].toLocaleString('fa-IR') + ' · ' + txt;
      if (s.outside) txt = '⚠ بیرون از محدودهٔ پروژه · ' + txt;
      hint.textContent = txt;
      hint.classList.toggle('warn', !!s.outside);
    }
    update2D();
  }

  /* ---------------- commit and lifecycle ---------------- */
  function toastPlace(item) {
    const out = outsideBoundary(item.lon, item.lat);
    toastMsg((out ? '⚠ بیرون از محدوده: ' : '') + '«' + item.name + '» قرار گرفت.');
  }

  async function guardRuleCheck(candidates, label) {
    if (!window.P2 || typeof P2.validateCandidates !== 'function') return true;
    if (P3.ruleCheckBusy) { toastMsg('بررسی قواعد در حال انجام است.'); return false; }
    P3.ruleCheckBusy = true;
    try {
      const res = await P2.validateCandidates(candidates, { label });
      return await P2.showRuleCheckReport(res, { label });
    } catch (e) {
      console.warn('[P3] rule check failed', e);
      toastMsg('بررسی قواعد انجام نشد؛ ثبت متوقف شد.');
      return false;
    } finally {
      P3.ruleCheckBusy = false;
    }
  }

  async function addPlacedMany(points, opts) {
    opts = opts || {};
    const def = opts.def || (P3.armed ? itemDef(P3.armed.libId) : null);
    if (!def) return [];
    const before = stateSnapshot();
    const madeAll = points.map(p => makeItem(def, p.lon, p.lat, {
      rotation: opts.rotation != null ? opts.rotation : (P3.armed ? P3.armed.rotation : 0),
      scale: opts.scale != null ? opts.scale : (P3.armed ? P3.armed.scale : 1),
      groupId: opts.groupId, status: opts.status, source: opts.source || 'library',
      buildingId: p.buildingId || opts.buildingId || null,
      floorId: p.floorId || opts.floorId || null,
      roomId: p.roomId || opts.roomId || null,
      localX: p.localX != null ? p.localX : opts.localX,
      localZ: p.localZ != null ? p.localZ : opts.localZ,
      localY: p.localY != null ? p.localY : opts.localY,
      mount: p.mount || opts.mount || 'floor', role: p.role || opts.role || null
    }));
    const skipRules = !!(opts.skipRules || opts.source === 'benchmark');
    if (!skipRules) {
      const label = points.length > 1 ? ('قرار دادن ' + def.nameFa + ' (' + points.length + ' عدد)') : ('قرار دادن ' + def.nameFa);
      const candidates = madeAll.map(m => ({ kind: 'equipment', row: m.item, terminals: m.terms }));
      if (!(await guardRuleCheck(candidates, label))) return [];
    }
    const created = [];
    const terms = [];
    madeAll.forEach(made => {
      P3.items.push(made.item);
      P3.placedTerminals.push(...made.terms);
      terms.push(...made.terms);
      syncFeature(made.item);
      created.push(made.item);
    });
    P3.lastPlaced = created[created.length - 1];
    return persistAll().then(() => {
      if (!opts.noHistory) pushHistory(before);
      P2.invalidate && P2.invalidate();
      refresh3D();
      renderAll();
      updateCountsUI();
      try { if (window.ISP && ISP.active && ISP.refreshIndoor) ISP.refreshIndoor(); } catch (_) {}
      if (created.length) toastPlace(created[created.length - 1]);
      return created;
    });
  }

  function commitHover() {
    if (!P3.armed || !P3.hover) return Promise.resolve();
    const s = P3.hover;
    if (s.outside && P3.boundaryBlock) { toastMsg('قرارگیری بیرون از محدودهٔ پروژه مجاز نیست.'); return Promise.resolve(); }
    if (P3.armed.linear && !P3.armed.linearStart) {
      P3.armed.linearStart = { lon: s.lon, lat: s.lat };
      const h = $p('p3PlaceHint');
      if (h) h.textContent = 'نقطهٔ شروع ثبت شد؛ نقطهٔ پایان را کلیک کنید.';
      return Promise.resolve();
    }
    if (P3.armed.linear && P3.armed.linearStart) {
      const a = P3.armed.linearStart;
      const b = { lon: s.lon, lat: s.lat };
      const pa = ll2loc(a.lon, a.lat), pb = ll2loc(b.lon, b.lat);
      const dist = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
      const spacing = Math.max(0.5, num($p('p3Spacing') && $p('p3Spacing').value, 40));
      const n = Math.max(2, Math.min(200, Math.floor(dist / spacing) + 1));
      const pts = [];
      for (let i = 0; i < n; i++) {
        const t = n === 1 ? 0 : i / (n - 1);
        const ll = loc2ll(pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t);
        const meta = (window.ISP && ISP.active && typeof ISP.placementAt === 'function') ? ISP.placementAt(ll[0], ll[1]) : {};
        pts.push(Object.assign({ lon: ll[0], lat: ll[1] }, meta));
      }
      P3.armed.linearStart = null;
      const p = P3.chain.then(() => addPlacedMany(pts)).catch(e => { console.warn(e); toastMsg('چیدمان خطی انجام نشد.'); });
      P3.chain = p.catch(() => {});
      return p;
    }
    const meta = (window.ISP && ISP.active && typeof ISP.placementAt === 'function') ? ISP.placementAt(s.lon, s.lat) : {};
    const p = P3.chain.then(() => addPlacedMany([Object.assign({ lon: s.lon, lat: s.lat }, meta)])).catch(e => { console.warn(e); toastMsg('قرارگیری انجام نشد.'); });
    P3.chain = p.catch(() => {});
    return p;
  }

  function selectItem(id, fly) {
    const it = P3.itemById && P3.itemById.get(id);
    if (!it) return;
    P3.selected = id;
    try { S.sel = id; S.selCable = null; } catch (_) {}
    /* Selecting an already-placed model must not force the library drawer open.
       Keep the current tool/panel; the info card and 3D/2D highlight are enough. */
    setTimeout(() => {
      renderDetail();
      renderPlacedList();
      update2D();
      try { if (window.ISP && ISP.active && ISP.update2D) ISP.update2D(); } catch (_) {}
      highlightSelected();
      try { if (typeof renderInfo === 'function') renderInfo(); } catch (_) {}
      if (fly !== false) { try { zoomTo(byId.get(id)); } catch (_) {} }
    }, 0);
  }
  function clearSelection() {
    const was = P3.selected;
    P3.selected = null;
    try { if (typeof S !== 'undefined' && was && S.sel === was) S.sel = null; } catch (_) {}
    if (P3.selObj && P3.selObj.parent) P3.selObj.parent.remove(P3.selObj);
    P3.selObj = null;
    renderDetail();
    update2D();
    try { if (window.ISP && ISP.active && ISP.update2D) ISP.update2D(); } catch (_) {}
    try { if (typeof renderInfo === 'function') renderInfo(); } catch (_) {}
  }

  function applyDetail() {
    const it = currentItem();
    if (!it) return;
    const before = stateSnapshot();
    const get = id => $p(id);
    if (get('p3DName')) it.name = get('p3DName').value.trim() || it.name;
    if (get('p3DStatus')) it.status = get('p3DStatus').value;
    if (get('p3DGroup')) it.groupId = get('p3DGroup').value.trim() || null;
    if (get('p3DLocked')) it.locked = !!get('p3DLocked').checked;
    if (get('p3DVisible')) it.visible = !!get('p3DVisible').checked;
    const E = num(get('p3DE') && get('p3DE').value, NaN), N = num(get('p3DN') && get('p3DN').value, NaN);
    if (isFinite(E) && isFinite(N)) {
      try { const ll = loc2ll(E - E0, -(N - N0)); it.lon = ll[0]; it.lat = ll[1]; } catch (_) {}
    }
    it.heightOffset = Math.max(-50, num(get('p3DY') && get('p3DY').value, it.heightOffset));
    if (it.floorId) it.localY = it.heightOffset; else it.localY = it.localY;
    it.z = P3.groundElevation + itemFloorY(it);
    it.rotation = num(get('p3DRot') && get('p3DRot').value, it.rotation);
    it.scale = clamp(num(get('p3DScale') && get('p3DScale').value, it.scale), .05, 20);
    it.properties = it.properties || {};
    document.querySelectorAll('[data-p3prop]').forEach(el => {
      const k = el.dataset.p3prop;
      if (el.type === 'checkbox') it.properties[k] = !!el.checked;
      else if (el.type === 'number') it.properties[k] = num(el.value, 0);
      else it.properties[k] = el.value;
    });
    it.updatedAt = Date.now();
    syncFeature(it);
    P3.chain = P3.chain.then(() => persistAll().then(() => {
      pushHistory(before);
      P2.invalidate && P2.invalidate();
      refresh3D();
      renderAll();
      updateCountsUI();
      try { if (window.ISP && ISP.active && ISP.refreshIndoor) ISP.refreshIndoor(); } catch (_) {}
      say('تغییرات ذخیره شد.');
      setTimeout(hideSay, 1800);
      return it;
    })).catch(e => { console.warn(e); say('ذخیره انجام نشد.'); });
  }

  function removeMany(ids, silent, force) {
    ids = (ids || []).filter(Boolean);
    if (!ids.length) return Promise.resolve();
    if (!force) {
      const locked = ids.filter(id => { const it = P3.itemById.get(id); return it && it.locked; });
      if (locked.length) { toastMsg('ابتدا قفل ' + locked.length.toLocaleString('fa-IR') + ' عنصر را بردارید.'); return Promise.resolve(); }
    }
    if (!silent && !confirm('حذف ' + ids.length.toLocaleString('fa-IR') + ' عنصر و پورت‌های آن‌ها؟')) return Promise.resolve();
    const before = stateSnapshot();
    const set = new Set(ids);
    const removedTerms = P3.placedTerminals.filter(t => set.has(t.equipmentId)).map(t => t.id);
    const termSet = new Set(removedTerms);
    const removedCables = P3.cables.filter(c => termSet.has(c.fromTerminalId) || termSet.has(c.toTerminalId));
    P3.items = P3.items.filter(it => !set.has(it.id));
    P3.placedTerminals = P3.placedTerminals.filter(t => !set.has(t.equipmentId));
    P3.cables = P3.cables.filter(c => removedCables.indexOf(c) < 0);
    ids.forEach(id => { P3.multi.delete(id); P3.byId.delete(id); if (P3.itemById) P3.itemById.delete(id); try { byId.delete(id); } catch (_) {} });
    if (P3.selected && set.has(P3.selected)) {
      try { if (typeof S !== 'undefined' && S.sel === P3.selected) S.sel = null; } catch (_) {}
      P3.selected = null; P3.editing = false; if (P3.proxy && P3.proxy.parent) P3.proxy.parent.remove(P3.proxy);
    }
    P3.chain = P3.chain.then(() => Promise.all([
      P0.delMany('placed_items', ids), P0.delMany('terminals', removedTerms),
      removedCables.length ? P0.delMany('cables', removedCables.map(c => c.id)) : Promise.resolve()
    ])).then(() => {
      pushHistory(before);
      P2.invalidate && P2.invalidate();
      refresh3D(); renderCables(); renderAll(); updateCountsUI();
      try { if (window.ISP && ISP.active && ISP.refreshIndoor) ISP.refreshIndoor(); } catch (_) {}
      try { if (typeof renderInfo === 'function') renderInfo(); } catch (_) {}
      if (!silent) toastMsg('حذف انجام شد.');
    }).catch(e => { console.warn(e); toastMsg('حذف انجام نشد.'); });
    return P3.chain;
  }
  function removeItem(id) { return removeMany([id]); }

  function duplicateItem() {
    const it = currentItem();
    if (!it) return;
    const def = itemDef(it.libraryId);
    if (!def) return;
    const w = ll2loc(it.lon, it.lat);
    const ll = loc2ll(w[0] + 2, w[1] + 2);
    const before = stateSnapshot();
    const made = makeItem(def, ll[0], ll[1], {
      name: it.name + ' کپی', rotation: it.rotation, scale: it.scale,
      heightOffset: it.heightOffset, status: it.status, groupId: it.groupId,
      locked: false, visible: it.visible !== false, properties: it.properties,
      buildingId: it.buildingId, floorId: it.floorId, roomId: it.roomId,
      localX: it.localX, localZ: it.localZ, localY: it.localY, mount: it.mount, role: it.role
    });
    P3.items.push(made.item); P3.placedTerminals.push(...made.terms); syncFeature(made.item);
    P3.chain = P3.chain.then(() => persistAll()).then(() => {
      pushHistory(before); P2.invalidate && P2.invalidate(); refresh3D(); renderAll(); updateCountsUI();
      try { if (window.ISP && ISP.active && ISP.refreshIndoor) ISP.refreshIndoor(); } catch (_) {}
      selectItem(made.item.id, false); toastMsg('عنصر تکرار شد.');
    });
  }

  function multiTargets() { return P3.multi.size ? [...P3.multi] : (P3.selected ? [P3.selected] : []); }
  function multiAction(kind) {
    const ids = multiTargets();
    if (!ids.length) { toastMsg('ابتدا یک یا چند عنصر را انتخاب کنید.'); return; }
    if (kind === 'delete') { removeMany(ids); return; }
    const before = stateSnapshot();
    const gid = kind === 'group' ? uid('GRP:') : null;
    ids.forEach(id => {
      const it = P3.itemById.get(id);
      if (!it) return;
      if (kind === 'group') it.groupId = gid;
      else if (kind === 'ungroup') it.groupId = null;
      else if (kind === 'lock') it.locked = true;
      syncFeature(it);
    });
    P3.chain = P3.chain.then(() => persistAll()).then(() => {
      pushHistory(before); refresh3D(); renderAll();
      toastMsg(kind === 'group' ? 'گروه ساخته شد: ' + gid : kind === 'ungroup' ? 'گروه حذف شد.' : 'عناصر قفل شدند.');
    });
  }

  /* ---------------- transform proxy ---------------- */
  function beginEdit() {
    const it = currentItem();
    if (!it) { toastMsg('ابتدا یک عنصر را انتخاب کنید.'); return; }
    if (it.locked) { toastMsg('عنصر قفل است؛ ابتدا قفل را بردارید.'); return; }
    if (typeof transform === 'undefined' || !transform) { toastMsg('ابزار gizmo در دسترس نیست.'); return; }
    try { if (typeof editSession !== 'undefined' && editSession) { toastMsg('ابتدا ویرایش تجهیزات موجود را ببندید.'); return; } } catch (_) {}
    endEdit();
    sceneRoots();
    const d = itemDims(it);
    const proxy = new THREE.Object3D();
    proxy.position.copy(worldOf(it.lon, it.lat, num(it.heightOffset, 0)));
    proxy.rotation.y = num(it.rotation, 0) * D2R;
    proxy.scale.setScalar(Math.max(.05, num(it.scale, 1)));
    proxy.userData.p3Id = it.id;
    P3.proxyRoot.add(proxy);
    P3.proxy = proxy;
    P3.editing = true;
    P3.editBefore = stateSnapshot();
    transform.attach(proxy);
    transform.visible = true;
    transform.setMode('translate');
    transform.setSpace('world');
    toastMsg('ویرایش سه‌بعدی: جابه‌جایی، سپس ذخیره.');
  }
  function endEdit() {
    if (typeof transform !== 'undefined' && transform && P3.proxy) { try { transform.detach(); } catch (_) {} }
    if (P3.proxy && P3.proxy.parent) P3.proxy.parent.remove(P3.proxy);
    P3.proxy = null; P3.editing = false;
  }
  function applyProxy() {
    if (!P3.editing || !P3.proxy || !P3.selected) return;
    const it = P3.itemById.get(P3.selected);
    if (!it) return;
    const p = P3.proxy.position;
    const ll = llOf(p.x, p.z);
    it.lon = ll[0]; it.lat = ll[1];
    it.heightOffset = Math.max(-50, p.y);
    it.z = P3.groundElevation + it.heightOffset;
    it.rotation = P3.proxy.rotation.y / D2R;
    it.scale = clamp(P3.proxy.scale.x, .05, 20);
    it.updatedAt = Date.now();
    syncFeature(it);
    if (!P3.proxyRaf) P3.proxyRaf = requestAnimationFrame(() => {
      P3.proxyRaf = 0; refresh3D(); update2D(); renderDetail(); renderPlacedList();
    });
  }
  function commitProxy() {
    if (!P3.editing) return;
    applyProxy();
    const before = P3.editBefore || stateSnapshot();
    P3.chain = P3.chain.then(() => persistAll()).then(() => {
      pushHistory(before);
      P2.invalidate && P2.invalidate();
      refresh3D(); renderAll(); updateCountsUI();
      say('تغییرات gizmo ذخیره شد.'); setTimeout(hideSay, 1600);
    });
  }

  function detailAction(action) {
    const it = currentItem();
    if (!it && action !== 'unselect') return;
    if (action === 'save') applyDetail();
    else if (action === 'unselect') { clearSelection(); }
    else if (action === 'focus') selectItem(it.id, true);
    else if (action === 'edit3d') beginEdit();
    else if (action === 'duplicate') duplicateItem();
    else if (action === 'delete') removeItem(it.id);
    else if (action === 'cable') startCable();
  }


  /* ---------------- persistence and undo/redo ---------------- */
  function stateSnapshot() {
    return JSON.stringify({
      items: P3.items.map(it => Object.assign({}, it)),
      terminals: P3.placedTerminals.map(t => Object.assign({}, t))
    });
  }
  async function persistAll() {
    try {
      await P0.putMany('placed_items', P3.items);
      await P0.putMany('terminals', P3.placedTerminals);
    } catch (e) { console.warn('[P3] persist failed', e); throw e; }
  }
  function pushHistory(before) {
    const after = stateSnapshot();
    if (before === after) return;
    P3.history.push({ before, after });
    if (P3.history.length > 50) P3.history.shift();
    P3.future = [];
    return after;
  }
  async function restoreState(snap) {
    let data;
    try { data = JSON.parse(snap); } catch (_) { return; }
    const currentPlacedIds = P3.items.map(it => it.id);
    const nextIds = new Set((data.items || []).map(it => it.id));
    const removedItems = currentPlacedIds.filter(id => !nextIds.has(id));
    const currentTermIds = P3.placedTerminals.map(t => t.id);
    const nextTermIds = new Set((data.terminals || []).map(t => t.id));
    const removedTerms = currentTermIds.filter(id => !nextTermIds.has(id));
    P3.items = (data.items || []).map(it => Object.assign({}, it));
    P3.placedTerminals = (data.terminals || []).map(t => Object.assign({}, t));
    if (removedItems.length) await P0.delMany('placed_items', removedItems);
    if (removedTerms.length) await P0.delMany('terminals', removedTerms);
    await persistAll();
    rebuildById();
    if (P3.selected && !nextIds.has(P3.selected)) clearSelection();
    P2.invalidate && P2.invalidate();
    refresh3D(); renderAll(); updateCountsUI();
  }
  function undo() {
    if (!P3.history.length) { toastMsg('تاریخچهٔ جانمایی خالی است.'); return; }
    const entry = P3.history.pop();
    P3.future.push(entry);
    P3.chain = P3.chain.then(() => restoreState(entry.before)).then(() => toastMsg('آخرین تغییر جانمایی برگشت.'));
  }
  function redo() {
    if (!P3.future.length) { toastMsg('تغییری برای ازسرگیری نیست.'); return; }
    const entry = P3.future.pop();
    P3.history.push(entry);
    P3.chain = P3.chain.then(() => restoreState(entry.after)).then(() => toastMsg('تغییر جانمایی دوباره اعمال شد.'));
  }
  function updateCountsUI() {
    const el = $p('cLib');
    if (el) el.textContent = P3.items.length.toLocaleString('fa-IR');
    const c = $p('p3Count');
    if (c) c.textContent = P3.items.length.toLocaleString('fa-IR');
    const cc = $p('p3CatCount');
    const search = $p('p3Search');
    if (cc && (!search || !search.value)) cc.textContent = P3.catalog.size.toLocaleString('fa-IR');
  }

  /* ---------------- custom models and import/export ---------------- */
  function normalizeModel(root, def) {
    const model = def.model || {};
    const unit = model.unit || 'm';
    const unitScale = unit === 'cm' ? .01 : unit === 'mm' ? .001 : unit === 'ft' ? .3048 : 1;
    root.updateMatrixWorld(true);
    let box = new THREE.Box3().setFromObject(root);
    let size = box.getSize(new THREE.Vector3());
    let fit = 1;
    if (model.fit !== false) {
      const target = Math.max(0.5, num(model.targetHeight, num(def.dims && def.dims.h, 4)));
      fit = target / Math.max(0.001, size.y * unitScale);
    }
    const s = unitScale * fit;
    root.scale.setScalar(s);
    root.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(root);
    const c = box.getCenter(new THREE.Vector3());
    root.position.set(-c.x, -box.min.y, -c.z);
    const wrap = new THREE.Group();
    if (model.up === 'Z') wrap.rotation.x = -Math.PI / 2;
    wrap.add(root);
    wrap.updateMatrixWorld(true);
    const b2 = new THREE.Box3().setFromObject(wrap);
    wrap.position.y -= b2.min.y;
    wrap.updateMatrixWorld(true);
    const b3 = new THREE.Box3().setFromObject(wrap);
    const ds = b3.getSize(new THREE.Vector3());
    return { object: wrap, dims: { w: Math.max(.1, ds.x), d: Math.max(.1, ds.z), h: Math.max(.1, ds.y) } };
  }

  function loadCustomModel(def) {
    if (!def || !def.custom) return Promise.resolve(null);
    if (P3.modelCache.has(def.id)) return Promise.resolve(P3.modelCache.get(def.id));
    P3.loadPromises = P3.loadPromises || new Map();
    if (P3.loadPromises.has(def.id)) return P3.loadPromises.get(def.id);
    const blob = def.modelBlob;
    if (!blob) return Promise.reject(new Error('مدل ذخیره‌شده پیدا نشد.'));
    const ext = String(def.format || (def.model && def.model.format) || '').toLowerCase().replace(/^\./, '');
    const p = new Promise((resolve, reject) => {
      const finish = obj => {
        try {
          const norm = normalizeModel(obj, def);
          P3.modelCache.set(def.id, norm);
          P3.loadPromises.delete(def.id);
          resolve(norm);
        } catch (e) { P3.loadPromises.delete(def.id); reject(e); }
      };
      const fail = err => { P3.loadPromises.delete(def.id); reject(err || new Error('مدل خوانده نشد.')); };
      try {
        if (ext === 'glb' || ext === 'gltf') {
          if (!THREE.GLTFLoader) { fail(new Error('GLTFLoader در دسترس نیست.')); return; }
          const loader = new THREE.GLTFLoader();
          const fr = new FileReader();
          fr.onerror = fail;
          fr.onload = () => {
            try {
              if (ext === 'glb') loader.parse(fr.result, '', gltf => finish(gltf.scene || gltf.scenes[0]), fail);
              else loader.parse(String(fr.result), '', gltf => finish(gltf.scene || gltf.scenes[0]), fail);
            } catch (e) { fail(e); }
          };
          if (ext === 'glb') fr.readAsArrayBuffer(blob); else fr.readAsText(blob);
        } else if (ext === 'obj') {
          if (!THREE.OBJLoader) { fail(new Error('OBJLoader در دسترس نیست.')); return; }
          const loader = new THREE.OBJLoader();
          const fr = new FileReader();
          fr.onerror = fail;
          fr.onload = () => { try { finish(loader.parse(String(fr.result))); } catch (e) { fail(e); } };
          fr.readAsText(blob);
        } else fail(new Error('فرمت مدل پشتیبانی نمی‌شود.'));
      } catch (e) { fail(e); }
    });
    P3.loadPromises.set(def.id, p);
    return p;
  }

  function importModelFile(file) {
    const ext = String(file.name.split('.').pop() || '').toLowerCase();
    if (['glb', 'gltf', 'obj'].indexOf(ext) < 0) { modelMsg('فقط GLB، glTF و OBJ پذیرفته می‌شود.'); return; }
    if (file.size > 30 * 1024 * 1024) { modelMsg('حجم فایل بیش از ۳۰ مگابایت است.'); return; }
    modelMsg('در حال خواندن مدل…');
    const unit = ($p('p3ModelUnit') && $p('p3ModelUnit').value) || 'm';
    const up = ($p('p3ModelUp') && $p('p3ModelUp').value) || 'Y';
    const fit = !$p('p3ModelFit') || $p('p3ModelFit').checked;
    const name = file.name.replace(/\.[^.]+$/, '');
    const row = {
      id: uid('LIB:USR:'), nameFa: name, nameEn: name, group: 'custom', category: 'other', subcategory: 'custom',
      tags: ['مدل سفارشی'], format: ext, custom: true, isDemo: false, status: 'published', catalogVersion: 1,
      author: P3.user || 'USR:admin', version: 1,
      model: { kind: 'custom', format: ext, unit, up, fit, targetHeight: 4 },
      modelBlob: file, dims: { w: 1, d: 1, h: 4 }, heightOffset: 0,
      anchor: { x: 0, y: 0, z: 0 },
      snap: { point: true, line: false, grid: true, targets: ['building', 'room', 'cadVertex'] },
      symbol: { svg: DEFAULT_SYMBOL, anchor: [0.5, 1], size: [28, 36] },
      propertiesSchema: [
        { key: 'height', titleFa: 'ارتفاع', type: 'number', unit: 'm', default: 4 },
        { key: 'sourceFile', titleFa: 'فایل', type: 'text', unit: null, default: file.name }
      ],
      terminalsSchema: [{ name: 'PWR', type: 'power', capacity: 1, direction: 'in', position: { x: 0, y: 1, z: 0 } }],
      defaultStatus: 'installed'
    };
    loadCustomModel(row).then(norm => {
      row.dims = norm.dims;
      row.propertiesSchema[0].default = +norm.dims.h.toFixed(2);
      const thumb = makeThumb(norm.object, norm.dims);
      if (thumb) row.thumb = thumb;
      return P0.put('library', row);
    }).then(() => loadCatalog()).then(() => {
      switchTab('cat');
      P3.group = 'custom';
      renderCatalog();
      modelMsg('مدل «' + name + '» افزوده شد.');
      toastMsg('مدل سفارشی به کتابخانه افزوده شد.');
      armItem(row.id);
    }).catch(e => {
      console.warn('[P3] model import failed', e);
      modelMsg('مدل بارگذاری نشد: ' + (e && e.message ? e.message : 'خطای ناشناخته'));
    });
  }
  function modelMsg(msg) {
    const el = $p('p3ModelMsg');
    if (el) { el.textContent = msg; el.classList.remove('hidden'); }
  }

  function downloadFile(name, text, type) {
    const blob = new Blob([text], { type: type || 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 500);
  }
  function exportGeoJSON() {
    const fc = {
      type: 'FeatureCollection', name: 'placed_items',
      features: P3.items.map(it => ({
        type: 'Feature', id: it.id,
        geometry: { type: 'Point', coordinates: [it.lon, it.lat, it.z] },
        properties: Object.assign({}, it.properties || {}, {
          id: it.id, name: it.name, libraryId: it.libraryId, status: it.status,
          groupId: it.groupId || null, locked: !!it.locked, visible: it.visible !== false,
          rotation: it.rotation, scale: it.scale, heightOffset: it.heightOffset, z: it.z,
          attrs: it.properties || {}, terminalIds: it.terminalIds || [], createdAt: it.createdAt, updatedAt: it.updatedAt
        })
      }))
    };
    downloadFile('placed_items.geojson', JSON.stringify(fc, null, 2), 'application/geo+json;charset=utf-8');
    toastMsg('خروجی GeoJSON ساخته شد.');
  }
  function exportJson() {
    const data = {
      type: 'P3PlacedItems', version: 1, exportedAt: new Date().toISOString(),
      items: P3.items, terminals: P3.placedTerminals, cables: P3.cables
    };
    downloadFile('placed_items.json', JSON.stringify(data, null, 2), 'application/json;charset=utf-8');
    toastMsg('خروجی JSON ساخته شد.');
  }
  function importData(obj) {
    let rows = [];
    if (obj && obj.type === 'FeatureCollection' && Array.isArray(obj.features)) {
      rows = obj.features.map(f => {
        const p = f.properties || {};
        return {
          id: p.id || f.id, name: p.name, libraryId: p.libraryId,
          lon: f.geometry && f.geometry.coordinates ? f.geometry.coordinates[0] : p.lon,
          lat: f.geometry && f.geometry.coordinates ? f.geometry.coordinates[1] : p.lat,
          z: f.geometry && f.geometry.coordinates ? f.geometry.coordinates[2] : p.z,
          heightOffset: p.heightOffset, rotation: p.rotation, scale: p.scale,
          status: p.status, groupId: p.groupId, locked: p.locked, visible: p.visible,
          properties: p.attrs || p.properties || {}
        };
      });
    } else if (obj && Array.isArray(obj.items)) rows = obj.items;
    else if (Array.isArray(obj)) rows = obj;
    if (!rows.length) { toastMsg('فایل ورودی عنصری ندارد.'); return; }
    const before = stateSnapshot();
    let added = 0, skipped = 0;
    rows.forEach(r => {
      const def = itemDef(r.libraryId);
      if (!def || !isFinite(r.lon) || !isFinite(r.lat)) { skipped++; return; }
      const hOff = isFinite(r.heightOffset) ? r.heightOffset : (isFinite(r.z) ? r.z - P3.groundElevation : num(def.heightOffset, 0));
      const oldId = r.id && !P3.byId.has(r.id) && String(r.id).startsWith('PL:') ? r.id : null;
      const made = makeItem(def, +r.lon, +r.lat, {
        name: r.name, heightOffset: hOff, rotation: num(r.rotation, 0), scale: num(r.scale, 1),
        status: r.status, groupId: r.groupId || null, locked: !!r.locked, visible: r.visible !== false,
        properties: Object.assign({}, defaultProps(def), r.properties || {}), source: 'import'
      });
      if (oldId) {
        made.item.id = oldId;
        made.terms.forEach(t => { t.equipmentId = oldId; });
      }
      P3.items.push(made.item);
      P3.placedTerminals.push(...made.terms);
      syncFeature(made.item);
      added++;
    });
    P3.chain = P3.chain.then(() => persistAll()).then(() => {
      pushHistory(before);
      P2.invalidate && P2.invalidate();
      refresh3D(); renderAll(); updateCountsUI();
      toastMsg('ورود انجام شد: ' + added.toLocaleString('fa-IR') + ' عنصر' + (skipped ? '، ' + skipped.toLocaleString('fa-IR') + ' رد شد' : ''));
    }).catch(e => { console.warn(e); toastMsg('ورود عناصر انجام نشد.'); });
  }
  function importFile(file) {
    const fr = new FileReader();
    fr.onerror = () => toastMsg('فایل خوانده نشد.');
    fr.onload = () => {
      try { importData(JSON.parse(String(fr.result))); }
      catch (e) { console.warn(e); toastMsg('JSON معتبر نیست.'); }
    };
    fr.readAsText(file);
  }


  /* ---------------- cable connection using the P0 terminal model ---------------- */
  function terminalsOf(id) {
    return P3.placedTerminals.filter(t => t.equipmentId === id);
  }
  function startCable() {
    const it = currentItem();
    if (!it) return;
    const ts = terminalsOf(it.id);
    if (!ts.length) { toastMsg('این عنصر پورت ارتباطی ندارد.'); return; }
    P3.cableFrom = it.id;
    const hint = $p('p3PlaceHint');
    if (hint) hint.textContent = 'اتصال کابل: عنصر مقصد را روی نقشه یا نمای سه‌بعدی کلیک کنید. Esc برای انصراف.';
    toastMsg('عنصر مقصد کابل را انتخاب کنید.');
  }
  async function connectCable(fromId, toId) {
    if (!fromId || !toId || fromId === toId) return;
    const fromT = terminalsOf(fromId).find(t => (t.used || 0) < (t.capacity || 1)) || terminalsOf(fromId)[0];
    const toT = terminalsOf(toId).find(t => (t.used || 0) < (t.capacity || 1)) || terminalsOf(toId)[0];
    if (!fromT || !toT) { toastMsg('پورت آزاد برای اتصال پیدا نشد.'); return; }
    const a = P3.itemById.get(fromId), b = P3.itemById.get(toId);
    if (!a || !b) return;
    const az = itemFloorY(a) + Math.max(0.35, (a.heightOffset || 0));
    const bz = itemFloorY(b) + Math.max(0.35, (b.heightOffset || 0));
    const cable = {
      id: uid('CBL:PL:'), name: 'کابل ' + fromT.name + ' — ' + toT.name, type: 'fiber',
      fromTerminalId: fromT.id, toTerminalId: toT.id,
      fromItemId: a.id, toItemId: b.id,
      buildingId: a.buildingId || b.buildingId || null,
      floorIds: [a.floorId, b.floorId].filter(Boolean),
      isRiser: !!(a.floorId && b.floorId && a.floorId !== b.floorId),
      route: { type: 'LineString', coordinates: [[a.lon, a.lat, az], [b.lon, b.lat, bz]] },
      diameter: 0.02, length: (() => { try { const p = ll2loc(a.lon, a.lat), q = ll2loc(b.lon, b.lat); return +Math.hypot(q[0] - p[0], q[1] - p[1], bz - az).toFixed(1); } catch (_) { return null; } })(),
      status: 'installed', medium: 'fiber', enclosureIds: [],
      source: 'library', placed: true, createdBy: P3.user || 'USR:admin', createdAt: Date.now()
    };
    const allowed = await guardRuleCheck([{ kind: 'cable', row: cable }], 'اتصال کابل ' + (a.name || '') + ' — ' + (b.name || ''));
    if (!allowed) return;
    fromT.used = (fromT.used || 0) + 1;
    toT.used = (toT.used || 0) + 1;
    P3.cables.push(cable);
    P3.cableFrom = null;
    P3.chain = P3.chain.then(() => Promise.all([
      P0.put('cables', cable), P0.putMany('terminals', [fromT, toT])
    ])).then(() => {
      P2.invalidate && P2.invalidate();
      renderCables(); update2D();
      try { if (window.ISP && ISP.active && ISP.refreshIndoor) ISP.refreshIndoor(); } catch (_) {}
      toastMsg('کابل به پورت‌های ' + fromT.name + ' و ' + toT.name + ' متصل شد.');
    }).catch(e => { console.warn(e); toastMsg('ثبت کابل انجام نشد.'); });
  }
  function renderCables() {
    if (!map || !map.getSource) return;
    update2D();
    if (!P3.cableRoot) return;
    clearGroup(P3.cableRoot);
    P3.cables.forEach(c => {
      if (!c.route || !c.route.coordinates || c.route.coordinates.length < 2) return;
      if (P3.scope && c.buildingId && c.buildingId !== P3.scope.buildingId) return;
      if (!c.isEntrance && P3.scope && c.floorIds && c.floorIds.length && P3.scope.floors &&
          !c.floorIds.some(f => P3.scope.floors.has(f))) return;
      const offA = (window.ISP && ISP.active && typeof ISP.floorOffset === 'function')
        ? num(ISP.floorOffset(c.floorIds && c.floorIds[0]), 0) : 0;
      const offB = (window.ISP && ISP.active && typeof ISP.floorOffset === 'function')
        ? num(ISP.floorOffset(c.floorIds && c.floorIds[c.floorIds.length - 1]), 0) : offA;
      const pts = c.route.coordinates.map((p, i) => {
        const base = p.length > 2 ? num(p[2], 0.35) : 0.35;
        const o = i === 0 ? offA : (i === c.route.coordinates.length - 1 ? offB : (offA + offB) / 2);
        return worldOf(p[0], p[1], base + o);
      });
      if (pts.length < 2) return;
      const traced = !!(P3.trace && P3.trace.cables && P3.trace.cables.has(c.id));
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({
        color: traced ? 0xffe600 : (c.isRiser ? 0xff8a00 : 0x22a6b3),
        transparent: true, opacity: traced ? 1 : .9, linewidth: c.isRiser ? 2 : 1
      });
      const line = new THREE.Line(geo, mat);
      line.userData.cableId = c.id;
      P3.cableRoot.add(line);
      [pts[0], pts[pts.length - 1]].forEach(p => {
        const s = new THREE.Mesh(GEO.sph, MATS.cyan);
        s.position.copy(p); s.scale.setScalar(.18); P3.cableRoot.add(s);
      });
    });
    if (P3.cableRoot) P3.cableRoot.visible = browserOn();
  }

  /* ---------------- app hooks ---------------- */
  function infoRows(it, def) {
    const props = it.properties || {};
    const rows = [];
    const row = (k, v) => rows.push('<tr><th>' + esc(k) + '</th><td>' + esc(v == null || v === '' ? '—' : v) + '</td></tr>');
    row('شناسه', it.id);
    row('کتابخانه', def.nameFa || it.libraryId);
    row('دسته', GROUP_FA[def.group] || def.group || '');
    row('وضعیت', (STATUS[it.status] || {}).fa || it.status);
    row('گروه', it.groupId || '—');
    row('E / N', (() => { try { const p = fwd(it.lon, it.lat); return (+p[0]).toFixed(1) + ' / ' + (+p[1]).toFixed(1); } catch (_) { return '—'; } })());
    if (it.floorId) {
      const fl = floorRecord(it.floorId) || {};
      row('ساختمان', it.buildingId || '—');
      row('طبقه', fl.name || it.floorId);
      row('اتاق', it.roomId || '—');
      row('ارتفاع از کف طبقه', num(it.localY, num(it.heightOffset, 0)).toFixed(1) + ' m');
      row('تراز مطلق', itemFloorY(it).toFixed(1) + ' m');
    } else row('ارتفاع از زمین', num(it.heightOffset, 0).toFixed(1) + ' m');
    row('چرخش', num(it.rotation, 0).toFixed(1) + '°');
    row('مقیاس', num(it.scale, 1).toFixed(2));
    row('پورت‌ها', (it.terminalIds || []).length);
    (def.propertiesSchema || []).forEach(p => row(p.titleFa || p.key, props[p.key]));
    return rows.join('');
  }
  function infoChips(it) {
    const def = itemDef(it.libraryId) || {};
    const fl = it.floorId ? (floorRecord(it.floorId) || {}) : null;
    return [
      ['کتابخانه', def.nameFa || it.libraryId],
      ...(fl ? [['طبقه', fl.name || it.floorId]] : []),
      ['وضعیت', (STATUS[it.status] || {}).fa || it.status],
      ['پورت', (it.terminalIds || []).length.toLocaleString('fa-IR')],
      ['گروه', it.groupId || '—']
    ];
  }
  function infoExtra(it) {
    const indoor = !!it.floorId;
    return '<button type="button" data-p3="edit3d">ویرایش سه‌بعدی</button>' +
      '<button type="button" data-p3="cable">اتصال کابل</button>' +
      (indoor ? '<button type="button" data-p3="trace">ردیابی مسیر</button>' : '') +
      (indoor && it.role === 'riser' ? '<button type="button" data-p3="cut" class="danger">شبیه‌سازی قطع رایزر</button>' : '') +
      '<button type="button" data-p3="duplicate">تکرار</button>' +
      '<button type="button" data-p3="delete" class="danger">حذف</button>';
  }
  function infoFor(f) {
    if (!f || !P3.isPlacedId(f.id)) return null;
    const it = P3.itemById.get(f.id);
    if (!it) return null;
    const def = itemDef(it.libraryId) || {};
    const docs = (typeof docsPanelHTML === 'function') ? docsPanelHTML(f) : '<div class="empty">پیوستی ثبت نشده است.</div>';
    return {
      title: it.name,
      badge: (STATUS[it.status] || {}).fa || it.status,
      badgeClass: (STATUS[it.status] || {}).cls || '',
      chips: infoChips(it),
      tabs: [
        ['مشخصات', infoRows(it, def)],
        ['پورت‌ها', (it.terminalIds || []).map((id, i) => {
          const t = P3.placedTerminals.find(x => x.id === id) || {};
          return '<tr><th>' + esc(t.name || ('PORT-' + (i + 1))) + '</th><td>' + esc(t.type || '') + ' · ظرفیت ' + esc(t.capacity || 1) + ' · استفاده ' + esc(t.used || 0) + '</td></tr>';
        }).join('') || '<tr><th>پورت</th><td>—</td></tr>'],
        ['شناسه', '<tr><th>کتابخانه</th><td>' + esc(it.libraryId) + '</td></tr><tr><th>ساخته‌شده</th><td>' + esc(it.createdAt ? new Date(it.createdAt).toLocaleString('fa-IR') : '—') + '</td></tr>'],
        ['پیوست‌ها', docs]
      ],
      extra: infoExtra(it)
    };
  }
  function bindInfo(root, f) {
    if (!root) return;
    root.querySelectorAll('[data-p3]').forEach(b => {
      b.onclick = e => {
        e.preventDefault();
        const a = b.dataset.p3;
        if (a === 'edit3d') beginEdit();
        else if (a === 'cable') startCable();
        else if (a === 'trace') { try { ISP.trace(P3.selected); } catch (_) {} }
        else if (a === 'cut') { try { ISP.cutRiser(P3.selected); } catch (_) {} }
        else if (a === 'duplicate') duplicateItem();
        else if (a === 'delete') removeItem(P3.selected);
        else if (a === 'focus') selectItem(P3.selected, true);
      };
    });
  }

  function onTool(t) {
    const toolEl = $p('tool');
    if (toolEl) toolEl.classList.toggle('p3-open', t === 'library');
    if (t === 'library') {
      bindUI();
      paintPanes();
      if (P3.layersReady) update2D();
      setTimeout(() => {
        ensureMapLayers();
        renderAll();
        updateCountsUI();
        observeThumbs($p('tool'));
        if (typeof mode !== 'undefined' && mode === '2d' && innerWidth > 900) { try { setMode('split'); } catch (_) {} }
      }, 40);
    } else {
      if (P3.armed) setArmed(null);
      if (P3.editing) endEdit();
    }
  }

  function mapPlacedHit(e) {
    if (!map || !map.getLayer) return null;
    const box = [[e.point.x - 12, e.point.y - 12], [e.point.x + 12, e.point.y + 12]];
    const layers = ['placed-sym', 'placed-sym-sel', 'placed-halo', 'placed-label'].filter(id => map.getLayer(id));
    let hits = [];
    try { hits = layers.length ? map.queryRenderedFeatures(box, { layers }) : map.queryRenderedFeatures(box); } catch (_) {}
    const h = hits.find(x => x.properties && P3.isPlacedId(x.properties.id));
    return h ? h.properties.id : null;
  }
  function onMapClick(e) {
    if (!P3.ready) return false;
    const alt = e.originalEvent && e.originalEvent.altKey;
    const hit = mapPlacedHit(e);
    if (P3.cableFrom) {
      if (hit) { connectCable(P3.cableFrom, hit); return true; }
      P3.cableFrom = null;
      toastMsg('اتصال کابل لغو شد.');
      return true;
    }
    if (P3.armed) {
      updateGhostAt(e.lngLat.lng, e.lngLat.lat, { alt });
      commitHover();
      return true;
    }
    if (hit) { selectItem(hit, false); return true; }
    return false;
  }
  function onMapMove(e) {
    if (!P3.ready || !P3.armed) return;
    updateGhostAt(e.lngLat.lng, e.lngLat.lat, { alt: e.originalEvent && e.originalEvent.altKey });
  }
  function on3DClick(e) {
    if (!P3.ready) return false;
    if (typeof transform !== 'undefined' && transform && transform.dragging) return false;
    if (P3.cableFrom) {
      const h = pickAt(e, true, false);
      const id = h ? resolveHit(h) : null;
      if (id && P3.isPlacedId(id)) { connectCable(P3.cableFrom, id); return true; }
      return true;
    }
    if (P3.armed) {
      const p = (window.ISP && ISP.active && typeof ISP.groundPoint === 'function') ? ISP.groundPoint(e) : groundPoint(e);
      if (!p) return true;
      const ll = llOf(p.x, p.z);
      updateGhostAt(ll[0], ll[1], { alt: e.altKey });
      commitHover();
      return true;
    }
    const h = pickAt(e, true, false);
    if (h && h.object) {
      const id = resolveHit(h);
      if (id && P3.isPlacedId(id)) { selectItem(id, false); return true; }
    }
    return false;
  }
  function on3DMove(e) {
    if (!P3.ready || !P3.armed) return;
    const p = (window.ISP && ISP.active && typeof ISP.groundPoint === 'function') ? ISP.groundPoint(e) : groundPoint(e);
    if (!p) return;
    const ll = llOf(p.x, p.z);
    updateGhostAt(ll[0], ll[1], { alt: e.altKey });
  }
  function onKey(e) {
    const tag = e.target && e.target.tagName;
    if (tag && /INPUT|SELECT|TEXTAREA/.test(tag)) return false;
    if (e.key === 'Escape') {
      if (P3.cableFrom) { P3.cableFrom = null; toastMsg('اتصال کابل لغو شد.'); return true; }
      if (P3.armed) { setArmed(null); return true; }
      if (P3.editing) { endEdit(); refresh3D(); return true; }
    }
    if (e.key === 'r' || e.key === 'R') {
      if (P3.armed) { rotateArmed(e.shiftKey ? -15 : 15); return true; }
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && P3.selected && !(P3.itemById.get(P3.selected) || {}).locked) {
      e.preventDefault(); removeItem(P3.selected); return true;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      if (P3.history.length && (P3.selected || (typeof S !== 'undefined' && S.activeTool === 'library'))) { e.preventDefault(); undo(); return true; }
    }
    if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
      if (P3.future.length && (P3.selected || (typeof S !== 'undefined' && S.activeTool === 'library'))) { e.preventDefault(); redo(); return true; }
    }
    return false;
  }
  function onTransform() { if (P3.editing) applyProxy(); }
  function onTransformCommit() { if (P3.editing) commitProxy(); }

  function setVisible(v) {
    const show = v !== false;
    if (typeof G !== 'undefined') { if (G.lib) G.lib.visible = show; if (G.plcab) G.plcab.visible = show; }
    if (P3.batRoot) P3.batRoot.visible = show;
    if (P3.customRoot) P3.customRoot.visible = show;
    if (P3.cableRoot) P3.cableRoot.visible = show;
    if (P3.ghostRoot) P3.ghostRoot.visible = show;
    if (P3.selObj) P3.selObj.visible = show;
    update2D();
  }

  P3.validateCatalog = function () {
    const out = { total: P3.catalog.size, errors: [], empty: [] };
    P3.catalog.forEach((def, id) => {
      try {
        if (def.custom) {
          if (!def.modelBlob) out.errors.push({ id, error: 'custom model blob missing' });
          return;
        }
        const parts = partsFor(def);
        if (!parts.length) out.empty.push(id);
        parts.forEach((p, i) => {
          if (!p || !GEO[p.g]) out.errors.push({ id, i, error: 'geometry ' + (p && p.g) });
          else if (!MATS[p.mat]) out.errors.push({ id, i, error: 'material ' + p.mat });
          else if (!p.pos || !p.scale) out.errors.push({ id, i, error: 'transform' });
        });
      } catch (e) { out.errors.push({ id, error: String(e) }); }
    });
    return out;
  };
  P3.armItem = armItem;
  P3.setArmed = setArmed;
  P3.removeItem = removeItem;
  P3.undo = undo;
  P3.redo = redo;
  P3.importModelFile = importModelFile;
  P3.loadCustomModel = loadCustomModel;
  P3.partsFor = partsFor;
  P3.addPlacedMany = addPlacedMany;
  P3.removeMany = removeMany;
  P3.connectCable = connectCable;
  P3.startCable = startCable;
  P3.beginEdit = beginEdit;
  P3.endEdit = endEdit;
  P3.exportGeoJSON = exportGeoJSON;
  P3.exportJson = exportJson;
  P3.importData = importData;
  P3.isPlacedId = id => P3.byId.has(String(id || ''));
  P3.pickTargets = pickTargets;
  P3.resolveHit = resolveHit;
  P3.select = selectItem;
  P3.clearSelection = clearSelection;
  P3.setVisible = setVisible;
  P3.setBoundaryBlock = v => { P3.boundaryBlock = !!v; };
  P3.infoFor = infoFor;
  P3.bindInfo = bindInfo;
  P3.onTool = onTool;
  P3.onMapClick = onMapClick;
  P3.onMapMove = onMapMove;
  P3.on3DClick = on3DClick;
  P3.on3DMove = on3DMove;
  P3.onKey = onKey;
  P3.onTransform = onTransform;
  P3.onTransformCommit = onTransformCommit;
  P3.refresh = () => { refresh3D(); renderAll(); updateCountsUI(); };
  P3.refresh2D = update2D;
  P3.renderCables = renderCables;
  P3.itemFloorY = itemFloorY;
  P3.floorRecord = floorRecord;
  P3.buildingRecord = buildingRecord;
  P3.setScope = function (scope) {
    P3.scope = scope || null;
    refresh3D();
    renderCables();
    update2D();
  };
  P3.reload = async function () {
    const keep = P3.selected;
    await loadPlaced();
    P3.selected = keep && P3.itemById.has(keep) ? keep : null;
    try { if (!P3.selected && typeof S !== 'undefined') S.sel = null; } catch (_) {}
    renderCables();
    refresh3D();
    renderAll();
    updateCountsUI();
    return { items: P3.items.length, cables: P3.cables.length };
  };
  P3.setTrace = function (trace) {
    P3.trace = trace || null;
    renderCables();
  };
  P3.thumbUrl = thumbUrl;
  P3.getThumb = id => P3.thumbs.get(String(id || '')) || null;
  P3.renderThumb = id => { const def = itemDef(id); return def ? renderDefThumb(def) : null; };
  P3.warmThumbs = (n) => { [...P3.catalog.values()].slice(0, Math.max(1, n || 12)).forEach(queueThumb); };
  P3.thumbCount = () => P3.thumbs.size;
  P3.thumbCacheInfo = () => ({ cached: P3.thumbs.size, pending: P3.thumbLoading.size, queued: P3.thumbQueue.length });


  /* ---------------- drag/drop, wheel, benchmark and boot ---------------- */
  function setupDrop() {
    const coord2ll = (e, el) => {
      try {
        const r = el.getBoundingClientRect();
        if (el === map.getCanvas()) return map.unproject([e.clientX - r.left, e.clientY - r.top]);
      } catch (_) {}
      try {
        const p = groundPoint(e);
        if (p) { const ll = llOf(p.x, p.z); return { lng: ll[0], lat: ll[1] }; }
      } catch (_) {}
      try { const c = map.getCenter(); return { lng: c.lng, lat: c.lat }; } catch (_) { return null; }
    };
    const handle = (e, el) => {
      const dt = e.dataTransfer;
      if (!dt) return;
      const file = dt.files && dt.files[0];
      if (file) {
        e.preventDefault(); e.stopPropagation();
        importModelFile(file);
        return;
      }
      const lib = dt.getData('text/p3lib');
      if (!lib) return;
      e.preventDefault(); e.stopPropagation();
      const ll = coord2ll(e, el);
      if (!ll) return;
      armItem(lib);
      updateGhostAt(ll.lng, ll.lat, {});
      commitHover();
    };
    const bind = el => {
      if (!el) return;
      el.addEventListener('dragover', e => {
        const dt = e.dataTransfer;
        if (dt && (dt.types.indexOf('Files') >= 0 || dt.types.indexOf('text/p3lib') >= 0)) { e.preventDefault(); e.stopPropagation(); }
      });
      el.addEventListener('drop', e => handle(e, el));
    };
    try { bind(map.getCanvas()); } catch (_) {}
    try { bind(ren.domElement); } catch (_) {}
  }
  function setupWheel() {
    const h = e => {
      if (!P3.armed || !e.shiftKey) return;
      e.preventDefault(); e.stopPropagation();
      scaleArmed(e.deltaY < 0 ? 1.08 : .92);
    };
    try { map.getCanvas().addEventListener('wheel', h, { passive: false, capture: true }); } catch (_) {}
    try { ren.domElement.addEventListener('wheel', h, { passive: false, capture: true }); } catch (_) {}
  }

  P3.benchmark = async function (n) {
    const count = Math.max(1, Math.min(5000, n || 1000));
    const def = itemDef('LIB:BOLLARD') || [...P3.catalog.values()][0];
    if (!def) { toastMsg('کاتالوگ خالی است.'); return null; }
    try {
      const c = map.getCenter();
      const p0 = ll2loc(c.lng, c.lat);
      const cols = Math.ceil(Math.sqrt(count));
      const spacing = 4;
      const pts = [];
      for (let i = 0; i < count; i++) {
        const x = p0[0] + (i % cols - cols / 2) * spacing;
        const z = p0[1] + (Math.floor(i / cols) - cols / 2) * spacing;
        const ll = loc2ll(x, z);
        pts.push({ lon: ll[0], lat: ll[1] });
      }
      const t0 = performance.now();
      await addPlacedMany(pts, { def, rotation: 0, scale: 1, source: 'benchmark', noHistory: true });
      const ms = performance.now() - t0;
      toastMsg('بنچمارک: ' + count.toLocaleString('fa-IR') + ' عنصر در ' + Math.round(ms).toLocaleString('fa-IR') + ' میلی‌ثانیه ساخته شد.');
      return { count, ms, placed: P3.items.length };
    } catch (e) { console.warn(e); toastMsg('بنچمارک انجام نشد.'); return null; }
  };
  P3.clearBenchmark = function () {
    const ids = P3.items.filter(it => it.source === 'benchmark').map(it => it.id);
    if (!ids.length) { toastMsg('عنصر بنچمارکی وجود ندارد.'); return Promise.resolve(); }
    return removeMany(ids, true).then(() => toastMsg(ids.length.toLocaleString('fa-IR') + ' عنصر بنچمارک حذف شد.'));
  };
  P3.measureFPS = function (duration) {
    const ms = Math.max(500, duration || 2000);
    return new Promise(resolve => {
      const t0 = performance.now();
      let frames = 0;
      const tick = () => {
        frames++;
        if (performance.now() - t0 < ms) requestAnimationFrame(tick);
        else resolve({ frames, ms: performance.now() - t0, fps: frames / ((performance.now() - t0) / 1000) });
      };
      requestAnimationFrame(tick);
    });
  };

  async function boot() {
    try {
      const ok = await waitFor(() => window.P0 && P0.ready, 240);
      if (!ok) console.warn('[P3] P0 did not become ready');
      await waitFor(() => typeof map !== 'undefined' && map && map.loaded && map.loaded() && typeof G !== 'undefined', 240);
      sceneRoots();
      P3.user = (window.P0 && P0.currentUser) || 'USR:admin';
      await loadGround();
      await loadCatalog();
      await loadThumbCache();
      await loadPlaced();
      bindUI();
      ensureMapLayers();
      if (!P3.layersReady) { map.once('load', () => { ensureMapLayers(); renderAll(); }); }
      renderCables();
      refresh3D();
      renderAll();
      updateCountsUI();
      setVisible(browserOn());
      setupDrop();
      setupWheel();
      try { map.on('styledata', () => setTimeout(ensureMapLayers, 80)); } catch (_) {}
      P3.ready = true;
      console.info('[P3] element library ready', { catalog: P3.catalog.size, placed: P3.items.length, cables: P3.cables.length });
      if (P3.items.length) toastMsg(P3.items.length.toLocaleString('fa-IR') + ' عنصر کتابخانه بازیابی شد.');
    } catch (e) {
      console.warn('[P3] boot failed', e);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

})();
