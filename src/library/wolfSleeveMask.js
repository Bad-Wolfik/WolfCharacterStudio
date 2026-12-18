// Preview only. Mesh data and source indices remain intact.
export function sleeveIndices(base, pos, joints, weights, names) {
  // renameVRMBones replaces VRoid names with VRM humanoid keys in the editor.
  const role=names.map(n=>{
    if (/^(J_Bip_[LR]_|left|right)(Shoulder|UpperArm)$/.test(n)) return 2;
    if (/^(J_Bip_C_(Chest|UpperChest)|chest|upperChest)$/.test(n)) return 1;
    return /^(J_Bip_[LR]_|left|right)LowerArm$/.test(n) ? 3 : 0;
  });
  let extent=0; for(let i=0;i<pos.count;i++)extent=Math.max(extent,Math.abs(pos.getX(i)));
  const covered=new Uint8Array(pos.count);
  for(let i=0;i<pos.count;i++){
    let best=-1, zone=0;
    for(const f of ['getX','getY','getZ','getW']){
      const w=weights[f](i);
      if(w>best){ best=w; zone=role[joints[f](i)]||0; }
    }
    const x=Math.abs(pos.getX(i)), y=pos.getY(i);
    covered[i]=zone===2 || (zone===3 && x<extent*.63) || (zone===1 && x>.045 && y>1.18 && y<1.43);
  }
  const kept=[];
  for(let i=0;i<base.length;i+=3){
    const a=base[i],b=base[i+1],c=base[i+2];
    if(covered[a]+covered[b]+covered[c]<2)kept.push(a,b,c);
  }
  return new base.constructor(kept);
}

export function previewSleeves(manager, report=()=>{}){
  const fail=reason=>{report('Маска рукавов. '+reason);return null;};
  const body=manager?.getCurrentTraitVRM('Body');
  const top=manager?.getCurrentTraitVRM('Chest');
  if(!body?.scene)return fail('Базовая модель ещё не загружена.');
  if(!top)return fail('Верхняя одежда не загружена.');
  const id=manager.getCurrentTraitID('Chest');
  if(id!=='wolf_lib_knit_mh')return fail('Нужен «Вязаный свитер · примерка». Текущий ID: '+(id||'не определён'));
  let mesh;
  body.scene.traverse(m=>{
    if(m.isSkinnedMesh && m.geometry.getAttribute('position')?.count===6578)mesh=m;
  });
  if(!mesh)return fail('Нет совместимой сетки тела на 6578 вершин.');
  const g=mesh.geometry,base=g.index;
  const p=g.getAttribute('position'),j=g.getAttribute('skinIndex'),w=g.getAttribute('skinWeight');
  if(!base?.count||!j||!w||!mesh.skeleton?.bones?.length)return fail('Нет индексов, костей или весов тела.');
  const out=sleeveIndices(base.array,p,j,w,mesh.skeleton.bones.map(b=>b.name));
  if(out.length>=base.count)return fail('Под рукавами не найдено видимых треугольников. Проверьте кости рук и другие маски.');
  if(out.length<base.count*.5)return fail('Маска скрыла бы больше половины сетки тела.');
  // Retain original index length, material ranges and offsets by collapsing
  // hidden faces in a temporary copy. Multiple material groups are supported:
  // clone() preserves groups and drawRange, and no index offsets are changed.
  // Keep the body geometry object untouched.
  const copy=g.clone();
  const idx=copy.index.array;
  let k=0;
  for(let i=0;i<idx.length;i+=3){
    if(idx[i]===out[k]&&idx[i+1]===out[k+1]&&idx[i+2]===out[k+2])k+=3;
    else idx[i+1]=idx[i+2]=idx[i];
  }
  copy.index.needsUpdate=true;
  mesh.geometry=copy;
  return {
    baseIndices:base.array,
    active:()=>mesh.geometry===copy && manager.getCurrentTraitVRM('Body')===body &&
      manager.getCurrentTraitVRM('Chest')===top && manager.getCurrentTraitID('Chest')==='wolf_lib_knit_mh',
    restore(){if(mesh.geometry===copy)mesh.geometry=g;copy.dispose();}
  };
}
