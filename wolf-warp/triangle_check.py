"""Bounded AABB BVH broad phase, with triangle SAT narrow phase.
Counts unique touching/crossing triangles; not a containment test. None means
that the check did not complete. Adjacency comes from fixed reference positions.
"""
import numpy as np

EPS=1e-8

def triangle_hits(a,b):
    # Separating axis test. Include the in-plane edge normals for coplanar
    # triangles, where the normal/cross-edge axes alone are insufficient.
    ae=np.roll(a,-1,axis=1)-a; be=np.roll(b,-1,axis=1)-b
    na=np.cross(ae[:,0],ae[:,1]); nb=np.cross(be[:,0],be[:,1])
    live=(np.linalg.norm(na,axis=1)>1e-14)&(np.linalg.norm(nb,axis=1)>1e-14)
    axes=[na,nb]+[np.cross(ae[:,i],be[:,j]) for i in range(3) for j in range(3)]
    axes += [np.cross(na,ae[:,i]) for i in range(3)] + [np.cross(nb,be[:,i]) for i in range(3)]
    # Relative coordinates avoid cancellation on large translations.
    b=b-a[:,:1];a=a-a[:,:1]
    for ax in axes:
        length=np.linalg.norm(ax,axis=1); good=length>1e-18
        unit=ax/np.maximum(length,1e-30)[:,None]
        pa=np.einsum('nki,ni->nk',a,unit);pb=np.einsum('nki,ni->nk',b,unit)
        live &= ~(good&((pa.max(1)<pb.min(1)-EPS)|(pb.max(1)<pa.min(1)-EPS)))
        if not live.any():break
    return live

class BVH:
    def __init__(self,t,leaf_size=8):
        self.t=np.asarray(t,float); self.lo=self.t.min(1);self.hi=self.t.max(1)
        center=(self.lo+self.hi)*.5
        lows=[]; highs=[]; children=[]; leaves=[]; sizes=[]
        def build(ids):
            i=len(lows);lows.append(self.lo[ids].min(0));highs.append(self.hi[ids].max(0));children.append([-1,-1]);sizes.append(len(ids));leaves.append(np.full(leaf_size,-1,dtype=np.int64))
            if len(ids)<=leaf_size:leaves[i][:len(ids)]=ids
            else:
                ax=np.argmax(np.ptp(center[ids],axis=0));k=len(ids)//2
                ids=ids[np.argpartition(center[ids,ax],k)];children[i]=[build(ids[:k]),build(ids[k:])]
            return i
        build(np.arange(len(t)));self.lower=np.array(lows);self.upper=np.array(highs);self.children=np.array(children);self.leaves=np.array(leaves);self.sizes=np.array(sizes)

    def pairs(self,other,same=False):
        # Batch tree traversal. In self mode identical nodes are split into
        # LL, LR, RR (not RL); each unordered triangle pair appears once.
        todo=[(np.array([0]),np.array([0]))]
        while todo:
            x,y=todo.pop()
            for k in range(0,len(x),8192):
                i=x[k:k+8192];j=y[k:k+8192]
                ok=((self.lower[i]<=other.upper[j]+EPS)&(self.upper[i]>=other.lower[j]-EPS)).all(1);i=i[ok];j=j[ok]
                if not len(i):continue
                il=self.children[i,0]<0;jl=other.children[j,0]<0
                both=il&jl
                if both.any():
                    ii=i[both];jj=j[both];a=np.broadcast_to(self.leaves[ii,:,None],(len(ii),self.leaves.shape[1],other.leaves.shape[1]));b=np.broadcast_to(other.leaves[jj,None,:],a.shape)
                    valid=(a>=0)&(b>=0)
                    if same:valid &= ((ii!=jj)[:,None,None]|(a<b))
                    a=a[valid];b=b[valid]
                    ok=((self.lo[a]<=other.hi[b]+EPS)&(self.hi[a]>=other.lo[b]-EPS)).all(1)
                    yield a[ok],b[ok]
                equal=(i==j)&(~il)&(~jl) if same else np.zeros(len(i),bool)
                if equal.any():
                    c=self.children[i[equal]];todo.append((np.r_[c[:,0],c[:,0],c[:,1]],np.r_[c[:,0],c[:,1],c[:,1]]))
                split=(~il)&(~both)&(~equal)&(jl|(self.sizes[i]>=other.sizes[j]));other_split=(~both)&(~equal)&(~split)
                if split.any():todo.append((self.children[i[split]].ravel(),np.repeat(j[split],2)))
                if other_split.any():todo.append((np.repeat(i[other_split],2),other.children[j[other_split]].ravel()))

def count_pairs(a,b,same=False,adj=None,budget_limit=3_000_000):
    hits=np.zeros(len(a.t),bool);budget=0
    for i,j in a.pairs(b,same):
        if adj is not None:
            ok=~(adj[i,:,None]==adj[j,None,:]).any(axis=(1,2));i=i[ok];j=j[ok]
        budget+=len(i)
        if budget>budget_limit:return None
        for k in range(0,len(i),16384):
            x=i[k:k+16384];y=j[k:k+16384];h=triangle_hits(a.t[x],b.t[y]);hits[x[h]]=True
            if same:hits[y[h]]=True
    return int(hits.sum())

class TriangleCheck:
    def __init__(self,body,faces):self.bvh=BVH(body[faces])
    def count(self,vertices,faces):return count_pairs(BVH(vertices[faces]),self.bvh,budget_limit=8_000_000)

def self_crossings(vertices,faces,budget_limit=3_000_000,reference=None):
    vertices=np.asarray(vertices,float);faces=np.asarray(faces,int)
    if not len(faces):return None
    if not np.isfinite(vertices).all():return None
    ref=vertices if reference is None else np.asarray(reference,float)
    _,adj=np.unique(np.round(ref,6),axis=0,return_inverse=True)
    tree=BVH(vertices[faces]);return count_pairs(tree,tree,True,adj[faces],budget_limit)
