// Preview only. Mesh data and source indices remain intact.
export function sleeveIndices(base, pos, joints, weights, names) {
  const role=names.map(n=>/^J_Bip_[LR]_(Shoulder|UpperArm)$/.test(n)?2:
    /^J_Bip_C_(Chest|UpperChest)$/.test(n)?1:/^J_Bip_[LR]_LowerArm$/.test(n)?3:0);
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

export function previewSleeves(manager){
  const body=manager?.getCurrentTraitVRM('Body');
  const top=manager?.getCurrentTraitVRM('Chest');
  if(!body||!top||manager.getCurrentTraitID('Chest')!=='wolf_lib_knit_mh')return null;
  let mesh;
  body.scene.traverse(m=>{
    if(m.isSkinnedMesh && m.geometry.getAttribute('position')?.count===6578)mesh=m;
  });
  if(!mesh)return null;
  const g=mesh.geometry,base=g.index;
  const p=g.getAttribute('position'),j=g.getAttribute('skinIndex'),w=g.getAttribute('skinWeight');
  if(!base||!j||!w||g.groups.length>1)return null;
  const out=sleeveIndices(base.array,p,j,w,mesh.skeleton.bones.map(b=>b.name));
  if(out.length>=base.count||out.length<base.count*.5)return null;
  // Retain original index length, material ranges and offsets by collapsing
  // hidden faces in a temporary copy. Keep the body geometry object untouched.
  const copy=g.clone();
  const idx=copy.index.array;
  let k=0;
  for(let i=0;i<idx.length;i+=3){
    if(idx[i]===out[k]&&idx[i+1]===out[k+1]&&idx[i+2]===out[k+2])k+=3;
    else idx[i+1]=idx[i+2]=idx[i];
  }
  mesh.geometry=copy;
  return {
    active:()=>mesh.geometry===copy && manager.getCurrentTraitVRM('Body')===body &&
      manager.getCurrentTraitVRM('Chest')===top && manager.getCurrentTraitID('Chest')==='wolf_lib_knit_mh',
    restore(){if(mesh.geometry===copy)mesh.geometry=g;copy.dispose();}
  };
}
