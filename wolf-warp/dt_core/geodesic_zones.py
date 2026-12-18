"""Experimental topology-aware limb weights; never modifies mesh or bind data."""
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components, dijkstra


def geodesic_distances(vertices, faces, seeds):
    import igl
    v = np.ascontiguousarray(vertices, dtype=np.float64)
    f = np.ascontiguousarray(faces, dtype=np.int64)
    s = np.asarray(seeds, dtype=np.int64)
    empty = np.empty(0, dtype=np.int64)
    return np.asarray(igl.exact_geodesic(
        v, f, s, empty, np.arange(len(v), dtype=np.int64), empty
    )).reshape(-1)


def smooth(t):
    t = np.clip(t, 0., 1.)
    return t*t*(3-2*t)


def topology_candidate(vertices, faces, weights, names, xyz, group):
    """Return optional weight candidate and diagnostic; input in common bind space.

    The limb seeds are located geometrically, then partitioned on the welded
    garment surface. The distal blend is conservative: no torso/hip reassignment,
    no hand/finger weights on sleeves, no opposite-leg weights on distal pants.
    Unsupported topology/rigs are skipped. The caller must validate posed meshes.
    """
    from fit import welded
    info = {"method": "geodesic", "group": group, "status": "skipped"}
    def skip(reason):
        info["reason"] = reason
        return None, info
    if group not in ("Chest", "Waist"):
        return skip("unsupported garment")
    weights = np.asarray(weights, float)
    xyz = np.asarray(xyz, float)
    vertices = np.asarray(vertices, float)
    if (weights.shape != (len(vertices), len(names)) or xyz.shape != (len(names), 3)
            or not np.isfinite(xyz).all() or not np.isfinite(weights).all()
            or np.any(weights < 0) or not np.allclose(weights.sum(1), 1, atol=1e-5)):
        return skip("invalid input")
    parts = ("UpperArm", "LowerArm", "Hand") if group == "Chest" else ("UpperLeg", "LowerLeg", "Foot")
    root = "J_Bip_C_Chest" if group == "Chest" else "J_Bip_C_Hips"
    lookup = {name:i for i,name in enumerate(names)}
    required = [root] + ["J_Bip_"+s+"_"+p for s in ("L","R") for p in parts]
    if not all(n in lookup for n in required):
        return skip("unsupported rig names")
    v, f, inverse = welded(vertices, faces)
    edges, counts = np.unique(np.sort(np.concatenate(
        [f[:, [0,1]], f[:, [1,2]], f[:, [2,0]]]), axis=1), axis=0, return_counts=True)
    lengths = np.linalg.norm(v[edges[:,0]] - v[edges[:,1]], axis=1)
    a, b = edges.T
    graph = coo_matrix((np.r_[lengths,lengths], (np.r_[a,b], np.r_[b,a])),
                       shape=(len(v),len(v))).tocsr()
    if connected_components(graph, directed=False, return_labels=False) != 1:
        return skip("disconnected welded garment")
    chains, seeds = [], []
    for side in ("L","R"):
        a,e,c = [lookup["J_Bip_"+side+"_"+p] for p in parts]
        upper = np.linalg.norm(xyz[e]-xyz[a])
        lower = np.linalg.norm(xyz[c]-xyz[e])
        length = upper+lower
        if min(upper,lower) < .02:
            return skip("degenerate bone chain")
        midpoint = (xyz[e]+xyz[c])*.5
        dist = np.linalg.norm(v-midpoint, axis=1)
        seed = int(np.argmin(dist))
        if dist[seed] > min(.12, length*.27):
            return skip("distal anchor too far (short garment or poor fit)")
        chains.append((a,e,c,upper,lower))
        seeds.append(seed)
    seeds.append(int(np.argmin(np.linalg.norm(v-xyz[lookup[root]], axis=1))))
    if len(set(seeds)) != 3:
        return skip("ambiguous anchors")
    # Edge-graph distances are a portable approximation, not exact geodesics.
    try:
        if np.any(counts > 2):
            raise ValueError("non-manifold edges")
        fields = np.stack([geodesic_distances(v,f,[s]) for s in seeds])
        if not np.isfinite(fields).all() or np.any(fields < -1e-8):
            raise ValueError("invalid exact distances")
        backend = "libigl-exact"
    except (ImportError, ValueError, RuntimeError) as exc:
        fields = dijkstra(graph, directed=False, indices=seeds)
        backend = "scipy-edge-graph"
        info["fallback_reason"] = str(exc)
    if not np.isfinite(fields).all():
        return skip("non-finite geodesics")
    d = fields[:,inverse]
    result = weights.copy()
    affected = []
    for i,(a,e,c,upper,lower) in enumerate(chains):
        length = upper+lower
        other = np.minimum(d[1-i], d[2])
        mix = smooth((other-d[i]) / (.23*length))
        # Local bone-chain projection only limits the transition near the
        # shoulder/hip; topology, not world X/Y, decides which limb owns it.
        p0,p1,p2 = xyz[[a,e,c]]
        u0=(p1-p0)/upper; u1=(p2-p1)/lower
        t0=np.clip((vertices-p0)@u0,0,upper)
        t1=np.clip((vertices-p1)@u1,0,lower)
        r0=np.linalg.norm(vertices-p0-t0[:,None]*u0,axis=1)
        r1=np.linalg.norm(vertices-p1-t1[:,None]*u1,axis=1)
        along=np.where(r0<=r1,t0,upper+t1)
        mix *= smooth((along-.32*length)/(.23*length))
        allowed = [a,e] if group=="Chest" else [a,e,c]
        goal = np.zeros_like(weights)
        total = weights[:,allowed].sum(1)
        ok = total > .1
        goal[np.ix_(ok,allowed)] = weights[np.ix_(ok,allowed)]/total[ok,None]
        # If trusted limb weights are absent, do not invent a binding.
        mix[~ok] = 0
        result += (goal-weights)*mix[:,None]
        affected.append(int((mix>.01).sum()))
    result = np.maximum(result,0)
    result /= result.sum(1,keepdims=True)
    changed=int((np.abs(result-weights).sum(1)>.02).sum())
    info.update(backend=backend, anchors=seeds, affected=affected, changed=changed,
                status="candidate" if changed else "skipped")
    if not changed:
        info["reason"]="no meaningful weight changes"
    return (result if changed else None), info


if __name__ == "__main__":
    v = [[0,0,0],[1,0,0],[1,1,0],[0,1,0]]
    f = [[0,1,2],[0,2,3]]
    assert np.isclose(geodesic_distances(v,f,[1])[3],np.sqrt(2))
    print("GEODESIC TEST PASS")
