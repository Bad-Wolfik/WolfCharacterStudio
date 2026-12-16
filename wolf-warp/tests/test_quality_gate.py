"""Run from the project: python -m unittest discover -s wolf-warp/tests -p test_quality_gate.py -v."""
import sys,unittest
from pathlib import Path
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from triangle_check import BVH,TriangleCheck,self_crossings,triangle_hits
from fit_quality import geometry_check,area_stats

class GeometryGate(unittest.TestCase):
    def setUp(self):
        self.v=np.array([[0,0,0],[1,0,0],[0,1,0],[.2,.2,1],[.5,.2,1],[.2,.5,1]],float)
        self.f=np.array([[0,1,2],[3,4,5]])
    def test_coplanar_overlap_and_disjoint(self):
        a=self.v[self.f[:1]];b=self.v[self.f[1:]].copy();b[:,:,2]=0
        self.assertTrue(triangle_hits(a,b)[0]);self.assertFalse(triangle_hits(a,b+np.array([2,0,0]))[0])
    def test_noncoplanar(self):
        a=self.v[self.f[:1]];b=np.array([[[.2,.2,-1],[.2,.2,1],[.2,.5,0]]]);self.assertTrue(triangle_hits(a,b)[0])
    def test_unknown_not_success(self):
        b=self.v.copy();b[3:,2]=0
        self.assertIsNone(self_crossings(b,self.f,budget_limit=0));ok,report=geometry_check(b,self.v,self.f,None);self.assertFalse(ok);self.assertIn('self check incomplete',report['reasons'])
    def test_new_self_intersection_rejected(self):
        self.assertEqual(self_crossings(self.v,self.f),0);b=self.v.copy();b[3:,2]=0
        self.assertEqual(self_crossings(b,self.f,reference=self.v),2);ok,report=geometry_check(b,self.v,self.f,0);self.assertFalse(ok);self.assertIn('self intersections increased',report['reasons'])
    def test_uv_duplicate_seam_not_counted(self):
        v=np.array([[0,0,0],[1,0,0],[0,1,0],[1,0,0],[0,1,0],[1,1,0]],float)
        self.assertEqual(self_crossings(v,self.f),0)
    def test_adjacency_fixed_after_deformation(self):
        v=np.array([[0,0,0],[1,0,0],[0,1,0],[0,0,0],[1,0,0],[1,-1,0]],float);b=v.copy();b[3:]+=np.array([0,.1,0])
        self.assertEqual(self_crossings(b,self.f,reference=v),0);self.assertEqual(self_crossings(b,self.f),2)
    def test_reversed_and_collapsed(self):
        v=self.v.copy();v[[1,2]]=v[[2,1]];self.assertEqual(area_stats(v,self.v,self.f)['reversed'],1)
        v=self.v.copy();v[1]=v[0];self.assertEqual(area_stats(v,self.v,self.f)['collapsed'],1)
    def test_bvh_pairs_against_brute_force(self):
        rng=np.random.default_rng(42);t=rng.uniform(-1,1,(75,3,3));tree=BVH(t);pairs=[]
        for a,b in tree.pairs(tree,True):pairs.extend(tuple(sorted((int(i),int(j)))) for i,j in zip(a,b))
        lo=t.min(1);hi=t.max(1);truth={(i,j) for i in range(len(t)) for j in range(i+1,len(t)) if np.all(lo[i]<=hi[j]+1e-8) and np.all(hi[i]>=lo[j]-1e-8)}
        self.assertEqual(len(pairs),len(set(pairs)));self.assertEqual(set(pairs),truth)
        p=t.reshape(-1,3);f=np.arange(len(p)).reshape(-1,3);a,b=np.triu_indices(len(t),1);h=triangle_hits(t[a],t[b]);self.assertEqual(self_crossings(p,f),len(np.unique(np.r_[a[h],b[h]])))
    def test_body_count(self):
        b=self.v.copy();b[3:,2]=0;self.assertEqual(TriangleCheck(b[:3],np.array([[0,1,2]])).count(b[3:],np.array([[0,1,2]])),1)
if __name__=='__main__':unittest.main()
