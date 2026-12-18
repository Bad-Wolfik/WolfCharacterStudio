"""Optional direct geometry regression on installed Wolf assets (not WebGL).
Example: wolf-warp/.venv/Scripts/python.exe wolf-warp/tests/test_real_vrm.py --sex female --item denim --pose
"""
import argparse,json,struct,sys,time
from pathlib import Path
import numpy as np
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'wolf-warp'))
from fit import correct
from skin_transfer import calculate
from triangle_check import self_crossings

def load(p,body=False):
    b=p.read_bytes();n=struct.unpack_from('<I',b,12)[0];doc=json.loads(b[20:20+n]);data=b[28+n:]
    def arr(i):
        a=doc['accessors'][i];v=doc['bufferViews'][a['bufferView']];dt=np.dtype({5126:'<f4',5125:'<u4',5123:'<u2',5121:'u1'}[a['componentType']]);k={'SCALAR':1,'VEC3':3,'VEC4':4,'MAT4':16}[a['type']]
        return np.ndarray((a['count'],k),dt,buffer=data,offset=v.get('byteOffset',0)+a.get('byteOffset',0),strides=(v.get('byteStride',k*dt.itemsize),dt.itemsize)).copy()
    for i,mesh in enumerate(doc['meshes']):
        for p in mesh['primitives']:
            a=p['attributes'];v=arr(a['POSITION'])
            if body and len(v)!=6578:continue
            skin=next(node['skin'] for node in doc['nodes'] if node.get('mesh')==i and 'skin' in node)
            return v.astype(float),arr(p['indices']).reshape(-1,3).astype(int),arr(a['JOINTS_0']),arr(a['WEIGHTS_0']),doc,arr,skin
    raise ValueError('Mesh not found')

def run(sex,item,pose):
    root=ROOT/'public/wolf-assets'/sex;group='Waist' if item=='denim' else 'Chest';iid='wolf_lib_'+item
    b,bf,bj,bw,bd,ba,bskin=load(root/'base.vrm',True);g,gf,gj,gw,gd,ga,gskin=load(root/'library'/f'{item}.vrm')
    started=time.perf_counter();out,fr,_=correct(b.ravel(),bf.ravel(),g.ravel(),gf.ravel(),prefit=group=='Chest',group=group,item_id=iid)
    assert fr['self_after'] is not None and fr['self_before'] is not None and fr['self_after']<=fr['self_before'],fr
    result={'fit':fr,'fit_seconds':time.perf_counter()-started}
    if pose:
        skin=gd['skins'][gskin];ns=skin['joints'];names=[gd['nodes'][n]['name'] for n in ns];bn=[bd['nodes'][n]['name'] for n in bd['skins'][bskin]['joints']];bj=np.array([names.index(n) for n in bn])[bj];parents={c:i for i,n in enumerate(gd['nodes']) for c in n.get('children',[])};ps=[]
        for n in ns:
            p=parents.get(n)
            while p is not None and p not in ns:p=parents.get(p)
            ps.append(ns.index(p) if p is not None else -1)
        rest=np.linalg.inv(ga(skin['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1)).transpose(0,2,1).reshape(-1,16)
        pack=lambda p,f,j,w:dict(positions=p.ravel().tolist(),faces=f.ravel().tolist(),joints=j.ravel().tolist(),weights=w.ravel().tolist())
        started=time.perf_counter();res=calculate(dict(source=pack(b,bf,bj,bw),target=pack(out,gf,gj,gw),bones=len(ns),group=group,itemId=iid,skirt=False,rig=dict(names=names,parents=ps,rest=rest.tolist()),poseFit=True,correctives=True));result['samples']=len((res.get('correctives') or {}).get('samples',[]));result['pose']=res['report'];result['pose_seconds']=time.perf_counter()-started
        if res['report']['pose']['accepted']:
            assert res['positions'] is not None
            final=np.array(res['positions']).reshape(-1,3)
            assert self_crossings(final,gf,reference=g)<=fr['self_before']
        else:assert res['positions'] is None
    return result
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--sex',choices=['female','male'],default='female');p.add_argument('--item',default='denim');p.add_argument('--pose',action='store_true');p.add_argument('--out',type=Path,default=Path('wolf-11a-real-test.json'));a=p.parse_args();r=run(a.sex,a.item,a.pose);a.out.write_text(json.dumps(r,indent=2,ensure_ascii=False,allow_nan=False),encoding='utf-8');print('Geometry gate regression PASS; visual quality NOT certified.',a.out)
