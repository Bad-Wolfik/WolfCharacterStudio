import { restoreWolfSkin } from './wolfSkinTransfer';
import { coordinates } from './wolfShapeEditor';
import { defaultWolfItemFit, sanitizeFit, fitPoint } from './wolfFitZones';
export { defaultWolfItemFit } from './wolfFitZones';

const kinds = { Head:['crop_hair','side_hair','bob_hair'], Chest:['tee','sweater'], Waist:['jeans','shorts'], Shoes:['sneakers'] };
export const isWolfRefittable=(group,id)=>['Chest','Waist','Head'].includes(group)&&typeof id==='string'&&(id.startsWith('wolf_lib_')||kinds[group]?.includes(id.slice(5))&&id.startsWith('wolf_'));
const fitCache = new Map();
const states = new WeakMap();
const manual = new WeakMap();
const activeSessions = new WeakMap();
const activeJobs = new WeakSet();
const managerJobs = new WeakSet();
const prefs = new WeakMap();
const pendingRefit=new WeakSet();
const bodyMasks = new WeakMap();
let revision=0;
function layerKey(manager){const vrm=manager.getCurrentTraitVRM('Waist'),st=vrm&&states.get(vrm);return vrm?`${manager.getCurrentTraitID('Waist')}:${st?.revision??0}:${JSON.stringify(getWolfItemFit(vrm))}`:'';}
export function layerMesh(manager){const vrm=manager.getCurrentTraitVRM('Waist');if(!vrm||!isWolfRefittable('Waist',manager.getCurrentTraitID('Waist')))return null;const st=states.get(vrm);if(st?.status!=='ready'||!st.signature)return null;let result=null;vrm.scene.traverse(mesh=>{const g=mesh.geometry,gs=g&&geometryStates.get(g);if(!gs||!g.index?.array)return;const a=gs.attr,p=[];for(let i=0;i<a.count;i++)p.push(a.getX(i),a.getY(i),a.getZ(i));result={positions:p,faces:Array.from(g.index.array)};});return result;}

export function getWolfWarpPrefs(vrm){return {auto:true,mask:false,...prefs.get(vrm)};}
export function captureWolfWarpPrefs(vrm){const st=states.get(vrm);return {...getWolfWarpPrefs(vrm),refit:!!(st?.signature&&st.correctedSignature===st.signature&&st.report)||pendingRefit.has(vrm)};}
export function restoreWolfWarpPrefs(vrm,saved){setWolfWarpPrefs(vrm,saved);if(saved.refit===true)pendingRefit.add(vrm);else pendingRefit.delete(vrm);}
export function isWolfFitBusy(manager){return managerJobs.has(manager);}
export function wolfFitPending(manager){
 if(managerJobs.has(manager))return true;
 const session=activeSessions.get(manager);if(!session||session.vrm!==manager.getCurrentTraitVRM('Body'))return false;
 for(const group of ['Waist','Chest','Head']){
  const vrm=manager.getCurrentTraitVRM(group),id=manager.getCurrentTraitID(group),st=vrm&&states.get(vrm);
  if(!vrm||!isWolfRefittable(group,id)||!getWolfWarpPrefs(vrm).auto)continue;
  if(!st||st.status==='loading'||(st.status==='ready'&&!st.signature))return true;
  if(st.status!=='ready')continue;
  const key=group==='Chest'?layerKey(manager):'';
  if(st.attempt!==st.signature+'|'+key&&!(st.correctedSignature===st.signature&&st.layerKey===key))return true;
 }
 return false;
}
export function isWolfFitReady(manager,group){const session=activeSessions.get(manager),vrm=manager?.getCurrentTraitVRM(group),st=vrm&&states.get(vrm);return !!(session&&manager.getCurrentTraitVRM('Body')===session.vrm&&st?.status==='ready'&&st.signature);}
// Includes lower-layer revision: a prepared top is not valid against a different bottom.
export function getWolfFitStamp(manager,group){
 const session=activeSessions.get(manager),vrm=manager.getCurrentTraitVRM(group),st=vrm&&states.get(vrm);
 if(!session||session.vrm!==manager.getCurrentTraitVRM('Body')||!st?.signature||st.signature!==JSON.stringify(session.values)+JSON.stringify(getWolfItemFit(vrm)))return null;
 return JSON.stringify([st.signature,st.revision,group==='Chest'?layerKey(manager):'']);
}
export function getWolfWarpStatus(vrm){const st=states.get(vrm);return {busy:activeJobs.has(vrm),report:st?.report??null,error:st?.error??'',ready:st?.status==='ready'};}
export function setWolfWarpPrefs(vrm,next){if(!vrm)return;const old=getWolfWarpPrefs(vrm);prefs.set(vrm,{auto:next.auto===true,mask:next.mask===true});const st=states.get(vrm);if(st&&old.auto!==next.auto){st.attempt=null;st.changedAt=Date.now();}}
function restoreMask(mesh,info){if(mesh.geometry.index===info.applied)mesh.geometry.setIndex(info.base);}
export function releaseWolfBodyMask(manager){const session=activeSessions.get(manager);if(!session)return;session.vrm.scene.traverse(mesh=>{const info=bodyMasks.get(mesh);if(info){restoreMask(mesh,info);bodyMasks.delete(mesh);}});}
function updateBodyMask(manager,session){
 const rec=session.data.meta.meshes.find(m=>m.name==='body');if(!rec)return;
 const active=[];
 for(const group of ['Chest','Waist']){const vrm=manager.getCurrentTraitVRM(group),st=vrm&&states.get(vrm);if(vrm&&getWolfWarpPrefs(vrm).mask&&st?.hiddenFaces&&st.signature===st.correctedSignature)active.push(st);}
 session.vrm.scene.traverse(mesh=>{
  if(!mesh.isMesh||!session.meshes.some(m=>m.rec===rec&&m.geometry===mesh.geometry))return;
  const g=mesh.geometry;let info=bodyMasks.get(mesh);
  if(!manager.wolfRestPose||!active.length){if(info){restoreMask(mesh,info);bodyMasks.delete(mesh);}return;}
  if(info&&g.index!==info.applied){bodyMasks.delete(mesh);info=null;}
  const original=mesh.userData.origIndexBuffer||info?.base||g.index;
  if(!original?.array||!g.index||g.groups.length>1)return;
  if(info&&info.active.length===active.length&&active.every((st,i)=>st.hiddenFaces===info.active[i]))return;
  if(info){restoreMask(mesh,info);bodyMasks.delete(mesh);}
  const base=g.index;const hidden=new Set();for(const st of active)for(const i of st.hiddenFaces)hidden.add(i);
  const src=original.array, drop=new Set();for(const i of hidden){const j=i*3;if(j+2<src.length)drop.add(`${src[j]},${src[j+1]},${src[j+2]}`);}
  const keep=[];const a=base.array;for(let i=0;i<a.length;i+=3){if(!drop.has(`${a[i]},${a[i+1]},${a[i+2]}`))keep.push(a[i],a[i+1],a[i+2]);}
  if(keep.length===a.length)return;
  const applied=new base.constructor(new a.constructor(keep),1);g.setIndex(applied);bodyMasks.set(mesh,{base,applied,active:active.map(st=>st.hiddenFaces)});
 });
}

export function notifyWolfSkinGeometry(manager,group){const vrm=manager.getCurrentTraitVRM(group),st=vrm&&states.get(vrm);if(st){st.hiddenFaces=null;st.revision=++revision;}releaseWolfBodyMask(manager);}
export function getWolfItemFit(vrm){return {...defaultWolfItemFit,...manual.get(vrm)};}
export function setWolfItemFit(vrm,fit){if(!vrm)return;manual.set(vrm,sanitizeFit(fit));const st=states.get(vrm);if(st){st.revision=++revision;st.signature=null;st.correctedSignature=null;st.hiddenFaces=null;st.report=null;st.error='';st.attempt=null;st.changedAt=Date.now();}}

const geometryStates = new WeakMap();
function getFit(sex,kind,library) {
 const url=`/wolf-assets/${sex}/${library?"library":"wardrobe"}/${kind}.json`;
 if(!fitCache.has(url)) fitCache.set(url, fetch(url).then(r=>{if(!r.ok)throw Error(`HTTP ${r.status}: ${url}`);return r.json();}).then(f=>{
  if(!Number.isInteger(f.count)||f.count<=0||f.indices.length!==f.count*3||f.weights.length!==f.count*3)throw Error('Некорректная карта подгонки');
  return f;
 }).catch(e=>{fitCache.delete(url);throw e;}));
 return fitCache.get(url);
}
// Generated wardrobe uses the source model's skeleton and barycentric correspondence.
// This adjusts vertex positions, not bones or custom imported garments.
export function syncWolfWardrobe(manager,session,skipAuto=false) {
 if(!manager||!session||manager.getCurrentTraitVRM('Body')!==session.vrm)return;
 activeSessions.set(manager,session);
 const rec=session.data.meta.meshes.find(m=>m.name==='body'); if(!rec)return;
 const signature=JSON.stringify(session.values);
 let delta=null;
 let bodyHeight=session.wolfBodyHeight; if(!bodyHeight){bodyHeight=0;for(let i=0;i<rec.count;i++)bodyHeight=Math.max(bodyHeight,session.data.floats[rec.base+3*i+1]);session.wolfBodyHeight=bodyHeight=Math.max(bodyHeight,1);}

 for(const [group,allowed] of Object.entries(kinds)){
  const id=manager.getCurrentTraitID(group),vrm=manager.getCurrentTraitVRM(group);
  const library=typeof id==='string' && id.startsWith('wolf_lib_');
  const kind=library?id.slice(9):id?.startsWith('wolf_')?id.slice(5):'';
  if(!vrm||(!library&&!allowed.includes(kind)))continue;
  if(library&&!/^[a-z0-9_]+$/.test(kind))continue;
  let state=states.get(vrm);
  if(!state){state={status:'loading',signature:null};states.set(vrm,state);
   if(group==='Head'&&kind.startsWith('hm_')&&!prefs.has(vrm))prefs.set(vrm,{auto:false,mask:false});
   getFit(session.data.sex,kind,library).then(f=>{state.fit=f;state.status='ready';}).catch(e=>{state.status='error';state.error='Не удалось загрузить карту посадки: '+e.message;console.warn('Wolf wardrobe:',e);});
  }
  const settings=getWolfItemFit(vrm);const itemSignature=signature+JSON.stringify(settings);
  if(state.status!=='ready'||state.signature===itemSignature)continue;
  restoreWolfSkin(vrm,manager,group);
  const f=state.fit;
  if(!delta){const coord=coordinates(session.data,rec,session.values);delta=Float32Array.from(coord,(v,i)=>v-session.data.floats[rec.base+i]);}
  vrm.scene.traverse(mesh=>{
   if(!mesh.isMesh||!mesh.geometry)return;
   const g=mesh.geometry;let gs=geometryStates.get(g);
   const attr=g.getAttribute('position');if(!attr||attr.count!==f.count)return;
   if(!gs){const base=new Float32Array(f.count*3);for(let i=0;i<f.count;i++){base[3*i]=attr.getX(i);base[3*i+1]=attr.getY(i);base[3*i+2]=attr.getZ(i);}const a=attr.clone();g.setAttribute('position',a);let lo=Infinity,hi=-Infinity,zlo=Infinity,zhi=-Infinity;for(let i=0;i<f.count;i++){lo=Math.min(lo,base[3*i+1]);hi=Math.max(hi,base[3*i+1]);zlo=Math.min(zlo,base[3*i+2]);zhi=Math.max(zhi,base[3*i+2]);}gs={base,attr:a,bounds:{lo,hi,centerZ:(zlo+zhi)/2}};geometryStates.set(g,gs);}
   for(let i=0;i<f.count;i++){
    const xyz=[gs.base[3*i],gs.base[3*i+1],gs.base[3*i+2]];
    for(let k=0;k<3;k++){const v=f.indices[3*i+k],w=f.weights[3*i+k];if(v<0||v>=rec.count||!Number.isFinite(w))continue;for(let axis=0;axis<3;axis++)xyz[axis]+=w*delta[3*v+axis];}
    const out=(library||isWolfRefittable(group,id))?fitPoint(xyz,[gs.base[3*i],gs.base[3*i+1]],gs.bounds,group,settings,bodyHeight):xyz;
    gs.attr.setXYZ(i,...out);
   }
   gs.attr.needsUpdate=true;g.computeVertexNormals();g.computeBoundingBox();g.computeBoundingSphere();
  });
  state.signature=itemSignature;state.revision=++revision;state.layerKey=null;
  state.warpBase=null;state.correctedSignature=null;state.hiddenFaces=null;state.report=null;state.error='';state.attempt=null;state.changedAt=Date.now();
 }
 updateBodyMask(manager,session);
 if(!skipAuto&&manager.wolfRestPose&&!manager.wolfRestoringOutfit&&!manager.wolfSkinBusy&&!manager.wolfPreparingOutfit&&!managerJobs.has(manager))for(const group of ['Waist','Chest','Head']){
  const vrm=manager.getCurrentTraitVRM(group),id=manager.getCurrentTraitID(group),st=vrm&&states.get(vrm);
  const key=group==='Chest'?layerKey(manager):'';const attempt=st?.signature+'|'+key;
  if(!isWolfRefittable(group,id)||!st?.signature||(!getWolfWarpPrefs(vrm).auto&&!pendingRefit.has(vrm))||st.attempt===attempt||(st.correctedSignature===st.signature&&st.layerKey===key)||Date.now()-(st.changedAt||0)<1000)continue;
  st.attempt=attempt;correctWolfItem(manager,group).catch(e=>{st.error=e.message;});break;
 }
}

// Experimental Chameleon Warp surface correction. Works in the same authored
// T-pose coordinates as the existing barycentric fit maps. No rig edits.
export async function correctWolfItem(manager,group,{reuse=false}={}){
 if(!['Chest','Waist','Head'].includes(group))throw Error('Коррекция доступна для одежды и волос библиотеки.');
 const session=activeSessions.get(manager), vrm=manager.getCurrentTraitVRM(group);
 if(!vrm||!manager.getCurrentTraitVRM('Body'))throw Error('Выберите базовую модель и нужный предмет.');
 if(!session||manager.getCurrentTraitVRM('Body')!==session.vrm)throw Error('Подготовка базовой модели ещё не завершена. Повторите после загрузки.');
 if(activeJobs.has(vrm)||managerJobs.has(manager)||manager.wolfSkinBusy)throw Error('Дождитесь окончания текущей коррекции.');
 if(!manager.wolfRestPose)throw Error('Перейдите в режим редактирования.');
 const id=manager.getCurrentTraitID(group);
 if(!isWolfRefittable(group,id))throw Error('Выберите совместимый предмет каталога Wolf.');
 syncWolfWardrobe(manager,session,true);
 const st=states.get(vrm);
 if(st?.status!=='ready'||!st.signature)throw Error('Карта посадки ещё не готова.');
 if(reuse&&st.report&&st.correctedSignature===st.signature&&st.layerKey===(group==='Chest'?layerKey(manager):''))return st.report;
 const rec=session.data.meta.meshes.find(r=>r.name==='body');
 const body=coordinates(session.data,rec,session.values);
 let faces=null;
 session.vrm.scene.traverse(mesh=>{
  if(!mesh.isMesh||!session.meshes.some(m=>m.rec===rec&&m.geometry===mesh.geometry))return;
  const idx=mesh.userData.origIndexBuffer||bodyMasks.get(mesh)?.base||mesh.geometry.index;
  if(idx?.array)faces=Array.from(idx.array);
 });
 if(!faces||faces.length%3)throw Error('Не найдены исходные треугольники тела.');
 const targets=[];const seen=new Set();
 vrm.scene.traverse(mesh=>{const g=mesh.geometry,gs=g&&geometryStates.get(g);if(gs&&!seen.has(g)){seen.add(g);targets.push({g,gs});}});
 if(targets.length!==1)throw Error('Поддерживается один предмет с одной сеткой.');
 const {g,gs}=targets[0], attr=gs.attr;
 const garmentFaces=Array.from(g.index?.array||[]);if(!garmentFaces.length||garmentFaces.length%3)throw Error('Не найдены треугольники одежды.');
 const read=()=>{const out=[];for(let i=0;i<attr.count;i++)out.push(attr.getX(i),attr.getY(i),attr.getZ(i));return out;};
 const snapshot=read(), signature=st.signature,key=group==='Chest'?layerKey(manager):'',layer=group==='Chest'?layerMesh(manager):null;
 // Never accumulate corrections on repeated clicks. A new fit signature
 // invalidates this original, uncorrected snapshot in syncWolfWardrobe.
 const original=st.warpBase??snapshot;
 const controls=getWolfItemFit(vrm);
 const prefit=group==='Chest'&&id==='wolf_lib_knit_mh'&&Object.entries(defaultWolfItemFit).every(([k,v])=>Math.abs(controls[k]-v)<1e-6);
 activeJobs.add(vrm);managerJobs.add(manager);st.attempt=signature+'|'+key;st.error='';
 try{
  const health=await fetch('http://127.0.0.1:5185/health',{signal:AbortSignal.timeout(6000)});if(!health.ok||(await health.json()).version!==5)throw Error('Запущена старая версия Warp. Перезапустите start-wolf-warp.cmd из проекта 1.1a.');
  const r=await fetch('http://127.0.0.1:5185/fit',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({body:Array.from(body),faces,garment:original,garmentFaces,prefit,mode:"refit",mask:group!=='Head',group,layer,itemId:id}),signal:AbortSignal.timeout(240000)});
  const result=await r.json();if(!r.ok)throw Error(result.error||`HTTP ${r.status}`);
  if(!manager.wolfRestPose||manager.getCurrentTraitVRM(group)!==vrm||manager.getCurrentTraitVRM('Body')!==session.vrm||st.signature!==signature||JSON.stringify(session.values)+JSON.stringify(getWolfItemFit(vrm))!==signature||(group==='Chest'&&layerKey(manager)!==key)||JSON.stringify(read())!==JSON.stringify(snapshot))throw Error('Фигура или одежда изменилась во время расчёта. Повторите коррекцию.');
  const p=result.positions;if(!Array.isArray(p)||p.length!==snapshot.length||!p.every(Number.isFinite))throw Error('Некорректный результат движка.');
  restoreWolfSkin(vrm,manager,group);
  for(let i=0;i<attr.count;i++)attr.setXYZ(i,p[i*3],p[i*3+1],p[i*3+2]);
  attr.needsUpdate=true;g.computeVertexNormals();g.computeBoundingBox();g.computeBoundingSphere();
  st.warpBase=original;st.correctedSignature=signature;st.layerKey=key;st.revision=++revision;st.report=result.report;pendingRefit.delete(vrm);
  st.hiddenFaces=Array.isArray(result.hiddenFaces)?result.hiddenFaces.filter(i=>Number.isInteger(i)&&i>=0&&i<faces.length/3):[];
  updateBodyMask(manager,session);return result.report;
 }catch(e){const err=e instanceof TypeError?Error('Нет связи с Wolf Warp. Запустите start-wolf-warp.cmd.'):e;if(st.signature===signature)st.error=err.message;throw err;}
 finally{activeJobs.delete(vrm);managerJobs.delete(manager);}
}

export function undoWolfWarp(manager,group){const vrm=manager.getCurrentTraitVRM(group),st=vrm&&states.get(vrm);if(!st)return;pendingRefit.delete(vrm);setWolfWarpPrefs(vrm,{...getWolfWarpPrefs(vrm),auto:false});setWolfItemFit(vrm,getWolfItemFit(vrm));const session=activeSessions.get(manager);if(session)syncWolfWardrobe(manager,session,true);}
