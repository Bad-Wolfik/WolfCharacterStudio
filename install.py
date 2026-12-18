from pathlib import Path
import hashlib,sys,os
root=Path(__file__).resolve().parent
warp=root/'wolf-warp'
if not warp.is_dir() and (root.parent/'wolf-warp').is_dir():warp=root.parent/'wolf-warp'
source=root/'payload'
dst=warp/'pose_fit.py'
mod=warp/'wolf_strain.py'
bak=warp/'pose_fit.py.before-wolf21'
def canonical(b):return b.replace(b'\r\n',b'\n')
def original(b):return hashlib.sha256(canonical(b)).hexdigest()=='ddac72e45e34177c721e72a29127e8ad0a49b437cedc05d53c25eed2c3e15a63'
def save(p,b):
    with p.open('xb') as f:f.write(b)
def swap(b):
    tmp=warp/'pose_fit.py.wolf21.tmp'
    save(tmp,b)
    os.replace(tmp,dst)
def require(cond,msg):
    if not cond:raise SystemExit(msg)
require(dst.is_file(),'Place this folder inside Wolf Character Studio.')
before=dst.read_bytes()
new=(source/dst.name).read_bytes()
component=(source/mod.name).read_bytes()
if '--undo' in sys.argv:
    require(bak.is_file() and original(bak.read_bytes()) and before==new,'Backup absent or file changed. No overwrite.')
    swap(bak.read_bytes())
    if mod.exists() and mod.read_bytes()==component:mod.unlink()
    print('Restored. Restart Wolf Warp.')
else:
    require(original(before),'Unexpected pose_fit.py version. No overwrite.')
    require('def topology_candidate(' in (warp/'dt_core/geodesic_zones.py').read_text(encoding='utf-8'),'Requires 2.0a1 topology_candidate.')
    require(not mod.exists(),'wolf_strain.py exists. No overwrite.')
    compile(new,str(dst),'exec')
    compile(component,str(mod),'exec')
    if bak.exists():require(bak.read_bytes()==before,'Different backup already exists.')
    else:save(bak,before)
    save(mod,component)
    try:swap(new)
    except Exception:
        mod.unlink()
        raise
    print('Wolf 2.1 installed. Restart Wolf Warp and refit the garment.')
