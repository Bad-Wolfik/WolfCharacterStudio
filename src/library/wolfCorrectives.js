// Corrective deltas are in bind space. Three applies relative morphs before LBS.
// Only garments without authored morph targets opt in. Never rewrite a rig.
import { Float32BufferAttribute, Quaternion } from 'three';

export function prepareCorrectives(mesh, data) {
  if (!data?.samples?.length) return null;
  const geometry = mesh.geometry;
  const count = geometry.getAttribute('position').count;
  const fail = () => { throw Error('Некорректная коррекция позы от Warp'); };
  if (!Array.isArray(data.joints) || data.joints.length !== 4 ||
      !Array.isArray(data.samples) || data.samples.length > 6) fail();
  const drivers = data.joints.map(i => {
    const bone = mesh.skeleton.bones[i];
    if (!Number.isInteger(i) || !bone?.quaternion) fail();
    return {bone, inverse: bone.quaternion.clone().invert(), relative: new Quaternion()};
  });
  const targets = data.samples.map(sample => {
    const {indices, delta, radius2, quaternions} = sample;
    if (!Number.isFinite(radius2) || radius2 <= 0 || radius2 > 0.5 ||
        !Array.isArray(indices) || indices.length > count || !Array.isArray(delta) ||
        delta.length !== indices.length*3 || !Array.isArray(quaternions) ||
        quaternions.length !== 4) fail();
    const values = new Float32Array(count*3);
    indices.forEach((v,j) => {
      if (!Number.isInteger(v) || v < 0 || v >= count ||
          !(Math.hypot(...delta.slice(j*3,j*3+3)) <= .01801)) fail();
      for (let k=0;k<3;k++) {
        const d = delta[3*j+k];
        if (!Number.isFinite(d)) fail();
        values[v*3+k] = d;
      }
    });
    const angles = quaternions.map(q => {
      if (!Array.isArray(q) || q.length !== 4 || !q.every(Number.isFinite) ||
          Math.abs(Math.hypot(...q)-1) > 1e-4) fail();
      return new Quaternion().fromArray(q);
    });
    const attr = new Float32BufferAttribute(values,3);
    attr.name = 'WolfPSD_'+sample.pose;
    return {attr, angles, radius2};
  });

  // Commit only after response and attributes have passed validation.
  return () => {
    const before = mesh.onBeforeRender;
    const saved = {relative:geometry.morphTargetsRelative, morphs:geometry.morphAttributes,
      weights:mesh.morphTargetInfluences, dictionary:mesh.morphTargetDictionary};
    geometry.morphTargetsRelative = true;
    geometry.morphAttributes = {position:targets.map(t=>t.attr)};
    mesh.updateMorphTargets();
    const weights = mesh.morphTargetInfluences;
    function update(renderer, scene, camera, geo, material, group) {
      before.call(this,renderer,scene,camera,geo,material,group);
      for (const d of drivers) d.relative.multiplyQuaternions(d.inverse,d.bone.quaternion);
      let total = 0;
      for (let i=0;i<targets.length;i++) {
        const t = targets[i];
        let distance = 0;
        for (let j=0;j<drivers.length;j++) {
          const dot = drivers[j].relative.dot(t.angles[j]);
          distance += Math.max(0,1-dot*dot);
        }
        const u = Math.max(0,1-distance/t.radius2);
        weights[i] = u*u*(3-2*u);
        total += weights[i];
      }
      if (total>1) for (let i=0;i<weights.length;i++) weights[i]/=total;
    }
    mesh.onBeforeRender = update;
    return () => {
      if (mesh.onBeforeRender === update) mesh.onBeforeRender = before;
      // Drop Three's per-geometry morph texture even on same-count replacements.
      geometry.dispose();
      geometry.morphTargetsRelative = saved.relative;
      geometry.morphAttributes = saved.morphs;
      mesh.morphTargetInfluences = saved.weights;
      mesh.morphTargetDictionary = saved.dictionary;
    };
  };
}
