// Local shape corrections in the same rest-space as the Wolf 0.7 assets.
// This is an independent preview tool, not a collision or cloth solver.
export const defaultWolfItemFit={width:1,depth:1,length:1,y:0,z:0,torso:1,waist:1,hem:1,sleeveWidth:1,sleeveLength:1,hairVolume:1};
export const fitLimits={width:[.75,1.35],depth:[.75,1.35],length:[.75,1.35],y:[-.12,.12],z:[-.12,.12],torso:[.8,1.25],waist:[.75,1.3],hem:[.7,1.4],sleeveWidth:[.7,1.4],sleeveLength:[.75,1.3],hairVolume:[.8,1.25]};
export function sanitizeFit(fit={}){return Object.fromEntries(Object.entries(defaultWolfItemFit).map(([k,v])=>{const n=Number(fit?.[k]??v),[lo,hi]=fitLimits[k];return [k,Number.isFinite(n)?Math.max(lo,Math.min(hi,n)):v];}));}
const smooth=t=>{t=Math.max(0,Math.min(1,t));return t*t*(3-2*t);};
const mix=(a,b,t)=>a+(b-a)*t;
export function fitPoint(xyz,base,bounds,group,s,bodyHeight){
 let [x,y,z]=xyz;const [bx,by]=base;const {lo,hi,centerZ}=bounds;const h=Math.max(hi-lo,.001),t=Math.max(0,Math.min(1,(by-lo)/h));
 if(group==='Head'){
  const volume=1+(s.hairVolume-1)*smooth(t/.35);
  return [x*s.width*volume,hi+(y-hi)*s.length+s.y,centerZ+(z-centerZ)*s.depth*volume+s.z];
 }
 if(group==='Chest'){
  const shoulder=bodyHeight*.084, sleeve=smooth((Math.abs(bx)-shoulder)/(bodyHeight*.05));
  const waist=Math.exp(-(((t-.35)/.24)**2)), hem=1-smooth(t/.38), chest=Math.exp(-(((t-.69)/.27)**2));
  const local=(1+(s.torso-1)*chest)*(1+(s.waist-1)*waist)*(1+(s.hem-1)*hem);
  const side=bx<0?-1:1, shoulderX=side*shoulder;
  const tx=x*s.width*local, sx=shoulderX+(x-shoulderX)*s.sleeveLength;
  const tz=centerZ+(z-centerZ)*s.depth*local, sz=centerZ+(z-centerZ)*s.sleeveWidth;
  const sleeveY=hi-h*.20+(y-(hi-h*.20))*s.sleeveWidth;
  return [mix(tx,sx,sleeve),mix(hi+(y-hi)*s.length,sleeveY,sleeve)+s.y,mix(tz,sz,sleeve)+s.z];
 }
 if(group==='Waist'){
  const waist=smooth((t-.55)/.45), hem=1-smooth(t/.45);
  const local=(1+(s.waist-1)*waist)*(1+(s.hem-1)*hem);
  return [x*s.width*local,hi+(y-hi)*s.length+s.y,centerZ+(z-centerZ)*s.depth*local+s.z];
 }
 return [x*s.width,(lo+hi)/2+(y-(lo+hi)/2)*s.length+s.y,centerZ+(z-centerZ)*s.depth+s.z];
}
