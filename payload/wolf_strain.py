"""Generate bounded PSD candidates from posed triangle strain. Units: metres."""
import numpy as np


def norm(x):
    return np.linalg.norm(x, axis=1)


def double_area(x, f):
    a,b,c = x[f].transpose(1,0,2)
    return norm(np.cross(b-a,c-a))


def proposals(rest, faces, posed, blend, delta, weld):
    # All triangles are selected geometrically, including those across UV splits.
    ref = double_area(rest, faces)
    use = ref > 1e-8
    ratio = double_area(posed, faces)/np.maximum(ref,1e-8)
    active = use & ((ratio > 1.95) | (ratio < .27))
    if not active.any():
        return
    f = faces[active]
    tri = posed[f]
    center = tri.mean(axis=1,keepdims=True)
    r = np.maximum(1e-6,ratio[active])
    scale = np.clip(np.sqrt(np.clip(r,.30,1.88)/r),.82,1.18)
    disp = (tri-center)*(scale-1)[:,None,None]
    # Solve one damped least-squares system for each welded vertex.
    idx = f.ravel()
    m = blend[idx,:3,:3]
    mt = m.transpose(0,2,1)
    groups, inv = np.unique(weld[idx],return_inverse=True)
    lhs = np.zeros((len(groups),3,3))
    rhs = np.zeros((len(groups),3,1))
    np.add.at(lhs,inv,mt@m)
    np.add.at(rhs,inv,mt@disp.reshape(-1,3,1))
    shift = np.linalg.solve(lhs+.04*np.eye(3),rhs)[:,:,0]
    shift *= np.minimum(1,.002/np.maximum(norm(shift),1e-10))[:,None]
    offset = np.zeros((int(weld.max())+1,3))
    offset[groups] = shift
    for factor in (1.,.4):
        trial = delta+factor*offset[weld]
        if np.max(norm(trial)) <= .018 and np.isfinite(trial).all():
            yield trial.astype(np.float32).astype(float)
