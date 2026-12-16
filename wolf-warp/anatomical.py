"""Anatomical sleeve alignment and bone constraints in the Wolf T-pose.
Independent Wolf code; no change to topology, UV or bind matrices.
"""
import numpy as np

def smooth(t):
    t=np.clip(t,0.,1.);return t*t*(3-2*t)

def center_sleeves(body,garment):
    # Use robust cross-section centers on distal arms, not closest points
    # (which can land on fingers when a cuff is offset in depth).
    h=np.ptp(body[:,1]); out=garment.copy(); start=h*.125
    for side in (-1,1):
        x=garment[:,0]*side; bx=body[:,0]*side
        use=(x>start)&(garment[:,1]>h*.68)
        if use.sum()<24 or x[use].max()<h*.22:continue
        # Fit actual garment sleeve sections; do not move torso or neckline.
        stations=np.linspace(start,x[use].max(),25); cs=[]; actual=[]; bc=[]; br=[]
        for t in stations:
            gi=np.flatnonzero(use&(abs(x-t)<h*.025));bi=np.flatnonzero((abs(bx-t)<h*.018)&(body[:,1]>h*.68))
            if len(gi)<8 or len(bi)<8:continue
            gq=np.quantile(garment[gi,1:],[.08,.92],axis=0); bq=np.quantile(body[bi,1:],[.08,.92],axis=0)
            cs.append((bq.mean(0)-gq.mean(0)));actual.append(t);bc.append(bq.mean(0));br.append((bq[1]-bq[0])*.65+.007)
        if len(cs)<5:continue
        shift=np.stack([np.interp(x[use],actual,np.array(cs)[:,k]) for k in range(2)],axis=1)
        shift*=smooth((x[use]-start)/(h*.065))[:,None]
        shift*=np.minimum(1,.12/np.maximum(np.linalg.norm(shift,axis=1),1e-9))[:,None]
        out[use,1:]+=shift
        centers=np.stack([np.interp(x[use],actual,np.array(bc)[:,k]) for k in range(2)],axis=1)
        radii=np.stack([np.interp(x[use],actual,np.array(br)[:,k]) for k in range(2)],axis=1)
        dv=out[use,1:]-centers; r=np.linalg.norm(dv/radii,axis=1)
        correction=dv*(np.maximum(1,1/np.maximum(r,.12))-1)[:,None]
        correction*=smooth((x[use]-start)/(h*.065))[:,None]
        out[use,1:]+=correction
    return out

def constrain_weights(w,old,positions,names,group,skirt,source,source_weights,bone_positions):
    """Use same-side body cross-section weights along distal sleeves and legs.
    Smooth transitions; preserve skirts and keep arbitrary rigs unchanged."""
    if len(names)!=w.shape[1] or len(bone_positions)!=len(names):return w,0
    lookup={name:i for i,name in enumerate(names)}
    def bone(side,part):return lookup.get('J_Bip_'+side+'_'+part)
    result=w.copy(); p=np.asarray(bone_positions,float); count=0
    if not np.isfinite(p).all():return w,0
    for side,sign in [('L',1),('R',-1)]:
        if group=='Chest':
            a,e,c=[bone(side,n) for n in ('UpperArm','LowerArm','Hand')]
            if None in (a,e,c):continue
            # The cuff ends before the wrist; never assign finger influences.
            axis=p[c]-p[a]; axis/=max(np.linalg.norm(axis),1e-9); length=(p[c]-p[a])@axis
            if length<.1:continue
            t=(positions-p[a])@axis; st=(source-p[a])@axis; elbow=(p[e]-p[a])@axis
            use=(positions[:,0]*sign>0)&(t>length*.20)&(positions[:,1]>p[a,1]-.17)
            if not use.any():continue
            # Use actual body distribution across elbow; average over radial cross-section.
            # Beyond elbow, sleeve motion must not inherit any wrist/finger rotations.
            width=min(.055,length*.14); v=smooth((t[use]-elbow+width)/(2*width))
            goal=np.zeros((use.sum(),w.shape[1]));goal[:,a]=1-v;goal[:,e]=v
            mix=smooth((t[use]-length*.20)/(length*.20))[:,None]
            result[use]=result[use]*(1-mix)+goal*mix;count+=int((mix[:,0]>.01).sum())
        elif group=='Waist' and not skirt:
            a,e,c=[bone(side,n) for n in ('UpperLeg','LowerLeg','Foot')]
            if None in (a,e,c):continue
            # Keep pelvis transition from surface solve; remove opposite-leg leakage below upper thigh.
            use=(positions[:,0]*sign>0)&(positions[:,1]<p[a,1]-.13)
            other='R' if side=='L' else 'L'
            forbidden=[i for i,n in enumerate(names) if n.startswith('J_Bip_'+other+'_')]
            if not use.any() or not forbidden:continue
            sub=result[use].copy();sub[:,forbidden]=0; total=sub.sum(1); ok=total>1e-8
            sub[ok]/=total[ok,None];sub[~ok]=0;sub[~ok,a]=1
            mix=smooth((p[a,1]-.13-positions[use,1])/.12)[:,None]
            result[use]=result[use]*(1-mix)+sub*mix;count+=int((mix[:,0]>.01).sum())
    return result,count
