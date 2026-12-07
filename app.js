/* =====================================================================
   WebGIS سه‌بعدی زیرساخت شهرک علمی تحقیقاتی اصفهان — runtime
   شاخص‌های زیرساخت و شبکهٔ تأسیسات
   ===================================================================== */
const $=id=>document.getElementById(id),D=window.DATA,LAY=D.layouts||{},IN=.0254,SIM=D.sim||{buildings:[],cables:{}};
const FC=f=>({type:'FeatureCollection',features:f}),EM=FC([]);
const nf=(v,d=1)=>typeof v==='number'&&isFinite(v)?v.toLocaleString('fa-IR',{maximumFractionDigits:d}):(v==null||v===''?'—':v);
const nf2=v=>nf(v,2), clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const DEG=Math.PI/180;
const hsh=s=>{let h=2166136261;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)}return(h>>>0)};
const key=s=>String(s==null?'':s).replace(/[\s\xad_]/g,'-').toLowerCase();

/* ---------- UTM 39N <-> WGS84 (Krüger) ---------- */
function fwd(lon,lat){const a=6378137,f=1/298.257223563,n=f/(2-f),k0=.9996,A=a/(1+n)*(1+n*n/4+n**4/64),al=[n/2-2*n*n/3+5*n**3/16,13*n*n/48-3*n**3/5,61*n**3/240],e=Math.sqrt(f*(2-f)),p=lat*Math.PI/180,l=(lon-51)*Math.PI/180,t=Math.sinh(Math.atanh(Math.sin(p))-e*Math.atanh(e*Math.sin(p))),x0=Math.atan2(t,Math.cos(l)),h0=Math.atanh(Math.sin(l)/Math.sqrt(1+t*t));let x=x0,h=h0;for(let j=1;j<=3;j++){x+=al[j-1]*Math.sin(2*j*x0)*Math.cosh(2*j*h0);h+=al[j-1]*Math.cos(2*j*x0)*Math.sinh(2*j*h0)}return[500000+k0*A*h,k0*A*x]}
function inv(E,N,g=[51.5,32.4]){for(let i=0;i<4;i++){const[e,n]=fwd(g[0],g[1]);g=[g[0]+(E-e)/(111320*Math.cos(g[1]*Math.PI/180)),g[1]+(N-n)/110950]}return g}

/* ---------- data ---------- */
const MH=D.manholes.features,TM=D.terminals.features,CHF=D.channels.features,byId=new Map();
let E0=0,N0=0,cn=0;MH.forEach(f=>{const p=f.properties;if(p.utm_e){E0+=p.utm_e;N0+=p.utm_n;cn++}});E0/=cn||1;N0/=cn||1;
const loc=p=>p.utm_e==null?null:[p.utm_e-E0,p.utm_n-N0];
const ll2loc=(lon,lat)=>{const[e,n]=fwd(lon,lat);return[e-E0,-(n-N0)]};
const loc2ll=(x,z)=>inv(x+E0,-z+N0);
[...MH,...TM,...CHF].forEach(f=>byId.set(f.id,f));
function xsec(code){const L=LAY[code];if(!L)return{ducts:[],w:.35,h:.35,known:false};let y=0,ducts=[],w=0;L.rows.forEach((r,i)=>{const px=(L.px[i]||200)/1e3;r.forEach((d,j)=>ducts.push({u:(j-(r.length-1)/2)*px,v:y,d:d*IN}));w=Math.max(w,(r.length-1)*px+r[0]*IN);y+=(L.py[i]||200)/1e3});return{ducts,w:w+.15,h:Math.max(.2,y+.25),known:true}}
const CH=CHF.filter(f=>f.geometry&&f.properties.origin_id&&f.properties.dest_id&&byId.get(f.properties.origin_id)&&byId.get(f.properties.dest_id)).map(f=>{const p=f.properties,a=byId.get(p.origin_id).properties,b=byId.get(p.dest_id).properties,pa=loc(a),pb=loc(b),dm=p.depth_min_mm==null?null:(p.depth_min_mm+p.depth_max_mm)/2e3,len=Math.hypot(pb[0]-pa[0],pb[1]-pa[1]);
  return{f,id:f.id,p,pa,pb,len,depth:dm??(p.channel_type==='سینی هوایی'?.3:.8+(hsh(f.id)%50)/100),depthKnown:dm!=null,xs:xsec(p.layout),hidden:!!p.suspect||len<.5,bld:[],mesh:null}});
const chById=new Map(CH.map(c=>[c.id,c]));
const pairKey=(a,b)=>a<b?a+'|'+b:b+'|'+a,pairCh=new Map();
CH.forEach(f=>{const p=f.p,k=pairKey(p.origin_id,p.dest_id);(pairCh.get(k)||pairCh.set(k,[]).get(k)).push(f.id)});
const usage=new Map();
const addUse=(id,i)=>(usage.get(id)||usage.set(id,[]).get(id)).push(i);
const routed=D.cables.map((c,i)=>({c,i})).filter(x=>x.c.route);
routed.forEach(({c,i})=>{c._ch=c._ch||[];for(let k=1;k<c.route.length;k++){const a=c.route[k-1],b=c.route[k];if(a.resolved&&b.resolved)(pairCh.get(pairKey('MH:'+a.resolved,'MH:'+b.resolved))||[]).forEach(id=>{c._ch.push(id);addUse(id,i)})}});
Object.entries(SIM.cables||{}).forEach(([i,r])=>{const c=D.cables[+i];if(!c)return;c._ch=r.ch;c._sim=true;c.ts=r.s;c.te=r.e;(r.ch||[]).forEach(id=>addUse(id,+i))});
const chScore=c=>(c.p.layout?4:0)+(usage.has(c.id)?2:0)+(c.depthKnown?1:0);
const chPairGroups=new Map();CH.forEach(c=>{const k=[c.p.origin_id,c.p.dest_id].sort().join('|');(chPairGroups.get(k)||chPairGroups.set(k,[]).get(k)).push(c)});
const markChDup=list=>{if(list.length<2)return;list.slice().sort((a,b)=>chScore(b)-chScore(a)||String(a.id).localeCompare(String(b.id))).slice(1).forEach(c=>c.dup=true)};
chPairGroups.forEach(markChDup);
const chGeomGroups=new Map();CH.forEach(c=>{const coords=(c.f.geometry&&c.f.geometry.coordinates)||[];const k=coords.map(p=>p.map(x=>x.toFixed(7)).join(',')).join('|');(chGeomGroups.get(k)||chGeomGroups.set(k,[]).get(k)).push(c)});
chGeomGroups.forEach(markChDup);
CH.forEach(c=>{c.relevant=!!c.p.layout||usage.has(c.id)||c.p.origin_kind==='terminal'||c.p.dest_kind==='terminal';c.clean=c.relevant&&!c.dup&&!c.hidden});
function chVisible(c){return !!c.clean}

const KL={copper:'مس',fiber:'فیبر',coax:'کواکسیال',power:'برق'},KC={fiber:'#22d3ee',copper:'#ffb347',coax:'#a78bfa',power:'#ff5d6c'},KINDRANK={fiber:0,copper:1,coax:2,power:3};
const cableLabel=c=>`${KL[c.kind]||c.kind}: ${c.start||'?'} ← ${c.end||'?'}${c.cores?' ('+c.cores+' کر)':''}${c.length_m?' · '+nf(c.length_m,0)+' m':''}`;
const endNode=(c,w)=>{const raw=w==='s'?(c._sim?c.ts:c.term_start):(c._sim?c.te:c.term_end);if(raw)return String(raw).startsWith('TM:')?raw:'TM:'+key(raw);const nm=w==='s'?c.start:c.end;return nm?'NM:'+key(nm):null};
const endsOf=c=>[endNode(c,'s'),endNode(c,'e')];
const CAB=[],CABI=new Map();
D.cables.forEach((c,i)=>{
  const ends=endsOf(c),ch=[...new Set(c._ch||[])];
  // Keep every cable in the cut catalogue. A cable without a simulated
  // channel path can still be analysed topologically; it simply has no
  // physical route to draw.
  if(!ch.length && !ends[0] && !ends[1])return;
  const rec={i,c,id:'CAB:'+i,label:cableLabel(c),kind:c.kind,sim:!!c._sim,ch,ends,noRoute:!ch.length};
  CAB.push(rec);CABI.set(i,rec);
});
function cableLL(c){
  const pts=[];
  if(c.route){c.route.forEach(t=>{if(t.resolved){const f=byId.get('MH:'+t.resolved);if(f&&f.geometry)pts.push(f.geometry.coordinates)}})}
  if(pts.length<2 && c._ch){c._ch.forEach(id=>{const ch=chById.get(id);if(!ch||!ch.f.geometry)return;const a=ch.f.geometry.coordinates[0],b=ch.f.geometry.coordinates[1];if(!pts.length){pts.push(a,b);return}const l=pts[pts.length-1],da=Math.hypot(a[0]-l[0],a[1]-l[1]),db=Math.hypot(b[0]-l[0],b[1]-l[1]);if(da<db){if(Math.hypot(pts[pts.length-1][0]-a[0],pts[pts.length-1][1]-a[1])>1e-9)pts.push(a);pts.push(b)}else{if(Math.hypot(pts[pts.length-1][0]-b[0],pts[pts.length-1][1]-b[1])>1e-9)pts.push(b);pts.push(a)}})}
  if(pts.length<2 && c._ends){const[a,b]=c._ends.map(n=>byId.get(n)).filter(Boolean).map(f=>f.geometry.coordinates);if(a&&b)pts.push(a,b)}
  if(pts.length<2){const ends=endsOf(c),a=byId.get(ends[0]),b=byId.get(ends[1]);if(a&&a.geometry&&b&&b.geometry)pts.push(a.geometry.coordinates,b.geometry.coordinates)}
  return pts;
}
CAB.forEach(rec=>{rec.ll=cableLL(rec.c);rec.ll=rec.ll.filter((p,i,a)=>i===0||Math.hypot(p[0]-a[i-1][0],p[1]-a[i-1][1])>1e-8);if(rec.ll.length<2&&rec.c._ch&&rec.c._ch.length){const[a,b]=rec.c._ch.map(id=>chById.get(id)).filter(Boolean).map(ch=>ch.f.geometry.coordinates);if(a&&b)rec.ll=[a[0],b[1]]}
  if(rec.ll.length>=2){const f={id:rec.id,type:'Feature',properties:{kind:'cable',asset_id:rec.c.cable_id||rec.id,cable_id:rec.c.cable_id||'',name:rec.label,label:rec.label,cable_index:rec.i,cable_kind:rec.kind,sim:rec.sim},geometry:{type:'LineString',coordinates:rec.ll}};rec.feature=f;byId.set(f.id,f)}});
const cabs=CAB.slice().sort((a,b)=>(a.sim?1:0)-(b.sim?1:0)||a.kind.localeCompare(b.kind)||a.i-b.i);
const cabAt=new Map();CAB.forEach(rec=>rec.ends.forEach(t=>{if(t)(cabAt.get(t)||cabAt.set(t,[]).get(t)).push(rec.i)}));
const dadj=new Map();CHF.forEach(f=>{const p=f.properties;if(f.geometry&&p.origin_id&&p.dest_id&&!p.suspect){(dadj.get(p.origin_id)||dadj.set(p.origin_id,[]).get(p.origin_id)).push([p.dest_id,f.id]);(dadj.get(p.dest_id)||dadj.set(p.dest_id,[]).get(p.dest_id)).push([p.origin_id,f.id])}});
function reach(a,b,cut){if(!a||!b)return false;const seen=new Set([a]),q=[a];while(q.length){const x=q.pop();if(x===b)return true;(dadj.get(x)||[]).forEach(([y,cid])=>{if(!cut.has(cid)&&!seen.has(y)){seen.add(y);q.push(y)}})}return false}
let CLEANUP_STATS={removedCh:0,removedMh:0,removedTm:0,keptCh:0,keptMh:0,keptTm:0};
(function cleanupNetwork(){
  const keptCh=CH.filter(c=>c.clean),keptChIds=new Set(keptCh.map(c=>c.id)),keptNodes=new Set();
  keptCh.forEach(c=>{keptNodes.add(c.p.origin_id);keptNodes.add(c.p.dest_id)});
  CAB.forEach(rec=>rec.ends.forEach(n=>{if(n)keptNodes.add(n)}));
  const removedChF=CHF.filter(f=>!keptChIds.has(f.id));
  const removedMhF=[],removedTmF=[];
  CLEANUP_STATS={removedCh:removedChF.length,removedMh:0,removedTm:0,keptCh:keptChIds.size,keptMh:MH.length,keptTm:TM.length};
  removedChF.forEach(f=>byId.delete(f.id));
  const prune=(arr,pred)=>{for(let i=arr.length-1;i>=0;i--)if(pred(arr[i]))arr.splice(i,1)};
  prune(CHF,f=>!keptChIds.has(f.id));prune(CH,c=>!keptChIds.has(c.id));
  chById.clear();CH.forEach(c=>chById.set(c.id,c));
  [...usage.keys()].forEach(id=>{if(!keptChIds.has(id))usage.delete(id)});
  pairCh.clear();CH.forEach(c=>{const k=pairKey(c.p.origin_id,c.p.dest_id);(pairCh.get(k)||pairCh.set(k,[]).get(k)).push(c.id)});
  dadj.clear();CHF.forEach(f=>{const p=f.properties;if(f.geometry&&p.origin_id&&p.dest_id&&!p.suspect){(dadj.get(p.origin_id)||dadj.set(p.origin_id,[]).get(p.origin_id)).push([p.dest_id,f.id]);(dadj.get(p.dest_id)||dadj.set(p.dest_id,[]).get(p.dest_id)).push([p.origin_id,f.id])}});
})();
const conns=id=>CHF.filter(f=>f.properties.origin_id===id||f.properties.dest_id===id);

/* ---------- deterministic site attributes ---------- */
const stc=id=>{const v=hsh(id)%100;return v<90?0:v<97?1:2},STN=['فعال','هشدار','در دست تعمیر'],STC=['#2fd6a1','#ffb02e','#ff5d6c'];
const simS=id=>`<span class="status-dot ${['ok','wn','bd'][stc(id)]}"></span>${STN[stc(id)]}`;
const simD=id=>(2008+hsh(id+'d')%15)+'/'+(1+hsh(id+'m')%12);
const simU=id=>['واحد مخابرات','واحد برق','واحد فناوری اطلاعات'][hsh(id+'u')%3];
const gE=(E,N)=>1700-(N-3570000)*6e-4+4*Math.sin(E/900)+3*Math.cos(N/1100);

/* ---------- state ---------- */
let mode='split';
const S={sel:null,selCable:null,failed:new Set(),conf:new Set(),cby:'real',basemap:'osm',draw:false,route:[],isoT:new Set(),directTerm:new Set(),affectedTerm:new Set(),failedCab:new Set(),altPath:new Set(),show:new Set(),showCab:null,hb:new Map(),bufHi:new Map(),bufNear:[],bufEntity:null,bufRadius:25,bufMode:null,eqFilter:new Set(),activeTool:'search',impact:null,cutAsset:null,cityCut:null,cityAlt:new Set(),trace:{node:null,cables:new Set(),nodes:new Set(),up:[],down:[],extra:[]}};try{const b=localStorage.getItem('foolad-basemap');if(['osm','gsat','ghyb','gter'].includes(b))S.basemap=b}catch(_){}
let savedEquipEdits={};try{savedEquipEdits=JSON.parse(localStorage.getItem('foolad-equipment-edits')||'{}')||{}}catch(_){savedEquipEdits={}}
let editSession=null,editDirty=false,editMode='translate',editUndoStack=[],editRedoStack=[],editSyncRaf=0,unsavedEquipIds=new Set();
const PAL={'بتنی':'#4aa3ff','زیرزمینی':'#ffb347','سینی هوایی':'#b784ff'},LC={};let lci=0;
const ramp=(v,a,b)=>{const t=clamp((v-a)/(b-a),0,1);return`hsl(${200-200*t} 82% 58%)`};
function baseCol(c,d3){switch(S.cby){case'real':return d3?'#9aa3ab':(PAL[c.p.channel_type]||'#7d8aa0');case'type':return PAL[c.p.channel_type]||'#7d8aa0';case'layout':{const k=c.p.layout||'—';return LC[k]||(LC[k]=`hsl(${(lci++*47)%360} 66% 60%)`)}case'status':return STC[stc(c.id)];case'depth':return c.depthKnown?ramp(c.depth,.5,3):'#6b7787';default:return c.p.n_ducts?ramp(c.p.n_ducts,1,12):'#6b7787'}}
const colCh=c=>S.failed.has(c.id)?'#ff3b4b':S.conf.has(c.id)?'#ff8c1a':S.sel===c.id?'#ffe600':S.show.has(c.id)?'#22d3ee':baseCol(c,true);
const cableColor=rec=>{if(!rec)return '#7d8aa0';if(S.failedCab.has(rec.i))return '#ff3b4b';if(S.selCable===rec.i)return '#ffe600';if(S.altPath&&S.altPath.has(rec.i))return '#2f8cff';if(S.trace.cables.has(rec.i))return '#22d3ee';if(S.showCab===rec.i)return '#22d3ee';return KC[rec.kind]||'#7d8aa0'};

/* ---------- 2D map ---------- */
const bnd=(()=>{const xs=MH.filter(f=>f.geometry).map(f=>f.geometry.coordinates),q=(a,p)=>a.slice().sort((x,y)=>x-y)[Math.floor(p*(a.length-1))];return[[q(xs.map(c=>c[0]),.03),q(xs.map(c=>c[1]),.03)],[q(xs.map(c=>c[0]),.97),q(xs.map(c=>c[1]),.97)]]})();
const OSM_SAMPLE_URL='https://tile.openstreetmap.org/15/21063/13276.png';
/* The supplied address is a single z15 tile; the OSM raster source is derived from the exact same host/path with {z}/{x}/{y} placeholders. */
const OSM_TILE_URL=OSM_SAMPLE_URL.replace(/\/\d+\/\d+\/\d+\.png$/,'/{z}/{x}/{y}.png');
const OSM_SAMPLE_BOUNDS=[[51.405029296875,32.28713263261637],[51.416015625,32.28713263261637],[51.416015625,32.27784451498271],[51.405029296875,32.27784451498271]];
const GOOGLE_TILES={gsat:'https://mt0.google.com/vt/lyrs=s&hl=en&x={x}&y={y}&z={z}',ghyb:'https://mt0.google.com/vt/lyrs=y&hl=en&x={x}&y={y}&z={z}',gter:'https://mt0.google.com/vt/lyrs=t&hl=en&x={x}&y={y}&z={z}'};
const BASEMAPS=['osm','gsat','ghyb','gter'];
console.info('[OSM] sample tile:',OSM_SAMPLE_URL,'template:',OSM_TILE_URL);try{fetch(OSM_SAMPLE_URL,{method:'HEAD',cache:'no-store'}).then(r=>{if(!r.ok)console.warn('[OSM] sample tile HTTP',r.status)}).catch(()=>{})}catch(_){}
const map=new maplibregl.Map({container:'map2d',bounds:bnd,fitBoundsOptions:{padding:30},style:{version:8,glyphs:'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',sources:{osm:{type:'raster',tiles:[OSM_TILE_URL],tileSize:256,minzoom:0,maxzoom:19,attribution:'© OpenStreetMap contributors'},osmSample:{type:'image',url:OSM_SAMPLE_URL,coordinates:OSM_SAMPLE_BOUNDS},gsat:{type:'raster',tiles:[GOOGLE_TILES.gsat],tileSize:256,minzoom:0,maxzoom:21,attribution:'Google'},ghyb:{type:'raster',tiles:[GOOGLE_TILES.ghyb],tileSize:256,minzoom:0,maxzoom:21,attribution:'Google'},gter:{type:'raster',tiles:[GOOGLE_TILES.gter],tileSize:256,minzoom:0,maxzoom:21,attribution:'Google'}},layers:[{id:'bg',type:'background',paint:{'background-color':'#0a1320'}},{id:'osm-sample',type:'raster',source:'osmSample',layout:{visibility:'none'},paint:{'raster-opacity':1}},{id:'osm',type:'raster',source:'osm',paint:{'raster-saturation':-.55,'raster-brightness-max':.72,'raster-contrast':.05,'raster-opacity':.92}},{id:'gsat',type:'raster',source:'gsat',layout:{visibility:'none'},paint:{'raster-opacity':1}},{id:'ghyb',type:'raster',source:'ghyb',layout:{visibility:'none'},paint:{'raster-opacity':1}},{id:'gter',type:'raster',source:'gter',layout:{visibility:'none'},paint:{'raster-opacity':1}}]}});
map.addControl(new maplibregl.NavigationControl({showCompass:true,visualizePitch:true}),'top-left');map.addControl(new maplibregl.ScaleControl({unit:'metric'}));try{map.dragRotate.enable();map.touchZoomRotate.enableRotation()}catch(_){}
function eq2dColor(e){if(S.sel===e.id)return '#ffe600';if(e.conn&&S.isoT.has(e.conn))return '#ff3b4b';if(e.conn&&S.directTerm.has(e.conn))return '#ff8c1a';if(e.conn&&S.trace.nodes.has(e.conn))return '#22d3ee';return STC[e.status]}
function data2d(){
  const s=id=>map.getSource(id);if(!s('ch'))return;
  s('ch').setData(FC(CH.filter(c=>chVisible(c)).map(c=>({type:'Feature',geometry:c.f.geometry,properties:{id:c.id,c:baseCol(c,false),lod:hsh(c.id)%3}}))));
  s('mh').setData(FC(MH.filter(f=>f.geometry).map(f=>({type:'Feature',geometry:f.geometry,properties:{id:f.id,lod:hsh(f.id)%2}}))));
  s('tm').setData(FC(TM.filter(f=>f.geometry).map(f=>({type:'Feature',geometry:f.geometry,properties:{id:f.id,n:f.properties.name}}))));
  s('eq').setData(FC(EQUIP.filter(e=>eqVisible(e)).map(e=>{const f=byId.get(e.id);return{type:'Feature',geometry:f.geometry,properties:{id:e.id,n:e.name,t:e.type,c:eq2dColor(e)}}})));
  s('cab').setData(FC(CAB.filter(r=>r.feature).map(r=>({type:'Feature',geometry:r.feature.geometry,properties:{id:r.id,i:r.i,c:cableColor(r),lod:hsh(r.id)%3,off:($('twoRowCables')&&$('twoRowCables').checked)?((KINDRANK[r.kind]||0)%2?1.6:-1.6):0}}))));
  s('bld').setData(FC(BLD.filter(b=>byId.get(b.id)?.geometry).map(b=>({type:'Feature',geometry:byId.get(b.id).geometry,properties:{id:b.id}}))));
  hi2d();
}
function updateEquip2D(){const s=map.getSource('eq');if(!s)return;s.setData(FC(EQUIP.filter(e=>eqVisible(e)).map(e=>{const f=byId.get(e.id);return{type:'Feature',geometry:f.geometry,properties:{id:e.id,n:e.name,t:e.type,c:eq2dColor(e)}}})));hi2d()}
function hi2d(){const src=map.getSource('hi');if(!src)return;const g=[],add=(id,c)=>{const f=byId.get(id);if(f&&f.geometry)g.push({type:'Feature',geometry:f.geometry,properties:{c}})};
  S.failed.forEach(i=>add(i,'#ff3b4b'));S.conf.forEach(i=>add(i,'#ff8c1a'));S.isoT.forEach(i=>add(i,'#ff3b4b'));S.affectedTerm.forEach(i=>{if(!S.isoT.has(i))add(i,'#ff8c1a')});
  S.show.forEach(i=>add(i,'#22d3ee'));S.hb.forEach((c,i)=>add(i,c));S.bufHi.forEach((c,i)=>{if(i!==S.sel)add(i,c)});
  if(S.cityAlt)S.cityAlt.forEach(i=>add(i,'#2f8cff'));
  if(S.cityCut&&S.cityCut.lineId)add(S.cityCut.lineId,'#ff3b4b');
  if(S.sel&&!(S.cityCut&&S.cityCut.lineId===S.sel))add(S.sel,'#ffe600');
  S.failedCab.forEach(i=>{const r=CABI.get(i);if(r&&r.feature)g.push({type:'Feature',geometry:r.feature.geometry,properties:{c:'#ff3b4b'}})});
  S.altPath.forEach(i=>{const r=CABI.get(i);if(r&&r.feature)g.push({type:'Feature',geometry:r.feature.geometry,properties:{c:'#2f8cff'}})});
  S.trace.cables.forEach(i=>{if(!S.failedCab.has(i)){const r=CABI.get(i);if(r&&r.feature)g.push({type:'Feature',geometry:r.feature.geometry,properties:{c:'#22d3ee'}})}});S.trace.nodes.forEach(n=>{if(!S.isoT.has(n)&&!S.directTerm.has(n))add(n,'#22d3ee')});
  src.setData(FC(g))}
function renderMeasure2D(){const src=map.getSource('meas');if(!src)return;const pts=M.pts.concat(M.preview&&M.active?[M.preview]:[]);const g=[];if(pts.length>1)g.push({type:'Feature',geometry:{type:'LineString',coordinates:pts.map(p=>{const[E,N]=[p.x+E0,-p.z+N0];return inv(E,N)})},properties:{}});pts.forEach(p=>{const[E,N]=[p.x+E0,-p.z+N0];g.push({type:'Feature',geometry:{type:'Point',coordinates:inv(E,N)},properties:{}})});src.setData(FC(g))}
map.on('load',()=>{
  ['ch','mh','tm','eq','cab','buf','rt','meas','hi','bld'].forEach(s=>map.addSource(s,{type:'geojson',data:EM}));
  map.addLayer({id:'bld',type:'fill',source:'bld',paint:{'fill-color':'#4d6382','fill-opacity':.36,'fill-outline-color':'#8fa8c7'}});
  map.addLayer({id:'hif',type:'fill',source:'hi',filter:['==','$type','Polygon'],paint:{'fill-color':['get','c'],'fill-opacity':.58}});
  map.addLayer({id:'buf',type:'fill',source:'buf',paint:{'fill-color':['coalesce',['get','c'],'#22d3ee'],'fill-opacity':.13}});
  map.addLayer({id:'bufl',type:'line',source:'buf',paint:{'line-color':['coalesce',['get','c'],'#22d3ee'],'line-width':2,'line-opacity':.9,'line-dasharray':[3,2]}});
  map.addLayer({id:'ch',type:'line',source:'ch',layout:{'line-cap':'round'},paint:{'line-color':['get','c'],'line-opacity':['interpolate',['linear'],['zoom'],15,['case',['==',['get','lod'],0],.86,.08],18,.86],'line-width':['interpolate',['linear'],['zoom'],11,.8,14,1.8,17,4.5]}});
  map.addLayer({id:'cab',type:'line',source:'cab',layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':['get','c'],'line-offset':['get','off'],'line-opacity':['interpolate',['linear'],['zoom'],15,['case',['==',['get','lod'],0],.78,.08],18,.78],'line-width':['interpolate',['linear'],['zoom'],11,1,15,2.6,18,5]}});
  map.addLayer({id:'hil',type:'line',source:'hi',filter:['==','$type','LineString'],paint:{'line-color':['get','c'],'line-width':['interpolate',['linear'],['zoom'],11,3,17,7],'line-opacity':.95}});
  map.addLayer({id:'mh',type:'circle',source:'mh',minzoom:13.5,paint:{'circle-color':'#d5deea','circle-opacity':['interpolate',['linear'],['zoom'],15,['case',['==',['get','lod'],0],.9,.08],18,.9],'circle-radius':['interpolate',['linear'],['zoom'],14,1.5,18,5],'circle-stroke-width':.6,'circle-stroke-color':'#0a111b'}});
  map.addLayer({id:'tm',type:'circle',source:'tm',paint:{'circle-color':'#2fd6a1','circle-radius':['interpolate',['linear'],['zoom'],11,3.2,17,7],'circle-stroke-width':1.6,'circle-stroke-color':'#fff'}});
  map.addLayer({id:'tml',type:'symbol',source:'tm',minzoom:13.5,layout:{'text-field':['get','n'],'text-font':['Open Sans Regular','Arial Unicode MS Regular'],'text-size':9.5,'text-offset':[0,1],'text-anchor':'top'},paint:{'text-color':'#e6edf7','text-halo-color':'#0a111b','text-halo-width':1.5}});
  map.addLayer({id:'eq',type:'circle',source:'eq',filter:['!=','$type','Point'],paint:{'circle-color':['get','c'],'circle-radius':4}});
  map.addLayer({id:'eqp',type:'circle',source:'eq',paint:{'circle-color':['get','c'],'circle-radius':['interpolate',['linear'],['zoom'],11,2.8,17,6.5],'circle-stroke-width':1.2,'circle-stroke-color':'#071018','circle-opacity':.95}});
  map.addLayer({id:'rt',type:'line',source:'rt',paint:{'line-color':'#22d3ee','line-width':3,'line-dasharray':[2,1]}});
  map.addLayer({id:'rtp',type:'circle',source:'rt',filter:['==','$type','Point'],paint:{'circle-color':'#22d3ee','circle-radius':4}});
  map.addLayer({id:'measl',type:'line',source:'meas',paint:{'line-color':'#22d3ee','line-width':3,'line-dasharray':[2,1]}});
  map.addLayer({id:'measp',type:'circle',source:'meas',filter:['==','$type','Point'],paint:{'circle-color':'#ffe600','circle-radius':5,'circle-stroke-width':1.5,'circle-stroke-color':'#071018'}});
  map.addLayer({id:'hip',type:'circle',source:'hi',filter:['==','$type','Point'],paint:{'circle-color':['get','c'],'circle-radius':['interpolate',['linear'],['zoom'],11,6,17,12],'circle-opacity':.95,'circle-stroke-width':2,'circle-stroke-color':'#fff'}});
  data2d();push2dB();vis();applyTheme(document.documentElement.dataset.theme,true);
});
map.on('click',e=>{
  if(window.P2&&P2.mode)return;
  if(window.JAY&&JAY.state&&JAY.state.losPick)return;
  if(window.ISP&&ISP.onMapClick&&ISP.onMapClick(e))return;
  if(window.P3&&P3.onMapClick&&P3.onMapClick(e))return;
  if(M.active){if(isMeasureDoubleClick('map',e.point.x,e.point.y)){finishAndStopMeasure();return}if(M.mode==='object'){const b=[[e.point.x-7,e.point.y-7],[e.point.x+7,e.point.y+7]];for(const l of['eqp','tm','mh','ch','bld','cab']){if(!map.getLayer(l))continue;const h=map.queryRenderedFeatures(b,{layers:[l]});if(h.length){measureObjectById(h[0].properties.id);return}}toast('یک ساختمان، تجهیز یا سازه را انتخاب کنید.');return}const p=ll2loc(e.lngLat.lng,e.lngLat.lat);addMeasurePoint(new THREE.Vector3(p[0],groundYAt(p[0],p[1]),p[1]));return}
  if(S.draw){S.route.push([e.lngLat.lng,e.lngLat.lat]);drawRoute();return}
  if(S.activeTool==='cut'&&window.JAY&&JAY.pickCityCut&&JAY.pickCityCut(e))return;
  const b=[[e.point.x-7,e.point.y-7],[e.point.x+7,e.point.y+7]];
  const order=S.activeTool==='cut'?['cab','eqp','tm','mh','ch','bld']:['eqp','tm','cab','mh','ch','bld'];for(const l of order){if(!map.getLayer(l))continue;const h=map.queryRenderedFeatures(b,{layers:[l]});if(h.length){const p=h[0].properties,id=l==='cab'&&p.i!=null?'CAB:'+p.i:p.id;if(S.activeTool==='cut'&&l==='cab'&&p.i!=null){selectCableForFailure(+p.i,false)}else if(S.activeTool==='cut'&&l==='ch'){const ci=(usage.get(id)||[])[0];if(ci!=null)selectCableForFailure(ci,false);else{openTool('cut');toast('برای این کانال کابلی با مسیر ثبت‌شده یافت نشد.')}}else if(S.activeTool==='trace'){const n=traceNodeFor(id);if(n){traceNetwork(n);return}select(id)}else select(id);return}}
});
map.on('dblclick',e=>{if(M.active){e.preventDefault&&e.preventDefault();finishAndStopMeasure()}});
map.on('mousemove',e=>{if(window.P3&&P3.onMapMove)P3.onMapMove(e);const[a,n]=fwd(e.lngLat.lng,e.lngLat.lat);const g=+$('gz').value;$('status').textContent=`E ${a.toFixed(1)}  N ${n.toFixed(1)}  (UTM 39N) · ${g} m (فرضی)${M.active?' · حالت اندازه‌گیری':''}${window.ISP&&ISP.active?' · '+ISP.statusText():''}`;
  if(M.active&&!M.finished){const p=ll2loc(e.lngLat.lng,e.lngLat.lat),v=new THREE.Vector3(p[0],groundYAt(p[0],p[1]),p[1]),now=performance.now();if(now-M.last>45&&(!M.preview||M.preview.distanceTo(v)>.5)){M.last=now;M.preview=v;renderMeasure()}}});


/* ---------- 3D scene ---------- */
const V=$('view3d'),scene=new THREE.Scene(),cam=new THREE.PerspectiveCamera(50,1,1,300000),ren=new THREE.WebGLRenderer({antialias:true,powerPreference:'high-performance'});
ren.outputEncoding=THREE.sRGBEncoding;ren.toneMapping=THREE.ACESFilmicToneMapping;ren.toneMappingExposure=1.02;ren.localClippingEnabled=true;ren.setPixelRatio(Math.min(devicePixelRatio,2));ren.shadowMap.enabled=true;ren.shadowMap.type=THREE.PCFSoftShadowMap;V.appendChild(ren.domElement);
/* keep the map and the 3D renderer in step when panels change the grid width */
try{let _rsz=0;const _ro=new ResizeObserver(()=>{if(_rsz)return;_rsz=requestAnimationFrame(()=>{_rsz=0;try{map.resize();const w=V.clientWidth,h=V.clientHeight;if(w&&h){ren.setSize(w,h);cam.aspect=w/h;cam.updateProjectionMatrix()}if(typeof SY!=='undefined')SY.applyAll()}catch(_){}})});_ro.observe($('views'))}catch(_){}
scene.background=new THREE.Color(0x0a1422);scene.fog=new THREE.Fog(0x0a1422,11000,65000);
const hemi=new THREE.HemisphereLight(0xcfe3ff,0x433b32,1.05);scene.add(hemi);
const dl=new THREE.DirectionalLight(0xfff1da,1.6);dl.position.set(-3600,6200,3000);dl.castShadow=true;dl.shadow.mapSize.set(2048,2048);dl.shadow.camera.near=50;dl.shadow.camera.far=18000;const sc=5200;dl.shadow.camera.left=-sc;dl.shadow.camera.right=sc;dl.shadow.camera.top=sc;dl.shadow.camera.bottom=-sc;dl.shadow.camera.updateProjectionMatrix();dl.shadow.bias=-.00022;scene.add(dl);scene.add(dl.target);
const fill=new THREE.DirectionalLight(0x7fb4ff,.35);fill.position.set(.7,.38,-.5);scene.add(fill);
const ctl=new THREE.OrbitControls(cam,ren.domElement);ctl.enableDamping=true;ctl.dampingFactor=.075;ctl.maxPolarAngle=Math.PI*.492;ctl.minDistance=12;ctl.maxDistance=42000;ctl.screenSpacePanning=false;
let transform=null;try{if(THREE.TransformControls){transform=new THREE.TransformControls(cam,ren.domElement);transform.size=.85;transform.setSpace('world');transform.visible=false;scene.add(transform);transform.addEventListener('dragging-changed',e=>{ctl.enabled=!e.value});transform.addEventListener('objectChange',()=>{if(editSession)scheduleEditPreview();if(window.P3&&P3.onTransform)P3.onTransform()});transform.addEventListener('mouseUp',()=>{if(editSession)scheduleEditPreview(true);if(window.P3&&P3.onTransformCommit)P3.onTransformCommit()})}}catch(e){console.warn('TransformControls unavailable',e)}
const world=new THREE.Group();scene.add(world);
let DEPTH_SCALE=5;
const gnd=new THREE.Mesh(new THREE.PlaneGeometry(90000,90000),new THREE.MeshStandardMaterial({color:0x263126,roughness:.98,metalness:0,transparent:true,opacity:.45,side:THREE.DoubleSide,depthWrite:false}));gnd.rotation.x=-Math.PI/2;gnd.receiveShadow=true;gnd.userData.keep=true;world.add(gnd);
const grid=new THREE.GridHelper(90000,180,0x33465e,0x1b2a3d);grid.material.transparent=true;grid.material.opacity=.32;world.add(grid);
const clip=new THREE.Plane(new THREE.Vector3(-1,0,0),0),mats=[];const dropMats=ms=>{(ms||[]).forEach(m=>{const i=mats.indexOf(m);if(i>=0)mats.splice(i,1);try{m.dispose()}catch(_){}})};
const mk=(c,o={})=>{const m=new THREE.MeshStandardMaterial(Object.assign({color:c,roughness:.82,metalness:.12},o));mats.push(m);return m};
const G={ug:new THREE.Group(),ch:new THREE.Group(),term:new THREE.Group(),bld:new THREE.Group(),eq:new THREE.Group(),cab:new THREE.Group(),road:new THREE.Group(),tree:new THREE.Group(),meas:new THREE.Group(),buf:new THREE.Group(),cut:new THREE.Group(),imp:new THREE.Group(),lib:new THREE.Group(),plcab:new THREE.Group()};Object.values(G).forEach(g=>world.add(g));
const mCursor=new THREE.Mesh(new THREE.SphereGeometry(1.0,14,14),new THREE.MeshBasicMaterial({color:0xffe600,transparent:true,opacity:.92,depthTest:false}));mCursor.visible=false;mCursor.renderOrder=1001;mCursor.userData.keep=true;world.add(mCursor);
function setMeasureCursor(p){if(!mCursor)return;if(p&&M.active){mCursor.position.copy(p);mCursor.visible=true}else mCursor.visible=false}
G.ch.visible=G.ug.visible=true;

/* manholes / channels / terminals */
const nD=CH.reduce((s,c)=>s+c.xs.ducts.length,0),cyl=(n)=>new THREE.CylinderGeometry(1,1,1,n);
const shaft=new THREE.InstancedMesh(cyl(18),mk(0xb8bec4,{transparent:true,opacity:.55,depthWrite:false}),MH.length),lid=new THREE.InstancedMesh(cyl(24),mk(0x30353a,{metalness:.5,roughness:.45}),MH.length);
const dg=cyl(10);dg.rotateZ(Math.PI/2);const duct=new THREE.InstancedMesh(dg,mk(0xffffff),nD);
const bodyI=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),mk(0xd5dae0),TM.length),roofI=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),mk(0x4a525c),TM.length);
G.ug.add(shaft,lid,duct);G.term.add(bodyI,roofI);
shaft.castShadow=lid.castShadow=duct.castShadow=bodyI.castShadow=roofI.castShadow=false;
const mhIds=[],tmIds=[],ductCh=[],ductIx=[],dummy=new THREE.Object3D(),col=new THREE.Color();
const mhDepth=new Map();
CH.forEach(c=>{const m=new THREE.Mesh(new THREE.BoxGeometry(1,1,1),mk(0x9aa3ab,{transparent:true,opacity:.5,depthWrite:false}));m.userData.id=c.id;c.mesh=m;G.ch.add(m)});
function place3d(){const k=+$('sym').value;DEPTH_SCALE=+$('vex').value;let n=0;
  MH.forEach(f=>{const p=loc(f.properties);if(!p)return;mhIds[n]=f.id;const dep=mhDepth.get(f.id)||1.15;dummy.rotation.set(0,0,0);dummy.position.set(p[0],-dep*DEPTH_SCALE/2,-p[1]);dummy.scale.set(.55*Math.max(1,k*.65),dep*DEPTH_SCALE,.55*Math.max(1,k*.65));dummy.updateMatrix();shaft.setMatrixAt(n,dummy.matrix);
    dummy.position.set(p[0],.04,-p[1]);dummy.scale.set(.72*Math.max(1,k*.7),.1*Math.max(1,k/5),.72*Math.max(1,k*.7));dummy.updateMatrix();lid.setMatrixAt(n++,dummy.matrix)});shaft.count=lid.count=n;shaft.instanceMatrix.needsUpdate=lid.instanceMatrix.needsUpdate=true;
  let t=0;TM.forEach(f=>{const p=loc(f.properties);if(!p)return;tmIds[t]=f.id;const tb=TB.get(f.id),w=tb?.001:3.4,h=tb?.001:2.2,y=tb?.001:h/2;dummy.rotation.set(0,0,0);dummy.position.set(p[0],y,-p[1]);dummy.scale.set(w,h,w);dummy.updateMatrix();bodyI.setMatrixAt(t,dummy.matrix);dummy.scale.set(tb?.001:w*1.12,tb?.001:.16,w*1.12);dummy.position.y=tb?.001:h+.08;dummy.updateMatrix();roofI.setMatrixAt(t++,dummy.matrix)});bodyI.count=roofI.count=t;bodyI.instanceMatrix.needsUpdate=roofI.instanceMatrix.needsUpdate=true;
  let d=0;CH.forEach(c=>{const m=c.mesh,vis=chVisible(c);m.visible=vis;if(!vis)return;const dx=c.pb[0]-c.pa[0],dz=-(c.pb[1]-c.pa[1]),th=Math.atan2(-dz,dx),cx=(c.pa[0]+c.pb[0])/2,cz=-(c.pa[1]+c.pb[1])/2,L=Math.max(c.len,.1),yd=-c.depth*DEPTH_SCALE;
    m.position.set(cx,yd,cz);m.rotation.set(0,th,0);m.scale.set(L,c.xs.h*k,c.xs.w*k);
    c.xs.ducts.forEach((u,ui)=>{const zz=u.u*k;dummy.position.set(cx+zz*Math.sin(th),yd+(c.xs.h/2-u.v-.125)*k,cz+zz*Math.cos(th));dummy.rotation.set(0,th,0);dummy.scale.set(L,u.d/2*k,u.d/2*k);dummy.updateMatrix();duct.setMatrixAt(d,dummy.matrix);col.set(u.d>.12?0xe8742a:0x3fa7d6);duct.setColorAt(d,col);ductIx[d]=ui;ductCh[d++]=c.id})});duct.count=d;duct.instanceMatrix.needsUpdate=true;if(duct.instanceColor)duct.instanceColor.needsUpdate=true;
  G.ug.visible=$('lMh').checked||$('lCh').checked;G.ch.visible=$('lCh').checked;
}
function paintDucts(){if(!duct.instanceColor)return;const cab=S.showCab;for(let d=0;d<duct.count;d++){const id=ductCh[d],ds=chById.get(id)?.xs.ducts;if(!ds)continue;let hex=null;if(cab!=null&&S.show.has(id)){const pos=(usage.get(id)||[]).indexOf(cab);if(pos>=0&&ductIx[d]===pos%ds.length)hex='#22d3ee'}if(S.failed.has(id))hex='#ff3b4b';col.set(hex||(ds[ductIx[d]].d>.12?'#e8742a':'#3fa7d6'));duct.setColorAt(d,col)}duct.instanceColor.needsUpdate=true}
function applyClip(){const on=$('sec').checked;clip.normal.set($('sax').value==='x'?-1:0,0,$('sax').value==='z'?-1:0);clip.constant=+$('sp').value;mats.forEach(m=>{m.clippingPlanes=on?[clip]:[];m.needsUpdate=true})}

/* ---------- roads & trees ---------- */
let roadMesh=null;
function buildRoads(){if(roadMesh){G.road.remove(roadMesh);roadMesh.geometry.dispose();if(roadMesh.material)dropMats([roadMesh.material]);roadMesh=null}
  const P=[],N=[];const addQuad=(a,b,w)=>{const dx=b[0]-a[0],dz=b[1]-a[1],L=Math.hypot(dx,dz)||1,nx=-dz/L*w/2,nz=dx/L*w/2;const ax=a[0]+nx,az=a[1]+nz,bx=b[0]+nx,bz=b[1]+nz,cx=b[0]-nx,cz=b[1]-nz,ex=a[0]-nx,ez=a[1]-nz;const y=.035;const tri=(p1,p2,p3)=>{P.push(p1[0],y,p1[1],p2[0],y,p2[1],p3[0],y,p3[1]);for(let i=0;i<3;i++)N.push(0,1,0)};tri([ax,az],[bx,bz],[cx,cz]);tri([ax,az],[cx,cz],[ex,ez])};
  CH.forEach(c=>{if(c.hidden||c.len<6)return;addQuad([c.pa[0],-c.pa[1]],[c.pb[0],-c.pb[1]],c.len>250?5.5:3.4)});
  if(!P.length)return;const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(P,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(N,3));const rm=new THREE.MeshStandardMaterial({color:document.documentElement.dataset.theme==='light'?0xc9b7a0:0x2d3540,roughness:1,metalness:0,polygonOffset:true,polygonOffsetFactor:-2});mats.push(rm);roadMesh=new THREE.Mesh(g,rm);roadMesh.receiveShadow=true;G.road.add(roadMesh)}
let treeMeshes=[];
function buildTrees(){treeMeshes.forEach(m=>{G.tree.remove(m);m.geometry.dispose();if(m.material)dropMats([m.material])});treeMeshes=[];const spots=[];CH.filter(c=>!c.hidden&&c.len>40).forEach((c,i)=>{if(i%7)return;const t=(hsh(c.id)%60)/60+.2;const x=c.pa[0]+(c.pb[0]-c.pa[0])*t,z=-(c.pa[1]+(c.pb[1]-c.pa[1])*t);const dx=c.pb[0]-c.pa[0],dz=-(c.pb[1]-c.pa[1]),L=Math.hypot(dx,dz)||1,s=(hsh(c.id+'s')%2?1:-1)*7;spots.push([x+(-dz/L)*s,z+(dx/L)*s])});
  const valid=spots.filter(p=>!BLD.some(b=>pip([p[0],-p[1]],b.pts)));if(!valid.length)return;const n=Math.min(valid.length,120);
  const tm=new THREE.MeshStandardMaterial({color:0x5a4634,roughness:1}),lm=new THREE.MeshStandardMaterial({color:document.documentElement.dataset.theme==='light'?0x4b7d45:0x2f6b3d,roughness:.95});mats.push(tm,lm);const trunk=new THREE.InstancedMesh(new THREE.CylinderGeometry(.18,.24,3.2,6),tm,n);const leaf=new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1.8,0),lm,n);trunk.castShadow=leaf.castShadow=true;
  for(let i=0;i<n;i++){const p=valid[i],h=(hsh(p[0]+''+p[1])%9)/9;dummy.rotation.set(0,0,0);dummy.position.set(p[0],1.6,p[1]);dummy.scale.set(1,1+h*.35,1);dummy.updateMatrix();trunk.setMatrixAt(i,dummy.matrix);dummy.position.set(p[0],3.4+h*1.2,p[1]);dummy.scale.set(.85+h*.3,1+h*.25,.85+h*.3);dummy.updateMatrix();leaf.setMatrixAt(i,dummy.matrix)}
  trunk.instanceMatrix.needsUpdate=leaf.instanceMatrix.needsUpdate=true;G.tree.add(trunk,leaf);treeMeshes=[trunk,leaf]}

/* ---------- clipping + point helpers ---------- */
const ray=new THREE.Raycaster(),mv=new THREE.Vector2();ray.params.Line.threshold=3.5;
const groundPlane=new THREE.Plane(new THREE.Vector3(0,1,0),0);
function pointerRay(e){const r=ren.domElement.getBoundingClientRect();mv.set((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1);ray.setFromCamera(mv,cam);return ray}
function groundYAt(x,z){return 0}
function groundPoint(e){pointerRay(e);const t=new THREE.Vector3();return ray.ray.intersectPlane(groundPlane,t)?t:null}
function pickAt(e,includeGround=true,skipCables=false){pointerRay(e);ray.params.Line.threshold=M.active?1.5:5;const targets=[G.eq,G.term,G.ug,G.ch];if(!skipCables)targets.push(G.cab);if(blMesh&&blMesh.visible&&!(window.ISP&&ISP.active))targets.push(G.bld);if(window.JAY&&JAY.pick3DTargets)targets.push(...JAY.pick3DTargets());if(window.P3&&P3.pickTargets)targets.push(...P3.pickTargets());const vis=o=>{let p=o;while(p){if(p.visible===false)return false;p=p.parent}return true};const hits=ray.intersectObjects(targets,true).filter(h=>vis(h.object));if(hits.length)return hits[0];if(includeGround)return groundPoint(e);return null}
function pickPoint(e){const h=pickAt(e,true,M.mode==='object'||!M.allowCable);if(!h)return null;if(h.isVector3)return h;const p=(h.point||h).clone(),o=h.object;if(o&&(o.parent===G.ug||o.parent===G.ch||o.userData.underground))p.y/=DEPTH_SCALE;return p}

/* ---------- buildings ---------- */
const TB=new Map(),BLD=[];let blMesh=null,blR=[],oldB=[],bMat=null;
const pip=(p,r)=>{let c=false;for(let i=0,j=r.length-1;i<r.length;j=i++){if((r[i][1]>p[1])!==(r[j][1]>p[1])&&p[0]<(r[j][0]-r[i][0])*(p[1]-r[i][1])/(r[j][1]-r[i][1])+r[i][0])c=!c}return c};
const edgeD=(p,r)=>{let d=1e9;for(let i=1;i<r.length;i++)d=Math.min(d,psd(p,r[i-1],r[i]));return d};
const hit=(a,b,r)=>{for(let i=1;i<r.length;i++)if(crs(a,b,r[i-1],r[i]))return true;return false};
const bn=id=>{const f=byId.get(id);return f?f.properties.name:id};
const tbName=id=>{const t=TB.get(id);return t?`${bn(t.b)} (${t.d<1?'داخل ساختمان':'حدود '+nf(t.d,0)+' m'}؛ استنباطی)`:null};
const BT={industrial:'صنعتی',warehouse:'انبار',office:'اداری',commercial:'تجاری',residential:'مسکونی',utility:'تأسیساتی',telecom:'مخابراتی',yes:'مسکونی',apartments:'مسکونی',house:'مسکونی',retail:'تجاری',school:'اداری',hospital:'اداری',mosque:'اداری'};const btype=b=>BT[String(b.type||'').toLowerCase()]||b.type;
function bcat(type){const t=String(type||'').toLowerCase();if(/industrial|factory|warehouse|manufactur/.test(t))return'industrial';if(/office|public|government/.test(t))return'office';if(/commercial|retail|shop|mall/.test(t))return'commercial';if(/residential|apartment|house|yes/.test(t))return'residential';if(/telecom|utility|service/.test(t))return'telecom';return'other'}
function bcol(b){if(b.col)return b.col;const j=Math.abs(Math.sin(b.pts[0][0]*12.9+b.pts[0][1]*78.2));const base={industrial:'#9aa9ba',office:'#8fa9c8',commercial:'#c8ad8d',residential:'#c2b7a6',telecom:'#b8c6d6',other:'#b8b1a5'}[b.cat]||'#b8b1a5';return b.col=new THREE.Color(base).offsetHSL((j-.5)*.025,0,j*.10-.05).getStyle()}
function buildMesh(){if(blMesh){G.bld.remove(blMesh);blMesh.geometry.dispose();if(bMat)dropMats([bMat]);blMesh=null}blR=[];const P=[],N=[],C=[];let tri=0;const bcolCache=new Map();
  const pushGeo=(g,b,c)=>{const p=g.attributes.position.array,n=g.attributes.normal.array,c0=new THREE.Color(c);for(let i=0;i<p.length;i+=3){P.push(p[i],p[i+1],p[i+2]);N.push(n[i],n[i+1],n[i+2]);C.push(c0.r,c0.g,c0.b)}g.dispose()};
  BLD.forEach(b=>{if(!b.pts||b.pts.length<4)return;const shapePts=b.pts.slice(0,-1);if(shapePts.length<3)return;
    try{const shape=new THREE.Shape(shapePts.map(p=>new THREE.Vector2(p[0],p[1])));const g=new THREE.ExtrudeGeometry(shape,{depth:b.h,bevelEnabled:false,steps:1});g.rotateX(-Math.PI/2);const nt=g.attributes.position.count/3;pushGeo(g,b,bcol(b));b.col=null;let added=nt;
      const det=(b.src!=='OSM'||b.a>1200)&&BLD.length<900;if(det){const h1=hsh(b.id),cx=b.cen[0],cz=-b.cen[1]/* 3D z = -northing; keep in sync with ll2loc */,span=Math.min(Math.sqrt(b.a)*.28,14);const cnt=1+(h1%3);for(let i=0;i<cnt;i++){const ox=((h1>>(i*3))%17/17-.5)*span*1.1,oz=((h1>>(i*3+2))%13/13-.5)*span*.9;const w=2.2+((h1>>(i*2))%28)/10,d=2+((h1>>(i*2+1))%24)/10,hgt=1.2+((h1>>(i+4))%18)/10;const col=/office|commercial/.test(b.cat)?'#7e8b9b':/industrial/.test(b.cat)?'#aeb9c5':'#b9b2a7';try{const bg=new THREE.BoxGeometry(w,hgt,d);bg.translate(cx+ox,b.h+hgt/2,cz+oz);const bnt=bg.attributes.position.count/3;pushGeo(bg,b,col);added+=bnt}catch(_){}}}
      blR.push([tri,tri+added,b]);tri+=added;
    }catch(e){}});
  if(!P.length)return;const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(P,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(N,3));g.setAttribute('color',new THREE.Float32BufferAttribute(C,3));
  bMat=new THREE.MeshStandardMaterial({vertexColors:true,transparent:true,opacity:+.92,roughness:.86,metalness:.06,side:THREE.DoubleSide});mats.push(bMat);
  bMat.onBeforeCompile=sh=>{
    sh.vertexShader='varying vec3 vWPos; varying vec3 vWNormal;\n'+sh.vertexShader;
    sh.vertexShader=sh.vertexShader.replace('#include <worldpos_vertex>','#include <worldpos_vertex>\n vWPos=(modelMatrix*vec4(transformed,1.0)).xyz; vWNormal=normalize(mat3(modelMatrix)*objectNormal);');
    sh.fragmentShader='varying vec3 vWPos; varying vec3 vWNormal;\nfloat h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}\n'+sh.fragmentShader;
    sh.fragmentShader=sh.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
      if(abs(vWNormal.y)<0.62){
        float u=(vWPos.x+vWPos.z)*0.34; float v=vWPos.y*0.32;
        vec2 cell=floor(vec2(u,v)); vec2 f=fract(vec2(u,v));
        float win=step(0.17,f.x)*step(f.x,0.83)*step(0.31,f.y)*step(f.y,0.83);
        float lit=step(0.68,h21(cell));
        vec3 glass=mix(vec3(0.055,0.10,0.15),vec3(0.95,0.70,0.32),lit*0.72);
        diffuseColor.rgb=mix(diffuseColor.rgb,glass,win*0.56);
        float frame=win*step(0.80,max(f.x,1.0-f.x))*0.5;
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.26,0.30,0.35),frame*0.25);
      }`);
  };
  bMat.needsUpdate=true;
  blMesh=new THREE.Mesh(g,bMat);blMesh.visible=$('lBl').checked;blMesh.castShadow=true;blMesh.receiveShadow=true;G.bld.add(blMesh);paintBld();$('bop').value=Math.min(1,Math.max(.08,+(bMat.opacity||.92)))}
function paintBld(){if(!blMesh)return;const c=blMesh.geometry.attributes.color,a=c.array,tc=new THREE.Color();blR.forEach(([s0,e0,b])=>{tc.set(S.sel===b.id?'#ffe600':S.isoT.has(b.id)?'#ff3b4b':S.hb.get(b.id)||S.bufHi.get(b.id)||(b.terms.length?'#4fd9a3':bcol(b)));for(let i=s0*9;i<e0*9;i+=3){a[i]=tc.r;a[i+1]=tc.g;a[i+2]=tc.b}});c.needsUpdate=true}
function push2dB(){const s=map.getSource('bld');if(s)s.setData(FC(BLD.filter(b=>byId.get(b.id)?.geometry).map(b=>({type:'Feature',geometry:byId.get(b.id).geometry,properties:{id:b.id}}))))}
function analyse(){TB.clear();BLD.forEach(b=>{b.terms=[];b.under=[]});CH.forEach(c=>c.bld=[]);
  MH.forEach(f=>{const ds=conns(f.id).map(x=>chById.get(x.id)).filter(Boolean).map(x=>x.depth);mhDepth.set(f.id,ds.length?Math.max(...ds)+.55:1.15)});
  TM.forEach(f=>{const p=loc(f.properties);if(!p)return;let best=null;BLD.forEach(b=>{if(p[0]<b.bb[0]-40||p[0]>b.bb[2]+40||p[1]<b.bb[1]-40||p[1]>b.bb[3]+40)return;const d=pip(p,b.pts)?0:edgeD(p,b.pts);if(d<=40&&(!best||d<best.d))best={b:b.id,d,o:b}});if(best){TB.set(f.id,{b:best.b,d:best.d});best.o.terms.push(f.id)}});
  CH.forEach(c=>{if(c.hidden)return;const x0=Math.min(c.pa[0],c.pb[0]),x1=Math.max(c.pa[0],c.pb[0]),y0=Math.min(c.pa[1],c.pb[1]),y1=Math.max(c.pa[1],c.pb[1]);BLD.forEach(b=>{if(x1<b.bb[0]||x0>b.bb[2]||y1<b.bb[1]||y0>b.bb[3])return;if(pip(c.pa,b.pts)||pip(c.pb,b.pts)||hit(c.pa,c.pb,b.pts)){b.under.push(c.id);c.bld.push(b.id)}})})}
function setBuildings(list,src){oldB.forEach(i=>byId.delete(i));oldB=[];BLD.length=0;
  list.slice(0,9000).forEach(o=>{if(!o.ring||o.ring.length<4)return;const pts=o.ring.map(c=>{const[e,n]=fwd(c[0],c[1]);return[e-E0,n-N0]});let a=0,cx=0,cy=0;for(let i=1;i<pts.length;i++)a+=pts[i-1][0]*pts[i][1]-pts[i][0]*pts[i-1][1];a=Math.abs(a)/2;if(a<12)return;pts.forEach(p=>{cx+=p[0];cy+=p[1]});
    const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]),h=o.h||(a>3000?22:a>800?14:a>200?9:5),id='BL:'+o.id,b={id,name:o.name||(src==='OSM'?'ساختمان OSM '+o.id:o.id),type:o.type||'—',cat:bcat(o.type),h,hs:o.h?src:'assumed',src,pts,a,cen:[cx/pts.length,cy/pts.length],bb:[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)],under:[],terms:[],col:null};
    BLD.push(b);oldB.push(id);byId.set(id,{id,type:'Feature',properties:{kind:'building',asset_id:id,name:b.name,src,type:b.type,h:b.h,cat:b.cat},geometry:{type:'Polygon',coordinates:[o.ring]}})});
  analyse();buildMesh();push2dB();place3d();setUn();generateEquipment();placeEquipment();placeCables();buildRoads();buildTrees();applyClip();repaintAll();
  const nu=BLD.filter(b=>b.under.length);$('cBl').textContent=BLD.length;
  $('bldres').innerHTML=`<div class="out">${nf(BLD.length,0)} ساختمان · ${nf(TB.size,0)} از ${nf(TM.filter(f=>f.geometry).length,0)} ترمینال به ساختمان نسبت داده شد · ${nf(nu.length,0)} ساختمان کانال زیرشان دارد</div>`+nu.sort((a,b)=>b.under.length-a.under.length).slice(0,30).map(b=>`<div data-id="${b.id}">${b.name} — ${nf(b.under.length,0)} کانال</div>`).join('');
  $('bldres').querySelectorAll('[data-id]').forEach(d=>d.onclick=()=>select(d.dataset.id));renderEqPanel()}
function setUn(){S.hb=new Map($('lUn').checked?BLD.filter(b=>b.under.length).map(b=>[b.id,'#ff9a3c']):[])}
async function loadOSM(){const st=$('bst');st.textContent='در حال دریافت از OpenStreetMap…';try{const xs=MH.filter(f=>f.geometry).map(f=>f.geometry.coordinates),q=(a,p)=>a.slice().sort((x,y)=>x-y)[Math.floor(p*(a.length-1))],w=q(xs.map(c=>c[0]),.01)-.006,e=q(xs.map(c=>c[0]),.99)+.006,s0=q(xs.map(c=>c[1]),.01)-.006,n=q(xs.map(c=>c[1]),.99)+.006;
  const r=await fetch('https://overpass-api.de/api/interpreter',{method:'POST',body:'data='+encodeURIComponent(`[out:json][timeout:90];way["building"](${s0},${w},${n},${e});out geom tags;`)});if(!r.ok)throw new Error('HTTP '+r.status);
  const j=await r.json(),list=j.elements.filter(x=>x.geometry&&x.geometry.length>3).map(x=>{const t=x.tags||{};return{id:x.id,name:t.name||t['name:en']||null,type:t.building,h:parseFloat(t.height)||(parseFloat(t['building:levels'])*3.2)||0,ring:x.geometry.map(g=>[g.lon,g.lat])}});
  if(list.length<5)throw new Error('تعداد ساختمان‌های OSM کم است ('+list.length+')');setBuildings(list,'OSM');st.innerHTML=`<span class="ok">${nf(BLD.length,0)} ساختمان از OSM بارگذاری شد.</span>`}catch(err){st.innerHTML=`<span class="warn">OSM در دسترس نیست یا ساختمان کافی ندارد: ${err.message}. می‌توانید ساختمان‌های نمونه را بگذارید.</span>`}}
function loadModelBuildings(){setBuildings((SIM.buildings||[]).map(b=>({id:b.id,name:b.name,type:b.type,h:b.h,ring:b.ring})),'SITE');$('bst').innerHTML='<span class="warn">ساختمان‌های مدل‌شده: '+nf(BLD.length,0)+' ساختمان، شامل '+nf(TB.size,0)+' ساختمان ترمینال.</span>'}

/* ---------- telecom equipment ---------- */
const EQUIP=[],EQI=new Map();let EQ_FEAT_IDS=[],eqSerial=0;
const EQT={tower:'برج ماکرو',bts:'ایستگاه پایه BTS',rooftop:'آنتن بام',cabinet:'کابینت توزیع فیبر',shelter:'شلتر تجهیزات',pole:'پایه مخابراتی',odf:'قاب توزیع نوری ODF',datacenter:'مرکز داده مخابراتی',handhole:'هند‌هول'};
const eqVisible=e=>!$('lEq').checked?false:(S.eqFilter.size===0||S.eqFilter.has(e.type));
function nearestAngle(f){const p=loc(f.properties);if(!p)return 0;const cc=conns(f.id);for(const ch of cc){const q=ch.properties.origin_id===f.id?ch.properties.dest_id:ch.properties.origin_id;const g=byId.get(q);if(g&&g.geometry){const l=ll2loc(g.geometry.coordinates[0],g.geometry.coordinates[1]);return Math.atan2(l[1]-(-p[1]),l[0]-p[0])}}return hsh(f.id)%360*DEG}
function addEquip(type,x,z,opt={}){eqSerial++;const id='EQ:'+type+':'+eqSerial;const st=stc(id);const name=opt.name||`${EQT[type]||type} ${eqSerial}`;const ll=loc2ll(x,z);const e={id,type,name,x,z,y:opt.y||0,h:opt.h||10,rx:0,ry:0,rz:0,sx:1,sy:1,sz:1,status:st,conn:opt.conn||null,terminal:opt.terminal||null,channels:opt.channels||[],cables:opt.cables||[],sim:true,base:{x,z,y:opt.y||0,rx:0,ry:0,rz:0,sx:1,sy:1,sz:1}};
  const f={id,type:'Feature',properties:{kind:'equipment',asset_id:id,name,eqType:type,status:st,conn:e.conn,sim:true,h:e.h,channels:e.channels},geometry:{type:'Point',coordinates:ll}};
  EQUIP.push(e);EQI.set(id,e);byId.set(id,f);EQ_FEAT_IDS.push(id);return e}
function generateEquipment(){EQ_FEAT_IDS.forEach(id=>byId.delete(id));EQ_FEAT_IDS=[];EQUIP.length=0;EQI.clear();eqSerial=0;
  const tms=TM.filter(f=>loc(f.properties));if(!tms.length)return;
  const deg=f=>conns(f.id).length+(cabAt.get(f.id)||[]).length;const sorted=tms.slice().sort((a,b)=>deg(b)-deg(a));const towerSet=new Set(sorted.slice(0,Math.min(4,sorted.length)).map(f=>f.id));const topSet=new Set(sorted.slice(0,3).map(f=>f.id));
  tms.forEach((f,idx)=>{const p=loc(f.properties),x=p[0],z=-p[1],ang=nearestAngle(f),tb=TB.get(f.id),bd=tb?BLD.find(b=>b.id===tb.b):null,bh=tb?(byId.get(tb.b)?.properties.h||0):0,nm=f.properties.name,bR=bd?Math.max(bd.bb[2]-bd.bb[0],bd.bb[3]-bd.bb[1])/2+4:6.5;
    const off=(d,s=1)=>[x+Math.cos(ang+Math.PI/2)*d*s,z+Math.sin(ang+Math.PI/2)*d*s];
    if(tb){const q=off(bR);addEquip('cabinet',q[0],q[1],{name:'کابینت توزیع فیبر — '+nm,conn:f.id,terminal:f.id,h:1.8,channels:conns(f.id).map(c=>c.id)})}
    else{const q=off(6.5);addEquip('shelter',q[0],q[1],{name:'شلتر تجهیزات — '+nm,conn:f.id,terminal:f.id,h:3.1,channels:conns(f.id).map(c=>c.id)})}
    if(towerSet.has(f.id)){const q=off(Math.max(bR+10,18));addEquip('tower',q[0],q[1],{name:'برج ماکرو — '+nm,conn:f.id,terminal:f.id,h:38+(hsh(f.id)%16),channels:conns(f.id).map(c=>c.id),cables:cabAt.get(f.id)||[]});
      const b=off(Math.max(bR+2,9));addEquip('bts',b[0],b[1],{name:'ایستگاه پایه BTS — '+nm,conn:f.id,terminal:f.id,h:2.1,channels:conns(f.id).map(c=>c.id)})}
    if(tb&&(topSet.has(f.id)||idx%4===0)){const rx=bd?bd.cen[0]:x,rz=bd?-bd.cen[1]:z;addEquip('rooftop',rx,rz,{name:'آنتن بام — '+nm,conn:f.id,terminal:f.id,y:bh+.2,h:6.5,channels:conns(f.id).map(c=>c.id)})}
    if(topSet.has(f.id)&&idx===0){const q=off(Math.max(bR+16,28));addEquip('datacenter',q[0],q[1],{name:'مرکز داده مخابراتی — '+nm,conn:f.id,terminal:f.id,h:9,channels:conns(f.id).map(c=>c.id),cables:cabAt.get(f.id)||[]})}
    if(topSet.has(f.id)){const q=off(Math.max(bR+1,8.4));addEquip('odf',q[0],q[1],{name:'قاب توزیع نوری ODF — '+nm,conn:f.id,terminal:f.id,h:2.2,channels:conns(f.id).map(c=>c.id)})}
  });
  const mhs=MH.filter(f=>loc(f.properties));mhs.forEach((f,i)=>{const p=loc(f.properties),x=p[0],z=-p[1],q=(hsh(f.id)%360)*DEG;if(i%70===7)addEquip('cabinet',x+Math.cos(q)*3.4,z+Math.sin(q)*3.4,{name:'کابینت خیابانی — '+f.properties.name,h:1.7,channels:conns(f.id).map(c=>c.id)});if(i%90===9)addEquip('handhole',x+Math.cos(q+1.2)*2.3,z+Math.sin(q+1.2)*2.3,{name:'هندهول — '+f.properties.name,h:.2,channels:conns(f.id).map(c=>c.id)})});
  const pch=CH.filter(c=>!c.hidden&&c.len>90&&c.len<520);pch.forEach((c,i)=>{if(i%90!==11)return;const dx=c.pb[0]-c.pa[0],dz=-(c.pb[1]-c.pa[1]),L=Math.hypot(dx,dz)||1;for(const t of [.25,.55,.82]){const x=c.pa[0]+(c.pb[0]-c.pa[0])*t+(-dz/L)*2.2,z=-(c.pa[1]+(c.pb[1]-c.pa[1])*t)+(dx/L)*2.2;addEquip('pole',x,z,{name:'پایه مخابراتی — '+c.p.name,h:9.5,channels:[c.id]})}});
  applySavedEquipmentEdits();renderEqPanel();renderEditTargets();data2d()}
function eqMesh(geo,c,eq,opt={}){const m=mk(c,opt);eq.paintMats.push(m);const o=new THREE.Mesh(geo,m);o.castShadow=true;o.receiveShadow=true;return o}
function buildEquipment(eq){const g=new THREE.Group();eq.paintMats=[];eq.led=null;const h=eq.h;const metal=()=>eqMesh(new THREE.BoxGeometry(1,1,1),0xaeb9c6,eq,{metalness:.42,roughness:.42});
  if(eq.type==='tower'){const base=eqMesh(new THREE.BoxGeometry(5.2,1.1,5.2),0x788391,eq,{roughness:.95,metalness:.05});base.scale.set(1,1,1);base.position.y=.55;g.add(base);
    const legMat=mk(0xc3cfdb,{metalness:.7,roughness:.3});eq.paintMats.push(legMat);const corners=[[-1.8,-1.8],[1.8,-1.8],[1.8,1.8],[-1.8,1.8]];
    corners.forEach(([x,z])=>{const leg=new THREE.Mesh(new THREE.CylinderGeometry(.08,.14,h,6),legMat);leg.position.set(x,h/2,z);leg.castShadow=true;g.add(leg)});
    const linePts=[];for(let li=0;li<6;li++){const y0=li*h/6,y1=(li+1)*h/6;corners.forEach(([x,z],ci)=>{const [x2,z2]=corners[(ci+1)%4];linePts.push(x,y0,z,x2,y1,z2);linePts.push(x2,y0,z2,x,y1,z)})}const lg=new THREE.BufferGeometry();lg.setAttribute('position',new THREE.Float32BufferAttribute(linePts,3));g.add(new THREE.LineSegments(lg,new THREE.LineBasicMaterial({color:0x9fb4cc,transparent:true,opacity:.8})));
    const plat=eqMesh(new THREE.BoxGeometry(3.4,.22,3.4),0x8d99a7,eq,{metalness:.5,roughness:.4});plat.position.y=h*.78;g.add(plat);
    const mast=eqMesh(new THREE.CylinderGeometry(.09,.12,h*.22,6),0xc3cfdb,eq,{metalness:.7,roughness:.3});mast.position.y=h*.89;g.add(mast);
    for(let i=0;i<3;i++){const a=i*Math.PI*2/3;const ant=eqMesh(new THREE.BoxGeometry(.34,2.5,.82),0xe7edf5,eq,{metalness:.25,roughness:.5});ant.position.set(Math.cos(a)*1.55,h*.85,Math.sin(a)*1.55);ant.rotation.y=-a;g.add(ant)}
    const dish=eqMesh(new THREE.CylinderGeometry(.85,.85,.18,18),0xdde5ee,eq,{metalness:.4,roughness:.35});dish.position.set(1.4,h*.71,0);dish.rotation.z=Math.PI/2;g.add(dish);
    const led=new THREE.Mesh(new THREE.SphereGeometry(.26,10,10),new THREE.MeshBasicMaterial({color:STC[eq.status]}));led.position.y=h+.1;g.add(led);eq.led=led;
    g.scale.setScalar(1);
  }else if(eq.type==='bts'){const b=eqMesh(new THREE.BoxGeometry(2.4,2.1,1.4),0x9ba9b8,eq,{metalness:.3,roughness:.6});b.position.y=1.05;g.add(b);const d=eqMesh(new THREE.BoxGeometry(.05,1.6,1.0),0x334252,eq);d.position.set(1.215,1.05,0);g.add(d);const led=new THREE.Mesh(new THREE.SphereGeometry(.13,8,8),new THREE.MeshBasicMaterial({color:STC[eq.status]}));led.position.set(1.26,1.85,.35);g.add(led);eq.led=led}
  else if(eq.type==='rooftop'){const pole=eqMesh(new THREE.CylinderGeometry(.10,.16,6.4,8),0xc3cfdb,eq,{metalness:.7,roughness:.3});pole.position.y=3.2;g.add(pole);for(let i=0;i<3;i++){const a=i*Math.PI*2/3;const ant=eqMesh(new THREE.BoxGeometry(.28,1.9,.65),0xeef3f8,eq,{metalness:.2,roughness:.5});ant.position.set(Math.cos(a)*.75,5.4,Math.sin(a)*.75);ant.rotation.y=-a;g.add(ant)}const box=eqMesh(new THREE.BoxGeometry(.9,1.1,.65),0x7f8d9c,eq,{metalness:.3,roughness:.6});box.position.set(.0,.55,0);g.add(box);const led=new THREE.Mesh(new THREE.SphereGeometry(.14,8,8),new THREE.MeshBasicMaterial({color:STC[eq.status]}));led.position.set(.5,1.2,0);g.add(led);eq.led=led}
  else if(eq.type==='cabinet'){const b=eqMesh(new THREE.BoxGeometry(1.25,1.7,.78),0x8d9dae,eq,{metalness:.28,roughness:.58});b.position.y=.85;g.add(b);const door=eqMesh(new THREE.BoxGeometry(.02,1.45,.62),0x52657a,eq,{metalness:.25,roughness:.6});door.position.set(.635,.9,0);g.add(door);const base=eqMesh(new THREE.BoxGeometry(1.45,.18,1.0),0x5e6a76,eq,{roughness:.9});base.position.y=.09;g.add(base);for(let i=0;i<4;i++){const v=eqMesh(new THREE.BoxGeometry(.02,.05,.5),0x3c4a59,eq);v.position.set(.65,1.42-i*.12,0);g.add(v)}const led=new THREE.Mesh(new THREE.SphereGeometry(.075,8,8),new THREE.MeshBasicMaterial({color:STC[eq.status]}));led.position.set(.66,1.58,.28);g.add(led);eq.led=led}
  else if(eq.type==='shelter'){const b=eqMesh(new THREE.BoxGeometry(4.4,2.9,3.2),0xb2bcc7,eq,{metalness:.12,roughness:.78});b.position.y=1.45;g.add(b);const roof=eqMesh(new THREE.BoxGeometry(4.7,.2,3.5),0x68757f,eq,{metalness:.3,roughness:.7});roof.position.y=2.98;g.add(roof);const door=eqMesh(new THREE.BoxGeometry(.04,2.0,1.15),0x4c5a68,eq);door.position.set(2.21,1.05,0);g.add(door);const ac=eqMesh(new THREE.BoxGeometry(.9,.85,.65),0x7c8b99,eq,{metalness:.4,roughness:.5});ac.position.set(-1.7,1.0,1.9);g.add(ac);const led=new THREE.Mesh(new THREE.SphereGeometry(.12,8,8),new THREE.MeshBasicMaterial({color:STC[eq.status]}));led.position.set(2.24,1.8,.55);g.add(led);eq.led=led}
  else if(eq.type==='pole'){const p=eqMesh(new THREE.CylinderGeometry(.09,.16,h,8),0xa9b6c4,eq,{metalness:.55,roughness:.45});p.position.y=h/2;g.add(p);const arm=eqMesh(new THREE.BoxGeometry(2.2,.1,.1),0x7e8d9d,eq,{metalness:.5,roughness:.5});arm.position.y=h-.7;g.add(arm);for(let i=-1;i<=1;i+=2){const ins=eqMesh(new THREE.CylinderGeometry(.07,.09,.35,6),0xd9e3ee,eq);ins.position.set(i*.85,h-.5,0);g.add(ins)}const box=eqMesh(new THREE.BoxGeometry(.42,.62,.34),0x6e7d8c,eq);box.position.set(.0,h*.55,.25);g.add(box);const led=new THREE.Mesh(new THREE.SphereGeometry(.08,8,8),new THREE.MeshBasicMaterial({color:STC[eq.status]}));led.position.set(.22,h*.55,.42);g.add(led);eq.led=led}
  else if(eq.type==='odf'){const b=eqMesh(new THREE.BoxGeometry(.9,2.2,.68),0x7f8d9c,eq,{metalness:.3,roughness:.55});b.position.y=1.1;g.add(b);for(let i=0;i<6;i++){const s=eqMesh(new THREE.BoxGeometry(.78,.035,.05),0x2f3c4b,eq);s.position.y=.55+i*.22;g.add(s)}const led=new THREE.Mesh(new THREE.SphereGeometry(.08,8,8),new THREE.MeshBasicMaterial({color:STC[eq.status]}));led.position.set(.45,2.15,.28);g.add(led);eq.led=led}
  else if(eq.type==='datacenter'){const b=eqMesh(new THREE.BoxGeometry(14,8.5,10),0x9aa9b8,eq,{metalness:.18,roughness:.7});b.position.y=4.25;g.add(b);const roof=eqMesh(new THREE.BoxGeometry(14.5,.25,10.5),0x5d6a76,eq);roof.position.y=8.6;g.add(roof);for(let i=0;i<4;i++){const ch=eqMesh(new THREE.BoxGeometry(2.2,1.1,1.3),0x748392,eq,{metalness:.4,roughness:.55});ch.position.set(-5+i*3.3,9.2,-2.8);g.add(ch)}for(let i=0;i<5;i++){const win=eqMesh(new THREE.BoxGeometry(1.0,1.2,.04),0x1e3347,eq,{metalness:.15,roughness:.3});win.position.set(-5+i*2.6,5.2,5.02);g.add(win)}const led=new THREE.Mesh(new THREE.SphereGeometry(.22,10,10),new THREE.MeshBasicMaterial({color:STC[eq.status]}));led.position.set(0,8.95,0);g.add(led);eq.led=led}
  else if(eq.type==='handhole'){const base=eqMesh(new THREE.CylinderGeometry(.58,.64,.18,18),0x4f5a66,eq,{metalness:.45,roughness:.5});base.position.y=.09;g.add(base);const ring=eqMesh(new THREE.TorusGeometry(.58,.045,6,18),0x8c99a6,eq,{metalness:.55,roughness:.4});ring.rotation.x=Math.PI/2;ring.position.y=.19;g.add(ring);const led=new THREE.Mesh(new THREE.SphereGeometry(.06,8,8),new THREE.MeshBasicMaterial({color:STC[eq.status]}));led.position.set(.42,.2,.28);g.add(led);eq.led=led}
  else{const b=eqMesh(new THREE.BoxGeometry(1.2,1.5,.8),0x8d9dae,eq);b.position.y=.75;g.add(b)}
  g.traverse(o=>{if(o.isMesh){o.castShadow=true;o.receiveShadow=true;o.userData.eqId=eq.id}});g.position.set(eq.x,eq.y,eq.z);g.rotation.set(eq.rx||0,eq.ry||0,eq.rz||0);g.scale.set(eq.sx??1,eq.sy??1,eq.sz??1);return g}
function placeEquipment(){if(typeof transform!=='undefined'&&transform&&transform.object)transform.detach();if(G.eq.children.length){G.eq.children.slice().forEach(o=>{const ms=new Set();o.traverse(x=>{if(x.material){const a=Array.isArray(x.material)?x.material:[x.material];a.forEach(m=>ms.add(m))}});G.eq.remove(o);dropMats([...ms]);disposeObject(o)});}EQUIP.forEach(eq=>{const g=buildEquipment(eq);g.userData.eqId=eq.id;eq.obj=g;G.eq.add(g)});G.eq.visible=$('lEq').checked;paintEquip();if(editSession){const eq=EQI.get(editSession.id);if(eq&&eq.obj){editSession.committed=snapshotEq(eq);editSession.original=snapshotEq(eq);editDirty=false;if(typeof transform!=='undefined'&&transform)transform.attach(eq.obj);populateEditInputs(eq);updateEditStatus()}else detachEdit()}}
function paintEquip(){EQUIP.forEach(eq=>{const c=S.sel===eq.id?'#ffe600':eq.conn&&S.isoT.has(eq.conn)?'#ff3b4b':eq.conn&&S.directTerm.has(eq.conn)?'#ff8c1a':eq.conn&&S.trace.nodes.has(eq.conn)?'#22d3ee':'#2fd6a1';eq.paintMats.forEach(m=>{m.emissive.set(c);m.emissiveIntensity=S.sel===eq.id?.55:.12});if(eq.led)eq.led.material.color.set(c);if(eq.obj)eq.obj.visible=eqVisible(eq)})}

/* ---------- 3D cable routes ---------- */
let cableLines=[],selTube=null;
function twoRowCables(){return !!($('twoRowCables')&&$('twoRowCables').checked)}
function placeCables(){cableLines.forEach(l=>{G.cab.remove(l);l.geometry.dispose();l.material.dispose()});cableLines=[];const k=+$('sym').value,two=twoRowCables(),slotByCh=new Map();if(two){CH.forEach(c=>{const list=[...new Set(usage.get(c.id)||[])].sort((a,b)=>(KINDRANK[D.cables[a]?.kind]||0)-(KINDRANK[D.cables[b]?.kind]||0)||a-b);if(!list.length)return;const cols=Math.max(1,Math.ceil(list.length/2)),m=new Map();list.forEach((ci,pos)=>m.set(ci,{row:pos%2,col:Math.floor(pos/2),cols}));slotByCh.set(c.id,m)})}
  CAB.forEach(rec=>{let pts=[];if(rec.ch.length){rec.ch.forEach(id=>{const c=chById.get(id);if(!c)return;const slot=slotByCh.get(id)&&slotByCh.get(id).get(rec.i),ax=c.pa[0],az=-c.pa[1],bx=c.pb[0],bz=-c.pb[1],dx=bx-ax,dz=bz-az,L=Math.hypot(dx,dz)||1;let u=0,y=c.p.channel_type==='سینی هوایی'?.38:-c.depth*DEPTH_SCALE+(c.xs.h*k/2)-.10*k;if(slot){const avail=Math.max(.5,c.xs.w*k*.9),spacing=avail/Math.max(2,slot.cols);u=clamp((slot.col-(slot.cols-1)/2)*spacing,-avail/2,avail/2);y-=slot.row*.16*k}const px=(-dz/L)*u,pz=(dx/L)*u;pts.push(new THREE.Vector3(ax+px,y,az+pz),new THREE.Vector3(bx+px,y,bz+pz))})}
    if(pts.length<2)pts=rec.ll.map(([lon,lat])=>{const[x,z]=ll2loc(lon,lat);return new THREE.Vector3(x,.32,z)});if(pts.length<2)return;rec._path3d=pts;const g=new THREE.BufferGeometry().setFromPoints(pts),m=new THREE.LineBasicMaterial({color:KC[rec.kind],transparent:true,opacity:.7}),l=new THREE.Line(g,m);l.userData.cableIndex=rec.i;rec.line=l;G.cab.add(l);cableLines.push(l)});G.cab.visible=$('lCab').checked;highlightCable3D()}
function highlightCable3D(){if(selTube){G.cab.remove(selTube);selTube.geometry.dispose();selTube.material.dispose();selTube=null}if(S.selCable==null)return;const rec=CABI.get(S.selCable);if(!rec)return;const pts=rec._path3d&&rec._path3d.length>1?rec._path3d.map(p=>p.clone()):rec.ll.map(([lon,lat])=>{const[x,z]=ll2loc(lon,lat);return new THREE.Vector3(x,.55,z)});if(pts.length<2)return;for(const p of pts)p.y+=.25;const g=new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts),Math.max(8,pts.length*2),1.1,6,false);selTube=new THREE.Mesh(g,new THREE.MeshBasicMaterial({color:S.failedCab.has(rec.i)?0xff3b4b:0xffe600,transparent:true,opacity:.85,depthTest:false}));selTube.renderOrder=900;selTube.userData.cableIndex=rec.i;G.cab.add(selTube)}
function paintCables(){CAB.forEach(rec=>{if(!rec.line)return;rec.line.material.color.set(cableColor(rec));rec.line.material.opacity=rec.i===S.selCable||S.failedCab.has(rec.i)?1:.68});if(selTube&&S.selCable!=null)selTube.material.color.set(S.failedCab.has(S.selCable)?0xff3b4b:0xffe600)}

/* ---------- measurement ---------- */
const M={active:false,mode:'distance',pts:[],preview:null,finished:false,unitLen:'m',unitArea:'m2',allowCable:true,object:null,labels:[],last:0,lastClick:null};
const measureEl=()=>$('meas');
function fmtLen(m){if(m==null||!isFinite(m))return'—';switch(M.unitLen){case'km':return nf(m/1000,3)+' km';case'ft':return nf(m/0.3048,2)+' ft';case'mi':return nf(m/1609.344,3)+' mi';default:return nf(m,2)+' m'}}
function fmtArea(a){if(a==null||!isFinite(a))return'—';switch(M.unitArea){case'ha':return nf(a/10000,3)+' ha';case'km2':return nf(a/1e6,4)+' km²';default:return nf(a,2)+' m²'}}
function disposeObject(o){o.traverse?o.traverse(x=>{if(x.geometry)x.geometry.dispose();if(x.material){const ms=Array.isArray(x.material)?x.material:[x.material];ms.forEach(m=>{if(m.map)m.map.dispose();m.dispose()})}}):(o.geometry&&o.geometry.dispose())}
function clearMeasureObjects(){while(G.meas.children.length){const o=G.meas.children.pop();disposeObject(o)}M.labels.forEach(l=>l.el.remove());M.labels=[]}
function measureMarker(p,c,r=1.1){const s=new THREE.Mesh(new THREE.SphereGeometry(r,12,12),new THREE.MeshBasicMaterial({color:c,depthTest:false}));s.position.copy(p);s.renderOrder=999;G.meas.add(s);return s}
function addMeasureLabel(text,pos,cls=''){const el=document.createElement('span');el.className='mlabel '+cls;el.textContent=text;$('measLabels').appendChild(el);M.labels.push({pos:pos.clone(),el});}
function measureLine(points,color,dashed=false){if(points.length<2)return;const g=new THREE.BufferGeometry().setFromPoints(points);const m=dashed?new THREE.LineDashedMaterial({color,dashSize:4,gapSize:2.5,transparent:true,opacity:.9,depthTest:false}):new THREE.LineBasicMaterial({color,transparent:true,opacity:.95,depthTest:false});const l=new THREE.Line(g,m);if(dashed)l.computeLineDistances();l.renderOrder=998;G.meas.add(l);return l}
function polyArea3D(pts){if(pts.length<3)return 0;let x=0,y=0,z=0;for(let i=0;i<pts.length;i++){const a=pts[i],b=pts[(i+1)%pts.length];x+=(a.y-b.y)*(a.z+b.z);y+=(a.z-b.z)*(a.x+b.x);z+=(a.x-b.x)*(a.y+b.y)}return .5*Math.hypot(x,y,z)}
function polyPerimeter3D(pts){let s=0;for(let i=0;i<pts.length;i++)s+=pts[i].distanceTo(pts[(i+1)%pts.length]);return s}
function totalDist(pts,closed=false){let s=0;for(let i=1;i<pts.length;i++)s+=pts[i-1].distanceTo(pts[i]);if(closed&&pts.length>2)s+=pts[pts.length-1].distanceTo(pts[0]);return s}
function measureObjectFromHit(h){if(!h)return;const id=resolveHit(h);if(!id){toast('شیء قابل اندازه‌گیری انتخاب نشد.');return}measureObjectById(id,h)}
function measureObjectById(id,h){if(!id)return;let o=null;
  if(String(id).startsWith('BL:')){const b=BLD.find(x=>x.id===id);if(!b)return;o={id,name:b.name,type:btype(b),base:0,top:b.h,center:[b.cen[0],-b.cen[1]],height:b.h}}
  else if(String(id).startsWith('EQ:')){const eq=EQI.get(id);if(!eq)return;let box=null;try{if(eq.obj)box=new THREE.Box3().setFromObject(eq.obj)}catch(_){}const base=box?Math.max(0,box.min.y):eq.y,top=box?box.max.y:eq.y+eq.h;o={id,name:eq.name,type:EQT[eq.type]||eq.type,base,top,center:[box?(box.min.x+box.max.x)/2:eq.x,box?(box.min.z+box.max.z)/2:eq.z],height:top-base}}
  else if(String(id).startsWith('TM:')){const p=loc(byId.get(id)?.properties||{}),tb=TB.get(id);if(!p)return;if(tb){const b=BLD.find(x=>x.id===tb.b);if(b)o={id,name:b.name,type:'ساختمان ترمینال',base:0,top:b.h,center:[b.cen[0],-b.cen[1]],height:b.h}}if(!o)o={id,name:byId.get(id)?.properties.name||id,type:'ترمینال',base:0,top:2.2,center:[p[0],-p[1]],height:2.2}}
  else if(String(id).startsWith('MH:')){const p=loc(byId.get(id)?.properties||{});if(!p)return;const dep=mhDepth.get(id)||1.15;o={id,name:byId.get(id)?.properties.name||id,type:'منهول',base:-dep,top:0,center:[p[0],-p[1]],height:dep}}
  else if(String(id).startsWith('CH:')){const c=chById.get(id);if(!c)return;const base=-c.depth,top=base+c.xs.h;o={id,name:c.p.name,type:'کانال',base,top,center:[(c.pa[0]+c.pb[0])/2,-(c.pa[1]+c.pb[1])/2],height:c.xs.h}}
  else{toast('برای این نوع عارضه ارتفاع سه‌بعدی تعریف نشده است.');return}
  if(!(o.height>0)||!isFinite(o.height)){toast('ارتفاع این شیء قابل محاسبه نیست.');return}
  M.mode='object';$('measMode').querySelectorAll('button').forEach(x=>x.classList.toggle('on',x.dataset.mode==='object'));M.object=o;M.pts=[];M.preview=null;M.finished=true;renderMeasure();toast(`ارتفاع ${o.name}: ${fmtLen(o.height)}`)}
function renderMeasure(){clearMeasureObjects();if(M.mode==='object'){const o=M.object;if(!o){measureEl().innerHTML='<span class="muted">یک ساختمان، برج یا تجهیز را در نمای سه‌بعدی یا دوبعدی انتخاب کنید.</span>';renderMeasure2D();return}const r=clamp(+$('sym').value*.22,1,3),base=new THREE.Vector3(o.center[0],o.base,o.center[1]),top=new THREE.Vector3(o.center[0],o.top,o.center[1]);measureLine([base,top],0xffb02e,true);measureMarker(base,0x2fd6a1,r);measureMarker(top,0xffb02e,r);addMeasureLabel('ارتفاع: '+fmtLen(o.height),base.clone().lerp(top,.55),'total');addMeasureLabel('بالا: '+fmtLen(+$('gz').value+o.top),top);addMeasureLabel('پایه: '+fmtLen(+$('gz').value+o.base),base);measureEl().innerHTML=`<div class="kv"><span>شیء</span><b>${o.name}</b></div><div class="kv"><span>نوع</span><b>${o.type}</b></div><div class="kv"><span>ارتفاع</span><b>${fmtLen(o.height)}</b></div><div class="kv"><span>ارتفاع پایه</span><b>${fmtLen(+$('gz').value+o.base)}</b></div><div class="kv"><span>ارتفاع بالا</span><b>${fmtLen(+$('gz').value+o.top)}</b></div><div class="hint" style="margin:8px 0 0">ارتفاع از هندسهٔ واقعی مدل سه‌بعدی محاسبه شده است.</div>`;renderMeasure2D();return}const pts=M.pts.slice();const prev=M.active&&!M.finished&&M.preview&&!M.pts.some(p=>p.distanceTo(M.preview)<.01)?M.preview:null;const all=prev?pts.concat([prev]):pts;
  if(!all.length){measureEl().innerHTML='<span class="muted">برای شروع، دکمهٔ «شروع اندازه‌گیری» را بزنید.</span>';renderMeasure2D();return}
  const r=clamp(+$('sym').value*.22,1,3);
  if(M.mode==='area'){
    const ring=all.length>=3?all:[];if(ring.length>=3){const y=ring.reduce((s,p)=>s+p.y,0)/ring.length;const sh=new THREE.Shape(ring.map(p=>new THREE.Vector2(p.x,-p.z)));const sg=new THREE.ShapeGeometry(sh);sg.rotateX(-Math.PI/2);const fill=new THREE.Mesh(sg,new THREE.MeshBasicMaterial({color:0x22d3ee,transparent:true,opacity:.18,side:THREE.DoubleSide,depthWrite:false,depthTest:false}));fill.position.y=y;fill.renderOrder=997;G.meas.add(fill);measureLine(ring.concat([ring[0]]),0x22d3ee,true)}
    all.forEach((p,i)=>measureMarker(p,i===0?0x2fd6a1:i===all.length-1&&M.finished?0xff5d6c:0x22d3ee,r));
    if(all.length>=2){for(let i=1;i<all.length;i++)addMeasureLabel(fmtLen(all[i-1].distanceTo(all[i])),all[i-1].clone().lerp(all[i],.5));}
    if(ring.length>=3){const a=polyArea3D(ring),per=polyPerimeter3D(ring),cen=ring.reduce((s,p)=>s.clone().add(p),new THREE.Vector3()).multiplyScalar(1/ring.length);cen.y+=1;addMeasureLabel(`مساحت: ${fmtArea(a)}`,cen,'total');addMeasureLabel(`محیط: ${fmtLen(per)}`,cen.clone().add(new THREE.Vector3(0,3,0)))}
    const a=ring.length>=3?polyArea3D(ring):0,per=ring.length>=3?polyPerimeter3D(ring):0;measureEl().innerHTML=ring.length>=3?`<div class="kv"><span>مساحت</span><b>${fmtArea(a)}</b></div><div class="kv"><span>محیط</span><b>${fmtLen(per)}</b></div><div class="kv"><span>تعداد رأس</span><b>${nf(ring.length,0)}</b></div><div class="kv"><span>وضعیت</span><b>${M.finished?'نهایی':'در حال ترسیم'}</b></div>${prev?'<div class="hint" style="margin:8px 0 0">حرکت ماوس پیش‌نمایش را به‌روز می‌کند.</div>':''}`:`<div class="muted">حداقل ۳ نقطه برای محاسبهٔ مساحت لازم است. (${nf(all.length,0)} نقطه)</div>`;
  }else if(M.mode==='height'){
    all.forEach((p,i)=>measureMarker(p,i?0xff5d6c:0x2fd6a1,r));
    if(all.length>=2){const a=all[0],b=all[1];measureLine([a,b],0x22d3ee,true);measureLine([a,new THREE.Vector3(b.x,a.y,b.z)],0x8fa4bd,true);measureLine([new THREE.Vector3(b.x,a.y,b.z),b],0xffb02e,true);const h=Math.abs(b.y-a.y),hor=Math.hypot(b.x-a.x,b.z-a.z),d3=a.distanceTo(b);addMeasureLabel('Δh '+fmtLen(h),new THREE.Vector3(b.x,(a.y+b.y)/2,b.z),'total');addMeasureLabel('افقی '+fmtLen(hor),new THREE.Vector3((a.x+b.x)/2,a.y,(a.z+b.z)/2));measureEl().innerHTML=`<div class="kv"><span>اختلاف ارتفاع</span><b>${fmtLen(h)}</b></div><div class="kv"><span>ارتفاع نقطهٔ اول</span><b>${fmtLen(+$('gz').value+a.y)}</b></div><div class="kv"><span>ارتفاع نقطهٔ دوم</span><b>${fmtLen(+$('gz').value+b.y)}</b></div><div class="kv"><span>فاصلهٔ افقی</span><b>${fmtLen(hor)}</b></div><div class="kv"><span>فاصلهٔ سه‌بعدی</span><b>${fmtLen(d3)}</b></div>`}
    else measureEl().innerHTML=`<div class="muted">${all.length?'نقطهٔ دوم را انتخاب کنید…':'نقطهٔ اول را انتخاب کنید…'}</div>`;
  }else{
    all.forEach((p,i)=>measureMarker(p,i===0?0x2fd6a1:i===all.length-1&&M.finished?0xff5d6c:0x22d3ee,r));
    measureLine(all,0x22d3ee,false);
    let segHtml='';for(let i=1;i<all.length;i++){const d=all[i-1].distanceTo(all[i]),hor=Math.hypot(all[i].x-all[i-1].x,all[i].z-all[i-1].z),dv=all[i].y-all[i-1].y;segHtml+=`<div class="kv"><span>قطعهٔ ${nf(i,0)}</span><b>${fmtLen(d)}</b></div><div class="kv" style="font-size:10.5px"><span>افقی ${fmtLen(hor)} · Δh ${fmtLen(dv)}</span><b>${fmtLen(Math.hypot(hor,dv))}</b></div>`;addMeasureLabel(fmtLen(d),all[i-1].clone().lerp(all[i],.5))}
    const d3=totalDist(all),hor=all.length>1?all.slice(1).reduce((s,p,i)=>s+Math.hypot(p.x-all[i].x,p.z-all[i].z),0):0;addMeasureLabel(`مجموع: ${fmtLen(d3)}`,all[all.length-1].clone().add(new THREE.Vector3(0,2.6,0)),'total');
    measureEl().innerHTML=`${segHtml}<div class="kv" style="border-top:1px solid var(--b);margin-top:5px;padding-top:5px"><span>مجموع سه‌بعدی</span><b>${fmtLen(d3)}</b></div><div class="kv"><span>مجموع افقی</span><b>${fmtLen(hor)}</b></div><div class="kv"><span>تعداد قطعه</span><b>${nf(Math.max(0,all.length-1),0)}</b></div>${prev?'<div class="hint" style="margin:8px 0 0">در حال پیش‌نمایش قطعهٔ بعدی…</div>':''}`;
  }
  renderMeasure2D();
}
function updateMeasureLabels(){if(!M.labels.length)return;const w=V.clientWidth,h=V.clientHeight;M.labels.forEach(l=>{const v=l.pos.clone().project(cam);if(v.z>1||v.z<-1){l.el.style.display='none';return}const x=(v.x*.5+.5)*w,y=(-v.y*.5+.5)*h;if(x<-60||x>w+60||y<-30||y>h+30){l.el.style.display='none';return}l.el.style.display='';l.el.style.transform=`translate(${x}px,${y}px) translate(-50%,-50%)`})}
let measureZoomTimer=0;
function setMapDoubleClickZoom(on){try{on?map.doubleClickZoom.enable():map.doubleClickZoom.disable()}catch(_){}}
function scheduleMapDoubleClickZoom(){clearTimeout(measureZoomTimer);measureZoomTimer=setTimeout(()=>{measureZoomTimer=0;setMapDoubleClickZoom(true)},450)}
function isMeasureDoubleClick(view,x,y){const now=performance.now(),prev=M.lastClick;M.lastClick={view,x,y,time:now};return !!(prev&&prev.view===view&&now-prev.time<350&&Math.hypot(x-prev.x,y-prev.y)<9)}
function startMeasure(on=true){M.active=on;M.finished=false;M.lastClick=null;if(on){M.pts=[];M.preview=null;M.object=null;clearTimeout(measureZoomTimer);measureZoomTimer=0;setMapDoubleClickZoom(false)}else{setMeasureCursor(null);clearTimeout(measureZoomTimer);measureZoomTimer=0;setMapDoubleClickZoom(true)}renderMeasure();$('mStart').classList.toggle('pri',on);$('mStart').textContent=on?'در حال اندازه‌گیری…':'شروع اندازه‌گیری';ren.domElement.style.cursor=on?'crosshair':'';map.getCanvas().style.cursor=on?'crosshair':'';
  if(on){if(mode==='2d')setMode('split');toast(M.mode==='area'?'نقاط چندضلعی را کلیک کنید و با «پایان» نتیجه را قطعی کنید.':'نقاط را روی مدل سه‌بعدی یا نقشه کلیک کنید.')}}
function stopMeasure(){if(!M.active)return;M.active=false;M.preview=null;M.lastClick=null;setMeasureCursor(null);$('mStart').classList.remove('pri');$('mStart').textContent='شروع اندازه‌گیری';ren.domElement.style.cursor='';map.getCanvas().style.cursor='';scheduleMapDoubleClickZoom();renderMeasure()}
function finishAndStopMeasure(){if(!M.active)return;const ready=M.mode==='object'?!!M.object:M.mode==='area'?M.pts.length>=3:M.pts.length>=2;if(ready)finishMeasure();stopMeasure()}
function addMeasurePoint(p){if(!M.active)return;if(M.finished){if(M.mode==='height')M.pts=[p];else M.pts.push(p);M.finished=false}
  if(M.mode==='height'){if(M.pts.length>=2)M.pts=[p];else M.pts.push(p);if(M.pts.length===2){M.finished=true;M.preview=null}}
  else if(M.mode==='area'){if(M.pts.length>=3&&p.distanceTo(M.pts[0])<9){M.finished=true;M.preview=null;toast('مساحت محاسبه شد.')}else M.pts.push(p)}
  else M.pts.push(p);
  renderMeasure()}
function undoMeasure(){if(M.mode==='object'){M.object=null;M.finished=false;renderMeasure();return}if(!M.pts.length)return;M.pts.pop();M.finished=false;renderMeasure()}
function finishMeasure(){if(M.mode==='object'){M.finished=true;renderMeasure();return}if(M.mode==='area'&&M.pts.length<3){toast('برای مساحت حداقل ۳ نقطه لازم است.');return}if(M.mode==='distance'&&M.pts.length<2){toast('حداقل دو نقطه لازم است.');return}if(M.mode==='height'&&M.pts.length<2){toast('دو نقطه لازم است.');return}M.finished=true;M.preview=null;renderMeasure()}
function clearMeasure(){M.pts=[];M.preview=null;M.object=null;M.finished=false;setMeasureCursor(null);renderMeasure();toast('اندازه‌گیری پاک شد.')}

/* ---------- impact analysis ---------- */
function cableGraph(exclude){const adj=new Map();const add=(a,b,i)=>{if(!adj.has(a))adj.set(a,[]);adj.get(a).push([b,i])};CAB.forEach(r=>{if(exclude&&exclude.has(r.i))return;const[a,b]=r.ends;if(!a||!b)return;add(a,b,r.i);add(b,a,r.i)});return adj}
function bfsNodes(adj,start){const seen=new Set(start?[start]:[]),q=start?[start]:[];while(q.length){const x=q.pop();(adj.get(x)||[]).forEach(([y])=>{if(!seen.has(y)){seen.add(y);q.push(y)}})}return seen}
function maxDegreeNode(adj){let best=null,bd=-1;adj.forEach((v,k)=>{if(v.length>bd){bd=v.length;best=k}});return best}
function altCablePath(rec,failed){if(!rec||!rec.ends[0]||!rec.ends[1]||rec.ends[0]===rec.ends[1])return null;const adj=cableGraph(failed);const s=rec.ends[0],t=rec.ends[1];if(!adj.has(s)||!adj.has(t))return null;const prev=new Map(),seen=new Set([s]),q=[s];while(q.length){const x=q.shift();if(x===t)break;(adj.get(x)||[]).forEach(([y,i])=>{if(!seen.has(y)){seen.add(y);prev.set(y,[x,i]);q.push(y)}})}if(!seen.has(t))return null;const path=[];let x=t;while(x!==s){const p=prev.get(x);if(!p)break;path.push(p[1]);x=p[0]}return path.reverse()}
function nodeLabel(n){if(!n)return'—';if(byId.has(n))return byId.get(n).properties.name;return String(n).replace(/^NM:/,'')}
function setWorkflow(n){document.querySelectorAll('.workflow-steps span').forEach((x,i)=>x.classList.toggle('on',i<n))}

/* ---------- generic linear-asset outage analysis ---------- */
const UTIL_LABEL={water:'آب',electricity:'برق',gas:'گاز',telecom:'مخابرات'};
const ATTR_LABEL={diameter_mm:'قطر',material:'جنس',pressure_bar:'فشار',capacity:'ظرفیت',kind:'نوع',ducts:'داکت'};
const CITY_ASSET=new Map(),CITY_UTIL={water:{lines:[],services:[]},electricity:{lines:[],services:[]},gas:{lines:[],services:[]}};
(function indexCityAssets(){
  const CU=window.CITY&&window.CITY.utilities||{};
  ['water','electricity','gas'].forEach(u=>{
    (CU[u]&&CU[u].lines||[]).forEach(l=>{const a=Object.assign({},l,{assetType:'line',utility:u});CITY_ASSET.set(a.id,a);CITY_UTIL[u].lines.push(a)});
    (CU[u]&&CU[u].services||[]).forEach(s=>{const a=Object.assign({},s,{assetType:'service',utility:u});CITY_ASSET.set(a.id,a);CITY_UTIL[u].services.push(a)});
  });
})();
function cityAsset(id){return CITY_ASSET.get(String(id||''))||null}
function cityNodeName(id){if(!id)return'—';if(String(id).startsWith('B:'))return bn('BL:'+String(id).slice(2));return bn(id)||String(id)}
function cityAssetTitle(a){if(!a)return'—';if(a.assetType==='service')return`انشعاب ${UTIL_LABEL[a.utility]||a.utility} — ${bn('BL:'+a.building)}`;return`${a.name||a.subtype||a.id} · ${a.subtype||''}`}
const CITY_NET=new Map();
function cityNet(u){
  if(CITY_NET.has(u))return CITY_NET.get(u);
  const data=(window.CITY&&window.CITY.utilities&&window.CITY.utilities[u])||null;
  if(!data){CITY_NET.set(u,null);return null}
  const adj=new Map(),nodes=new Map();
  const add=(a,b,id)=>{if(!a||!b)return;if(!adj.has(a))adj.set(a,[]);if(!adj.has(b))adj.set(b,[]);adj.get(a).push({to:b,id});adj.get(b).push({to:a,id})};
  (data.nodes||[]).forEach(n=>nodes.set(n.id,n));
  (data.lines||[]).forEach(l=>add(l.from,l.to,l.id));
  const services=new Map();
  (data.services||[]).forEach(s=>{if(s.building&&s.node)services.set(s.building,Object.assign({},s,{utility:u}))});
  (window.CITY&&window.CITY.buildings||[]).forEach(b=>{
    const node=b.services&&b.services[u];
    if(node&&!services.has(b.id))services.set(b.id,{id:'V:'+u+':'+b.id,building:b.id,node,utility:u});
  });
  services.forEach(s=>add(s.node,'B:'+s.building,s.id));
  let sources=[...nodes.values()].filter(n=>n.source).map(n=>n.id);
  if(!sources.length){let best=null,bd=-1;adj.forEach((v,k)=>{if(v.length>bd){bd=v.length;best=k}});if(best)sources=[best]}
  const net={u,data,adj,nodes,sources,services};
  CITY_NET.set(u,net);return net;
}
function cityBfs(net,cutId,start){
  const roots=start?[start]:(net&&net.sources||[]),seen=new Set(roots),q=roots.slice();
  while(q.length){const x=q.pop();(net.adj.get(x)||[]).forEach(e=>{if(e.id===cutId||seen.has(e.to))return;seen.add(e.to);q.push(e.to)})}
  return seen;
}
function cityAltPath(net,from,to,cutId){
  if(!from||!to||from===to)return null;
  const prev=new Map(),seen=new Set([from]),q=[from];
  while(q.length){const x=q.shift();if(x===to)break;(net.adj.get(x)||[]).forEach(e=>{if(e.id===cutId||seen.has(e.to))return;seen.add(e.to);prev.set(e.to,{from:x,id:e.id});q.push(e.to)})}
  if(!seen.has(to))return null;
  const path=[];let x=to;while(x!==from){const p=prev.get(x);if(!p)break;path.push(p.id);x=p.from}
  return path.reverse();
}
function cutActionLabel(id){
  if(String(id||'').startsWith('CAB:'))return'قطع کابل و تحلیل';
  const a=cityAsset(id);if(!a)return'قطع و تحلیل شبکه';
  if(a.assetType==='service')return'قطع انشعاب و تحلیل';
  return`قطع ${UTIL_LABEL[a.utility]||'خط'} و تحلیل`;
}
function renderCutPicked(id){
  const el=$('cutpicked');if(!el)return;
  const cab=String(id||'').startsWith('CAB:')?CABI.get(+String(id).slice(4)):null;
  if(cab){renderCablePicked(cab.i);return}
  const a=cityAsset(id);
  if(!a){el.textContent='دارایی خطی انتخاب نشده است. روی کابل، خط یا لوله در نقشه یا مدل کلیک کنید.';$('cutb').textContent='قطع و تحلیل شبکه';return}
  const u=UTIL_LABEL[a.utility]||a.utility,isSvc=a.assetType==='service';
  const len=a.geometry?totalLonLat(a.geometry):(a.length||0);
  const attrs=Object.entries(a.attrs||{}).map(([k,v])=>`<span>${ATTR_LABEL[k]||k} <b>${v}</b></span>`).join('');
  const ends=isSvc?`${cityNodeName(a.node)} ← ${bn('BL:'+a.building)}`:`${cityNodeName(a.from)} ← ${cityNodeName(a.to)}`;
  el.innerHTML=`<div class="cp-title">${cityAssetTitle(a)}</div><div class="cp-meta"><span>شناسه <b>${a.id}</b></span><span>شبکه <b>${u}</b></span><span>نوع <b>${isSvc?'انشعاب':(a.subtype||'خط')}</b></span><span>طول <b>${len?nf(len,0)+' m':'—'}</b></span><span>عمق <b>${a.depth==null?'—':nf(a.depth,2)+' m'}</b></span></div><div class="cp-meta" style="margin-top:5px"><span>${isSvc?'گره/ساختمان':'مبدأ/مقصد'} <b>${ends}</b></span></div>${attrs?`<div class="cp-meta" style="margin-top:5px">${attrs}</div>`:''}`;
  $('cutb').textContent=cutActionLabel(a.id);
  const route=$('cutroute');if(route)route.classList.toggle('hidden',true);
  const sel=$('cutc');if(sel)sel.value=a.id;
}
function selectCityForFailure(id,fly){
  const a=cityAsset(id);if(!a){toast('این دارایی خطی در دادهٔ شبکه پیدا نشد.');return}
  if(S.impact&&!(S.impact.domain==='city'&&S.impact.lineId===a.id))restoreImpact(true);
  if(!S.impact){S.cityCut=null;S.cityAlt=new Set();S.failed=new Set();S.failedCab=new Set();S.altPath=new Set();S.isoT=new Set();S.directTerm=new Set();S.affectedTerm=new Set();S.hb=new Map();S.show=new Set();S.showCab=null}
  S.cutAsset=a.id;S.sel=a.id;S.selCable=null;
  if(netPanelOpen())openTool('cut');else activateNetPanel('cut');
  renderCutPicked(a.id);setWorkflow(S.impact?3:1);renderInfo();repaintAll();if(fly)zoomTo(byId.get(a.id));updateNetBar('cut');
  toast(`${a.assetType==='service'?'انشعاب':'خط'} ${UTIL_LABEL[a.utility]||''} انتخاب شد؛ «${cutActionLabel(a.id)}» را بزنید.`);
}
function cityImpactDashboard(o){
  const iso=[...o.isolatedNodes],direct=[...o.directNodes],affected=[...o.affectedBuildings],pass=[...o.passBuildings],alt=[...o.altLines];
  const u=UTIL_LABEL[o.utility]||o.utility,a=o.line;
  const v=affected.length||iso.length?{cls:'bad',text:`${nf(iso.length,0)} گره و ${nf(affected.length,0)} ساختمان از سرویس خارج می‌شوند.`}:alt.length?{cls:'ok',text:`این خط در یک حلقهٔ شبکه است؛ سرویس از مسیر جایگزین برقرار می‌ماند.`}:{cls:'warn',text:'اثر سرویسی قابل‌توجهی در توپولوژی موجود شناسایی نشد.'};
  let h=`<div class="impact-verdict ${v.cls}">${v.text}</div>`;
  h+=`<div class="impact-summary"><div class="cell"><small>${a.assetType==='service'?'انشعاب قطع‌شده':'خط قطع‌شده'}</small><b>1</b></div><div class="cell"><small>گره مستقیم</small><b class="wn">${nf(direct.length,0)}</b></div><div class="cell"><small>گره ایزوله</small><b class="${iso.length?'bad':'ok'}">${nf(iso.length,0)}</b></div><div class="cell"><small>ساختمان متأثر</small><b class="${affected.length?'bad':'ok'}">${nf(affected.length,0)}</b></div><div class="cell"><small>ساختمان عبوری</small><b class="pass">${nf(pass.length,0)}</b></div><div class="cell"><small>مسیر جایگزین</small><b class="${alt.length?'alt':'bad'}">${alt.length?nf(alt.length,0)+' خط':'ندارد'}</b></div></div>`;
  h+=`<div class="kv"><span>دارایی مبنا</span><b>${cityAssetTitle(a)}</b></div><div class="kv"><span>شبکه / نوع</span><b>${u} · ${a.assetType==='service'?'انشعاب':(a.subtype||'خط')}</b></div><div class="kv"><span>شناسه</span><b>${a.id}</b></div>`;
  if(direct.length)h+=`<div class="sec"><div class="sec-title">گره‌های مستقیم (${nf(direct.length,0)})</div>`+direct.slice(0,16).map(n=>`<div class="item" ${byId.has(n)?`data-id="${n}"`:''}><b>${cityNodeName(n)}</b><span class="wn">مستقیم</span></div>`).join('')+`</div>`;
  if(iso.length)h+=`<div class="sec"><div class="sec-title">گره‌های غیرقابل دسترس (${nf(iso.length,0)})</div>`+iso.slice(0,20).map(n=>`<div class="item" ${byId.has(n)?`data-id="${n}"`:''}><b>${cityNodeName(n)}</b><span class="bad">ایزوله</span></div>`).join('')+`</div>`;
  if(alt.length)h+=`<div class="sec"><div class="sec-title">مسیر جایگزین فعال (${nf(alt.length,0)})</div>`+alt.slice(0,16).map(id=>`<div class="item" data-line="${id}"><b>${cityAssetTitle(cityAsset(id))}</b><span class="alt">جایگزین</span></div>`).join('')+`</div>`;
  else h+=`<div class="sec"><div class="sec-title">مسیر جایگزین</div><span class="bad">مسیر جایگزینی در توپولوژی این شبکه یافت نشد.</span></div>`;
  if(affected.length)h+=`<div class="sec"><div class="sec-title">ساختمان‌های متأثر (${nf(affected.length,0)})</div>`+affected.slice(0,30).map(b=>`<div class="item" data-id="${b}"><b>${bn(b)}</b><span class="bad">بدون سرویس</span></div>`).join('')+(affected.length>30?`<div class="muted">و ${nf(affected.length-30,0)} مورد دیگر…</div>`:'')+`</div>`;
  if(pass.length)h+=`<div class="sec pass-sec"><div class="sec-title"><i class="pass-dot"></i>ساختمان‌های عبوری — بدون قطع سرویس (${nf(pass.length,0)})</div><div class="muted" style="font-size:10px;margin-bottom:5px">خط از زیر این ساختمان‌ها می‌گذرد، اما سرویس آن‌ها قطع نشده است.</div>`+pass.slice(0,30).map(([b])=>`<div class="item" data-id="${b}"><b>${bn(b)}</b><span class="pass">عبور خط</span></div>`).join('')+(pass.length>30?`<div class="muted">و ${nf(pass.length-30,0)} مورد دیگر…</div>`:'')+`</div>`;
  h+=`<div class="sec warn" style="font-size:10.5px">نتیجه بر اساس توپولوژی و انشعاب‌های ثبت‌شدهٔ شبکهٔ ${u} و مدل داده‌های تأسیسات شهری است.</div>`;
  return h;
}
function impactCityLine(id,fly){
  const a=cityAsset(id);if(!a){toast('دارایی خطی برای تحلیل پیدا نشد.');return}
  const net=cityNet(a.utility);if(!net){toast(`توپولوژی شبکهٔ ${UTIL_LABEL[a.utility]||a.utility} در دسترس نیست.`);return}
  const cutId=a.id,base=cityBfs(net,null),after=cityBfs(net,cutId);
  const isolated=[...base].filter(x=>!after.has(x));
  const isolatedNodes=isolated.filter(x=>!String(x).startsWith('B:'));
  const affectedBuildings=new Set();
  isolated.forEach(x=>{if(String(x).startsWith('B:'))affectedBuildings.add('BL:'+String(x).slice(2))});
  const directNodes=new Set(),addDirect=n=>{if(n&&!String(n).startsWith('B:'))directNodes.add(n)};
  if(a.assetType==='service'){addDirect(a.node);if(a.building)affectedBuildings.add('BL:'+a.building)}
  else{addDirect(a.from);addDirect(a.to)}
  const from=a.assetType==='service'?a.node:a.from,to=a.assetType==='service'?('B:'+a.building):a.to;
  const altRaw=cityAltPath(net,from,to,cutId)||[],altLines=new Set(altRaw.filter(x=>CITY_ASSET.has(x)));
  const pass=a.assetType==='line'?cablePassBuildings({ll:a.geometry||[],ch:[]}):new Map();
  affectedBuildings.forEach(b=>pass.delete(b));
  const hb=new Map();affectedBuildings.forEach(b=>hb.set(b,'#ff3b4b'));pass.forEach((v,b)=>{if(!affectedBuildings.has(b))hb.set(b,PASS_COLOR)});
  const affectedTerm=new Set([...directNodes,...isolatedNodes]);
  S.failed=new Set([a.id]);S.failedCab=new Set();S.altPath=new Set();S.show=new Set();S.showCab=null;S.selCable=null;
  S.isoT=new Set(isolatedNodes);S.directTerm=directNodes;S.affectedTerm=affectedTerm;S.hb=hb;
  S.cityCut={domain:'city',lineId:a.id,line:a,utility:a.utility,isolatedNodes:new Set(isolatedNodes),directNodes,affectedBuildings,passBuildings:pass,altLines,targetAlt:altLines.size>0};
  S.cityAlt=altLines;S.cutAsset=a.id;S.sel=a.id;
  S.impact=Object.assign({},S.cityCut,{baseSize:base.size,afterSize:after.size});
  highlightCable3D();
  if(lastNetTool&&lastNetTool!=='cut')clearNetworkExcept('cut',true);lastNetTool='cut';
  $('imp').innerHTML=cityImpactDashboard(S.impact);bindImpact();renderCutPicked(a.id);setWorkflow(3);repaintAll();
  if(fly!==false)zoomTo(byId.get(a.id));
  if(netPanelOpen())openTool('cut');else activateNetPanel('cut');
  updateNetBar('cut');renderInfo();
  toast(`تحلیل قطع ${UTIL_LABEL[a.utility]||''}: ${nf(isolatedNodes.length,0)} گره ایزوله، ${nf(affectedBuildings.size,0)} ساختمان بدون سرویس، ${nf(pass.size,0)} ساختمان عبوری.`);
}
function selectCutAsset(id,fly){
  if(String(id).startsWith('CAB:'))selectCableForFailure(id,fly);
  else selectCityForFailure(id,fly);
}
function runCut(id){
  const v=id!=null?id:(S.cutAsset||(S.selCable!=null?'CAB:'+S.selCable:null));
  if(!v){toast('ابتدا یک کابل، خط یا لوله را از نقشه، مدل یا فهرست انتخاب کنید.');return}
  if(String(v).startsWith('CAB:'))impactCable(v,false);else impactCityLine(v,false);
}
function showCutAsset(id){
  const v=id!=null?id:S.cutAsset;
  if(v==null)return;
  if(String(v).startsWith('CAB:')){showCable(+String(v).slice(4));return}
  const a=cityAsset(v);if(!a)return;
  S.cutAsset=a.id;S.sel=a.id;S.selCable=null;renderCutPicked(a.id);renderInfo();repaintAll();zoomTo(byId.get(a.id));toast('مسیر دارایی روی نقشه و مدل نمایش داده شد.');
}
function renderCablePicked(i){const rec=CABI.get(+i);const el=$('cutpicked');if(!el)return;if(!rec){el.textContent='دارایی خطی انتخاب نشده است. روی کابل، خط یا لوله در نقشه یا مدل کلیک کنید.';return}
  const eqs=EQUIP.filter(e=>e.conn&&rec.ends.includes(e.conn)),ends=rec.ends.map(nodeLabel).join(' ← '),len=rec.ll.length?nf(totalLonLat(rec.ll),0)+' m':'—';
  el.innerHTML=`<div class="cp-title">${rec.label}</div><div class="cp-meta"><span>شناسه <b>${rec.id}</b></span><span>نوع <b>${KL[rec.kind]||rec.kind}</b></span><span>طول <b>${len}</b></span><span>کانال <b>${nf(rec.ch.length,0)}</b></span><span>تجهیز متصل <b>${nf(eqs.length,0)}</b></span></div><div class="cp-meta" style="margin-top:5px"><span>مبدأ/مقصد <b>${ends}</b></span></div>${rec.noRoute?'<div class="cp-meta" style="margin-top:5px"><span class="warn">مسیر کانال ثبت نشده؛ تحلیل توپولوژیک انجام می‌شود.</span></div>':''}`;
  $('cutb').textContent='قطع کابل و تحلیل';const route=$('cutroute');if(route)route.classList.remove('hidden');const sel=$('cutc');if(sel)sel.value=rec.id}
function selectCableForFailure(i,fly){const rec=(typeof i==='string'&&i.startsWith('CAB:'))?CABI.get(+i.slice(4)):CABI.get(+i);if(!rec){toast('این کابل مسیر ثبت‌شده ندارد.');return}if(S.impact&&(S.impact.domain==='city'||!S.impact.rec||S.impact.rec.i!==rec.i))restoreImpact(true);S.cityCut=null;S.cityAlt=new Set();S.cutAsset=rec.id;if(netPanelOpen())openTool('cut');else activateNetPanel('cut');S.selCable=rec.i;S.sel=rec.id;const sel=$('cutc');if(sel)sel.value=rec.id;highlightCable3D();paintCables();repaintAll();renderCutPicked(rec.id);setWorkflow(1);renderInfo();if(fly)zoomTo(byId.get(rec.id));updateNetBar('cut');toast('کابل انتخاب شد؛ «قطع کابل و تحلیل» را بزنید.')}
function impactVerdict(o){const iso=[...o.isoSet],alt=o.targetAlt?o.targetAlt.length:0;if(iso.length)return{cls:'bad',text:`${nf(iso.length,0)} تجهیز/گره بدون مسیر جایگزین باقی می‌ماند. شبکه در این بخش دچار قطع سرویس است.`};if(alt)return{cls:'ok',text:`سرویس کابل از طریق ${nf(alt,0)} کابل جایگزین برقرار می‌ماند؛ افزونگی شبکه مانع قطع کامل سرویس شده است.`};if(o.directTerm.size)return{cls:'warn',text:'کابل قطع شده و تجهیزات مستقیم متأثرند؛ اما گره ایزوله‌ای در توپولوژی شناسایی نشد.'};return{cls:'warn',text:'اثر شبکه‌ای قابل‌توجهی در توپولوژی موجود شناسایی نشد.'}}
const PASS_COLOR='#a855f7',PASS_BUFFER=.5;
function cablePassBuildings(rec){
  const out=new Map();if(!rec)return out;const route=(rec.ll||[]).filter(p=>Array.isArray(p)&&p.length>=2);
  if(route.length>1){
    const pts=route.map(([lon,lat])=>{const[e,n]=fwd(lon,lat);return[e-E0,n-N0]});
    for(let i=1;i<pts.length;i++){
      const a=pts[i-1],b=pts[i];
      const minx=Math.min(a[0],b[0])-PASS_BUFFER,maxx=Math.max(a[0],b[0])+PASS_BUFFER;
      const miny=Math.min(a[1],b[1])-PASS_BUFFER,maxy=Math.max(a[1],b[1])+PASS_BUFFER;
      BLD.forEach(bd=>{
        if(out.has(bd.id))return;
        if(maxx<bd.bb[0]||minx>bd.bb[2]||maxy<bd.bb[1]||miny>bd.bb[3])return;
        let found=pip(a,bd.pts)||pip(b,bd.pts)||hit(a,b,bd.pts);
        if(!found)for(let j=1;j<bd.pts.length&&!found;j++){if(sd(a,b,bd.pts[j-1],bd.pts[j])<=PASS_BUFFER)found=true}
        if(found)out.set(bd.id,{source:'route',tol:PASS_BUFFER});
      });
    }
  }
  (rec.ch||[]).forEach(id=>{const c=chById.get(id);if(!c)return;(c.bld||[]).forEach(b=>{if(!out.has(b))out.set(b,{source:'channel'})})});
  return out;
}
function impactDashboard(o){const iso=[...o.isoSet],direct=[...o.directTerm],alt=o.targetAlt?o.targetAlt.length:0,v=impactVerdict(o),rows=[...o.affectedBuildings].map(([b,c])=>({b,c})),pass=[...(o.passBuildings||new Map())];let h=`<div class="impact-verdict ${v.cls}">${v.text}</div>`;
  h+=`<div class="impact-summary"><div class="cell"><small>کابل ${o.routeMode==='duct'?'قطع‌شده':'قطعی'}</small><b>${nf(o.failedCab.size,0)}</b></div><div class="cell"><small>تجهیز مستقیم</small><b class="wn">${nf(direct.length,0)}</b></div><div class="cell"><small>گره ایزوله</small><b class="${iso.length?'bad':'ok'}">${nf(iso.length,0)}</b></div><div class="cell"><small>${o.routeMode==='duct'?'کانال قطع‌شده':'کابل هم‌مسیر'}</small><b>${nf(o.routeMode==='duct'?o.cutCh.size:o.shared.size,0)}</b></div><div class="cell"><small>ساختمان متأثر</small><b>${nf(o.affectedBuildings.size,0)}</b></div><div class="cell"><small>ساختمان عبوری</small><b class="pass">${nf(pass.length,0)}</b></div><div class="cell"><small>مسیر جایگزین</small><b class="${alt?'alt':'bad'}">${alt?nf(alt,0)+' کابل':'ندارد'}</b></div><div class="cell"><small>سرویس درگیر</small><b>${nf(o.failedCab.size+iso.length,0)}</b></div><div class="cell"><small>مسیر داکت جایگزین</small><b class="${o.targetPhys?'ok':'bad'}">${o.targetPhys?'دارد':'ندارد'}</b></div></div>`;
  h+=`<div class="kv"><span>کابل مبنا</span><b>${o.rec.label}</b></div><div class="kv"><span>نوع / طول</span><b>${KL[o.rec.kind]||o.rec.kind} · ${o.rec.ll.length?nf(totalLonLat(o.rec.ll),0)+' m':'—'}</b></div><div class="kv"><span>کانال‌های ${o.routeMode==='duct'?'قطع‌شده':'مسیر'}</span><b>${nf(o.cutCh.size,0)}</b></div>`;
  if(direct.length)h+=`<div class="sec"><div class="sec-title">تجهیزات مستقیماً متأثر (${nf(direct.length,0)})</div>`+direct.slice(0,12).map(n=>`<div class="item" ${byId.has(n)?`data-id="${n}"`:''}><b>${nodeLabel(n)}</b><span class="wn">مستقیم</span></div>`).join('')+`</div>`;
  if(iso.length)h+=`<div class="sec"><div class="sec-title">تجهیزات غیرقابل دسترس (${nf(iso.length,0)})</div>`+iso.slice(0,16).map(n=>`<div class="item" ${byId.has(n)?`data-id="${n}"`:''}><b>${nodeLabel(n)}</b><span class="bad">ایزوله</span></div>`).join('')+`</div>`;
  if(o.targetAlt&&o.targetAlt.length)h+=`<div class="sec"><div class="sec-title">مسیر جایگزین فعال (${nf(o.targetAlt.length,0)})</div>`+o.targetAlt.map(j=>`<div class="item" data-cab="${j}"><b>${CABI.get(j)?.label||j}</b><span class="alt">جایگزین</span></div>`).join('')+`</div>`;
  else h+=`<div class="sec"><div class="sec-title">مسیر جایگزین</div><span class="bad">مسیر جایگزینی در توپولوژی کابل یافت نشد.</span></div>`;
  if(o.altRows&&o.altRows.length)h+=`<div class="sec"><div class="sec-title">${o.routeMode==='duct'?'کابل‌های قطع‌شده':'کابل‌های هم‌مسیر در معرض ریسک'} (${nf(o.altRows.length,0)})</div>`+o.altRows.slice(0,12).map(x=>`<div class="item" data-cab="${x.r.i}"><b>${x.r.label}</b><span class="${x.alt?'ok':'wn'}">${x.alt?'قابل بازمسیریابی':'بدون جایگزین'}</span></div>`).join('')+(o.altRows.length>12?`<div class="muted">و ${nf(o.altRows.length-12,0)} مورد دیگر…</div>`:'')+`</div>`;
  if(rows.length)h+=`<div class="sec"><div class="sec-title">ساختمان‌های متأثر (${nf(rows.length,0)})</div>`+rows.slice(0,30).map(x=>`<div class="item" data-id="${x.b}"><b>${bn(x.b)}</b><span class="${x.c==='#ff3b4b'?'bad':'wn'}">${x.c==='#ff3b4b'?'ایزوله':'تحت تأثیر'}</span></div>`).join('')+(rows.length>30?`<div class="muted">و ${nf(rows.length-30,0)} مورد دیگر…</div>`:'')+`</div>`;
  if(pass.length)h+=`<div class="sec pass-sec"><div class="sec-title"><i class="pass-dot"></i>ساختمان‌های عبوری — بدون قطع سرویس (${nf(pass.length,0)})</div><div class="muted" style="font-size:10px;margin-bottom:5px">کابل از زیر این ساختمان‌ها می‌گذرد، اما سرویس آن‌ها قطع نشده است.</div>`+pass.slice(0,30).map(x=>`<div class="item" data-id="${x[0]}"><b>${bn(x[0])}</b><span class="pass">عبور کابل</span><small class="muted">${x[1]&&x[1].source==='route'?'مسیر کابل':'کانال'}</small></div>`).join('')+(pass.length>30?`<div class="muted">و ${nf(pass.length-30,0)} مورد دیگر…</div>`:'')+`</div>`;
  if(o.failedCab && [...o.failedCab].some(j=>CABI.get(j)?.sim))h+=`<div class="sec warn" style="font-size:10.5px">بخشی از مسیرها بر پایهٔ مدل شبکه است؛ نتیجه برای نمایش سناریو معتبر است، نه سند فنی نهایی.</div>`;
  return h}
function bindImpact(){const el=$('imp');el.querySelectorAll('[data-cab]').forEach(d=>d.onclick=()=>{S.selCable=+d.dataset.cab;S.sel='CAB:'+S.selCable;select(S.sel,true)});el.querySelectorAll('[data-line]').forEach(d=>d.onclick=()=>{const f=byId.get(d.dataset.line);if(f)zoomTo(f)});el.querySelectorAll('[data-id]').forEach(d=>d.onclick=()=>select(d.dataset.id,true))}
function impactCable(i,fly){if(typeof i==='string')i=+String(i).replace(/^CAB:/,'');const rec=CABI.get(i);if(!rec){toast('این کابل مسیر ثبت‌شده ندارد.');return}
  const failedCab=new Set([i]),shared=new Set();rec.ch.forEach(ch=>(usage.get(ch)||[]).forEach(j=>{if(j!==i)shared.add(j)}));
  const full=cableGraph(),root=maxDegreeNode(full)||'TM:24extda',base=bfsNodes(full,root),afterAdj=cableGraph(failedCab),after=bfsNodes(afterAdj,root);
  const isolated=[...base].filter(n=>!after.has(n)),isolatedTerms=isolated.filter(n=>byId.has(n)),isoSet=new Set(isolatedTerms);
  const directTerm=new Set(rec.ends.filter(n=>n&&byId.has(n)));
  const affectedTerm=new Set([...directTerm,...isolated]);
  const altRows=[...shared].map(j=>{const r=CABI.get(j);return r?{r,alt:altCablePath(r,failedCab)}:null}).filter(Boolean);
  const targetAlt=altCablePath(rec,failedCab),cutCh=new Set(rec.ch),targetPhys=reach(rec.ends[0],rec.ends[1],cutCh);
  const affectedBuildings=new Map();affectedTerm.forEach(n=>{const tb=TB.get(n);if(tb)affectedBuildings.set(tb.b,isoSet.has(n)?'#ff3b4b':'#ff8c1a')});
  const passBuildings=cablePassBuildings(rec);passBuildings.forEach((_,b)=>{if(affectedBuildings.has(b))passBuildings.delete(b)});
  const hb=new Map(affectedBuildings);passBuildings.forEach((_,b)=>hb.set(b,PASS_COLOR));
  S.failed=new Set();S.failedCab=failedCab;S.altPath=new Set(targetAlt||[]);S.isoT=isoSet;S.directTerm=directTerm;S.affectedTerm=affectedTerm;S.hb=hb;S.show=new Set(rec.ch);S.showCab=i;S.selCable=i;S.sel=rec.id;S.cutAsset=rec.id;S.cityCut=null;S.cityAlt=new Set();highlightCable3D();S.impact={domain:'telecom',rec,affectedTerm,isolated:isolatedTerms,directTerm,isoSet,altRows,failedCab,cutCh,shared,targetAlt,targetPhys,root,passBuildings,affectedBuildings};
  if(lastNetTool&&lastNetTool!=='cut')clearNetworkExcept('cut',true);lastNetTool='cut';$('imp').innerHTML=impactDashboard({rec,failedCab,cutCh,isoSet,directTerm,affectedBuildings,passBuildings,altRows,targetAlt,shared,targetPhys,routeMode:'cable'});bindImpact();renderCutPicked(rec.id);setWorkflow(3);repaintAll();if(fly!==false)zoomTo(byId.get(rec.id));if(netPanelOpen())openTool('cut');else activateNetPanel('cut');updateNetBar('cut');renderInfo();toast(`تحلیل قطع: ${nf(isoSet.size,0)} گره ایزوله، ${nf(directTerm.size,0)} تجهیز مستقیم، ${nf(passBuildings.size,0)} ساختمان عبوری.`)}
function impactRoute(i,fly){if(typeof i==='string')i=+String(i).replace(/^CAB:/,'');const rec=CABI.get(i);if(!rec){toast('این کابل مسیر ثبت‌شده ندارد.');return}
  const cutCh=new Set(rec.ch),failedCab=new Set([i]);rec.ch.forEach(ch=>(usage.get(ch)||[]).forEach(j=>failedCab.add(j)));
  const full=cableGraph(),root=maxDegreeNode(full)||'TM:24extda',base=bfsNodes(full,root),afterAdj=cableGraph(failedCab),after=bfsNodes(afterAdj,root);
  const isolated=[...base].filter(n=>!after.has(n)),isolatedTerms=isolated.filter(n=>byId.has(n)),isoSet=new Set(isolatedTerms);
  const directTerm=new Set();failedCab.forEach(j=>{const r=CABI.get(j);if(r)r.ends.forEach(n=>n&&directTerm.add(n))});
  const affectedTerm=new Set([...directTerm,...isolated]);
  const altRows=[...failedCab].map(j=>{const r=CABI.get(j);return r?{r,alt:altCablePath(r,failedCab)}:null}).filter(Boolean);
  const affectedBuildings=new Map();affectedTerm.forEach(n=>{const tb=TB.get(n);if(tb)affectedBuildings.set(tb.b,isoSet.has(n)?'#ff3b4b':'#ff8c1a')});
  const passBuildings=cablePassBuildings(rec);passBuildings.forEach((_,b)=>{if(affectedBuildings.has(b))passBuildings.delete(b)});
  const hb=new Map(affectedBuildings);passBuildings.forEach((_,b)=>hb.set(b,PASS_COLOR));
  S.failed=cutCh;S.failedCab=failedCab;S.altPath=new Set();S.isoT=isoSet;S.directTerm=directTerm;S.affectedTerm=affectedTerm;S.hb=hb;S.show=new Set();S.showCab=i;S.selCable=i;S.sel=rec.id;S.cutAsset=rec.id;S.cityCut=null;S.cityAlt=new Set();highlightCable3D();S.impact={domain:'telecom',route:true,rec,affectedTerm,isolated:isolatedTerms,altRows,failedCab,cutCh,shared:failedCab,targetAlt:null,root,passBuildings,affectedBuildings};
  if(lastNetTool&&lastNetTool!=='cut')clearNetworkExcept('cut',true);lastNetTool='cut';$('imp').innerHTML=impactDashboard({rec,failedCab,cutCh,isoSet,directTerm,affectedBuildings,passBuildings,altRows,targetAlt:null,shared:failedCab,targetPhys:false,routeMode:'duct'});bindImpact();renderCutPicked(rec.id);setWorkflow(3);repaintAll();if(fly!==false)zoomTo(byId.get(rec.id));if(netPanelOpen())openTool('cut');else activateNetPanel('cut');updateNetBar('cut');renderInfo();toast(`قطع مسیر داکت: ${nf(failedCab.size,0)} کابل قطع، ${nf(isoSet.size,0)} گره ایزوله، ${nf(passBuildings.size,0)} ساختمان عبوری.`)}
function focusImpact(){if(!S.impact){toast('ابتدا یک دارایی خطی را قطع و تحلیل کنید.');return}const pts=[];if(S.impact.domain==='city'&&S.impact.line&&S.impact.line.geometry)S.impact.line.geometry.forEach(p=>pts.push(p));else if(S.impact.rec&&S.impact.rec.ll)S.impact.rec.ll.forEach(p=>pts.push(p));if(S.impact.domain==='city'&&S.impact.altLines)S.impact.altLines.forEach(id=>{const a=cityAsset(id);if(a&&a.geometry)a.geometry.forEach(p=>pts.push(p))});S.affectedTerm.forEach(n=>{const f=byId.get(n);if(f&&f.geometry){const g=f.geometry.coordinates;pts.push(g)}});S.hb.forEach((c,b)=>{const bd=BLD.find(x=>x.id===b);if(bd){const ll=loc2ll(bd.cen[0],-bd.cen[1]);pts.push(ll)}});if(!pts.length)return;const lons=pts.map(p=>p[0]),lats=pts.map(p=>p[1]),minx=Math.min(...lons),maxx=Math.max(...lons),miny=Math.min(...lats),maxy=Math.max(...lats),center=[(minx+maxx)/2,(miny+maxy)/2],pad=.0015;SY.lastSource='map';if(mode!=='3d')map.fitBounds([[minx-pad,miny-pad],[maxx+pad,maxy+pad]],{padding:40,duration:650});if(mode==='3d'||!$('sync').checked){const dLat=Math.max((maxy-miny)*111320,120),dLon=Math.max((maxx-minx)*111320*Math.cos(center[1]*Math.PI/180),120),span=Math.max(dLat,dLon);const z=SY.zoomForDistance(center[1],span/(2*Math.tan(cam.fov*Math.PI/360)),SY.viewHeight());SY.applyCamera(center,z,map.getBearing())}toast('تمرکز روی المان‌های متأثر انجام شد.')}
function showAltRoutes(){if(S.cityAlt&&S.cityAlt.size){const pts=[];S.cityAlt.forEach(id=>{const a=cityAsset(id);if(a&&a.geometry)a.geometry.forEach(p=>pts.push(p))});if(!pts.length){toast('مسیر جایگزین هندسی ندارد.');return}const lons=pts.map(p=>p[0]),lats=pts.map(p=>p[1]),minx=Math.min(...lons),maxx=Math.max(...lons),miny=Math.min(...lats),maxy=Math.max(...lats),center=[(minx+maxx)/2,(miny+maxy)/2],pad=.0015;SY.lastSource=mode==='3d'?'3d':'map';if(mode!=='3d')map.fitBounds([[minx-pad,miny-pad],[maxx+pad,maxy+pad]],{padding:40,duration:650});if(mode==='3d'||!$('sync').checked){const span=Math.max((maxy-miny)*111320,(maxx-minx)*111320*Math.cos(center[1]*Math.PI/180));SY.applyCamera(center,SY.zoomForDistance(center[1],Math.max(span,200)/(2*Math.tan(cam.fov*Math.PI/360)),SY.viewHeight()),map.getBearing())}repaintAll();toast('مسیرهای جایگزین فعال با رنگ آبی نمایش داده شدند.');return}
  if(!S.altPath||!S.altPath.size){toast('مسیر جایگزین فعالی وجود ندارد.');return}const rec=[...S.altPath].map(i=>CABI.get(i)).filter(r=>r&&r.ll.length);if(!rec.length){toast('مسیر جایگزین هندسی ندارد.');return}const pts=rec.flatMap(r=>r.ll);const lons=pts.map(p=>p[0]),lats=pts.map(p=>p[1]),minx=Math.min(...lons),maxx=Math.max(...lons),miny=Math.min(...lats),maxy=Math.max(...lats),center=[(minx+maxx)/2,(miny+maxy)/2],pad=.0015;SY.lastSource=mode==='3d'?'3d':'map';if(mode!=='3d')map.fitBounds([[minx-pad,miny-pad],[maxx+pad,maxy+pad]],{padding:40,duration:650});if(mode==='3d'||!$('sync').checked){const span=Math.max((maxy-miny)*111320,(maxx-minx)*111320*Math.cos(center[1]*Math.PI/180));SY.applyCamera(center,SY.zoomForDistance(center[1],Math.max(span,200)/(2*Math.tan(cam.fov*Math.PI/360)),SY.viewHeight()),map.getBearing())}paintCables();hi2d();toast('مسیرهای جایگزین فعال با رنگ آبی نمایش داده شدند.')}
function restoreImpact(silent){S.failed=new Set();S.failedCab=new Set();S.altPath=new Set();S.isoT=new Set();S.directTerm=new Set();S.affectedTerm=new Set();S.hb=new Map();S.show=new Set();S.showCab=null;S.selCable=null;S.cutAsset=null;S.cityCut=null;S.cityAlt=new Set();if(String(S.sel||'').startsWith('CAB:')||CITY_ASSET.has(String(S.sel||'')))S.sel=null;S.impact=null;$('imp').textContent='—';$('cutpicked').textContent='دارایی خطی انتخاب نشده است. روی کابل، خط یا لوله در نقشه یا مدل کلیک کنید.';$('cutb').textContent='قطع و تحلیل شبکه';$('cutroute')&&$('cutroute').classList.remove('hidden');setWorkflow(0);highlightCable3D();repaintAll();renderInfo();updateNetBar();if(!silent)toast('شبکه به وضعیت عادی برگشت.')}

/* ---------- network tracing ---------- */
function traceNodeFor(id){if(!id)return null;if(String(id).startsWith('EQ:')){const e=EQI.get(id);return e?e.conn:null}if(String(id).startsWith('CAB:')){const r=CABI.get(+String(id).slice(4));return r?r.ends[0]:null}if(String(id).startsWith('TM:'))return id;return null}
function traceNetwork(node){if(!node){toast('ابتدا یک تجهیز یا ترمینال انتخاب کنید.');return}
  const adj=cableGraph(),root=maxDegreeNode(adj)||'TM:24extda',base=bfsNodes(adj,root);
  if(!base.has(node)){toast('این گره در مؤلفهٔ متصل به مرکز شبکه نیست.');return}
  const parent=new Map(),seen=new Set([root]),q=[root];while(q.length){const x=q.shift();(adj.get(x)||[]).forEach(([y,ci])=>{if(!seen.has(y)){seen.add(y);parent.set(y,{p:x,ci});q.push(y)}})}
  const up=[];let x=node;while(x!==root){const p=parent.get(x);if(!p)break;up.push(p.ci);x=p.p}
  const children=new Map();parent.forEach((v,k)=>{if(!children.has(v.p))children.set(v.p,[]);children.get(v.p).push({n:k,ci:v.ci})});
  const down=[],stack=[...(children.get(node)||[])];while(stack.length){const z=stack.pop();down.push(z.ci);(children.get(z.n)||[]).forEach(c=>stack.push(c))}
  const baseCables=new Set([...up,...down]),nodes=new Set([node,root]);baseCables.forEach(i=>{const r=CABI.get(i);if(r)r.ends.forEach(n=>n&&nodes.add(n))});
  const extra=[];CAB.forEach(r=>{if(r.ends.some(n=>n&&nodes.has(n))&&!baseCables.has(r.i)&&!extra.includes(r.i))extra.push(r.i)});
  const visualExtra=extra.slice(0,16),cables=new Set([...baseCables,...visualExtra]);visualExtra.forEach(i=>{const r=CABI.get(i);if(r)r.ends.forEach(n=>n&&nodes.add(n))});
  S.trace={node,cables,nodes,up,down,extra,root};if(netPanelOpen())openTool('trace');else activateNetPanel('trace');renderTracePanel();repaintAll();updateNetBar('trace');toast(`ردیابی شبکه: ${nf(up.length,0)} کابل بالادست، ${nf(down.length,0)} کابل پایین‌دست، ${nf(extra.length,0)} کابل مرتبط.`)}
function traceSelected(){if(!S.sel){toast('ابتدا یک تجهیز، ترمینال یا کابل انتخاب کنید.');return}const n=traceNodeFor(S.sel);if(!n){toast('برای این عارضه گره شبکه‌ای قابل ردیابی نیست.');return}traceNetwork(n)}
function renderTracePanel(){const info=$('traceInfo'),list=$('traceList');if(!S.trace.node){info.innerHTML='<span class="muted">یک تجهیز/ترمینال انتخاب کنید و «ردیابی انتخاب» را بزنید.</span>';list.innerHTML='';return}
  const t=S.trace,reach=[...t.nodes].filter(n=>byId.has(n)).length;info.innerHTML=`<div class="kv"><span>گره انتخابی</span><b>${nodeLabel(t.node)}</b></div><div class="kv"><span>مرکز شبکه</span><b>${nodeLabel(t.root)}</b></div><div class="kv"><span>کابل بالادست</span><b>${nf(t.up.length,0)}</b></div><div class="kv"><span>کابل پایین‌دست</span><b>${nf(t.down.length,0)}</b></div><div class="kv"><span>کابل مرتبط/افزونگی</span><b>${nf((t.extra||[]).length,0)}</b></div><div class="kv"><span>گره‌های مرتبط</span><b>${nf(reach,0)}</b></div>`;
  const row=(r,tag)=>`<div data-cab="${r.i}"><b>${r.label}</b><span class="res-meta">${tag}</span></div>`;let h='';if(t.up.length)h+=`<div class="trace-branch"><b>مسیر بالادست تا مرکز</b><div class="res">`+t.up.map(i=>CABI.get(i)).filter(Boolean).map(r=>row(r,'بالادست')).join('')+'</div></div>';if(t.down.length)h+=`<div class="trace-branch"><b>شاخه‌های پایین‌دست</b><div class="res">`+t.down.slice(0,40).map(i=>CABI.get(i)).filter(Boolean).map(r=>row(r,'پایین‌دست')).join('')+(t.down.length>40?`<div class="muted">و ${nf(t.down.length-40,0)} کابل دیگر…</div>`:'')+'</div></div>';if(t.extra&&t.extra.length)h+=`<div class="trace-branch"><b>کابل‌های مرتبط / افزونگی</b><div class="res">`+t.extra.slice(0,30).map(i=>CABI.get(i)).filter(Boolean).map(r=>row(r,'مرتبط')).join('')+(t.extra.length>30?`<div class="muted">و ${nf(t.extra.length-30,0)} کابل دیگر…</div>`:'')+'</div></div>';list.innerHTML=h||'<span class="muted">کابل مرتبطی یافت نشد.</span>';list.querySelectorAll('[data-cab]').forEach(d=>d.onclick=()=>select('CAB:'+d.dataset.cab,true))}
function clearTrace(silent){S.trace={node:null,cables:new Set(),nodes:new Set(),up:[],down:[],extra:[]};renderTracePanel();repaintAll();updateNetBar();if(!silent)toast('ردیابی شبکه پاک شد.')}
function focusTrace(){if(!S.trace.cables.size){toast('ابتدا شبکه را ردیابی کنید.');return}const recs=[...S.trace.cables].map(i=>CABI.get(i)).filter(r=>r&&r.ll.length);if(!recs.length)return;const pts=recs.flatMap(r=>r.ll),lons=pts.map(p=>p[0]),lats=pts.map(p=>p[1]),minx=Math.min(...lons),maxx=Math.max(...lons),miny=Math.min(...lats),maxy=Math.max(...lats),center=[(minx+maxx)/2,(miny+maxy)/2],pad=.0015;SY.lastSource=mode==='3d'?'3d':'map';if(mode!=='3d')map.fitBounds([[minx-pad,miny-pad],[maxx+pad,maxy+pad]],{padding:40,duration:650});if(mode==='3d'||!$('sync').checked){const span=Math.max((maxy-miny)*111320,(maxx-minx)*111320*Math.cos(center[1]*Math.PI/180));SY.applyCamera(center,SY.zoomForDistance(center[1],Math.max(span,200)/(2*Math.tan(cam.fov*Math.PI/360)),SY.viewHeight()),map.getBearing())}toast('تمرکز روی مسیر ردیابی انجام شد.')}

/* ---------- feature documents (P&ID, PDF, images) ---------- */
let DOC_CACHE=(window.SAMPLE_DOCS||[]).slice();
const DOC_DB='foolad-docs-v1';
function dataURLtoBlob(dataURL){const p=String(dataURL).split(','),mime=(p[0].match(/:(.*?);/)||[])[1]||'application/octet-stream',bin=atob(p[1]||''),arr=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)arr[i]=bin.charCodeAt(i);return new Blob([arr],{type:mime})}
function idbOpen(){return new Promise((res,rej)=>{let r;try{r=indexedDB.open(DOC_DB,1)}catch(e){rej(e);return}r.onupgradeneeded=()=>{const db=r.result;if(!db.objectStoreNames.contains('docs'))db.createObjectStore('docs',{keyPath:'key'})};r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
async function idbAll(){const db=await idbOpen();return await new Promise((res,rej)=>{const q=db.transaction('docs','readonly').objectStore('docs').getAll();q.onsuccess=()=>res(q.result||[]);q.onerror=()=>rej(q.error)})}
async function idbPut(rec){const db=await idbOpen();return await new Promise((res,rej)=>{const q=db.transaction('docs','readwrite').objectStore('docs').put(rec);q.onsuccess=()=>res();q.onerror=()=>rej(q.error)})}
async function idbDel(key){const db=await idbOpen();return await new Promise((res,rej)=>{const q=db.transaction('docs','readwrite').objectStore('docs').delete(key);q.onsuccess=()=>res();q.onerror=()=>rej(q.error)})}
function docsFor(f){if(!f)return[];const p=f.properties||{},id=f.id,name=p.name||'';return DOC_CACHE.filter(d=>(d.targetId&&d.targetId===id)||(d.targetName&&d.targetName===name)).sort((a,b)=>(a.category==='P&ID'?0:1)-(b.category==='P&ID'?0:1)||(b.builtin?1:0)-(a.builtin?1:0)||String(a.title||'').localeCompare(String(b.title||''),'fa'))}
function fmtBytes(n){n=+n||0;if(n<1024)return n+' B';if(n<1048576)return (n/1024).toFixed(1)+' KB';return (n/1048576).toFixed(2)+' MB'}
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function docsPanelHTML(f){const docs=docsFor(f);return `<div class="docs-panel"><div class="docs-head"><div><b>مستندات و پیوست‌ها</b><small>${nf(docs.length,0)} سند · PDF و تصویر</small></div><label class="doc-add">+ افزودن مستند<input id="docUpload" type="file" accept="application/pdf,image/*" multiple></label></div><div class="docs-list">`+(docs.length?docs.map(d=>{const pdf=(d.mime||'').includes('pdf');return `<div class="doc-item"><span class="doc-ico ${pdf?'pdf':'img'}">${pdf?'PDF':'IMG'}</span><div class="doc-main"><b>${esc(d.title)}</b><small>${esc(d.category||'')} · ${fmtBytes(d.size)} · ${d.builtin?'نمونه':'کاربر'}</small></div><div class="doc-actions"><button data-doc-open="${esc(d.key)}">بازکردن</button>${d.builtin?'':`<button data-doc-del="${esc(d.key)}" class="doc-del">حذف</button>`}</div></div>`}).join(''):'<div class="doc-empty">برای این عارضه مستندی پیوست نشده است.</div>')+`</div><p class="hint">فایل‌های PDF و تصویری (حداکثر ۲۰ مگابایت) پشتیبانی می‌شوند. پیوست‌های کاربر در مرورگر ذخیره می‌شوند.</p></div>`}
function openDoc(key){const d=DOC_CACHE.find(x=>x.key===key);if(!d)return;let url='';try{if(d.blob)url=URL.createObjectURL(d.blob);else if(d.data){const b=dataURLtoBlob(d.data);url=URL.createObjectURL(b)}else if(d.url)url=d.url}catch(_){}if(!url){toast('فایل قابل بازکردن نیست.');return}const w=window.open(url,'_blank');if(!w)toast('مرورگر بازکردن پنجرهٔ جدید را مسدود کرد.');if(url.startsWith('blob:'))setTimeout(()=>{try{URL.revokeObjectURL(url)}catch(_){}},120000)}
async function deleteDoc(key){const d=DOC_CACHE.find(x=>x.key===key);if(!d||d.builtin)return;try{await idbDel(key)}catch(_){}DOC_CACHE=DOC_CACHE.filter(x=>x.key!==key);renderInfo();toast('مستند حذف شد.')}
async function addDocs(f,files){const list=[...files];if(!list.length)return;let n=0,fail=0;for(const file of list){let mime=file.type||'';if(!mime){const ext=(file.name.split('.').pop()||'').toLowerCase();mime=ext==='pdf'?'application/pdf':['png','jpg','jpeg','webp','gif'].includes(ext)?'image/'+(ext==='jpg'?'jpeg':ext):''}if(!(mime==='application/pdf'||mime.startsWith('image/'))){toast('فقط فایل PDF یا تصویر مجاز است: '+file.name);continue}if(file.size>20*1024*1024){toast('حجم فایل بیش از ۲۰ مگابایت است: '+file.name);continue}const rec={key:'U:'+Date.now()+':'+Math.random().toString(36).slice(2),targetId:f.id,targetName:(f.properties||{}).name||'',title:file.name,category:mime==='application/pdf'?'PDF':'تصویر',mime,size:file.size,created:Date.now(),builtin:false,blob:file};try{await idbPut(rec)}catch(_){fail++}DOC_CACHE.push(rec);n++}if(n){renderInfo();toast(`${n} مستند پیوست شد${fail?' (برخی فقط در این نشست ذخیره شدند)':''}.`)}}
async function initDocs(){try{const rows=await idbAll();let add=0;rows.forEach(r=>{if(!DOC_CACHE.some(d=>d.key===r.key)){DOC_CACHE.push({...r,builtin:false});add++}});if(add&&S.sel)renderInfo()}catch(_){/* IndexedDB unavailable: keep session-only uploads */}}
function bindDocs(f){const up=$('docUpload');if(up)up.onchange=()=>{const fs=[...up.files];up.value='';addDocs(f,fs)};document.querySelectorAll('[data-doc-open]').forEach(b=>b.onclick=()=>openDoc(b.dataset.docOpen));document.querySelectorAll('[data-doc-del]').forEach(b=>b.onclick=()=>deleteDoc(b.dataset.docDel))}

/* ---------- identify / info ---------- */
const R=(k,v,w)=>`<tr><td>${k}</td><td>${v==null||v===''?'<span class="warn">در داده نیست</span>':v}${w||''}</td></tr>`,fm=(v,u='')=>typeof v==='number'?nf(v,2)+u:v;
let curTab=0;
function info(f){const p=f.properties,k=p.kind,gz=+$('gz').value;let g,t,s,n,chips,badge='',badgeClass='';
  if(window.P3&&P3.infoFor){const pi=P3.infoFor(f);if(pi)return pi;}
  if(window.JAY&&JAY.info){const ci=JAY.info(f);if(ci)return ci;}
  if(k==='building'){const b=BLD.find(x=>x.id===f.id);if(!b)return null;const uc=new Set();b.under.forEach(id=>(usage.get(id)||[]).forEach(i=>uc.add(i)));badge='ساختمان · '+(b.src==='OSM'?'OpenStreetMap':'مدل محلی');badgeClass=b.src==='OSM'?'ok':'wn';
    chips=[['نوع',btype(b)],['ارتفاع',fm(b.h,' m')+(b.hs==='OSM'?'':' (فرضی)')],['مساحت',fm(Math.round(b.a),' m²')],['کانال زیر ساختمان',nf(b.under.length,0)]];
    g=R('شناسه',b.id)+R('نام',p.name)+R('منبع',b.src==='OSM'?'OpenStreetMap':'مدل محلی')+R('وضعیت عملیاتی',simS(f.id))+R('تاریخ نصب',simD(f.id))+R('واحد مسئول',simU(f.id));t=R('نوع',btype(b))+R('ارتفاع',fm(b.h,' m'),b.hs==='OSM'?'':' <small class="warn">فرضی</small>')+R('مساحت',fm(Math.round(b.a),' m²'));
    s=R('مرکز UTM',`E ${(b.cen[0]+E0).toFixed(1)} / N ${(b.cen[1]+N0).toFixed(1)}`);n=R('ترمینال‌های داخل/نزدیک',b.terms.map(bn).join('، ')||'—')+R('کانال‌های زیر ساختمان',b.under.slice(0,15).map(bn).join('، ')||'—')+R('تعداد کابل‌های عبوری',nf(uc.size,0))+R('کابل‌ها',[...uc].slice(0,6).map(i=>cableLabel(D.cables[i])).join('<br>')||'—')}
  else if(k==='cable'){const rec=CABI.get(+p.cable_index);if(!rec)return null;const c=rec.c,alt=S.failedCab.size?altCablePath(rec,S.failedCab):null;badge=`کابل ${KL[c.kind]||c.kind}`;badgeClass=S.failedCab.has(rec.i)?'bd':'ok';
    chips=[['نوع',KL[c.kind]||c.kind],['کانال مسیر',nf(rec.ch.length,0)],['طول ثبت‌شده',c.length_m?fm(c.length_m,' m'):null],['وضعیت',S.failedCab.has(rec.i)?'قطع (تحلیل)':'عادی']];
    g=R('شناسه',rec.id)+R('شناسه کابل',c.cable_id)+R('کد کابل',c.code)+R('نوع',KL[c.kind]||c.kind)+R('منبع مسیر',c._sim?'مدل':'داده واقعی')+R('وضعیت',S.failedCab.has(rec.i)?'<span class="bad">قطع / متأثر</span>':'<span class="ok">عادی</span>');
    t=R('مشخصات',c.cable_type||c.model)+R('تعداد کر/زوج',c.cores||c.pairs)+R('طول',c.length_m?fm(c.length_m,' m'):null)+R('تعداد کانال مسیر',nf(rec.ch.length,0))+R('عمق متوسط',rec.ch.length?fm(rec.ch.map(id=>chById.get(id)?.depth).filter(v=>v!=null).reduce((a,b)=>a+b,0)/Math.max(1,rec.ch.filter(id=>chById.get(id)?.depth!=null).length),' m'):null);
    s=R('ابتدا',c.start)+R('انتها',c.end)+R('ترمینال مبدأ',nodeLabel(rec.ends[0]))+R('ترمینال مقصد',nodeLabel(rec.ends[1]))+R('طول مسیر هندسی',rec.ll.length?fm(totalLonLat(rec.ll),' m'):null);
    const bset=new Set([...cablePassBuildings(rec).keys()]);
    n=R('کانال‌های مسیر',rec.ch.slice(0,10).map(id=>chById.get(id)?.p?.name||id).join('، ')+(rec.ch.length>10?` و ${nf(rec.ch.length-10,0)} مورد`:'')||'—')+R('ساختمان‌های عبوری',bset.size?[...bset].slice(0,8).map(bn).join('، '):'—')+R('کابل‌های هم‌مسیر',nf((()=>{const q=new Set(rec.ch.flatMap(id=>usage.get(id)||[]));q.delete(rec.i);return q.size})(),0))+R('مسیر جایگزین',alt?alt.length+' کابل':'—')+R('اثر قطع',S.failedCab.has(rec.i)?'<span class="bad">این کابل در تحلیل قطع متأثر است</span>':'—')}
  else if(k==='equipment'){const eq=EQI.get(f.id);if(!eq)return null;const cc=conns(eq.conn||'');badge=EQT[eq.type]||'تجهیز';badgeClass=eq.status===0?'ok':eq.status===1?'wn':'bd';
    chips=[['نوع',EQT[eq.type]||eq.type],['وضعیت',STN[eq.status]],['ارتفاع',fm(eq.h,' m')],['اتصال',eq.conn?nodeLabel(eq.conn):'—']];
    g=R('شناسه',eq.id)+R('نام',eq.name)+R('نوع',EQT[eq.type]||eq.type)+R('وضعیت',simS(eq.id))+R('منبع', 'مدل سه‌بعدی')+R('تاریخ نصب',simD(eq.id))+R('واحد مسئول',simU(eq.id));
    t=R('ارتفاع سازه',fm(eq.h,' m'))+R('مدل',EQT[eq.type]||eq.type)+R('ظرفیت سرویس',eq.type==='tower'?'۳ سکتور / ۱۲ کریر':'—')+R('منبع تغذیه','برق اضطراری + UPS');
    s=R('موقعیت UTM',`E ${(eq.x+E0).toFixed(1)} / N ${(-eq.z+N0).toFixed(1)}`)+R('ارتفاع زمین',fm(gE(eq.x+E0,-eq.z+N0),' m'))+R('ارتفاع نصب',fm(eq.y,' m'))+R('ساختمان/محل',eq.conn?tbName(eq.conn):'—');
    n=R('ترمینال مرتبط',eq.conn?nodeLabel(eq.conn):'—')+R('کانال‌های متصل',cc.slice(0,6).map(x=>x.properties.name).join('، ')||'—')+R('کابل‌های عبوری',nf((eq.cables&&eq.cables.length?eq.cables:(cabAt.get(eq.conn)||[])).length,0))+R('وضعیت شبکه',eq.conn&&S.isoT.has(eq.conn)?'<span class="bad">ایزوله در تحلیل قطع</span>':eq.conn&&S.affectedTerm.has(eq.conn)?'<span class="wn">تحت تأثیر</span>':'<span class="ok">عادی</span>')}
  else if(k==='channel'){const c=chById.get(f.id),u=usage.get(f.id)||[];badge='کانال · '+(p.channel_type||'—');
    chips=[['تعداد داکت',p.n_ducts],['تیپ چیدمان',p.layout],['عمق',c&&c.depthKnown?fm(c.depth,' m'):null],['طول (خط مستقیم)',c?fm(c.len,' m'):null]];
    g=R('شناسه',p.asset_id)+R('نام',p.name)+R('وضعیت عملیاتی',simS(f.id))+R('تاریخ نصب',simD(f.id))+R('واحد مسئول',simU(f.id))+(p.suspect?`<tr><td>هشدار</td><td class="bad">طول خط مستقیم بیش از ۵۰۰ متر؛ مختصات یا نام ممکن است اشتباه باشد</td></tr>`:'');
    t=R('تعداد داکت',p.n_ducts)+R('جنس داکت',p.duct_material)+R('سایز داکت',p.duct_size)+R('تیپ چیدمان',p.layout,p.layout_source?` <small>(${p.layout_source})</small>`:'')+R('زیرداکت‌ها',(p.sub_per_duct||[]).join('، '))+R('عمق در فایل',p.depth_raw)+R('عمق برای نمایش',c?fm(c.depth,' m'):null,c&&!c.depthKnown?' <small class="warn">عمق تخمینی</small>':'');
    s=R('مبدأ',p.origin+' · وجه '+(p.origin_face||'—'))+R('مقصد',p.dest+' · وجه '+(p.dest_face||'—'))+R('عمق نسبی',c&&c.depthKnown?fm(c.depth,' m'):null)+R('ارتفاع مطلق',c&&c.depthKnown?fm(gz-c.depth,' m'):null,` <small>= زمین فرضی ${gz} − عمق</small>`);
    n=R('عبور از زیر ساختمان',c&&c.bld.length?c.bld.map(bn).join('، '):'—')+R('تعداد کابل‌های عبوری',u.length)+R('کابل‌ها',u.length?u.slice(0,6).map(i=>cableLabel(D.cables[i])).join('<br>')+(u.length>6?`<br>و ${nf(u.length-6,0)} مورد دیگر`:''):'هیچ')+R('وضعیت',S.failed.has(f.id)?'<span class="bad">قطع در تحلیل</span>':'<span class="ok">عادی</span>')}
  else if(k==='manhole'){const cc=conns(f.id);badge='منهول';chips=[['تعداد داکت',p.n_ducts],['کانال متصل',nf(cc.length,0)],['ابعاد',p.size],['درب',p.cover]];
    g=R('شناسه',p.asset_id)+R('نام',p.name)+R('کد نوع',p.type_code)+R('وضعیت عملیاتی',simS(f.id))+R('تاریخ نصب',simD(f.id))+R('واحد مسئول',simU(f.id));t=R('تعداد داکت',p.n_ducts)+Object.entries(p.faces||{}).map(([a,v])=>R('وجه '+a,`${v.ducts??'—'} داکت · چیدمان ${v.layout||'—'}`)).join('')+R('ابعاد',p.size)+R('نوع درب',p.cover);
    s=R('UTM 39N',p.utm_e?`E ${p.utm_e} / N ${p.utm_n}`:null)+R('ارتفاع زمین',null,` <small>فرض ${gz} m</small>`)+R('عمق منهول',null)+R('کد محل',p.place_code);n=R('کانال‌های متصل',cc.map(x=>x.properties.name).join('، ')||null)}
  else{const cc=conns(f.id);badge='ترمینال (ساختمان/مرکز)';chips=[['کانال متصل',nf(cc.length,0)],['تعداد داکت',p.n_ducts],['تیپ چیدمان',p.layout],['محل',p.location_desc]];
    g=R('شناسه',p.asset_id)+R('نام استاندارد',p.standard_name||p.name)+R('نام پیشین',p.legacy_name)+R('کلاس استاندارد',p.terminal_class)+R('وضعیت عملیاتی',simS(f.id))+R('تاریخ نصب',simD(f.id))+R('واحد مسئول',simU(f.id));t=R('محل',p.location_desc)+R('تعداد داکت',p.n_ducts)+R('تیپ چیدمان',p.layout)+R('کلاس استاندارد',p.terminal_class);s=R('UTM 39N',p.utm_e?`E ${p.utm_e} / N ${p.utm_n}`:null)+R('هندسهٔ ساختمان',null,' <small>مدل ساختمان</small>');
    n=R('ساختمان',tbName(f.id))+R('کانال‌های متصل',cc.map(x=>x.properties.name).join('، ')||null)+R('وضعیت',S.isoT.has(f.id)?'<span class="bad">ایزوله (تحلیل)</span>':S.affectedTerm.has(f.id)?'<span class="wn">تحت تأثیر</span>':'<span class="ok">عادی</span>')}
  {let E_=p.utm_e,N_=p.utm_n;const c=chById.get(f.id);if(c){E_=(c.pa[0]+c.pb[0])/2+E0;N_=(c.pa[1]+c.pb[1])/2+N0}else if(k==='building'){const b=BLD.find(x=>x.id===f.id);if(b){E_=b.cen[0]+E0;N_=b.cen[1]+N0}}else if(k==='equipment'){const eq=EQI.get(f.id);E_=eq.x+E0;N_=-eq.z+N0}else if(k==='cable'){const rec=CABI.get(+p.cable_index);if(rec&&rec.ll.length){const m=rec.ll[Math.floor(rec.ll.length/2)];[E_,N_]=fwd(m[0],m[1])}}
   if(E_!=null){const z=gE(E_,N_);s+=R('ارتفاع زمین',fm(z,' m'));if(c)s+=R('ارتفاع مطلق محور داکت',fm(z-c.depth,' m'),c.depthKnown?'':' <small class="warn">(عمق فرضی)</small>');if(k==='manhole'){const ds=conns(f.id).map(x=>chById.get(x.id)).filter(Boolean).map(x=>x.depth);s+=R('عمق منهول',ds.length?fm(Math.max(...ds)+.6,' m'):null)}}}
  const docs=docsFor(f),docsHtml=docsPanelHTML(f);return{title:p.name||p.asset_id,badge,badgeClass,chips,tabs:[['خلاصه',g+s],['فنی',t],['شبکه',n],['مستندات ('+nf(docs.length,0)+')',docsHtml]]}}
function totalLonLat(ll){let s=0;for(let i=1;i<ll.length;i++){const a=ll2loc(ll[i-1][0],ll[i-1][1]),b=ll2loc(ll[i][0],ll[i][1]);s+=Math.hypot(b[0]-a[0],b[1]-a[1])}return s}
function welcomeHTML(){return `<div class="welcome"><div class="head-line"><h2>شبکهٔ مخابراتی و زیرساخت شهری شهرک علمی تحقیقاتی اصفهان</h2><span class="badge ok">WebGIS سه‌بعدی زیرساخت</span><button class="info-close" data-quick="close">×</button></div><p class="hint">نمای یکپارچهٔ مخابرات، آب، برق و گاز روی محدودهٔ شهرک علمی تحقیقاتی اصفهان. یک عارضه را انتخاب کنید یا یکی از ابزارهای آماده را اجرا کنید.</p><div class="mini-stats"><span>تجهیزات <b>${nf(EQUIP.length,0)}</b></span><span>کابل <b>${nf(CAB.length,0)}</b></span><span>ساختمان <b>${nf(BLD.length,0)}</b></span><span>کانال <b>${nf(CH.length,0)}</b></span></div><div class="btns"><button data-quick="dash" class="pri">داشبورد شهرک</button><button data-quick="scen">سناریوهای نمایشی</button><button data-quick="cut">خرابی کابل</button><button data-quick="fit">نمای کلی</button></div></div>`}
function bindWelcome(){const w=$('info');w.querySelectorAll('[data-quick]').forEach(b=>b.onclick=()=>{const q=b.dataset.quick;if(q==='dash')openTool('dashboard');else if(q==='scen')openTool('scenarios');else if(q==='cut')openTool('cut');else if(q==='trace')openTool('trace');else if(q==='fit')fitAll();else if(q==='close')$('info').classList.remove('open')})}
function infoPanel(show){const el=$('info'),main=document.querySelector('main');if(!el||!main)return;el.classList.toggle('hidden',!show);main.classList.toggle('no-info',!show);if(show)el.classList.remove('hidden');else el.classList.remove('open');setTimeout(()=>{map.resize();const w=V.clientWidth,h=V.clientHeight;if(w){ren.setSize(w,h);cam.aspect=w/h;cam.updateProjectionMatrix()}SY.applyAll()},60)}
function renderInfo(){const f=byId.get(S.sel);if(!f){infoPanel(false);return}infoPanel(true);const i=info(f);if(!i){$('info').innerHTML='<div class="empty">اطلاعات این عارضه در دسترس نیست.</div>';return}curTab=Math.min(curTab,i.tabs.length-1);
  $('info').innerHTML=`<div class="head-line"><h2>${i.title}</h2><span class="badge ${i.badgeClass||''}">${i.badge}</span><button class="info-close" data-act="close" title="بستن">×</button></div><div class="chips">${i.chips.map(c=>`<div class="chip"><small>${c[0]}</small><b>${c[1]==null||c[1]===''?'—':c[1]}</b></div>`).join('')}</div>
  <div class="tabs">${i.tabs.map((t,x)=>`<button data-x="${x}" class="${x===curTab?'on':''}">${t[0]}</button>`).join('')}</div>${curTab===3?i.tabs[curTab][1]:'<table>'+i.tabs[curTab][1]+'</table>'}
  <div class="info-actions"><button data-act="zoom">بزرگ‌نمایی</button>${f.properties.kind==='building'?'<button data-act="indoor">ورود به شبکهٔ داخلی</button>':''}${f.properties.kind==='cable'?'<button data-act="cut" class="danger">تحلیل قطع این کابل</button><button data-act="show">نمایش مسیر</button>':''}${(f.properties.kind==='terminal'||f.properties.kind==='equipment'||f.properties.kind==='cable')?'<button data-act="trace">ردیابی شبکه</button>':''}${f.properties.kind==='equipment'?'<button data-act="edit">ویرایش سه‌بعدی</button>':''}${f.properties.kind==='channel'?'<button data-act="cutch">کابل‌های این کانال</button>':''}${i.extra||''}</div>`;
  $('info').querySelectorAll('.tabs button').forEach(b=>b.onclick=()=>{curTab=+b.dataset.x;renderInfo()});
  $('info').querySelectorAll('[data-act]').forEach(b=>b.onclick=()=>{const a=b.dataset.act;if(a==='indoor'){if(window.ISP)ISP.enterByFeature(f.id)}else if(a==='zoom')zoomTo(f);else if(a==='close')infoPanel(false);else if(a==='jay'&&window.JAY)JAY.infoAction(f,b.dataset.x);else if(a==='cut'){const rec=CABI.get(+f.properties.cable_index);impactCable(rec?.i,true)}else if(a==='show'){const rec=CABI.get(+f.properties.cable_index);showCable(rec?.i)}else if(a==='edit'){openTool('edit');beginEdit(f.id)}else if(a==='trace'){const n=traceNodeFor(f.id);if(n)traceNetwork(n);else toast('گره شبکه‌ای برای این عارضه یافت نشد.')}else if(a==='cutch'){const ci=(usage.get(f.id)||[])[0];if(ci!=null)selectCableForFailure(ci,false);else{openTool('cut');toast('برای این کانال کابلی با مسیر ثبت‌شده یافت نشد.')}}});
  bindDocs(f);if(window.P3&&P3.bindInfo)P3.bindInfo($('info'),f);document.querySelectorAll('#rail button').forEach(b=>b.classList.toggle('on',b.dataset.t===groupOf(S.activeTool)));}
function mid(f){if(!f.geometry)return null;if(f.geometry.type==='Point')return f.geometry.coordinates;if(f.geometry.type==='Polygon'){const r=f.geometry.coordinates[0];return[r.reduce((a,c)=>a+c[0],0)/r.length,r.reduce((a,c)=>a+c[1],0)/r.length]}const c=f.geometry.coordinates;if(c.length===2)return[(c[0][0]+c[1][0])/2,(c[0][1]+c[1][1])/2];return c[Math.floor(c.length/2)]}
function zoomTo(f){if(!f||!f.geometry)return;const m=mid(f);if(!m)return;const kind=(f.properties||{}).kind;const z=kind==='cable'?15.1:kind==='building'?17.4:kind==='equipment'?17.2:kind==='channel'?16.8:17;const bearing=map.getBearing();SY.lastSource='map';if(mode!=='3d')map.easeTo({center:m,zoom:Math.max(map.getZoom(),z),bearing,duration:650});if(mode==='3d'||!$('sync').checked)SY.applyCamera(m,z,bearing);if(mode==='3d'){SY.lockMap=performance.now()+120;map.jumpTo({center:m,zoom:z,bearing})}}
function select(id,fly=true){if(window.P3&&P3.isPlacedId&&P3.isPlacedId(id)){P3.select(id,fly);return}if(window.P3&&P3.clearSelection)P3.clearSelection();const f=byId.get(id);if(!f)return;if(String(S.activeTool||'').startsWith('grp:'))return;if(S.activeTool==='edit'&&!String(id).startsWith('EQ:')){toast('در ابزار ویرایش فقط تجهیزات مخابراتی قابل انتخاب‌اند.');return}
  if(S.activeTool==='cut'){if(String(id).startsWith('CAB:')){selectCableForFailure(id,fly);return}if(cityAsset(id)){selectCityForFailure(id,fly);return}}
  if(String(id).startsWith('CAB:')){S.selCable=+String(id).slice(4);S.sel=id;S.cutAsset=id;S.cityCut=null;S.cityAlt=new Set();highlightCable3D();paintCables();}else{S.sel=id;S.selCable=null;S.cutAsset=null;S.cityCut=null;S.cityAlt=new Set();highlightCable3D();paintCables()}renderInfo();repaintAll();if(fly)zoomTo(f);if(S.activeTool==='edit'){beginEdit(id);if(window.innerWidth<=900){$('info').classList.remove('open');$('tool').classList.add('open')}return}if(window.innerWidth<=1160){$('tool').classList.remove('open');$('info').classList.add('open')}if(S.activeTool==='buf')setTimeout(()=>{if(S.activeTool==='buf'&&S.sel===id)runEntityBuffer(id,false)},0)}
function showCable(i){const rec=CABI.get(+i);if(!rec)return;S.showCab=rec.i;S.show=new Set(rec.ch);S.selCable=rec.i;S.sel=rec.id;const ends=rec.ends,pass=cablePassBuildings(rec);S.hb=new Map([...pass].map(([b])=>[b,PASS_COLOR]));ends.forEach(t=>{const tb=TB.get(t);if(tb)S.hb.set(tb.b,'#4fd9a3')});S.altPath=new Set(altCablePath(rec,new Set([rec.i]))||[]);highlightCable3D();
  $('imp').innerHTML=`<b>${rec.label}</b><div class="kv" style="margin-top:6px"><span>کانال‌های مسیر</span><b>${nf(rec.ch.length,0)}</b></div><div class="kv"><span>طول مسیر</span><b>${rec.ll.length?fmtLen(totalLonLat(rec.ll)):'—'}</b></div><div class="kv"><span>مبدأ/مقصد</span><b>${nodeLabel(ends[0])} ← ${nodeLabel(ends[1])}</b></div><div class="kv"><span>ساختمان‌های عبوری</span><b class="pass">${nf(pass.size,0)}</b></div><div class="sec warn" style="font-size:10.5px">مسیر کانال‌ها خط مستقیم بین منهول‌هاست؛ نگاشت کابل به داکت تخمینی است.</div>`;repaintAll();zoomTo(byId.get(rec.id));toast('مسیر کابل روی نقشه و مدل سه‌بعدی نمایش داده شد.')}
function repaintAll(){if(map.getSource('ch'))data2d();paint3d()}
function paint3d(){const setc=(im,ids,fn)=>{ids.forEach((id,i)=>{col.set(fn(id));im.setColorAt(i,col)});if(im.instanceColor)im.instanceColor.needsUpdate=true},hl=id=>S.sel===id?'#ffe600':null;
  setc(shaft,mhIds,id=>hl(id)||'#b8bec4');setc(lid,mhIds,id=>hl(id)||'#30353a');setc(bodyI,tmIds,id=>S.isoT.has(id)?'#ff3b4b':S.directTerm.has(id)?'#ff8c1a':S.trace.nodes.has(id)?'#22d3ee':hl(id)||(TB.has(id)?'#38d39f':'#d5dae0'));
  CH.forEach(c=>{if(c.mesh)c.mesh.material.color.set(colCh(c))});paintBld();paintDucts();paintEquip();paintCables();paintCityCut();}
function clearCityCut3D(){if(!G.cut)return;while(G.cut.children.length){const o=G.cut.children.pop();try{o.geometry&&o.geometry.dispose();o.material&&o.material.dispose()}catch(_){}}}
function paintCityCut(){
  clearCityCut3D();if(!G.cut)return;
  const seen=new Set();
  const line3d=(id,color,opacity=.96)=>{if(!id||seen.has(id))return;const a=cityAsset(id);if(!a||!a.geometry||a.geometry.length<2)return;seen.add(id);const y=-((a.depth==null?1.5:a.depth)*DEPTH_SCALE);const pts=a.geometry.map(p=>{const q=ll2loc(p[0],p[1]);return new THREE.Vector3(q[0],y,q[1])});const g=new THREE.BufferGeometry().setFromPoints(pts);const m=new THREE.LineBasicMaterial({color:new THREE.Color(color),transparent:true,opacity,depthTest:false});const l=new THREE.Line(g,m);l.renderOrder=960;G.cut.add(l)};
  if(S.cityCut&&S.cityCut.lineId)line3d(S.cityCut.lineId,'#ff3b4b',1);
  if(S.cutAsset&&cityAsset(S.cutAsset)&&(!S.cityCut||S.cityCut.lineId!==S.cutAsset))line3d(S.cutAsset,'#ffe600',.95);
  if(S.cityAlt)S.cityAlt.forEach(id=>line3d(id,'#2f8cff',.95));
  if(S.sel&&cityAsset(S.sel)&&(!S.cityCut||S.cityCut.lineId!==S.sel)&&(!S.cutAsset||S.cutAsset!==S.sel))line3d(S.sel,'#ffe600',.9);
  const node=(id,color)=>{const f=byId.get(id);if(!f||!f.geometry||f.geometry.type!=='Point')return;const c=f.geometry.coordinates,q=ll2loc(c[0],c[1]);const y=-(((f.properties.depth==null?1.5:f.properties.depth))*DEPTH_SCALE);const g=new THREE.SphereGeometry(1.35,10,8),m=new THREE.MeshBasicMaterial({color:new THREE.Color(color),depthTest:false,transparent:true,opacity:.95});const o=new THREE.Mesh(g,m);o.position.set(q[0],y,q[1]);o.renderOrder=961;G.cut.add(o)};
  if(S.cityCut){S.cityCut.isolatedNodes&&S.cityCut.isolatedNodes.forEach(id=>node(id,'#ff3b4b'));S.cityCut.directNodes&&S.cityCut.directNodes.forEach(id=>{if(!S.cityCut.isolatedNodes||!S.cityCut.isolatedNodes.has(id))node(id,'#ff8c1a')})}
}

/* ---------- geometry helpers ---------- */
const psd=(p,a,b)=>{const dx=b[0]-a[0],dy=b[1]-a[1],l=dx*dx+dy*dy;let t=l?((p[0]-a[0])*dx+(p[1]-a[1])*dy)/l:0;t=clamp(t,0,1);return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy)};
const crs=(a,b,c,d)=>{const o=(p,q,r)=>(q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0]);return o(a,b,c)*o(a,b,d)<0&&o(c,d,a)*o(c,d,b)<0},sd=(a,b,c,d)=>crs(a,b,c,d)?0:Math.min(psd(a,c,d),psd(b,c,d),psd(c,a,b),psd(d,a,b));

/* ---------- UI: tools ---------- */
const GROUPS={overview:['dashboard'],explore:['search','equip'],network:['cut','trace','buf','utilities','conflicts','los'],meas:['meas'],edit:['edit'],view:['layers','v3','bld'],assets:['library'],data:['datahub','import','export'],ops:['tedit','isp','rulescan'],help:['scenarios']};
/* A tiny inline icon set keeps the right-side rail and the tool submenu
   crisp and consistent without adding a font or external dependency. */
const UI_ICON = body => '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + body + '</svg>';
const UI_ICONS = {
  dashboard: UI_ICON('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>'),
  search: UI_ICON('<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.4 15.4 4.1 4.1"/>'),
  network: UI_ICON('<circle cx="5" cy="12" r="2.2"/><circle cx="19" cy="5" r="2.2"/><circle cx="19" cy="19" r="2.2"/><path d="m7 11.2 9.7-5.1M7 12.8l9.7 5.1"/>'),
  utilities: UI_ICON('<path d="M3 8h6v8H3zM15 8h6v8h-6zM9 12h6"/><path d="M6 8V5M18 16v3"/>'),
  measure: UI_ICON('<path d="m4 17 13-13 3 3L7 20z"/><path d="m9 12 3 3M12 9l3 3"/>'),
  edit: UI_ICON('<path d="M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17z"/><path d="m13.5 6.5 4 4"/>'),
  layers: UI_ICON('<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 12 9 5 9-5"/><path d="m3 16 9 5 9-5"/>'),
  cube: UI_ICON('<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9"/>'),
  database: UI_ICON('<ellipse cx="12" cy="5" rx="7" ry="3"/><path d="M5 5v6c0 1.7 3.1 3 7 3s7-1.3 7-3V5"/><path d="M5 11v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6"/>'),
  sliders: UI_ICON('<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="8" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="10" cy="18" r="2"/>'),
  help: UI_ICON('<circle cx="12" cy="12" r="9"/><path d="M9.7 9a2.4 2.4 0 1 1 4.2 1.6c-.9.9-1.9 1.2-1.9 2.4"/><path d="M12 17h.01"/>'),
  equip: UI_ICON('<rect x="4" y="3" width="16" height="7" rx="2"/><rect x="4" y="14" width="16" height="7" rx="2"/><path d="M8 6.5h.01M8 17.5h.01M12 6.5h4M12 17.5h4"/>'),
  cut: UI_ICON('<circle cx="6" cy="6.5" r="2.7"/><circle cx="6" cy="17.5" r="2.7"/><path d="m8.4 8.2 11 6.6M8.4 15.8l11-6.6"/>'),
  trace: UI_ICON('<circle cx="5" cy="6" r="2"/><circle cx="19" cy="18" r="2"/><path d="M7 6h3a5 5 0 0 1 5 5v2a3 3 0 0 0 3 3"/>'),
  buffer: UI_ICON('<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="7" stroke-dasharray="2.5 2.5"/><path d="M12 5v2M12 17v2M5 12h2M17 12h2"/>'),
  warning: UI_ICON('<path d="M12 3 22 20H2z"/><path d="M12 9v5M12 17h.01"/>'),
  eye: UI_ICON('<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.5"/>'),
  building: UI_ICON('<path d="M4 21V5l8-3 8 3v16"/><path d="M9 21v-4h6v4M8 8h.01M12 8h.01M16 8h.01M8 12h.01M12 12h.01M16 12h.01"/>'),
  import: UI_ICON('<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 19h16"/>'),
  export: UI_ICON('<path d="M12 16V4"/><path d="m7 9 5-5 5 5"/><path d="M4 20h16"/>'),
  users: UI_ICON('<circle cx="9" cy="8" r="3.2"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 5.5a3 3 0 0 1 0 5.8M17 14.5a5.5 5.5 0 0 1 4.5 5.5"/>'),
  topology: UI_ICON('<circle cx="6" cy="6" r="2"/><circle cx="18" cy="7" r="2"/><circle cx="12" cy="18" r="2"/><path d="m7.5 7.4 3 8.8M16.3 8.5l-2.8 7.7"/>'),
  pentool: UI_ICON('<path d="m12 19 7-7-4-4-7 7v4z"/><path d="m14 7 3-3 4 4-3 3"/><path d="M3 21l4-1"/>'),
  floorplan: UI_ICON('<rect x="4" y="4" width="16" height="16" rx="1.5"/><path d="M4 10h7v10M11 10V4M16 10v10M11 16h9"/>'),
  server: UI_ICON('<rect x="4" y="3" width="16" height="7" rx="2"/><rect x="4" y="14" width="16" height="7" rx="2"/><path d="M8 6.5h.01M8 17.5h.01M12 6.5h4M12 17.5h4"/><path d="M19.5 10.5a3 3 0 0 1 0 3"/>'),
  flag: UI_ICON('<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>'),
  check: UI_ICON('<circle cx="12" cy="12" r="9"/><path d="m8 12 2.5 2.5L16 9"/>'),
  play: UI_ICON('<circle cx="12" cy="12" r="9"/><path d="m10 8 5 4-5 4z"/>')
};
const GROUP_META={overview:{icon:UI_ICONS.dashboard,title:'داشبورد شهرک',hint:'نمای کلی و آمار زیرساخت'},explore:{icon:UI_ICONS.search,title:'جست‌وجو',hint:'جست‌وجو و مرور تجهیزات'},network:{icon:UI_ICONS.network,title:'تحلیل شبکه',hint:'خرابی، ردیابی، حریم، شبکه‌های شهری و LOS'},meas:{icon:UI_ICONS.measure,title:'اندازه‌گیری',hint:'فاصله، مساحت و ارتفاع'},edit:{icon:UI_ICONS.edit,title:'ویرایش سه‌بعدی',hint:'جابه‌جایی، چرخش و مقیاس تجهیزات'},view:{icon:UI_ICONS.layers,title:'لایه‌ها و نما',hint:'نمایش، ساختمان و تنظیمات سه‌بعدی'},assets:{icon:UI_ICONS.cube,title:'کتابخانه سه‌بعدی',hint:'مدل‌های آماده، جانمایی و ویرایش'},data:{icon:UI_ICONS.database,title:'داده و مدل',hint:'مدل داده، ورود و خروجی'},ops:{icon:UI_ICONS.sliders,title:'عملیات و پایش',hint:'ویرایش، داخلی و قواعد'},help:{icon:UI_ICONS.help,title:'راهنما',hint:'سناریوها و شروع سریع'}};
const SUB_LABEL={dashboard:'داشبورد',search:'جست‌وجو',equip:'تجهیزات',cut:'خرابی شبکه',trace:'ردیابی',buf:'حریم',utilities:'شبکه‌ها',conflicts:'تداخل',los:'LOS',meas:'اندازه‌گیری',edit:'ویرایش تجهیز',layers:'لایه‌ها',v3:'نمای ۳بعدی',bld:'ساختمان‌ها',library:'کتابخانه سه‌بعدی',datahub:'داده‌ها',import:'ورود داده',export:'خروجی داده',users:'کاربران',topology:'توپولوژی',tedit:'ویرایش ترسیمی',libadmin:'کتابخانه و مدل',indoor:'نقشهٔ داخلی',isp:'شبکهٔ داخلی ساختمان',rulescan:'قواعد و پویش',pilot:'پایلوت',scenarios:'سناریوها'};
const SUB_DESC={dashboard:'نمای کلی و آمار زیرساخت',search:'جست‌وجوی دارایی‌ها روی نقشه',equip:'مرور تجهیزات مخابراتی و مشخصات',cut:'قطع دارایی و تحلیل اثرهای شبکه',trace:'ردیابی مسیر بالادست و پایین‌دست',buf:'بررسی حریم عارضه یا مسیر پیشنهادی',utilities:'لایه‌های آب، برق و گاز شهرک',conflicts:'تقاطع و فاصلهٔ عمودی کمتر از حد مجاز',los:'تحلیل خط دید و پوشش',meas:'فاصله، مساحت و ارتفاع روی مدل',edit:'جابه‌جایی، چرخش و مقیاس تجهیزات',layers:'مدیریت لایه‌های واردشده و نمایش',v3:'شفافیت، عمق و تنظیمات مدل سه‌بعدی',bld:'ساختمان‌های سه‌بعدی و سطح جزئیات',library:'مدل‌های آماده سه‌بعدی، جست‌وجو و جانمایی',datahub:'آمار پایه، فضای کاری و گزارش تغییرات',import:'ورود GeoJSON، CAD، Shapefile و IFC',export:'خروجی مکانی و CAD با CRS دلخواه',users:'کاربران، نقش‌ها و گزارش تغییرات',topology:'اتصال کابل به ترمینال و گزارش کیفیت',tedit:'ترسیم ترمینال و کابل با اتصال اجباری',libadmin:'تعریف، مدل سه‌بعدی و جانمایی نمونه',indoor:'ساختمان، طبقه، اتاق و تجهیزات داخلی',isp:'طبقات، رایزر، ردیابی و قطع رایزر',rulescan:'پویش دسته‌ای قواعد و مدیریت تخلف‌ها',pilot:'حسابرسی داده و صحه‌گذاری خرابی',scenarios:'سناریوهای نمایشی و شروع سریع'};
const SUB_ICON={dashboard:UI_ICONS.dashboard,search:UI_ICONS.search,equip:UI_ICONS.equip,cut:UI_ICONS.cut,trace:UI_ICONS.trace,buf:UI_ICONS.buffer,utilities:UI_ICONS.utilities,conflicts:UI_ICONS.warning,los:UI_ICONS.eye,meas:UI_ICONS.measure,edit:UI_ICONS.edit,layers:UI_ICONS.layers,v3:UI_ICONS.cube,bld:UI_ICONS.building,library:UI_ICONS.cube,datahub:UI_ICONS.database,import:UI_ICONS.import,export:UI_ICONS.export,users:UI_ICONS.users,topology:UI_ICONS.topology,tedit:UI_ICONS.pentool,libadmin:UI_ICONS.cube,indoor:UI_ICONS.floorplan,isp:UI_ICONS.server,rulescan:UI_ICONS.flag,pilot:UI_ICONS.check,scenarios:UI_ICONS.play};
const lastSub={overview:'dashboard',explore:'search',network:'cut',meas:'meas',view:'layers',assets:'library',data:'datahub',ops:'tedit',help:'scenarios'};
const NET_TOOLS=['cut','trace','buf'];let lastNetTool=null;
const groupOf=t=>t&&String(t).startsWith('grp:')?String(t).slice(4):(Object.keys(GROUPS).find(g=>GROUPS[g].includes(t))||'explore');
function buildGroupMenus(){Object.keys(GROUPS).forEach(g=>{if(GROUPS[g].length<2)return;const el=document.createElement('div');el.className='tp';el.dataset.t='grp:'+g;el.innerHTML='<div class="tool-menu">'+GROUPS[g].map(x=>`<button type="button" class="tool-menu-item" data-sub="${x}"><span class="mi-ic">${SUB_ICON[x]||'•'}</span><span class="mi-tx"><b>${SUB_LABEL[x]||x}</b><small>${SUB_DESC[x]||''}</small></span><span class="mi-chev">‹</span></button>`).join('')+'</div>';el.querySelectorAll('[data-sub]').forEach(b=>b.onclick=()=>openTool(b.dataset.sub));$('tool').appendChild(el)})}
function renderToolNav(g,t){let nav=$('toolNav');if(!nav){nav=document.createElement('div');nav.id='toolNav';nav.className='tool-nav';$('tool').prepend(nav)}const m=GROUP_META[g]||GROUP_META.explore,isMenu=String(t).startsWith('grp:'),subs=GROUPS[g]||[t];nav.innerHTML=`<div class="tool-nav-head"><b><span class="tool-nav-icon">${m.icon}</span> ${m.title}</b><small>${m.hint}</small></div>`+(!isMenu&&subs.length>1?`<div class="tool-crumb"><button type="button" data-back="${g}">› بازگشت به ${m.title}</button></div>`:'');const back=nav.querySelector('[data-back]');if(back)back.onclick=()=>openTool(back.dataset.back)}
buildGroupMenus();
/* Keep the scenarios panel available from the welcome shortcut / "?" key,
   but do not expose a dedicated "راهنما" entry in the right-side rail. */
const TOOLS=Object.keys(GROUPS).filter(g=>g!=='help').map(g=>[g,GROUP_META[g].icon,GROUP_META[g].title]);
$('rail').innerHTML=TOOLS.map(t=>`<button data-t="${t[0]}" title="${t[2]}" aria-label="${t[2]}"><b>${t[1]}</b>${t[2]}</button>`).join('');
document.querySelectorAll('#rail button').forEach(b=>b.onclick=()=>openTool(b.dataset.t));
function openTool(t){if(t==='libadmin')t='library';if(GROUPS[t]&&GROUPS[t].length>1)t='grp:'+t;else if(GROUPS[t])t=GROUPS[t][0];if(window.P3&&P3.onTool)P3.onTool(t);if(window.ISP&&ISP.onTool)ISP.onTool(t);if(window.JAY&&JAY.onTool)JAY.onTool(t);if(S.draw&&t!=='buf')endDraw();if(t!=='edit'&&editSession){if(editDirty){cancelEditPreview(true);toast('پیش‌نمایش اعمال‌نشده لغو شد.')}detachEdit()}const g=groupOf(t),isNet=NET_TOOLS.includes(t);if(lastNetTool&&lastNetTool!==t){if(isNet)clearNetworkExcept(t,true);else clearNetworkAll(true)}if(isNet)lastNetTool=t;else lastNetTool=null;if(!String(t).startsWith('grp:'))lastSub[g]=t;S.activeTool=t;if((t==='cut'||t==='trace')&&!$('lCab').checked){$('lCab').checked=true;vis()}document.querySelectorAll('#rail button').forEach(b=>b.classList.toggle('on',b.dataset.t===g));document.querySelectorAll('.tp').forEach(p=>p.classList.toggle('on',p.dataset.t===t));renderToolNav(g,t);
  if(t!=='meas'&&M.active)startMeasure(false);if(t==='meas'&&mode==='2d')setMode(window.innerWidth<=700?'3d':'split');if(t==='buf'&&window.innerWidth<=700)setMode('2d');else if(t==='buf'&&mode==='3d')setMode('split');if(t==='buf'&&S.draw)endDraw();
  if(t==='equip')renderEqPanel();if(t==='scenarios')renderScenarios();if(t==='edit'){if(mode==='2d')setMode('split');if(!transform)toast('دستگیره‌های سه‌بعدی در دسترس نیستند؛ از مقادیر عددی استفاده کنید.');if(!$('lEq').checked){$('lEq').checked=true;vis()}renderEditTargets();if(S.sel&&String(S.sel).startsWith('EQ:'))beginEdit(S.sel);else if(editSession)beginEdit(editSession.id);else{updateEditTarget(null);updateEditStatus()}}if(t==='cut'){if(S.cutAsset)renderCutPicked(S.cutAsset);else if(S.selCable!=null)renderCablePicked(S.selCable);if(!S.impact)$('imp').innerHTML='<span class="muted">کابل، خط یا لولهٔ مورد نظر را انتخاب و «قطع و تحلیل» را بزنید.</span>'}else if(t==='trace')renderTracePanel();
  $('tool').classList.add('open');if(window.innerWidth<=1160)$('info').classList.remove('open');const pick=t==='cut';ren.domElement.style.cursor=pick?'crosshair':'';map.getCanvas().style.cursor=pick?'crosshair':'';updateNetBar(t);if(t==='buf'&&S.sel&&byId.get(S.sel)&&byId.get(S.sel).geometry&&S.bufMode!=='route'&&!S.draw)setTimeout(()=>{if(S.activeTool==='buf'&&S.sel)runEntityBuffer(S.sel,false)},0)}

function netPanelOpen(){return window.innerWidth>900||$('tool').classList.contains('open')||!NET_TOOLS.includes(S.activeTool)}
function activateNetPanel(t){if(!$('lCab').checked){$('lCab').checked=true;vis()}S.activeTool=t;lastNetTool=t;lastSub.network=t;document.querySelectorAll('#rail button').forEach(b=>b.classList.toggle('on',b.dataset.t==='network'));document.querySelectorAll('.tp').forEach(p=>p.classList.toggle('on',p.dataset.t===t));renderToolNav('network',t);updateNetBar(t)}
function updateNetBar(t=S.activeTool){const bar=$('netBar');if(!bar)return;const isNet=NET_TOOLS.includes(t);bar.classList.toggle('hidden',!isNet);if(!isNet)return;const hint=$('netHintText'),count=$('netCount'),act=$('netAction');if(act){act.classList.add('hidden');act.onclick=null}
  if(t==='cut'){if(S.impact&&S.impact.domain==='city'){hint.textContent=`نتیجهٔ قطع ${UTIL_LABEL[S.impact.utility]||'خط'} روی نقشه`;count.textContent=`${nf(S.directTerm.size,0)} مستقیم · ${nf(S.isoT.size,0)} ایزوله · ${nf(S.impact.affectedBuildings.size,0)} ساختمان`;if(act){act.textContent='تمرکز بر اثرها';act.onclick=()=>focusImpact();act.classList.remove('hidden')}}else if(S.impact){hint.textContent='نتیجهٔ قطع کابل روی نقشه';count.textContent=`${nf(S.directTerm.size,0)} مستقیم · ${nf(S.isoT.size,0)} ایزوله`;if(act){act.textContent='تمرکز بر اثرها';act.onclick=()=>focusImpact();act.classList.remove('hidden')}}else if(S.cutAsset&&cityAsset(S.cutAsset)){const a=cityAsset(S.cutAsset);hint.textContent=`${a.assetType==='service'?'انشعاب':'خط'} ${UTIL_LABEL[a.utility]||''} انتخاب شد؛ آمادهٔ تحلیل`;count.textContent='';if(act){act.textContent=cutActionLabel(a.id);act.onclick=()=>runCut(a.id);act.classList.remove('hidden')}}else if(S.selCable!=null){hint.textContent='کابل انتخاب شد؛ آمادهٔ تحلیل';count.textContent='';if(act){act.textContent='قطع کابل';act.onclick=()=>impactCable(S.selCable,false);act.classList.remove('hidden')}}else{hint.textContent='روی کابل، خط یا لوله در نقشه یا مدل کلیک کنید.';count.textContent=''}}
  else if(t==='trace'){if(S.trace.node){hint.textContent='مسیر ردیابی روی نقشه';count.textContent=`${nf(S.trace.cables.size,0)} کابل · ${nf(S.trace.extra.length,0)} مرتبط`;if(act){act.textContent='تمرکز بر مسیر';act.onclick=()=>focusTrace();act.classList.remove('hidden')}}else if(S.sel&&traceNodeFor(S.sel)){hint.textContent='برای ردیابی، دکمهٔ زیر را بزنید یا روی تجهیز کلیک کنید.';count.textContent='';if(act){act.textContent='ردیابی انتخاب';act.onclick=()=>traceSelected();act.classList.remove('hidden')}}else{hint.textContent='روی تجهیز، ترمینال یا کابل کلیک کنید.';count.textContent=''}}
  else if(t==='buf'){if(S.draw){hint.textContent='روی نقشه کلیک کنید؛ سپس محاسبه.';count.textContent=`${nf(S.route.length,0)} نقطه`;if(act){act.textContent='پایان و محاسبه';act.onclick=()=>{endDraw();runBuffer()};act.classList.remove('hidden')}}else if(S.bufMode==='entity'&&S.bufNear.length){hint.textContent='حریم عارضهٔ انتخاب‌شده';count.textContent=`${nf(S.bufNear.length,0)} عارضه`;if(act){act.textContent='تمرکز بر حریم';act.onclick=()=>fitBuffer();act.classList.remove('hidden')}}else if(S.route.length>1){hint.textContent='نتیجهٔ حریم مسیر';count.textContent=`${nf(S.conf.size,0)} تعارض`;if(act){act.textContent='ترسیم مجدد';act.onclick=()=>$('bdraw').click();act.classList.remove('hidden')}}else{hint.textContent='یک عارضه را انتخاب کنید یا مسیر پیشنهادی را بکشید.';count.textContent=''}}}
function clearCableSelection(){if(S.selCable!=null){S.selCable=null;S.cutAsset=null;if(String(S.sel||'').startsWith('CAB:'))S.sel=null;highlightCable3D();paintCables();renderInfo()}}
function clearCutSelection(silent){if(!S.cutAsset)return;S.cutAsset=null;S.cityCut=null;S.cityAlt=new Set();if(CITY_ASSET.has(String(S.sel||'')))S.sel=null;S.failed=new Set();S.isoT=new Set();S.directTerm=new Set();S.affectedTerm=new Set();S.hb=new Map();S.impact=null;$('imp').textContent='—';$('cutpicked').textContent='دارایی خطی انتخاب نشده است. روی کابل، خط یا لوله در نقشه یا مدل کلیک کنید.';$('cutb').textContent='قطع و تحلیل شبکه';setWorkflow(0);repaintAll();renderInfo();updateNetBar();if(!silent)toast('انتخاب قطع پاک شد.')}
function clearNetworkExcept(t,silent){if(t!=='cut'&&S.impact)restoreImpact(silent!==false);if(t!=='cut'&&S.cutAsset&&!S.impact)clearCutSelection(silent!==false);if(t!=='cut'&&S.selCable!=null&&!S.impact)clearCableSelection();if(t!=='trace'&&S.trace.node)clearTrace(silent!==false);if(t!=='buf'&&(S.route.length||S.conf.size||S.bufMode==='entity'))clearBuffer(silent!==false);updateNetBar()}
function clearNetworkAll(silent){if(S.impact)restoreImpact(silent!==false);if(S.cutAsset&&!S.impact)clearCutSelection(silent!==false);if(S.selCable!=null&&!S.impact)clearCableSelection();if(S.trace.node)clearTrace(silent!==false);clearBuffer(silent!==false);updateNetBar()}
function resetNetworkOverlays(){const had=!!(S.impact||S.trace.node||S.route.length||S.conf.size||S.bufMode==='entity');clearNetworkAll(true);updateNetBar();if(had)toast('نمایش تحلیل شبکه پاک شد.')}

function applyBasemapVisibility(){const show=!!$('lOsm').checked,b=S.basemap||'osm';BASEMAPS.forEach(id=>{if(map.getLayer(id))map.setLayoutProperty(id,'visibility',show&&id===b?'visible':'none')});if(map.getLayer('osm-sample'))map.setLayoutProperty('osm-sample','visibility',show&&b==='osm'&&$('lOsmSample').checked?'visible':'none')}
function setBasemap(id,silent){if(!BASEMAPS.includes(id))id='osm';S.basemap=id;if($('basemap'))$('basemap').value=id;if(!$('lOsm').checked)$('lOsm').checked=true;try{localStorage.setItem('foolad-basemap',id)}catch(_){}applyBasemapVisibility();if(!silent){const names={osm:'OpenStreetMap',gsat:'Google Satellite',ghyb:'Google Hybrid',gter:'Google Terrain'};toast('نقشهٔ پایه: '+(names[id]||id))}}
/* ---------- layer visibility ---------- */
function vis(){const set=(id,v)=>{if(map.getLayer(id))map.setLayoutProperty(id,'visibility',v?'visible':'none')};
  set('ch',$('lCh').checked);set('mh',$('lMh').checked);set('tm',$('lTm').checked);set('tml',$('lTm').checked);set('cab',$('lCab').checked);set('eqp',$('lEq').checked);set('eq',$('lEq').checked);set('bld',$('lBl').checked);
  applyBasemapVisibility();
  shaft.visible=lid.visible=$('lMh').checked;duct.visible=$('lCh').checked;G.ch.visible=$('lCh').checked;
  bodyI.visible=roofI.visible=$('lTm').checked;G.bld.visible=$('lBl').checked;G.eq.visible=$('lEq').checked;G.cab.visible=$('lCab').checked;G.road.visible=$('lRoad').checked;G.tree.visible=$('lRoad').checked;
  if(window.P3&&P3.setVisible)P3.setVisible($('lLib')?$('lLib').checked:true);
  EQUIP.forEach(e=>{if(e.obj)e.obj.visible=eqVisible(e)});updateCounts()}
function updateCounts(){const set=(id,v)=>{const e=$(id);if(e)e.textContent=v};set('cMh',nf(MH.length,0));set('cCh',nf(CH.length,0));set('cTm',nf(TM.length,0));set('cCab',nf(CAB.length,0));set('cEq',nf(EQUIP.length,0));set('cBl',nf(BLD.length,0));set('cLib',nf(window.P3&&P3.items?P3.items.length:0,0));const st=$('chStats');if(st){st.innerHTML=`<span>کانال <b>${nf(CH.length,0)}</b></span><span>منهول <b>${nf(MH.length,0)}</b></span><span>ترمینال <b>${nf(TM.length,0)}</b></span><span>حذف کانال <b>${nf(CLEANUP_STATS.removedCh,0)}</b></span><span>حذف منهول <b>${nf(CLEANUP_STATS.removedMh,0)}</b></span><span>حذف ترمینال <b>${nf(CLEANUP_STATS.removedTm,0)}</b></span>`}}

/* ---------- legend ---------- */
function legend(){let h='';const a=(c,t)=>h+=`<div><i style="background:${c}"></i>${t}</div>`;if(S.cby==='type')Object.entries(PAL).forEach(([k,v])=>a(v,k));else if(S.cby==='layout')Object.entries(LC).forEach(([k,v])=>a(v,'چیدمان '+k));else if(S.cby==='status')STN.forEach((n,i)=>a(STC[i],n));else if(S.cby==='depth'){a(ramp(.5,.5,3),'کم‌عمق');a(ramp(3,.5,3),'عمیق')}else if(S.cby==='ducts'){a(ramp(1,1,12),'۱ داکت');a(ramp(12,1,12),'۱۲+ داکت')}else Object.entries(PAL).forEach(([k,v])=>a(v,k));
  a('#ffe600','انتخاب‌شده');a('#ff3b4b','قطع/ایزوله');a('#ff8c1a','تحت تأثیر');a('#2f8cff','مسیر جایگزین');a('#22d3ee','ردیابی/مسیر کابل');$('legend').innerHTML=h}

/* ---------- search ---------- */
const KINDNAME={manhole:'منهول',channel:'کانال',terminal:'ترمینال',building:'ساختمان',cable:'کابل',equipment:'تجهیز',placed:'عنصر کتابخانه'};
function searchAll(q){const s=q.trim().toLowerCase();if(s.length<1)return[];return[...byId.values()].filter(f=>{const p=f.properties||{};return String(f.id).toLowerCase().includes(s)||String(p.name||'').toLowerCase().includes(s)||String(p.asset_id||'').toLowerCase().includes(s)||String(p.cable_id||'').toLowerCase().includes(s)||String(p.label||'').toLowerCase().includes(s)}).slice(0,60)}
function renderSearch(){const q=$('q').value;if(q.trim().length<1){$('qres').innerHTML='';$('qstats').innerHTML='';return}const r=searchAll(q);$('qstats').innerHTML=`<span>نتیجه <b>${nf(r.length,0)}</b></span><span>منهول <b>${nf(r.filter(f=>f.properties.kind==='manhole').length,0)}</b></span><span>کانال <b>${nf(r.filter(f=>f.properties.kind==='channel').length,0)}</b></span><span>کابل <b>${nf(r.filter(f=>f.properties.kind==='cable').length,0)}</b></span><span>تجهیز <b>${nf(r.filter(f=>f.properties.kind==='equipment').length,0)}</b></span>`;
  $('qres').innerHTML=r.length?r.map(f=>{const p=f.properties,k=p.kind||'channel';return`<div data-id="${f.id}">${p.name||p.label||f.id}<span class="res-meta">${KINDNAME[k]||k}</span></div>`}).join(''):'<div class="muted" style="padding:8px">نتیجه‌ای یافت نشد.</div>';$('qres').querySelectorAll('[data-id]').forEach(d=>d.onclick=()=>select(d.dataset.id))}
$('q').oninput=renderSearch;

/* ---------- equipment panel ---------- */
function renderEqPanel(){if(!$('eqFilter'))return;const counts={};EQUIP.forEach(e=>counts[e.type]=(counts[e.type]||0)+1);$('eqStats').innerHTML=`<span>کل <b>${nf(EQUIP.length,0)}</b></span><span>برج <b>${nf(counts.tower||0,0)}</b></span><span>کابینت <b>${nf(counts.cabinet||0,0)}</b></span><span>پایه <b>${nf(counts.pole||0,0)}</b></span>`;
  $('eqFilter').innerHTML=`<button data-eqt="" class="${S.eqFilter.size?'':'on'}">همه</button>`+Object.entries(EQT).filter(([k])=>counts[k]).map(([k,v])=>`<button data-eqt="${k}" class="${S.eqFilter.has(k)?'on':''}">${v}</button>`).join('');
  $('eqFilter').querySelectorAll('button').forEach(b=>b.onclick=()=>{const k=b.dataset.eqt;if(!k)S.eqFilter.clear();else if(S.eqFilter.has(k))S.eqFilter.delete(k);else S.eqFilter.add(k);renderEqPanel();vis();data2d()});
  const q=($('eqSearch').value||'').trim().toLowerCase();const list=EQUIP.filter(e=>(!S.eqFilter.size||S.eqFilter.has(e.type))&&(!q||e.name.toLowerCase().includes(q)||e.id.toLowerCase().includes(q))).slice(0,80);
  $('eqList').innerHTML=list.map(e=>`<div data-id="${e.id}" class="${S.sel===e.id?'sel':''}"><b>${e.name}</b><span class="res-meta">${EQT[e.type]||e.type}</span><span class="status-dot ${['ok','wn','bd'][e.status]}"></span></div>`).join('')||'<div class="muted">تجهیزی با این فیلتر یافت نشد.</div>';
  $('eqList').querySelectorAll('[data-id]').forEach(d=>d.onclick=()=>select(d.dataset.id))}
$('eqSearch').oninput=renderEqPanel;

/* ---------- 3D feature editing (telecom equipment) ---------- */
function snapshotEq(eq){return{x:+eq.x||0,z:+eq.z||0,y:+eq.y||0,rx:+eq.rx||0,ry:+eq.ry||0,rz:+eq.rz||0,sx:eq.sx==null?1:+eq.sx,sy:eq.sy==null?1:+eq.sy,sz:eq.sz==null?1:+eq.sz}}
function sameSnap(a,b){return a&&b&&Math.abs(a.x-b.x)<1e-4&&Math.abs(a.z-b.z)<1e-4&&Math.abs(a.y-b.y)<1e-4&&Math.abs(a.rx-b.rx)<1e-5&&Math.abs(a.ry-b.ry)<1e-5&&Math.abs(a.rz-b.rz)<1e-5&&Math.abs(a.sx-b.sx)<1e-4&&Math.abs(a.sy-b.sy)<1e-4&&Math.abs(a.sz-b.sz)<1e-4}
function updateEqFeature(eq){const f=byId.get(eq.id);if(f&&f.geometry){f.geometry.coordinates=loc2ll(eq.x,eq.z);f.properties.h=eq.h}}
function applyEqSnapshot(eq,snap){Object.assign(eq,snap);if(eq.obj){eq.obj.position.set(eq.x,eq.y,eq.z);eq.obj.rotation.set(eq.rx,eq.ry,eq.rz);eq.obj.scale.set(eq.sx,eq.sy,eq.sz)}updateEqFeature(eq);updateEquip2D();paintEquip();if(editSession&&editSession.id===eq.id){populateEditInputs(eq);updateEditStatus()}}
function populateEditInputs(eq){const set=(id,v)=>{const el=$(id);if(el&&document.activeElement!==el)el.value=v};if(!eq){['eE','eN','eY','eRX','eRY','eRZ','eSX','eSY','eSZ'].forEach(id=>{const el=$(id);if(el)el.value=''});return}set('eE',(eq.x+E0).toFixed(1));set('eN',(-eq.z+N0).toFixed(1));set('eY',eq.y.toFixed(1));set('eRX',((eq.rx||0)*180/Math.PI).toFixed(1));set('eRY',((eq.ry||0)*180/Math.PI).toFixed(1));set('eRZ',((eq.rz||0)*180/Math.PI).toFixed(1));set('eSX',(eq.sx==null?1:eq.sx).toFixed(2));set('eSY',(eq.sy==null?1:eq.sy).toFixed(2));set('eSZ',(eq.sz==null?1:eq.sz).toFixed(2))}
function updateEditTarget(eq){const el=$('editTarget');if(!el)return;if(!eq){el.textContent='تجهیزی انتخاب نشده است.';return}el.innerHTML=`<div class="cp-title">${eq.name}</div><div class="cp-meta"><span>شناسه <b>${eq.id}</b></span><span>نوع <b>${EQT[eq.type]||eq.type}</b></span><span>وضعیت <b>${STN[eq.status]||'—'}</b></span><span>اتصال <b>${eq.conn?nodeLabel(eq.conn):'—'}</b></span></div>`}
function updateEditStatus(){const el=$('editStatus'),eq=editSession?EQI.get(editSession.id):null;if($('editPick')&&eq)$('editPick').value=eq?eq.id:'';const ap=$('editApply'),sv=$('editSave'),ca=$('editCancel'),un=$('editUndo'),re=$('editRedo'),rs=$('editReset');if(ap)ap.disabled=!eq||!editDirty;if(sv)sv.disabled=!eq;if(ca)ca.disabled=!eq||!editDirty;if(un)un.disabled=!eq?(editUndoStack.length===0):(!editDirty&&editUndoStack.length===0);if(re)re.disabled=!eq||editDirty||editRedoStack.length===0;if(rs)rs.disabled=!eq;if(!el)return;el.className='out';if(!eq){el.textContent='تجهیزی انتخاب نشده است.';return}if(editDirty){el.classList.add('dirty');el.textContent='پیش‌نمایش تغییرات — اعمال نشده';return}const saved=savedSnapFor(eq),cur=snapshotEq(eq);if(saved&&sameSnap(cur,{...snapshotEq(eq),...saved})){el.classList.add('saved');el.textContent='تغییرات ذخیره شده است';return}if(sameSnap(cur,eq.base||{})){el.textContent='بدون تغییر'}else{el.classList.add('applied');el.textContent='اعمال شده — ذخیره نشده'}}
function renderEditTargets(){const sel=$('editPick');if(!sel)return;const cur=editSession?editSession.id:'';const groups={};EQUIP.forEach(e=>{(groups[e.type]||(groups[e.type]=[])).push(e)});sel.innerHTML='<option value="">— انتخاب تجهیز —</option>'+Object.keys(groups).map(t=>`<optgroup label="${EQT[t]||t}">`+groups[t].sort((a,b)=>a.name.localeCompare(b.name,'fa')).map(e=>`<option value="${e.id}" ${e.id===cur?'selected':''}>${e.name}</option>`).join('')+'</optgroup>').join('')}
function setEditMode(mode){editMode=mode;document.querySelectorAll('#editMode button').forEach(b=>b.classList.toggle('on',b.dataset.mode===mode));if(!transform)return;transform.setMode(mode==='elevate'?'translate':mode);transform.setSpace(mode==='rotate'||mode==='scale'?'local':'world');transform.showX=mode!=='elevate';transform.showZ=mode!=='elevate';transform.showY=true}
function beginEdit(id){const eq=EQI.get(id);if(!eq||!eq.obj){toast('این تجهیز مدل سه‌بعدی قابل ویرایش ندارد.');return}if(editSession&&editSession.id!==id){if(editDirty)cancelEditPreview(true);if(transform)transform.detach()}if(!$('lEq').checked){$('lEq').checked=true}if(!eqVisible(eq)){S.eqFilter.clear();renderEqPanel()}vis();data2d();if(!editSession||editSession.id!==id){editSession={id,original:snapshotEq(eq),committed:snapshotEq(eq)};editDirty=false}S.sel=id;S.selCable=null;renderInfo();paintEquip();if(transform){transform.attach(eq.obj);transform.visible=true;setEditMode(editMode)}updateEditTarget(eq);populateEditInputs(eq);updateEditStatus();if($('editPick'))$('editPick').value=id}
function detachEdit(){if(transform){transform.detach();transform.visible=false}editSession=null;editDirty=false;updateEditTarget(null);populateEditInputs(null);updateEditStatus();if($('editPick'))$('editPick').value='';paintEquip()}
function scheduleEditPreview(immediate){if(!editSession)return;const run=()=>{editSyncRaf=0;if(!editSession)return;const eq=EQI.get(editSession.id);if(!eq||!eq.obj)return;eq.x=eq.obj.position.x;eq.z=eq.obj.position.z;eq.y=eq.obj.position.y;eq.rx=eq.obj.rotation.x;eq.ry=eq.obj.rotation.y;eq.rz=eq.obj.rotation.z;eq.sx=eq.obj.scale.x;eq.sy=eq.obj.scale.y;eq.sz=eq.obj.scale.z;updateEqFeature(eq);updateEquip2D();paintEquip();populateEditInputs(eq);editDirty=!sameSnap(snapshotEq(eq),editSession.committed);updateEditStatus()};if(editSyncRaf){cancelAnimationFrame(editSyncRaf);editSyncRaf=0}if(immediate)run();else editSyncRaf=requestAnimationFrame(run)}
function cancelEditPreview(silent){if(!editSession)return;const eq=EQI.get(editSession.id);if(eq){applyEqSnapshot(eq,editSession.committed);editDirty=false;populateEditInputs(eq);updateEditStatus();renderInfo()}if(!silent)toast('پیش‌نمایش تغییرات لغو شد.')}
function applyEdit(silent){if(!editSession)return false;const eq=EQI.get(editSession.id);if(!eq)return false;const cur=snapshotEq(eq);if(sameSnap(cur,editSession.committed)){if(!silent)toast('تغییری برای اعمال وجود ندارد.');return false}editUndoStack.push({id:eq.id,before:editSession.committed,after:cur});if(editUndoStack.length>60)editUndoStack.shift();editRedoStack=[];editSession.committed=cur;editSession.original=cur;eq._edited=true;unsavedEquipIds.add(eq.id);editDirty=false;updateEditStatus();renderInfo();if(!silent)toast('تغییرات اعمال شد. برای ماندگاری، «ذخیره» را بزنید.');return true}
function saveEdit(){if(!editSession){toast('ابتدا یک تجهیز را انتخاب کنید.');return}if(editDirty)applyEdit(true);const eq=EQI.get(editSession.id);if(!eq)return;unsavedEquipIds.add(eq.id);unsavedEquipIds.forEach(id=>{const e=EQI.get(id);if(e)savedEquipEdits[id]={...snapshotEq(e),name:e.name,type:e.type}});try{localStorage.setItem('foolad-equipment-edits',JSON.stringify(savedEquipEdits))}catch(_){}unsavedEquipIds.clear();updateEditStatus();toast('تغییرات تجهیزات ذخیره شد.')}
function undoEdit(){if(editSession&&editDirty){cancelEditPreview(false);return}const cmd=editUndoStack.pop();if(!cmd){toast('تاریخچهٔ واگرد خالی است.');return}const eq=EQI.get(cmd.id);if(eq){applyEqSnapshot(eq,cmd.before);unsavedEquipIds.add(cmd.id)}editRedoStack.push(cmd);if(editSession&&editSession.id===cmd.id&&eq){editSession.committed=cmd.before;editSession.original=cmd.before;editDirty=false;populateEditInputs(eq);updateEditStatus();renderInfo()}toast('آخرین تغییر واگرد شد.')}
function redoEdit(){if(editSession&&editDirty){toast('ابتدا تغییرات پیش‌نمایش را اعمال یا لغو کنید.');return}const cmd=editRedoStack.pop();if(!cmd){toast('تاریخچهٔ ازنو خالی است.');return}const eq=EQI.get(cmd.id);if(eq){applyEqSnapshot(eq,cmd.after);unsavedEquipIds.add(cmd.id)}editUndoStack.push(cmd);if(editSession&&editSession.id===cmd.id&&eq){editSession.committed=cmd.after;editSession.original=cmd.after;editDirty=false;populateEditInputs(eq);updateEditStatus();renderInfo()}toast('تغییر دوباره اعمال شد.')}
function resetEdit(){if(!editSession)return;const eq=EQI.get(editSession.id);if(!eq)return;const b=eq.base||{x:eq.x,z:eq.z,y:eq.y,rx:0,ry:0,rz:0,sx:1,sy:1,sz:1};applyEqSnapshot(eq,{x:b.x,z:b.z,y:b.y,rx:b.rx||0,ry:b.ry||0,rz:b.rz||0,sx:b.sx==null?1:b.sx,sy:b.sy==null?1:b.sy,sz:b.sz==null?1:b.sz});editDirty=!sameSnap(snapshotEq(eq),editSession.committed);populateEditInputs(eq);updateEditStatus();toast('تجهیز به موقعیت اولیه بازگشت (پیش‌نمایش).')}
function savedSnapFor(eq){if(!eq)return null;const direct=savedEquipEdits[eq.id];if(direct&&(!direct.name||direct.name===eq.name))return direct;return Object.values(savedEquipEdits||{}).find(t=>t&&t.name===eq.name&&t.type===eq.type)||null}
function applySavedEquipmentEdits(){Object.entries(savedEquipEdits||{}).forEach(([id,t])=>{if(!t||!t.name)return;let eq=EQUIP.find(e=>e.name===t.name&&e.type===t.type)||null;if(!eq)return;const s={x:+t.x,z:+t.z,y:+t.y,rx:+t.rx||0,ry:+t.ry||0,rz:+t.rz||0,sx:t.sx==null?1:+t.sx,sy:t.sy==null?1:+t.sy,sz:t.sz==null?1:+t.sz};if(isFinite(s.x)&&isFinite(s.z)){eq.x=s.x;eq.z=s.z}if(isFinite(s.y))eq.y=s.y;eq.rx=s.rx;eq.ry=s.ry;eq.rz=s.rz;eq.sx=s.sx;eq.sy=s.sy;eq.sz=s.sz;eq._edited=true;updateEqFeature(eq)})}
function readEditInputs(){if(!editSession)return;const eq=EQI.get(editSession.id);if(!eq||!eq.obj)return;const E=parseFloat($('eE').value),N=parseFloat($('eN').value),Y=parseFloat($('eY').value),rx=parseFloat($('eRX').value)||0,ry=parseFloat($('eRY').value)||0,rz=parseFloat($('eRZ').value)||0,sx=parseFloat($('eSX').value)||1,sy=parseFloat($('eSY').value)||1,sz=parseFloat($('eSZ').value)||1;if(isFinite(E))eq.obj.position.x=E-E0;if(isFinite(N))eq.obj.position.z=-(N-N0);if(isFinite(Y))eq.obj.position.y=Y;eq.obj.rotation.set(rx*Math.PI/180,ry*Math.PI/180,rz*Math.PI/180);eq.obj.scale.set(clamp(sx,.05,50),clamp(sy,.05,50),clamp(sz,.05,50));scheduleEditPreview(true)}
$('editPick').onchange=()=>{const id=$('editPick').value;if(id)select(id,true);else detachEdit()};$('editPickMap').onclick=()=>{$('tool').classList.remove('open');toast('روی یک تجهیز مخابراتی در نقشه یا مدل کلیک کنید.')};$('editHide').onclick=()=>$('tool').classList.remove('open');
document.querySelectorAll('#editMode button').forEach(b=>b.onclick=()=>setEditMode(b.dataset.mode));
['eE','eN','eY','eRX','eRY','eRZ','eSX','eSY','eSZ'].forEach(id=>{const el=$(id);if(el)el.onchange=readEditInputs});
$('editApply').onclick=()=>applyEdit(false);$('editSave').onclick=saveEdit;$('editCancel').onclick=()=>cancelEditPreview(false);$('editUndo').onclick=undoEdit;$('editRedo').onclick=redoEdit;$('editReset').onclick=resetEdit;
renderEditTargets();updateEditStatus();

/* ---------- measurement UI ---------- */
$('measMode').querySelectorAll('button').forEach(b=>b.onclick=()=>{M.mode=b.dataset.mode;M.pts=[];M.preview=null;M.object=null;M.finished=false;$('measMode').querySelectorAll('button').forEach(x=>x.classList.toggle('on',x===b));startMeasure(M.active);toast(M.mode==='area'?'حالت مساحت: چندضلعی را رسم کنید.':M.mode==='height'?'حالت ارتفاع: دو نقطه انتخاب کنید.':M.mode==='object'?'حالت ارتفاع شیء: یک ساختمان/برج/تجهیز را انتخاب کنید.':'حالت فاصله: چند نقطه انتخاب کنید.')});
$('mUnitLen').onchange=()=>{M.unitLen=$('mUnitLen').value;renderMeasure()};$('mCable').onchange=()=>{M.allowCable=$('mCable').checked;toast(M.allowCable?'برداشت روی کابل سه‌بعدی فعال شد.':'برداشت روی کابل غیرفعال شد.')};$('mUnitArea').onchange=()=>{M.unitArea=$('mUnitArea').value;renderMeasure()};
$('mStart').onclick=()=>startMeasure(!M.active);$('mUndo').onclick=undoMeasure;$('mFinish').onclick=finishMeasure;$('mClear').onclick=clearMeasure;

/* ---------- cut impact UI ---------- */
(function fillCutCatalogue(){
  const groups=[];
  const by={};cabs.forEach(r=>(by[r.kind]||(by[r.kind]=[])).push(r));
  Object.keys(KL).filter(k=>by[k]).forEach(k=>groups.push(`<optgroup label="مخابرات — ${KL[k]}">`+by[k].map(r=>`<option value="${r.id}">${r.label}${r.noRoute?' · بدون مسیر':''}</option>`).join('')+'</optgroup>'));
  ['water','electricity','gas'].forEach(u=>{
    const lines=CITY_UTIL[u].lines.slice().sort((a,b)=>String(a.name||a.id).localeCompare(String(b.name||b.id),'fa'));
    if(lines.length)groups.push(`<optgroup label="${UTIL_LABEL[u]} — خط">`+lines.map(a=>`<option value="${a.id}">${a.name||a.subtype||a.id} · ${a.id}</option>`).join('')+'</optgroup>');
    const svc=CITY_UTIL[u].services.slice().sort((a,b)=>String(a.building).localeCompare(String(b.building)));
    if(svc.length)groups.push(`<optgroup label="${UTIL_LABEL[u]} — انشعاب">`+svc.map(a=>`<option value="${a.id}">${a.building} · ${a.id}</option>`).join('')+'</optgroup>');
  });
  $('cutc').innerHTML='<option value="">— انتخاب دارایی خطی —</option>'+groups.join('');
})();
$('cutb').onclick=()=>runCut();$('cutroute').onclick=()=>{if(S.selCable==null){toast('سناریوی حاد مسیر داکت فقط برای کابل مخابراتی است؛ ابتدا یک کابل انتخاب کنید.');return}impactRoute(S.selCable,false)};$('cutfocus').onclick=focusImpact;$('cutPick').onclick=()=>{$('tool').classList.remove('open');toast('روی کابل، خط یا لوله در نقشه یا مدل سه‌بعدی کلیک کنید.')};$('cutalt').onclick=showAltRoutes;$('cutshow').onclick=()=>showCutAsset();$('cutx').onclick=restoreImpact;
$('cutc').onchange=()=>{const v=$('cutc').value;if(v)selectCutAsset(v,false)};$('traceRun').onclick=traceSelected;$('tracePick').onclick=()=>{$('tool').classList.remove('open');toast('روی تجهیز، ترمینال یا کابل در نقشه کلیک کنید.')};$('traceFocus').onclick=focusTrace;$('traceClear').onclick=clearTrace;

/* ---------- buffer ---------- */
const BUF_COLOR={telecom:'#2f8cff',water:'#22b8cf',electricity:'#f59f00',gas:'#e64980',building:'#a855f7',conflict:'#ff8c1a'};
const BUF_LABEL={telecom:'مخابرات',water:'آب',electricity:'برق',gas:'گاز',building:'ساختمان',conflict:'تداخل'};
const BUF_ORDER=['telecom','water','electricity','gas','building','conflict'];
const BUF_Y={telecom:.9,water:.35,electricity:.5,gas:.65,building:.9,conflict:1.05};
const bufFC=o=>!o?EM:o.type==='FeatureCollection'?o:o.type==='Feature'?FC([o]):EM;
function drawRoute(){const g=[];if(S.route.length>1)g.push({type:'Feature',geometry:{type:'LineString',coordinates:S.route},properties:{}});S.route.forEach(c=>g.push({type:'Feature',geometry:{type:'Point',coordinates:c},properties:{}}));const src=map.getSource('rt');if(src)src.setData(FC(g));route3d();if(S.draw)$('bres').textContent=`${nf(S.route.length,0)} نقطه ثبت شد؛ برای محاسبه «پایان و محاسبه» را بزنید.`;updateNetBar('buf')}
let rt3=null;function route3d(){if(rt3){world.remove(rt3);rt3.geometry.dispose();rt3.material.dispose();rt3=null}if(S.route.length<2)return;rt3=new THREE.Line(new THREE.BufferGeometry().setFromPoints(S.route.map(c=>{const[e,n]=fwd(c[0],c[1]);return new THREE.Vector3(e-E0,.5,-(n-N0))})),new THREE.LineBasicMaterial({color:0x22d3ee}));world.add(rt3)}
function bufShape(g){const pts=[],segs=[],rings=[];const addLine=(line,closed=false)=>{const lp=(line||[]).map(p=>ll2loc(p[0],p[1]));if(lp.length<2)return;if(closed&&lp.length>1)lp.push(lp[0]);lp.forEach(p=>pts.push(p));for(let i=1;i<lp.length;i++)segs.push([lp[i-1],lp[i]]);return lp};
  if(!g)return{pts,segs,rings};
  if(g.type==='Point')pts.push(ll2loc(g.coordinates[0],g.coordinates[1]));
  else if(g.type==='LineString')addLine(g.coordinates);
  else if(g.type==='MultiLineString')(g.coordinates||[]).forEach(l=>addLine(l));
  else if(g.type==='Polygon')(g.coordinates||[]).forEach((r,i)=>{const lp=addLine(r,true);if(lp&&i===0)rings.push(lp)});
  else if(g.type==='MultiPolygon')(g.coordinates||[]).forEach(p=>(p||[]).forEach((r,i)=>{const lp=addLine(r,true);if(lp&&i===0)rings.push(lp)}));
  return{pts,segs,rings}}
function bufDist(a,b){if(!a.pts.length||!b.pts.length)return Infinity;
  for(const r of a.rings)if(b.pts.some(p=>pip(p,r)))return 0;for(const r of b.rings)if(a.pts.some(p=>pip(p,r)))return 0;
  let best=Infinity;
  a.pts.forEach(p=>{if(b.segs.length)b.segs.forEach(([x,y])=>best=Math.min(best,psd(p,x,y)));else b.pts.forEach(q=>best=Math.min(best,Math.hypot(p[0]-q[0],p[1]-q[1])))});
  b.pts.forEach(p=>{if(a.segs.length)a.segs.forEach(([x,y])=>best=Math.min(best,psd(p,x,y)));else a.pts.forEach(q=>best=Math.min(best,Math.hypot(p[0]-q[0],p[1]-q[1])))});
  if(a.segs.length&&b.segs.length)a.segs.forEach(A=>b.segs.forEach(B=>{best=Math.min(best,sd(A[0],A[1],B[0],B[1]))}));
  return best}
function clearBuffer3D(){if(!G.buf)return;G.buf.children.slice().forEach(o=>{G.buf.remove(o);disposeObject(o)});G.buf.visible=false}
function renderBuffer3D(items){clearBuffer3D();if(!items.length)return;const root=G.buf;root.visible=true;
  items.forEach(it=>{const g=it.feature&&it.feature.geometry;if(!g||it.group==='building')return;const col=new THREE.Color(it.color),y=BUF_Y[it.group]||.7;
    if(g.type==='Point'){const p=ll2loc(g.coordinates[0],g.coordinates[1]),m=new THREE.Mesh(new THREE.SphereGeometry(it.group==='conflict'?1.5:.9,10,10),new THREE.MeshBasicMaterial({color:col,transparent:true,opacity:.95}));m.position.set(p[0],y,p[1]);m.renderOrder=60;root.add(m);return}
    const lines=g.type==='LineString'?[g.coordinates]:g.type==='MultiLineString'?(g.coordinates||[]):[];const pos=[];lines.forEach(line=>(line||[]).forEach((c,i)=>{if(!i)return;const a=ll2loc(line[i-1][0],line[i-1][1]),b=ll2loc(c[0],c[1]);pos.push(a[0],y,a[1],b[0],y,b[1])}));
    if(!pos.length)return;const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));const line=new THREE.LineSegments(geo,new THREE.LineBasicMaterial({color:col,transparent:true,opacity:.95}));line.renderOrder=60;root.add(line)})}
function bufferRows(items,selectedId){let h='';BUF_ORDER.forEach(g=>{const list=items.filter(x=>x.group===g);if(!list.length)return;h+=`<div class="buf-group"><div class="buf-gtitle" style="color:${BUF_COLOR[g]}">${BUF_LABEL[g]} · ${nf(list.length,0)}</div><div class="res tall">`+list.slice(0,60).map(x=>`<div data-id="${esc(x.id)}"><b>${esc(x.name)}${x.id===selectedId?' <span class="muted">(مرجع)</span>':''}</b><span class="res-meta">${nf(x.dist,1)} m</span></div>`).join('')+(list.length>60?`<div class="muted">و ${nf(list.length-60,0)} مورد دیگر…</div>`:'')+`</div></div>`});return h}
function renderBufferResult(items,selectedId,radius){const f=byId.get(selectedId),name=f&&(f.properties.name||f.properties.label)?(f.properties.name||f.properties.label):selectedId;const counts=BUF_ORDER.map(g=>[g,items.filter(x=>x.group===g).length]).filter(x=>x[1]);$('bres').innerHTML=`<div class="buf-sum"><b>${esc(name)}</b><div class="kv"><span>شعاع حریم</span><b>${nf(radius,0)} متر</b></div><div class="kv"><span>عارضه‌های داخل حریم</span><b>${nf(items.length,0)}</b></div><div class="buf-chips">`+counts.map(([g,n])=>`<span style="color:${BUF_COLOR[g]}">${BUF_LABEL[g]} ${nf(n,0)}</span>`).join('')+`</div></div>`+(items.length?bufferRows(items,selectedId):'<div class="muted" style="margin-top:8px">عارضهٔ دیگری در این حریم نیست.</div>');$('bres').querySelectorAll('[data-id]').forEach(d=>d.onclick=()=>select(d.dataset.id))}
function runEntityBuffer(id,fit){
  endDraw();
  const f=byId.get(id);if(!f||!f.geometry){toast('این عارضه هندسهٔ قابل تحلیل ندارد.');return}
  const radius=Math.max(1,Math.min(500,+(($('br')&&$('br').value)||25)));S.bufRadius=radius;
  const selShape=bufShape(f.geometry);if(!selShape.pts.length){toast('هندسهٔ این عارضه برای حریم قابل استفاده نیست.');return}
  const items=[],seen=new Set();
  const add=(fid,group,fallbackName)=>{if(seen.has(fid))return;const cf=byId.get(fid);if(!cf||!cf.geometry)return;const d=bufDist(selShape,bufShape(cf.geometry));if(d>radius+0.01)return;seen.add(fid);items.push({id:fid,group,color:BUF_COLOR[group]||'#22d3ee',name:(cf.properties&&(cf.properties.name||cf.properties.label))||fallbackName||fid,dist:d,feature:cf})};
  CH.filter(c=>!c.hidden).forEach(c=>add(c.id,'telecom',c.p.name||c.id));
  MH.forEach(x=>add(x.id,'telecom',x.properties.name));TM.forEach(x=>add(x.id,'telecom',x.properties.name));
  CAB.filter(r=>r.feature).forEach(r=>add(r.id,'telecom',r.label));EQUIP.forEach(e=>add(e.id,'telecom',e.name));
  byId.forEach((cf,fid)=>{const p=cf.properties||{},k=p.kind;if(k==='building')add(fid,'building',p.name);else if(k==='conflict')add(fid,'conflict',p.name);else if(k==='utility-line'||k==='utility-node'||k==='utility-service')add(fid,p.utility||'water',p.name)});
  items.sort((a,b)=>a.dist-b.dist||a.name.localeCompare(b.name));
  S.route=[];S.conf=new Set();S.bufMode='entity';S.bufEntity=id;S.bufNear=items;S.bufHi=new Map(items.map(x=>[x.id,x.color]));S.bufBounds=null;
  clearBuffer3D();
  let polyFC=EM;try{const base={type:'Feature',properties:{c:'#22d3ee'},geometry:f.geometry};const poly=f.geometry.type==='Point'?turf.circle(f.geometry.coordinates,radius,{units:'meters',steps:64}):turf.buffer(base,radius,{units:'meters'});polyFC=bufFC(poly);polyFC.features.forEach(x=>x.properties={c:'#22d3ee'});if(polyFC.features.length){const bb=turf.bbox(polyFC.features[0]);S.bufBounds=[[bb[0],bb[1]],[bb[2],bb[3]]]}}catch(e){}
  const bs=map.getSource('buf');if(bs)bs.setData(polyFC.features.length?polyFC:EM);
  const rt=map.getSource('rt');if(rt)rt.setData(EM);
  renderBuffer3D(items);renderBufferResult(items,id,radius);repaintAll();updateNetBar('buf');
  if(fit&&S.bufBounds&&mode!=='3d')map.fitBounds(S.bufBounds,{padding:60,maxZoom:19,duration:600});
  if(!items.length)toast('عارضه‌ای در این حریم پیدا نشد.');else toast(`حریم ${nf(radius,0)} متری: ${nf(items.length,0)} عارضه از دسته‌های مختلف.`)
}
function fitBuffer(){if(S.bufBounds&&mode!=='3d')map.fitBounds(S.bufBounds,{padding:60,maxZoom:19,duration:600});else if(S.bufEntity){const f=byId.get(S.bufEntity);if(f)zoomTo(f)}}
function runBuffer(){endDraw();const dist=+$('bd').value,ft=$('bf').value;S.conf=new Set();if(S.route.length<2){$('bres').textContent='حداقل دو نقطه روی نقشه بزنید.';repaintAll();updateNetBar('buf');return}
  S.bufMode='route';S.bufEntity=null;S.bufNear=[];S.bufHi=new Map();S.bufBounds=null;clearBuffer3D();
  const rp=S.route.map(c=>{const[e,n]=fwd(c[0],c[1]);return[e-E0,n-N0]}),car=CH.filter(c=>!c.hidden&&(ft==='all'||(ft.startsWith('kind:')?(usage.get(c.id)||[]).some(i=>D.cables[i].kind===ft.slice(5)):c.p.channel_type===ft))),res=[];let mn=Infinity,mc=null;
  car.forEach(c=>{let d=Infinity;for(let i=1;i<rp.length;i++)d=Math.min(d,sd(rp[i-1],rp[i],c.pa,c.pb));if(d<mn){mn=d;mc=c}if(d<dist){S.conf.add(c.id);res.push({c,d})}});res.sort((a,b)=>a.d-b.d);
  try{const rr=res.length?turf.buffer(FC(res.map(r=>({type:'Feature',geometry:r.c.f.geometry,properties:{}}))),dist,{units:'meters'}):null;const rfc=bufFC(rr);rfc.features.forEach(f=>f.properties={c:'#ff8c1a'});map.getSource('buf').setData(rfc.features.length?rfc:EM)}catch(e){}
  $('bres').innerHTML=`نزدیک‌ترین کانال: <b>${isFinite(mn)?nf(mn,2)+' m':'—'}</b>${mc?' ('+mc.p.name+')':''}<br>`+(res.length?`<span class="bad">${nf(res.length,0)} تعارض کمتر از ${dist} m</span><div class="res">`+res.slice(0,25).map(r=>`<div data-id="${r.c.id}">${r.c.p.name} — ${nf(r.d,2)} m</div>`).join('')+'</div>':'<span class="ok">بدون تعارض.</span>');
  $('bres').querySelectorAll('[data-id]').forEach(d=>d.onclick=()=>select(d.dataset.id));repaintAll();updateNetBar('buf')}
function endDraw(){S.draw=false;$('bdraw').classList.remove('on');map.getCanvas().style.cursor='';updateNetBar('buf')}
function clearBuffer(silent){endDraw();S.route=[];S.conf=new Set();S.bufEntity=null;S.bufMode=null;S.bufNear=[];S.bufHi=new Map();S.bufBounds=null;if(rt3){world.remove(rt3);rt3.geometry.dispose();rt3.material.dispose();rt3=null}clearBuffer3D();const rt=map.getSource('rt');if(rt)rt.setData(EM);const bf=map.getSource('buf');if(bf)bf.setData(EM);$('bres').textContent='یک عارضه را انتخاب کنید یا مسیر پیشنهادی را روی نقشه بکشید.';repaintAll();updateNetBar('buf');if(!silent)toast('حریم پاک شد.')}
$('bdraw').onclick=()=>{S.draw=true;S.route=[];S.conf=new Set();S.bufEntity=null;S.bufMode='route';S.bufNear=[];S.bufHi=new Map();S.bufBounds=null;clearBuffer3D();map.getSource('buf')&&map.getSource('buf').setData(EM);drawRoute();$('bdraw').classList.add('on');map.getCanvas().style.cursor='crosshair';$('bres').textContent='روی نقشه کلیک کنید؛ نقاط مسیر اضافه می‌شوند.';updateNetBar('buf');if(window.innerWidth<=900){$('tool').classList.remove('open');toast('روی نقشه کلیک کنید؛ برای محاسبه، «پایان و محاسبه» را از نوار روی نقشه بزنید.')}};$('bend').onclick=()=>{endDraw();runBuffer()};
$('bclr').onclick=()=>clearBuffer(false);$('bd').onchange=$('bf').onchange=()=>S.route.length>1&&runBuffer();
if($('bentity'))$('bentity').onclick=()=>{if(!S.sel){toast('ابتدا یک عارضه را انتخاب کنید.');return}runEntityBuffer(S.sel,true)};
if($('br'))$('br').onchange=()=>{if(S.bufMode==='entity'&&S.bufEntity)runEntityBuffer(S.bufEntity,false)};

/* ---------- centralized 2D/3D synchronization ---------- */
const SY={
  lockMap:0,lock3D:0,raf:0,lastSource:'3d',
  /* The 3D pane is taller/narrower than the 2D map.  A small default offset
     makes the initial 3D camera feel closer without cropping the 2D overview. */
  default3DBoost:1.0,default3DActive:false,
  clearDefaultBoost(){this.default3DActive=false},
  zoom3D(z){return z+(this.default3DActive?this.default3DBoost:0)},
  enabled(){return !!$('sync').checked},
  schedule(src){
    if(!this.enabled())return;
    const now=performance.now();
    if(src==='map'&&now<this.lockMap)return;
    if(src==='3d'&&now<this.lock3D)return;
    this.lastSource=src;
    if(this.raf)return;
    this.raf=requestAnimationFrame(()=>{this.raf=0;if(this.lastSource==='map')this.fromMap();else this.from3D()});
  },
  viewHeight(fallback){return (mode==='3d'?V.clientHeight:map.getCanvas().clientHeight)||V.clientHeight||fallback||900},
  distanceForZoom(lat,zoom,H){const mpp=78271.51696*Math.cos(lat*Math.PI/180)/Math.pow(2,zoom);return clamp(mpp*H/(2*Math.tan(cam.fov*Math.PI/360)),20,42000)},
  zoomForDistance(lat,dist,H){return clamp(Math.log2(78271.51696*Math.cos(lat*Math.PI/180)*H/(2*dist*Math.tan(cam.fov*Math.PI/360))),0,20)},
  applyCamera(center,zoom,bearing){
    const[x,z]=ll2loc(center[0],center[1]),H=this.viewHeight();
    const dist=this.distanceForZoom(center[1],zoom,H);
    const polar=clamp(typeof ctl.getPolarAngle==='function'?ctl.getPolarAngle():Math.PI/3,.10,ctl.maxPolarAngle-.02);
    const az=-(bearing||0)*Math.PI/180;
    ctl.target.set(x,0,z);
    cam.position.set(x+Math.sin(polar)*Math.sin(az)*dist,Math.cos(polar)*dist,z+Math.sin(polar)*Math.cos(az)*dist);
    this.lock3D=performance.now()+90;
  },
  fromMap(){
    if(!this.enabled())return;
    if(performance.now()<this.lock3D)return;
    try{const c=map.getCenter(),z=this.zoom3D(map.getZoom()),b=map.getBearing();this.applyCamera([c.lng,c.lat],z,b);this.updateBadge('map')}catch(_){}
  },
  from3D(){
    if(!this.enabled())return;
    if(performance.now()<this.lockMap)return;
    try{
      const t=ctl.target,dist=cam.position.distanceTo(t);if(!isFinite(dist)||dist<1)return;
      const c=loc2ll(t.x,t.z),H=this.viewHeight(),z=this.zoomForDistance(c[1],dist,H)-(this.default3DActive?this.default3DBoost:0);
      const off=cam.position.clone().sub(t),az=Math.atan2(off.x,off.z),bearing=((-az*180/Math.PI+540)%360)-180;
      const cur=map.getCenter();
      if(Math.abs(cur.lng-c[0])>1e-7||Math.abs(cur.lat-c[1])>1e-7||Math.abs(map.getZoom()-z)>.015||Math.abs(((map.getBearing()-bearing+540)%360)-180)>.35){
        this.lockMap=performance.now()+90;map.jumpTo({center:c,zoom:z,bearing});
      }
      this.updateBadge('3d');
    }catch(_){}
  },
  applyAll(){if(!this.enabled())return;if(this.lastSource==='map')this.fromMap();else this.from3D();this.updateBadge(this.lastSource)},
  updateBadge(src){const on=this.enabled(),b=$('hudSync');if(b){b.classList.toggle('on',on);b.title=on?`همگام فعال — ${src==='3d'?'۳بعدی → ۲بعدی':'۲بعدی → ۳بعدی'}`:'همگام غیرفعال'}}
};
map.on('move',()=>SY.schedule('map'));
/* Clear the startup-only 3D zoom once the user actually navigates. */
map.on('dragstart',()=>SY.clearDefaultBoost());
map.on('wheel',()=>SY.clearDefaultBoost());
map.on('touchstart',()=>SY.clearDefaultBoost());
map.on('click',()=>SY.clearDefaultBoost());
ctl.addEventListener('start',()=>SY.clearDefaultBoost());
ctl.addEventListener('change',()=>SY.schedule('3d'));
$('sync').onchange=()=>{SY.updateBadge(SY.lastSource);if($('sync').checked)SY.applyAll()};

/* ---------- view / controls ---------- */
function setMode(m){mode=m;$('views').className=m==='split'?'split':'v'+m;['2d','3d','sp'].forEach(x=>$('m'+x).classList.toggle('on',x===(m==='split'?'sp':m)));setTimeout(()=>{map.resize();const w=V.clientWidth,h=V.clientHeight;if(w){ren.setSize(w,h);cam.aspect=w/h;cam.updateProjectionMatrix()}SY.applyAll()},60)}
$('m2d').onclick=()=>setMode('2d');$('m3d').onclick=()=>setMode('3d');$('msp').onclick=()=>setMode('split');addEventListener('resize',()=>setMode(mode));
function fitAll(){const[a,b]=bnd.map(c=>fwd(c[0],c[1])),cx=(a[0]+b[0])/2-E0,cz=-((a[1]+b[1])/2-N0),c=inv(cx+E0,-cz+N0);const lat=c[1],span=Math.max((b[1]-a[1])*111320,(b[0]-a[0])*111320*Math.cos(lat*Math.PI/180));const z=clamp(SY.zoomForDistance(lat,Math.max(span*.72,90)/(2*Math.tan(cam.fov*Math.PI/360)),SY.viewHeight()),11,19);SY.lastSource='map';if(mode!=='3d'){map.fitBounds(bnd,{padding:36,duration:650})}if(mode==='3d'||!$('sync').checked){SY.applyCamera(c,z,0);SY.lockMap=performance.now()+120;map.jumpTo({center:c,zoom:z,bearing:0})}toast('نمای کلی منطقه بازنشانی شد.')}
$('fitAll').onclick=fitAll;
document.querySelectorAll('#hud button').forEach(b=>b.onclick=()=>{const a=b.dataset.hud;if(a==='home')fitAll();else if(a==='sync'){$('sync').checked=!$('sync').checked;$('sync').dispatchEvent(new Event('change'))}else if(a==='top'){const t=ctl.target.clone();cam.position.set(t.x,t.y+Math.max(400,cam.position.distanceTo(t)*.8),t.z+.01)}else{const d=cam.position.clone().sub(ctl.target);cam.position.set(ctl.target.x+d.x,ctl.target.y+Math.max(40,d.length()*.7),ctl.target.z+d.z)}});
['lMh','lCh','lTm','lCab','lEq','lBl','lRoad','lOsm','lLib'].forEach(i=>{if($(i))$(i).onchange=vis});$('basemap').onchange=()=>setBasemap($('basemap').value,false);
$('twoRowCables').onchange=()=>{placeCables();data2d();toast(twoRowCables()?'چیدمان دو ردیفهٔ کابل‌ها فعال شد.':'چیدمان تک‌ردیفه فعال شد.')};$('lOsmSample').onchange=()=>{applyBasemapVisibility();if($('lOsmSample').checked&&S.basemap==='osm'){SY.lastSource='map';map.fitBounds([[OSM_SAMPLE_BOUNDS[0][0],OSM_SAMPLE_BOUNDS[3][1]],[OSM_SAMPLE_BOUNDS[2][0],OSM_SAMPLE_BOUNDS[1][1]]],{padding:40,duration:650});toast('کاشی نمونهٔ OSM از آدرس ارسالی نمایش داده شد.')}};

$('cby').onchange=()=>{S.cby=$('cby').value;data2d();paint3d();legend()};
$('sym').oninput=()=>{place3d();repaintAll()};
$('vex').oninput=()=>{place3d();repaintAll()};
$('gop').oninput=()=>gnd.material.opacity=+$('gop').value;
$('shadows').onchange=()=>{ren.shadowMap.enabled=$('shadows').checked;dl.castShadow=$('shadows').checked;scene.traverse(o=>{if(o.isMesh&&o!==gnd&&o!==grid)o.material&&(o.material.needsUpdate=true)})};
['sec','sax','sp'].forEach(i=>$(i).oninput=applyClip);
$('real').onclick=()=>{$('sym').value=1;$('vex').value=1;place3d();repaintAll()};
$('rst').onclick=()=>{$('sym').value=4;$('vex').value=5;$('gop').value=.45;gnd.material.opacity=.45;$('sec').checked=false;applyClip();place3d();repaintAll();fitAll()};
$('lBl').onchange=()=>{if(blMesh)blMesh.visible=$('lBl').checked;vis()};
$('bop').oninput=()=>{if(bMat)bMat.opacity=+$('bop').value};
$('lUn').onchange=()=>{setUn();repaintAll()};
if($('btnScen'))$('btnScen').onclick=()=>openTool('scenarios');
$('scenClose').onclick=()=>$('scenBar').classList.add('hidden');$('toolClose').onclick=()=>$('tool').classList.remove('open');if($('netReset'))$('netReset').onclick=()=>resetNetworkOverlays();

/* ---------- theme ---------- */
function applyTheme(t,silent){document.documentElement.dataset.theme=t;try{localStorage.setItem('foolad-theme',t)}catch(_){};const dark=t!=='light';if(map.getLayer('bg'))map.setPaintProperty('bg','background-color',dark?'#0a1320':'#cddbe9');scene.background.set(dark?0x0a1422:0xb7ccdf);scene.fog.color.set(dark?0x0a1422:0xb7ccdf);try{if(gnd&&gnd.material)gnd.material.color.set(dark?0x263126:0x7c8f63);if(roadMesh&&roadMesh.material)roadMesh.material.color.set(dark?0x2d3540:0xc9b7a0);if(treeMeshes[1]&&treeMeshes[1].material)treeMeshes[1].material.color.set(dark?0x2f6b3d:0x4b7d45)}catch(_){}BASEMAPS.forEach((id,k)=>{if(!map.getLayer(id))return;const g=id!=='osm';map.setPaintProperty(id,'raster-brightness-max',dark?(g?.9:.72):1);map.setPaintProperty(id,'raster-saturation',dark?(g?-.12:-.55):(g?0:-.12));map.setPaintProperty(id,'raster-contrast',dark?.03:.02);map.setPaintProperty(id,'raster-opacity',dark?.96:1)});if(!silent)toast(dark?'تم تیره فعال شد.':'تم روشن فعال شد.')}
$('btnTheme').onclick=()=>applyTheme(document.documentElement.dataset.theme==='light'?'dark':'light');
document.documentElement.dataset.theme='light';

/* ---------- target-style app header ---------- */
function hdrTick(){
  const clock=$('hdrClock'),date=$('hdrDate');if(!clock||!date)return;
  const now=new Date();
  clock.textContent=now.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'});
  try{
    const parts=new Intl.DateTimeFormat('fa-IR-u-nu-latn',{weekday:'long',day:'numeric',month:'long',year:'numeric'}).formatToParts(now);
    const p={};parts.forEach(x=>{if(x.type!=='literal')p[x.type]=x.value});
    date.textContent=('امروز '+(p.weekday||'')+' '+(p.day||'')+' '+(p.month||'')+' '+(p.year||'')).replace(/\s+/g,' ').trim();
  }catch(_){date.textContent='امروز'}
}
hdrTick();setInterval(hdrTick,30000);
const hdrLogout=$('hdrLogout');if(hdrLogout)hdrLogout.onclick=()=>{try{sessionStorage.removeItem('jay.auth')}catch(_){};location.reload()};
const railToggle=$('railToggle');
if(railToggle)railToggle.onclick=()=>{
  const m=document.querySelector('main'),open=m.classList.toggle('rail-open');
  railToggle.setAttribute('aria-expanded',String(open));
  railToggle.title=open?'بستن منو':'منو';
  setTimeout(()=>{map.resize();const w=V.clientWidth,h=V.clientHeight;if(w){ren.setSize(w,h);cam.aspect=w/h;cam.updateProjectionMatrix()}SY.applyAll()},260);
};
let wasMobile=window.innerWidth<=900;
window.addEventListener('resize',()=>{
  const nowMobile=window.innerWidth<=900;
  if(nowMobile===wasMobile)return;
  wasMobile=nowMobile;
  if(nowMobile){
    const m=document.querySelector('main');m&&m.classList.remove('rail-open');
    railToggle&&railToggle.setAttribute('aria-expanded','false');railToggle&&(railToggle.title='منو');
    const tb=$('tool');tb&&tb.classList.remove('open');
  }
});
const railEl=$('rail');
if(railEl)railEl.addEventListener('click',e=>{
  if(window.innerWidth>900||!e.target.closest('button'))return;
  const m=document.querySelector('main');
  if(!m||!m.classList.contains('rail-open'))return;
  m.classList.remove('rail-open');railToggle&&railToggle.setAttribute('aria-expanded','false');railToggle&&(railToggle.title='منو');
  setTimeout(()=>{map.resize();const w=V.clientWidth,h=V.clientHeight;if(w){ren.setSize(w,h);cam.aspect=w/h;cam.updateProjectionMatrix()}SY.applyAll()},260);
});

/* ---------- tool panel width ---------- */
const TOOL_W_KEY='foolad-tool-width';
const TOOL_MIN_W=300;
let toolWCur=0;
let toolWPref=0;
function toolDefaultW(){return window.innerWidth<=1380?300:330}
function toolMaxW(){
  const m=document.querySelector('main');if(!m)return 560;
  const rail=$('rail'),info=$('info');
  const railW=rail?rail.getBoundingClientRect().width:60;
  const infoOn=info&&getComputedStyle(info).display!=='none'&&!m.classList.contains('no-info');
  const infoW=infoOn?info.getBoundingClientRect().width:0;
  return Math.max(TOOL_MIN_W,Math.min(560,Math.round(m.clientWidth-railW-infoW-56-300)));
}
function positionToolResize(){
  const h=$('toolResize'),t=$('tool');if(!h||!t)return;
  if(window.innerWidth<=900){h.style.display='none';return}
  const r=t.getBoundingClientRect();
  if(!r.width||!r.height||getComputedStyle(t).display==='none'){h.style.display='none';return}
  h.style.display='flex';
  h.style.top=Math.round(r.top)+'px';
  h.style.height=Math.round(r.height)+'px';
  h.style.left=Math.round(r.left-14)+'px';
}
function applyToolW(w,save){
  const m=document.querySelector('main');if(!m)return;
  const max=toolMaxW();
  w=Math.round(Math.max(TOOL_MIN_W,Math.min(w||toolDefaultW(),max)));
  m.style.setProperty('--tool-w',w+'px');
  toolWCur=w;
  if(save)toolWPref=w;
  const h=$('toolResize');
  if(h){h.setAttribute('aria-valuenow',String(w));h.setAttribute('aria-valuemin',String(TOOL_MIN_W));h.setAttribute('aria-valuemax',String(max))}
  positionToolResize();
  if(save){try{localStorage.setItem(TOOL_W_KEY,String(w))}catch(_){}}
}
function toggleToolW(){
  const t=$('tool'),def=toolDefaultW(),wide=Math.min(520,toolMaxW());
  const cur=t?Math.round(t.getBoundingClientRect().width):(toolWCur||def);
  applyToolW(cur>def+20?def:wide,true);
}
function initToolResize(){
  const h=$('toolResize');if(!h)return;
  let saved=0;try{saved=parseFloat(localStorage.getItem(TOOL_W_KEY))||0}catch(_){}
  if(saved)toolWPref=saved;
  if(saved&&window.innerWidth>900)applyToolW(saved,false);
  positionToolResize();
  h.setAttribute('aria-valuemin',String(TOOL_MIN_W));
  h.setAttribute('aria-valuemax',String(toolMaxW()));
  h.setAttribute('aria-valuenow',String(toolWCur||toolDefaultW()));
  let drag=null;
  const start=e=>{
    if(window.innerWidth<=900||e.button!==0)return;
    e.preventDefault();
    drag={x:e.clientX,w:$('tool').getBoundingClientRect().width,moved:false,pid:e.pointerId};
    h.classList.add('dragging');document.body.classList.add('tool-resizing');
    try{h.setPointerCapture(e.pointerId)}catch(_){}
  };
  const move=e=>{
    if(!drag||e.pointerId!==drag.pid)return;
    const dx=drag.x-e.clientX;
    if(Math.abs(dx)>3)drag.moved=true;
    if(!drag.moved)return;
    e.preventDefault();
    applyToolW(drag.w+dx,false);
  };
  const end=e=>{
    if(!drag||(e.pointerId!=null&&e.pointerId!==drag.pid))return;
    const moved=drag.moved;drag=null;
    h.classList.remove('dragging');document.body.classList.remove('tool-resizing');
    try{h.releasePointerCapture(e.pointerId)}catch(_){}
    if(moved)applyToolW(toolWCur,true);else toggleToolW();
  };
  const cancel=()=>{
    if(!drag)return;
    drag=null;h.classList.remove('dragging');document.body.classList.remove('tool-resizing');
  };
  h.addEventListener('pointerdown',start);
  h.addEventListener('pointermove',move);
  h.addEventListener('pointerup',end);
  h.addEventListener('pointercancel',cancel);
  h.addEventListener('dblclick',e=>{e.preventDefault();applyToolW(toolDefaultW(),true)});
  h.addEventListener('keydown',e=>{
    if(e.key==='Enter'||e.key===' '){e.preventDefault();toggleToolW();return}
    if(e.key==='Home'){e.preventDefault();applyToolW(toolDefaultW(),true);return}
    if(e.key==='End'){e.preventDefault();applyToolW(Math.min(520,toolMaxW()),true);return}
    if(e.key==='ArrowLeft'){e.preventDefault();applyToolW((toolWCur||toolDefaultW())+20,true);return}
    if(e.key==='ArrowRight'){e.preventDefault();applyToolW((toolWCur||toolDefaultW())-20,true);return}
  });
  window.addEventListener('resize',()=>{
    if(window.innerWidth>900&&toolWPref)applyToolW(toolWPref,false);
    positionToolResize();
  });
  try{new ResizeObserver(positionToolResize).observe($('tool'))}catch(_){}
  const m=document.querySelector('main');
  try{new MutationObserver(()=>{if(toolWPref)applyToolW(toolWPref,false);else positionToolResize()}).observe(m,{attributes:true,attributeFilter:['class']})}catch(_){}
  setTimeout(positionToolResize,300);
}
initToolResize();

/* ---------- scenarios ---------- */
function dramaticCableIndex(){const full=cableGraph(),root=maxDegreeNode(full),base=bfsNodes(full,root);let best=null,bs=-1;for(const rec of CAB){if(!rec.ends[0]||!rec.ends[1])continue;const after=bfsNodes(cableGraph(new Set([rec.i])),root);const iso=[...base].filter(n=>!after.has(n)).length;const shared=new Set();rec.ch.forEach(ch=>(usage.get(ch)||[]).forEach(j=>{if(j!==rec.i)shared.add(j)}));const score=iso*20+shared.size+rec.ch.length*.05;if(score>bs){bs=score;best=rec}}return best}

const SCENARIOS=[
  {id:'overview',title:'بررسی سه‌بعدی منطقه',desc:'نمای کلی ساختمان‌ها، معابر، کابل‌ها و تجهیزات مخابراتی.',steps:'۱) نمای ترکیبی ۲) پیمایش دوربین ۳) بررسی لایه‌ها',run(){setMode(window.innerWidth<=700?'3d':'split');clearNetworkAll(true);$('info').innerHTML='<div class="empty">برای شناسایی یک تجهیز، روی آن کلیک کنید.</div>';['lCh','lTm','lCab','lEq','lBl','lMh'].forEach(id=>$(id).checked=true);vis();fitAll();toast('سناریو ۱: نمای کلی منطقه فعال شد.')}},
  {id:'identify',title:'شناسایی تجهیز',desc:'انتخاب یک ایستگاه و نمایش شناسنامهٔ فنی، مکانی و شبکه‌ای.',steps:'۱) انتخاب برج/BTS ۲) مشاهدهٔ چهار سطح شناسنامه ۳) بزرگ‌نمایی',run(){openTool('equip');const e=EQUIP.find(x=>x.type==='tower')||EQUIP[0];if(e){select(e.id,true);toast('سناریو ۲: شناسنامهٔ تجهیز نمایش داده شد.')}}},
  {id:'cut',title:'قطع کابل و تحلیل اثر',desc:'قطع یک کابل، خط یا لوله و محاسبهٔ تجهیزات، ساختمان‌ها و سرویس‌های متأثر.',steps:'۱) انتخاب دارایی ۲) تحلیل توپولوژی ۳) بررسی مسیر جایگزین',run(){const cand=CAB.filter(r=>!r.sim&&r.kind==='fiber').sort((a,b)=>b.ch.length-a.ch.length)[0]||CAB.find(r=>!r.sim)||CAB[0];if(cand){openTool('cut');$('cutc').value=cand.id;impactCable(cand.id,true);toast('سناریو ۳: قطع کابل تحلیل شد؛ برای انتشار خرابی، «قطع مسیر داکت» را بزنید.')}}},
  {id:'measure',title:'اندازه‌گیری سه‌بعدی',desc:'اندازه‌گیری فاصله، مساحت، ارتفاع و اختلاف ارتفاع روی مدل.',steps:'۱) انتخاب حالت ۲) کلیک نقاط ۳) خواندن نتیجهٔ زنده',run(){setMode(window.innerWidth<=700?'3d':'split');openTool('meas');M.mode='distance';$('measMode').querySelectorAll('button').forEach(b=>b.classList.toggle('on',b.dataset.mode==='distance'));startMeasure(true);fitAll();toast('سناریو ۴: نقاط را روی مدل سه‌بعدی کلیک کنید.')}},
  {id:'equipment',title:'بررسی تجهیزات مخابراتی',desc:'مرور برج، BTS، کابینت فیبر، شلتر و پایه‌های شبکه.',steps:'۱) فیلتر نوع تجهیز ۲) انتخاب از فهرست ۳) بررسی وضعیت و اتصال',run(){openTool('equip');S.eqFilter=new Set(['tower']);renderEqPanel();vis();data2d();const e=EQUIP.find(x=>x.type==='tower');if(e)select(e.id,true);toast('سناریو ۵: فهرست تجهیزات مخابراتی نمایش داده شد.')}}
];
function renderScenarios(){if(!$('scenList'))return;$('scenList').innerHTML=SCENARIOS.map((s,i)=>`<button class="scen-card" data-scen="${s.id}"><b>${nf(i+1,0)}. ${s.title}</b><span>${s.desc}</span><small>${s.steps}</small></button>`).join('');$('scenList').querySelectorAll('[data-scen]').forEach(b=>b.onclick=()=>runScenario(b.dataset.scen))}
function runScenario(id){const s=SCENARIOS.find(x=>x.id===id);if(!s)return;s.run();$('scenTitle').textContent=s.title;$('scenSteps').textContent=s.steps;$('scenBar').classList.remove('hidden')}

/* ---------- toast & errors ---------- */
let toastT=null;function toast(msg){const t=$('toast');t.textContent=msg;t.classList.add('on');clearTimeout(toastT);toastT=setTimeout(()=>t.classList.remove('on'),3200)}
window.addEventListener('error',e=>{console.error(e.error||e.message);toast('خطای اجرایی: '+(e.message||'نامشخص'));});
window.addEventListener('unhandledrejection',e=>{console.error(e.reason);toast('خطای شبکه/اجرا: '+(e.reason?.message||e.reason||'نامشخص'))});
document.addEventListener('keydown',e=>{if(!document.documentElement.classList.contains('auth-ok'))return;if(e.target&&/INPUT|SELECT|TEXTAREA/.test(e.target.tagName))return;if(window.P3&&P3.onKey&&P3.onKey(e))return;if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'&&(groupOf(S.activeTool)==='edit'||editSession||editUndoStack.length)){e.preventDefault();if(e.shiftKey)redoEdit();else undoEdit();return}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='y'&&(groupOf(S.activeTool)==='edit'||editSession||editRedoStack.length)){e.preventDefault();redoEdit();return}if(e.key==='Escape'){if(M.active)startMeasure(false);else if(S.draw)endDraw();else if(S.impact)restoreImpact();else if(S.cutAsset)clearCutSelection();else if(S.trace.node||S.route.length||S.conf.size||S.bufMode==='entity'){clearNetworkAll(true);toast('نمایش شبکه پاک شد.')}else if(editSession&&editDirty)cancelEditPreview(false);else if(editSession){detachEdit();$('tool').classList.remove('open')}else{if(window.P2&&P2.exitMode)P2.exitMode();$('tool').classList.remove('open');$('info').classList.remove('open')}}else if(e.key==='1')setMode('2d');else if(e.key==='2')setMode('3d');else if(e.key==='3')setMode('split');else if(e.key.toLowerCase()==='m')openTool('meas');else if(e.key.toLowerCase()==='c')openTool('cut');else if(e.key.toLowerCase()==='f')fitAll();else if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();openTool('search');$('q').focus()}else if(e.key==='?')openTool('scenarios')});

/* ---------- 3D picking, hover tooltip & measure ---------- */
let dn=null,hoverT=0;
function resolveHit(h){if(!h||!h.object)return null;if(window.P3&&P3.resolveHit){const p3=P3.resolveHit(h);if(p3)return p3}const o=h.object;let eq=o.userData&&o.userData.eqId,p=o.parent;while(!eq&&p){eq=p.userData&&p.userData.eqId;p=p.parent}if(eq)return eq;if(o.userData&&o.userData.segIds&&h.index!=null)return o.userData.segIds[Math.floor(h.index/2)];if(o.userData&&o.userData.ids&&h.instanceId!=null)return o.userData.ids[h.instanceId];if(o.userData&&o.userData.cableIndex!=null)return'CAB:'+o.userData.cableIndex;if(o===blMesh){const r=blR.find(r=>h.faceIndex>=r[0]&&h.faceIndex<r[1]);return r?r[2].id:null}if(o===lid||o===shaft)return mhIds[h.instanceId];if(o===bodyI||o===roofI)return tmIds[h.instanceId];if(o===duct)return ductCh[h.instanceId];if(o.userData&&o.userData.id)return o.userData.id;let q=o.parent;while(q){if(q.userData&&q.userData.id)return q.userData.id;q=q.parent}return null}
function showTip(h,id,e){const tip=$('tooltip');if(!id){tip.classList.remove('on');return}const f=byId.get(id);if(!f){tip.classList.remove('on');return}const p=f.properties||{};let sub='';if(p.kind==='placed')sub=[p.floorName||'',p.role||'تجهیز داخلی'].filter(Boolean).join(' · ');else if(p.kind==='equipment')sub=EQT[p.eqType]||p.eqType;else if(p.kind==='cable')sub=(KL[p.cable_kind]||'کابل')+' · '+(p.sim?'مسیر مدل':'مسیر واقعی');else sub=KINDNAME[p.kind]||p.kind;tip.innerHTML=`<b>${p.name||p.label||id}</b><br><small>${sub||''}</small>`;const r=V.getBoundingClientRect();tip.style.left=Math.min(r.width-20,e.clientX-r.left+14)+'px';tip.style.top=Math.max(8,e.clientY-r.top-10)+'px';tip.classList.add('on')}
ren.domElement.addEventListener('pointerdown',e=>{dn=[e.clientX,e.clientY]});
ren.domElement.addEventListener('pointerup',e=>{if(window.P2&&P2.mode)return;if(window.JAY&&JAY.state&&JAY.state.losPick)return;if(window.P3&&P3.on3DClick&&P3.on3DClick(e))return;if(!dn||Math.hypot(e.clientX-dn[0],e.clientY-dn[1])>5)return;if(transform&&transform.dragging)return;if(S.draw)return;if(M.active&&isMeasureDoubleClick('3d',e.clientX,e.clientY)){finishAndStopMeasure();return}const skip=M.active?(M.mode==='object'||!M.allowCable):false;const h=pickAt(e,true,skip);if(M.active){if(M.mode==='object'){measureObjectFromHit(h);return}if(h){const p=(h.point||h).clone();setMeasureCursor(p);addMeasurePoint(p)}return}if(!h)return;const id=resolveHit(h);if(id){if(S.activeTool==='cut'&&String(id).startsWith('CAB:'))selectCableForFailure(id,false);else if(S.activeTool==='cut'&&cityAsset(id))selectCityForFailure(id,false);else if(S.activeTool==='cut'&&String(id).startsWith('CH:')){const ci=(usage.get(id)||[])[0];if(ci!=null)selectCableForFailure(ci,false);else{openTool('cut');toast('برای این کانال کابلی با مسیر ثبت‌شده یافت نشد.')}}else if(S.activeTool==='trace'){const n=traceNodeFor(id);if(n){traceNetwork(n);return}select(id)}else select(id)}});
ren.domElement.addEventListener('pointermove',e=>{if(window.P3&&P3.on3DMove)P3.on3DMove(e);const now=performance.now();if(M.active){if(M.finished)return;if(now-M.last<45)return;M.last=now;const p=pickPoint(e);if(p){setMeasureCursor(p);if(M.mode!=='object'&&(!M.preview||M.preview.distanceTo(p)>.35)){M.preview=p.clone();renderMeasure()}}return}if(now-hoverT<75)return;hoverT=now;const h=pickAt(e,false);const id=resolveHit(h);showTip(h,id,e);ren.domElement.style.cursor=id?'pointer':'default'});
ren.domElement.addEventListener('pointerleave',()=>{$('tooltip').classList.remove('on');setMeasureCursor(null)});
ren.domElement.addEventListener('dblclick',()=>{if(M.active)finishAndStopMeasure()});
ren.domElement.addEventListener('contextmenu',e=>e.preventDefault());

/* ---------- camera sync / render loop ---------- */

let fpsT=performance.now(),fpsN=0,fps=0;
(function loop(){requestAnimationFrame(loop);ctl.update();if(V.clientWidth){ren.render(scene,cam);updateMeasureLabels();fpsN++;const now=performance.now();if(now-fpsT>650){fps=Math.round(fpsN*1000/(now-fpsT));fpsN=0;fpsT=now;const alt=cam.position.y;const tx=ctl.target.x+E0,tz=-ctl.target.z+N0;$('fps').textContent=`${fps} FPS · ${Math.round(alt)} m`;$('status').textContent=`دوربین: E ${tx.toFixed(0)} / N ${tz.toFixed(0)} · ${Math.round(alt)} m · ${fps} FPS${window.ISP&&ISP.active?' · '+ISP.statusText():''}`}}})();

/* ---------- boot ---------- */
applyTheme('light',true);if($('basemap'))$('basemap').value=S.basemap;
place3d();paint3d();applyClip();setMode('split');legend();renderScenarios();data2d();vis();
try{loadModelBuildings();applyClip();vis();renderEqPanel();updateCounts()}catch(err){console.error(err);toast('خطا در ساخت مدل سه‌بعدی: '+err.message)}
openTool('dashboard');if(window.innerWidth<=900)$('tool').classList.remove('open');renderInfo();initDocs();
if(map.loaded()){$('boot').classList.add('gone')}else{map.once('load',()=>setTimeout(()=>$('boot').classList.add('gone'),350))}
setTimeout(()=>$('boot').classList.add('gone'),7000);
function focusSiteOnMap(){const b=(CITY&&CITY.meta&&CITY.meta.bbox)||[bnd[0][0],bnd[0][1],bnd[1][0],bnd[1][1]];const sync=()=>{try{SY.lock3D=0;const c=map.getCenter();SY.applyCamera([c.lng,c.lat],SY.zoom3D(map.getZoom()),map.getBearing());SY.updateBadge('map')}catch(_){}};const go=()=>{try{SY.lastSource='map';SY.default3DActive=true;map.fitBounds([[b[0],b[1]],[b[2],b[3]]],{padding:28,duration:0,bearing:0});SY.lockMap=performance.now()+120;setTimeout(sync,140);setTimeout(sync,520)}catch(_){}};if(map.loaded())go();else map.once('load',go)}
(function initial(){SY.lastSource='3d';SY.updateBadge('3d');const[a,b]=bnd.map(c=>fwd(c[0],c[1])),cx=(a[0]+b[0])/2-E0,cz=-((a[1]+b[1])/2-N0);ctl.target.set(cx,0,cz);cam.position.set(cx+700,900,cz+1200)})();focusSiteOnMap();


