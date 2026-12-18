import {Vector3} from 'three';
import JSZip from 'jszip';
import {getWolfItemFit,getWolfWarpStatus} from './wolfWardrobe';
import {getWolfPreparation} from './wolfSkinTransfer';

// Local diagnostics only. Collect the current body and worn clothes, excluding
// textures, account data, URLs and unrelated VRM parts.
function rows(a){
  if(!a)return null;
  const result=[];
  const getters=['getX','getY','getZ','getW'];
  for(let i=0;i<a.count;i++)for(let k=0;k<a.itemSize;k++)result.push(a[getters[k]](i));
  if(!result.every(Number.isFinite))throw Error('Некорректные данные сетки.');
  return result;
}
const indexRows=a=>a?.array?Array.from(a.array):null;
const matrix=m=>m?.elements?Array.from(m.elements):null;
function collectMesh(mesh,maskBase){
  const g=mesh.geometry,p=g.getAttribute('position'),skeleton=mesh.skeleton;
  const posed=[],v=new Vector3();
  if(!p||!skeleton||typeof mesh.getVertexPosition!=='function')throw Error('Сетка не поддерживает снимок позы.');
  mesh.updateWorldMatrix(true,false);
  for(const bone of skeleton.bones)bone.updateWorldMatrix(true,false);
  for(let i=0;i<p.count;i++){
    mesh.getVertexPosition(i,v);
    v.applyMatrix4(mesh.matrixWorld);
    posed.push(v.x,v.y,v.z);
  }
  if(!posed.every(Number.isFinite))throw Error('Некорректные координаты текущей позы.');
  const indices=indexRows(g.index);
  if(!indices?.length||indices.length%3)throw Error('Нет треугольников сетки.');
  const original=maskBase?.length===indices.length?Array.from(maskBase):indices;
  const materials=(Array.isArray(mesh.material)?mesh.material:[mesh.material]).map(m=>m?.name||'');
  return {
    name:mesh.name||'', vertexCount:p.count,
    positions:rows(p),normals:rows(g.getAttribute('normal')),
    joints:rows(g.getAttribute('skinIndex')),weights:rows(g.getAttribute('skinWeight')),
    indices:original,renderedIndices:indices,sourceIndices:indexRows(mesh.userData?.origIndexBuffer),
    groups:g.groups.map(gr=>({start:gr.start,count:gr.count,materialIndex:gr.materialIndex})),materials,
    drawRange:{start:g.drawRange.start,count:Number.isFinite(g.drawRange.count)?g.drawRange.count:null},
    posedWorld:posed,matrixWorld:matrix(mesh.matrixWorld),
    bindMatrix:matrix(mesh.bindMatrix),bindMatrixInverse:matrix(mesh.bindMatrixInverse),
    bones:skeleton.bones.map((bone,i)=>({name:bone.name,parent:skeleton.bones.indexOf(bone.parent),world:matrix(bone.matrixWorld),inverse:matrix(skeleton.boneInverses[i]),position:bone.position.toArray(),quaternion:bone.quaternion.toArray(),scale:bone.scale.toArray()})),
    morphsRelative:g.morphTargetsRelative===true,
    activeMorphs:(mesh.morphTargetInfluences||[]).flatMap((influence,i)=>Math.abs(influence)>1e-8?[{i,influence,positions:rows(g.morphAttributes?.position?.[i])}]:[])
  };
}
export function captureWolfOutfit(manager,animationManager,maskMode,maskBase){
  const body=manager?.getCurrentTraitVRM('Body');
  if(!body?.scene)throw Error('Загрузите модель Wolf.');
  const preview=animationManager?.wolfPreview;
  const result={format:'wolf-outfit-diagnostic-v1',maskMode,pose:{id:preview?.active?preview.motion.id:'external',time:preview?.time??null},parts:{}};
  for(const group of ['Body','Chest','Waist']){
    const vrm=manager.getCurrentTraitVRM(group);
    if(!vrm?.scene)continue;
    vrm.scene.updateWorldMatrix(true,true);
    const meshes=[];
    vrm.scene.traverse(mesh=>{
      if(!mesh.isSkinnedMesh||!mesh.geometry?.index?.array)return;
      if(group==='Body'&&mesh.geometry.getAttribute('position')?.count!==6578)return;
      meshes.push(collectMesh(mesh,group==='Body'?maskBase:null));
    });
    if(!meshes.length)throw Error('Нет совместимой сетки: '+group);
    const part={id:manager.getCurrentTraitID(group),meshes};
    if(group!=='Body'){
      part.fit=getWolfItemFit(vrm);
      part.warp=getWolfWarpStatus(vrm);
      part.preparation=getWolfPreparation(vrm,manager,group);
    }
    result.parts[group]=part;
  }
  if(!result.parts.Chest&&!result.parts.Waist)throw Error('Наденьте одежду для диагностики.');
  return result;
}
export async function downloadWolfOutfit(manager,animationManager,maskMode,maskBase){
  // Capture synchronously so all meshes belong to the same animation frame.
  const snapshot=captureWolfOutfit(manager,animationManager,maskMode,maskBase);
  const zip=new JSZip();
  zip.file('outfit.json',JSON.stringify(snapshot));
  const blob=await zip.generateAsync({type:'blob',compression:'DEFLATE',compressionOptions:{level:6}});
  const url=URL.createObjectURL(blob);
  const link=document.createElement('a');
  link.href=url;link.download='Wolf_Outfit_Diagnostic.zip';
  document.body.appendChild(link);
  try{link.click();}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}
}
