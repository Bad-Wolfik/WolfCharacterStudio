"""Smooth zoned binding and free-form deformation in Wolf bind coordinates (metres)."""
import numpy as np
from scipy.sparse import csr_matrix
from scipy.spatial import cKDTree
from dt_core.surface import closest_points_on_surface, _on_open_boundary


def smooth(x):
    x = np.clip(x, 0, 1)
    return x*x*(3-2*x)


class Cage:
    """Tensor cubic B-spline FFD. Compact columns avoid a dense bounding box.
    Fit control displacements by normalized splatting, then interpolate back.
    Coincident seam vertices always have identical basis rows.
    """
    def __init__(self, p, pitch):
        u = (p-p.min(0))/pitch
        cell = np.floor(u).astype(np.int64)
        t = u-cell
        b = np.stack([(1-t)**3, 4-6*t*t+3*t**3,
                      1+3*t+3*t*t-3*t**3, t**3], axis=2)/6
        dims = cell.max(0)+4
        stride = np.array([dims[1]*dims[2], dims[2], 1])
        offsets = np.indices((4,4,4)).reshape(3,-1).T @ stride
        ids = (cell @ stride)[:,None]+offsets
        _, cols = np.unique(ids.ravel(), return_inverse=True)
        data = np.einsum('ni,nj,nk->nijk', b[:,0], b[:,1], b[:,2])
        self.B = csr_matrix((data.ravel(), cols, np.arange(len(p)+1)*64))
        self.mass = self.B.T @ np.ones(len(p))

    def project(self, delta, active):
        support = self.B.T @ active.astype(float)
        controls = (self.B.T @ delta) / (support+.08*self.mass+1e-8)[:,None]
        return self.B @ controls


def displacement(p, surface, gap=.005):
    cp, tri, distance, region = closest_points_on_surface(p, surface)
    normal = surface.tri_normals[tri]
    signed = np.einsum('ij,ij->i',p-cp,normal)
    active = (distance<.046) & (signed<gap) & ~_on_open_boundary(surface,tri,region)
    return normal*np.where(active,np.minimum(gap-signed,.016),0)[:,None], active


def fit_cage(p, cage, surface, steps=4):
    v = p.copy()
    for _ in range(steps):
        d, active = displacement(v,surface)
        if not active.any():
            break
        v += cage.project(d,active)
        delta = v-p
        v = p+delta*np.minimum(1,.035/np.maximum(np.linalg.norm(delta,axis=1),1e-9))[:,None]
    return v


def bind(body, sw, p, names, xyz, group, old, conservative=False):
    """Piecewise bone envelopes modulated by a local surface weight field.
    Restrict surface queries to anatomical chains before interpolation.
    """
    index = {name:i for i,name in enumerate(names)}
    def joint(side, name):
        return index['J_Bip_'+side+'_'+name]
    hips = joint('C','Hips')
    spine = joint('C','Spine')
    chest = joint('C','Chest')
    top = index.get('J_Bip_C_UpperChest',chest)
    out = np.zeros((len(p),len(names)))
    y = p[:,1]
    central = np.ones(len(p))
    upper = group=='Chest'
    limb = 'Arm' if upper else 'Leg'
    for side, sign in [('L',1),('R',-1)]:
        a = joint(side,'Upper'+limb)
        e = joint(side,'Lower'+limb)
        end = joint(side,'Hand' if upper else 'Foot')
        length = np.linalg.norm(xyz[a]-xyz[e])
        axis = xyz[end]-xyz[a]
        if length<.08 or np.linalg.norm(axis)<.15:
            raise ValueError('degenerate limb')
        axis /= np.linalg.norm(axis)
        t = (p-xyz[a]) @ axis
        bend = (xyz[e]-xyz[a]) @ axis
        if upper:
            # At the armpit blend along both height and length, not by X alone.
            height = smooth((y-xyz[a,1]+.17)/.15)
            take = smooth((t+.06-.075*(1-height))/.145)*height
            take = np.maximum(take,smooth((t-.05)/.1)*smooth((y-xyz[a,1]+.26)/.13))
        else:
            hip_span = .23 if conservative else .184
            take = smooth((t+.075)/hip_span)*np.where(t>.135,(p[:,0]*sign>0),smooth((p[:,0]*sign+.028)/.056))
        use = take>0
        if not use.any():
            continue
        surface = (sw[:,a]+sw[:,e])>.45
        if surface.sum()<8:
            raise ValueError('missing limb surface')
        dist, ids = cKDTree(body[surface]).query(p[use],k=8)
        weights = 1/(dist**2+.015**2)
        ratio = sw[surface,e]/(sw[surface,a]+sw[surface,e])
        local = np.sum(weights*ratio[ids],axis=1)/weights.sum(1)
        width = .16 if upper else (.26 if conservative else .19)
        flex = smooth((t[use]-bend)/width+.5)
        flex += (.04 if conservative and not upper else .18)*(local-flex)*4*flex*(1-flex)
        out[use,a] = take[use]*(1-flex)
        out[use,e] = take[use]*flex
        central -= take
    central = np.clip(central,0,1)
    for lower,higher in [(hips,spine),(spine,chest),(chest,top)]:
        if lower==higher:
            continue
        u = smooth((y-xyz[lower,1])/max(.04,xyz[higher,1]-xyz[lower,1]))
        out[:,lower] += central*(1-u)
        central *= u
    out[:,top] += central
    if upper:
        # Preserve the authored armhole. Remove all non-arm influences distally.
        x = np.abs(p[:,0])
        elbow = abs(xyz[joint('L','LowerArm'),0])
        mix = smooth((x/elbow-.86)/.31)
        if conservative:
            mix = smooth((x/elbow-1.10)/.22)
        # Prevent leg, finger and contralateral leaks on the sleeve itself.
        for side, sign in [('L',1),('R',-1)]:
            sleeve = (p[:,0]*sign > .7*elbow) & (y > xyz[top,1]-.08)
            allowed = [joint(side,'UpperArm'),joint(side,'LowerArm'),top,chest]
            shoulder = index.get('J_Bip_'+side+'_Shoulder',top)
            mask = np.ones(len(names),bool)
            mask[allowed+[shoulder]] = False
            old = old.copy()
            leak = old[np.ix_(sleeve,mask)].sum(1)
            old[np.ix_(sleeve,mask)] = 0
            old[sleeve,top] += leak*(x[sleeve]<elbow)
            old[sleeve,joint(side,'LowerArm')] += leak*(x[sleeve]>=elbow)
        out = old*(1-mix[:,None])+out*mix[:,None]
    return out/out.sum(1,keepdims=True)




def corrective_delta(v, cage, blend, surface):
    """Gather post-skin collision constraints in posed space. Pull them back
    through damped inverse LBS. Smooth on the same material-space cage.
    """
    linear = blend[:,:3,:3]
    transpose = linear.transpose(0,2,1)
    system = transpose @ linear + .04*np.eye(3)
    delta = np.zeros_like(v)
    for _ in range(3):
        q = np.einsum('nij,nj->ni',linear,v+delta)+blend[:,:3,3]
        push, active = displacement(q,surface,.003)
        if not active.any():
            break
        back = np.linalg.solve(system, transpose @ push[...,None])[...,0]
        delta += cage.project(back,active)
        delta *= np.minimum(1,.018/np.maximum(np.linalg.norm(delta,axis=1),1e-9))[:,None]
    delta[np.linalg.norm(delta,axis=1)<.00015]=0
    return delta.astype(np.float32).astype(float)


def pose_keys(names, rest, modes, group):
    """Local joint deltas as xyzw. Root placement does not affect the driver."""
    from scipy.spatial.transform import Rotation
    limb = 'Arm' if group=='Chest' else 'Leg'
    joints = [names.index('J_Bip_'+side+'_'+part+limb)
              for side in ('L','R') for part in ('Upper','Lower')]
    keys = []
    for _, angles in modes:
        q = []
        for j in joints:
            basis = Rotation.from_matrix(rest[j,:3,:3])
            d = Rotation.from_euler('XYZ',angles.get(names[j],(0,0,0)),degrees=True)
            q.append((basis.inv()*d*basis).as_quat())
        keys.append(np.array(q))
    return joints, keys


def distance2(a,b):
    return float(np.maximum(0,1-np.sum(a*b,axis=1)**2).sum())

def hem_clearance(v, inner, cage):
    """Project a local hem band onto a smooth angular envelope of the belt.
    A radial shell is only meaningful for overlapping waist layers.
    """
    top = inner[:,1].max()
    ring = inner[inner[:,1] > top-.085]
    if len(ring)<24 or top<v[:,1].min() or top-v[:,1].min()>.22:
        return v
    center = np.median(ring[:,[0,2]],axis=0)
    def polar(x):
        d = x[:,[0,2]]-center
        r = np.linalg.norm(d,axis=1)
        return d/np.maximum(r[:,None],1e-6),r
    axis,r = polar(ring)
    direction,radius = polar(v)
    # Interpolate an outer support radius, weighted by angular proximity.
    _, ids = cKDTree(axis).query(direction,k=min(24,len(ring)))
    support = np.quantile(r[ids],.95,axis=1)
    amount = np.clip(support+.012-radius,0,.045)
    band = smooth((top+.065-v[:,1])/.065)
    active = (band>0)&(amount>0)
    d = np.zeros_like(v)
    d[:,[0,2]] = direction*(amount*band)[:,None]
    return v+cage.project(d,active)

def refine_distal(v, xyz, names, surface):
    """Finer local FFD for small-radius forearms. Restrict deformation to the
    cross-section so that resolving a wrist contact cannot shorten the sleeve."""
    out=v.copy()
    for side,sign in [('L',1),('R',-1)]:
        elbow=xyz[names.index('J_Bip_'+side+'_LowerArm')]
        wrist=xyz[names.index('J_Bip_'+side+'_Hand')]
        axis=wrist-elbow
        axis=axis/np.linalg.norm(axis)
        t=(v-elbow)@axis
        use=(t>0)&(v[:,0]*sign>0)&(abs(v[:,1]-elbow[1])<.15)
        if use.sum()<16:continue
        base=v[use]
        q=base.copy()
        local=Cage(base,.016)
        for _ in range(5):
            d,active=displacement(q,surface,.004)
            if not active.any():break
            push=local.project(d,active)
            push-=np.outer(push@axis,axis)
            q+=push
        shift=q-base
        strength=smooth(t[use]/.055)*np.minimum(1,.018/np.maximum(np.linalg.norm(shift,axis=1),1e-8))
        out[use]+=shift*strength[:,None]
    return out

