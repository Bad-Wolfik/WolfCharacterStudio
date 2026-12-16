"""Independent Wolf Studio OBJ-to-VRM catalog adapter. No HairMesh imports."""
import argparse,json,struct,pathlib,re,os,math
import numpy as np
from scipy.spatial import cKDTree
ROOT=pathlib.Path(__file__).resolve().parents[1]

def glb(path):
 b=path.read_bytes(); magic,version,total=struct.unpack_from('<4sII',b);assert magic==b'glTF' and version==2 and total==len(b),'Invalid GLB'
 n=struct.unpack_from('<I',b,12)[0];j=json.loads(b[20:20+n]);data=b[28+n:]
 def acc(i):
  a=j['accessors'][i];v=j['bufferViews'][a['bufferView']];dt=np.dtype({5126:'<f4',5125:'<u4',5123:'<u2',5121:'u1'}[a['componentType']]);k={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4,'MAT4':16}[a['type']]
  return np.ndarray((a['count'],k),dtype=dt,buffer=data,offset=v.get('byteOffset',0)+a.get('byteOffset',0),strides=(v.get('byteStride',k*dt.itemsize),dt.itemsize)).copy()
 return j,acc

def atomic(path,data):
 p=path.with_name(path.name+'.tmp');p.write_bytes(data);os.replace(p,path)

def read_obj(path):
 v=[];f=[]
 for l in path.read_text(encoding='utf-8-sig').splitlines():
  a=l.split()
  if not a:continue
  if a[0]=='v':v.append([float(x) for x in a[1:4]])
  elif a[0]=='f':
   face=[int(x.split('/')[0]) for x in a[1:]];face=[x-1 if x>0 else len(v)+x for x in face];f.extend([face[0],face[i],face[i+1]] for i in range(1,len(face)-1))
 v=np.asarray(v,'<f4');f=np.asarray(f,'<i8')
 if v.ndim!=2 or v.shape[1]!=3 or f.ndim!=2 or f.shape[1]!=3 or not 100<=len(v)<=40000 or not 50<=len(f)<=100000 or not np.isfinite(v).all() or f.min()<0 or f.max()>=len(v):raise ValueError('Invalid OBJ geometry')
 return v,f.astype('<u4')

def pack(sex,obj,ident,label,color='#765045',root=ROOT):
 if sex not in ('female','male') or not re.fullmatch(r'hm_[a-z0-9_]{1,40}',ident) or not re.fullmatch(r'#[0-9a-fA-F]{6}',color):raise ValueError('Invalid sex, asset ID or color')
 folder=root/'public'/'wolf-assets'/sex;lib=folder/'library';manifest=json.loads((folder/'manifest.json').read_text(encoding='utf-8'));group=next(g for g in manifest['traits'] if g['trait']=='Head')
 if any(x['id']=='wolf_lib_'+ident for x in group['collection']) or (lib/(ident+'.vrm')).exists():raise ValueError('ID already exists; choose a different ID')
 bj,ba=glb(folder/'base.vrm');bp=next(p for m in bj['meshes'] for p in m['primitives'] if ba(p['attributes']['POSITION']).shape==(6578,3));body=ba(bp['attributes']['POSITION']);v,f=read_obj(obj);top=float(body[:,1].max())
 if np.max(np.abs(v[:,0]))>.45 or v[:,1].max()<top-.08 or v[:,1].max()>top+.20 or v[:,1].min()<top-.85 or np.max(np.abs(v[:,2]))>.40:raise ValueError('Hair OBJ is not in the Wolf reference head coordinates (Y up, meters, front +Z)')
 fn=np.cross(v[f[:,1]]-v[f[:,0]],v[f[:,2]]-v[f[:,0]]);center=np.array([0,top-.121,-.02]);flip=(fn*(v[f].mean(1)-center)).sum(1)<0;f[flip]=f[flip][:,[0,2,1]];fn[flip]*=-1;n=np.zeros_like(v)
 for k in range(3):np.add.at(n,f[:,k],fn)
 lengths=np.linalg.norm(n,axis=1);good=lengths>1e-10;n[good]/=lengths[good,None];n[~good]=[0,1,0]
 doc,acc=glb(lib/'short.vrm');skin=doc['skins'][0];ibm=acc(skin['inverseBindMatrices']);headindex=skin['joints'].index(doc['extensions']['VRMC_vrm']['humanoid']['humanBones']['head']['node']);js=np.zeros((len(v),4),'<u2');js[:,0]=headindex;w=np.zeros((len(v),4),'<f4');w[:,0]=1
 node=next(x for x in doc['nodes'] if x.get('mesh')==0);node['name']='WolfLibrary_'+ident;doc['meshes']=[{'name':'WolfLibrary_'+ident,'primitives':[{'attributes':{},'material':0,'mode':4}]}]
 rgb=[int(color[i:i+2],16)/255 for i in (1,3,5)];linear=[x/12.92 if x<=.04045 else ((x+.055)/1.055)**2.4 for x in rgb]
 doc['materials']=[{'name':'WolfHair','doubleSided':True,'pbrMetallicRoughness':{'baseColorFactor':linear+[1],'roughnessFactor':.75,'metallicFactor':0}}];doc['bufferViews']=[];doc['accessors']=[];buf=bytearray()
 for key in ['images','textures','samplers']:doc.pop(key,None)
 def accessor(a,typ,component,target=None,bounds=False):
  while len(buf)%4:buf.append(0)
  start=len(buf);buf.extend(np.ascontiguousarray(a).tobytes());bv={'buffer':0,'byteOffset':start,'byteLength':len(buf)-start}
  if target:bv['target']=target
  doc['bufferViews'].append(bv);o={'bufferView':len(doc['bufferViews'])-1,'componentType':component,'count':len(a),'type':typ}
  if bounds:o.update(min=a.min(0).tolist(),max=a.max(0).tolist())
  doc['accessors'].append(o);return len(doc['accessors'])-1
 prim=doc['meshes'][0]['primitives'][0];uv=np.zeros((len(v),2),'<f4');uv[:,0]=np.arctan2(v[:,0],v[:,2]+.02)/(2*np.pi)+.5;uv[:,1]=(v[:,1]-v[:,1].min())/max(np.ptp(v[:,1]),.01)
 prim['attributes']={'POSITION':accessor(v,'VEC3',5126,34962,True),'NORMAL':accessor(n,'VEC3',5126,34962),'TEXCOORD_0':accessor(uv,'VEC2',5126,34962),'JOINTS_0':accessor(js,'VEC4',5123,34962),'WEIGHTS_0':accessor(w,'VEC4',5126,34962)};prim['indices']=accessor(f.ravel(),'SCALAR',5125,34963);skin['inverseBindMatrices']=accessor(ibm,'MAT4',5126)
 meta=doc['extensions']['VRMC_vrm']['meta'];meta['name']=label;meta['authors']=['Wolf Studio'];meta['otherLicenseUrl']='https://vroid.com/en/studio/terms'
 while len(buf)%4:buf.append(0)
 doc['buffers']=[{'byteLength':len(buf)}];s=json.dumps(doc,separators=(',',':'),ensure_ascii=False).encode();s+=b' '*(-len(s)%4);binary=struct.pack('<4sII',b'glTF',2,28+len(s)+len(buf))+struct.pack('<I4s',len(s),b'JSON')+s+struct.pack('<I4s',len(buf),b'BIN\0')+buf
 dist,idx=cKDTree(body).query(v,k=3);ww=1/np.maximum(dist,.004)**2;ww/=ww.sum(1,keepdims=True)
 # Lightweight geometry thumbnail; no new dependencies. Downsample only for SVG illustration.
 xy=v[:,:2];lo=xy.min(0);hi=xy.max(0);scale=220/max(hi-lo);xy=(xy-(hi+lo)/2)*scale+128;xy[:,1]=256-xy[:,1];order=np.argsort(v[f,2].mean(1));shade=.6+.4*np.abs(fn[:,2]/np.maximum(np.linalg.norm(fn,axis=1),1e-9));polys=[]
 for i in order:
  points=' '.join(f'{x:.1f},{y:.1f}' for x,y in xy[f[i]]);c='#'+''.join(f'{round(x*255*shade[i]):02x}' for x in rgb);polys.append(f'<polygon points="{points}" fill="{c}" stroke="{c}" stroke-width="0.3"/>')
 svg='<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><rect width="256" height="256" fill="#37404c"/>'+''.join(polys)+'</svg>'
 atomic(lib/(ident+'.vrm'),binary);atomic(lib/(ident+'.json'),json.dumps({'count':len(v),'indices':idx.ravel().tolist(),'weights':ww.round(6).ravel().tolist()},separators=(',',':')).encode());atomic(lib/(ident+'.svg'),svg.encode())
 group['collection'].append({'id':'wolf_lib_'+ident,'name':label,'directory':f'library/{ident}.vrm','thumbnail':f'library/{ident}.svg'})
 backup=folder/'manifest.before-hair.json';
 if not backup.exists():atomic(backup,(folder/'manifest.json').read_bytes())
 atomic(folder/'manifest.json',json.dumps(manifest,ensure_ascii=False,indent=2).encode());print('Registered',ident,sex,len(v),len(f));return ident
if __name__=='__main__':
 a=argparse.ArgumentParser();a.add_argument('sex',choices=['female','male']);a.add_argument('obj',type=pathlib.Path);a.add_argument('id');a.add_argument('label');a.add_argument('--color',default='#765045');x=a.parse_args();pack(x.sex,x.obj,x.id,x.label,x.color)
