"""Wolf adapter for Chameleon Warp's original surface/collision module.
Rest-space local correction, not the full Refit solver or cloth simulation.
"""
import numpy as np
from dt_core.surface import build_surface, closest_points_on_surface, _on_open_boundary
from dt_core.collision import signed_offset


def _smoothstep(t):
    t = np.clip(t, 0., 1.)
    return t*t*(3.-2.*t)


def _prefit_knit(body, garment):
    # The MakeHuman fisherman sweater in Wolf 0.7 was imported with an
    # undersized torso. Expand the torso smoothly, keeping the outer sleeves
    # stationary. Coordinates in metres, in the same authored T-pose.
    arm_y = body[np.abs(body[:,0]) > .23, 1]
    if len(arm_y) < 20:
        return garment.copy()
    arm_low = np.quantile(arm_y, .02)
    x, y, z = garment.T
    w = (1.-_smoothstep((y-(arm_low-.07))/.12)) * (1.-_smoothstep((np.abs(x)-.13)/.09))
    out = garment.copy()
    out[:,0] *= 1.+.7*w
    out[:,2] += w*(.035+.2*z)
    return out


def correct(body, faces, garment, prefit=False):
    body = np.asarray(body, dtype=np.float64).reshape(-1, 3)
    garment = np.asarray(garment, dtype=np.float64).reshape(-1, 3)
    raw_faces = np.asarray(faces)
    if raw_faces.dtype.kind not in 'iu':
        raise ValueError('Indices must be integers')
    faces = raw_faces.astype(np.int64).reshape(-1, 3)
    if not (4 <= len(body) <= 30000 and 4 <= len(faces) <= 80000 and 1 <= len(garment) <= 40000):
        raise ValueError('Unsupported mesh size')
    if not np.isfinite(body).all() or not np.isfinite(garment).all() or np.abs(body).max() > 5 or np.abs(garment).max() > 5:
        raise ValueError('Invalid rest-space coordinates')
    if faces.min() < 0 or faces.max() >= len(body):
        raise ValueError('Invalid triangle indices')
    # Weld duplicate UV seam positions only for the collision reference; preserve garment ordering.
    _, ids, inv = np.unique(np.round(body, 6), axis=0, return_index=True, return_inverse=True)
    v = body[ids]; f = inv[faces]
    f = f[(f[:,0]!=f[:,1]) & (f[:,1]!=f[:,2]) & (f[:,2]!=f[:,0])]
    area = np.linalg.norm(np.cross(v[f[:,1]]-v[f[:,0]], v[f[:,2]]-v[f[:,0]]), axis=1)
    f = f[area > 1e-12]
    if len(f)<4: raise ValueError('Degenerate body')
    volume = np.einsum('ij,ij->i',v[f[:,0]],np.cross(v[f[:,1]],v[f[:,2]])).sum()/6
    if volume <= 1e-7: raise ValueError('Body normals are not outward-facing')
    surf = build_surface(v, f)
    _,_,before = signed_offset(garment,surf)
    bad0=int((before<-.001).sum())
    def local_pass(start):
        result=start.copy()
        for _ in range(3):
            cp, tri, dist, reg = closest_points_on_surface(result,surf)
            n=surf.tri_normals[tri]
            signed=np.einsum('ij,ij->i',result-cp,n)
            ok=(signed < -.0005)&(dist <= .035)&(~_on_open_boundary(surf,tri,reg))
            proposed=cp+n*.002
            ok &= np.linalg.norm(proposed-start,axis=1)<=.025
            if not ok.any(): break
            result[ok]=proposed[ok]
        _,_,after=signed_offset(result,surf)
        return result,int((after<-.001).sum())
    result,bad1=local_pass(garment)
    used=False
    prefit_bad=None
    prefit_mm=0.
    local_mm=float(np.linalg.norm(result-garment,axis=1).max())*1000
    # Only the specifically identified knit asset and neutral fit controls
    # are eligible. Compare with standard Warp and keep the better result.
    if prefit and bad1 > 0:
        expanded=_prefit_knit(body,garment)
        _,_,expanded_signed=signed_offset(expanded,surf)
        candidate,n=local_pass(expanded)
        if n < bad1 and n <= bad0:
            result,bad1=candidate,n
            used=True
            prefit_bad=int((expanded_signed<-.001).sum())
            prefit_mm=float(np.linalg.norm(expanded-garment,axis=1).max())*1000
            local_mm=float(np.linalg.norm(candidate-expanded,axis=1).max())*1000
    if bad1>bad0:
        result=garment.copy(); bad1=bad0; used=False; prefit_bad=None; prefit_mm=0.; local_mm=0.
    moves=np.linalg.norm(result-garment,axis=1)
    return result, dict(before=bad0,after=bad1,moved=int((moves>1e-7).sum()),max_mm=round(float(moves.max())*1000,2),prefit=used,prefit_bad=prefit_bad,prefit_max_mm=round(prefit_mm,2),local_max_mm=round(local_mm,2))
