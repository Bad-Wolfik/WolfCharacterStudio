"""Bounded multi-pose clearance in bind coordinates for Wolf garments.
No deletion of body triangles; returns an optional rest mesh and weight candidate.
"""
import numpy as np
from scipy.spatial.transform import Rotation
from scipy.sparse import coo_matrix
from dt_core.surface import build_surface,closest_points_on_surface,_on_open_boundary
from anatomical import center_sleeves,constrain_weights
from triangle_check import TriangleCheck,self_crossings
from fit_quality import cuff_offsets,geometry_check

def motion(mode,phase=1):
    r={}
    for side,sign in [('L',1),('R',-1)]:
        p=phase*sign; down=66; swing=0; elbow=5; ez=0; leg=0;knee=0;foot=0
        if mode=='walk':swing=-24*p;elbow=8+12*max(0,p);leg=24*p;knee=38*max(0,-p);foot=-knee*.25
        if mode=='wave' and side=='R':down=12;elbow=0;ez=sign*115
        if mode=='raise':down=-69;elbow=4
        if mode=='squat':down=50;swing=-20;leg=-40;knee=75;foot=-32
        for k,v in [('UpperArm',(swing,0,-sign*down)),('LowerArm',(0,-sign*elbow,ez)),('UpperLeg',(leg,0,0)),('LowerLeg',(knee,0,0)),('Foot',(foot,0,0))]:r['J_Bip_'+side+'_'+k]=v
    if mode=='walk':r['J_Bip_C_Hips']=(0,4*phase,0);r['J_Bip_C_Chest']=(0,-7*phase,0)
    if mode=='squat':r['J_Bip_C_Spine']=(15,0,0)
    return r

def pose_matrices(names,rest,parents,rot):
    n=len(names);out=np.empty_like(rest);valid=np.zeros(n,bool)
    def go(i,stack=()):
        if valid[i]:return
        if i in stack:raise ValueError('Цикл костей')
        p=parents[i]
        if p>=0:go(p,stack+(i,));base=rest[p];posed=out[p]
        else:base=posed=np.eye(4)
        local=np.linalg.solve(base,rest[i])
        if names[i] in rot:
            wr=rest[i,:3,:3];d=Rotation.from_euler('XYZ',rot[names[i]],degrees=True).as_matrix();local[:3,:3]=local[:3,:3]@np.linalg.solve(wr,d@wr)
        out[i]=posed@local;valid[i]=True
    for i in range(n):go(i)
    return out@np.linalg.inv(rest)

def compact(w):
    j=np.argsort(-w,axis=1,kind='stable')[:,:4];v=np.take_along_axis(w,j,axis=1);v/=v.sum(1,keepdims=True)
    return j,v

def blends(w,m):
    j,v=compact(w);return np.einsum('nk,nkij->nij',v,m[j])
def deform(v,blend):return np.einsum('nij,nj->ni',blend[:,:3,:3],v)+blend[:,:3,3]

def prefer_topology_variant(base_loss, base_frames, new_loss, new_frames):
    """Only replace an already accepted surface solution on strict improvement.

    Compare identical control poses, with no increase in exact contacts,
    self intersections or deformation counts relative to that solution.
    The independent baseline Quality Gate must also have passed first.
    """
    if not np.isfinite([base_loss, new_loss]).all() or new_loss >= base_loss:
        return False
    if not base_frames or len(base_frames) != len(new_frames):
        return False
    for a,b in zip(base_frames,new_frames):
        if a.get('pose') != b.get('pose'):
            return False
        for k in ('self','contacts','collapsed','expanded'):
            x,y=a.get(k),b.get(k)
            if x is None or y is None or not np.isfinite([x,y]).all() or y>x:
                return False
    return True

def solve(source,sf,sw,target,tf,old,candidate,raw):
    rig=raw.get('rig');group=raw.get('group');skirt=raw.get('skirt') is True
    if not isinstance(rig,dict) or group not in ('Chest','Waist') or skirt:return None
    n=sw.shape[1];names=rig.get('names');parents=rig.get('parents');rest=np.asarray(rig.get('rest'),float)
    if not isinstance(names,list) or len(names)!=n or len(set(names))!=n or any(not isinstance(x,str) or len(x)>150 for x in names) or not isinstance(parents,list) or len(parents)!=n or any(type(p)is not int or p>=n or p< -1 for p in parents) or rest.shape!=(n,16) or not np.isfinite(rest).all():raise ValueError('Некорректная структура скелета')
    rest=rest.reshape(n,4,4).transpose(0,2,1); xyz=rest[:,:3,3]
    if not np.allclose(rest[:,3,:],[0,0,0,1],atol=1e-5) or np.any(abs(rest)>10) or np.any(abs(np.linalg.det(rest[:,:3,:3]))<1e-5):raise ValueError('Некорректные матрицы привязки')
    if not all('J_Bip_'+s+'_'+b in names for s in ('L','R') for b in ('UpperArm','LowerArm','Hand','UpperLeg','LowerLeg','Foot')):return None
    modes=[('rest',{}),('idle',motion('idle')),('walk L',motion('walk',1)),('walk R',motion('walk',-1)),('wave',motion('wave')),('raise',motion('raise')),('squat',motion('squat'))]
    # Weld body topology independently of pose (UV seams stay welded).
    _, bi,bmap=np.unique(np.round(source,6),axis=0,return_index=True,return_inverse=True);bf=bmap[sf];bf=bf[(bf[:,0]!=bf[:,1])&(bf[:,0]!=bf[:,2])&(bf[:,1]!=bf[:,2])]
    bf=bf[np.linalg.norm(np.cross(source[bi][bf[:,1]]-source[bi][bf[:,0]],source[bi][bf[:,2]]-source[bi][bf[:,0]]),axis=1)>1e-12]
    # Weld garment for coherent displacement across UV seams; retain actual skinning for each original vertex.
    _,ids,iv=np.unique(np.round(target,6),axis=0,return_index=True,return_inverse=True); nf=len(ids);counts=np.bincount(iv)
    edges=np.unique(np.sort(np.concatenate([tf[:,[0,1]],tf[:,[1,2]],tf[:,[2,0]]]),axis=1),axis=0)
    we=np.unique(np.sort(iv[edges],axis=1),axis=0);we=we[we[:,0]!=we[:,1]]
    A=coo_matrix((np.ones(len(we)*2),(np.r_[we[:,0],we[:,1]],np.r_[we[:,1],we[:,0]])),shape=(nf,nf)).tocsr(); degree=np.maximum(np.asarray(A.sum(1)).ravel(),1)
    pose=[]
    for name,r in modes:
        m=pose_matrices(names,rest,parents,r);bv=deform(source,blends(sw,m));surf=build_surface(bv[bi],bf);pose.append((name,m,surf,bv))
    def contexts(w):return [(name,blends(w,m),surf) for name,m,surf,bv in pose]
    def samples(v):return np.concatenate([v,v[tf].mean(1),v[edges].mean(1)])
    def eval(v,ctx,grad=False):
        report=[];acc=np.zeros((len(v),3));num=np.zeros(len(v));total=0.
        for name,blend,surf in ctx:
            p=samples(deform(v,blend));cp,tri,dist,reg=closest_points_on_surface(p,surf);normal=surf.tri_normals[tri];sd=np.einsum('ij,ij->i',p-cp,normal)
            valid=(dist<.055)&(~_on_open_boundary(surf,tri,reg));dep=np.where(valid,np.maximum(-sd-.001,0),0)
            report.append({'pose':name,'vertices':int((dep[:len(v)]>0).sum()),'samples':int((dep>0).sum()),'depth_mm':round(float(dep.max())*1000,3)})
            total+=float(np.sum(dep**2))
            if not grad:continue
            hit=valid&(sd<.0015);d=normal*np.where(hit,np.minimum(.018,.003-sd),0)[:,None]
            # Move rest vertices along inverse blended rotation, weighted by samples.
            dd=d[:len(v)].copy();nn=hit[:len(v)].astype(float)
            for ix,off in [(tf,len(v)),(edges,len(v)+len(tf))]:
                ok=hit[off:off+len(ix)];u=d[off:off+len(ix)][ok];ix=ix[ok]
                for k in range(ix.shape[1]):np.add.at(dd,ix[:,k],u);np.add.at(nn,ix[:,k],1)
            # Damped least squares avoids singular blended rotations near sharp elbows.
            M=blend[:,:3,:3]; mt=M.transpose(0,2,1);rhs=(mt@dd[...,None]);back=np.linalg.solve(mt@M+.025*np.eye(3),rhs)[...,0]
            acc+=back;num+=nn
        if not grad:return total,report
        delta=acc/np.maximum(num,1)[:,None];u=np.zeros((nf,3));np.add.at(u,iv,delta);u/=counts[:,None]
        # Smooth displacement, not the underlying garment shape.
        for _ in range(2):u=.75*u+.25*(A@u/degree[:,None])
        return total,report,u[iv]
    # Independent acceptance check in the same control poses. A sampling loss
    # is only a ranking heuristic, never permission to commit geometry.
    self0=self_crossings(target,tf)
    cuffs=raw.get('itemId')=='wolf_lib_knit_mh'
    cuff0=cuff_offsets(source,target) if cuffs else None
    oldctx=contexts(old)
    checkers=[TriangleCheck(bv,sf) for _,_,_,bv in pose]
    def area_bad(v,restv):
        a=np.linalg.norm(np.cross(restv[tf[:,1]]-restv[tf[:,0]],restv[tf[:,2]]-restv[tf[:,0]]),axis=1)
        b=np.linalg.norm(np.cross(v[tf[:,1]]-v[tf[:,0]],v[tf[:,2]]-v[tf[:,0]]),axis=1);ok=a>1e-8;r=b[ok]/a[ok]
        return int((r<.25).sum()),int((r>2).sum())
    def exact(v,ctx):
        metrics=[]
        for (name,blend,_),checker in zip(ctx,checkers):
            posed=deform(v,blend);sc=self_crossings(posed,tf,reference=target);bc=checker.count(posed,tf)
            small,large=area_bad(posed,v);metrics.append(dict(pose=name,self=sc,contacts=bc,collapsed=small,expanded=large))
        return metrics
    baseline_exact=exact(target,oldctx)
    diagnostics=[]
    def verify(v,ctx):
        valid,rest_quality=geometry_check(v,target,tf,self0)
        c=cuff_offsets(source,v) if cuffs else None
        if cuffs and (c is None or max(c)>20):valid=False;rest_quality['reasons'].append('cuff target >20 mm or missing')
        row={'rest_quality':rest_quality,'cuff_mm':c,'frames':[]}
        if not valid:return False,row
        for (name,blend,_),checker,b in zip(ctx,checkers,baseline_exact):
            posed=deform(v,blend);sc=self_crossings(posed,tf,reference=target);bc=checker.count(posed,tf);small,large=area_bad(posed,v)
            r=dict(pose=name,self=sc,contacts=bc,collapsed=small,expanded=large);row['frames'].append(r)
            if any(r[k] is None or b[k] is None for k in ('self','contacts')):
                rest_quality['reasons'].append(name+': check incomplete');return False,row
            if sc>b['self'] or bc>b['contacts'] or small>b['collapsed']+max(2,int(len(tf)*.002)) or large>b['expanded']+max(4,int(len(tf)*.005)):
                rest_quality['reasons'].append(name+': new intersection or deformation');return False,row
        return True,row
    base_len=np.linalg.norm(target[edges[:,0]]-target[edges[:,1]],axis=1);valid_edges=base_len>.001
    def acceptable(v,limit):
        move=np.linalg.norm(v-target,axis=1);ratio=np.linalg.norm(v[edges[:,0]]-v[edges[:,1]],axis=1)[valid_edges]/base_len[valid_edges]
        return np.isfinite(v).all() and move.max()<=limit and np.quantile(np.maximum(ratio,1/np.maximum(ratio,1e-6)),.95)<1.45 and np.mean((ratio<.35)|(ratio>2.8))<.035

    def correctives(v,ctx,checked,initial):
        from surface_binding import corrective_delta, pose_keys, distance2
        joints,keys=pose_keys(names,rest,modes,group)
        samples=[]
        for i,(name,blend,surf) in enumerate(ctx):
            if not i or distance2(keys[i],keys[0])<1e-6:
                continue
            # Duplicate limb configurations (e.g. idle legs) never get
            # conflicting keys. Untrained poses blend to plain skinning.
            radius=min(.48,min(distance2(keys[i],k) for j,k in enumerate(keys) if i!=j))
            if radius<1e-6:
                continue
            base=checked[i]
            if not base['contacts']:continue
            delta=corrective_delta(v,cage,blend,surf)
            if not np.any(delta) or not acceptable(v+delta,.05):continue
            posed=deform(v+delta,blend)
            bc=checkers[i].count(posed,tf)
            if bc is None or bc>=base['contacts']:continue
            sc=self_crossings(posed,tf,reference=target)
            small,large=area_bad(posed,v)
            if (sc is None or sc>base['self'] or
                small>min(base['collapsed']+2,baseline_exact[i]['collapsed']+max(2,int(len(tf)*.002))) or
                large>min(base['expanded']+2,baseline_exact[i]['expanded']+max(4,int(len(tf)*.005)))):continue
            loss,rep=eval(v+delta,[ctx[i]])
            prior,_=eval(v,[ctx[i]])
            if loss>=prior:continue
            valid,_=geometry_check(v+delta,target,tf,self0)
            if not valid:continue
            indices=np.flatnonzero(np.any(delta!=0,axis=1))
            samples.append(dict(pose=name,quaternions=keys[i].tolist(),radius2=radius,
                                indices=indices.tolist(),delta=delta[indices].ravel().tolist()))
            checked[i]=dict(pose=name,self=sc,contacts=bc,collapsed=small,expanded=large)
            initial[i]=rep[0]
        # Wolf 2.1: refine accepted PSD or add a sample for a unique control pose.
        from wolf_strain import proposals
        for i,(name,blend,_) in enumerate(ctx):
            if not i or distance2(keys[i],keys[0])<1e-6:continue
            radius=min(.48,min(distance2(keys[i],k) for j,k in enumerate(keys) if i!=j))
            if radius<1e-6:continue
            entry=next((s for s in samples if s['pose']==name),None)
            delta=np.zeros_like(v)
            if entry is not None:
                delta[entry['indices']]=np.asarray(entry['delta']).reshape(-1,3)
            posed=deform(v+delta,blend)
            base=checked[i]
            if not (base['collapsed'] or base['expanded']):continue
            prior,_=eval(v+delta,[ctx[i]])
            def strain(p):
                length=np.linalg.norm(p[edges[:,0]]-p[edges[:,1]],axis=1)
                return np.mean((length[valid_edges]/base_len[valid_edges]-1)**2)
            def candidates():
                # Combine area relaxation with the existing sampled body clearance gradient.
                _,_,push=eval(v+delta,[ctx[i]],True)
                for shape in proposals(v,tf,posed,blend,delta,iv):
                    for strength in (.65,.2,0.):
                        change=shape+strength*push
                        length=np.linalg.norm(change,axis=1)
                        change*=np.minimum(1,.018/np.maximum(length,1e-10))[:,None]
                        yield change.astype(np.float32).astype(float)
            for trial in candidates():
                if not acceptable(v+trial,.05):continue
                q=deform(v+trial,blend)
                small,large=area_bad(q,v)
                if small>base['collapsed'] or large>base['expanded']:continue
                if strain(q)>strain(posed):continue
                loss,rep=eval(v+trial,[ctx[i]])
                if loss>prior:continue
                bc=checkers[i].count(q,tf)
                if bc is None or bc>base['contacts']:continue
                if bc==base['contacts'] and small+large==base['collapsed']+base['expanded']:continue
                sc=self_crossings(q,tf,reference=target)
                if sc is None or sc>base['self']:continue
                if not geometry_check(v+trial,target,tf,self0)[0]:continue
                if entry is None:
                    entry=dict(pose=name,quaternions=keys[i].tolist(),radius2=radius)
                    samples.append(entry)
                indices=np.flatnonzero(np.any(trial!=0,axis=1))
                entry.update(indices=indices.tolist(),delta=trial[indices].ravel().tolist())
                diagnostics.append(dict(method='strain-2.1',pose=name,old=base['collapsed']+base['expanded'],new=small+large))
                checked[i]=dict(pose=name,self=sc,contacts=bc,collapsed=small,expanded=large)
                initial[i]=rep[0]
                break
        return dict(joints=joints,samples=samples)

    old_loss,old_report=eval(target,oldctx)
    from surface_binding import Cage, bind, fit_cage
    if all('J_Bip_C_'+k in names for k in ('Hips','Spine','Chest')):
        layer=raw.get('inner') if group=='Chest' else None
        if layer:
            from surface_binding import hem_clearance
            from fit import points,triangles
            inner=points(layer['positions'],40000)
            layer_check=TriangleCheck(inner,triangles(layer['faces'],len(inner),100000))
            layer_base=layer_check.count(target,tf)
        from surface_binding import refine_distal

        def proposals():
            # Fine and coarse cages have different spatial support. At the
            # waist band a small extrapolation compensates for spline averaging.
            for pitch in ((.030,.023,.044) if group=='Chest' else (.044,)):
                lattice=Cage(target,pitch)
                fitted=fit_cage(target,lattice,pose[0][2])
                if layer:
                    belt=hem_clearance(fitted,inner,lattice)-fitted
                    fitted=fitted+belt*(1.3 if pitch<.04 else 1.)
                if group=='Chest':
                    detailed=refine_distal(fitted,xyz,names,pose[0][2])
                    yield lattice,detailed,False,pitch,True
                    yield lattice,detailed,True,pitch,True
                else:
                    yield lattice,fitted,False,pitch,False
                yield lattice,fitted,True,pitch,False

        for cage,shape,conservative,pitch,fine in proposals():
            delta=shape-target
            v=target+delta*np.minimum(1,.049/np.maximum(np.linalg.norm(delta,axis=1),1e-8))[:,None]
            if not acceptable(v,.05):continue
            try:
                w=bind(source,sw,v,names,xyz,group,old,conservative)
            except ValueError as exc:
                diagnostics.append({'method':'surface','error':str(exc)})
                break
            if layer:
                contacts=layer_check.count(v,tf)
                if layer_base is None or contacts is None or contacts>layer_base:
                    diagnostics.append(dict(method='surface',layer_before=layer_base,layer_after=contacts))
                    continue
            ctx=contexts(w)
            valid,details=verify(v,ctx)
            diagnostics.append({'method':'surface','pitch':pitch,'fine':fine,'conservative':conservative,**details})
            if not valid:continue
            loss,after=eval(v,ctx)
            if loss>=old_loss:continue
            # The accepted Surface/Cage branch used to return before the
            # topology candidate was even evaluated. Compare the candidate
            # against the already accepted solution, not just the old input.
            used_geo=False
            from dt_core.geodesic_zones import topology_candidate
            try:
                gw,info=topology_candidate(v,tf,w,names,xyz,group)
                diagnostics.append(dict(info,stage='surface-cage'))
                if gw is not None:
                    gctx=contexts(gw)
                    gloss,gafter=eval(v,gctx)
                    gvalid,gdetails=verify(v,gctx)
                    chosen=gvalid and prefer_topology_variant(loss,details['frames'],gloss,gdetails['frames'])
                    diagnostics.append(dict(method='surface-geodesic',selected=chosen,loss=gloss,base_loss=loss,**gdetails))
                    if chosen:
                        w,ctx,loss,after,details=gw,gctx,gloss,gafter,gdetails
                        used_geo=True
            except (ValueError,RuntimeError,ImportError) as exc:
                diagnostics.append(dict(method='surface-geodesic',status='skipped',reason=str(exc)))
            frames=list(details['frames'])
            psd=correctives(v,ctx,frames,after) if raw.get('correctives') is True else None
            return v,w,dict(method='Anatomical Surface + Cage'+(' + Geodesic' if used_geo else '')+(' + PSD' if psd and psd['samples'] else ''),
                correctives=psd,before=old_report,after=after,
                accepted=True,quality_status='partial',max_mm=round(float(np.linalg.norm(v-target,axis=1).max())*1000,2),
                baseline_exact=baseline_exact,exact=frames,cuff_mm=details['cuff_mm'],
                candidates=diagnostics,limitations='Seven control poses; layer contacts not validated')
    # Preserve the old weights as another candidate; avoid arbitrary weight change when it makes fit worse.
    anatomical,_=constrain_weights(candidate,old,target,names,group,False,source,sw,xyz)
    ctx0=contexts(candidate);before_loss,before=eval(target,ctx0)
    variants=[('WeightXfer',target,candidate,ctx0),('original',target,old,contexts(old)),('anatomical',target,anatomical,contexts(anatomical))]
    if group=='Chest':
        centered=center_sleeves(source,target);variants.append(('sleeve-center',centered,anatomical,contexts(anatomical)))
    # Experimental candidate only. Never bypass independent posed checks.
    from dt_core.geodesic_zones import topology_candidate
    try:
        geo,geo_info=topology_candidate(target,tf,candidate,names,xyz,group)
        diagnostics.append(geo_info)
        if geo is not None:
            variants.append(('geodesic',target,geo,contexts(geo)))
    except (ValueError,RuntimeError,ImportError) as exc:
        diagnostics.append({'method':'geodesic','status':'skipped','reason':str(exc)})
    # Evaluate actual posed sample penetration, not just rest. Prefer the least correction among ties.
    options=[]
    for name,v,w,ctx in variants:
        loss,rep=eval(v,ctx)
        if name=='sleeve-center':
            # Center alignment is intentionally allowed a larger translation but must not collapse topology.
            # The pose solver below decides whether the moved cuff is actually an improvement.
            if not acceptable(v,.17):continue
        options.append((loss,name,v,w,ctx,rep))
    # Solve the two most promising variants (including sleeve-center if applicable).
    options.sort(key=lambda x:x[0]);work=options[:2]
    for o in options:
        if o[1]=='sleeve-center' and not any(x[1]==o[1] for x in work):work.append(o)
    best=options[0]; centered_best=next((x for x in options if x[1]=='sleeve-center'),None)
    trials=list(options)
    for _,name,base,w,ctx,_ in work:
        v=base.copy(); local_best=None
        for it in range(5):
            _,_,delta=eval(v,ctx,True);v+=delta*1.35
            move=v-base;v=base+move*np.minimum(1,.045/np.maximum(np.linalg.norm(move,axis=1),1e-9))[:,None]
            if not acceptable(v,.18 if name=='sleeve-center' else .05):break
            loss,rep=eval(v,ctx)
            if local_best is None or loss<local_best[0]:local_best=(loss,name+'+pose',v.copy(),w,ctx,rep)
            if loss<best[0]:best=(loss,name+'+pose',v.copy(),w,ctx,rep)
            if name=='sleeve-center' and (centered_best is None or loss<centered_best[0]):centered_best=(loss,name+'+pose',v.copy(),w,ctx,rep)
        if local_best is not None:trials.append(local_best)
    # Compare against original weights and original (already guarded Refit)
    # geometry. The old WeightXfer loss is kept for audit only.
    for loss,name,v,w,ctx,after in sorted(trials,key=lambda x:x[0]):
        if loss>=old_loss or not acceptable(v,.18 if name.startswith('sleeve-center') else .05):continue
        valid,details=verify(v,ctx);diagnostics.append({'method':name,'loss':loss,**details})
        if not valid:continue
        partial=any(x['contacts'] or x['self'] for x in details['frames']) or any(x['samples'] for x in after)
        return v,w,{'method':name,'before':old_report,'after':after,'accepted':True,'quality_status':'partial' if partial else 'checked','max_mm':round(float(np.linalg.norm(v-target,axis=1).max())*1000,2),'baseline_exact':baseline_exact,'exact':details['frames'],'cuff_mm':details['cuff_mm'],'candidates':diagnostics,'limitations':'Seven approximate poses; posed layer contacts not validated.'}
    return target,old,{'method':'original','before':old_report,'after':old_report,'accepted':False,'quality_status':'rejected','baseline_exact':baseline_exact,'cuff_mm':cuff0,'candidates':diagnostics,'reason':'No candidate passed independent geometry checks'}

