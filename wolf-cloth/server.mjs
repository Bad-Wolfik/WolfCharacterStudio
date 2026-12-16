import http from 'node:http';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const origins = new Set(['http://localhost:5173','http://127.0.0.1:5173']);
const port = 5184;
const required = ['joint-pelvis','joint-spine-1','joint-spine-2','joint-spine-3','joint-neck', ...['l','r'].flatMap(s=>['shoulder','elbow','hand','upper-leg','knee','ankle'].map(k=>`joint-${s}-${k}`))];
async function locate(){
 const explicit=process.env.FASHIONCRAFT_CLI?.trim().replace(/^"|"$/g,'');
 const candidates=explicit?[path.resolve(explicit)]:[];
 for(const name of ['fashioncraft','FashionCraft','fashioncraft-0.2.8']){
  const d=path.join(root,'..',name);
  for(const sub of ['', 'FashionCraft', 'fashioncraft'])candidates.push(path.join(d,sub,'fashioncraft-cli.exe'));
 }
 for(const file of candidates){try{await fs.access(file);return file;}catch{}}
 throw Error('fashioncraft-cli.exe не найден. Запустите start-wolf-cloth.cmd и укажите полный путь к CLI из portable-версии.');
}
function validate(body){
 if(!body || typeof body.obj!=='string' || body.obj.length>4_500_000) throw Error('Некорректная геометрия');
 const lines=body.obj.trim().split('\n'); let vertices=0, faces=0;
 for(const line of lines){const a=line.trim().split(/\s+/);if(a[0]==='v' && a.length===4 && a.slice(1).every(v=>Number.isFinite(Number(v))&&Math.abs(Number(v))<10)){vertices++;}else if(a[0]==='f'&&a.length===4&&a.slice(1).every(v=>/^\d+$/.test(v)&&Number(v)>0&&Number(v)<=vertices)){faces++;}else throw Error('OBJ содержит недопустимую строку');}
 if(vertices<100||vertices>100000||faces<100||faces>200000)throw Error('Размер сетки вне допустимого диапазона');
 if(!body.landmarks||required.some(k=>!Array.isArray(body.landmarks[k])||body.landmarks[k].length!==3||!body.landmarks[k].every(v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<10)))throw Error('Не хватает координат Humanoid');
 const landmarks=Object.fromEntries(required.map(k=>[k,body.landmarks[k]]));
 const p=body.options??{}; const bounded=(k,min,max)=>{const v=p[k];if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)throw Error(`Некорректный параметр: ${k}`);return v;};
 const measurements_cm={length:bounded('length',30,85),ease:bounded('ease',4,35),sleeve:bounded('sleeve',10,40),cuff:bounded('cuff',20,60)};
 if(!['cotton','jersey','linen'].includes(p.fabric)||!/^#[0-9a-f]{6}$/i.test(p.color??''))throw Error('Некорректная ткань или цвет');
 const rgb=p.color.slice(1).match(/../g).map(s=>parseInt(s,16));
 return {obj:body.obj,landmarks,measurements_cm,fabric:p.fabric,rgb,quality:p.quality==='normal'?'normal':'fast'};
}
function connect(exe, dir){
 const child=spawn(exe,['mcp','--headless','--avatar',path.join(dir,'avatar.obj'),'--documents',dir,'--sim-seconds','4'],{cwd:path.dirname(exe),windowsHide:true,stdio:['pipe','pipe','pipe']});
 let seq=0, pending=new Map(), stderr='', fatal=null;
 child.stderr.on('data',d=>{stderr=(stderr+d).slice(-6000);});
 const fail=e=>{fatal=e;for(const p of pending.values())p.reject(e);pending.clear();};
 child.on('error',fail);child.stdin.on('error',fail);child.on('close',(c)=>fail(Error(`FashionCraft завершился (${c}). ${stderr}`)));
 createInterface({input:child.stdout}).on('line',line=>{let j;try{j=JSON.parse(line);}catch{return;}const p=pending.get(j.id);if(!p)return;pending.delete(j.id);if(j.error)p.reject(Error(j.error.message));else p.resolve(j.result);});
 const send=(method,params={},notification=false)=>{if(fatal)return Promise.reject(fatal);const id=++seq;const msg={jsonrpc:'2.0',method,params,...(notification?{}:{id})};if(notification){child.stdin.write(JSON.stringify(msg)+'\n');return Promise.resolve();}return new Promise((resolve,reject)=>{pending.set(id,{resolve,reject});child.stdin.write(JSON.stringify(msg)+'\n');});};
 const timer=setTimeout(()=>{fail(Error('Симуляция превысила лимит 10 минут. Попробуйте быстрый режим.'));child.kill();},600000);timer.unref();
 return {send,async tool(name,args){const r=await send('tools/call',{name,arguments:args});const text=r?.content?.filter(x=>x.type==='text').map(x=>x.text).join('\n')??'';if(r?.isError)throw Error(`${name}: ${text}`);try{return JSON.parse(text);}catch{return text;}},close(){clearTimeout(timer);child.stdin.end();child.kill();}};
}
async function generate(exe,input){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'wolf-cloth-'));let session;
 try{
  await fs.writeFile(path.join(dir,'avatar.obj'),input.obj);
  const arrangement=path.join(path.dirname(exe),'assets','makehuman','arrangement.json');
  await fs.copyFile(arrangement,path.join(dir,'avatar.arrangement.json')).catch(()=>{throw Error('Не найден assets/makehuman/arrangement.json рядом с FashionCraft. Нужна полная portable-папка.');});
  await fs.writeFile(path.join(dir,'avatar.measurements.json'),JSON.stringify({landmarks:input.landmarks}));
  session=connect(exe,dir);
  await session.send('initialize',{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'Wolf Garment',version:'0.6'}});
  await session.send('notifications/initialized',{},true);
  const measurements={...input.measurements_cm};
  const draftArgs={kind:'tshirt',mode:'replace',from_avatar:true,measurements_cm:measurements};
  let draft, adjustment=null;
  try { draft=await session.tool('draft_garment',draftArgs); }
  catch(e) {
   if(!/sleeve is too short for this armhole/i.test(e.message))throw e;
   // FashionCraft 0.2.8 presets::tshirt: cuff_bottom.x - underarm.x >= .02 m.
   // All reported values are in cm; leave a small margin for their 0.1 cm rounding.
   const read=k=>Number(e.message.match(new RegExp('\\b'+k+'\\s+([0-9.]+)'))?.[1]);
   const bust=read('bust'), shoulder=read('shoulder'), ease=read('ease'), cuff=read('cuff');
   if(![bust,shoulder,ease,cuff].every(Number.isFinite))throw Error('Рукав слишком короткий. Увеличьте его длину или уменьшите обхват края рукава. '+e.message);
   const norm=Math.hypot(.26,.20), along=.26/norm, across=.20/norm;
   const minimum=((bust+ease)/4-shoulder/2+2+across*cuff/2)/along;
   const next=Math.max(measurements.sleeve+1,Math.ceil(minimum+1));
   if(next>40)throw Error('Для этой выкройки требуется рукав не короче '+next+' см. Уменьшите прибавку к обхвату или обхват края рукава.');
   adjustment={requested:measurements.sleeve,actual:next}; measurements.sleeve=next;
   console.log(`Sleeve auto-adjusted: ${adjustment.requested} -> ${next} cm`);
   draft=await session.tool('draft_garment',draftArgs);
  }
  console.log('Pattern ready. Applying fabric and starting CPU simulation...');
  await session.tool('set_fabric',{preset:input.fabric});await session.tool('set_color',{rgb:input.rgb});
  await session.tool('simulation_settings',{quality:input.quality});
  const simulation=await session.tool('simulate',{seconds:4,until_settled:true});
  if(!simulation||typeof simulation!=='object'||simulation.problem||!(simulation.simulated_seconds>0)||!simulation.check)throw Error('Симуляция не завершилась корректно: '+JSON.stringify(simulation).slice(0,2000));
  await session.tool('export_garment',{format:'glb',name:'wolf-shirt'});
  const glb=await fs.readFile(path.join(dir,'wolf-shirt.glb'));
  if(glb.length<20||glb.toString('ascii',0,4)!=='glTF')throw Error('FashionCraft вернул некорректный GLB');
  return {glb:glb.toString('base64'),draft,simulation,adjustment};
 }finally{session?.close();await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200}).catch(e=>console.warn('Temp cleanup:',e.message));}
}
let busy=false;
const server=http.createServer(async(req,res)=>{
 const origin=req.headers.origin; if(origin&&origins.has(origin)){res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');}
 const reply=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
 if(origin&&!origins.has(origin))return reply(403,{error:'Origin not allowed'});
 if(req.method==='OPTIONS'){res.writeHead(204,{'Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'Content-Type,X-Wolf-Cloth'});return res.end();}
 if(req.url==='/health'&&req.method==='GET'){try{await locate();return reply(200,{ok:true,busy});}catch(e){return reply(503,{error:e.message});}}
 if(req.url!=='/generate' || req.method!=='POST')return reply(404,{error:'Not found'});
 if(!origins.has(origin)||req.headers['x-wolf-cloth']!=='1'||!req.headers['content-type']?.startsWith('application/json'))return reply(403,{error:'Request not allowed'});
 if(busy)return reply(409,{error:'Другая симуляция уже идёт'});busy=true;
 try{let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>5_000_000){reply(413,{error:'Слишком большой запрос'});return;}chunks.push(chunk);}const input=validate(JSON.parse(Buffer.concat(chunks).toString('utf8')));const exe=await locate();console.log('Generating T-shirt...');const result=await generate(exe,input);console.log('Simulation complete. Check:',result.simulation.check?.ok);return reply(200,result);}catch(e){console.error(e.message);return reply(500,{error:e.message});}finally{busy=false;}
});
server.requestTimeout=0;server.setTimeout(0);server.listen(port,'127.0.0.1',()=>console.log(`Wolf Cloth 0.6.1: http://127.0.0.1:${port}`));
