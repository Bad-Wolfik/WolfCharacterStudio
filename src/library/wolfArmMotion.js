// Angles in degrees, in the rest axes of this Wolf rig. Apply the roll about
// the upper arm before pitching it forward and elevating it in the torso plane.
export function fittedArms(id,phase,side,sign) {
  if(id==='wave' && side==='right') {
    const beat = Math.sin(2*phase), drift = Math.cos(2*phase);
    return {
      Shoulder: [0,-sign*3,sign*4],
      UpperArm: [-76+3*drift,-sign*(13+2*beat),-sign*(20+2*drift)],
      LowerArm: [0,-sign*(94+9*beat),0],
      Hand: [0,-sign*(5+12*beat-3*drift),0]
    };
  }
  if(id==='raise') {
    const lift=(1-Math.cos(phase))*.5;
    const turn=Math.max(0,2*lift-1);
    const clavicle=17*turn*turn*(2-turn);
    return {
      Shoulder: [0,0,sign*clavicle],
      UpperArm: [-18*lift,-sign*7*lift,sign*(133*lift-66-clavicle)],
      LowerArm: [0,-sign*(5+4*lift),0],
      Hand: [0,sign*lift*4,-sign*lift*4]
    };
  }
  return null;
}

// Keys are sampled on the way up. Drive by arm elevation, so reversing or
// seeking the motion gives the same geometry as normal playback.
const middle=(1-Math.cos(.7*Math.PI))*.5;
export function outfitFrames(id,phase) {
  if(id==='wave')return {
    body:['wave0','wave1',.5+.5*Math.sin(2*phase)],
    tee:['wave','wave',0]
  };
  if(id==='raise') {
    const lift=(1-Math.cos(phase))*.5;
    if(lift>.24)return {tee:
      lift<.5 ? [null,'raise1',(lift-.24)/.26] :
      lift<middle ? ['raise1','raise2',(lift-.5)/(middle-.5)] :
      ['raise2','raise3',(lift-middle)/(1-middle)]
    };
  }
  return {};
}
