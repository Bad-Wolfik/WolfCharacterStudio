import profile from './wolfTeeDenimData.js';

// Optional fitting for a single verified Wolf combination. Refuse mismatched
// topology before writing anything. The body mask and both garment corrections
// live only on private copies for the lifetime of the animation panel.
function topology(index) {
  let h=2166136261;
  for (const v of index) h=Math.imul(h^v,16777619);
  return h>>>0;
}
function version(a){return a.version??a.data?.version??0;}
function partFor(manager, group) {
  const part=profile.parts[group];
  const vrm=manager.getCurrentTraitVRM(group);
  if(!vrm?.scene || manager.getCurrentTraitID(group)!==part.id)
    throw Error('Нужны женская модель Wolf, белая футболка tee_mh и джинсы denim.');
  const meshes=[];
  vrm.scene.traverse(m=>{
    if(m.isSkinnedMesh && m.geometry?.getAttribute('position')?.count===part.vertices)meshes.push(m);
  });
  if(meshes.length!==1)throw Error('Не совпадает сетка '+part.id+'.');
  const mesh=meshes[0],source=mesh.geometry,index=source.index;
  const pos=source.getAttribute('position'),j=source.getAttribute('skinIndex'),w=source.getAttribute('skinWeight');
  if(!index?.array || index.count!==3*part.triangles || topology(index.array)!==part.hash)
    throw Error('Изменилась топология '+part.id+'. Сохраните новый снимок геометрии.');
  const bones=mesh.skeleton?.bones;
  if(!bones || bones.length!==profile.bones.length || profile.bones.some((name,i)=>bones[i].name!==name)
     || j?.itemSize!==4 || w?.itemSize!==4 || j.count!==pos.count || w.count!==pos.count)
    throw Error('Другая привязка скелета '+part.id+'.');
  const tolerance=group==='Body' ? .0025 : .007;
  for(const [i,x,y,z] of part.sample) {
    const dist=Math.hypot(pos.getX(i)-x/1e5,pos.getY(i)-y/1e5,pos.getZ(i)-z/1e5);
    if(!Number.isFinite(dist)||dist>tolerance)
      throw Error('Фигура или посадка '+part.id+' отличается от снимка. Повторите автоподготовку с исходными настройками.');
  }
  const watched=[pos,index,j,w],versions=watched.map(version);
  const valid=()=>manager.getCurrentTraitVRM(group)===vrm && manager.getCurrentTraitID(group)===part.id &&
    source.index===index && source.getAttribute('position')===pos && source.getAttribute('skinWeight')===w &&
    source.getAttribute('skinIndex')===j && watched.every((a,k)=>version(a)===versions[k]);
  return {part,mesh,source,valid};
}

function prepare(entry) {
  const {source,part}=entry;
  const g=entry.copy=source.clone();
  if(g.index.array.buffer===source.index.array.buffer)throw Error('Не удалось создать независимую копию индексов.');
  // Degenerate the selected triangles without moving group offsets. The
  // duplicate body draw group used for the outline follows the same mask.
  const a=g.index.array;
  for(const face of part.hidden) {
    const k=face*3;
    a[k+2]=a[k+1]=a[k];
  }
  g.index.needsUpdate=true;
  const pos=g.getAttribute('position'),j=g.getAttribute('skinIndex'),w=g.getAttribute('skinWeight');
  for(const key of ['position','skinIndex','skinWeight','normal']) {
    const attr=g.getAttribute(key);
    if(attr && attr.array.buffer===source.getAttribute(key).array.buffer)throw Error('Сетка не скопирована полностью.');
  }
  const normal=g.getAttribute('normal');
  if(!normal || normal.itemSize!==3 || normal.count!==pos.count)throw Error('Не найдены нормали '+part.id+'.');
  if(!part.rows)return;
  for(const [i,dx,dy,dz,b0,b1,b2,b3,v0,v1,v2,v3] of part.rows) {
    pos.setXYZ(i,pos.getX(i)+dx/1e5,pos.getY(i)+dy/1e5,pos.getZ(i)+dz/1e5);
    const sum=v0+v1+v2+v3;
    j.setXYZW(i,b0,b1,b2,b3);
    w.setXYZW(i,v0/sum,v1/sum,v2/sum,v3/sum);
  }
  pos.needsUpdate=j.needsUpdate=w.needsUpdate=true;
  const ns=part.normals;
  for(let i=0;i<pos.count;i++){
    const k=3*i;
    if(ns[k]||ns[k+1]||ns[k+2])normal.setXYZ(i,ns[k]/1e4,ns[k+1]/1e4,ns[k+2]/1e4);
  }
  normal.needsUpdate=true;
  g.computeBoundingBox();
  g.computeBoundingSphere();
}

// Each key stores a bind-space offset and the corresponding shading normal.
// Only vertices in the affected region are updated. Start each sample from
// the same fitted coordinates, including when seeking or leaving a motion.
function makeShapeDriver(entry){
  const g=entry.copy, shapes=entry.part.shapes;
  const pos=g.getAttribute('position'),normal=g.getAttribute('normal');
  const base=new Float32Array(shapes.indices.length*6);
  shapes.indices.forEach((v,i)=>{
    base.set([pos.getX(v),pos.getY(v),pos.getZ(v),normal.getX(v),normal.getY(v),normal.getZ(v)],i*6);
  });
  let from=null,to=null,weight=0;
  return (key)=>{
    const [a,b,t]=key||[null,null,0];
    if(a===from && b===to && t===weight)return;
    const left=shapes[a],right=shapes[b];
    for(let i=0;i<shapes.indices.length;i++){
      const v=shapes.indices[i],k=6*i;
      if(!right){
        pos.setXYZ(v,base[k],base[k+1],base[k+2]);
        normal.setXYZ(v,base[k+3],base[k+4],base[k+5]);
        continue;
      }
      const s=1-t;
      pos.setXYZ(v,
        base[k]+(s*(left?.[k]??0)+t*right[k])/1e5,
        base[k+1]+(s*(left?.[k+1]??0)+t*right[k+1])/1e5,
        base[k+2]+(s*(left?.[k+2]??0)+t*right[k+2])/1e5);
      const x=s*(left?left[k+3]/1e4:base[k+3])+t*right[k+3]/1e4;
      const y=s*(left?left[k+4]/1e4:base[k+4])+t*right[k+4]/1e4;
      const z=s*(left?left[k+5]/1e4:base[k+5])+t*right[k+5]/1e4;
      const inv=1/(Math.hypot(x,y,z)||1);
      normal.setXYZ(v,x*inv,y*inv,z*inv);
    }
    pos.needsUpdate=normal.needsUpdate=true;
    from=a;to=b;weight=t;
  };
}

export function previewTeeDenim(manager, report=()=>{}, preview) {
  const entries=[];
  let disposed=false,driver=null;
  function restore(){
    if(disposed)return;
    disposed=true;
    if(driver && preview.outfitDriver===driver)preview.setOutfitDriver(null);
    for(const entry of entries){
      if(entry.copy && entry.mesh.geometry===entry.copy)entry.mesh.geometry=entry.source;
      entry.copy?.dispose();
    }
  }
  try {
    if(!manager || manager.wolfSkinBusy || manager.wolfPreparingOutfit)throw Error('Дождитесь подготовки комплекта.');
    if(typeof preview?.setOutfitDriver!=='function')throw Error('Обновите wolfPreviewMotion.js и перезапустите редактор.');
    for(const group of ['Body','Chest','Waist'])entries.push(partFor(manager,group));
    for(const entry of entries)prepare(entry);
    const arm=makeShapeDriver(entries[0]), shirt=makeShapeDriver(entries[1]);
    driver=({body,tee})=>{
      if(disposed)return;
      arm(body);
      shirt(tee);
    };
    for(const entry of entries)entry.mesh.geometry=entry.copy;
    preview.setOutfitDriver(driver);
    return {
      message:'Посадка 2.5 · футболка и джинсы · маска вкл. · коррекция рук во встроенных тестах · только предпросмотр',
      baseIndices:entries[0].source.index.array,
      active:()=>!disposed&&preview.outfitDriver===driver&&entries.every(e=>e.mesh.geometry===e.copy&&e.valid()),
      restore
    };
  } catch(e) {
    restore();
    report('Посадка 2.5. '+(e.message||String(e)));
    return null;
  }
}
