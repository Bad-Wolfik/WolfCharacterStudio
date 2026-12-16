"""Wolf Studio adapter for WeightXfer (MIT). Only changes skin indices/weights."""
import numpy as np
import scipy.sparse as sp
from weightxfer import transfer
import importlib


def arrays(raw):
    p=np.asarray(raw['positions'],dtype=np.float64).reshape(-1,3)
    f0=np.asarray(raw['faces']); f=f0.astype(np.int64).reshape(-1,3)
    if not 3<=len(p)<=40000 or not 1<=len(f)<=100000 or not np.isfinite(p).all() or np.max(np.abs(p))>10 or not np.array_equal(f0.ravel(),f.ravel()) or f.min()<0 or f.max()>=len(p):
        raise ValueError('Некорректная геометрия для переноса весов')
    return p,f

def graph_laplacian(v, f, kind='mesh', **kwargs):
    # Separate fallback, not the upstream intrinsic Delaunay Laplacian.
    # Uniform graph, mass identity; preserves disconnected components.
    from weightxfer.geometry import adjacency
    A=adjacency(f,len(v)); L=sp.diags(np.asarray(A.sum(1)).ravel())-A
    return L.tocsr(),sp.eye(len(v),format='csr')

def calculate(raw):
    s,sf=arrays(raw['source']); d,df=arrays(raw['target'])
    count=raw['bones'];
    if type(count) is not int or not 1<=count<=128: raise ValueError('Некорректный список костей')
    def dense(data,n):
        j0=np.asarray(data['joints']); j=j0.astype(np.int64).reshape(-1,4); w=np.asarray(data['weights'],float).reshape(-1,4)
        if len(j)!=n or len(w)!=n or not np.array_equal(j0.ravel(),j.ravel()) or j.min()<0 or j.max()>=count or not np.isfinite(w).all() or np.any(w<0) or not np.allclose(w.sum(1),1,atol=.02): raise ValueError('Некорректные веса костей')
        result=np.zeros((n,count)); np.add.at(result,(np.arange(n)[:,None],j),w);return result/result.sum(1,keepdims=True)
    sw=dense(raw['source'],len(s)); old=dense(raw['target'],len(d))
    mod=importlib.import_module('weightxfer.transfer'); orig=mod.laplacian
    try:
        import robust_laplacian
        backend='robust-laplacian'
    except ImportError:
        backend='graph-fallback';mod.laplacian=graph_laplacian
    try:
        # Prefer connected mesh components; do not create links across garment layers.
        w,matched,rep=transfer(s,sf,sw,d,df,.045,65,laplacian_kind='mesh',max_influences=4,limit_dilate=0)
    finally: mod.laplacian=orig
    if not np.isfinite(w).all() or not np.allclose(w.sum(1),1,atol=1e-5): raise ValueError('WeightXfer вернул некорректные веса')
    # Far vertices and orphan components are not reliable. Keep original binding there.
    from weightxfer.closest import closest_points
    dist2,_,_=closest_points(d,s,sf)
    preserve=dist2>.09**2
    if rep['fallback'] is not None:
        if not rep['inpaint']['solved']:
            preserve |= ~matched
        else:
            from scipy.sparse.csgraph import connected_components
            from weightxfer.geometry import adjacency
            nc,labels=connected_components(adjacency(df,len(d)),directed=False)
            anchored=np.zeros(nc,bool);anchored[labels[matched]]=True
            preserve |= ~anchored[labels]
    # Skirts use original weight distribution away from the hips (cross-leg ambiguity).
    if raw.get('group')=='Waist' and raw.get('skirt') is True: preserve |= ~matched
    if matched.mean()<.15: raise ValueError('Мало надёжных соответствий; сначала исправьте посадку')
    w[preserve]=old[preserve]
    pose_report=None; positions=None
    if raw.get('rig') is not None and raw.get('poseFit') is True:
        from pose_fit import solve
        posed=solve(s,sf,sw,d,df,old,w,raw)
        if posed is not None:
            pos,w,pose_report=posed
            if pose_report['accepted']:positions=pos.ravel().tolist()
            else:w=old.copy()
        else:w=old.copy()
    j=np.argsort(-w,axis=1,kind='stable')[:,:4]; v=np.take_along_axis(w,j,axis=1);v/=v.sum(1,keepdims=True)
    new=np.zeros_like(w);np.add.at(new,(np.arange(len(d))[:,None],j),v)
    correctives=pose_report.pop('correctives',None) if pose_report else None
    return {'correctives':correctives,'joints':j.ravel().tolist(),'weights':v.ravel().tolist(),'report':{'backend':backend,'vertices':len(d),'matched':int(matched.sum()),'preserved':int(preserve.sum()),'changed':int((np.abs(new-old).sum(1)>.02).sum()),'fallback':rep['fallback'],'seconds':rep['seconds']['total'],'pose':pose_report},'positions':positions}
