import { Color } from 'three';

export const colorLabels = { skin: 'Кожа', iris: 'Радужка', brows: 'Брови', hair: 'Волосы' };
export const defaultColors = { skin: '#ffffff', iris: '#ffffff', brows: '#ffffff', hair: '#ffffff' };
export const roleFor = (name = '') => {
  const n = name.toLowerCase();
  if (n.includes('brow')) return 'brows';
  if (n.includes('iris')) return 'iris';
  if (n.includes('hair')) return 'hair';
  if (n.includes('skin')) return 'skin';
  return null;
};
const checkedFetch = async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r;
};
const cache = new Map();
export function loadShapeData(sex) {
  if (!['female','male'].includes(sex)) return Promise.reject(new Error('Неизвестный шаблон'));
  if (!cache.has(sex)) {
    const path = `/wolf-assets/${sex}`;
    cache.set(sex, Promise.all([
      checkedFetch(`${path}/shapes.json`).then(r => r.json()),
      checkedFetch(`${path}/shapes.bin`).then(r => r.arrayBuffer())
    ]).then(([meta, buffer]) => {
      const floats = new Float32Array(buffer);
      for (const rec of meta.meshes) {
        if ([rec.base, ...Object.values(rec.keys)].some(i => !Number.isInteger(i) || i < 0 || i + rec.count*3 > floats.length)) {
          throw new Error('Повреждены данные ползунков');
        }
      }
      return { meta, floats, path, sex };
    }).catch(e => { cache.delete(sex); throw e; }));
  }
  return cache.get(sex);
}

export function coordinates(data, rec, values) {
  const length = rec.count * 3;
  const out = data.floats.slice(rec.base, rec.base + length);
  // Bound overlapping body/face morphs together, consistently in preview and export.
  const safe = {...values};
  const groups = [['build','muscle','chest','waist','pelvis'], ['head_w','head_h','outline','cheekbone','cheek','jaw','chin','chin_h'], ['eyes','spacing','eye_z','tilt'], ['nose','bridge','nose_z','nose_w']];
  for(const keys of groups){
    const total = keys.reduce((sum,k)=>sum+Math.abs(Math.max(-1,Math.min(1,Number(values[k])||0))),0);
    const factor = total>1.8 ? 1.8/total : 1;
    for(const k of keys) safe[k]=Math.max(-1,Math.min(1,Number(values[k])||0))*factor;
  }
  for (const [k, start] of Object.entries(rec.keys)) {
    const v = Number(safe[k] || 0);
    if (!v || !Number.isFinite(v)) continue;
    const factor = Math.min(1, Math.max(-1, v));
    for (let i=0; i<length; i++) out[i] += factor * data.floats[start + i];
  }
  return out;
}

function isBase(attr, rec, data) {
  if (!attr || attr.count !== rec.count || attr.itemSize !== 3) return false;
  for (let i=0; i<rec.count; i++) {
    const j = rec.base + i*3;
    if (Math.abs(attr.getX(i)-data.floats[j])>1e-5 || Math.abs(attr.getY(i)-data.floats[j+1])>1e-5 || Math.abs(attr.getZ(i)-data.floats[j+2])>1e-5) return false;
  }
  return true;
}

const sessions = new WeakMap();
export function attachShapeEditor(vrm, data) {
  if (sessions.has(vrm)) return sessions.get(vrm);
  const meshes = [], materials = new Map(), seen = new Set(), found = new Set(), eyes = new Map();
  vrm.scene.traverse(mesh => {
    if (!mesh.isMesh || !mesh.geometry) return;
    if (!seen.has(mesh.geometry)) {
      seen.add(mesh.geometry);
      const attr = mesh.geometry.getAttribute('position');
      const rec = data.meta.meshes.find(r => isBase(attr, r, data));
      if (rec) {
        // glTF primitives can share a buffer. Use an independent attribute per geometry.
        const independent = attr.clone();
        mesh.geometry.setAttribute('position', independent);
        meshes.push({ geometry: mesh.geometry, attr: independent, rec });
        found.add(rec.name);
      }
    }
    for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (!mat) continue;
      if (/EyeIris|EyeHighlight/i.test(mat.name) && !eyes.has(mat)) eyes.set(mat,{polygonOffset:mat.polygonOffset,polygonOffsetFactor:mat.polygonOffsetFactor,polygonOffsetUnits:mat.polygonOffsetUnits});
      if (materials.has(mat)) continue;
      const role = roleFor(mat.name);
      if (!role) continue;
      const base = mat.color?.isColor ? mat.color : mat.uniforms?.litFactor?.value;
      const shade = mat.shadeColorFactor?.isColor ? mat.shadeColorFactor : mat.uniforms?.shadeColorFactor?.value;
      if (base?.isColor) materials.set(mat, { role, base, original:base.clone(), shade, originalShade: shade?.isColor ? shade.clone() : null });
    }
  });
  if (found.size !== data.meta.meshes.length) throw new Error('Геометрия не совпадает с базовым шаблоном. Выбери исходную модель Wolf.');
  const session = { vrm, data, meshes, materials, eyes, values: {}, colors: {...defaultColors} };
  sessions.set(vrm,session);
  return session;
}

// Preview-only depth bias for the layered iris/highlight. Keep original values for comparison.
export function setEyePreview(session, enabled) {
  for(const [mat,orig] of session.eyes || []){
    const priority = /EyeHighlight/i.test(mat.name)?-4:-2;
    Object.assign(mat,enabled?{polygonOffset:true,polygonOffsetFactor:priority,polygonOffsetUnits:priority}:orig);
    mat.needsUpdate=true;
  }
}

export function applyShapeEditor(session, values, colors) {
  session.values={...values}; session.colors={...colors};
  const coords = new Map(session.data.meta.meshes.map(r=>[r.name,coordinates(session.data,r,values)]));
  for (const {geometry,attr,rec} of session.meshes) {
    const out=coords.get(rec.name);
    if (attr.array?.length === out.length && !attr.isInterleavedBufferAttribute) attr.array.set(out);
    else for(let i=0;i<rec.count;i++) attr.setXYZ(i,out[3*i],out[3*i+1],out[3*i+2]);
    attr.needsUpdate=true;
    // Keep original authored toon normals, especially where face primitives share vertices.
    geometry.computeBoundingBox(); geometry.computeBoundingSphere();
  }
  for (const [mat,entry] of session.materials) {
    const tint = new Color(colors[entry.role] || '#ffffff');
    entry.base.copy(entry.original).multiply(tint);
    if (entry.originalShade) entry.shade.copy(entry.originalShade).multiply(tint);
    // MToon and standard materials update their uniforms during rendering.
    mat.uniformsNeedUpdate = true;
  }
}

export function sanitizePreset(raw,data) {
  if (!raw || typeof raw !== 'object' || raw.version !== 1 || raw.sex !== data.sex) throw new Error('Шаблон не соответствует выбранной базовой модели');
  const values = {}, colors = {...defaultColors};
  for (const key of [...Object.keys(data.meta.body), ...Object.keys(data.meta.face)]) {
    const value = Number(raw.values?.[key] ?? 0);
    if (!Number.isFinite(value)) throw new Error('Некорректное значение '+key);
    values[key] = Math.min(1, Math.max(-1,value));
  }
  for (const key of Object.keys(colors)) {
    const color = raw.colors?.[key];
    if (color && /^#[0-9a-f]{6}$/i.test(color)) colors[key]=color;
  }
  return {values,colors};
}

export function downloadBlob(blob, filename) {
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a'); a.href=url; a.download=filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),2000);
}

// Export the original VRM container with only its vertex positions and material factors updated.
// This preserves the source's humanoid, expression bindings, textures and license metadata.
// It intentionally does not merge separate wardrobe items.
export async function exportWolfBase(session, values, colors) {
  const original=await checkedFetch(`${session.data.path}/base.vrm`).then(r=>r.arrayBuffer());
  const view=new DataView(original);
  if(view.getUint32(0,true)!==0x46546c67 || view.getUint32(4,true)!==2 || view.getUint32(16,true)!==0x4e4f534a) throw new Error('Некорректный VRM');
  const jsonLen=view.getUint32(12,true), binHeader=20+jsonLen;
  if (view.getUint32(binHeader+4,true)!==0x004e4942) throw new Error('Не найден BIN-блок');
  const json=JSON.parse(new TextDecoder().decode(new Uint8Array(original,20,jsonLen)));
  const binLen=view.getUint32(binHeader,true), binary=original.slice(binHeader+8,binHeader+8+binLen);
  const bin=new DataView(binary);
  for(const rec of session.data.meta.meshes) {
    const a=json.accessors[rec.accessor], bv=json.bufferViews[a.bufferView];
    if(a.componentType!==5126 || a.type!=='VEC3' || a.count!==rec.count || a.sparse || bv.buffer!==0) throw new Error('Неожиданный формат координат');
    const offset=(bv.byteOffset||0)+(a.byteOffset||0), stride=bv.byteStride||12;
    const coords=coordinates(session.data,rec,values), low=[Infinity,Infinity,Infinity], high=[-Infinity,-Infinity,-Infinity];
    for(let i=0;i<rec.count;i++) for(let k=0;k<3;k++) {
      const value=coords[3*i+k]; bin.setFloat32(offset+i*stride+k*4,value,true);
      low[k]=Math.min(low[k],value); high[k]=Math.max(high[k],value);
    }
    a.min=low; a.max=high;
  }
  for(const m of json.materials||[]) {
    const role=roleFor(m.name); if (!role || !colors[role] || colors[role]==='#ffffff') continue;
    const c=new Color(colors[role]), rgb=[c.r,c.g,c.b];
    const p=m.pbrMetallicRoughness ||= {};
    p.baseColorFactor=(p.baseColorFactor||[1,1,1,1]).map((v,i)=>i<3?v*rgb[i]:v);
    const mt=m.extensions?.VRMC_materials_mtoon;
    if(mt?.shadeColorFactor) mt.shadeColorFactor=mt.shadeColorFactor.map((v,i)=>v*rgb[i]);
  }
  const encoded=new TextEncoder().encode(JSON.stringify(json)), padded=(encoded.length+3)&~3;
  const output=new ArrayBuffer(12+8+padded+8+binLen), header=new DataView(output), bytes=new Uint8Array(output);
  header.setUint32(0,0x46546c67,true);header.setUint32(4,2,true);header.setUint32(8,output.byteLength,true);
  header.setUint32(12,padded,true);header.setUint32(16,0x4e4f534a,true);
  bytes.fill(32,20,20+padded); bytes.set(encoded,20);
  header.setUint32(20+padded,binLen,true);header.setUint32(24+padded,0x004e4942,true);bytes.set(new Uint8Array(binary),28+padded);
  downloadBlob(new Blob([output],{type:'model/gltf-binary'}),`Wolf_${session.data.sex}_edited.vrm`);
}
