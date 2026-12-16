import React, { useEffect, useRef, useState } from 'react';
import { loadShapeData, attachShapeEditor, applyShapeEditor, defaultColors, colorLabels, sanitizePreset, downloadBlob, exportWolfBase, setEyePreview } from '../library/wolfShapeEditor';
import styles from './WolfShapePanel.module.css';
import { syncWolfWardrobe, releaseWolfBodyMask } from '../library/wolfWardrobe';
import { captureWolfOutfit, restoreWolfOutfit } from '../library/wolfOutfitPreset';

const bodyGroups = {'Телосложение':['build','muscle'], 'Корпус':['chest','waist','pelvis'], 'Шея':['neck_width'], 'Руки и кисти':['upper_arm','forearm','hands','finger_width'], 'Ноги и стопы':['thigh','calf','feet']};
const faceGroups = {'Голова и контур':['head_w','head_h','outline','cheekbone','cheek','jaw','chin','chin_h'], 'Глаза и брови':['eyes','spacing','eye_z','tilt','brow'], 'Нос':['nose','bridge','nose_z','nose_w'], 'Рот':['mouth','lip'], 'Уши':['ear','ear_z']};
const presets = {
 body: [['Стандарт',{}],['Стройный',{build:-.55,waist:-.25,upper_arm:-.2,thigh:-.15}],['Спортивный',{build:.12,muscle:.45,chest:.18,upper_arm:.25,calf:.2}],['Плотный',{build:.5,waist:.3,pelvis:.15,thigh:.15}],['Узкий силуэт',{build:-.25,chest:-.22,pelvis:-.25,waist:-.15}]],
 face: [['Стандарт',{}],['Мягкие черты',{outline:.25,cheek:.3,jaw:-.15,chin:-.15}],['Угловатые черты',{cheekbone:.35,jaw:.3,cheek:-.2,chin_h:.18}],['Крупные глаза',{eyes:.45,spacing:.1,brow:.15}],['Узкое лицо',{head_w:-.25,outline:-.2,jaw:-.25}]]
};
const blank=()=>({values:{},colors:{...defaultColors}});
const MAX_HISTORY=80;
export default function WolfShapePanel({ manager, moveCamera, visible=true }) {
 const [session,setSession]=useState(null), [edit,setEdit]=useState(blank);
 const [tab,setTab]=useState('body'), [status,setStatus]=useState('Ожидание модели…'), [busy,setBusy]=useState(false), [eyeFix,setEyeFix]=useState(true);
 const [,bump]=useState(0);
 const current=useRef(null), fileInput=useRef(null), latest=useRef(edit), history=useRef({past:[],future:[],last:null}), liveSession=useRef(null);
 const {values,colors}=edit;
 function put(next){latest.current=next;setEdit(next);}
 function change(next,key=null){
   const old=latest.current;if(JSON.stringify(old)===JSON.stringify(next))return;
   const h=history.current, now=Date.now();
   if(!key||h.last?.key!==key||now-h.last.time>450){h.past.push(old);if(h.past.length>MAX_HISTORY)h.past.shift();}
   h.last=key?{key,time:now}:null;h.future=[];put(next);bump(x=>x+1);
 }
 function step(back){const h=history.current, from=back?h.past:h.future,to=back?h.future:h.past;if(!from.length)return;to.push(latest.current);put(from.pop());h.last=null;bump(x=>x+1);}
 function updateValue(key,v){const old=latest.current;change({...old,values:{...old.values,[key]:v}},key);}
 function updateColor(key,v){const old=latest.current;change({...old,colors:{...old.colors,[key]:v}},key);}
 useEffect(()=>{
  let alive=true,ticket=0;
  function check(){
   const vrm=manager?.getCurrentTraitVRM('Body'),id=manager?.getCurrentTraitID('Body');
   if(vrm===current.current){if(liveSession.current)syncWolfWardrobe(manager,liveSession.current);return;}
   releaseWolfBodyMask(manager);current.current=vrm;const token=++ticket;liveSession.current=null;setSession(null);put(blank());history.current={past:[],future:[],last:null};bump(x=>x+1);
   const sex=id==='wolf_female'?'female':id==='wolf_male'?'male':null;
   if(!vrm||!sex){setStatus(vrm?'Выберите базовую модель Wolf.':'Ожидание модели…');return;}
   setStatus('Загрузка параметров…');
   loadShapeData(sex).then(data=>{if(!alive||token!==ticket)return;const next=attachShapeEditor(vrm,data);liveSession.current=next;put({values:{...next.values},colors:{...next.colors}});setSession(next);setStatus('');}).catch(e=>{if(alive&&token===ticket)setStatus(e.message);});
  }
  check();const timer=setInterval(check,200);return()=>{alive=false;clearInterval(timer);releaseWolfBodyMask(manager);current.current=null;liveSession.current=null;};
 },[manager]);
 useEffect(()=>{if(!session||current.current!==session.vrm)return;try{applyShapeEditor(session,values,colors);syncWolfWardrobe(manager,session);}catch(e){setStatus(e.message);}},[session,values,colors]);
 useEffect(()=>{if(session)setEyePreview(session,eyeFix);},[session,eyeFix]);
 const preset=(p)=>{const old=latest.current;const vals={...old.values};for(const key of Object.keys(session.data.meta[tab]))delete vals[key];change({...old,values:{...vals,...p}});};
 const save=()=>{if(!session||busy)return;try{const outfit=captureWolfOutfit(manager);downloadBlob(new Blob([JSON.stringify({version:2,sex:session.data.sex,...latest.current,outfit},null,2)],{type:'application/json'}),`Wolf_${session.data.sex}_outfit.json`);setStatus('Образ сохранён.');}catch(e){setStatus(e.message);}};
 const load=async e=>{const file=e.target.files?.[0];e.target.value='';const s=liveSession.current;if(!file||!s||busy)return;setBusy(true);try{const raw=JSON.parse(await file.text());if(raw.sex!==s.data.sex)throw Error('Выберите базовую модель того же пола, что и пресет.');if(![1,2].includes(raw.version))throw Error('Неизвестная версия пресета.');const p=sanitizePreset({...raw,version:1},s.data);if(s!==liveSession.current)return;if(raw.version===2){setStatus('Восстановление гардероба…');await restoreWolfOutfit(manager,raw.outfit,s.vrm);}if(s!==liveSession.current)return;change(p);setStatus('Пресет загружен.');}catch(err){setStatus(err.message+' Если загрузка прервалась, проверьте гардероб.');}finally{setBusy(false);}};
 const exportBase=async()=>{if(!session||busy)return;setBusy(true);try{const e=latest.current;await exportWolfBase(session,e.values,e.colors);setStatus('Основа VRM сохранена. Одежда не включена.');}catch(e){setStatus(e.message);}finally{setBusy(false);}};
 const frame=t=>moveCamera?.({targetY:t==='face'?1.62:.85,distance:t==='face'?1.05:4.15,azimuth:0});
 useEffect(()=>{if(session&&visible)frame(tab==='face'?'face':'body');},[session]);
 const switchTab=t=>{setTab(t);if(t!=='colors')frame(t);};
 const field=key=><div className={styles.field} key={key}><label htmlFor={`wolf-${key}`}>{session.data.meta[tab][key]}<span>{Number(values[key]||0).toFixed(2)}</span></label><div className={styles.range}><input id={`wolf-${key}`} type="range" min="-1" max="1" step="0.01" value={values[key]||0} onChange={e=>updateValue(key,Number(e.target.value))}/><button type="button" title="Сбросить параметр" onClick={()=>updateValue(key,0)}>↺</button></div></div>;
 return <aside className={styles.panel} hidden={!visible}>
  <header className={styles.header}><div><small>WOLF / STUDIO 1.1a</small><strong>Редактор внешности</strong></div><div className={styles.history}><button type="button" title="Отменить" disabled={!history.current.past.length} onClick={()=>step(true)}>↶</button><button type="button" title="Повторить" disabled={!history.current.future.length} onClick={()=>step(false)}>↷</button></div></header>
  <nav className={styles.tabs}>{[['body','Тело'],['face','Лицо'],['colors','Цвет']].map(([key,title])=><button type="button" key={key} className={tab===key?styles.active:''} onClick={()=>switchTab(key)}>{title}</button>)}</nav>
  <div className={styles.content}>
   {status&&<p className={styles.status} role="status">{status}</p>}
   {session&&tab!=='colors'&&<><div className={styles.sectionLabel}>Готовые формы <button type="button" onClick={()=>frame(tab)}>Камера</button></div><div className={styles.presets}>{presets[tab].map(([name,p])=><button type="button" key={name} onClick={()=>preset(p)}>{name}</button>)}</div>{Object.entries(tab==='body'?bodyGroups:faceGroups).map(([group,keys],i)=><details key={`${tab}-${group}`} open={i===0?true:undefined} className={styles.group}><summary>{group}</summary>{keys.filter(k=>session.data.meta[tab][k]).map(field)}</details>)}</>}
   {session&&tab==='colors'&&<><p className={styles.hint}>Оттенок умножается на исходную текстуру. Белый — исходный цвет.</p>{Object.entries(colorLabels).map(([key,label])=>{const available=[...session.materials.values()].some(m=>m.role===key);return <div className={styles.color} key={key}><label htmlFor={`wolf-color-${key}`}>{label}{!available?' (нет материала)':''}</label><input id={`wolf-color-${key}`} type="color" disabled={!available} value={colors[key]} onChange={e=>updateColor(key,e.target.value)}/><button type="button" disabled={!available} onClick={()=>updateColor(key,'#ffffff')}>↺</button></div>;})}<label className={styles.eyeCheck}><input type="checkbox" checked={eyeFix} onChange={e=>setEyeFix(e.target.checked)}/> Коррекция слоёв глаз (предпросмотр)</label></>}
  </div>
  <footer className={styles.footer}><div className={styles.actions}><button type="button" disabled={!session} onClick={()=>change(blank())}>Сбросить всё</button><button type="button" disabled={!session||busy} onClick={save}>Сохранить образ</button><button type="button" disabled={!session||busy} onClick={()=>fileInput.current.click()}>Загрузить</button></div><input ref={fileInput} hidden type="file" accept=".json,application/json" onChange={load}/><button className={styles.primary} type="button" disabled={!session||busy} onClick={exportBase}>{busy?'Экспорт…':'Экспорт основы VRM'}</button><small>JSON хранит внешность и гардероб из каталога. Экспорт основы VRM пока без одежды.</small></footer>
 </aside>;
}
