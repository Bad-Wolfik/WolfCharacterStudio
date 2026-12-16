"""Wolf 0.9c: guarded Chameleon Refit with sampled surface checks.
Original mesh topology, vertex order and rig are preserved. No cloth simulation.
"""
import numpy as np
from dt_core.surface import build_surface, closest_points_on_surface, _on_open_boundary
from dt_core.collision import signed_offset, body_hide_mask
from dt_core.refit import run_refit
from dt_core.meshlib import Mesh
from legacy_fit import correct as legacy_correct
from triangle_check import TriangleCheck, self_crossings
from zone_fit import sleeve_candidates, hair_fit, layer_correct
from fit_quality import geometry_check, cuff_offsets, section_fit_candidates, knit_section_candidates
from anatomical import center_sleeves


def triangles(raw,n,limit):
    a=np.asarray(raw)
    if a.dtype.kind not in 'iu' or a.size%3 or not 1<=a.size//3<=limit: raise ValueError('Invalid triangles')
    a=a.astype(np.int64).reshape(-1,3)
    if a.min()<0 or a.max()>=n: raise ValueError('Invalid triangle indices')
    return a


def points(raw,limit):
    a=np.asarray(raw,dtype=float)
    if a.size%3 or not 4<=a.size//3<=limit: raise ValueError('Unsupported mesh size')
    a=a.reshape(-1,3)
    if not np.isfinite(a).all() or np.abs(a).max()>5: raise ValueError('Invalid coordinates')
    return a


def welded(v,f):
    _, ids, inv=np.unique(np.round(v,6),axis=0,return_index=True,return_inverse=True)
    u=v[ids]; t=inv[f]
    valid=(t[:,0]!=t[:,1])&(t[:,1]!=t[:,2])&(t[:,2]!=t[:,0])
    t=t[valid];t=t[np.linalg.norm(np.cross(u[t[:,1]]-u[t[:,0]],u[t[:,2]]-u[t[:,0]]),axis=1)>1e-12]
    if not len(t): raise ValueError('Degenerate mesh')
    return u,t,inv


def sample(v,f):
    a,b,c=v[f].transpose(1,0,2)
    return np.concatenate([v,(a+b+c)/3,(a+b)/2,(b+c)/2,(c+a)/2])


def measure(v,f,surf,checker):
    # Samples on faces/edges are stronger than vertices alone, but not an exact intersection test.
    s=signed_offset(sample(v,f),surf)[2]
    d=np.maximum(-s-.001,0)
    return dict(vertices=int((s[:len(v)]<-.001).sum()),samples=int((d>0).sum()),depth_mm=round(float(d.max())*1000,3),loss=float(np.mean(d*d)),crossings=checker.count(v,f))


def quality(v,base,f):
    e=np.unique(np.sort(np.concatenate([f[:,[0,1]],f[:,[1,2]],f[:,[2,0]]]),axis=1),axis=0)
    old=np.linalg.norm(base[e[:,0]]-base[e[:,1]],axis=1); new=np.linalg.norm(v[e[:,0]]-v[e[:,1]],axis=1)
    ok=old>.001; ratio=new[ok]/old[ok]
    move=np.linalg.norm(v-base,axis=1)
    return dict(max_mm=round(float(move.max())*1000,2), stretch95=round(float(np.quantile(np.maximum(ratio,1/np.maximum(ratio,1e-6)),.95)),3) if len(ratio) else 1., bad_edges=int(((ratio>3)|(ratio<.25)).sum()),edges=int(len(ratio)))


def refine_surface(v,faces,surf,rounds=5,clearance=0.):
    """Distribute contact corrections from face centers and edge midpoints.
    Operate on welded topology so UV seams move together. Small bounded normal
    shifts only; caller evaluates the full result against original geometry.
    """
    v=v.copy()
    edge=np.unique(np.sort(np.concatenate([faces[:,[0,1]],faces[:,[1,2]],faces[:,[2,0]]]),axis=1),axis=0)
    for _ in range(rounds):
        pts=np.concatenate([v,v[faces].mean(axis=1),v[edge].mean(axis=1)])
        cp,tri,dist,reg=closest_points_on_surface(pts,surf);n=surf.tri_normals[tri]
        sd=np.einsum('ij,ij->i',pts-cp,n)
        bad=(sd<max(-.0005,clearance))&(dist<.035)&(~_on_open_boundary(surf,tri,reg))
        if not bad.any():break
        d=n*np.where(bad,np.minimum(.012,max(.003,clearance+.001)-sd),0.)[:,None]
        acc=d[:len(v)].copy();w=bad[:len(v)].astype(float)
        for indices,start in [(faces,len(v)),(edge,len(v)+len(faces))]:
            good=bad[start:start+len(indices)];u=d[start:start+len(indices)][good];ind=indices[good]
            for k in range(ind.shape[1]):
                np.add.at(acc,ind[:,k],u);np.add.at(w,ind[:,k],1.)
        delta=acc/np.maximum(w,1.)[:,None]
        v+=delta
    return v

def conservative_mask(body,bf,g,gf):
    # Only use the upstream hide mask for samples demonstrably behind nearby cloth.
    # Reject border triangles and normals pointing away from the local body normal.
    # Do not hide entire regions based on garment category/bounding box.
    gv,gt,_=welded(g,gf); gs=build_surface(gv,gt)
    edges=np.sort(np.concatenate([gt[:,[0,1]],gt[:,[1,2]],gt[:,[2,0]]]),axis=1)
    _, inv,counts=np.unique(edges,axis=0,return_inverse=True,return_counts=True)
    border=np.zeros(len(gv),bool);border[edges[counts[inv]==1].ravel()]=True
    rim=border[gt].any(axis=1)
    a,b,c=body[bf].transpose(1,0,2)
    n=np.cross(b-a,c-a);n/=np.maximum(np.linalg.norm(n,axis=1)[:,None],1e-12)
    pts=np.concatenate([a,b,c,(a+b+c)/3,(a+b)/2,(b+c)/2,(c+a)/2])
    covered=body_hide_mask(pts,gs,offset=.003,max_depth=.035)
    cp,tri,dist,reg=closest_points_on_surface(pts,gs)
    covered &= (dist<.038)&(~rim[tri])&(np.einsum('ij,ij->i',np.tile(n,(7,1)),gs.tri_normals[tri])>.45)
    return np.flatnonzero(covered.reshape(7,-1).all(axis=0)).tolist()


def correct(body,faces,garment,garment_faces,prefit=False,mode='refit',mask=False,group='Chest',layer=None,item_id=None):
    if group not in ('Head','Chest','Waist'):raise ValueError('Unsupported fit group')
    b=points(body,30000); g=points(garment,40000)
    bf=triangles(faces,len(b),80000); gf=triangles(garment_faces,len(g),100000)
    if group=='Head': return hair_fit(b,bf,g,gf,quality,welded)
    bv,bt,_=welded(b,bf); gv,gt,gi=welded(g,gf)
    volume=np.einsum('ij,ij->i',bv[bt[:,0]],np.cross(bv[bt[:,1]],bv[bt[:,2]])).sum()/6
    if volume<=1e-7: raise ValueError('Body normals are not outward-facing')
    surf=build_surface(bv,bt); checker=TriangleCheck(bv,bt); before=measure(g,gf,surf,checker)
    result=g.copy(); best=before; method='original'; q=quality(g,g,gf); notes=[]
    self0=self_crossings(g,gf);self1=self0;diagnostics=[];rejected=[]
    cuffs=item_id=='wolf_lib_knit_mh' or prefit
    cuff0=cuff_offsets(b,g) if cuffs else None
    if self0 is None or before['crossings'] is None:notes.append('Baseline check incomplete; no geometry changes permitted')
    def consider(v,label):
        nonlocal result,best,method,q,self1
        if v.shape!=g.shape or not np.isfinite(v).all():return
        k=quality(v,g,gf);m=measure(v,gf,surf,checker)
        entry={'method':label,**k,**m};diagnostics.append(entry)
        if k['max_mm']>150 or k['stretch95']>1.8 or k['bad_edges']>max(12,.01*k['edges']):
            entry['reasons']=['edge deformation'];return
        if before['crossings'] is None or m['crossings'] is None or self0 is None:
            entry['reasons']=['baseline or contact check incomplete'];return
        valid,details=geometry_check(v,g,gf,self0);entry.update(details)
        c=cuff_offsets(b,v) if cuffs else None
        if cuffs:
            entry['cuff_mm']=c
            if c is None or cuff0 is None or max(c)>max(20,max(cuff_offsets(b,result) or cuff0)+.1):valid=False;entry['reasons'].append('cuff displaced')
        improves=m['loss']<=best['loss']+1e-12 and m['samples']<=best['samples'] and m['vertices']<=best['vertices'] and m['crossings']<=best['crossings'] and (m['loss']<best['loss']-1e-12 or m['samples']<best['samples'] or m['vertices']<best['vertices'] or m['crossings']<best['crossings'])
        if not valid:
            if improves:rejected.append((m['loss'],v.copy(),label))
            return
        if improves:
            result,best,method,q,self1=v,m,label,k,details['self'];entry['selected_at_stage']=True
    if group=='Waist' and item_id in (None,'wolf_lib_denim'):
        for candidate in section_fit_candidates(b,g):consider(candidate,'section-fit')
    if cuffs:
        for candidate in knit_section_candidates(b,g):consider(candidate,'knit-section-fit')
        for a in (1.,.75,.5,.25):consider(g+(center_sleeves(b,g)-g)*a,'cuff-align')
    v,_=legacy_correct(b,bf,g,prefit=prefit)
    consider(v,'local')
    if mode=='refit' and (before['samples']>0 or (before['crossings'] or 0)>0):
        try:
            r=run_refit(Mesh(vertices=gv,faces=gt),Mesh(vertices=bv,faces=bt),preset_name='cloth',iterations=8,thickness=.004,offset=.004,growth_steps=2,auto_polish=False)
            consider(r.verts[gi],'refit')
        except Exception as e:
            notes.append('Refit: '+str(e)[:160])
    # A badly undersized garment benefits from a second solve on the already
    # improved placement, rather than pulling the original through the body.
    if mode=='refit' and len(g)<=6000 and method=='local' and (best['crossings'] or 0)>30 and before['vertices']>100:
        try:
            placed=np.zeros_like(gv);np.add.at(placed,gi,result);placed/=np.bincount(gi)[:,None]
            r=run_refit(Mesh(vertices=placed,faces=gt),Mesh(vertices=bv,faces=bt),preset_name='cloth',iterations=6,thickness=.004,offset=.004,growth_steps=1,auto_polish=False)
            consider(r.verts[gi],'refit+placement')
        except Exception as e: notes.append('Placement: '+str(e)[:160])
    if best['samples']>0 and best['samples']<=3000:
        # Correct residual crossings without running a global solver again.
        weld=np.zeros_like(gv); np.add.at(weld,gi,result); weld/=np.bincount(gi)[:,None]
        candidate=refine_surface(weld,gt,surf)[gi]
        consider(candidate,method+'+surface')
    if (best['crossings'] or 0)>0 and best['samples']<=3000:
        weld=np.zeros_like(gv);np.add.at(weld,gi,result);weld/=np.bincount(gi)[:,None]
        candidate=refine_surface(weld,gt,surf,rounds=4,clearance=.003)[gi]
        consider(candidate,method+'+clearance')
    if group=='Chest' and (best['crossings'] or 0)>0:
        for candidate in sleeve_candidates(b,result.copy()):
            consider(candidate,method+'+sleeve')
    # Try damped steps from the original mesh only; never commit a bad solver result.
    for _,bad,label in sorted(rejected,key=lambda x:x[0])[:2]:
        for a in (.5,.25,.125):consider(g+(bad-g)*a,label+'-damped')
    if group=='Waist':
        center=(g.min(axis=0)+g.max(axis=0))/2;center[0]=0
        for sx,sz in [(1.04,1.08),(1.08,1.16),(1.12,1.24),(1.16,1.32)]:
            consider(center+(g-center)*[sx,1,sz],'waist-volume')
    layer_report={}
    if group=='Chest' and layer is not None:
        iv=points(layer['positions'],40000);it=triangles(layer['faces'],len(iv),100000)
        adjusted,layer_report=layer_correct(result,gf,iv,it,surf,checker,measure,quality,g,welded)
        if layer_report['layer_after'] is not None and layer_report['layer_after']<layer_report['layer_before']:
            valid,details=geometry_check(adjusted,g,gf,self0)
            diagnostics.append({'method':'layer',**details})
            if cuffs and (cuff_offsets(b,adjusted) is None or max(cuff_offsets(b,adjusted))>max(20,max(cuff_offsets(b,result) or cuff0)+.1)):valid=False
            if valid:
                result=adjusted;best=measure(result,gf,surf,checker);q=quality(result,g,gf);method+='+layer';self1=details['self']
            else:layer_report['layer_after']=layer_report['layer_before'];notes.append('Layer correction rejected')
    hide=[]
    if mask and method!='original' and self1 is not None:
        try: hide=conservative_mask(b,bf,result,gf)
        except Exception as e: notes.append('Mask: '+str(e)[:160])
    return result,dict(before=before['vertices'],after=best['vertices'],samples_before=before['samples'],samples_after=best['samples'],crossings_before=before['crossings'],crossings_after=best['crossings'],depth_before_mm=before['depth_mm'],depth_after_mm=best['depth_mm'],moved=int((np.linalg.norm(result-g,axis=1)>1e-7).sum()),method=method,**q,hidden_faces=len(hide),self_before=self0,self_after=self1,**layer_report,notes=notes,quality_status=('incomplete' if self1 is None or best['crossings'] is None or (layer is not None and layer_report.get('layer_after') is None) else 'partial' if best['crossings'] or best['samples'] or self1 or (layer_report.get('layer_after') or 0) else 'checked'),candidates=diagnostics,cuff_mm=cuff_offsets(b,result) if cuffs else None),hide
