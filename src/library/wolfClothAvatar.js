import { Quaternion, Vector3 } from 'three';

// Snapshot the current edited VRM in a fitting pose, without changing its saved rig.
export function captureFittingAvatar(vrm){
 if(!vrm?.humanoid || !vrm.scene)throw Error('Сначала выберите базовую VRM-модель Wolf.');
 const h=vrm.humanoid, scene=vrm.scene;
 const bone=name=>{const b=h.getRawBoneNode(name);if(!b)throw Error(`В VRM нет кости ${name}`);return b;};
 const saved=[];
 scene.traverse(o=>{if(o.isBone)saved.push([o,o.position.clone(),o.quaternion.clone(),o.scale.clone()]);});
 const pos=name=>bone(name).getWorldPosition(new Vector3());
 const update=()=>scene.updateWorldMatrix(true,true);
 try{
  if(typeof h.resetRawPose==='function')h.resetRawPose();
  update();
  const sign=Math.sign(pos('leftUpperArm').x-pos('rightUpperArm').x);
  if(!sign)throw Error('Не удалось определить ориентацию плеч');
  // Fit in the mannequin convention: left side +X, face +Z, metres, Y up.
  const turn=(upper,lower,target)=>{
   const b=bone(upper); const start=pos(lower).sub(pos(upper)).normalize();
   if(start.lengthSq()<.5)throw Error('Некорректная кость '+upper);
   const q=new Quaternion().setFromUnitVectors(start,target.normalize());
   const parentQ=b.parent.getWorldQuaternion(new Quaternion());
   b.quaternion.premultiply(parentQ.clone().invert().multiply(q).multiply(parentQ));update();
  };
  for(const [side,s] of [['left',sign],['right',-sign]]){
   const theta=48*Math.PI/180;
   turn(side+'UpperArm',side+'LowerArm',new Vector3(s*Math.cos(theta),-Math.sin(theta),0));
   // A narrow stance may not give the cloth engine separate leg contours.
   turn(side+'UpperLeg',side+'LowerLeg',new Vector3(s*.10,-1,0));
  }
  update();
  const landmarks={};
  const vecs={};
  const map={'joint-pelvis':'hips','joint-neck':'neck','joint-spine-1':'upperChest','joint-spine-2':'chest','joint-spine-3':'spine'};
  for(const [s,side] of [['l','left'],['r','right']])for(const [k,b] of Object.entries({shoulder:'UpperArm',elbow:'LowerArm',hand:'Hand','upper-leg':'UpperLeg',knee:'LowerLeg',ankle:'Foot'}))map[`joint-${s}-${k}`]=side+b;
  for(const [id,b] of Object.entries(map))vecs[id]=pos(b);
  // FashionCraft measures hip girth between pelvis and upper-leg heights. The VRM hip
  // root can sit almost on the upper-leg joint; use a point slightly above it if so.
  const hipY=Math.max(vecs['joint-l-upper-leg'].y,vecs['joint-r-upper-leg'].y);
  const pelvis=vecs['joint-pelvis'];
  if(pelvis.y<hipY+.035)pelvis.y=hipY+.055;
  const center=pos('hips');
  const vertices=[],faces=[],weld=new Map(),seenFaces=new Set();
  let floor=Infinity;
  const add=(v)=>{
   if(![v.x,v.y,v.z].every(Number.isFinite))throw Error('Некорректная вершина');
   v.x=(v.x-center.x)*sign;v.z=(v.z-center.z)*sign;
   const key=[v.x,v.y,v.z].map(x=>Math.round(x*1e6)).join(',');
   if(weld.has(key))return weld.get(key);
   floor=Math.min(floor,v.y);vertices.push(v.clone());const i=vertices.length-1;weld.set(key,i);return i;
  };
  scene.traverse(mesh=>{
   if(!mesh.isMesh||!mesh.geometry)return;
   const g=mesh.geometry, p=g.getAttribute('position');if(!p)return;
   const mats=Array.isArray(mesh.material)?mesh.material:[mesh.material];
   const skin=m=>/Body.*SKIN|Face_.*SKIN/i.test(m?.name||'');
   if(!mats.some(skin))return;
   const index=mesh.userData.origIndexBuffer||g.index;
   const groups=mats.length>1?g.groups.filter(gr=>skin(mats[gr.materialIndex])):[{start:0,count:index?index.count:p.count}];
   const local=new Map(),tmp=new Vector3();
   const vertex=i=>{if(!local.has(i)){mesh.getVertexPosition(i,tmp);tmp.applyMatrix4(mesh.matrixWorld);local.set(i,add(tmp));}return local.get(i);};
   for(const gr of groups)for(let i=gr.start;i+2<gr.start+gr.count;i+=3){
    const ids=[0,1,2].map(n=>vertex(index?index.getX(i+n):i+n));
    if(new Set(ids).size!==3)continue;
    const [a,b,c]=ids.map(n=>vertices[n]);if(b.clone().sub(a).cross(c.clone().sub(a)).lengthSq()<1e-20)continue;
    const key=[...ids].sort((a,b)=>a-b).join(',');if(seenFaces.has(key))continue;seenFaces.add(key);faces.push(ids);
   }
  });
  if(vertices.length<100||faces.length<100||!Number.isFinite(floor))throw Error('Не удалось получить поверхность тела. Используйте базовую модель Wolf.');
  const height=Math.max(...vertices.map(v=>v.y))-floor;
  if(height<.8||height>2.6)throw Error('Неожиданный масштаб модели: '+height.toFixed(2)+' м');
  for(const [id,v] of Object.entries(vecs))landmarks[id]=[(v.x-center.x)*sign,v.y-floor,(v.z-center.z)*sign];
  const fmt=n=>n.toFixed(7);
  const obj=vertices.map(v=>`v ${fmt(v.x)} ${fmt(v.y-floor)} ${fmt(v.z)}`).concat(faces.map(f=>`f ${f.map(i=>i+1).join(' ')}`)).join('\n')+'\n';
  return {obj,landmarks,height};
 }finally{for(const [b,p,q,s] of saved){b.position.copy(p);b.quaternion.copy(q);b.scale.copy(s);}update();}
}
