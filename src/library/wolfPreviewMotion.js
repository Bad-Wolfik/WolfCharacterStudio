// Original diagnostic motions, independent of external FBX assets.
import * as THREE from 'three';
import {fittedArms, outfitFrames} from './wolfArmMotion.js';

export const WOLF_MOTIONS = [
  { id: 'rest', name: 'T-поза', duration: 1 },
  { id: 'idle', name: 'Стойка', duration: 4 },
  { id: 'walk', name: 'Ходьба на месте', duration: 1.2 },
  { id: 'wave', name: 'Приветствие', duration: 2.4 },
  { id: 'raise', name: 'Подъём рук', duration: 3 },
  { id: 'bend', name: 'Наклон и поворот', duration: 3 },
  { id: 'squat', name: 'Сгибание коленей', duration: 3 },
];
const bones = ['hips','spine','chest','upperChest','neck','head', ...['left','right'].flatMap(s=>['Shoulder','UpperArm','LowerArm','Hand','UpperLeg','LowerLeg','Foot'].map(n=>s+n))];
const rad = Math.PI/180;
const X = new THREE.Vector3(1,0,0), Y = new THREE.Vector3(0,1,0), Z = new THREE.Vector3(0,0,1);
const qx = new THREE.Quaternion(), qy = new THREE.Quaternion(), qz = new THREE.Quaternion(), delta = new THREE.Quaternion();
const wrap=(n,m)=>((n%m)+m)%m;

// Each part (body, clothing, shoes, hair) receives the same humanoid motion.
// Rest rotations are captured before any playback; no mesh or skin weight is edited.
export class WolfPreviewMotion {
  constructor(){this.models=new Map();this.active=false;this.index=0;this.time=0;this.speed=1;this.paused=true;}
  register(vrm){
    if(!vrm?.humanoid || this.models.has(vrm))return;
    vrm.scene.updateWorldMatrix(true,true);
    const entries=new Map();
    for(const name of bones){
      const node=vrm.humanoid.getRawBoneNode?.(name) ?? vrm.humanoid.humanBones?.[name]?.node;
      if(!node)continue;
      entries.set(name,{node,rest:node.quaternion.clone(),world:node.getWorldQuaternion(new THREE.Quaternion()),pos:node.getWorldPosition(new THREE.Vector3())});
    }
    const l=entries.get('leftUpperArm')?.pos, r=entries.get('rightUpperArm')?.pos;
    // Determine the side of each arm in the actual model's rest world coordinates.
    const leftSign=l&&r&&l.x<r.x?-1:1;
    this.models.set(vrm,{entries,leftSign});
    if(this.active)this.apply();
  }
  restoreModel(model){for(const e of model.entries.values())e.node.quaternion.copy(e.rest);}
  unregister(vrm){const m=this.models.get(vrm);if(m)this.restoreModel(m);this.models.delete(vrm);}
  // The animation panel owns the optional outfit. Refresh an already paused
  // pose on both attach and detach, without starting an external clip.
  setOutfitDriver(driver){
    this.outfitDriver=driver;
    if(this.active)this.apply();
    else driver?.({});
  }
  restore(){this.outfitDriver?.({});for(const [vrm,m] of this.models){this.restoreModel(m);vrm.scene.updateWorldMatrix(true,true);}}
  clear(){this.restore();this.models.clear();this.active=false;this.paused=true;}
  start(){this.active=true;this.speed=1;this.select(1);}
  stop(){this.active=false;this.paused=true;this.restore();}
  get motion(){return WOLF_MOTIONS[this.index];}
  select(i){this.index=wrap(i,WOLF_MOTIONS.length);this.time=0;this.speed=1;this.paused=this.motion.id==='rest';this.apply();return this.motion.name;}
  setTime(t){if(!Number.isFinite(t))return;this.time=wrap(t,this.motion.duration);this.apply();}
  tick(dt){if(!this.active||this.paused)return;this.setTime(this.time+dt*this.speed);}
  apply(){
    const id=this.motion.id, phase=this.time/this.motion.duration*Math.PI*2, s=Math.sin(phase), lift=(1-Math.cos(phase))/2;
    this.outfitDriver?.(outfitFrames(id,phase));
    for(const [vrm,m] of this.models){
      this.restoreModel(m);
      if(id==='rest'){vrm.scene.updateWorldMatrix(true,true);continue;}
      // Rotate relative to each bone's original world orientation. Parent motion is inherited.
      const rot=(name,x=0,y=0,z=0,rollFirst=false)=>{
        const e=m.entries.get(name);if(!e)return;
        qx.setFromAxisAngle(X,x*rad);qy.setFromAxisAngle(Y,y*rad);qz.setFromAxisAngle(Z,z*rad);
        if(rollFirst)delta.copy(qz).multiply(qy).multiply(qx);
        else delta.copy(qx).multiply(qy).multiply(qz);
        const local=e.world.clone().invert().multiply(delta).multiply(e.world);
        e.node.quaternion.copy(e.rest).multiply(local).normalize();
      };
      for(const side of ['left','right']){
        const sign=side==='left'?m.leftSign:-m.leftSign;
        const p=side==='left'?s:-s;
        let armDown=66,armSwing=0,elbow=5,elbowZ=0,leg=0,knee=0,foot=0;
        if(id==='idle'){armDown=67;armSwing=0;}
        if(id==='walk'){armSwing=-24*p;elbow=8+12*Math.max(0,p);leg=24*p;knee=38*Math.max(0,-p);foot=-knee*.25;}
        if(id==='wave'&&side==='right'){armDown=12;elbow=0;elbowZ=sign*(95+24*Math.sin(phase*2));}
        if(id==='raise'){armDown=66-135*lift;elbow=4;}
        if(id==='bend'){armDown=57;armSwing=8*s;}
        if(id==='squat'){armDown=50;armSwing=-20*lift;leg=-40*lift;knee=75*lift;foot=-32*lift;}
        const arm=this.outfitDriver && fittedArms(id,phase,side,sign);
        if(arm){
          rot(side+'Shoulder',...arm.Shoulder,true);
          rot(side+'UpperArm',...arm.UpperArm,true);
          rot(side+'LowerArm',...arm.LowerArm,true);
          rot(side+'Hand',...arm.Hand,true);
        } else {
          rot(side+'UpperArm',armSwing,0,-sign*armDown);
          rot(side+'LowerArm',0,-sign*elbow,elbowZ);
        }
        rot(side+'UpperLeg',leg,0,0);rot(side+'LowerLeg',knee,0,0);rot(side+'Foot',foot,0,0);
      }
      if(id==='idle')rot('spine',0,0,0);
      if(id==='walk'){rot('hips',0,4*s,0);rot('chest',0,-7*s,0);}
      if(id==='bend'){rot('spine',18*lift,12*s,0);rot('chest',7*lift,10*s,0);rot('head',-5*lift,-9*s,0);}
      if(id==='squat')rot('spine',15*lift,0,0);
      vrm.scene.updateWorldMatrix(true,true);
    }
  }
}
