import {prepareCorrectives} from './wolfCorrectives';
import {Uint16BufferAttribute,Float32BufferAttribute} from 'three';
import {layerMesh,isWolfRefittable,notifyWolfSkinGeometry,isWolfFitBusy,correctWolfItem,isWolfFitReady,getWolfFitStamp,getWolfWarpStatus} from './wolfWardrobe';
const snapshots=new WeakMap(),busy=new WeakSet(),preparation=new WeakMap();
const terminalStates=new Set(["ready","partial","rejected","unsupported","weights-only"]);
export function getWolfPreparation(vrm,manager,group){
 const value=preparation.get(vrm)??{state:'none'};
 if(terminalStates.has(value.state)&&manager&&(!value.stamp||value.stamp!==getWolfFitStamp(manager,group)||(['ready','partial','weights-only'].includes(value.state)&&!snapshots.has(vrm))))return {state:'stale',message:'Посадка изменилась — нужна повторная подготовка.'};
 return value;
}
export function describeWolfPreparation(vrm,manager,group){
 const s=getWolfPreparation(vrm,manager,group);
 if(['ready','partial','rejected','unsupported','weights-only'].includes(s.state)){
  const p=s.report?.pose;const sum=a=>a.reduce((n,x)=>n+x.samples,0);
  if(s.state==='unsupported')return 'Многопозная проверка не поддерживается для этой вещи. Сохранено исходное состояние.';
  if(s.state==='rejected')return 'Pose Fit отклонён: ни один кандидат не прошёл контроль формы. Сохранена прежняя посадка.';
  if(s.state==='weights-only')return `Только веса: ${s.report.changed} вершин; качество в движении не проверено.`;
  return `${s.state==='partial'?'Частичная коррекция, дефекты остаются':'Проверены 7 приближённых поз'}: ${sum(p.before)} → ${sum(p.after)} проб; ${p.method}.`;
 }
 return s.message??'Не подготовлено к анимации';
}
export function wolfOutfitNeedsPreparation(manager){
 return ['Waist','Chest'].some(group=>{const vrm=manager.getCurrentTraitVRM(group);return vrm&&isWolfRefittable(group,manager.getCurrentTraitID(group))&&!(terminalStates.has(getWolfPreparation(vrm,manager,group).state)&&getWolfPreparation(vrm,manager,group).poseFit);});
}
const rows=(a)=>{const out=[];for(let i=0;i<a.count;i++){out.push(a.getX(i),a.getY(i),a.getZ(i));if(a.itemSize===4)out.push(a.getW(i));}return out;};
function meshFor(vrm,filter){const m=[];vrm?.scene.traverse(o=>{if(o.isSkinnedMesh&&filter(o))m.push(o);});if(m.length!==1)throw Error('Нужна одна совместимая сетка.');return m[0];}
export function hasWolfSkinTransfer(vrm){return snapshots.has(vrm);}
function setPositions(g,values){const a=g.getAttribute('position');for(let i=0;i<a.count;i++)a.setXYZ(i,values[i*3],values[i*3+1],values[i*3+2]);a.needsUpdate=true;g.computeVertexNormals();g.computeBoundingBox();g.computeBoundingSphere();}
function samePositions(g,values){const a=g.getAttribute('position');return !!values&&a.count*3===values.length&&rows(a).every((v,i)=>Math.abs(v-values[i])<1e-6);}
export function restoreWolfSkin(vrm,manager,group){const s=snapshots.get(vrm);if(!s||busy.has(vrm))return; s.cleanup?.();s.g.setAttribute('skinIndex',s.j);s.g.setAttribute('skinWeight',s.w);if(s.poseBefore&&samePositions(s.g,s.poseAfter)){setPositions(s.g,s.poseBefore);if(manager)notifyWolfSkinGeometry(manager,group);}snapshots.delete(vrm);preparation.delete(vrm);}
function rigFor(src,dst,map,names){
 // The pose solver is valid only for the matching Wolf bind skeleton. No rig mutation.
 if(![src.bindMatrix,dst.bindMatrix].every(m=>m?.elements.every((v,i)=>Math.abs(v-(i%5===0?1:0))<1e-5)))return null;
 const sb=src.skeleton,db=dst.skeleton;
 for(let i=0;i<map.length;i++){if(map[i]<0||!sb.boneInverses[i].elements.every((v,k)=>Math.abs(v-db.boneInverses[map[i]].elements[k])<1e-5))return null;}
 const parents=db.bones.map(b=>{let p=b.parent;while(p&&!db.bones.includes(p))p=p.parent;return p?db.bones.indexOf(p):-1;});
 // CharacterStudio renames humanoid nodes on import. Recover the canonical
 // labels required by the server, keeping joint indices unchanged.
 const canonical=names.map(n=>n.startsWith('left')?'J_Bip_L_'+n.slice(4):n.startsWith('right')?'J_Bip_R_'+n.slice(5):['hips','spine','chest','upperChest','neck','head'].includes(n)?'J_Bip_C_'+n[0].toUpperCase()+n.slice(1):n);
 if(new Set(canonical).size!==canonical.length)return null;
 return {names:canonical,parents,rest:db.boneInverses.map(m=>m.clone().invert().toArray())};
}
export async function transferWolfSkin(manager,group,poseFit=false){
 if(!['Chest','Waist'].includes(group)||!manager.wolfRestPose)throw Error('Перенос весов доступен для одежды в T-позе.');
 const body=manager.getCurrentTraitVRM('Body'),vrm=manager.getCurrentTraitVRM(group),id=manager.getCurrentTraitID(group);
 if(!body||!vrm||!isWolfRefittable(group,id))throw Error('Выберите одежду библиотеки.');
 if(busy.has(vrm)||manager.wolfSkinBusy||isWolfFitBusy(manager))throw Error('Дождитесь окончания текущего расчёта.');
 const src=meshFor(body,o=>o.geometry.getAttribute('position')?.count===6578),dst=meshFor(vrm,()=>true),g=dst.geometry;
 const names=dst.skeleton.bones.map(b=>b.name),srcNames=src.skeleton.bones.map(b=>b.name);
 if(new Set(names).size!==names.length||new Set(srcNames).size!==srcNames.length)throw Error('Неоднозначные имена костей.');
 const map=srcNames.map(n=>names.indexOf(n));
 const old=snapshots.get(vrm)||{g,j:g.getAttribute('skinIndex'),w:g.getAttribute('skinWeight')};
 if(old.g!==g)throw Error('Сетка изменилась. Выберите одежду заново.');
 const sj=rows(src.geometry.getAttribute('skinIndex')),sw=rows(src.geometry.getAttribute('skinWeight'));
 const mapped=sj.map((v,i)=>{if(map[v]<0&&sw[i]>1e-6)throw Error('Не совпадают кости тела и одежды.');return Math.max(0,map[v]??-1);});
 const bodyPos=rows(src.geometry.getAttribute('position')),snapshot=rows(g.getAttribute('position'));
 const pos=old.poseBefore&&samePositions(g,old.poseAfter)?old.poseBefore:snapshot;
 const sf=src.userData.origIndexBuffer||src.geometry.index;
 if(!sf?.array||!g.index?.array)throw Error('Нет исходных треугольников.');
 const request={source:{positions:bodyPos,faces:Array.from(sf.array),joints:mapped,weights:sw},target:{positions:pos,faces:Array.from(g.index.array),joints:rows(old.j),weights:rows(old.w)},bones:names.length,group,itemId:id,skirt:id.includes('skirt')};
 if(poseFit){const rig=rigFor(src,dst,map,names);if(!rig)throw Error('Разные матрицы привязки тела и одежды: многопозная проверка недоступна.');request.rig=rig;request.poseFit=true;
  request.correctives=!!dst.skeleton.bones[0]?.quaternion && (!!old.cleanup||!Object.keys(g.morphAttributes??{}).length);
  if(group==='Chest'&&typeof layerMesh==='function')request.inner=layerMesh(manager);}
 const stamp=getWolfFitStamp(manager,group);
 if(!stamp)throw Error('Карта посадки изменилась.');
 const unchanged=()=>getWolfFitStamp(manager,group)===stamp&&manager.wolfRestPose&&manager.getCurrentTraitVRM('Body')===body&&manager.getCurrentTraitVRM(group)===vrm&&dst.geometry===g&&JSON.stringify(rows(g.getAttribute('position')))===JSON.stringify(snapshot)&&JSON.stringify(rows(src.geometry.getAttribute('position')))===JSON.stringify(bodyPos);
 busy.add(vrm);manager.wolfSkinBusy=true;
 try{
 if(poseFit){const h=await fetch('http://127.0.0.1:5185/health',{signal:AbortSignal.timeout(6000)});const info=await h.json();if(!h.ok||!info.poseFit||info.version!==5)throw Error('Запущен старый Wolf Warp. Закройте его и запустите start-wolf-warp.cmd из 1.1a.');}
 const res=await fetch('http://127.0.0.1:5185/weights',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(request),signal:AbortSignal.timeout(420000)});const result=await res.json();if(!res.ok)throw Error(result.error||`HTTP ${res.status}`);
 if(!unchanged())throw Error('Фигура, поза или одежда изменилась. Повторите перенос.');
 const {joints,weights}=result,n=pos.length/3;
 if(!Array.isArray(joints)||!Array.isArray(weights)||joints.length!==n*4||weights.length!==n*4||joints.some(j=>!Number.isInteger(j)||j<0||j>=names.length)||weights.some(w=>!Number.isFinite(w)||w<0||w>1.00001))throw Error('Некорректный ответ WeightXfer.');
 for(let i=0;i<n;i++){let sum=0;for(let k=0;k<4;k++)sum+=weights[i*4+k];if(Math.abs(sum-1)>1e-4)throw Error('Веса не нормализованы.');}
 if(poseFit&&!result.report?.pose&&!request.skirt)throw Error('Сервер не выполнил многопозную проверку. Перезапустите Warp 1.1a.');
 if(poseFit&&(!result.report?.pose?.accepted||!['partial','checked'].includes(result.report.pose.quality_status))){
  preparation.set(vrm,{state:request.skirt?'unsupported':'rejected',report:result.report,poseFit:true,stamp});
  return result.report;
 }
 if(poseFit&&result.report?.pose?.accepted&&result.positions==null)throw Error('Pose Fit не вернул исправленную геометрию.');
 const fitted=result.positions;
 if(fitted!=null&&(!Array.isArray(fitted)||fitted.length!==pos.length||!fitted.every(Number.isFinite)||fitted.some((v,i)=>Math.abs(v-pos[i])>.181)))throw Error('Некорректная геометрия многопозной подгонки.');
 const install=request.correctives&&result.correctives?prepareCorrectives(dst,result.correctives):null;
 old.cleanup?.();
 const next={g,j:old.j,w:old.w};
 if(fitted!=null){next.poseBefore=pos;next.poseAfter=fitted;setPositions(g,fitted);notifyWolfSkinGeometry(manager,group);}
 else if(pos!==snapshot){setPositions(g,pos);notifyWolfSkinGeometry(manager,group);}
 snapshots.set(vrm,next);g.setAttribute('skinIndex',new Uint16BufferAttribute(joints,4));g.setAttribute('skinWeight',new Float32BufferAttribute(weights,4));
 if(install)next.cleanup=install();
 preparation.set(vrm,{state:poseFit?(result.report.pose.quality_status==='checked'?'ready':'partial'):'weights-only',report:result.report,poseFit,stamp:getWolfFitStamp(manager,group)});
 return result.report;
 }catch(e){if(e instanceof TypeError)throw Error('Нет связи с Wolf Warp. Перезапустите сервер из новой версии.');throw e;}finally{busy.delete(vrm);manager.wolfSkinBusy=false;}
}

// The result belongs to the VRM, not the transient panel. A single lock spans
// refit and skinning; prevents automatic refit from undoing the prepared mesh.
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function waitForFit(manager,group,vrm,body){
 const end=Date.now()+240000;
 while(Date.now()<end){
  if(!manager.wolfRestPose||manager.getCurrentTraitVRM('Body')!==body||manager.getCurrentTraitVRM(group)!==vrm)throw Error('Комплект изменился. Повторите подготовку.');
  const status=getWolfWarpStatus(vrm);
  if(!status.ready&&status.error)throw Error(status.error);
  if(!isWolfFitBusy(manager)&&!manager.wolfSkinBusy&&isWolfFitReady(manager,group))return;
  await sleep(250);
 }
 throw Error('Карта посадки или предыдущий расчёт не готовы. Проверьте сервер Warp.');
}
async function prepareLocked(manager,group,vrm,body){
 await waitForFit(manager,group,vrm,body);
 const existing=getWolfPreparation(vrm,manager,group);
 if(['ready','partial'].includes(existing.state)&&existing.poseFit&&hasWolfSkinTransfer(vrm))return existing.report;
 preparation.set(vrm,{state:'running',message:'Подгонка и расчёт контрольных поз…'});
 try{await correctWolfItem(manager,group,{reuse:true});
  if(manager.getCurrentTraitVRM(group)!==vrm||manager.getCurrentTraitVRM('Body')!==body)throw Error('Комплект изменился.');
  return await transferWolfSkin(manager,group,true);
 }catch(e){preparation.set(vrm,{state:'error',message:e.message||String(e)});throw e;}
}
export async function prepareWolfItem(manager,group){
 if(!manager.wolfRestPose||manager.wolfPreparingOutfit||manager.wolfSkinBusy)throw Error('Дождитесь окончания подготовки в гардеробе.');
 const body=manager.getCurrentTraitVRM('Body'),vrm=manager.getCurrentTraitVRM(group);
 if(!vrm||!body||!isWolfRefittable(group,manager.getCurrentTraitID(group)))throw Error('Выберите совместимую одежду и базовую модель.');
 manager.wolfPreparingOutfit=true;
 try{return await prepareLocked(manager,group,vrm,body);}finally{manager.wolfPreparingOutfit=false;}
}
export async function prepareWolfOutfit(manager,onProgress=()=>{}){
 if(!manager.wolfRestPose||manager.wolfPreparingOutfit||manager.wolfSkinBusy)throw Error('Перейдите в гардероб и дождитесь завершения расчёта.');
 const body=manager.getCurrentTraitVRM('Body');if(!body)throw Error('Нет базового тела.');
 const items=['Waist','Chest'].map(group=>({group,vrm:manager.getCurrentTraitVRM(group),id:manager.getCurrentTraitID(group)})).filter(x=>x.vrm&&isWolfRefittable(x.group,x.id));
 if(!items.length)throw Error('Нет совместимой одежды для подготовки.');
 manager.wolfPreparingOutfit=true;
 try{for(const {group,vrm} of items){
  const label=group==='Waist'?'Нижняя одежда':'Верхняя одежда';
  onProgress(label+': расчёт…');
  await prepareLocked(manager,group,vrm,body);
  onProgress(label+': '+describeWolfPreparation(vrm,manager,group));
 }
 return items.map(({group,vrm})=>(group==='Waist'?'Низ: ':'Верх: ')+describeWolfPreparation(vrm,manager,group)).join(' | ');
 }finally{manager.wolfPreparingOutfit=false;}
}
