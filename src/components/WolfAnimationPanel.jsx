import {previewSleeves} from '../library/wolfSleeveMask';
import {previewTeeDenim} from '../library/wolfTeeDenim';
import {previewAutoMask} from '../library/wolfAutoMask';
import {downloadWolfOutfit} from '../library/wolfOutfitDiagnostic';
import React, {useContext, useEffect, useRef, useState} from 'react';
import {SceneContext} from '../context/SceneContext';
import {WOLF_MOTIONS} from '../library/wolfPreviewMotion';
import styles from '../pages/Appearance.module.css';

// A real native control bar for the Wolf workspace. The legacy toolbars in other
// screens are left intact. The built-in motions require no downloads or server.
export default function WolfAnimationPanel({loadedAnimationName, loadError, randomize, onAnimationFile, busy=false}) {
  const {animationManager: manager, lookAtManager, characterManager, moveCamera, toggleDebugMode, debugMode}=useContext(SceneContext);
  const [selected,setSelected]=useState('idle');
  const [playing,setPlaying]=useState(true);
  const [speed,setSpeed]=useState(1);
  const [error,setError]=useState('');
  const [hasModel,setHasModel]=useState(false);
  const [mouseLook,setMouseLook]=useState(false);
  const inputRef=useRef(null);
  const [maskMode,setMaskMode]=useState('off');
  const [maskInfo,setMaskInfo]=useState('');
  const activeMask=useRef(null);
  const [exporting,setExporting]=useState(false);
  React.useLayoutEffect(()=>{
    let mask=null,last=null;
    const groups=['Body','Chest','Waist'];
    const release=()=>{if(mask)mask.restore();mask=null;activeMask.current=null;};
    const stamp=()=>groups.flatMap(group=>{
      const vrm=characterManager.getCurrentTraitVRM(group);
      const values=[characterManager.getCurrentTraitID(group),vrm];
      vrm?.scene?.traverse(m=>{
        if(!m.isSkinnedMesh||!m.geometry)return;
        values.push(m.geometry);
        for(const a of [m.geometry.index,...['position','skinIndex','skinWeight'].map(k=>m.geometry.getAttribute(k))])
          values.push(a,a?.version??a?.data?.version??0);
      });
      return values;
    });
    const tick=()=>{
      if(!characterManager||busy||characterManager.wolfSkinBusy||characterManager.wolfPreparingOutfit){
        release();last=null;setMaskMode('off');setMaskInfo('');return;
      }
      if(mask?.active())return;
      if(mask)last=null;
      release();
      const next=stamp();
      if(last&&next.length===last.length&&next.every((v,i)=>v===last[i]))return;
      last=next;
      const id=g=>characterManager.getCurrentTraitID(g);
      const candidates=[];
      if(id('Body')==='wolf_female'&&id('Chest')==='wolf_lib_tee_mh'&&id('Waist')==='wolf_lib_denim')
        candidates.push(['teeDenim',()=>previewTeeDenim(characterManager,()=>{},manager?.wolfPreview)]);
      if(id('Chest')==='wolf_lib_knit_mh')
        candidates.push(['sleeves',()=>previewSleeves(characterManager,()=>{})]);
      candidates.push(['auto',()=>previewAutoMask(characterManager,()=>{})]);
      for(const [mode,start] of candidates){
        try{mask=start();}catch(e){console.warn('Wolf automatic preview',e);mask=null;}
        if(mask){activeMask.current=mask;setMaskMode(mode);setMaskInfo(mask.message||'Автоматическая маска рукавов · предпросмотр');return;}
      }
      setMaskMode('off');setMaskInfo('Автопосадка: совместимая маска не найдена · базовая посадка');
    };
    const timer=setInterval(tick,250);
    return ()=>{clearInterval(timer);release();};
  },[characterManager,busy,manager]);

  useEffect(()=>{
    if(!manager)return;
    lookAtManager?.setActive(false);
    lookAtManager?.setEyesOnly(true);
    characterManager?.blinkManager?.setDiagnostic(true);
    toggleDebugMode?.(false);
    manager.startWolfPreview();
    const check=()=>setHasModel(manager.wolfPreview.models.size>0);
    check();const timer=setInterval(check,300);
    return ()=>{clearInterval(timer);manager.endWolfPreview();lookAtManager?.setActive(false);lookAtManager?.setEyesOnly(false);characterManager?.blinkManager?.setDiagnostic(false);toggleDebugMode?.(false);};
  },[manager,lookAtManager,characterManager]);
  useEffect(()=>{
    if(!manager)return;
    if(loadedAnimationName&&!manager.wolfPreview.active){setSelected('external');setPlaying(!manager.isPaused());setSpeed(1);}
    if(loadError&&manager.wolfPreview.active){setSelected(manager.wolfPreview.motion.id);setPlaying(!manager.isPaused());setSpeed(manager.wolfPreview.speed);}
  },[loadedAnimationName,loadError,manager]);
  const choose=(id)=>{
    if(id==='external'||!manager)return;
    const i=WOLF_MOTIONS.findIndex(m=>m.id===id);if(i<0)return;
    if(!manager.wolfPreview.active)manager.startWolfPreview();
    lookAtManager?.setActive(false);setMouseLook(false);
    manager.wolfPreview.select(i);setSelected(id);setPlaying(!manager.isPaused());setSpeed(1);setError('');
  };
  const step=(d)=>{const i=WOLF_MOTIONS.findIndex(m=>m.id===selected);choose(WOLF_MOTIONS[(Math.max(0,i)+d+WOLF_MOTIONS.length)%WOLF_MOTIONS.length].id);};
  const playback=(s)=>{if(!manager)return;manager.setSpeed(s);manager.play();setPlaying(true);setSpeed(s);};
  const pause=()=>{manager?.pause();setPlaying(false);};
  const reset=()=>{manager?.setTime(0);if(manager?.wolfPreview.active)manager.wolfPreview.apply();};
  const setLook=()=>{const v=!mouseLook;lookAtManager?.setActive(v);setMouseLook(v);};
  const capture=async()=>{
    setError('');setExporting(true);
    try{
      const mask=activeMask.current;
      if(mask&&!mask.active())throw Error('Комплект изменился. Повторите снимок.');
      await downloadWolfOutfit(characterManager,manager,maskMode,mask?.baseIndices);
    }catch(e){setError('Снимок геометрии: '+(e.message||String(e)));}
    finally{setExporting(false);}
  };
  const file=async(e)=>{const f=e.target.files?.[0];e.target.value='';if(!f)return;setError('');try{await onAnimationFile?.(f);}catch(err){setError(err?.message||String(err));}};
  return <div className={styles.wolfPoseBar} style={{flexDirection:'column',maxWidth:'calc(100vw - 280px)',zIndex:1020,alignItems:'stretch',gap:6}} aria-label="Предпросмотр анимаций Wolf">
    <div style={{display:'flex',gap:6,alignItems:'center',justifyContent:'center',flexWrap:'wrap'}}>
      <button type="button" title="Предыдущая анимация" onClick={()=>step(-1)}>‹</button>
      <select aria-label="Анимация" value={selected} onChange={e=>choose(e.target.value)} style={{background:'#212936',color:'#dae4f1',border:'1px solid #526175',borderRadius:6,padding:'8px 10px',minWidth:172}}>
        {WOLF_MOTIONS.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}
        {selected==='external'&&<option value="external">{loadedAnimationName||'FBX'}</option>}
      </select>
      <button type="button" title="Следующая анимация" onClick={()=>step(1)}>›</button>
      <button type="button" title="С начала" onClick={reset}>↺</button>
      <button type="button" title="Воспроизвести" onClick={()=>playback(1)}>▶</button>
      <button type="button" title="Пауза" onClick={pause}>Ⅱ</button>
      <button type="button" title="Вдвое медленнее" onClick={()=>playback(.5)}>0.5×</button>
      <button type="button" title="Вдвое быстрее" onClick={()=>playback(2)}>2×</button>
    </div>
    <div style={{display:'flex',gap:6,alignItems:'center',justifyContent:'center',flexWrap:'wrap'}}>
      <button type="button" onClick={()=>choose('rest')}>T-поза</button>
      <button type="button" onClick={()=>moveCamera?.({targetY:.85,distance:4.15,azimuth:0})}>Весь персонаж</button>
      <button type="button" onClick={()=>inputRef.current?.click()}>Загрузить FBX</button>
      <input ref={inputRef} type="file" accept=".fbx" hidden onChange={file}/>
      <button type="button" onClick={setLook}>{mouseLook?'Взгляд: вкл.':'Взгляд: выкл.'}</button>
      <button type="button" onClick={()=>toggleDebugMode?.(!debugMode)}>{debugMode?'Обычный вид':'Сетка'}</button>
      <button type="button" disabled={busy||exporting||!hasModel} title="Сохранить локальный ZIP с сетками тела и одежды в текущей позе для диагностики." onClick={capture}>{exporting?'Сохранение…':'Снимок геометрии'}</button>
      {randomize&&<button type="button" disabled={busy} onClick={()=>{toggleDebugMode?.(false);lookAtManager?.setActive(false);manager?.pause();randomize();}}>Случайный образ</button>}
    </div>
    <div role="status" style={{textAlign:'center',color:error||loadError?'#ffb1a8':'#b8c5d5',padding:2}}>{error||loadError||maskInfo||(!hasModel?'Нет загруженного персонажа':`${playing?'Воспроизведение':'Пауза'} · ${speed}× · ${selected==='external'?'FBX':'встроенный тест движений'}`)}</div>
  </div>;
}
