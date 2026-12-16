import {getWolfItemFit,setWolfItemFit,captureWolfWarpPrefs,restoreWolfWarpPrefs,isWolfRefittable} from './wolfWardrobe';
import {sanitizeFit} from './wolfFitZones';
export const outfitGroups=['Head','Hands','Shoes','Chest','Neck','Waist'];
const colors=new WeakMap();
const hex=v=>typeof v==='string'&&/^#[a-f0-9]{6}$/i.test(v);
export function rememberWolfColor(manager,group,color){const vrm=manager.getCurrentTraitVRM(group);if(vrm&&hex(color))colors.set(vrm,color);}
export function captureWolfOutfit(manager){
 const result={};
 for(const group of outfitGroups){
  const id=manager.getCurrentTraitID(group);if(!id){result[group]=null;continue;}
  if(!/^wolf_[a-z0-9_]+$/.test(id))throw Error('Сохранение импортированного предмета пока не поддерживается: '+group);
  const vrm=manager.getCurrentTraitVRM(group);if(!vrm)throw Error('Предмет ещё загружается: '+group);
  const color=colors.get(vrm);result[group]={id,fit:getWolfItemFit(vrm),...(isWolfRefittable(group,id)?{warp:captureWolfWarpPrefs(vrm)}:{}),...(color?{color}:{})};
 }
 return result;
}
export async function restoreWolfOutfit(manager,outfit,base){
 if(!outfit||typeof outfit!=='object'||Array.isArray(outfit))throw Error('Некорректный гардероб');
 const entries=outfitGroups.map(group=>{
  if(!Object.prototype.hasOwnProperty.call(outfit,group))throw Error('Неполный гардероб: '+group);
  const item=outfit[group];if(item===null)return [group,null];
  if(typeof item?.id!=='string'||!/^wolf_[a-z0-9_]+$/.test(item.id)||!manager.manifestDataManager.getTraitOption(group,item.id))throw Error('Предмет отсутствует в текущем каталоге: '+group);
  if(item.color!==undefined&&!hex(item.color))throw Error('Некорректный цвет: '+group);
  return [group,{id:item.id,fit:sanitizeFit(item.fit),color:item.color,warp:item.warp&&typeof item.warp==='object'?{auto:item.warp.auto===true,mask:item.warp.mask===true,refit:item.warp.refit===true}:null}];
 });
 const guard=()=>{if(manager.getCurrentTraitVRM('Body')!==base)throw Error('Базовая модель изменилась во время загрузки');};
 manager.wolfRestoringOutfit=true;try{
 for(const [group,item] of entries){guard();if(manager.getCurrentTraitVRM(group))manager.removeTrait(group);}
 for(const [group,item] of entries){if(!item)continue;guard();await manager.loadTrait(group,item.id);guard();const vrm=manager.getCurrentTraitVRM(group);if(!vrm)throw Error('Не удалось восстановить: '+group);setWolfItemFit(vrm,item.fit);if(item.warp)restoreWolfWarpPrefs(vrm,item.warp);if(item.color){manager.setTraitColor(group,item.color);rememberWolfColor(manager,group,item.color);}}
 guard();
 }finally{manager.wolfRestoringOutfit=false;}
}
