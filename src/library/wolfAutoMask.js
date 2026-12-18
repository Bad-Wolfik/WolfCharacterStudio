// Experimental preview-only mask. Uses current bind-space geometry after refit
// and Pose Fit. It never writes the source mesh or changes skinning.
const sub=(a,b)=>a.map((v,i)=>v-b[i]);
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit=a=>{const n=Math.sqrt(dot(a,a));return n>1e-10?a.map(v=>v/n):null;};
const point=(p,i)=>[p.getX(i),p.getY(i),p.getZ(i)];
const mix=(a,b,c,u,v,w)=>a.map((x,k)=>u*x+v*b[k]+w*c[k]);
const key=(x,y,z)=>x+','+y+','+z;
function cells(lo,hi,size,fn){
  const first=lo.map(v=>Math.floor(v/size)),last=hi.map(v=>Math.floor(v/size));
  const count=last.reduce((n,v,i)=>n*(v-first[i]+1),1);
  if(!Number.isFinite(count)||count>100000)throw Error('Несовместимый масштаб сетки.');
  for(let x=first[0];x<=last[0];x++)for(let y=first[1];y<=last[1];y++)for(let z=first[2];z<=last[2];z++)fn(key(x,y,z));
}
function bounds(a,b,c=b){return [a.map((v,i)=>Math.min(v,b[i],c[i])),a.map((v,i)=>Math.max(v,b[i],c[i]))];}
function hit(o,d,t,near,far){
  if(Math.abs(dot(d,t.normal))<.55)return false;
  const h=cross(d,t.e2),det=dot(t.e1,h);
  if(Math.abs(det)<1e-10)return false;
  const s=sub(o,t.a),u=dot(s,h)/det;
  if(u<0||u>1)return false;
  const q=cross(s,t.e1),v=dot(d,q)/det;
  if(v<0||u+v>1)return false;
  const dist=dot(t.e2,q)/det;
  return dist>=-near && dist<=far;
}
function indexSurface(surface,size){
  const grid=new Map();
  const a=surface.indices,p=surface.position;
  if(!a?.length||a.length%3||!p?.count)throw Error('Нет треугольников одежды.');
  for(let i=0;i<a.length;i+=3){
    const tri=[a[i],a[i+1],a[i+2]];
    if(tri.some(n=>!Number.isInteger(n)||n<0||n>=p.count))throw Error('Повреждены индексы одежды.');
    const [v,b,c]=tri.map(n=>point(p,n));
    if(![...v,...b,...c].every(Number.isFinite))throw Error('Некорректные координаты одежды.');
    const e1=sub(b,v),e2=sub(c,v),normal=unit(cross(e1,e2));
    if(!normal)continue;
    const t={a:v,e1,e2,normal},[lo,hi]=bounds(v,b,c);
    cells(lo,hi,size,k=>{let list=grid.get(k);if(!list)grid.set(k,list=[]);list.push(t);});
  }
  return grid;
}
// All sample points of a face must be under the same garment. This keeps
// the mask conservative near open necklines, hems, cuffs and short sleeves.
export function computeAutoMask(body,surfaces){
  const p=body.position,a=body.indices;
  if(!p?.count||!a?.length||a.length%3||!surfaces.length)throw Error('Нет совместимой геометрии.');
  let lo=Infinity,hi=-Infinity;
  for(let i=0;i<p.count;i++){
    const y=p.getY(i);if(!Number.isFinite(y))throw Error('Некорректная геометрия тела.');
    lo=Math.min(lo,y);hi=Math.max(hi,y);
  }
  const height=hi-lo;
  if(!(height>.1&&height<10))throw Error('Несовместимый масштаб тела.');
  const size=height*.045,near=height*.012,far=height*.06;
  const grids=surfaces.map(s=>indexSurface(s,size));
  const counts=grids.map(()=>0);
  const covered=(grid,o,d)=>{
    const start=o.map((v,i)=>v-near*d[i]),end=o.map((v,i)=>v+far*d[i]);
    const [min,max]=bounds(start,end);let found=false;
    const seen=new Set();
    cells(min,max,size,k=>{
      if(found)return;
      for(const t of grid.get(k)||[]){
        if(seen.has(t))continue;seen.add(t);
        if(hit(o,d,t,near,far)){found=true;break;}
      }
    });
    return found;
  };
  const hidden=new Uint8Array(a.length/3);
  const samples=[[1,0,0],[0,1,0],[0,0,1],[.5,.5,0],[0,.5,.5],[.5,0,.5],[1/3,1/3,1/3]];
  let total=0;
  for(let i=0;i<a.length;i+=3){
    const tri=[a[i],a[i+1],a[i+2]];
    if(tri.some(n=>!Number.isInteger(n)||n<0||n>=p.count))throw Error('Повреждены индексы тела.');
    const [v,b,c]=tri.map(n=>point(p,n)),d=unit(cross(sub(b,v),sub(c,v)));
    if(!d)continue;
    const points=samples.map(weights=>mix(v,b,c,...weights));
    let yes=false;
    for(let k=0;k<grids.length;k++)if(points.every(o=>covered(grids[k],o,d))){counts[k]++;yes=true;}
    if(yes){hidden[i/3]=1;total++;}
  }
  return {hidden,total,counts};
}
const compatible=(group,id)=>typeof id==='string'&&(id.startsWith('wolf_lib_')||(group==='Chest'?['wolf_tee','wolf_sweater']:['wolf_jeans','wolf_shorts']).includes(id));
const version=a=>a?.version??a?.data?.version??0;
const meshStamp=m=>{
  const g=m.geometry,p=g.getAttribute('position'),index=g.index;
  return ()=>m.geometry===g&&g.getAttribute('position')===p&&g.index===index;
};
function sameBind(a,b){
  const x=a.bindMatrix?.elements,y=b.bindMatrix?.elements;
  return x?.length===16&&y?.length===16&&x.every((v,i)=>Math.abs(v-y[i])<1e-5);
}
export function previewAutoMask(manager,report=()=>{}){
  const fail=reason=>{report('Автомаска. '+reason);return null;};
  const body=manager?.getCurrentTraitVRM('Body');
  if(!body?.scene||!['wolf_female','wolf_male'].includes(manager.getCurrentTraitID('Body')))return fail('Выберите базовую модель Wolf.');
  const bodyMeshes=[];
  body.scene.traverse(m=>{if(m.isSkinnedMesh&&m.geometry?.getAttribute('position')?.count===6578)bodyMeshes.push(m);});
  if(bodyMeshes.length!==1)return fail('Нужна одна совместимая сетка тела.');
  const mesh=bodyMeshes[0],g=mesh.geometry,p=g.getAttribute('position'),base=g.index;
  if(!base?.array)return fail('Нет индексов тела.');
  const items=[],outfit=['Chest','Waist'].map(group=>({group,id:manager.getCurrentTraitID(group),vrm:manager.getCurrentTraitVRM(group)}));
  for(const item of outfit){
    if(!item.vrm||!compatible(item.group,item.id))continue;
    const meshes=[];
    item.vrm.scene.traverse(m=>{if(m.isSkinnedMesh&&m.geometry?.index?.array)meshes.push(m);});
    if(meshes.length!==1||!sameBind(mesh,meshes[0]))return fail('Несовместимая сетка или привязка: '+item.id);
    const m=meshes[0],geom=m.geometry,position=geom.getAttribute('position');
    if(!position)return fail('Нет координат одежды: '+item.id);
    const pv=version(position),iv=version(geom.index),unchanged=meshStamp(m);
    items.push({...item,position,indices:geom.index.array,valid:()=>unchanged()&&version(position)===pv&&version(geom.index)===iv});
  }
  if(!items.length)return fail('Наденьте верхнюю или нижнюю одежду Wolf.');
  let result;
  try{result=computeAutoMask({position:p,indices:base.array},items);}
  catch(e){return fail(e.message);}
  if(!result.total)return fail('Не найдено уверенно закрытых тканью участков.');
  if(result.total>base.count/3*.65)return fail('Слишком большая область скрытия, маска не применена.');
  const copy=g.clone(),idx=copy.index.array;
  for(let i=0;i<result.hidden.length;i++)if(result.hidden[i])idx[3*i+1]=idx[3*i+2]=idx[3*i];
  copy.index.needsUpdate=true;
  const pv=version(p),iv=version(base),applied=copy.index;
  mesh.geometry=copy;
  let disposed=false;
  return {
    baseIndices:base.array,
    message:'Автомаска: '+items.map((item,k)=>(item.group==='Chest'?'верх':'низ')+' '+result.counts[k]).join(' · ')+' · скрыто '+result.total+' треугольников',
    active:()=>!disposed&&mesh.geometry===copy&&copy.index===applied&&g.index===base&&g.getAttribute('position')===p&&version(p)===pv&&version(base)===iv&&manager.getCurrentTraitVRM('Body')===body&&outfit.every(i=>manager.getCurrentTraitVRM(i.group)===i.vrm&&manager.getCurrentTraitID(i.group)===i.id)&&items.every(i=>i.valid()),
    restore(){if(disposed)return;disposed=true;if(mesh.geometry===copy)mesh.geometry=g;copy.dispose();}
  };
}
