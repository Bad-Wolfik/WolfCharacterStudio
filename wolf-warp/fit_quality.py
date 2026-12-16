"""Conservative quality gates. A completed calculation is not a quality pass."""
import numpy as np
from triangle_check import self_crossings

def area_stats(v,base,f):
    def normals(x):
        t=x[f];return np.cross(t[:,1]-t[:,0],t[:,2]-t[:,0])
    a=normals(base);b=normals(v);l=np.linalg.norm(a,axis=1);m=np.linalg.norm(b,axis=1);ok=l>1e-8
    ratio=m[ok]/l[ok]
    return {'collapsed':int((ratio<.25).sum()),'expanded':int((ratio>2).sum()),'reversed':int((np.einsum('ij,ij->i',a[ok],b[ok])<0).sum())}

def geometry_check(v,base,f,self0):
    sc=self_crossings(v,f,reference=base)
    shape=area_stats(v,base,f)
    reasons=[]
    if sc is None or self0 is None:reasons.append('self check incomplete')
    elif sc>self0:reasons.append('self intersections increased')
    # Strictly reject newly collapsed / flipped rest faces. Allow a small
    # expansion budget for different body shapes, report the actual count.
    if shape['collapsed']>max(2,int(len(f)*.002)):reasons.append('collapsed faces')
    if shape['reversed']>max(2,int(len(f)*.002)):reasons.append('reversed rest normals')
    if shape['expanded']>max(4,int(len(f)*.02)):reasons.append('expanded faces')
    return not reasons,dict(self=sc,**shape,reasons=reasons)

def cuff_offsets(body,v):
    # Only for a known long-sleeve garment. Measured like the audit, with
    # both left/right sections; None when the section is not identifiable.
    result=[]
    for side in (-1,1):
        x=v[:,0]*side;q=v[x>x.max()-.035]
        if len(q)<8:return None
        arm=body[(abs(body[:,0]-q[:,0].mean())<.025)&(body[:,1]>body[:,1].max()*.65)]
        if len(arm)<8:return None
        center=lambda x:np.quantile(x[:,1:],[.08,.92],axis=0).mean(0)
        result.append(float(np.linalg.norm(center(arm)-center(q))*1000))
    return result

def section_fit_candidates(body,v):
    """Smooth horizontal cross-section fit for trousers, not arbitrary skirts.
    Retains Y, vertex order and seams. No nearest-normal point displacement.
    All candidates still require the independent geometry gate.
    """
    h=np.ptp(body[:,1]);low=v[:,1].min();high=v[:,1].max();span=high-low
    ys=np.linspace(low,high,35)
    def params(side=None):
        records=[]
        for y in ys:
            bv=body[abs(body[:,1]-y)<.027];gv=v[abs(v[:,1]-y)<.027]
            if side is not None:bv=bv[bv[:,0]*side>0];gv=gv[gv[:,0]*side>0]
            if len(bv)<8 or len(gv)<8:continue
            bq=np.quantile(bv[:,[0,2]],[.015,.985],axis=0);gq=np.quantile(gv[:,[0,2]],[.015,.985],axis=0)
            bc=bq.mean(0);gc=gq.mean(0);scale=np.clip((np.ptp(bq,axis=0)+.012)/np.maximum(np.ptp(gq,axis=0),.02),1,1.8)
            records.append([y,*gc,*(bc-gc),*scale])
        if len(records)<5:return None
        r=np.array(records); p=np.stack([np.interp(v[:,1],r[:,0],r[:,i]) for i in range(1,7)],axis=1)
        return (v[:,[0,2]]-p[:,:2])*(p[:,4:]-1)+p[:,2:4]
    full=params();left=params(-1);right=params(1)
    if full is None or left is None or right is None:return
    # Only split below the crotch; blending avoids a discontinuity at midline.
    near=np.clip((low+.75*span-v[:,1])/(.18*span),0,1);near=near*near*(3-2*near)
    side=np.clip((v[:,0]+.012)/.024,0,1);side=side*side*(3-2*side)
    delta=(1-near[:,None])*full+near[:,None]*(left*(1-side[:,None])+right*side[:,None])
    for a in (1.,.75,.5,.25):
        out=v.copy();out[:,[0,2]]+=delta*a;yield out

def sleeve_section_candidates(body,v):
    """Section-wise affine Y/Z mapping with unchanged X. Unlike nearest-normal
    pushes, every vertex at one X station gets the same positive affine map.
    Only for marked long-sleeve knit; final checks remain authoritative.
    """
    h=np.ptp(body[:,1]);start=h*.13
    for stretch in (False,True):
        out=v.copy()
        for side in (-1,1):
            x=v[:,0]*side;bx=body[:,0]*side;use=x>start
            if use.sum()<24:continue
            records=[]
            for station in np.linspace(start,x[use].max(),26):
                g=v[(abs(x-station)<.025)&(v[:,1]>h*.65)];b=body[(abs(bx-station)<.025)&(body[:,1]>h*.65)]
                if len(g)<8 or len(b)<8:continue
                gq=np.quantile(g[:,1:],[.08,.92],axis=0);bq=np.quantile(b[:,1:],[.08,.92],axis=0)
                gc=gq.mean(0);bc=bq.mean(0);sc=np.clip((np.ptp(bq,axis=0)+.012)/np.maximum(np.ptp(gq,axis=0),.015),1,1.45) if stretch else np.ones(2)
                records.append([station,*gc,*(bc-gc),*sc])
            if len(records)<5:continue
            r=np.array(records);p=np.stack([np.interp(x[use],r[:,0],r[:,i]) for i in range(1,7)],axis=1)
            mix=np.clip((x[use]-start)/(h*.07),0,1);mix=mix*mix*(3-2*mix)
            out[use,1:]+=mix[:,None]*((v[use,1:]-p[:,:2])*(p[:,4:]-1)+p[:,2:4])
        yield out

def knit_section_candidates(body,v):
    """Monotonic torso width map plus sleeve section alignment for knit_mh.
    Parameters are a small asset-specific candidate family, not a universal
    sewing pattern. Each proposal competes under independent quality checks.
    """
    x,y,z=v.T;ax=abs(x)
    for sx,sz,shift,end in ((.5,.3,.025,.29),(.65,.2,.01,.35),(.65,.2,.02,.35),(.35,.5,.025,.29)):
        g=v.copy();keep=np.clip((end-ax)/(end-.13),0,1);keep=keep*keep*(3-2*keep)
        if end==.29:
            g[:,0]=np.sign(x)*np.interp(ax,[0,.10,.15,.25,.35,1],[0,.10*(1+sx),.15*(1+sx),.25+.02*sx,.35,1])
        else:
            g[:,0]=np.sign(x)*np.interp(ax,[0,.10,.15,.32,.44,1],[0,.10*(1+sx),.15*(1+sx),.32,.44,1])
        g[:,2]=z+(z*sz+shift)*keep
        yield from sleeve_section_candidates(body,g)
