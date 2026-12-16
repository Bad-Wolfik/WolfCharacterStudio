"""Bounded rest-space zone correction. No topology or rig edits."""
import numpy as np
from dt_core.surface import build_surface, closest_points_on_surface, _on_open_boundary
from triangle_check import TriangleCheck

def smooth(x):
    x=np.clip(x,0.,1.);return x*x*(3-2*x)

def sleeve_candidates(body, garment):
    height=body[:,1].max()-body[:,1].min(); x0=height*.12; blend=height*.055
    for expansion in (.004,.008):
        out=garment.copy()
        for side in (-1,1):
            bx=side*body[:,0]; gx=side*garment[:,0]
            use=(gx>x0)&(garment[:,1]>height*.66)
            if not use.any():continue
            xp=np.linspace(x0,min(bx.max(),gx[use].max()+.02),24)
            centers=[]; radii=[]; stations=[]
            for x in xp:
                pts=body[(abs(bx-x)<height*.025)&(body[:,1]>height*.66),1:]
                if len(pts)<8:continue
                lo,hi=np.quantile(pts,[.04,.96],axis=0);stations.append(x);centers.append((lo+hi)/2);radii.append(np.maximum((hi-lo)/2,.008))
            if len(stations)<4:continue
            cy=np.array([np.interp(gx[use],stations,np.array(centers)[:,i]) for i in range(2)]).T
            rr=np.array([np.interp(gx[use],stations,np.array(radii)[:,i]) for i in range(2)]).T+expansion
            dv=garment[use,1:]-cy; r=np.linalg.norm(dv/rr,axis=1)
            delta=(dv/np.maximum(r[:,None],.15)-dv)*smooth((gx[use]-x0)/blend)[:,None]*(r<1)[:,None]
            norm=np.linalg.norm(delta,axis=1);delta*=np.minimum(1,.035/np.maximum(norm,1e-9))[:,None]
            out[use,1:]+=delta
        yield out

def hair_fit(b,bf,g,gf,quality,welded):
    h=b[:,1].max()-b[:,1].min();top=b[:,1].max();lo=top-h*.145
    mask=(b[bf,1]>lo).all(axis=1)
    bv,bt,_=welded(b,bf[mask]);surf=build_surface(bv,bt);checker=TriangleCheck(bv,bt)
    cap=smooth((g[:,1]-(top-h*.16))/(h*.075));center=np.array([0.,top-h*.06,-h*.025]);
    def measure(v):
        pts=np.concatenate([v,v[gf].mean(axis=1)])
        cp,tri,dist,reg=closest_points_on_surface(pts,surf);sd=np.einsum('ij,ij->i',pts-cp,surf.tri_normals[tri]); valid=(pts[:,1]>lo)&(~_on_open_boundary(surf,tri,reg))&(dist<.055)
        depth=np.where(valid,np.maximum(-sd-.001,0),0)
        return {'vertices':int((depth[:len(v)]>0).sum()),'samples':int((depth>0).sum()),'crossings':checker.count(v,gf),'depth_mm':round(float(depth.max())*1000,3),'loss':float(np.mean(depth**2))}
    before=measure(g);best=before;out=g.copy();method='original';q=quality(g,g,gf)
    def consider(v,label):
        nonlocal best,out,method,q
        k=quality(v,g,gf)
        if k['max_mm']>50 or k['stretch95']>1.65 or k['bad_edges']>max(8,.01*k['edges']):return
        m=measure(v)
        if m['crossings'] is None or best['crossings'] is None:return
        if m['crossings']<=best['crossings'] and m['samples']<=best['samples'] and m['vertices']<=best['vertices'] and m['loss']<=best['loss']+1e-12 and (m['crossings']<best['crossings'] or m['samples']<best['samples'] or m['loss']<best['loss']-1e-12):
            out,best,method,q=v,m,label,k
    for sx,sz,shift in [(1.04,1.08,-.008),(1.08,1.16,-.012),(1.12,1.26,-.016),(1.18,1.36,-.022),(1.22,1.40,-.025)]:
        delta=(g-center)*np.array([sx-1,.035,sz-1]);delta[:,2]+=shift
        consider(g+delta*cap[:,None],'scalp-cap')
    v=out.copy()
    for _ in range(3):
        cp,tri,dist,reg=closest_points_on_surface(v,surf);n=surf.tri_normals[tri];sd=np.einsum('ij,ij->i',v-cp,n)
        ok=(v[:,1]>lo)&(sd<-.0005)&(dist<.04)&(~_on_open_boundary(surf,tri,reg))
        v+=n*(np.where(ok,np.minimum(.009,.002-sd),0)*cap)[:,None]
    consider(v,'scalp-cap+surface')
    return out,dict(before=before['vertices'],after=best['vertices'],samples_before=before['samples'],samples_after=best['samples'],crossings_before=before['crossings'],crossings_after=best['crossings'],depth_before_mm=before['depth_mm'],depth_after_mm=best['depth_mm'],method=method,**q,moved=int((np.linalg.norm(out-g,axis=1)>1e-7).sum()),hidden_faces=0,notes=['Scalp only; missing hair surfaces are not generated.']),[]

def layer_correct(v,gf,inner,inf,body_surf,body_check,measure,quality,original,welded):
    iv,it,_=welded(inner,inf);s=build_surface(iv,it);checker=TriangleCheck(iv,it)
    base=checker.count(v,gf); report={'layer_before':base,'layer_after':base}
    if base is None or base==0:return v,report
    body0=measure(v,gf,body_surf,body_check); best=v.copy();n_best=base
    ymin,ymax=inner[:,1].min(),inner[:,1].max(); out=v.copy()
    for _ in range(4):
        cp,tri,dist,reg=closest_points_on_surface(out,s);n=s.tri_normals[tri];sd=np.einsum('ij,ij->i',out-cp,n)
        ok=(out[:,1]>ymin-.004)&(out[:,1]<ymax+.006)&(dist<.028)&(sd<.001)&(~_on_open_boundary(s,tri,reg))
        out+=n*np.where(ok,np.minimum(.008,.003-sd),0)[:,None]
    _, ids, inv=np.unique(np.round(v,6),axis=0,return_index=True,return_inverse=True);w=np.zeros((len(ids),3));np.add.at(w,inv,out);out=(w/np.bincount(inv)[:,None])[inv]
    def consider(out):
        nonlocal best,n_best
        cross=checker.count(out,gf)
        if cross is None or cross>=n_best:return
        m=measure(out,gf,body_surf,body_check);q=quality(out,original,gf)
        if m['crossings'] is not None and body0['crossings'] is not None and m['crossings']<=body0['crossings'] and m['samples']<=body0['samples'] and m['vertices']<=body0['vertices'] and q['max_mm']<=120 and q['stretch95']<=2.5 and q['bad_edges']<=max(12,.04*q['edges']):best=out;n_best=cross
    consider(out)
    # Alternative: widen the hem smoothly rather than pushing individual
    # vertices along ambiguous normals of an open, pleated skirt.
    center_z=(inner[:,2].max()+inner[:,2].min())*.5
    influence=1-smooth((v[:,1]-ymax)/.09)
    influence*=smooth((v[:,1]-(ymin-.04))/.04)
    for scale in (.04,.08,.12,.18,.24):
        candidate=v.copy();candidate[:,0]*=1+scale*influence;candidate[:,2]=center_z+(v[:,2]-center_z)*(1+scale*influence)
        consider(candidate)
    report['layer_after']=n_best
    return best,report
