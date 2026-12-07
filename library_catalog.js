/* =====================================================================
   Element catalog — data-driven library for the 3D placement palette.
   Kept separate from phase0 so it can be extended without touching seed
   logic.  `category` intentionally matches the existing rules taxonomy;
   `group` is only the UI tree.
   ===================================================================== */
(function () {
  'use strict';

  const P = (key, titleFa, type, unit, def, en, min, max) => ({
    key, titleFa, type, unit: unit || null, enum: en || null,
    default: def == null ? null : def, min: min == null ? null : min, max: max == null ? null : max
  });
  const T = (name, type, capacity, direction, pos, labelFa) => ({
    name, type, capacity: capacity || 1, direction: direction || 'bidirectional',
    position: pos || { x: 0, y: 0, z: 0 }, labelFa: labelFa || name
  });
  const H = (h, min, max) => [P('height', 'ارتفاع', 'number', 'm', h, null, min == null ? null : min, max == null ? null : max)];
  const BP = (w, d, h) => [
    P('width', 'عرض', 'number', 'm', w),
    P('depth', 'عمق', 'number', 'm', d),
    P('height', 'ارتفاع', 'number', 'm', h)
  ];
  const NOTE = [P('note', 'یادداشت', 'text', null, '')];

  const COLORS = {
    osp: '#22a6b3', tower: '#2f8cff', cabinet: '#ffb02e', pole: '#8e9aaf',
    manhole: '#b8bec4', indoor: '#a78bfa', light: '#ffe600', landscape: '#2fd6a1',
    power: '#ff5d6c', other: '#7d8aa0', building: '#4d6382',
    utilities: '#f59e0b', transport: '#3b82f6', safety: '#ef4444', antenna: '#8b5cf6'
  };

  function sym(shape, color) {
    const c = color || '#22a6b3';
    const bg = '<rect x="2" y="2" width="40" height="52" rx="9" fill="' + c + '" fill-opacity=".14" stroke="' + c + '" stroke-opacity=".55"/>';
    const p = {
      tower: '<path d="M22 13 11 50h6l4-13h2l4 13h6L22 13zm0 8 4 13h-8l4-13z" fill="' + c + '"/>',
      mono: '<path d="M20 13h4l3 37h-10l3-37zM13 50h18v3H13zM16 22h12v3H16z" fill="' + c + '"/>',
      antenna: '<path d="M20 13h4v30h-4zM12 43h20v3H12zM17 18l5-5 5 5-5 2-5-2z" fill="' + c + '"/>',
      cabinet: '<rect x="12" y="18" width="20" height="30" rx="2" fill="' + c + '"/><path d="M16 24h12v2H16zm0 5h12v2H16zm0 5h12v2H16z" stroke="#fff" stroke-opacity=".65"/>',
      manhole: '<ellipse cx="22" cy="40" rx="15" ry="10" fill="' + c + '"/><ellipse cx="22" cy="39" rx="10" ry="6" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="2"/>',
      pole: '<path d="M20 12h4v39h-4zM13 51h18v3H13zM16 19h12v2H16zM16 27h12v2H16z" fill="' + c + '"/>',
      rack: '<rect x="12" y="13" width="20" height="37" rx="2" fill="' + c + '"/><path d="M15 19h14M15 24h14M15 29h14M15 34h14M15 39h14M15 44h14" stroke="#fff" stroke-opacity=".6" stroke-width="2"/>',
      box: '<rect x="10" y="16" width="24" height="30" rx="3" fill="' + c + '"/><path d="M15 22h14v3H15zm0 7h14v3H15z" fill="#fff" fill-opacity=".55"/>',
      tree: '<path d="M22 12c-8 0-13 6-13 13 0 6 4 10 9 11v8h8v-8c5-1 9-5 9-11 0-7-5-13-13-13z" fill="' + c + '"/><path d="M22 36v15" stroke="#5a4634" stroke-width="4"/>',
      light: '<path d="M20 12h4v37h-4zM9 49h26v3H9zM24 20h10l5 6-8 3-7-4z" fill="' + c + '"/>',
      bench: '<path d="M9 28h26v5H9zm2 7h3v12h-3zm20 0h3v12h-3zM9 22h26v4H9z" fill="' + c + '"/>',
      bin: '<path d="M14 22h16l-2 27H16l-2-27zm4-6h8v5h-8z" fill="' + c + '"/><path d="M12 19h20v3H12z" fill="' + c + '"/>',
      car: '<path d="M9 32h26l3 7H6l3-7zm4-8h18l4 8H9l4-8z" fill="' + c + '"/><circle cx="13" cy="40" r="4" fill="#1f1f1f"/><circle cx="31" cy="40" r="4" fill="#1f1f1f"/>',
      camera: '<path d="M10 19h20v16H10z" fill="' + c + '"/><path d="M30 24l8-4v14l-8-4z" fill="' + c + '"/><path d="M14 39h12v4H14z" fill="' + c + '"/>',
      hydrant: '<path d="M17 17h10v6H17zm-4 8h18v5H13zm3 5h12v17H16zM10 41h24v4H10z" fill="' + c + '"/>',
      sign: '<path d="M20 12h4v39h-4zM10 16h24v18H10z" fill="' + c + '"/><path d="M14 21h16v3H14zm0 6h12v3H14z" fill="#fff" fill-opacity=".6"/>',
      bus: '<rect x="8" y="17" width="28" height="24" rx="4" fill="' + c + '"/><path d="M12 22h20v8H12z" fill="#fff" fill-opacity=".35"/><circle cx="14" cy="44" r="4" fill="#1f1f1f"/><circle cx="30" cy="44" r="4" fill="#1f1f1f"/>',
      fence: '<path d="M8 20h4v30H8zm10 0h4v30h-4zm10 0h4v30h-4zM7 26h30v3H7zm0 9h30v3H7z" fill="' + c + '"/>',
      gate: '<path d="M8 18h4v32H8zm24 0h4v32h-4zM12 24h24v3H12zm0 8h24v3H12zm0 8h24v3H12z" fill="' + c + '"/>',
      transformer: '<rect x="11" y="17" width="22" height="31" rx="3" fill="' + c + '"/><path d="M15 22h14v3H15zm0 7h14v3H15z" fill="#fff" fill-opacity=".55"/><path d="M6 30h5M33 30h5" stroke="' + c + '" stroke-width="3"/>',
      container: '<rect x="7" y="20" width="30" height="22" rx="2" fill="' + c + '"/><path d="M12 20v22M18 20v22M24 20v22M30 20v22" stroke="#fff" stroke-opacity=".35" stroke-width="2"/>',
      booth: '<path d="M10 22l12-10 12 10v26H10z" fill="' + c + '"/><path d="M17 30h10v10H17z" fill="#fff" fill-opacity=".45"/>',
      generator: '<rect x="9" y="22" width="26" height="20" rx="3" fill="' + c + '"/><path d="M14 27h16v3H14zm0 5h16v3H14z" fill="#fff" fill-opacity=".55"/><circle cx="13" cy="45" r="4" fill="#1f1f1f"/><circle cx="31" cy="45" r="4" fill="#1f1f1f"/>',
      duct: '<rect x="8" y="34" width="28" height="14" rx="3" fill="' + c + '"/><circle cx="14" cy="41" r="3" fill="#fff" fill-opacity=".55"/><circle cx="22" cy="41" r="3" fill="#fff" fill-opacity=".55"/><circle cx="30" cy="41" r="3" fill="#fff" fill-opacity=".55"/>',
      server: '<rect x="11" y="12" width="22" height="38" rx="3" fill="' + c + '"/><path d="M15 18h14v3H15zm0 6h14v3H15zm0 6h14v3H15zm0 6h14v3H15z" fill="#fff" fill-opacity=".55"/>',
      lamp: '<path d="M20 12h4v37h-4zM9 49h26v3H9zM18 18h8l7 7h-9z" fill="' + c + '"/><circle cx="28" cy="26" r="5" fill="#fff" fill-opacity=".7"/>',
      planter: '<path d="M10 34h24l-3 16H13z" fill="' + c + '"/><path d="M22 12c-6 0-10 4-10 9 0 4 3 7 7 7v6h6v-6c4 0 7-3 7-7 0-5-4-9-10-9z" fill="' + c + '" fill-opacity=".75"/>',
      tank: '<ellipse cx="22" cy="21" rx="12" ry="6" fill="' + c + '"/><path d="M10 21v20c0 4 5 6 12 6s12-2 12-6V21" fill="' + c + '" fill-opacity=".7"/><path d="M10 30h24M10 39h24" stroke="#fff" stroke-opacity=".45"/>',
      pump: '<circle cx="18" cy="30" r="9" fill="' + c + '"/><circle cx="18" cy="30" r="4" fill="#fff" fill-opacity=".55"/><path d="M27 30h11v6H27zM8 30h5" stroke="' + c + '" stroke-width="4"/>',
      van: '<path d="M7 22h22l7 8v12H7z" fill="' + c + '"/><path d="M12 26h13v7H12z" fill="#fff" fill-opacity=".35"/><circle cx="14" cy="43" r="4" fill="#1f1f1f"/><circle cx="30" cy="43" r="4" fill="#1f1f1f"/>',
      bike: '<circle cx="13" cy="38" r="7" fill="none" stroke="' + c + '" stroke-width="3"/><circle cx="31" cy="38" r="7" fill="none" stroke="' + c + '" stroke-width="3"/><path d="M13 38l7-12h7l4 12M20 26l6 12H13" fill="none" stroke="' + c + '" stroke-width="3"/>',
      motor: '<circle cx="12" cy="38" r="7" fill="none" stroke="' + c + '" stroke-width="3"/><circle cx="32" cy="38" r="7" fill="none" stroke="' + c + '" stroke-width="3"/><path d="M12 38l8-10h8l4 10M20 28h10" fill="none" stroke="' + c + '" stroke-width="3"/>',
      cone: '<path d="M22 12 12 46h20L22 12z" fill="' + c + '"/><path d="M16 33h12v4H16z" fill="#fff" fill-opacity=".8"/><path d="M8 46h28v4H8z" fill="' + c + '"/>',
      barrier: '<path d="M8 22h4v26H8zm24 0h4v26h-4z" fill="' + c + '"/><path d="M8 28h28v5H8zm0 10h28v5H8z" fill="' + c + '"/><path d="M8 28h7v5H8zm14 0h7v5h-7zM15 38h7v5h-7zm14 0h7v5h-7z" fill="#fff" fill-opacity=".8"/>',
      warehouse: '<path d="M7 24 22 13l15 11v24H7z" fill="' + c + '"/><path d="M14 29h16v19H14z" fill="#fff" fill-opacity=".35"/><path d="M17 34h10v14H17z" fill="#1f1f1f" fill-opacity=".35"/>',
      canopy: '<path d="M8 20h28v4H8z" fill="' + c + '"/><path d="M11 24h4v25h-4zm18 0h4v25h-4z" fill="' + c + '"/><path d="M17 41h10v3H17z" fill="' + c + '" fill-opacity=".7"/>',
      parking: '<rect x="7" y="16" width="30" height="28" rx="3" fill="' + c + '"/><path d="M18 23h6c4 0 6 2 6 5s-2 5-6 5h-2v6h-4V23zm4 3v4h2c1 0 2-1 2-2s-1-2-2-2h-2z" fill="#fff" fill-opacity=".85"/>',
      rock: '<path d="M22 13c-8 0-14 7-14 16 0 8 6 14 14 14s14-6 14-14c0-9-6-16-14-16z" fill="' + c + '"/><path d="M15 24c3-4 8-5 12-2" stroke="#fff" stroke-opacity=".3" stroke-width="3" fill="none"/>',
      flower: '<path d="M10 34h24l-3 16H13z" fill="' + c + '"/><circle cx="17" cy="26" r="5" fill="#ff5d6c"/><circle cx="27" cy="24" r="4" fill="#ffe600"/><circle cx="22" cy="18" r="4" fill="#fff" fill-opacity=".8"/>',
      hedge: '<path d="M7 28c0-6 5-10 11-10 3 0 5 1 7 3 2-3 5-4 8-4 6 0 10 4 10 9v13H7z" fill="' + c + '"/><path d="M7 39h36v4H7z" fill="' + c + '" fill-opacity=".6"/>',
      shelter: '<path d="M7 22h28v4H7z" fill="' + c + '"/><path d="M10 26h4v22h-4zm20 0h4v22h-4z" fill="' + c + '"/><path d="M16 30h10v8H16z" fill="#fff" fill-opacity=".4"/>',
      signal: '<path d="M20 12h4v37h-4zM12 38h20v3H12z" fill="' + c + '"/><rect x="27" y="16" width="10" height="20" rx="2" fill="' + c + '"/><circle cx="32" cy="21" r="2" fill="#ff5d6c"/><circle cx="32" cy="26" r="2" fill="#ffe600"/><circle cx="32" cy="31" r="2" fill="#2fd6a1"/>',
      default: '<rect x="11" y="15" width="22" height="31" rx="4" fill="' + c + '"/>'
    };
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 44 56">' + bg + (p[shape] || p.default) + '</svg>';
  }

  const GROUP_FA = {
    'telecom-osp': 'مخابرات بیرونی',
    'telecom-isp': 'مخابرات داخلی',
    urban: 'مبلمان شهری',
    buildings: 'ساختمان و احجام',
    landscape: 'فضای سبز',
    utilities: 'تأسیسات و انرژی',
    transport: 'حمل‌ونقل',
    safety: 'ایمنی و ترافیک',
    custom: 'مدل‌های من'
  };

  const items = [];
  const add = o => {
    const color = o.color || COLORS[o.category] || COLORS.other;
    items.push(Object.assign({
      nameEn: o.nameFa,
      group: 'telecom-osp',
      subcategory: 'general',
      tags: [],
      format: 'parametric',
      model: { kind: 'parametric', builder: o.builder || 'box' },
      dims: { w: 1, d: 1, h: 1 },
      heightOffset: 0,
      anchor: { x: 0, y: 0, z: 0 },
      snap: { point: true, line: true, grid: true, targets: ['manhole', 'duct', 'terminal', 'building', 'cadVertex'] },
      symbol: { svg: sym(o.sym || 'default', color), anchor: [0.5, 1], size: [28, 36] },
      propertiesSchema: o.propertiesSchema || [],
      terminalsSchema: o.terminalsSchema || [],
      defaultStatus: 'installed',
      cost: null,
      code: null,
      isDemo: false,
      version: 1,
      author: 'USR:admin',
      status: 'published',
      catalogVersion: 3
    }, o, { color: undefined, builder: undefined, sym: undefined }));
  };

  /* ---------------- Telecom OSP (18) ---------------- */
  add({
    id: 'LIB:TOWER-MACRO', nameFa: 'برج ماکرو', nameEn: 'Macro Tower', group: 'telecom-osp', category: 'tower', subcategory: 'tower', builder: 'tower', sym: 'tower',
    dims: { w: 6, d: 6, h: 42 }, tags: ['برج', 'ماکرو', 'BTS'],
    propertiesSchema: [P('height', 'ارتفاع', 'number', 'm', 42, null, 6, 120), P('structure', 'سازه', 'enum', null, 'lattice', ['lattice', 'monopole', 'guyed']), P('owner', 'مالک', 'text', null, ''), P('code', 'کد دارایی', 'text', null, '')],
    terminalsSchema: [T('FIB-1', 'fiber', 12, 'bidirectional', { x: 0, y: 2, z: 0 }), T('PWR', 'power', 2, 'in', { x: 0, y: 1, z: 0 })]
  });
  add({
    id: 'LIB:MONOPOLE', nameFa: 'مونوپل', nameEn: 'Monopole', group: 'telecom-osp', category: 'tower', subcategory: 'tower', builder: 'monopole', sym: 'mono',
    dims: { w: 2, d: 2, h: 30 }, tags: ['دکل', 'مونوپل'],
    propertiesSchema: [P('height', 'ارتفاع', 'number', 'm', 30, null, 6, 80), P('material', 'جنس', 'enum', null, 'steel', ['steel', 'concrete']), P('owner', 'مالک', 'text', null, '')],
    terminalsSchema: [T('FIB', 'fiber', 12, 'bidirectional'), T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:BTS', nameFa: 'ایستگاه BTS', nameEn: 'BTS', group: 'telecom-osp', category: 'antenna', subcategory: 'bts', builder: 'bts', sym: 'antenna',
    dims: { w: 3, d: 3, h: 8 }, tags: ['BTS', 'ایستگاه پایه'],
    propertiesSchema: [P('frequency', 'فرکانس', 'number', 'MHz', 1800), P('azimuth', 'آزیموت', 'number', 'deg', 0, 0, 360), P('tilt', 'تیلت', 'number', 'deg', 0), P('power', 'توان', 'number', 'W', 40)],
    terminalsSchema: [T('FIB', 'fiber', 12, 'bidirectional'), T('PWR', 'power', 2, 'in')]
  });
  add({
    id: 'LIB:ANT-ROOF', nameFa: 'آنتن بام', nameEn: 'Rooftop Antenna', group: 'telecom-osp', category: 'antenna', subcategory: 'rooftop', builder: 'antenna', sym: 'antenna',
    dims: { w: 1.2, d: 1.2, h: 4 }, heightOffset: 0, tags: ['آنتن', 'بام'],
    snap: { point: true, line: false, grid: true, targets: ['building'] },
    propertiesSchema: [P('frequency', 'فرکانس', 'number', 'MHz', 1800), P('gain', 'بهره', 'number', 'dBi', 18), P('azimuth', 'آزیموت', 'number', 'deg', 0, 0, 360)],
    terminalsSchema: [T('FIB', 'fiber', 6, 'bidirectional'), T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:FDC', nameFa: 'کابینت FDC', nameEn: 'Fiber Distribution Cabinet', group: 'telecom-osp', category: 'cabinet', subcategory: 'fdc', builder: 'cabinet', sym: 'cabinet',
    dims: { w: 1.6, d: 0.8, h: 2.1 }, tags: ['FDC', 'کابینت فیبر'],
    propertiesSchema: [P('capacity', 'ظرفیت پورت', 'number', 'count', 96), P('ip', 'درجه حفاظت', 'text', null, 'IP65'), P('installDate', 'تاریخ نصب', 'date', null, '')],
    terminalsSchema: [T('FIB-IN', 'fiber', 48, 'in'), T('FIB-OUT', 'fiber', 48, 'out'), T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:CAB-STREET', nameFa: 'کابینت خیابانی', nameEn: 'Street Cabinet', group: 'telecom-osp', category: 'cabinet', subcategory: 'street', builder: 'cabinet', sym: 'cabinet',
    dims: { w: 1.2, d: 0.7, h: 1.6 }, tags: ['کابینت', 'خیابانی'],
    propertiesSchema: [P('capacity', 'ظرفیت', 'number', 'count', 48), P('ip', 'درجه حفاظت', 'text', null, 'IP55'), P('power', 'توان', 'number', 'kW', 1.2)],
    terminalsSchema: [T('FIB', 'fiber', 24, 'bidirectional'), T('CU', 'copper', 24, 'bidirectional'), T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:SHELTER', nameFa: 'شلتر مخابراتی', nameEn: 'Telecom Shelter', group: 'telecom-osp', category: 'cabinet', subcategory: 'shelter', builder: 'shelter', sym: 'box',
    dims: { w: 3.2, d: 2.4, h: 2.8 }, tags: ['شلتر', 'اتاقک'],
    propertiesSchema: [P('area', 'مساحت', 'number', 'm²', 7.7), P('power', 'توان', 'number', 'kW', 5), P('cooling', 'سرمایش', 'enum', null, 'split', ['split', 'fan', 'none'])],
    terminalsSchema: [T('FIB', 'fiber', 24, 'bidirectional'), T('PWR', 'power', 3, 'in')]
  });
  add({
    id: 'LIB:POLE-CONCRETE', nameFa: 'تیر بتنی', nameEn: 'Concrete Pole', group: 'telecom-osp', category: 'pole', subcategory: 'concrete', builder: 'pole', sym: 'pole',
    dims: { w: 0.35, d: 0.35, h: 12 }, tags: ['تیر', 'بتنی'],
    propertiesSchema: [P('height', 'ارتفاع', 'number', 'm', 12, null, 4, 30), P('material', 'جنس', 'enum', null, 'concrete', ['concrete', 'steel', 'wood'])],
    terminalsSchema: []
  });
  add({
    id: 'LIB:POLE-STEEL', nameFa: 'تیر فلزی', nameEn: 'Steel Pole', group: 'telecom-osp', category: 'pole', subcategory: 'steel', builder: 'pole', sym: 'pole',
    dims: { w: 0.3, d: 0.3, h: 10 }, tags: ['تیر', 'فلزی'],
    propertiesSchema: [P('height', 'ارتفاع', 'number', 'm', 10, null, 4, 30), P('material', 'جنس', 'enum', null, 'steel', ['concrete', 'steel', 'wood'])],
    terminalsSchema: []
  });
  add({
    id: 'LIB:POLE-WOOD', nameFa: 'تیر چوبی', nameEn: 'Wood Pole', group: 'telecom-osp', category: 'pole', subcategory: 'wood', builder: 'pole', sym: 'pole',
    dims: { w: 0.3, d: 0.3, h: 9 }, tags: ['تیر', 'چوبی'],
    propertiesSchema: [P('height', 'ارتفاع', 'number', 'm', 9, null, 4, 20), P('material', 'جنس', 'enum', null, 'wood', ['concrete', 'steel', 'wood'])],
    terminalsSchema: []
  });
  add({
    id: 'LIB:MH-ROUND', nameFa: 'منهول گرد', nameEn: 'Round Manhole', group: 'telecom-osp', category: 'manhole', subcategory: 'round', builder: 'manhole', sym: 'manhole',
    dims: { w: 1.2, d: 1.2, h: 1.4 }, tags: ['منهول', 'گرد'],
    propertiesSchema: [P('depth', 'عمق', 'number', 'm', 1.4, null, 0.5, 6), P('diameter', 'قطر', 'number', 'm', 1.2), P('cover', 'نوع درپوش', 'enum', null, 'cast', ['cast', 'concrete', 'composite'])],
    terminalsSchema: [T('FIB-1', 'fiber', 4, 'bidirectional'), T('FIB-2', 'fiber', 4, 'bidirectional')]
  });
  add({
    id: 'LIB:MH-RECT', nameFa: 'منهول مستطیل', nameEn: 'Rectangular Manhole', group: 'telecom-osp', category: 'manhole', subcategory: 'rect', builder: 'manhole', sym: 'manhole',
    dims: { w: 1.6, d: 1.2, h: 1.5 }, tags: ['منهول', 'مستطیل'],
    propertiesSchema: [P('depth', 'عمق', 'number', 'm', 1.5, null, 0.5, 6), P('width', 'عرض', 'number', 'm', 1.6), P('length', 'طول', 'number', 'm', 1.2)],
    terminalsSchema: [T('FIB-1', 'fiber', 6, 'bidirectional'), T('FIB-2', 'fiber', 6, 'bidirectional')]
  });
  add({
    id: 'LIB:HANDHOLE', nameFa: 'هند‌هول', nameEn: 'Handhole', group: 'telecom-osp', category: 'manhole', subcategory: 'handhole', builder: 'manhole', sym: 'manhole',
    dims: { w: 0.7, d: 0.5, h: 0.8 }, tags: ['هند‌هول', 'بازدید'],
    propertiesSchema: [P('depth', 'عمق', 'number', 'm', 0.8, null, 0.3, 2), P('size', 'ابعاد', 'text', null, '70×50')],
    terminalsSchema: [T('FIB', 'fiber', 4, 'bidirectional')]
  });
  add({
    id: 'LIB:SPLICE', nameFa: 'اسپلایس کلوزر', nameEn: 'Splice Closure', group: 'telecom-osp', category: 'cabinet', subcategory: 'splice', builder: 'closure', sym: 'box',
    dims: { w: 0.5, d: 0.35, h: 0.7 }, heightOffset: 0.9, tags: ['اسپلایس', 'کلاژر'],
    snap: { point: true, line: true, grid: true, targets: ['pole', 'manhole', 'duct'] },
    propertiesSchema: [P('capacity', 'ظرفیت اسپلایس', 'number', 'count', 48), P('type', 'نوع', 'enum', null, 'inline', ['inline', 'dome', 'butt'])],
    terminalsSchema: [T('FIB-IN', 'fiber', 24, 'in'), T('FIB-OUT', 'fiber', 24, 'out')]
  });
  add({
    id: 'LIB:FDT', nameFa: 'کابینت FDT', nameEn: 'FDT', group: 'telecom-osp', category: 'cabinet', subcategory: 'fdt', builder: 'cabinet', sym: 'cabinet',
    dims: { w: 1.2, d: 0.7, h: 1.8 }, tags: ['FDT', 'توزیع فیبر'],
    propertiesSchema: [P('capacity', 'ظرفیت', 'number', 'count', 48), P('splitters', 'تعداد اسپلیتر', 'number', 'count', 4)],
    terminalsSchema: [T('FIB-IN', 'fiber', 12, 'in'), T('FIB-OUT', 'fiber', 36, 'out')]
  });
  add({
    id: 'LIB:FAT', nameFa: 'جعبه FAT', nameEn: 'FAT', group: 'telecom-osp', category: 'cabinet', subcategory: 'fat', builder: 'wallBox', sym: 'box',
    dims: { w: 0.4, d: 0.2, h: 0.5 }, heightOffset: 1.5, tags: ['FAT', 'جعبه توزیع'],
    snap: { point: true, line: false, grid: true, targets: ['building', 'pole'] },
    propertiesSchema: [P('capacity', 'ظرفیت', 'number', 'count', 16), P('splitter', 'اسپلیتر', 'enum', null, '1:8', ['1:2', '1:4', '1:8', '1:16'])],
    terminalsSchema: [T('FIB-IN', 'fiber', 2, 'in'), T('FIB-OUT', 'fiber', 8, 'out')]
  });
  add({
    id: 'LIB:CABLE-MARKER', nameFa: 'مارکر کابل', nameEn: 'Cable Marker', group: 'telecom-osp', category: 'other', subcategory: 'marker', builder: 'marker', sym: 'pole',
    dims: { w: 0.15, d: 0.15, h: 1.2 }, tags: ['مارکر', 'کابل'],
    propertiesSchema: [P('label', 'برچسب', 'text', null, ''), P('depth', 'عمق', 'number', 'm', 0.8)],
    terminalsSchema: []
  });
  add({
    id: 'LIB:DUCT-RISER', nameFa: 'رایزر داکت', nameEn: 'Duct Riser', group: 'telecom-osp', category: 'other', subcategory: 'riser', builder: 'riser', sym: 'pole',
    dims: { w: 0.3, d: 0.3, h: 3 }, tags: ['رایزر', 'داکت'],
    propertiesSchema: [P('diameter', 'قطر', 'number', 'mm', 110), P('height', 'ارتفاع', 'number', 'm', 3)],
    terminalsSchema: []
  });

  /* ---------------- Telecom ISP (10) ---------------- */
  add({
    id: 'LIB:RACK-42', nameFa: 'رک ۴۲U', nameEn: '42U Rack', group: 'telecom-isp', category: 'indoor', subcategory: 'rack', builder: 'rack', sym: 'rack',
    dims: { w: 0.6, d: 1.0, h: 2.0 }, tags: ['رک', '42U'],
    snap: { point: true, line: false, grid: true, targets: ['building', 'room'] },
    propertiesSchema: [P('units', 'واحد rack', 'number', 'U', 42), P('power', 'توان', 'number', 'kW', 6), P('cooling', 'سرمایش', 'enum', null, 'air', ['air', 'liquid', 'none'])],
    terminalsSchema: [T('FIB', 'fiber', 48, 'bidirectional'), T('CU', 'copper', 48, 'bidirectional'), T('PWR', 'power', 4, 'in')]
  });
  add({
    id: 'LIB:ODF', nameFa: 'ODF', nameEn: 'Optical Distribution Frame', group: 'telecom-isp', category: 'indoor', subcategory: 'odf', builder: 'rack', sym: 'rack',
    dims: { w: 0.6, d: 0.6, h: 2.0 }, tags: ['ODF', 'فیبر'],
    snap: { point: true, line: false, grid: true, targets: ['building', 'room'] },
    propertiesSchema: [P('ports', 'تعداد پورت', 'number', 'count', 144), P('connector', 'نوع کانکتور', 'enum', null, 'LC', ['LC', 'SC', 'FC'])],
    terminalsSchema: [T('FIB', 'fiber', 144, 'bidirectional')]
  });
  add({
    id: 'LIB:SWITCH-ISP', nameFa: 'سوییچ شبکه', nameEn: 'Network Switch', group: 'telecom-isp', category: 'indoor', subcategory: 'switch', builder: 'switch', sym: 'rack',
    dims: { w: 0.44, d: 0.35, h: 0.09 }, heightOffset: 1.0, tags: ['سوییچ', 'شبکه'],
    snap: { point: true, line: false, grid: true, targets: ['building', 'room', 'rack'] },
    propertiesSchema: [P('ports', 'تعداد پورت', 'number', 'count', 24), P('uplink', 'پورت uplink', 'text', null, '4×SFP+'), P('managed', 'مدیریت‌شده', 'boolean', null, true)],
    terminalsSchema: [T('CU', 'copper', 24, 'bidirectional'), T('FIB', 'fiber', 4, 'bidirectional'), T('PWR', 'power', 2, 'in')]
  });
  add({
    id: 'LIB:PATCH-FIBER', nameFa: 'پچ‌پنل فیبر', nameEn: 'Fiber Patch Panel', group: 'telecom-isp', category: 'indoor', subcategory: 'patch', builder: 'panel', sym: 'rack',
    dims: { w: 0.48, d: 0.25, h: 0.09 }, heightOffset: 1.2, tags: ['پچ‌پنل', 'فیبر'],
    snap: { point: true, line: false, grid: true, targets: ['building', 'room', 'rack'] },
    propertiesSchema: [P('ports', 'تعداد پورت', 'number', 'count', 24), P('connector', 'کانکتور', 'enum', null, 'LC', ['LC', 'SC'])],
    terminalsSchema: [T('FIB', 'fiber', 24, 'bidirectional')]
  });
  add({
    id: 'LIB:PATCH-COPPER', nameFa: 'پچ‌پنل مسی', nameEn: 'Copper Patch Panel', group: 'telecom-isp', category: 'indoor', subcategory: 'patch', builder: 'panel', sym: 'rack',
    dims: { w: 0.48, d: 0.25, h: 0.09 }, heightOffset: 0.8, tags: ['پچ‌پنل', 'مسی'],
    snap: { point: true, line: false, grid: true, targets: ['building', 'room', 'rack'] },
    propertiesSchema: [P('ports', 'تعداد پورت', 'number', 'count', 24), P('category', 'رده', 'enum', null, 'Cat6', ['Cat5e', 'Cat6', 'Cat6a'])],
    terminalsSchema: [T('CU', 'copper', 24, 'bidirectional')]
  });
  add({
    id: 'LIB:UPS', nameFa: 'UPS', nameEn: 'UPS', group: 'telecom-isp', category: 'indoor', subcategory: 'ups', builder: 'ups', sym: 'box',
    dims: { w: 0.6, d: 0.8, h: 1.2 }, tags: ['UPS', 'برق'],
    snap: { point: true, line: false, grid: true, targets: ['building', 'room'] },
    propertiesSchema: [P('power', 'توان', 'number', 'kVA', 10), P('battery', 'زمان باتری', 'number', 'min', 30), P('phases', 'فاز', 'enum', null, '3', ['1', '3'])],
    terminalsSchema: [T('PWR-IN', 'power', 1, 'in'), T('PWR-OUT', 'power', 8, 'out')]
  });
  add({
    id: 'LIB:OUTLET', nameFa: 'پریز دیواری', nameEn: 'Wall Outlet', group: 'telecom-isp', category: 'indoor', subcategory: 'outlet', builder: 'outlet', sym: 'box',
    dims: { w: 0.12, d: 0.05, h: 0.12 }, heightOffset: 0.3, tags: ['پریز', 'دیواری'],
    snap: { point: true, line: false, grid: true, targets: ['building', 'room'] },
    propertiesSchema: [P('kind', 'نوع', 'enum', null, 'data', ['data', 'power', 'fiber']), P('ports', 'تعداد پورت', 'number', 'count', 2)],
    terminalsSchema: [T('PORT', 'copper', 2, 'bidirectional')]
  });
  add({
    id: 'LIB:AP', nameFa: 'اکسس‌پوینت', nameEn: 'Access Point', group: 'telecom-isp', category: 'indoor', subcategory: 'ap', builder: 'ap', sym: 'camera',
    dims: { w: 0.2, d: 0.2, h: 0.08 }, heightOffset: 2.6, tags: ['AP', 'وای‌فای'],
    snap: { point: true, line: false, grid: true, targets: ['building', 'room'] },
    propertiesSchema: [P('band', 'باند', 'enum', null, 'dual', ['2.4', '5', 'dual', '6']), P('power', 'توان', 'number', 'W', 12)],
    terminalsSchema: [T('CU', 'copper', 1, 'in'), T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:CAMERA', nameFa: 'دوربین مداربسته', nameEn: 'CCTV Camera', group: 'telecom-isp', category: 'indoor', subcategory: 'camera', builder: 'camera', sym: 'camera',
    dims: { w: 0.15, d: 0.3, h: 0.15 }, heightOffset: 2.8, tags: ['دوربین', 'CCTV'],
    snap: { point: true, line: false, grid: true, targets: ['building', 'pole'] },
    propertiesSchema: [P('resolution', 'رزولوشن', 'text', null, '4MP'), P('fov', 'میدان دید', 'number', 'deg', 90), P('ir', 'دید در شب', 'boolean', null, true)],
    terminalsSchema: [T('CU', 'copper', 1, 'bidirectional'), T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:CAB-WALL', nameFa: 'کابینت دیواری', nameEn: 'Wall Cabinet', group: 'telecom-isp', category: 'indoor', subcategory: 'wall', builder: 'wallBox', sym: 'cabinet',
    dims: { w: 0.6, d: 0.35, h: 0.8 }, heightOffset: 1.4, tags: ['کابینت', 'دیواری'],
    snap: { point: true, line: false, grid: true, targets: ['building', 'room'] },
    propertiesSchema: [P('units', 'واحد', 'number', 'U', 12), P('ports', 'تعداد پورت', 'number', 'count', 24)],
    terminalsSchema: [T('FIB', 'fiber', 12, 'bidirectional'), T('CU', 'copper', 12, 'bidirectional'), T('PWR', 'power', 1, 'in')]
  });

  /* ---------------- Urban furniture (18) ---------------- */
  add({
    id: 'LIB:LIGHT-STREET', nameFa: 'چراغ خیابان', nameEn: 'Street Light', group: 'urban', category: 'light', subcategory: 'street', builder: 'streetLight', sym: 'light',
    dims: { w: 0.25, d: 0.25, h: 8 }, tags: ['چراغ', 'روشنایی'],
    propertiesSchema: [P('height', 'ارتفاع', 'number', 'm', 8), P('watt', 'توان', 'number', 'W', 120), P('lamp', 'نوع لامپ', 'enum', null, 'LED', ['LED', 'HPS', 'MH'])],
    terminalsSchema: [T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:TRAFFIC-LIGHT', nameFa: 'چراغ راهنمایی', nameEn: 'Traffic Light', group: 'urban', category: 'light', subcategory: 'traffic', builder: 'trafficLight', sym: 'light',
    dims: { w: 0.3, d: 0.3, h: 3.5 }, tags: ['چراغ', 'راهنمایی'],
    propertiesSchema: [P('height', 'ارتفاع', 'number', 'm', 3.5), P('phases', 'تعداد فاز', 'number', 'count', 3), P('control', 'کنترل', 'enum', null, 'central', ['local', 'central'])],
    terminalsSchema: [T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:BENCH', nameFa: 'نیمکت', nameEn: 'Bench', group: 'urban', category: 'landscape', subcategory: 'bench', builder: 'bench', sym: 'bench',
    dims: { w: 1.8, d: 0.6, h: 0.45 }, tags: ['نیمکت', 'مبلمان'],
    propertiesSchema: [P('length', 'طول', 'number', 'm', 1.8), P('material', 'جنس', 'enum', null, 'wood', ['wood', 'metal', 'concrete'])],
    terminalsSchema: []
  });
  add({
    id: 'LIB:TRASH', nameFa: 'سطل زباله', nameEn: 'Trash Bin', group: 'urban', category: 'landscape', subcategory: 'bin', builder: 'bin', sym: 'bin',
    dims: { w: 0.5, d: 0.5, h: 0.9 }, tags: ['زباله', 'مبلمان'],
    propertiesSchema: [P('volume', 'حجم', 'number', 'L', 80), P('material', 'جنس', 'enum', null, 'metal', ['metal', 'plastic'])],
    terminalsSchema: []
  });
  add({
    id: 'LIB:BOLLARD', nameFa: 'بولارد', nameEn: 'Bollard', group: 'urban', category: 'landscape', subcategory: 'bollard', builder: 'bollard', sym: 'pole',
    dims: { w: 0.2, d: 0.2, h: 0.9 }, tags: ['بولارد', 'ایمنی'],
    propertiesSchema: [P('height', 'ارتفاع', 'number', 'm', 0.9), P('material', 'جنس', 'enum', null, 'steel', ['steel', 'concrete'])],
    terminalsSchema: []
  });
  add({
    id: 'LIB:TREE-BROAD', nameFa: 'درخت پهن‌برگ', nameEn: 'Broadleaf Tree', group: 'urban', category: 'landscape', subcategory: 'tree', builder: 'tree', sym: 'tree',
    dims: { w: 4, d: 4, h: 7 }, tags: ['درخت', 'پهن‌برگ'],
    propertiesSchema: [P('height', 'ارتفاع', 'number', 'm', 7), P('canopy', 'قطر تاج', 'number', 'm', 4), P('species', 'گونه', 'text', null, 'چنار')],
    terminalsSchema: []
  });
  add({
    id: 'LIB:TREE-CONIFER', nameFa: 'درخت سوزنی', nameEn: 'Conifer Tree', group: 'urban', category: 'landscape', subcategory: 'tree', builder: 'treeConifer', sym: 'tree',
    dims: { w: 2.5, d: 2.5, h: 8 }, tags: ['درخت', 'سوزنی'],
    propertiesSchema: [P('height', 'ارتفاع', 'number', 'm', 8), P('canopy', 'قطر تاج', 'number', 'm', 2.5), P('species', 'گونه', 'text', null, 'کاج')],
    terminalsSchema: []
  });
  add({
    id: 'LIB:TREE-PALM', nameFa: 'نخل', nameEn: 'Palm Tree', group: 'urban', category: 'landscape', subcategory: 'tree', builder: 'palm', sym: 'tree',
    dims: { w: 3, d: 3, h: 6 }, tags: ['درخت', 'نخل'],
    propertiesSchema: [P('height', 'ارتفاع', 'number', 'm', 6), P('canopy', 'قطر تاج', 'number', 'm', 3), P('species', 'گونه', 'text', null, 'نخل')],
    terminalsSchema: []
  });
  add({
    id: 'LIB:FENCE', nameFa: 'نرده', nameEn: 'Fence Segment', group: 'urban', category: 'landscape', subcategory: 'fence', builder: 'fence', sym: 'fence',
    dims: { w: 2.5, d: 0.1, h: 1.2 }, tags: ['نرده', 'محوطه'],
    propertiesSchema: [P('length', 'طول', 'number', 'm', 2.5), P('height', 'ارتفاع', 'number', 'm', 1.2), P('material', 'جنس', 'enum', null, 'metal', ['metal', 'wood', 'concrete'])],
    terminalsSchema: []
  });
  add({
    id: 'LIB:GATE', nameFa: 'درب', nameEn: 'Gate', group: 'urban', category: 'landscape', subcategory: 'gate', builder: 'gate', sym: 'gate',
    dims: { w: 4, d: 0.15, h: 1.8 }, tags: ['درب', 'ورودی'],
    propertiesSchema: [P('width', 'عرض', 'number', 'm', 4), P('height', 'ارتفاع', 'number', 'm', 1.8), P('automated', 'اتوماتیک', 'boolean', null, false)],
    terminalsSchema: []
  });
  add({
    id: 'LIB:SIGN', nameFa: 'تابلوی راهنما', nameEn: 'Sign', group: 'urban', category: 'landscape', subcategory: 'sign', builder: 'sign', sym: 'sign',
    dims: { w: 0.8, d: 0.1, h: 2.2 }, tags: ['تابلو', 'راهنما'],
    propertiesSchema: [P('text', 'متن', 'text', null, ''), P('height', 'ارتفاع', 'number', 'm', 2.2), P('kind', 'نوع', 'enum', null, 'directory', ['directory', 'warning', 'name'])],
    terminalsSchema: []
  });
  add({
    id: 'LIB:BUSSTOP', nameFa: 'ایستگاه اتوبوس', nameEn: 'Bus Stop', group: 'urban', category: 'landscape', subcategory: 'busstop', builder: 'busStop', sym: 'bus',
    dims: { w: 4, d: 1.5, h: 2.6 }, tags: ['اتوبوس', 'ایستگاه'],
    propertiesSchema: [P('length', 'طول', 'number', 'm', 4), P('capacity', 'ظرفیت', 'number', 'count', 12), P('sheltered', 'سرپوشیده', 'boolean', null, true)],
    terminalsSchema: []
  });
  add({
    id: 'LIB:KIOSK', nameFa: 'کیوسک', nameEn: 'Kiosk', group: 'urban', category: 'landscape', subcategory: 'kiosk', builder: 'kiosk', sym: 'booth',
    dims: { w: 1.5, d: 1.5, h: 2.4 }, tags: ['کیوسک', 'خدمات'],
    propertiesSchema: [P('area', 'مساحت', 'number', 'm²', 2.25), P('power', 'توان', 'number', 'kW', 1.5), P('kind', 'کاربری', 'enum', null, 'service', ['service', 'retail', 'security'])],
    terminalsSchema: [T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:TRANSFORMER', nameFa: 'ترانس برق', nameEn: 'Transformer', group: 'urban', category: 'power', subcategory: 'transformer', builder: 'transformer', sym: 'transformer',
    dims: { w: 2, d: 1.5, h: 2.2 }, tags: ['ترانس', 'برق'],
    propertiesSchema: [P('power', 'توان', 'number', 'kVA', 630), P('voltage', 'ولتاژ', 'text', null, '20/0.4 kV'), P('oil', 'روغن', 'boolean', null, true)],
    terminalsSchema: [T('PWR-IN', 'power', 1, 'in'), T('PWR-OUT', 'power', 4, 'out')]
  });
  add({
    id: 'LIB:POLE-POWER', nameFa: 'تیر برق', nameEn: 'Power Pole', group: 'urban', category: 'power', subcategory: 'pole', builder: 'powerPole', sym: 'pole',
    dims: { w: 0.3, d: 0.3, h: 11 }, tags: ['تیر', 'برق'],
    propertiesSchema: [P('height', 'ارتفاع', 'number', 'm', 11), P('voltage', 'ولتاژ', 'text', null, '20 kV'), P('material', 'جنس', 'enum', null, 'concrete', ['concrete', 'steel', 'wood'])],
    terminalsSchema: [T('PWR', 'power', 1, 'bidirectional')]
  });
  add({
    id: 'LIB:HYDRANT', nameFa: 'شیر آتش‌نشانی', nameEn: 'Fire Hydrant', group: 'urban', category: 'other', subcategory: 'hydrant', builder: 'hydrant', sym: 'hydrant',
    dims: { w: 0.35, d: 0.35, h: 0.8 }, tags: ['آتش‌نشانی', 'شیر'],
    propertiesSchema: [P('diameter', 'قطر', 'number', 'mm', 100), P('pressure', 'فشار', 'number', 'bar', 4)],
    terminalsSchema: []
  });
  add({
    id: 'LIB:CAR', nameFa: 'خودرو', nameEn: 'Car', group: 'urban', category: 'other', subcategory: 'vehicle', builder: 'car', sym: 'car',
    dims: { w: 1.8, d: 4.4, h: 1.5 }, tags: ['خودرو', 'حجم'],
    propertiesSchema: [P('length', 'طول', 'number', 'm', 4.4), P('width', 'عرض', 'number', 'm', 1.8), P('color', 'رنگ', 'text', null, '')],
    terminalsSchema: []
  });
  add({
    id: 'LIB:TRUCK', nameFa: 'کامیون', nameEn: 'Truck', group: 'urban', category: 'other', subcategory: 'vehicle', builder: 'truck', sym: 'car',
    dims: { w: 2.5, d: 8, h: 3.2 }, tags: ['کامیون', 'حجم'],
    propertiesSchema: [P('length', 'طول', 'number', 'm', 8), P('width', 'عرض', 'number', 'm', 2.5), P('capacity', 'ظرفیت', 'number', 'ton', 10)],
    terminalsSchema: []
  });

  /* ---------------- Buildings / volumes (5) ---------------- */
  add({
    id: 'LIB:BOX-BUILDING', nameFa: 'باکس پارامتریک', nameEn: 'Parametric Box', group: 'buildings', category: 'other', subcategory: 'volume', builder: 'paramBox', sym: 'box', color: COLORS.building,
    dims: { w: 10, d: 8, h: 6 }, tags: ['باکس', 'حجم'],
    propertiesSchema: [P('width', 'عرض', 'number', 'm', 10, null, 1, 100), P('length', 'طول', 'number', 'm', 8, null, 1, 100), P('height', 'ارتفاع', 'number', 'm', 6, null, 1, 50)],
    terminalsSchema: [T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:CONTAINER', nameFa: 'کانتینر', nameEn: 'Container', group: 'buildings', category: 'other', subcategory: 'container', builder: 'container', sym: 'container', color: COLORS.building,
    dims: { w: 2.4, d: 6, h: 2.6 }, tags: ['کانتینر', 'حجم'],
    propertiesSchema: [P('length', 'طول', 'number', 'm', 6), P('width', 'عرض', 'number', 'm', 2.4), P('height', 'ارتفاع', 'number', 'm', 2.6)],
    terminalsSchema: [T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:GUARD-BOOTH', nameFa: 'اتاقک نگهبانی', nameEn: 'Guard Booth', group: 'buildings', category: 'other', subcategory: 'booth', builder: 'booth', sym: 'booth', color: COLORS.building,
    dims: { w: 2, d: 2, h: 2.8 }, tags: ['نگهبانی', 'اتاقک'],
    propertiesSchema: [P('width', 'عرض', 'number', 'm', 2), P('depth', 'عمق', 'number', 'm', 2), P('height', 'ارتفاع', 'number', 'm', 2.8)],
    terminalsSchema: [T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:GENERATOR', nameFa: 'ژنراتور', nameEn: 'Generator', group: 'buildings', category: 'power', subcategory: 'generator', builder: 'generator', sym: 'generator',
    dims: { w: 2.4, d: 1.2, h: 1.6 }, tags: ['ژنراتور', 'برق'],
    propertiesSchema: [P('power', 'توان', 'number', 'kVA', 100), P('fuel', 'سوخت', 'enum', null, 'diesel', ['diesel', 'gas']), P('noise', 'صدا', 'number', 'dB', 75)],
    terminalsSchema: [T('PWR-OUT', 'power', 4, 'out')]
  });
  add({
    id: 'LIB:SMALL-BUILDING', nameFa: 'ساختمان کوچک', nameEn: 'Small Building', group: 'buildings', category: 'other', subcategory: 'building', builder: 'building', sym: 'booth', color: COLORS.building,
    dims: { w: 12, d: 9, h: 7 }, tags: ['ساختمان', 'حجم'],
    propertiesSchema: [P('width', 'عرض', 'number', 'm', 12), P('depth', 'عمق', 'number', 'm', 9), P('height', 'ارتفاع', 'number', 'm', 7), P('floors', 'تعداد طبقه', 'number', 'count', 2)],
    terminalsSchema: [T('PWR', 'power', 1, 'in')]
  });

  /* =====================================================================
     Expanded ready-to-use catalog (68 additional models).
     Every row is a normal parametric library item: it can be armed, dragged,
     placed, edited, connected to cables and evaluated by the rules engine.
     ===================================================================== */

  /* ---------------- Telecom OSP — expanded (12) ---------------- */
  add({
    id: 'LIB:TOWER-LATTICE-60', nameFa: 'برج مشبک ۶۰ متر', nameEn: '60 m Lattice Tower', group: 'telecom-osp', category: 'tower', subcategory: 'lattice', builder: 'tower', sym: 'tower',
    dims: { w: 7, d: 7, h: 60 }, tags: ['برج', 'مشبک', 'بلند'],
    propertiesSchema: H(60, 10, 120).concat([P('owner', 'مالک', 'text', null, ''), P('structure', 'سازه', 'enum', null, 'lattice', ['lattice', 'monopole', 'guyed'])]),
    terminalsSchema: [T('FIB-1', 'fiber', 24, 'bidirectional'), T('PWR', 'power', 2, 'in')]
  });
  add({
    id: 'LIB:MONOPOLE-20', nameFa: 'مونوپل ۲۰ متر', nameEn: '20 m Monopole', group: 'telecom-osp', category: 'tower', subcategory: 'tower', builder: 'monopole', sym: 'mono',
    dims: { w: 1.8, d: 1.8, h: 20 }, tags: ['دکل', 'مونوپل'],
    propertiesSchema: H(20, 6, 40).concat([P('material', 'جنس', 'enum', null, 'steel', ['steel', 'concrete'])]),
    terminalsSchema: [T('FIB', 'fiber', 12, 'bidirectional'), T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:ANT-MICROWAVE', nameFa: 'آنتن مایکروویو', nameEn: 'Microwave Dish', group: 'telecom-osp', category: 'antenna', subcategory: 'microwave', builder: 'microwave', sym: 'antenna',
    dims: { w: 1.6, d: 1.6, h: 2.4 }, tags: ['آنتن', 'مایکروویو', 'دیش'],
    propertiesSchema: [P('frequency', 'فرکانس', 'number', 'GHz', 18), P('diameter', 'قطر دیش', 'number', 'm', 1.2), P('azimuth', 'آزیموت', 'number', 'deg', 0, 0, 360)],
    terminalsSchema: [T('FIB', 'fiber', 4, 'bidirectional'), T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:RRU', nameFa: 'واحد رادیویی RRU', nameEn: 'Remote Radio Unit', group: 'telecom-osp', category: 'antenna', subcategory: 'rru', builder: 'rru', sym: 'box', heightOffset: 1.6,
    dims: { w: 0.55, d: 0.35, h: 0.75 }, tags: ['RRU', 'رادیو', 'نصب دیواری'],
    snap: { point: true, line: false, grid: true, targets: ['building', 'pole', 'tower'] },
    propertiesSchema: [P('band', 'باند', 'text', null, 'LTE 1800'), P('power', 'توان', 'number', 'W', 40), P('ports', 'تعداد پورت', 'number', 'count', 4)],
    terminalsSchema: [T('FIB', 'fiber', 1, 'bidirectional'), T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:FDC-144', nameFa: 'کابینت FDC ۱۴۴ پورت', nameEn: '144-Port FDC', group: 'telecom-osp', category: 'cabinet', subcategory: 'fdc', builder: 'cabinet', sym: 'cabinet',
    dims: { w: 1.9, d: 0.9, h: 2.2 }, tags: ['FDC', 'فیبر', '۱۴۴'],
    propertiesSchema: [P('capacity', 'ظرفیت پورت', 'number', 'count', 144), P('ip', 'درجه حفاظت', 'text', null, 'IP65'), P('installDate', 'تاریخ نصب', 'date', null, '')],
    terminalsSchema: [T('FIB-IN', 'fiber', 72, 'in'), T('FIB-OUT', 'fiber', 72, 'out'), T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:CAB-OUTDOOR', nameFa: 'کابینت outdoor', nameEn: 'Outdoor Cabinet', group: 'telecom-osp', category: 'cabinet', subcategory: 'outdoor', builder: 'cabinet', sym: 'cabinet',
    dims: { w: 1.3, d: 0.75, h: 1.8 }, tags: ['کابینت', 'بیرونی'],
    propertiesSchema: [P('capacity', 'ظرفیت', 'number', 'count', 48), P('ip', 'درجه حفاظت', 'text', null, 'IP55'), P('power', 'توان', 'number', 'kW', 1.5)],
    terminalsSchema: [T('FIB', 'fiber', 24, 'bidirectional'), T('CU', 'copper', 12, 'bidirectional'), T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:SHELTER-LARGE', nameFa: 'شلتر مخابراتی بزرگ', nameEn: 'Large Telecom Shelter', group: 'telecom-osp', category: 'cabinet', subcategory: 'shelter', builder: 'shelter', sym: 'box',
    dims: { w: 6, d: 3, h: 3.2 }, tags: ['شلتر', 'اتاقک', 'بزرگ'],
    propertiesSchema: [P('area', 'مساحت', 'number', 'm²', 18), P('power', 'توان', 'number', 'kW', 8), P('cooling', 'سرمایش', 'enum', null, 'split', ['split', 'fan', 'none'])],
    terminalsSchema: [T('FIB', 'fiber', 48, 'bidirectional'), T('PWR', 'power', 3, 'in')]
  });
  add({
    id: 'LIB:POLE-CONCRETE-10', nameFa: 'تیر بتنی ۱۰ متر', nameEn: '10 m Concrete Pole', group: 'telecom-osp', category: 'pole', subcategory: 'concrete', builder: 'pole', sym: 'pole',
    dims: { w: 0.35, d: 0.35, h: 10 }, tags: ['تیر', 'بتنی', '۱۰ متر'],
    propertiesSchema: H(10, 4, 30).concat([P('material', 'جنس', 'enum', null, 'concrete', ['concrete', 'steel', 'wood'])]),
    terminalsSchema: []
  });
  add({
    id: 'LIB:POLE-STEEL-8', nameFa: 'تیر فلزی ۸ متر', nameEn: '8 m Steel Pole', group: 'telecom-osp', category: 'pole', subcategory: 'steel', builder: 'pole', sym: 'pole',
    dims: { w: 0.3, d: 0.3, h: 8 }, tags: ['تیر', 'فلزی', '۸ متر'],
    propertiesSchema: H(8, 4, 30).concat([P('material', 'جنس', 'enum', null, 'steel', ['concrete', 'steel', 'wood'])]),
    terminalsSchema: []
  });
  add({
    id: 'LIB:MH-DEEP', nameFa: 'منهول عمیق', nameEn: 'Deep Manhole', group: 'telecom-osp', category: 'manhole', subcategory: 'deep', builder: 'manhole', sym: 'manhole',
    dims: { w: 1.6, d: 1.6, h: 2.2 }, tags: ['منهول', 'عمیق'],
    propertiesSchema: [P('depth', 'عمق', 'number', 'm', 2.2, null, 0.5, 8), P('diameter', 'قطر', 'number', 'm', 1.6), P('cover', 'نوع درپوش', 'enum', null, 'cast', ['cast', 'concrete', 'composite'])],
    terminalsSchema: [T('FIB-1', 'fiber', 8, 'bidirectional'), T('FIB-2', 'fiber', 8, 'bidirectional')]
  });
  add({
    id: 'LIB:SPLICE-96', nameFa: 'اسپلایس ۹۶ پورت', nameEn: '96-Port Splice Closure', group: 'telecom-osp', category: 'cabinet', subcategory: 'splice', builder: 'closure', sym: 'box',
    dims: { w: 0.8, d: 0.5, h: 1.0 }, tags: ['اسپلایس', 'کلوزر', '۹۶'],
    propertiesSchema: [P('capacity', 'ظرفیت', 'number', 'count', 96), P('ip', 'درجه حفاظت', 'text', null, 'IP68'), P('mount', 'نوع نصب', 'enum', null, 'aerial', ['aerial', 'buried', 'wall'])],
    terminalsSchema: [T('FIB-IN', 'fiber', 48, 'in'), T('FIB-OUT', 'fiber', 48, 'out')]
  });
  add({
    id: 'LIB:DUCT-BANK', nameFa: 'بانک داکت', nameEn: 'Duct Bank', group: 'telecom-osp', category: 'other', subcategory: 'duct', builder: 'ductBank', sym: 'duct',
    dims: { w: 2.4, d: 1.2, h: 0.7 }, tags: ['داکت', 'بستر', 'خاکی'],
    propertiesSchema: [P('length', 'طول', 'number', 'm', 2.4), P('ducts', 'تعداد داکت', 'number', 'count', 6), P('depth', 'عمق نصب', 'number', 'm', 1.2)],
    terminalsSchema: []
  });

  /* ---------------- Telecom ISP — expanded (8) ---------------- */
  add({
    id: 'LIB:RACK-22', nameFa: 'رک ۲۲U', nameEn: '22U Rack', group: 'telecom-isp', category: 'indoor', subcategory: 'rack', builder: 'rack', sym: 'rack',
    dims: { w: 0.6, d: 0.8, h: 1.2 }, tags: ['رک', '۲۲U', 'داخلی'],
    snap: { point: true, line: false, grid: true, targets: ['room', 'building'] },
    propertiesSchema: [P('units', 'واحد', 'number', 'U', 22), P('ports', 'تعداد پورت', 'number', 'count', 24)],
    terminalsSchema: [T('FIB', 'fiber', 24, 'bidirectional'), T('CU', 'copper', 24, 'bidirectional'), T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:ODF-96', nameFa: 'ODF ۹۶ پورت', nameEn: '96-Port ODF', group: 'telecom-isp', category: 'indoor', subcategory: 'odf', builder: 'rack', sym: 'rack',
    dims: { w: 0.6, d: 0.6, h: 2.0 }, tags: ['ODF', 'فیبر', '۹۶'],
    snap: { point: true, line: false, grid: true, targets: ['room', 'building'] },
    propertiesSchema: [P('capacity', 'ظرفیت', 'number', 'count', 96), P('connector', 'نوع کانکتور', 'enum', null, 'SC/APC', ['SC/APC', 'LC/UPC', 'FC/UPC'])],
    terminalsSchema: [T('FIB', 'fiber', 96, 'bidirectional'), T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:SWITCH-48', nameFa: 'سوییچ ۴۸ پورت', nameEn: '48-Port Switch', group: 'telecom-isp', category: 'indoor', subcategory: 'switch', builder: 'switch', sym: 'rack', heightOffset: 0.9,
    dims: { w: 0.48, d: 0.35, h: 0.09 }, tags: ['سوییچ', '۴۸ پورت', 'شبکه'],
    snap: { point: true, line: false, grid: true, targets: ['room', 'building'] },
    propertiesSchema: [P('ports', 'تعداد پورت', 'number', 'count', 48), P('speed', 'سرعت', 'text', null, '1G'), P('managed', 'مدیریت‌شده', 'boolean', null, true)],
    terminalsSchema: [T('CU', 'copper', 48, 'bidirectional'), T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:ROUTER', nameFa: 'روتر', nameEn: 'Router', group: 'telecom-isp', category: 'indoor', subcategory: 'router', builder: 'router', sym: 'rack', heightOffset: 0.9,
    dims: { w: 0.44, d: 0.3, h: 0.09 }, tags: ['روتر', 'شبکه'],
    snap: { point: true, line: false, grid: true, targets: ['room', 'building'] },
    propertiesSchema: [P('wan', 'پورت WAN', 'number', 'count', 2), P('lan', 'پورت LAN', 'number', 'count', 8), P('wifi', 'وای‌فای', 'boolean', null, false)],
    terminalsSchema: [T('FIB', 'fiber', 2, 'bidirectional'), T('CU', 'copper', 8, 'bidirectional'), T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:SERVER', nameFa: 'سرور ۲U', nameEn: '2U Server', group: 'telecom-isp', category: 'indoor', subcategory: 'server', builder: 'server', sym: 'server', heightOffset: 0.9,
    dims: { w: 0.48, d: 0.6, h: 0.09 }, tags: ['سرور', '۲U', 'داده'],
    snap: { point: true, line: false, grid: true, targets: ['room', 'building'] },
    propertiesSchema: [P('cpu', 'پردازنده', 'text', null, 'Xeon'), P('ram', 'حافظه', 'number', 'GB', 64), P('storage', 'ذخیره‌سازی', 'number', 'TB', 4)],
    terminalsSchema: [T('CU', 'copper', 2, 'bidirectional'), T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:UPS-20', nameFa: 'UPS ۲۰kVA', nameEn: '20 kVA UPS', group: 'telecom-isp', category: 'indoor', subcategory: 'ups', builder: 'ups', sym: 'box', color: COLORS.power,
    dims: { w: 0.7, d: 0.9, h: 1.5 }, tags: ['UPS', 'برق', 'پشتیبان'],
    propertiesSchema: [P('power', 'توان', 'number', 'kVA', 20), P('battery', 'باتری', 'text', null, 'VRLA'), P('runtime', 'زمان پشتیبانی', 'number', 'min', 30)],
    terminalsSchema: [T('PWR-IN', 'power', 1, 'in'), T('PWR-OUT', 'power', 8, 'out')]
  });
  add({
    id: 'LIB:PDU', nameFa: 'PDU', nameEn: 'Power Distribution Unit', group: 'telecom-isp', category: 'indoor', subcategory: 'pdu', builder: 'pdu', sym: 'box', color: COLORS.power, heightOffset: 0.9,
    dims: { w: 0.48, d: 0.15, h: 0.09 }, tags: ['PDU', 'برق', 'رک'],
    snap: { point: true, line: false, grid: true, targets: ['room', 'building'] },
    propertiesSchema: [P('outlets', 'تعداد خروجی', 'number', 'count', 8), P('current', 'جریان', 'number', 'A', 16)],
    terminalsSchema: [T('PWR-IN', 'power', 1, 'in'), T('PWR-OUT', 'power', 8, 'out')]
  });
  add({
    id: 'LIB:AP-CEILING', nameFa: 'اکسس‌پوینت سقفی', nameEn: 'Ceiling Access Point', group: 'telecom-isp', category: 'indoor', subcategory: 'ap', builder: 'ap', sym: 'box', heightOffset: 2.8,
    dims: { w: 0.22, d: 0.22, h: 0.06 }, tags: ['AP', 'وای‌فای', 'سقفی'],
    snap: { point: true, line: false, grid: true, targets: ['room', 'building'] },
    propertiesSchema: [P('standard', 'استاندارد', 'text', null, 'Wi-Fi 6'), P('band', 'باند', 'text', null, '2.4/5 GHz'), P('poe', 'PoE', 'boolean', null, true)],
    terminalsSchema: [T('FIB', 'fiber', 1, 'bidirectional'), T('PWR', 'power', 1, 'in')]
  });

  /* ---------------- Urban furniture — expanded (14) ---------------- */
  add({
    id: 'LIB:LIGHT-DOUBLE', nameFa: 'چراغ دوطرفه', nameEn: 'Double Street Light', group: 'urban', category: 'light', subcategory: 'double', builder: 'streetLightDouble', sym: 'lamp',
    dims: { w: 0.3, d: 0.3, h: 9 }, tags: ['چراغ', 'دوطرفه', 'خیابان'],
    propertiesSchema: H(9, 4, 15).concat([P('power', 'توان', 'number', 'W', 120)]),
    terminalsSchema: [T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:LIGHT-PARK', nameFa: 'چراغ پارکی', nameEn: 'Park Light', group: 'urban', category: 'light', subcategory: 'park', builder: 'streetLightPark', sym: 'lamp',
    dims: { w: 0.35, d: 0.35, h: 4.2 }, tags: ['چراغ', 'پارک', 'فضای سبز'],
    propertiesSchema: H(4.2, 2, 8).concat([P('power', 'توان', 'number', 'W', 60)]),
    terminalsSchema: [T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:LIGHT-DECOR', nameFa: 'چراغ تزئینی', nameEn: 'Decorative Lamp', group: 'urban', category: 'light', subcategory: 'decorative', builder: 'streetLightDecor', sym: 'lamp',
    dims: { w: 0.4, d: 0.4, h: 5 }, tags: ['چراغ', 'تزئینی', 'میدان'],
    propertiesSchema: H(5, 2, 10).concat([P('power', 'توان', 'number', 'W', 80)]),
    terminalsSchema: [T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:TRAFFIC-PED', nameFa: 'چراغ عابر پیاده', nameEn: 'Pedestrian Signal', group: 'urban', category: 'light', subcategory: 'pedestrian', builder: 'trafficPed', sym: 'signal',
    dims: { w: 0.3, d: 0.3, h: 3 }, tags: ['چراغ', 'عابر', 'ترافیک'],
    propertiesSchema: H(3, 2, 5).concat([P('power', 'توان', 'number', 'W', 30)]),
    terminalsSchema: [T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:BENCH-METAL', nameFa: 'نیمکت فلزی', nameEn: 'Metal Bench', group: 'urban', category: 'landscape', subcategory: 'bench', builder: 'bench', sym: 'bench',
    dims: { w: 1.6, d: 0.5, h: 0.45 }, tags: ['نیمکت', 'فلزی'],
    propertiesSchema: BP(1.6, 0.5, 0.45), terminalsSchema: []
  });
  add({
    id: 'LIB:BENCH-CONCRETE', nameFa: 'نیمکت بتنی', nameEn: 'Concrete Bench', group: 'urban', category: 'landscape', subcategory: 'bench', builder: 'bench', sym: 'bench',
    dims: { w: 2, d: 0.6, h: 0.5 }, tags: ['نیمکت', 'بتنی'],
    propertiesSchema: BP(2, 0.6, 0.5), terminalsSchema: []
  });
  add({
    id: 'LIB:BIN-RECYCLE', nameFa: 'سطل بازیافت', nameEn: 'Recycling Bin', group: 'urban', category: 'landscape', subcategory: 'bin', builder: 'bin', sym: 'bin',
    dims: { w: 0.55, d: 0.55, h: 1.0 }, tags: ['سطل', 'بازیافت'],
    propertiesSchema: [P('volume', 'حجم', 'number', 'L', 80), P('streams', 'تعداد مخزن', 'number', 'count', 2)],
    terminalsSchema: []
  });
  add({
    id: 'LIB:BOLLARD-CONCRETE', nameFa: 'بولارد بتنی', nameEn: 'Concrete Bollard', group: 'urban', category: 'landscape', subcategory: 'bollard', builder: 'bollard', sym: 'pole',
    dims: { w: 0.28, d: 0.28, h: 0.85 }, tags: ['بولارد', 'بتنی', 'ایمنی'],
    propertiesSchema: [P('height', 'ارتفاع', 'number', 'm', 0.85), P('material', 'جنس', 'enum', null, 'concrete', ['steel', 'concrete'])],
    terminalsSchema: []
  });
  add({
    id: 'LIB:BIKE-RACK', nameFa: 'پارک دوچرخه', nameEn: 'Bike Rack', group: 'urban', category: 'landscape', subcategory: 'bike', builder: 'bikeRack', sym: 'bike',
    dims: { w: 1.6, d: 0.6, h: 0.9 }, tags: ['دوچرخه', 'پارک', 'مبلمان'],
    propertiesSchema: [P('spaces', 'ظرفیت', 'number', 'count', 6), P('material', 'جنس', 'enum', null, 'steel', ['steel', 'wood'])],
    terminalsSchema: []
  });
  add({
    id: 'LIB:PLANTER', nameFa: 'گلدان شهری', nameEn: 'Urban Planter', group: 'urban', category: 'landscape', subcategory: 'planter', builder: 'planter', sym: 'planter',
    dims: { w: 1.2, d: 1.2, h: 0.8 }, tags: ['گلدان', 'فضای سبز'],
    propertiesSchema: BP(1.2, 1.2, 0.8), terminalsSchema: []
  });
  add({
    id: 'LIB:BUS-SHELTER', nameFa: 'سایبان اتوبوس بزرگ', nameEn: 'Large Bus Shelter', group: 'urban', category: 'landscape', subcategory: 'busstop', builder: 'busStop', sym: 'bus',
    dims: { w: 5, d: 1.8, h: 2.7 }, tags: ['اتوبوس', 'سایبان', 'ایستگاه'],
    propertiesSchema: [P('length', 'طول', 'number', 'm', 5), P('capacity', 'ظرفیت', 'number', 'count', 20), P('sheltered', 'سرپوشیده', 'boolean', null, true)],
    terminalsSchema: [T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:TAXI-STAND', nameFa: 'ایستگاه تاکسی', nameEn: 'Taxi Stand', group: 'urban', category: 'landscape', subcategory: 'taxi', builder: 'taxiStand', sym: 'shelter',
    dims: { w: 3.2, d: 1.2, h: 2.5 }, tags: ['تاکسی', 'ایستگاه'],
    propertiesSchema: [P('capacity', 'ظرفیت', 'number', 'count', 8), P('power', 'توان', 'number', 'kW', 1.2)],
    terminalsSchema: [T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:FLAG-POLE', nameFa: 'پرچم', nameEn: 'Flag Pole', group: 'urban', category: 'landscape', subcategory: 'flag', builder: 'flagPole', sym: 'pole',
    dims: { w: 0.2, d: 0.2, h: 8 }, tags: ['پرچم', 'میدان'],
    propertiesSchema: H(8, 3, 15), terminalsSchema: []
  });
  add({
    id: 'LIB:PERGOLA', nameFa: 'پرگولا', nameEn: 'Pergola', group: 'urban', category: 'landscape', subcategory: 'pergola', builder: 'pergola', sym: 'canopy',
    dims: { w: 4, d: 3, h: 2.8 }, tags: ['پرگولا', 'سایبان', 'فضای سبز'],
    propertiesSchema: BP(4, 3, 2.8), terminalsSchema: []
  });

  /* ---------------- Buildings / volumes — expanded (10) ---------------- */
  add({
    id: 'LIB:BUILDING-OFFICE', nameFa: 'ساختمان اداری', nameEn: 'Office Building', group: 'buildings', category: 'other', subcategory: 'office', builder: 'building', sym: 'booth', color: COLORS.building,
    dims: { w: 18, d: 12, h: 15 }, tags: ['ساختمان', 'اداری', 'پنج‌طبقه'],
    propertiesSchema: BP(18, 12, 15).concat([P('floors', 'تعداد طبقه', 'number', 'count', 5)]),
    terminalsSchema: [T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:BUILDING-WAREHOUSE', nameFa: 'انبار', nameEn: 'Warehouse', group: 'buildings', category: 'other', subcategory: 'warehouse', builder: 'warehouse', sym: 'warehouse', color: COLORS.building,
    dims: { w: 20, d: 12, h: 8 }, tags: ['انبار', 'ساختمان'],
    propertiesSchema: BP(20, 12, 8).concat([P('doors', 'تعداد درب', 'number', 'count', 2)]),
    terminalsSchema: [T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:BUILDING-UTILITY', nameFa: 'ساختمان تأسیسات', nameEn: 'Utility Building', group: 'buildings', category: 'other', subcategory: 'utility', builder: 'building', sym: 'booth', color: COLORS.building,
    dims: { w: 8, d: 6, h: 4.5 }, tags: ['تأسیسات', 'ساختمان'],
    propertiesSchema: BP(8, 6, 4.5), terminalsSchema: [T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:BUILDING-CANOPY', nameFa: 'سایبان', nameEn: 'Canopy', group: 'buildings', category: 'other', subcategory: 'canopy', builder: 'canopy', sym: 'canopy', color: COLORS.building,
    dims: { w: 6, d: 4, h: 3 }, tags: ['سایبان', 'پارکینگ'],
    propertiesSchema: BP(6, 4, 3), terminalsSchema: []
  });
  add({
    id: 'LIB:BUILDING-PARKING', nameFa: 'پارکینگ', nameEn: 'Parking Lot', group: 'buildings', category: 'other', subcategory: 'parking', builder: 'parking', sym: 'parking', color: COLORS.building,
    dims: { w: 20, d: 12, h: 3 }, tags: ['پارکینگ', 'خودرو'],
    propertiesSchema: [P('spaces', 'تعداد جایگاه', 'number', 'count', 24), P('area', 'مساحت', 'number', 'm²', 240)],
    terminalsSchema: []
  });
  add({
    id: 'LIB:WATER-TANK', nameFa: 'مخزن آب', nameEn: 'Water Tank', group: 'buildings', category: 'other', subcategory: 'tank', builder: 'waterTank', sym: 'tank', color: COLORS.utilities,
    dims: { w: 4, d: 4, h: 5 }, tags: ['مخزن', 'آب'],
    propertiesSchema: [P('volume', 'حجم', 'number', 'm³', 50), P('material', 'جنس', 'enum', null, 'steel', ['steel', 'concrete', 'fiberglass'])],
    terminalsSchema: [T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:PUMP-HOUSE', nameFa: 'اتاق پمپ', nameEn: 'Pump House', group: 'buildings', category: 'other', subcategory: 'pump', builder: 'pumpHouse', sym: 'pump', color: COLORS.utilities,
    dims: { w: 4, d: 3, h: 2.8 }, tags: ['پمپ', 'اتاق', 'آب'],
    propertiesSchema: BP(4, 3, 2.8).concat([P('pumps', 'تعداد پمپ', 'number', 'count', 2)]),
    terminalsSchema: [T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:CONTAINER-OFFICE', nameFa: 'کانتینر اداری', nameEn: 'Office Container', group: 'buildings', category: 'other', subcategory: 'container', builder: 'container', sym: 'container', color: COLORS.building,
    dims: { w: 2.4, d: 6, h: 2.6 }, tags: ['کانتینر', 'اداری'],
    propertiesSchema: [P('length', 'طول', 'number', 'm', 6), P('width', 'عرض', 'number', 'm', 2.4), P('height', 'ارتفاع', 'number', 'm', 2.6)],
    terminalsSchema: [T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:TELECOM-SHELTER', nameFa: 'شلتر مخابراتی بزرگ‌تر', nameEn: 'Telecom Shelter XL', group: 'buildings', category: 'cabinet', subcategory: 'shelter', builder: 'shelter', sym: 'shelter',
    dims: { w: 5, d: 4, h: 3.2 }, tags: ['شلتر', 'مخابرات', 'بزرگ'],
    propertiesSchema: [P('area', 'مساحت', 'number', 'm²', 20), P('power', 'توان', 'number', 'kW', 10)],
    terminalsSchema: [T('FIB', 'fiber', 24, 'bidirectional'), T('PWR', 'power', 3, 'in')]
  });
  add({
    id: 'LIB:GUARD-TOWER', nameFa: 'برج نگهبانی', nameEn: 'Guard Tower', group: 'buildings', category: 'other', subcategory: 'tower', builder: 'guardTower', sym: 'tower', color: COLORS.building,
    dims: { w: 3, d: 3, h: 6 }, tags: ['نگهبانی', 'برج'],
    propertiesSchema: BP(3, 3, 6), terminalsSchema: [T('PWR', 'power', 1, 'in')]
  });

  /* ---------------- Landscape — ready-to-use (8) ---------------- */
  add({
    id: 'LIB:SHRUB', nameFa: 'درختچه', nameEn: 'Shrub', group: 'landscape', category: 'landscape', subcategory: 'shrub', builder: 'shrub', sym: 'tree', color: COLORS.landscape,
    dims: { w: 1.5, d: 1.5, h: 1.2 }, tags: ['درختچه', 'فضای سبز'],
    propertiesSchema: [P('species', 'گونه', 'text', null, ''), P('canopy', 'قطر تاج', 'number', 'm', 1.5)], terminalsSchema: []
  });
  add({
    id: 'LIB:HEDGE', nameFa: 'پرچین', nameEn: 'Hedge', group: 'landscape', category: 'landscape', subcategory: 'hedge', builder: 'hedge', sym: 'hedge', color: COLORS.landscape,
    dims: { w: 3, d: 0.6, h: 1.2 }, tags: ['پرچین', 'فضای سبز'],
    propertiesSchema: BP(3, 0.6, 1.2), terminalsSchema: []
  });
  add({
    id: 'LIB:FLOWER-BED', nameFa: 'گلزار', nameEn: 'Flower Bed', group: 'landscape', category: 'landscape', subcategory: 'flower', builder: 'flowerBed', sym: 'flower', color: COLORS.landscape,
    dims: { w: 3, d: 2, h: 0.4 }, tags: ['گل', 'فضای سبز'],
    propertiesSchema: [P('area', 'مساحت', 'number', 'm²', 6), P('species', 'گونه', 'text', null, '')], terminalsSchema: []
  });
  add({
    id: 'LIB:GRASS-PATCH', nameFa: 'چمن', nameEn: 'Grass Patch', group: 'landscape', category: 'landscape', subcategory: 'grass', builder: 'grassPatch', sym: 'hedge', color: COLORS.landscape,
    dims: { w: 6, d: 6, h: 0.08 }, tags: ['چمن', 'فضای سبز'],
    propertiesSchema: [P('area', 'مساحت', 'number', 'm²', 36), P('irrigation', 'آبیاری', 'boolean', null, true)], terminalsSchema: []
  });
  add({
    id: 'LIB:ROCK', nameFa: 'سنگ', nameEn: 'Rock', group: 'landscape', category: 'landscape', subcategory: 'rock', builder: 'rock', sym: 'rock', color: COLORS.landscape,
    dims: { w: 1.2, d: 1, h: 0.8 }, tags: ['سنگ', 'محوطه'],
    propertiesSchema: BP(1.2, 1, 0.8), terminalsSchema: []
  });
  add({
    id: 'LIB:TREE-BROAD-L', nameFa: 'درخت پهن‌برگ بزرگ', nameEn: 'Large Broadleaf Tree', group: 'landscape', category: 'landscape', subcategory: 'tree', builder: 'tree', sym: 'tree', color: COLORS.landscape,
    dims: { w: 6, d: 6, h: 11 }, tags: ['درخت', 'بزرگ', 'پهن‌برگ'],
    propertiesSchema: [P('height', 'ارتفاع', 'number', 'm', 11), P('canopy', 'قطر تاج', 'number', 'm', 6), P('species', 'گونه', 'text', null, 'چنار')], terminalsSchema: []
  });
  add({
    id: 'LIB:TREE-CONIFER-L', nameFa: 'کاج بلند', nameEn: 'Tall Conifer', group: 'landscape', category: 'landscape', subcategory: 'tree', builder: 'treeConifer', sym: 'tree', color: COLORS.landscape,
    dims: { w: 3, d: 3, h: 12 }, tags: ['کاج', 'سوزنی', 'بلند'],
    propertiesSchema: [P('height', 'ارتفاع', 'number', 'm', 12), P('canopy', 'قطر تاج', 'number', 'm', 3)], terminalsSchema: []
  });
  add({
    id: 'LIB:PALM-L', nameFa: 'نخل بلند', nameEn: 'Tall Palm', group: 'landscape', category: 'landscape', subcategory: 'tree', builder: 'palm', sym: 'tree', color: COLORS.landscape,
    dims: { w: 3.5, d: 3.5, h: 9 }, tags: ['نخل', 'بلند'],
    propertiesSchema: [P('height', 'ارتفاع', 'number', 'm', 9), P('canopy', 'قطر تاج', 'number', 'm', 3.5)], terminalsSchema: []
  });

  /* ---------------- Utilities / energy (6) ---------------- */
  add({
    id: 'LIB:WATER-TANK-IND', nameFa: 'مخزن آب صنعتی', nameEn: 'Industrial Water Tank', group: 'utilities', category: 'other', subcategory: 'tank', builder: 'waterTank', sym: 'tank', color: COLORS.utilities,
    dims: { w: 6, d: 6, h: 8 }, tags: ['مخزن', 'آب', 'صنعتی'],
    propertiesSchema: [P('volume', 'حجم', 'number', 'm³', 200), P('material', 'جنس', 'enum', null, 'steel', ['steel', 'concrete', 'fiberglass'])],
    terminalsSchema: [T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:PUMP', nameFa: 'پمپ آب', nameEn: 'Water Pump', group: 'utilities', category: 'other', subcategory: 'pump', builder: 'pump', sym: 'pump', color: COLORS.utilities,
    dims: { w: 1.6, d: 1, h: 1.4 }, tags: ['پمپ', 'آب'],
    propertiesSchema: [P('flow', 'دبی', 'number', 'm³/h', 50), P('head', 'هد', 'number', 'm', 30), P('power', 'توان', 'number', 'kW', 15)],
    terminalsSchema: [T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:GAS-REG', nameFa: 'ایستگاه گاز', nameEn: 'Gas Regulator Station', group: 'utilities', category: 'other', subcategory: 'gas', builder: 'gasRegulator', sym: 'box', color: COLORS.utilities,
    dims: { w: 2, d: 1.5, h: 1.8 }, tags: ['گاز', 'رگولاتور'],
    propertiesSchema: [P('pressureIn', 'فشار ورودی', 'number', 'bar', 60), P('pressureOut', 'فشار خروجی', 'number', 'bar', 4), P('capacity', 'ظرفیت', 'number', 'm³/h', 500)],
    terminalsSchema: []
  });
  add({
    id: 'LIB:VALVE-CHAMBER', nameFa: 'حوضچه شیر', nameEn: 'Valve Chamber', group: 'utilities', category: 'other', subcategory: 'valve', builder: 'valveChamber', sym: 'manhole', color: COLORS.utilities,
    dims: { w: 2, d: 2, h: 1.2 }, tags: ['شیر', 'حوضچه', 'آب'],
    propertiesSchema: [P('diameter', 'قطر لوله', 'number', 'mm', 300), P('depth', 'عمق', 'number', 'm', 1.2)], terminalsSchema: []
  });
  add({
    id: 'LIB:METER-BOX', nameFa: 'جعبه کنتور', nameEn: 'Meter Box', group: 'utilities', category: 'other', subcategory: 'meter', builder: 'wallBox', sym: 'box', color: COLORS.utilities, heightOffset: 1.2,
    dims: { w: 0.6, d: 0.3, h: 0.8 }, tags: ['کنتور', 'برق', 'گاز'],
    propertiesSchema: [P('kind', 'نوع کنتور', 'enum', null, 'power', ['power', 'water', 'gas']), P('reading', 'قرائت', 'number', null, 0)],
    terminalsSchema: [T('PWR', 'power', 1, 'in')]
  });
  add({
    id: 'LIB:DIESEL-TANK', nameFa: 'مخزن گازوئیل', nameEn: 'Diesel Tank', group: 'utilities', category: 'other', subcategory: 'fuel', builder: 'dieselTank', sym: 'tank', color: COLORS.utilities,
    dims: { w: 3, d: 2, h: 1.5 }, tags: ['گازوئیل', 'سوخت', 'مخزن'],
    propertiesSchema: [P('volume', 'حجم', 'number', 'L', 5000), P('material', 'جنس', 'enum', null, 'steel', ['steel', 'fiberglass'])],
    terminalsSchema: []
  });

  /* ---------------- Transport (5) ---------------- */
  add({
    id: 'LIB:VAN', nameFa: 'ون', nameEn: 'Van', group: 'transport', category: 'other', subcategory: 'van', builder: 'van', sym: 'van', color: COLORS.transport,
    dims: { w: 2, d: 5.2, h: 2.2 }, tags: ['ون', 'حمل‌ونقل'],
    propertiesSchema: [P('length', 'طول', 'number', 'm', 5.2), P('capacity', 'ظرفیت', 'number', 'ton', 1.5)], terminalsSchema: []
  });
  add({
    id: 'LIB:BUS', nameFa: 'اتوبوس', nameEn: 'Bus', group: 'transport', category: 'other', subcategory: 'bus', builder: 'bus', sym: 'bus', color: COLORS.transport,
    dims: { w: 2.5, d: 11, h: 3.2 }, tags: ['اتوبوس', 'حمل‌ونقل'],
    propertiesSchema: [P('length', 'طول', 'number', 'm', 11), P('capacity', 'ظرفیت', 'number', 'count', 40)], terminalsSchema: []
  });
  add({
    id: 'LIB:MOTORCYCLE', nameFa: 'موتورسیکلت', nameEn: 'Motorcycle', group: 'transport', category: 'other', subcategory: 'motorcycle', builder: 'motorcycle', sym: 'motor', color: COLORS.transport,
    dims: { w: 0.8, d: 2, h: 1.1 }, tags: ['موتور', 'حمل‌ونقل'],
    propertiesSchema: [P('engine', 'حجم موتور', 'number', 'cc', 125)], terminalsSchema: []
  });
  add({
    id: 'LIB:BICYCLE', nameFa: 'دوچرخه', nameEn: 'Bicycle', group: 'transport', category: 'other', subcategory: 'bicycle', builder: 'bicycle', sym: 'bike', color: COLORS.transport,
    dims: { w: 0.6, d: 1.8, h: 1.1 }, tags: ['دوچرخه', 'حمل‌ونقل'],
    propertiesSchema: [P('type', 'نوع', 'enum', null, 'city', ['city', 'mountain', 'cargo'])], terminalsSchema: []
  });
  add({
    id: 'LIB:TRAILER', nameFa: 'تریلر', nameEn: 'Trailer', group: 'transport', category: 'other', subcategory: 'trailer', builder: 'trailer', sym: 'van', color: COLORS.transport,
    dims: { w: 2.2, d: 8, h: 2.8 }, tags: ['تریلر', 'بار'],
    propertiesSchema: [P('length', 'طول', 'number', 'm', 8), P('capacity', 'ظرفیت', 'number', 'ton', 12)], terminalsSchema: []
  });

  /* ---------------- Safety / traffic (5) ---------------- */
  add({
    id: 'LIB:BARRIER', nameFa: 'جداکننده', nameEn: 'Barrier', group: 'safety', category: 'other', subcategory: 'barrier', builder: 'barrier', sym: 'barrier', color: COLORS.safety,
    dims: { w: 1.5, d: 0.4, h: 1 }, tags: ['جداکننده', 'ایمنی', 'ترافیک'],
    propertiesSchema: [P('length', 'طول', 'number', 'm', 1.5), P('reflective', 'شبرنگ', 'boolean', null, true)], terminalsSchema: []
  });
  add({
    id: 'LIB:CONE', nameFa: 'مخروط ترافیکی', nameEn: 'Traffic Cone', group: 'safety', category: 'other', subcategory: 'cone', builder: 'trafficCone', sym: 'cone', color: COLORS.safety,
    dims: { w: 0.4, d: 0.4, h: 0.7 }, tags: ['مخروط', 'ترافیک', 'ایمنی'],
    propertiesSchema: [P('height', 'ارتفاع', 'number', 'm', 0.7), P('reflective', 'شبرنگ', 'boolean', null, true)], terminalsSchema: []
  });
  add({
    id: 'LIB:CONSTRUCTION-FENCE', nameFa: 'حصار کارگاه', nameEn: 'Construction Fence', group: 'safety', category: 'other', subcategory: 'fence', builder: 'constructionFence', sym: 'fence', color: COLORS.safety,
    dims: { w: 2, d: 0.1, h: 1.8 }, tags: ['حصار', 'کارگاه', 'ایمنی'],
    propertiesSchema: [P('length', 'طول', 'number', 'm', 2), P('height', 'ارتفاع', 'number', 'm', 1.8)], terminalsSchema: []
  });
  add({
    id: 'LIB:EMERGENCY-PHONE', nameFa: 'تلفن اضطراری', nameEn: 'Emergency Phone', group: 'safety', category: 'other', subcategory: 'phone', builder: 'emergencyPhone', sym: 'sign', color: COLORS.safety,
    dims: { w: 0.5, d: 0.3, h: 2.2 }, tags: ['تلفن', 'اضطراری', 'ایمنی'],
    propertiesSchema: [P('network', 'شبکه', 'enum', null, 'gsm', ['gsm', 'fiber', 'analog']), P('solar', 'خورشیدی', 'boolean', null, false)],
    terminalsSchema: [T('PWR', 'power', 1, 'in'), T('CU', 'copper', 1, 'bidirectional')]
  });
  add({
    id: 'LIB:CCTV-POLE', nameFa: 'دوربین مداربسته', nameEn: 'CCTV Pole', group: 'safety', category: 'other', subcategory: 'cctv', builder: 'cctvPole', sym: 'camera', color: COLORS.safety,
    dims: { w: 0.3, d: 0.3, h: 6 }, tags: ['دوربین', 'امنیت', 'مداربسته'],
    propertiesSchema: [P('resolution', 'رزولوشن', 'text', null, '4MP'), P('fov', 'میدان دید', 'number', 'deg', 90), P('ir', 'دید در شب', 'boolean', null, true)],
    terminalsSchema: [T('CU', 'copper', 1, 'bidirectional'), T('PWR', 'power', 1, 'in')]
  });

  window.ELEMENT_CATALOG = {
    version: 3,
    groups: GROUP_FA,
    items: items
  };
})();
