/* =====================================================================
   Phase 0 — spatial data foundation
   Local-first data model, sample data, users/roles, audit, library,
   rules, column mappings and workspace export/import.
   No backend is required; the store is intentionally backend-ready.
   ===================================================================== */
(function () {
  'use strict';

  const DB_NAME = 'jay_spatial';
  const DB_VER = 3;
  const STORES = [
    'meta', 'sites', 'buildings', 'floors', 'rooms', 'library',
    'equipment', 'terminals', 'cables', 'enclosures', 'penetrations',
    'rules', 'violations', 'mappings', 'users', 'audit', 'workspaces',
    'importedLayers', 'columnTemplates', 'importJobs', 'placed_items'
  ];
  const USER_KEY = 'jay-spatial-user';
  const P0 = { ready: false, currentUser: 'USR:admin', db: null };
  window.P0 = P0;

  /* ---------------- helpers ---------------- */
  const $p = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
  const fmt = n => (typeof n === 'number' && isFinite(n)) ? n.toLocaleString('fa-IR') : String(n == null ? '—' : n);
  const now = () => Date.now();
  const uid = p => p + ':' + now().toString(36) + Math.random().toString(36).slice(2, 7);
  const toast = m => { try { if (typeof window.toast === 'function') window.toast(m); } catch (_) {} };

  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  const rnd = mulberry32(20261128);
  const pick = a => a[Math.floor(rnd() * a.length)];
  const rint = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const rfloat = (a, b) => a + rnd() * (b - a);
  const round = (v, d) => +Number(v).toFixed(d == null ? 6 : d);
  const offsetLL = (lon, lat, dx, dz) => [
    round(lon + dx / (111320 * Math.cos(lat * Math.PI / 180)), 7),
    round(lat + dz / 110950, 7)
  ];
  const distM = (a, b) => Math.hypot(
    (b[0] - a[0]) * 111320 * Math.cos((a[1] + b[1]) / 2 * Math.PI / 180),
    (b[1] - a[1]) * 110950
  );

  /* ---------------- IndexedDB store ---------------- */
  function openDB() {
    if (P0.db) return Promise.resolve(P0.db);
    return new Promise((res, rej) => {
      let r;
      try { r = indexedDB.open(DB_NAME, DB_VER); } catch (e) { rej(e); return; }
      r.onupgradeneeded = () => {
        const db = r.result;
        STORES.forEach(s => { if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' }); });
      };
      r.onsuccess = () => { P0.db = r.result; res(P0.db); };
      r.onerror = () => rej(r.error);
    });
  }
  function getAll(store) {
    return openDB().then(db => new Promise((res, rej) => {
      const t = db.transaction(store, 'readonly');
      const q = t.objectStore(store).getAll();
      q.onsuccess = () => res(q.result || []);
      q.onerror = () => rej(q.error);
    }));
  }
  function put(store, val) {
    return openDB().then(db => new Promise((res, rej) => {
      const t = db.transaction(store, 'readwrite');
      t.objectStore(store).put(val);
      t.oncomplete = () => res();
      t.onerror = () => rej(t.error);
    }));
  }
  function putMany(store, rows) {
    if (!rows || !rows.length) return Promise.resolve();
    return openDB().then(db => new Promise((res, rej) => {
      const t = db.transaction(store, 'readwrite');
      const s = t.objectStore(store);
      rows.forEach(v => s.put(v));
      t.oncomplete = () => res();
      t.onerror = () => rej(t.error);
    }));
  }
  function clearStore(store) {
    return openDB().then(db => new Promise((res, rej) => {
      const t = db.transaction(store, 'readwrite');
      t.objectStore(store).clear();
      t.oncomplete = () => res();
      t.onerror = () => rej(t.error);
    }));
  }
  function del(store, key) {
    return openDB().then(db => new Promise((res, rej) => {
      const t = db.transaction(store, 'readwrite');
      t.objectStore(store).delete(key);
      t.oncomplete = () => res();
      t.onerror = () => rej(t.error);
    }));
  }
  function delMany(store, keys) {
    if (!keys || !keys.length) return Promise.resolve();
    return openDB().then(db => new Promise((res, rej) => {
      const t = db.transaction(store, 'readwrite');
      const s = t.objectStore(store);
      keys.forEach(k => s.delete(k));
      t.oncomplete = () => res();
      t.onerror = () => rej(t.error);
    }));
  }
  async function counts() {
    const out = {};
    for (const s of STORES) out[s] = (await getAll(s)).length;
    return out;
  }
  async function audit(action, entityType, entityId, before, after) {
    await put('audit', {
      id: uid('AUD'), userId: P0.currentUser, action, entityType,
      entityId: entityId || null, before: before || null, after: after || null,
      timestamp: now()
    });
  }

  /* ---------------- data model ---------------- */
  P0.MODEL = {
    version: 1,
    zPolicy: {
      mandatory: true,
      sourcePriority: ['survey', 'cad', 'dem', 'default'],
      datum: 'site-local meters',
      note: 'Z برای همهٔ عوارض شبکه اجباری است؛ در نمای دوبعدی فقط تصویر می‌شود.'
    },
    entities: {
      Site: ['id', 'name', 'crs', 'bbox', 'center', 'groundElevation'],
      Building: ['id', 'siteId', 'name', 'floors'],
      Floor: ['id', 'buildingId', 'level', 'elevation', 'plan'],
      Room: ['id', 'floorId', 'name', 'polygon', 'height'],
      LibraryModel: ['id', 'nameFa', 'nameEn', 'category', 'format', 'modelUri', 'propertiesSchema', 'terminalsSchema', 'version', 'author', 'status'],
      Equipment: ['id', 'libraryId', 'lon', 'lat', 'z', 'rotation', 'scale', 'properties', 'buildingId', 'floorId', 'roomId', 'source', 'terminals'],
      PlacedItem: ['id', 'libraryId', 'name', 'lon', 'lat', 'z', 'rotation', 'scale', 'properties', 'status', 'groupId', 'locked', 'visible', 'terminalIds', 'source'],
      Terminal: ['id', 'equipmentId', 'name', 'type', 'capacity', 'direction', 'position', 'status', 'used'],
      Cable: ['id', 'name', 'type', 'fromTerminalId', 'toTerminalId', 'route', 'diameter', 'length', 'status', 'enclosureIds'],
      Enclosure: ['id', 'type', 'route', 'crossSection', 'capacity', 'cableIds', 'fill'],
      Penetration: ['id', 'buildingId', 'floorId', 'kind', 'lon', 'lat', 'z', 'diameter'],
      Rule: ['id', 'nameFa', 'descriptionFa', 'category', 'scope', 'expression', 'severity', 'version', 'author', 'updatedAt', 'status'],
      Violation: ['id', 'ruleId', 'featureType', 'featureId', 'severity', 'messageFa', 'status', 'detectedAt'],
      ColumnMappingTemplate: ['id', 'nameFa', 'sourceSchema', 'mappings'],
      User: ['id', 'username', 'displayName', 'role'],
      AuditEntry: ['id', 'userId', 'action', 'entityType', 'entityId', 'before', 'after', 'timestamp']
    }
  };

  /* ---------------- sample data ---------------- */
  const prop = (key, titleFa, type, unit, enumValues) => ({ key, titleFa, type, unit: unit || null, enum: enumValues || null });
  const term = (name, type, capacity, direction, pos) => ({
    name, type, capacity, direction: direction || 'bidirectional',
    position: pos || { x: 0, y: 0, z: 0 }
  });

  function libraryRows() {
    return [
      {
        id: 'LIB:ANT-MACRO', nameFa: 'آنتن ماکرو', nameEn: 'Macro Antenna', category: 'antenna',
        format: 'gltf', modelUri: '', version: 1, author: 'USR:admin', status: 'published',
        propertiesSchema: [
          prop('frequency', 'فرکانس', 'number', 'MHz'), prop('height', 'ارتفاع نصب', 'number', 'm'),
          prop('azimuth', 'آزیموت', 'number', 'deg'), prop('gain', 'بهره', 'number', 'dBi')
        ],
        terminalsSchema: [term('FIB-1', 'fiber', 1, 'in'), term('FIB-2', 'fiber', 1, 'out'), term('PWR', 'power', 1, 'in')]
      },
      {
        id: 'LIB:ANT-SECTOR', nameFa: 'آنتن سکتور', nameEn: 'Sector Antenna', category: 'antenna',
        format: 'gltf', modelUri: '', version: 1, author: 'USR:admin', status: 'published',
        propertiesSchema: [
          prop('frequency', 'فرکانس', 'number', 'MHz'), prop('azimuth', 'آزیموت', 'number', 'deg'),
          prop('tilt', 'تیلت', 'number', 'deg'), prop('height', 'ارتفاع نصب', 'number', 'm')
        ],
        terminalsSchema: [term('FIB-1', 'fiber', 1, 'in'), term('PWR', 'power', 1, 'in')]
      },
      {
        id: 'LIB:TOWER', nameFa: 'دکل مخابراتی', nameEn: 'Telecom Tower', category: 'tower',
        format: 'gltf', modelUri: '', version: 1, author: 'USR:admin', status: 'published',
        propertiesSchema: [
          prop('height', 'ارتفاع', 'number', 'm'), prop('structure', 'نوع سازه', 'enum', null, ['lattice', 'monopole', 'guyed']),
          prop('capacity', 'ظرفیت آنتن', 'number', 'count')
        ],
        terminalsSchema: [term('FIB-1', 'fiber', 1, 'in'), term('FIB-2', 'fiber', 1, 'in'), term('PWR-1', 'power', 1, 'in'), term('PWR-2', 'power', 1, 'in')]
      },
      {
        id: 'LIB:MH-FIBER', nameFa: 'منهول فیبر', nameEn: 'Fiber Manhole', category: 'manhole',
        format: 'gltf', modelUri: '', version: 1, author: 'USR:admin', status: 'published',
        propertiesSchema: [
          prop('depth', 'عمق', 'number', 'm'), prop('size', 'ابعاد', 'text'),
          prop('capacity', 'ظرفیت داکت', 'number', 'count')
        ],
        terminalsSchema: [term('FIB-1', 'fiber', 2, 'bidirectional'), term('FIB-2', 'fiber', 2, 'bidirectional')]
      },
      {
        id: 'LIB:BOX-DIST', nameFa: 'جعبهٔ توزیع', nameEn: 'Distribution Box', category: 'cabinet',
        format: 'gltf', modelUri: '', version: 1, author: 'USR:admin', status: 'published',
        propertiesSchema: [
          prop('capacity', 'ظرفیت پورت', 'number', 'count'), prop('ip', 'درجه حفاظت', 'text'),
          prop('installDate', 'تاریخ نصب', 'date')
        ],
        terminalsSchema: [term('FIB-1', 'fiber', 4, 'bidirectional'), term('FIB-2', 'fiber', 4, 'bidirectional'), term('PWR', 'power', 1, 'in')]
      },
      {
        id: 'LIB:TREE', nameFa: 'درخت', nameEn: 'Tree', category: 'landscape',
        format: 'gltf', modelUri: '', version: 1, author: 'USR:admin', status: 'published',
        propertiesSchema: [prop('height', 'ارتفاع', 'number', 'm'), prop('species', 'گونه', 'text')],
        terminalsSchema: []
      },
      {
        id: 'LIB:POLE', nameFa: 'تیر برق', nameEn: 'Power Pole', category: 'pole',
        format: 'gltf', modelUri: '', version: 1, author: 'USR:admin', status: 'published',
        propertiesSchema: [prop('height', 'ارتفاع', 'number', 'm'), prop('material', 'جنس', 'enum', null, ['concrete', 'steel', 'wood'])],
        terminalsSchema: [term('PWR', 'power', 1, 'bidirectional')]
      },
      {
        id: 'LIB:LIGHT', nameFa: 'چراغ معابر', nameEn: 'Street Light', category: 'light',
        format: 'gltf', modelUri: '', version: 1, author: 'USR:admin', status: 'published',
        propertiesSchema: [prop('height', 'ارتفاع', 'number', 'm'), prop('watt', 'توان', 'number', 'W')],
        terminalsSchema: [term('PWR', 'power', 1, 'in')]
      },
      {
        id: 'LIB:RACK', nameFa: 'رک', nameEn: 'Rack', category: 'indoor',
        format: 'gltf', modelUri: '', version: 1, author: 'USR:admin', status: 'published',
        propertiesSchema: [prop('units', 'واحد rack', 'number', 'U'), prop('power', 'توان', 'number', 'kW')],
        terminalsSchema: [term('FIB', 'fiber', 24, 'bidirectional'), term('CU', 'copper', 24, 'bidirectional'), term('PWR', 'power', 2, 'in')]
      },
      {
        id: 'LIB:PATCH', nameFa: 'پچ‌پنل', nameEn: 'Patch Panel', category: 'indoor',
        format: 'gltf', modelUri: '', version: 1, author: 'USR:admin', status: 'published',
        propertiesSchema: [prop('ports', 'تعداد پورت', 'number', 'count'), prop('portType', 'نوع پورت', 'enum', null, ['fiber', 'copper'])],
        terminalsSchema: [term('FIB', 'fiber', 24, 'bidirectional')]
      },
      {
        id: 'LIB:SWITCH', nameFa: 'سوئیچ', nameEn: 'Switch', category: 'indoor',
        format: 'gltf', modelUri: '', version: 1, author: 'USR:admin', status: 'published',
        propertiesSchema: [prop('ports', 'تعداد پورت', 'number', 'count'), prop('uplink', 'پورت uplink', 'text')],
        terminalsSchema: [term('CU', 'copper', 24, 'bidirectional'), term('FIB', 'fiber', 4, 'bidirectional')]
      },
      {
        id: 'LIB:TRAY', nameFa: 'سینی کابل', nameEn: 'Cable Tray', category: 'indoor',
        format: 'gltf', modelUri: '', version: 1, author: 'USR:admin', status: 'published',
        propertiesSchema: [prop('width', 'عرض', 'number', 'mm'), prop('capacity', 'ظرفیت', 'number', 'count')],
        terminalsSchema: []
      }
    ];
  }

  const RULE_CATEGORIES = [
    { key: 'topology', fa: 'توپولوژی و اتصال', icon: '⌗' },
    { key: 'capacity', fa: 'ظرفیت و پرشدگی', icon: '▤' },
    { key: 'clearance', fa: 'فاصله و حریم', icon: '◎' },
    { key: 'geometry', fa: 'هندسه و عمق', icon: '◫' },
    { key: 'quality', fa: 'کیفیت داده', icon: '⚑' }
  ];
  const ruleCatFa = k => (RULE_CATEGORIES.find(c => c.key === k) || {}).fa || 'سایر';
  const SCOPE_FA = { cable: 'کابل', enclosure: 'محفظه', terminal: 'ترمینال', connection: 'اتصال', geometry: 'هندسه', equipment: 'تجهیز', topology: 'توپولوژی', room: 'اتاق' };
  const RULE_SEED_VERSION = 7;
  const REMOVED_RULE_IDS = [
    'RULE:DOUBLE-TERM', 'RULE:TYPE-COMPAT', 'RULE:SELF-LOOP', 'RULE:DUP-CABLE',
    'RULE:OUTDOOR-IN-ROOM', 'RULE:INDOOR-OUTSIDE', 'RULE:PEN-SEAL', 'RULE:RACK-DENSITY',
    'RULE:EMPTY-ROOM', 'RULE:HORIZONTAL-90', 'RULE:POWER-CONDUIT'
  ];
  const ruleCollapsed = new Set();
  let ruleSearchTimer = 0;
  let ruleSelected = null;
  let ruleEditingId = null;

  function ruleRows() {
    const r = (id, nameFa, descriptionFa, category, scope, severity, expression, extra) => ({
      id, nameFa, descriptionFa, category, scope, severity, expression,
      enforceOnCreate: true, ...(extra || {}),
      version: 1, author: 'USR:admin', updatedAt: now(), status: 'published'
    });
    return [
      /* ---- توپولوژی و اتصال ---- */
      r('RULE:FREE-END', 'سر آزاد کابل', 'کابل باید در دو سر به ترمینال متصل باشد.', 'topology', 'topology', 'forbidden', { type: 'freeEnd' }),
      r('RULE:UNUSED-TERM', 'ترمینال بدون استفاده', 'ترمینال آزاد بیش از حد نشانهٔ نقص طراحی است.', 'topology', 'terminal', 'warning', { type: 'unusedTerminal' }, { enforceOnCreate: false }),
      r('RULE:ZERO-LENGTH', 'کابل با طول صفر', 'طول کابل باید بیشتر از حد آستانه باشد.', 'topology', 'cable', 'forbidden', { type: 'zeroLength', minM: 0.5 }),

      /* ---- ظرفیت و پرشدگی ---- */
      r('RULE:DUCT-CAP', 'ظرفیت داکت', 'پرشدگی داکت نباید از سقف تعیین‌شده بیشتر شود.', 'capacity', 'enclosure', 'forbidden', { type: 'fill', maxRatio: 0.8, enclosureType: 'duct' }),
      r('RULE:TRAY-CAP', 'ظرفیت سینی کابل', 'پرشدگی سینی نباید از سقف تعیین‌شده بیشتر شود.', 'capacity', 'enclosure', 'warning', { type: 'fill', maxRatio: 0.7, enclosureType: 'tray' }),
      r('RULE:CHANNEL-CAP', 'ظرفیت کانال', 'پرشدگی کانال نباید از سقف تعیین‌شده بیشتر شود.', 'capacity', 'enclosure', 'warning', { type: 'fill', maxRatio: 0.75, enclosureType: 'channel' }),
      r('RULE:TERM-CAP', 'ظرفیت ترمینال', 'هر ترمینال تک‌ظرفیتی فقط یک کابل می‌پذیرد.', 'capacity', 'terminal', 'forbidden', { type: 'capacity', max: 1 }),
      r('RULE:ROOM-CAP', 'ظرفیت اتاق', 'تعداد تجهیزات هر اتاق نباید از سقف تعیین‌شده بیشتر شود.', 'capacity', 'room', 'warning', { type: 'roomCapacity', max: 8 }),
      r('RULE:TERM-COUNT', 'تعداد ترمینال تجهیز', 'تعداد ترمینال‌های ثبت‌شده نباید از تعریف کتابخانه بیشتر باشد.', 'capacity', 'equipment', 'warning', { type: 'terminalCount' }),
      r('RULE:EMPTY-ENC', 'محفظهٔ بدون کابل', 'محفظهٔ ثبت‌شده باید حداقل یک کابل داشته باشد.', 'capacity', 'enclosure', 'warning', { type: 'emptyEnclosure' }, { enforceOnCreate: false }),

      /* ---- فاصله و حریم ---- */
      r('RULE:SEP-POWER', 'حداقل فاصله از شبکهٔ برق', 'کابل مخابراتی نباید در فاصلهٔ کمتر از حد مجاز از خط برق قرار گیرد.', 'clearance', 'cable', 'forbidden', { type: 'distance', minM: 20, target: 'power' }),
      r('RULE:TOWER-EASEMENT', 'حریم دکل و خط برق', 'دکل نباید داخل حریم خط برق قرار گیرد.', 'clearance', 'equipment', 'forbidden', { type: 'easement', minM: 30, from: ['tower', 'antenna'], target: 'pole' }),
      r('RULE:TOWER-BLD', 'حریم دکل از ساختمان', 'دکل نباید نزدیک‌تر از حد مجاز به ساختمان باشد.', 'clearance', 'equipment', 'warning', { type: 'easement', minM: 5, from: ['tower'], target: 'building' }),
      r('RULE:CAB-BLD', 'حریم کابینت از ساختمان', 'کابینت توزیع نباید نزدیک‌تر از حد مجاز به ساختمان باشد.', 'clearance', 'equipment', 'warning', { type: 'easement', minM: 5, from: ['cabinet'], target: 'building' }),
      r('RULE:MH-SPACING', 'فاصلهٔ منهول‌ها', 'فاصلهٔ دو منهول نباید کمتر از حد مجاز باشد.', 'clearance', 'equipment', 'warning', { type: 'spacing', minM: 25, from: ['manhole'] }),
      r('RULE:PARALLEL-CABLE', 'فاصلهٔ دو کابل موازی', 'دو کابل با نوع متفاوت نباید بیش از حد نزدیک باشند.', 'clearance', 'cable', 'warning', { type: 'parallelSpacing', minM: 1 }),

      /* ---- هندسه و عمق ---- */
      r('RULE:CROSS-Z', 'اختلاف ارتفاع در تقاطع', 'در تقاطع کابل‌های مستقل، اختلاف ارتفاع حداقل باید رعایت شود.', 'geometry', 'geometry', 'forbidden', { type: 'crossing', minDeltaZ: 0.5 }),
      r('RULE:BEND-RADIUS', 'حداقل شعاع خم', 'شعاع خم کابل نباید کمتر از ضریب قطر باشد.', 'geometry', 'geometry', 'warning', { type: 'bend', factor: 10 }),
      r('RULE:DEPTH', 'محدودهٔ عمق مجاز', 'عمق کابل/لوله باید داخل محدودهٔ مجاز باشد.', 'geometry', 'geometry', 'warning', { type: 'depth', minM: 0.6, maxM: 1.5 }),
      r('RULE:SLOPE', 'شیب مجاز مسیر', 'شیب طولی کابل نباید از حد مجاز بیشتر شود.', 'geometry', 'geometry', 'warning', { type: 'slope', maxPct: 25 }),
      r('RULE:CABLE-LENGTH', 'طول مجاز کابل', 'طول کابل نباید از حد مجاز عبور کند.', 'geometry', 'cable', 'warning', { type: 'cableLength', maxM: 500 }),
      r('RULE:CABLE-DIAMETER', 'قطر مجاز کابل', 'قطر کابل باید داخل بازهٔ مجاز باشد.', 'geometry', 'cable', 'warning', { type: 'diameter', minM: 0.005, maxM: 0.03 }),
      r('RULE:ENC-DEPTH', 'عمق مجاز محفظه', 'عمق داکت/کانال باید داخل بازهٔ مجاز باشد.', 'geometry', 'enclosure', 'warning', { type: 'enclosureDepth', minM: 0.3, maxM: 2.2, types: ['duct', 'channel'] }),

      /* ---- کیفیت داده ---- */
      r('RULE:OUT-OF-BOUNDS', 'مختصات خارج از محدوده', 'موقعیت تجهیز باید داخل محدودهٔ سایت باشد.', 'quality', 'equipment', 'forbidden', { type: 'outOfBounds' }),
      r('RULE:ORPHAN-LIB', 'تجهیز بدون تعریف کتابخانه', 'هر تجهیز باید به تعریف معتبر کتابخانه متصل باشد.', 'quality', 'equipment', 'forbidden', { type: 'orphanLibrary' }),
      r('RULE:INVALID-Z', 'ارتفاع Z نامعتبر', 'ارتفاع تجهیز باید مقدار عددی معتبر داشته باشد.', 'quality', 'equipment', 'warning', { type: 'invalidZ' }),
      r('RULE:CABLE-NO-ENC', 'کابل بدون محفظه', 'کابل باید به حداقل یک محفظه (داکت/سینی/کانال) تخصیص یابد.', 'quality', 'cable', 'warning', { type: 'cableEnclosure' }, { enforceOnCreate: false })
    ];
  }

  function buildSample() {
    const CITY = window.CITY || {};
    const meta = CITY.meta || {};
    const center = meta.center || [51.509403, 32.715519];
    const bbox = meta.bbox || [51.4984158, 32.7089028, 51.5203905, 32.7221355];
    const buildingsSrc = (CITY.buildings || []).filter(b => b.ring && b.cen)
      .sort((a, b) => (b.area || 0) - (a.area || 0)).slice(0, 4);
    const sites = [{
      id: 'SITE:ISF', name: 'شهرک علمی تحقیقاتی اصفهان', crs: 'EPSG:4326',
      projectCrs: 'EPSG:32639', bbox, center, groundElevation: 1700
    }];

    const buildings = [], floors = [], rooms = [];
    buildingsSrc.forEach((b, bi) => {
      const bid = 'BLD:' + (bi + 1);
      buildings.push({
        id: bid, siteId: 'SITE:ISF', name: b.name || ('ساختمان ' + (bi + 1)),
        sourceId: b.id, lon: b.cen[0], lat: b.cen[1], area: b.area || 0
      });
      for (let f = 0; f < 3; f++) {
        const fid = bid + ':F' + (f + 1);
        floors.push({ id: fid, buildingId: bid, level: f, elevation: f * 3.5, name: 'طبقهٔ ' + (f + 1) });
        for (let r = 0; r < 5; r++) {
          const rid = fid + ':R' + (r + 1);
          const ox = (r - 2) * 6, oz = ((r % 2) ? 4 : -4);
          const c = offsetLL(b.cen[0], b.cen[1], ox, oz);
          rooms.push({
            id: rid, floorId: fid, name: 'اتاق ' + (f + 1) + '0' + (r + 1),
            polygon: [[c[0] - 0.00004, c[1] - 0.00003], [c[0] + 0.00004, c[1] - 0.00003], [c[0] + 0.00004, c[1] + 0.00003], [c[0] - 0.00004, c[1] + 0.00003], [c[0] - 0.00004, c[1] - 0.00003]],
            height: 3.2, lon: c[0], lat: c[1]
          });
        }
      }
    });

    const catalog = (window.ELEMENT_CATALOG && Array.isArray(window.ELEMENT_CATALOG.items))
      ? window.ELEMENT_CATALOG.items : [];
    const library = libraryRows().concat(catalog);
    const equipment = [], terminals = [];
    let eqSeq = 0;
    const eqByBuilding = {};
    function addEquip(libId, lon, lat, z, extra) {
      const def = library.find(l => l.id === libId);
      if (!def) return null;
      eqSeq++;
      const id = 'EQ:' + String(eqSeq).padStart(4, '0');
      const e = {
        id, libraryId: libId, name: def.nameFa + ' ' + eqSeq,
        lon: round(lon, 7), lat: round(lat, 7), z: round(z, 2),
        rotation: round(rfloat(0, 360), 1), scale: 1,
        properties: {}, buildingId: null, floorId: null, roomId: null,
        source: { layer: 'SAMPLE', handle: id, file: 'sample-data' },
        terminals: []
      };
      def.propertiesSchema.forEach(p => {
        if (p.type === 'number') e.properties[p.key] = p.key === 'height' ? rint(3, 30) : rint(1, 100);
        else if (p.type === 'date') e.properties[p.key] = '2024-0' + rint(1, 9) + '-1' + rint(0, 9);
        else if (p.type === 'enum') e.properties[p.key] = pick(p.enum || ['—']);
        else e.properties[p.key] = '—';
      });
      Object.assign(e, extra || {});
      def.terminalsSchema.forEach((t, ti) => {
        const tid = 'TRM:' + id + ':' + t.name;
        terminals.push({
          id: tid, equipmentId: id, name: t.name, type: t.type,
          capacity: t.capacity, direction: t.direction, position: t.position,
          status: 'free', used: 0
        });
        e.terminals.push(tid);
      });
      equipment.push(e);
      return e;
    }

    buildingsSrc.forEach((b, bi) => {
      const bid = 'BLD:' + (bi + 1);
      const [lon, lat] = b.cen;
      eqByBuilding[bid] = [];
      const put = (lib, dx, dz, z, extra) => {
        const p = offsetLL(lon, lat, dx, dz);
        const e = addEquip(lib, p[0], p[1], z, Object.assign({ buildingId: bid }, extra || {}));
        if (e) eqByBuilding[bid].push(e);
        return e;
      };
      put('LIB:TOWER', 12, 8, 1700 + 3);
      put('LIB:ANT-MACRO', 12, 8, 1700 + 28);
      put('LIB:ANT-SECTOR', 12, 8, 1700 + 24);
      put('LIB:BOX-DIST', -8, 5, 1700 + 1.2);
      put('LIB:MH-FIBER', -18, -10, 1700 - 1.2);
      put('LIB:MH-FIBER', 20, -14, 1700 - 1.2);
      put('LIB:TREE', -24, 12, 1700);
      put('LIB:POLE', 24, 16, 1700 + 9);
      put('LIB:POLE', -26, -18, 1700 + 9);
      put('LIB:LIGHT', 8, 20, 1700 + 7);
      put('LIB:LIGHT', -10, 22, 1700 + 7);
      for (let f = 0; f < 3; f++) {
        const fid = bid + ':F' + (f + 1);
        const fl = floors.find(x => x.id === fid);
        const room = rooms.find(x => x.floorId === fid);
        const z = 1700 + (fl ? fl.elevation : f * 3.5) + 1;
        put('LIB:RACK', -4, 0, z, { floorId: fid, roomId: room ? room.id : null });
        put('LIB:PATCH', -2, 0, z, { floorId: fid, roomId: room ? room.id : null });
        put('LIB:SWITCH', 0, 0, z, { floorId: fid, roomId: room ? room.id : null });
      }
    });

    if (!equipment.length) {
      addEquip('LIB:TOWER', center[0], center[1], 1700 + 3, { buildingId: null });
      addEquip('LIB:BOX-DIST', center[0] + 0.0002, center[1], 1700 + 1.2, { buildingId: null });
    }

    const byType = { fiber: [], copper: [], power: [] };
    terminals.forEach(t => { if (byType[t.type]) byType[t.type].push(t); });
    const eqById = new Map(equipment.map(e => [e.id, e]));
    const cables = [];
    /* Rules now run on window.CITY; do not fabricate demo cables for rule results. */
    const cableCount = 0;
    for (let i = 0; i < cableCount; i++) {
      const type = rnd() < 0.6 ? 'fiber' : rnd() < 0.75 ? 'copper' : 'power';
      const pool = byType[type];
      if (pool.length < 2) continue;
      const a = pick(pool), b = pick(pool);
      if (a.equipmentId === b.equipmentId) continue;
      const ea = eqById.get(a.equipmentId), eb = eqById.get(b.equipmentId);
      if (!ea || !eb) continue;
      const freeEnd = (i % 47 === 0);
      const mismatch = (i % 53 === 0 && byType.copper.length);
      const to = mismatch ? pick(byType.copper) : b;
      const mid = offsetLL((ea.lon + eb.lon) / 2, (ea.lat + eb.lat) / 2, rfloat(-12, 12), rfloat(-12, 12));
      const z1 = ea.z, z2 = eb.z, zm = Math.min(z1, z2) - rfloat(0.2, 1.2);
      const route = freeEnd
        ? { type: 'LineString', coordinates: [[ea.lon, ea.lat, z1], [mid[0], mid[1], zm]] }
        : { type: 'LineString', coordinates: [[ea.lon, ea.lat, z1], [mid[0], mid[1], zm], [eb.lon, eb.lat, z2]] };
      const len = route.coordinates.reduce((s, p, idx, arr) => idx ? s + distM(arr[idx - 1], p) : 0, 0);
      const id = 'CBL:' + String(i + 1).padStart(4, '0');
      cables.push({
        id, name: (type === 'fiber' ? 'کابل فیبر ' : type === 'copper' ? 'کابل مسی ' : 'کابل برق ') + (i + 1),
        type, medium: type, fromTerminalId: a.id, toTerminalId: freeEnd ? null : to.id,
        route, diameter: type === 'fiber' ? 0.012 : type === 'copper' ? 0.008 : 0.02,
        length: round(len, 1), status: freeEnd ? 'free-end' : (rnd() < 0.92 ? 'active' : 'reserved'),
        enclosureIds: [], properties: { cores: type === 'fiber' ? 12 : type === 'copper' ? 4 : 3 }
      });
      a.used = (a.used || 0) + 1;
      if (a.used >= a.capacity) a.status = 'occupied';
      if (!freeEnd) {
        to.used = (to.used || 0) + 1;
        if (to.used >= to.capacity) to.status = 'occupied';
      }
    }

    const enclosures = [];
    const roads = (CITY.roads || []).filter(r => r.line && r.line.length > 1);
    for (let i = 0; i < 20; i++) {
      const road = roads.length ? roads[i % roads.length] : null;
      const line = road ? road.line : [[center[0] - 0.001, center[1] - 0.001], [center[0] + 0.001, center[1] + 0.001]];
      const type = i % 3 === 0 ? 'tray' : (i % 3 === 1 ? 'duct' : 'channel');
      const baseZ = type === 'tray' ? 1700 + 4 : 1700 - rfloat(0.6, 1.4);
      const route = { type: 'LineString', coordinates: line.map(p => [p[0], p[1], round(baseZ, 2)]) };
      const capacity = type === 'tray' ? rint(12, 30) : rint(6, 24);
      const ids = cables.filter((c, ci) => ci % 20 === i).slice(0, rint(2, capacity)).map(c => c.id);
      enclosures.push({
        id: 'ENC:' + String(i + 1).padStart(3, '0'), name: (type === 'tray' ? 'سینی ' : type === 'duct' ? 'داکت ' : 'کانال ') + (i + 1),
        type, route, crossSection: type === 'tray' ? { w: 300, h: 100 } : { w: 200, h: 200 },
        capacity, cableIds: ids, fill: round(ids.length / capacity, 2)
      });
      ids.forEach(cid => { const c = cables.find(x => x.id === cid); if (c) c.enclosureIds.push('ENC:' + String(i + 1).padStart(3, '0')); });
    }

    const rules = ruleRows();
    const violations = [];

    const mappings = [
      {
        id: 'MAP:CAD-TELECOM', nameFa: 'نگاشت لایهٔ مخابرات CAD', sourceSchema: 'DWG-Telecom',
        mappings: [
          { source: 'HANDLE', technicalName: 'handle', titleFa: 'شناسهٔ فنی', type: 'text' },
          { source: 'LAYER', technicalName: 'layer', titleFa: 'لایه', type: 'text' },
          { source: 'TYPE', technicalName: 'asset_type', titleFa: 'نوع دارایی', type: 'enum', enum: ['manhole', 'duct', 'cable', 'terminal'] },
          { source: 'CAP', technicalName: 'capacity', titleFa: 'ظرفیت', type: 'number' },
          { source: 'INST_DATE', technicalName: 'install_date', titleFa: 'تاریخ نصب', type: 'date' },
          { source: 'STATUS', technicalName: 'status', titleFa: 'وضعیت', type: 'enum', enum: ['active', 'reserved', 'faulty'] }
        ]
      },
      {
        id: 'MAP:GIS-ASSETS', nameFa: 'نگاشت دارایی‌های GIS', sourceSchema: 'GIS-Assets',
        mappings: [
          { source: 'asset_id', technicalName: 'asset_id', titleFa: 'شناسهٔ دارایی', type: 'text' },
          { source: 'asset_name', technicalName: 'asset_name', titleFa: 'نام دارایی', type: 'text' },
          { source: 'utility', technicalName: 'utility', titleFa: 'شبکه', type: 'enum', enum: ['telecom', 'water', 'power', 'gas'] },
          { source: 'depth_m', technicalName: 'depth_m', titleFa: 'عمق (متر)', type: 'number' }
        ]
      }
    ];

    const users = [
      { id: 'USR:admin', username: 'admin', displayName: 'مدیر سامانه', role: 'admin' },
      { id: 'USR:editor', username: 'editor', displayName: 'کارشناس شبکه', role: 'editor' },
      { id: 'USR:viewer', username: 'viewer', displayName: 'ناظر', role: 'viewer' }
    ];

    const audit = [
      { id: 'AUD:SEED-1', userId: 'USR:admin', action: 'seed', entityType: 'workspace', entityId: 'all', before: null, after: { cables: cables.length, equipment: equipment.length }, timestamp: now() - 86400000 * 3 },
      { id: 'AUD:SEED-2', userId: 'USR:admin', action: 'publish', entityType: 'library', entityId: 'LIB:ANT-MACRO', before: null, after: { version: 1 }, timestamp: now() - 86400000 * 2 },
      { id: 'AUD:SEED-3', userId: 'USR:editor', action: 'update', entityType: 'rule', entityId: 'RULE:SEP-POWER', before: { version: 1 }, after: { version: 2 }, timestamp: now() - 86400000 },
      { id: 'AUD:SEED-4', userId: 'USR:admin', action: 'import', entityType: 'workspace', entityId: 'all', before: null, after: { source: 'sample' }, timestamp: now() - 3600000 * 5 },
      { id: 'AUD:SEED-5', userId: 'USR:editor', action: 'login', entityType: 'user', entityId: 'USR:editor', before: null, after: { role: 'editor' }, timestamp: now() - 3600000 }
    ];

    const metaRows = [
      { id: 'seeded', value: true, at: now() },
      { id: 'schemaVersion', value: 1 },
      { id: 'zPolicy', value: P0.MODEL.zPolicy },
      { id: 'modelVersion', value: P0.MODEL.version },
      { id: 'catalogVersion', value: (window.ELEMENT_CATALOG && window.ELEMENT_CATALOG.version) || 1 }
    ];

    return {
      meta: metaRows, sites, buildings, floors, rooms, library,
      equipment, terminals, cables, enclosures, penetrations: [],
      rules, violations, mappings, users, audit, workspaces: [],
      placed_items: []
    };
  }

  async function isSeeded() {
    const m = await getAll('meta');
    return m.some(x => x.id === 'seeded' && x.value);
  }
  async function seed(force) {
    if (!force && await isSeeded()) return { skipped: true };
    const data = buildSample();
    for (const s of STORES) {
      if (force) await clearStore(s);
      await putMany(s, data[s] || []);
    }
    await put('meta', { id: 'seeded', value: true, at: now() });
    await put('meta', { id: 'schemaVersion', value: 1 });
    await put('meta', { id: 'zPolicy', value: P0.MODEL.zPolicy });
    await put('meta', { id: 'modelVersion', value: P0.MODEL.version });
    await put('meta', { id: 'ruleSeedVersion', value: RULE_SEED_VERSION });
    await put('meta', { id: 'catalogVersion', value: (window.ELEMENT_CATALOG && window.ELEMENT_CATALOG.version) || 1 });
    return { seeded: true, counts: { library: data.library.length, equipment: data.equipment.length, terminals: data.terminals.length, cables: data.cables.length, rules: data.rules.length, violations: data.violations.length, placed_items: 0 } };
  }

  /* ---------------- workspace ---------------- */
  async function collectWorkspace() {
    const data = {};
    for (const s of STORES) {
      data[s] = await getAll(s);
      /* Thumbnail previews are a local render cache, not workspace source data. */
      if (s === 'meta') data[s] = data[s].filter(x => !x || String(x.id || '').indexOf('p3thumb:') !== 0);
    }
    return {
      format: 'jay-spatial-workspace', version: 1,
      exportedAt: new Date().toISOString(), exportedBy: P0.currentUser, data
    };
  }
  async function exportWorkspace() {
    const ws = await collectWorkspace();
    const blob = new Blob([JSON.stringify(ws, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'isfahan-spatial-workspace-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    await audit('export', 'workspace', 'all', null, { stores: Object.keys(ws.data) });
    renderDatahub();
    toast('فضای کاری خروجی گرفته شد.');
  }
  async function importWorkspace(file) {
    const text = await file.text();
    let ws;
    try { ws = JSON.parse(text); } catch (e) { toast('فایل فضای کاری معتبر نیست.'); return; }
    if (!ws || ws.format !== 'jay-spatial-workspace' || !ws.data) { toast('قالب فضای کاری پشتیبانی نمی‌شود.'); return; }
    if (!confirm('داده‌های فعلی با محتوای این فضای کاری جایگزین شوند؟')) return;
    for (const s of STORES) {
      await clearStore(s);
      if (Array.isArray(ws.data[s])) await putMany(s, ws.data[s]);
    }
    await audit('import', 'workspace', 'all', null, { exportedAt: ws.exportedAt, exportedBy: ws.exportedBy });
    await renderAll();
    toast('فضای کاری وارد شد.');
  }

  /* ---------------- rendering ---------------- */
  const roleFa = { admin: 'مدیر', editor: 'ویرایشگر', viewer: 'ناظر' };
  const sevFa = { forbidden: 'ممنوع', warning: 'هشدار' };
  const catFa = {
    antenna: 'آنتن', tower: 'دکل', manhole: 'منهول', cabinet: 'کابینت',
    landscape: 'محوطه', pole: 'پایه', light: 'روشنایی', indoor: 'داخلی',
    duct: 'مجرا', terminal: 'ترمینال', enclosure: 'جعبه', equipment: 'تجهیز',
    furniture: 'مبلمان', vehicle: 'خودرو', power: 'تأسیسات برق', building: 'ساختمان',
    other: 'سایر'
  };

  async function renderDatahub() {
    if (!$p('p0Stats')) return;
    const c = await counts();
    const users = await getAll('users');
    const auditRows = (await getAll('audit')).sort((a, b) => b.timestamp - a.timestamp).slice(0, 40);
    $p('p0Stats').innerHTML = [
      ['کتابخانه', c.library], ['تجهیز', c.equipment], ['ترمینال', c.terminals],
      ['کابل/لوله', c.cables], ['محفظه', c.enclosures], ['قاعده', c.rules],
      ['تخلف', c.violations], ['نگاشت', c.mappings], ['ساختمان', c.buildings],
      ['طبقه', c.floors], ['اتاق', c.rooms], ['گزارش تغییر', c.audit]
    ].map(([k, v]) => `<span>${k} <b>${fmt(v)}</b></span>`).join('');
    if ($p('p0User')) {
      $p('p0User').innerHTML = users.map(u => `<option value="${esc(u.id)}" ${u.id === P0.currentUser ? 'selected' : ''}>${esc(u.displayName)} — ${roleFa[u.role] || u.role}</option>`).join('');
    }
    if ($p('p0Audit')) {
      $p('p0Audit').innerHTML = auditRows.length ? auditRows.map(a => {
        const u = users.find(x => x.id === a.userId);
        return `<div class="p0-row"><b>${esc(a.action)}</b><span class="p0-muted">${esc(a.entityType)} · ${esc(u ? u.displayName : a.userId)} · ${new Date(a.timestamp).toLocaleString('fa-IR')}</span></div>`;
      }).join('') : '<div class="p0-muted">گزارشی ثبت نشده است.</div>';
    }
    if ($p('p0Model')) $p('p0Model').textContent = JSON.stringify(P0.MODEL, null, 2);
    if ($p('p0Status')) $p('p0Status').textContent = 'داده‌های پایه آماده است. کاربر جاری: ' + (users.find(u => u.id === P0.currentUser) || {}).displayName;
  }

  async function renderLibrary() {
    if (!$p('p0LibList')) return;
    const rows = await getAll('library');
    const q = (($p('p0LibSearch') && $p('p0LibSearch').value) || '').trim().toLowerCase();
    const list = rows.filter(r => !q || (r.nameFa + ' ' + r.nameEn + ' ' + r.category).toLowerCase().includes(q));
    const terms = rows.reduce((s, r) => s + (r.terminalsSchema || []).length, 0);
    $p('p0LibStats').innerHTML = `<span>تعریف <b>${fmt(rows.length)}</b></span><span>ترمینال تعریف‌شده <b>${fmt(terms)}</b></span><span>منتشرشده <b>${fmt(rows.filter(r => r.status === 'published').length)}</b></span>`;
    $p('p0LibList').innerHTML = list.length ? list.map(r => `<div class="p0-row" data-lib="${esc(r.id)}"><b>${esc(r.nameFa)}</b><span class="p0-muted">${esc(catFa[r.category] || r.category)} · ${fmt((r.terminalsSchema || []).length)} ترمینال · v${fmt(r.version)}</span></div>`).join('') : '<div class="p0-muted">موردی یافت نشد.</div>';
    $p('p0LibList').querySelectorAll('[data-lib]').forEach(el => {
      el.onclick = () => showLibrary(el.dataset.lib, rows);
    });
  }
  function showLibrary(id, rows) {
    const r = rows.find(x => x.id === id);
    if (!r || !$p('p0LibDetail')) return;
    $p('p0LibDetail').innerHTML = `<b>${esc(r.nameFa)}</b> <span class="p0-badge">${esc(r.nameEn)}</span>
      <div class="p0-muted">قالب: ${esc(r.format)} · نسخه: ${fmt(r.version)} · نویسنده: ${esc(r.author)} · وضعیت: ${esc(r.status)}</div>
      <div class="p0-kv">${(r.propertiesSchema || []).map(p => `<div><b>${esc(p.titleFa)}</b><br><span class="p0-muted">${esc(p.key)} · ${esc(p.type)}${p.unit ? ' · ' + esc(p.unit) : ''}</span></div>`).join('')}</div>
      <div class="p0-muted" style="margin-top:8px">ترمینال‌ها: ${(r.terminalsSchema || []).map(t => esc(t.name) + ' (' + esc(t.type) + '×' + fmt(t.capacity) + ')').join('، ') || '—'}</div>`;
  }

  function isCustomRule(r) { return !!r && String(r.id).indexOf('RULE:USR:') === 0; }
  function ruleExprSummaryFa(r) {
    const ex = r.expression || {};
    if (ex.type !== 'proximity') return '';
    const typeFa = { fiber: 'فیبر', copper: 'مسی', power: 'برق' };
    const subj = ex.subject || {};
    const st = Array.isArray(subj.types) ? subj.types : [];
    const subject = subj.kind === 'equipment'
      ? 'تجهیز'
      : (st.length ? 'کابل ' + st.map(t => typeFa[t] || t).join('/') : 'کابل');
    const kinds = (ex.target && ex.target.kinds) || [];
    const target = [
      kinds.indexOf('cable') !== -1 ? 'کابل‌های دیگر' : '',
      kinds.indexOf('equipment') !== -1 ? 'تجهیزات' : '',
      kinds.indexOf('building') !== -1 ? 'ساختمان‌ها' : ''
    ].filter(Boolean).join(' + ') || 'اقلام دیگر';
    const ignore = ex.ignoreConnected !== false ? ' (بدون احتساب اتصالات دو سر کابل)' : '';
    return 'هر ' + subject + ' که در فاصله کمتر از ' + fmt(ex.maxM) + ' متر از ' + target + ' باشد' + ignore + '، تخلف است.';
  }
  function ruleDetailHTML(r, vio, d) {
    const sev = sevFa[r.severity] || r.severity;
    const ex = r.expression || {};
    const relatedOf = v => {
      try { return window.P2 && P2.violationRelated ? P2.violationRelated(v, d) : []; } catch (_) { return []; }
    };
    const elements = (vio || []).map(v => {
      const rel = relatedOf(v);
      const peers = rel.map(x =>
        '<span class="p0-rule-peer">' +
          '<span>' + esc(x.label || x.featureId) + '</span>' +
          '<i>' + esc(x.code || '') + '</i>' +
          (x.distanceM == null ? '' : '<b>' + fmt(x.distanceM) + ' م</b>') +
        '</span>').join('');
      const peerHtml = peers
        ? (rel.length > 3
          ? '<details class="p0-rule-peers-more"><summary>عناصر مقابل (' + fmt(rel.length) + ')</summary><div class="p0-rule-peers">' + peers + '</div></details>'
          : '<div class="p0-rule-peers"><span class="p0-rule-peers-h">عناصر مقابل:</span>' + peers + '</div>')
        : '';
      const done = v.status === 'resolved';
      return '<div class="p0-rule-vio-row" data-vio-focus="' + esc(v.id) + '" title="نمایش روی نقشه">' +
        '<div class="p0-rule-vio-main">' + esc(v.messageFa || v.featureId) + '</div>' +
        peerHtml +
        '<span class="p0-rule-vio-state ' + (done ? 'done' : 'open') + '">' + (done ? '✓ رفع شده' : '○ رفع نشده') + '</span>' +
        '</div>';
    }).join('');
    const elementsHtml = (vio && vio.length)
      ? '<div class="p0-rule-elements"><div class="p0-rule-elements-h">عناصر درگیر <b>' + fmt(vio.length) + '</b></div><div class="p0-rule-elements-list">' + elements + '</div></div>'
      : '<div class="p0-rule-note">برای این قاعده تخلفی ثبت نشده است. «بررسی این قاعده» را بزنید.</div>';
    const labels = {
      minM: 'حداقل مجاز (متر)', maxM: 'حداکثر مجاز (متر)', maxRatio: 'حداکثر پرشدگی',
      max: 'حداکثر مجاز', minDeltaZ: 'حداقل اختلاف ارتفاع (متر)', factor: 'ضریب حداقل',
      maxPct: 'حداکثر شیب (٪)', target: 'هدف', from: 'از دسته', enclosureType: 'نوع محفظه', types: 'انواع'
    };
    const summary = ruleExprSummaryFa(r);
    const params = ex.type === 'proximity' ? '' : Object.keys(ex).filter(k => k !== 'type').map(k => {
      const v = ex[k];
      const val = Array.isArray(v) ? v.join('، ') : (typeof v === 'number' ? fmt(v) : String(v));
      return `<div><b>${esc(labels[k] || k)}</b><span class="p0-muted">${esc(val)}</span></div>`;
    }).join('');
    const flags = (r.enforceOnCreate === false ? 'اعمال هنگام افزودن: خاموش' : 'اعمال هنگام افزودن: روشن') +
      (r.quickScan ? ' · پویش سریع: روشن' : '');
    let cityNote = '';
    try {
      const ci = window.P2 && P2.cityRuleApplicability ? P2.cityRuleApplicability(r) : null;
      if (ci) cityNote = ci.ok
        ? '<div class="p0-rule-note ok">روی شبکهٔ موجود: ' + esc(ci.note || 'قابل اجرا') + '</div>'
        : '<div class="p0-rule-note no">روی شبکهٔ موجود: ' + esc(ci.reason || 'دادهٔ لازم موجود نیست.') + '</div>';
    } catch (_) {}
    const editable = isCustomRule(r) && ex.type === 'proximity';
    const actions = '<div class="p0-rule-actions">' +
      '<button type="button" data-rule-check>بررسی این قاعده</button>' +
      (editable ? '<button type="button" data-rule-edit>ویرایش</button>' : '') +
      (isCustomRule(r) ? '<button type="button" class="danger" data-rule-delete>حذف</button>' : '') +
      '</div>';
    return `<div class="rule-det-h"><b>${esc(r.nameFa)}</b><span class="p0-badge ${r.severity === 'forbidden' ? 'bad' : 'warn'}">${sev}</span>` +
      (isCustomRule(r) ? '<span class="p0-badge">سفارشی</span>' : '') + '</div>' +
      `<div class="p0-muted">${esc(ruleCatFa(r.category))} · دامنه: ${esc(SCOPE_FA[r.scope] || r.scope || '—')}</div>` +
      `<div class="p0-muted" style="margin-top:4px">${esc(r.descriptionFa)}</div>` +
      (summary ? `<div class="p0-rule-summary">${esc(summary)}</div>` : '') +
      `<div class="p0-rule-flags">${esc(flags)}</div>` +
      cityNote +
      (params ? `<div class="p0-kv" style="margin-top:6px">${params}</div>` : '') +
      elementsHtml +
      actions;
  }

  async function renderRules() {
    if (!$p('p0RuleList')) return;
    const rules = await getAll('rules');
    const allVio = await getAll('violations');
    let source = 'city';
    try { if (window.P2 && P2.ruleSource) source = P2.ruleSource; } catch (_) {}
    const vio = allVio.filter(v => (v.dataSource || 'workspace') === source);
    const open = vio.filter(v => v.status !== 'resolved').length;
    const qEl = $p('p0RuleSearch');
    const q = qEl ? (qEl.value || '').trim().toLowerCase() : '';
    const shown = rules.filter(r => !q || (r.nameFa + ' ' + (r.descriptionFa || '') + ' ' + ruleCatFa(r.category) + ' ' + r.id).toLowerCase().includes(q));
    const cats = RULE_CATEGORIES.map(c => Object.assign({}, c, { list: shown.filter(r => r.category === c.key) })).filter(c => c.list.length);
    const other = shown.filter(r => !RULE_CATEGORIES.some(c => c.key === r.category));
    if (other.length) cats.push({ key: 'other', fa: 'سایر', icon: '•', list: other });

    const cityApp = r => {
      try { return window.P2 && P2.cityRuleApplicability ? P2.cityRuleApplicability(r) : null; } catch (_) { return null; }
    };
    const applicable = source === 'city' ? shown.filter(r => { const a = cityApp(r); return a && a.ok; }).length : 0;
    const appStat = source === 'city' ? `<span>قابل اجرا <b>${fmt(applicable)}</b></span>` : '';
    $p('p0RuleStats').innerHTML = `<span>منبع <b>${source === 'city' ? 'شبکهٔ موجود' : 'دادهٔ طراحی'}</b></span><span>قاعده <b>${fmt(shown.length)}</b></span>${appStat}<span>ممنوع <b>${fmt(shown.filter(r => r.severity === 'forbidden').length)}</b></span><span>هشدار <b>${fmt(shown.filter(r => r.severity === 'warning').length)}</b></span><span>تخلف باز <b>${fmt(open)}</b></span>`;

    const html = cats.map(c => {
      const collapsed = !q && ruleCollapsed.has(c.key);
      const bad = c.list.filter(r => r.severity === 'forbidden').length;
      const warn = c.list.length - bad;
      const rows = c.list.map(r => {
        const n = vio.filter(v => v.ruleId === r.id).length;
        const ci = cityApp(r);
        const cityBadge = !ci ? '' : (ci.ok
          ? '<span class="p0-badge city" title="' + esc(ci.note || '') + '">شبکهٔ موجود</span>'
          : '<span class="p0-badge nodata" title="' + esc(ci.reason || '') + '">دادهٔ لازم ندارد</span>');
        return `<div class="p0-row" data-rule="${esc(r.id)}"><b>${esc(r.nameFa)}</b>` +
          '<span class="p0-badges">' +
          (isCustomRule(r) ? '<span class="p0-badge">سفارشی</span>' : '') +
          cityBadge +
          `<span class="p0-badge ${r.severity === 'forbidden' ? 'bad' : 'warn'}">${sevFa[r.severity] || r.severity}</span>` +
          '</span><span class="p0-muted">' + fmt(n) + ' تخلف</span></div>';
      }).join('');
      return `<div class="rule-cat${collapsed ? ' collapsed' : ''}" data-cat="${esc(c.key)}">` +
        `<button type="button" class="rule-cat-h" data-cat-toggle="${esc(c.key)}">` +
        `<span class="rule-cat-chev">${collapsed ? '▸' : '▾'}</span>` +
        `<b>${esc(c.fa)}</b><span class="rule-cat-n">${fmt(c.list.length)}</span>` +
        `<span class="rule-cat-sev"><i class="dot bad"></i>${fmt(bad)}<i class="dot warn"></i>${fmt(warn)}</span>` +
        `</button><div class="rule-cat-body">${rows}</div></div>`;
    }).join('') || '<div class="p0-muted">قاعده‌ای با این جست‌وجو یافت نشد.</div>';

    $p('p0RuleList').innerHTML = html;

    $p('p0RuleList').querySelectorAll('[data-cat-toggle]').forEach(el => {
      el.onclick = () => {
        const k = el.dataset.catToggle;
        if (ruleCollapsed.has(k)) ruleCollapsed.delete(k); else ruleCollapsed.add(k);
        renderRules();
      };
    });

    const showRule = r => {
      if (!r || !$p('p0RuleDetail')) return;
      ruleSelected = r.id;
      const detail = $p('p0RuleDetail');
      const ruleVio = allVio.filter(v => v.ruleId === r.id && (v.dataSource || 'workspace') === source);
      const vioData = (window.P2 && P2.data) ? P2.data : { rules: rules };
      detail.innerHTML = ruleDetailHTML(r, ruleVio, vioData);
      detail.querySelectorAll('[data-rule-check]').forEach(el => { el.onclick = () => checkRuleNow(r); });
      detail.querySelectorAll('[data-rule-edit]').forEach(el => { el.onclick = () => openRuleEditor(r); });
      detail.querySelectorAll('[data-rule-delete]').forEach(el => { el.onclick = () => deleteCustomRule(r); });
      detail.querySelectorAll('[data-vio-focus]').forEach(el => {
        el.onclick = ev => {
          if (ev.target.closest('.p0-rule-peers-more')) return;
          const v = allVio.find(x => x.id === el.dataset.vioFocus);
          try { if (v && window.P2 && P2.focusViolation) P2.focusViolation(v); } catch (_) {}
        };
      });
      $p('p0RuleList').querySelectorAll('.p0-row.on').forEach(x => x.classList.remove('on'));
      const rowArr = Array.prototype.slice.call($p('p0RuleList').querySelectorAll('[data-rule]'));
      const row = rowArr.find(x => x.dataset.rule === r.id);
      if (row) row.classList.add('on');
    };
    $p('p0RuleList').querySelectorAll('[data-rule]').forEach(el => {
      el.onclick = () => showRule(rules.find(x => x.id === el.dataset.rule));
    });

    const pick = shown.find(r => r.id === ruleSelected) || shown[0];
    if (pick) showRule(pick);
    else if ($p('p0RuleDetail')) $p('p0RuleDetail').innerHTML = '<span class="p0-muted">قاعده‌ای مطابق جست‌وجو یافت نشد.</span>';
  }

  function ruleFormMsg(text, kind) {
    const el = $p('p0RuleFormMsg');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'p0-rule-msg' + (kind ? ' ' + kind : '');
  }
  function openRuleEditor(rule) {
    if (!$p('p0RuleEditor')) return;
    if (rule && (!rule.expression || rule.expression.type !== 'proximity')) {
      toast('ویرایش این نوع قاعده در فرم فعلی پشتیبانی نمی‌شود.');
      return;
    }
    ruleEditingId = rule ? rule.id : null;
    const title = $p('p0RuleEditorTitle');
    if (title) title.textContent = rule ? 'ویرایش قاعده' : 'قاعده جدید';
    const cat = $p('p0RuleCat');
    if (cat) {
      const cur = rule && rule.category;
      cat.innerHTML = RULE_CATEGORIES.map(c => `<option value="${esc(c.key)}">${esc(c.fa)}</option>`).join('');
      cat.value = cur && RULE_CATEGORIES.some(c => c.key === cur) ? cur : 'clearance';
    }
    const ex = (rule && rule.expression) || {};
    const subj = ex.subject || {};
    const target = ex.target || {};
    const kinds = Array.isArray(target.kinds) ? target.kinds : ['cable', 'equipment'];
    const types = Array.isArray(subj.types) ? subj.types : [];
    let subject = 'cable-all';
    if (subj.kind === 'equipment') subject = 'equipment';
    else if (types.length) subject = 'cable-' + types[0];
    const set = (id, val) => { const el = $p(id); if (el) el.value = val; };
    const setChk = (id, val) => { const el = $p(id); if (el) el.checked = !!val; };
    set('p0RuleName', rule ? rule.nameFa : '');
    set('p0RuleDesc', rule ? (rule.descriptionFa || '') : '');
    set('p0RuleSubject', subject);
    set('p0RuleSeverity', (rule && rule.severity) || 'warning');
    set('p0RuleRadius', ex.maxM != null ? ex.maxM : 20);
    setChk('p0RuleTargetCable', kinds.indexOf('cable') !== -1);
    setChk('p0RuleTargetEquipment', kinds.indexOf('equipment') !== -1);
    setChk('p0RuleIgnoreConnected', ex.ignoreConnected !== false);
    setChk('p0RuleEnforce', !rule || rule.enforceOnCreate !== false);
    setChk('p0RuleQuick', !!(rule && rule.quickScan));
    ruleFormMsg('');
    // The editor starts inside the tools panel; on mobile that panel may be closed.
    // Moving it to <body> keeps the modal visible and centered in every layout.
    if ($p('p0RuleEditor').parentElement !== document.body) document.body.appendChild($p('p0RuleEditor'));
    $p('p0RuleEditor').classList.remove('hidden');
    setTimeout(() => { const el = $p('p0RuleName'); if (el) el.focus(); }, 30);
  }
  function closeRuleEditor() {
    const el = $p('p0RuleEditor');
    if (el) el.classList.add('hidden');
    ruleEditingId = null;
    ruleFormMsg('');
  }
  async function saveRuleFromForm() {
    const name = (($p('p0RuleName') || {}).value || '').trim();
    if (!name) { ruleFormMsg('نام قاعده الزامی است.', 'bad'); return; }
    const radius = Number(($p('p0RuleRadius') || {}).value);
    if (!isFinite(radius) || radius <= 0) { ruleFormMsg('شعاع باید عددی بزرگ‌تر از صفر باشد.', 'bad'); return; }
    const targetKinds = [];
    if (($p('p0RuleTargetCable') || {}).checked) targetKinds.push('cable');
    if (($p('p0RuleTargetEquipment') || {}).checked) targetKinds.push('equipment');
    if (!targetKinds.length) { ruleFormMsg('حداقل یک نوع هدف را انتخاب کنید.', 'bad'); return; }
    const subjectVal = ($p('p0RuleSubject') || {}).value || 'cable-all';
    const subject = subjectVal === 'equipment'
      ? { kind: 'equipment' }
      : { kind: 'cable', types: subjectVal === 'cable-all' ? [] : [subjectVal.replace('cable-', '')] };
    const expression = {
      type: 'proximity', subject, target: { kinds: targetKinds },
      maxM: radius, ignoreConnected: !!($p('p0RuleIgnoreConnected') || {}).checked
    };
    const existing = ruleEditingId ? (await getAll('rules')).find(r => r.id === ruleEditingId) : null;
    const rec = Object.assign({}, existing || {}, {
      id: existing ? existing.id : ('RULE:USR:' + Date.now().toString(36).toUpperCase()),
      nameFa: name,
      descriptionFa: (($p('p0RuleDesc') || {}).value || '').trim() || 'قاعدهٔ سفارشی فاصله/حریم.',
      category: ($p('p0RuleCat') || {}).value || 'clearance',
      scope: subject.kind === 'equipment' ? 'equipment' : 'cable',
      severity: ($p('p0RuleSeverity') || {}).value || 'warning',
      expression,
      enforceOnCreate: !!($p('p0RuleEnforce') || {}).checked,
      quickScan: !!($p('p0RuleQuick') || {}).checked,
      status: 'published',
      version: existing ? (existing.version || 1) + 1 : 1,
      author: existing ? existing.author : P0.currentUser,
      updatedAt: now()
    });
    try {
      await put('rules', rec);
      await audit(existing ? 'update' : 'create', 'rule', rec.id, existing ? { version: existing.version } : null, { nameFa: rec.nameFa, expression: rec.expression });
      closeRuleEditor();
      ruleSelected = rec.id;
      ruleCollapsed.delete(rec.category);
      const qEl = $p('p0RuleSearch');
      if (qEl) qEl.value = '';
      await renderRules();
    } catch (e) {
      console.warn('[P0] save rule failed', e);
      ruleFormMsg('ذخیرهٔ قاعده انجام نشد.', 'bad');
      return;
    }
    if (window.P2 && typeof P2.runRuleCheck === 'function') {
      try {
        const res = await P2.runRuleCheck(rec.id, { silent: true });
        toast('قاعده ذخیره و بررسی شد: ' + fmt(res && res.count || 0) + ' تخلف.');
      } catch (e) {
        console.warn('[P0] post-save rule check failed', e);
        toast('قاعده ذخیره شد؛ بررسی خودکار انجام نشد.');
      }
    } else {
      toast('قاعده ذخیره شد.');
    }
  }
  async function deleteCustomRule(r) {
    if (!isCustomRule(r)) return;
    if (!confirm('قاعدهٔ «' + r.nameFa + '» و تخلف‌های آن حذف شوند؟')) return;
    try {
      await del('rules', r.id);
      const vio = (await getAll('violations')).filter(v => v.ruleId === r.id);
      if (vio.length) await delMany('violations', vio.map(v => v.id));
      await audit('delete', 'rule', r.id, { nameFa: r.nameFa }, null);
      if (ruleSelected === r.id) ruleSelected = null;
      if (window.P2 && P2.invalidate) P2.invalidate();
      await renderRules();
      if (window.P2 && typeof P2.renderRules === 'function') { try { await P2.renderRules(); } catch (_) {} }
      toast('قاعده حذف شد.');
    } catch (e) { console.warn('[P0] delete rule failed', e); toast('حذف قاعده انجام نشد.'); }
  }
  async function checkRuleNow(r) {
    if (!window.P2 || typeof P2.runRuleCheck !== 'function') { toast('موتور بررسی قواعد در دسترس نیست.'); return; }
    try {
      const res = await P2.runRuleCheck(r.id, { silent: true });
      toast('بررسی قاعده انجام شد: ' + fmt(res && res.count || 0) + ' تخلف.');
      await renderRules();
    } catch (e) { console.warn('[P0] rule check failed', e); toast('بررسی قاعده انجام نشد.'); }
  }

  async function renderUsers() {
    if (!$p('p0UserList')) return;
    const users = await getAll('users');
    $p('p0UserList').innerHTML = users.map(u => `<div class="p0-row" data-user="${esc(u.id)}"><b>${esc(u.displayName)}</b><span class="p0-badge">${roleFa[u.role] || esc(u.role)}</span><span class="p0-muted">${esc(u.username)}${u.id === P0.currentUser ? ' · کاربر جاری' : ''}</span></div>`).join('');
    $p('p0UserList').querySelectorAll('[data-user]').forEach(el => {
      el.onclick = async () => {
        P0.currentUser = el.dataset.user;
        try { localStorage.setItem(USER_KEY, P0.currentUser); } catch (_) {}
        await audit('switch', 'user', P0.currentUser, null, { role: (users.find(u => u.id === P0.currentUser) || {}).role });
        await renderUsers(); await renderDatahub();
        toast('کاربر جاری تغییر کرد.');
      };
    });
    if ($p('p0UserNote')) $p('p0UserNote').textContent = 'در نسخهٔ بدون بک‌اند، کاربران و نقش‌ها محلی هستند. برای چندکاربری واقعی، لایهٔ ذخیره‌سازی به API متصل می‌شود.';
  }

  async function renderAll() {
    await Promise.all([renderDatahub(), renderLibrary(), renderRules(), renderUsers()]);
  }

  /* ---------------- bindings ---------------- */
  function bind() {
    if ($p('p0Seed')) $p('p0Seed').onclick = async () => {
      if (!confirm('داده‌های نمونه دوباره ساخته شوند؟ داده‌های فعلی جایگزین می‌شوند.')) return;
      $p('p0Seed').disabled = true;
      try {
        const r = await seed(true);
        await renderAll();
        toast('داده‌های نمونه بارگذاری شد.');
        console.info('[P0] seeded', r);
      } catch (e) {
        console.warn('[P0] seed failed', e);
        toast('بارگذاری داده‌های نمونه ناموفق بود.');
      } finally { $p('p0Seed').disabled = false; }
    };
    if ($p('p0Reload')) $p('p0Reload').onclick = () => renderAll();
    if ($p('p0Clear')) $p('p0Clear').onclick = async () => {
      if (!confirm('همهٔ داده‌های پایه پاک شوند؟')) return;
      for (const s of STORES) await clearStore(s);
      await renderAll();
      toast('داده‌های پایه پاک شد.');
    };
    if ($p('p0User')) $p('p0User').onchange = async () => {
      P0.currentUser = $p('p0User').value;
      try { localStorage.setItem(USER_KEY, P0.currentUser); } catch (_) {}
      await audit('switch', 'user', P0.currentUser, null, null);
      await renderDatahub();
    };
    if ($p('p0Export')) $p('p0Export').onclick = () => exportWorkspace().catch(e => { console.warn('[P0] export', e); toast('خروجی ناموفق بود.'); });
    if ($p('p0ImportBtn') && $p('p0Import')) $p('p0ImportBtn').onclick = () => $p('p0Import').click();
    if ($p('p0Import')) $p('p0Import').onchange = async () => {
      const f = $p('p0Import').files && $p('p0Import').files[0];
      if (!f) return;
      try { await importWorkspace(f); } catch (e) { console.warn('[P0] import', e); toast('ورود فضای کاری ناموفق بود.'); }
      $p('p0Import').value = '';
    };
    if ($p('p0LibSearch')) $p('p0LibSearch').oninput = renderLibrary;
    if ($p('p0RuleSearch')) $p('p0RuleSearch').oninput = () => { clearTimeout(ruleSearchTimer); ruleSearchTimer = setTimeout(() => { renderRules(); }, 120); };
    if ($p('p0RuleNew')) $p('p0RuleNew').onclick = () => openRuleEditor(null);
    if ($p('p0RuleSave')) $p('p0RuleSave').onclick = saveRuleFromForm;
    if ($p('p0RuleCancel')) $p('p0RuleCancel').onclick = closeRuleEditor;
    if ($p('p0RuleEditorClose')) $p('p0RuleEditorClose').onclick = closeRuleEditor;
    if ($p('p0RuleEditor')) $p('p0RuleEditor').addEventListener('click', e => { if (e.target === $p('p0RuleEditor')) closeRuleEditor(); });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && $p('p0RuleEditor') && !$p('p0RuleEditor').classList.contains('hidden')) {
        e.preventDefault();
        closeRuleEditor();
      }
    });
  }

  function hookTool() {
    if (typeof window.openTool !== 'function' || window.openTool.__p0) return;
    const orig = window.openTool;
    const wrapped = function (t) {
      orig(t);
      if (t === 'datahub') renderDatahub();
      else if (t === 'library') renderLibrary();
      else if (t === 'rules' || t === 'rulescan') renderRules();
      else if (t === 'users') renderUsers();
    };
    wrapped.__p0 = true;
    window.openTool = wrapped;
  }

  /* ---------------- init ---------------- */
  async function upgradeRules() {
    try {
      const meta = await getAll('meta');
      const cur = (meta.find(x => x.id === 'ruleSeedVersion') || {}).value || 0;
      if (cur >= RULE_SEED_VERSION) return;
      const seedRules = ruleRows();
      const existing = await getAll('rules');
      const byId = new Map(seedRules.map(r => [r.id, r]));
      const missing = seedRules.filter(r => !existing.some(e => e.id === r.id));
      const removed = existing.filter(e => REMOVED_RULE_IDS.indexOf(e.id) !== -1);
      const patched = [];
      existing.forEach(e => {
        const s = byId.get(e.id);
        if (!s) return;
        const next = Object.assign({}, e);
        ['nameFa', 'descriptionFa', 'category', 'scope', 'severity', 'expression', 'enforceOnCreate'].forEach(k => { next[k] = s[k]; });
        if (JSON.stringify(next) !== JSON.stringify(e)) patched.push(next);
      });
      if (missing.length) await putMany('rules', missing);
      if (patched.length) await putMany('rules', patched);
      if (removed.length) await delMany('rules', removed.map(r => r.id));
      /* Remove the old random demo cables that were generated only to make
         rule violations.  City data is untouched; user/P3 cables are kept. */
      const cables = await getAll('cables');
      const equip = await getAll('equipment');
      const sampleEquip = new Set(equip.filter(e => e && e.source && e.source.layer === 'SAMPLE').map(e => e.id));
      const fakeCables = cables.filter(c => {
        if (!c || !/^CBL:\d{4}$/.test(String(c.id)) || c.source) return false;
        const parts = String(c.fromTerminalId || '').split(':');
        const eqId = parts.length >= 3 ? parts[1] + ':' + parts[2] : '';
        return sampleEquip.has(eqId);
      });
      if (fakeCables.length) {
        await delMany('cables', fakeCables.map(c => c.id));
        const fakeIds = new Set(fakeCables.map(c => c.id));
        const encs = await getAll('enclosures');
        const encPatch = [];
        encs.forEach(en => {
          const ids = (en.cableIds || []).filter(id => !fakeIds.has(id));
          if (ids.length !== (en.cableIds || []).length) {
            encPatch.push(Object.assign({}, en, { cableIds: ids, fill: en.capacity ? round(ids.length / en.capacity, 2) : 0 }));
          }
        });
        if (encPatch.length) await putMany('enclosures', encPatch);
      }
      const violations = await getAll('violations');
      const staleVio = violations.filter(v => REMOVED_RULE_IDS.indexOf(v.ruleId) !== -1
        || (!v.source && /^VIO:\d+$/i.test(String(v.id)))
        || v.source === 'scan'
        || String(v.id).startsWith('VIO:SCAN')
        || String(v.id).startsWith('VIO:CITY'));
      if (staleVio.length) await delMany('violations', staleVio.map(v => v.id));
      await put('meta', { id: 'ruleSeedVersion', value: RULE_SEED_VERSION });
      console.info('[P0] rule catalog upgraded', { added: missing.length, patched: patched.length, removed: removed.length, fakeCables: fakeCables.length, staleViolations: staleVio.length });
    } catch (e) { console.warn('[P0] rule upgrade failed', e); }
  }

  async function upgradeCatalog() {
    try {
      const catalog = window.ELEMENT_CATALOG;
      if (!catalog || !Array.isArray(catalog.items)) return;
      const meta = await getAll('meta');
      const cur = (meta.find(x => x.id === 'catalogVersion') || {}).value || 0;
      const existing = await getAll('library');
      const byId = new Map(existing.map(x => [x.id, x]));
      const missing = catalog.items.filter(x => !byId.has(x.id));
      if (missing.length) await putMany('library', missing);
      if (cur < catalog.version) {
        const upgraded = catalog.items.filter(x => byId.has(x.id)).map(x => Object.assign({}, byId.get(x.id), x));
        if (upgraded.length) await putMany('library', upgraded);
        await put('meta', { id: 'catalogVersion', value: catalog.version });
      }
      if (missing.length || cur < catalog.version) console.info('[P0] element catalog upgraded', { added: missing.length, version: catalog.version });
    } catch (e) { console.warn('[P0] catalog upgrade failed', e); }
  }

  async function init() {
    try {
      try { const u = localStorage.getItem(USER_KEY); if (u) P0.currentUser = u; } catch (_) {}
      await openDB();
      if (!(await isSeeded())) await seed(false);
      await upgradeRules();
      await upgradeCatalog();
      P0.ready = true;
      bind();
      hookTool();
      await renderAll();
      console.info('[P0] ready', await counts());
    } catch (e) {
      console.warn('[P0] init failed', e);
    }
  }
  P0.counts = counts;
  P0.getAll = getAll;
  P0.put = put;
  P0.putMany = putMany;
  P0.del = del;
  P0.delMany = delMany;
  P0.clearStore = clearStore;
  P0.seed = seed;
  P0.buildSample = buildSample;
  P0.ruleRows = ruleRows;
  P0.RULE_CATEGORIES = RULE_CATEGORIES;
  P0.ruleCatFa = ruleCatFa;
  P0.ruleExprSummaryFa = ruleExprSummaryFa;
  P0.isCustomRule = isCustomRule;
  P0.renderRules = renderRules;
  P0.upgradeRules = upgradeRules;
  P0.upgradeCatalog = upgradeCatalog;
  P0.audit = audit;
  P0.collectWorkspace = collectWorkspace;
  P0.exportWorkspace = exportWorkspace;
  P0.importWorkspace = importWorkspace;
  P0.renderAll = renderAll;
  P0.openDB = openDB;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
