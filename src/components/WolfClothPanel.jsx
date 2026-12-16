import React,{useEffect,useRef,useState} from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { captureFittingAvatar } from '../library/wolfClothAvatar';
import { downloadBlob } from '../library/wolfShapeEditor';
import styles from './WolfClothPanel.module.css';
const api='http://127.0.0.1:5184';
const defaults={length:52,ease:12,sleeve:24,cuff:30,fabric:'jersey',color:'#9aacc8',quality:'fast'};
const fields=[['length','Длина от плеча, см',30,85],['ease','Прибавка к обхвату, см',4,35],['sleeve','Длина рукава, см',10,40],['cuff','Обхват края рукава, см',20,60]];
const decode=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0)).buffer;
function Preview({result,onError}){
 const host=useRef(null);
 useEffect(()=>{
  if(!result||!host.current)return;
  let renderer,controls,frame,observer,alive=true;
  const scene=new THREE.Scene();scene.background=new THREE.Color('#303743');
  const dispose=o=>o.traverse(n=>{if(n.isMesh){n.geometry?.dispose();for(const m of Array.isArray(n.material)?n.material:[n.material])m?.dispose();}});
  const release=()=>{alive=false;cancelAnimationFrame(frame);observer?.disconnect();controls?.dispose();dispose(scene);renderer?.dispose();renderer?.domElement.remove();};
  try{
   renderer=new THREE.WebGLRenderer({antialias:true});renderer.setPixelRatio(Math.min(window.devicePixelRatio,1.5));host.current.appendChild(renderer.domElement);
   const camera=new THREE.PerspectiveCamera(33,1,.01,50);camera.position.set(0,result.height*.68,result.height*2.15);
   controls=new OrbitControls(camera,renderer.domElement);controls.target.set(0,result.height*.55,0);controls.enableDamping=true;controls.update();
   scene.add(new THREE.HemisphereLight(0xffffff,0x697386,2));const light=new THREE.DirectionalLight(0xffffff,2.4);light.position.set(2,3,4);scene.add(light);
   const mannequin=new OBJLoader().parse(result.obj);mannequin.traverse(n=>{if(n.isMesh){n.material?.dispose();n.material=new THREE.MeshStandardMaterial({color:0xb8a99d,roughness:.85});}});scene.add(mannequin);
   new GLTFLoader().parse(result.bytes,'',g=>{if(alive)scene.add(g.scene);else dispose(g.scene);},e=>{if(alive)onError(String(e?.message||e));});
   const resize=()=>{if(!host.current)return;const w=host.current.clientWidth,h=host.current.clientHeight;if(!w||!h)return;renderer.setSize(w,h);camera.aspect=w/h;camera.updateProjectionMatrix();};observer=new ResizeObserver(resize);observer.observe(host.current);resize();
   const tick=()=>{if(!alive)return;controls.update();renderer.render(scene,camera);frame=requestAnimationFrame(tick);};tick();
  }catch(e){onError(e.message);release();}
  return release;
 },[result]);
 return <div ref={host} className={styles.preview}/>;
}
export default function WolfClothPanel({manager}){
 const [options,setOptions]=useState(defaults),[status,setStatus]=useState(''),[busy,setBusy]=useState(false),[result,setResult]=useState(null),[error,setError]=useState('');
 const running=useRef(false); const alive=useRef(true);useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 const change=(k,v)=>setOptions(p=>({...p,[k]:v}));
 const check=async()=>{setError('');try{const r=await fetch(api+'/health');const j=await r.json();if(!r.ok)throw Error(j.error);setStatus(j.busy?'Движок занят':'FashionCraft CLI подключён');}catch(e){setError(e.message==='Failed to fetch'?'Запустите start-wolf-cloth.cmd.':e.message);}};
 const generate=async()=>{
  if(running.current)return;running.current=true;setBusy(true);setError('');setStatus('Снимаем размеры текущей фигуры…');
  try{
   const id=manager?.getCurrentTraitID('Body');if(!['wolf_female','wolf_male'].includes(id))throw Error('Выберите исходную модель Wolf.');
   const avatar=captureFittingAvatar(manager.getCurrentTraitVRM('Body'));
   setStatus('FashionCraft: выкройка, швы и CPU-симуляция. Не закрывайте сервер.');
   const r=await fetch(api+'/generate',{method:'POST',headers:{'Content-Type':'application/json','X-Wolf-Cloth':'1'},body:JSON.stringify({obj:avatar.obj,landmarks:avatar.landmarks,options})});
   const j=await r.json();if(!r.ok)throw Error(j.error||`HTTP ${r.status}`);
   if(!alive.current)return;
   const applied={...options,...(j.adjustment?{sleeve:j.adjustment.actual}:{})};
   if(j.adjustment)setOptions(applied);
   setResult({...avatar,bytes:decode(j.glb),simulation:j.simulation,draft:j.draft,options:applied,adjustment:j.adjustment});
   setStatus((j.adjustment?`Рукав автоматически увеличен: ${j.adjustment.requested} → ${j.adjustment.actual} см. `:'')+(j.simulation.check?.ok?'Движок не обнаружил проблем посадки. Проверьте визуально.':'Черновая посадка: движок обнаружил проблемы. Проверьте визуально.'));
  }catch(e){if(alive.current){setStatus('');setError(e.message==='Failed to fetch'?'Нет соединения с локальным мостом. Запустите start-wolf-cloth.cmd.':e.message);}}
  finally{running.current=false;if(alive.current)setBusy(false);}
 };
 return <section className={styles.screen} aria-label="Примерочная Wolf">
  <div className={styles.view}>{result?<Preview result={result} onError={e=>setError('Предпросмотр: '+e)}/>:<div className={styles.empty}><strong>Автоматическая примерочная</strong><p>Создайте футболку по текущей фигуре персонажа.</p></div>}<div className={styles.viewNote}>Отдельный манекен в A-позе · вращение мышью · результат последней симуляции</div></div>
  <aside className={styles.panel}><header><small>WOLF / CLOTH 0.6.1</small><h2>Генератор одежды</h2><p>Футболка · FashionCraft CPU</p></header>
   <div className={styles.content}>
    <button onClick={check} disabled={busy}>Проверить подключение</button>
    {fields.map(([k,label,min,max])=><label key={k} className={styles.field}><span>{label}<b>{options[k]}</b></span><input type="range" min={min} max={max} value={options[k]} disabled={busy} onChange={e=>change(k,+e.target.value)}/></label>)}
    <label className={styles.field}>Ткань<select value={options.fabric} disabled={busy} onChange={e=>change('fabric',e.target.value)}><option value="jersey">Трикотаж</option><option value="cotton">Хлопок</option><option value="linen">Лён</option></select></label>
    <label className={styles.inline}>Цвет<input type="color" value={options.color} disabled={busy} onChange={e=>change('color',e.target.value)}/></label>
    <label className={styles.field}>Качество<select value={options.quality} disabled={busy} onChange={e=>change('quality',e.target.value)}><option value="fast">Быстрое</option><option value="normal">Детальное</option></select></label>
    {status&&<p role="status" className={styles.status}>{status}</p>}
    {result&&<details><summary>Отчёт симуляции</summary><pre>{JSON.stringify({draft:result.draft,check:result.simulation.check,simulated_seconds:result.simulation.simulated_seconds},null,2)}</pre></details>}
   </div><footer>{error&&<p role="alert" className={styles.error} style={{margin:0,maxHeight:120,overflowY:"auto"}}>{error}</p>}<button className={styles.primary} disabled={busy} onClick={generate}>{busy?'Симуляция…':'Создать / переподогнать'}</button><button disabled={busy||!result} onClick={()=>downloadBlob(new Blob([result.bytes],{type:'model/gltf-binary'}),'Wolf_Tshirt.glb')}>Скачать одежду GLB</button><small>Автоматические замеры при каждой генерации. После изменения фигуры запустите примерку заново. Пока без весов скелета и экспорта одетого VRM.</small></footer>
  </aside>
 </section>;
}
