from pathlib import Path
import sys,os
root=Path(__file__).resolve().parent
src=next((x/'src' for x in [root,root.parent,root.parent.parent] if (x/'src/components/WolfAnimationPanel.jsx').is_file()),None)
if not src:raise SystemExit('Extract inside Wolf Character Studio.')
panel=src/'components/WolfAnimationPanel.jsx'
module=src/'library/wolfSleeveMask.js'
backup=panel.with_suffix('.jsx.before22')
def patch(content):
    text=content.decode('utf-8-sig')
    a='  const inputRef=useRef(null);'
    b='      {randomize&&<button'
    if any(text.count(s)!=1 for s in (a,b)) or 'previewSleeves' in text or 'characterManager' not in text:raise SystemExit('Unknown animation panel version. No changes.')
    hook="""
  const [sleeves,setSleeves]=useState(false);
  React.useLayoutEffect(()=>{
    if(!sleeves)return;
    const mask=previewSleeves(characterManager);
    if(!mask){setSleeves(false);setError('Маска доступна для библиотечной кофты knit_mh.');return;}
    const timer=setInterval(()=>{if(!mask.active())setSleeves(false);},100);
    return ()=>{clearInterval(timer);mask.restore();};
  },[sleeves,characterManager]);
"""
    button="""      <button type="button" disabled={busy} aria-pressed={sleeves} title="Только предпросмотр кофты knit_mh. Скрывает часть тела под тканью." onClick={()=>{setError('');setSleeves(v=>!v);}}>{sleeves?'Маска рукавов: вкл.':'Маска рукавов: выкл.'}</button>
"""
    return ("import {previewSleeves} from '../library/wolfSleeveMask';\n"+text.replace(a,a+hook).replace(b,button+b)).encode()
def save(p,data):
    with p.open('xb') as f:f.write(data)
def swap(data):
    tmp=panel.with_suffix('.wolf22tmp')
    save(tmp,data)
    os.replace(tmp,panel)
payload=(root/'wolfSleeveMask.js').read_bytes()
if '--undo' in sys.argv:
    if not backup.exists() or panel.read_bytes()!=patch(backup.read_bytes()):raise SystemExit('No matching backup or panel changed.')
    swap(backup.read_bytes())
    if module.exists() and module.read_bytes()==payload:module.unlink()
    print('2.2 removed. 2.1 unchanged.')
else:
    old=panel.read_bytes()
    new=patch(old)
    if module.exists() or (backup.exists() and backup.read_bytes()!=old):raise SystemExit('Existing module or conflicting backup. No changes.')
    if not backup.exists():save(backup,old)
    save(module,payload)
    try:swap(new)
    except Exception:
        module.unlink()
        raise
    print('Wolf 2.2 preview installed. Reload editor.')
