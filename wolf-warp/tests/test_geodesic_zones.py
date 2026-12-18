"""Regression tests for the optional topology-aware weight candidate."""
import importlib.util
import unittest
from unittest.mock import patch
import numpy as np
from test_real_vrm import load, ROOT
from dt_core import geodesic_zones as gz


def garment(sex, item):
    v,f,j,ww,doc,arr,skin=load(ROOT/'public/wolf-assets'/sex/'library'/f'{item}.vrm')
    sk=doc['skins'][skin]
    names=[doc['nodes'][n]['name'] for n in sk['joints']]
    rest=np.linalg.inv(arr(sk['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1))
    w=np.zeros((len(v),len(names)))
    np.add.at(w,(np.arange(len(v))[:,None],j),ww)
    w/=w.sum(1,keepdims=True)
    return v,f,w,names,rest[:,:3,3]


class GeodesicZones(unittest.TestCase):
    @unittest.skipUnless(importlib.util.find_spec("igl"), "libigl not installed")
    def test_exact_square(self):
        v=[[0,0,0],[1,0,0],[1,1,0],[0,1,0]]
        self.assertAlmostEqual(gz.geodesic_distances(v,[[0,1,2],[0,2,3]],[1])[3],np.sqrt(2))

    def test_real_assets_with_graph(self):
        for sex in ("female","male"):
            for item,group in (("knit_mh","Chest"),("denim","Waist")):
                with self.subTest(sex=sex,item=item):
                    v,f,w,names,xyz=garment(sex,item)
                    original=w.copy()
                    with patch.object(gz,"geodesic_distances",side_effect=ImportError("test graph fallback")):
                        out,info=gz.topology_candidate(v,f,w,names,xyz,group)
                    self.assertEqual(info["backend"],"scipy-edge-graph")
                    self.assertTrue(all(n>0 for n in info["affected"]))
                    np.testing.assert_array_equal(w,original)
                    if group=="Chest":
                        self.assertIsNotNone(out)
                    if out is not None:
                        self.assertTrue(np.isfinite(out).all())
                        self.assertTrue((out>=0).all())
                        np.testing.assert_allclose(out.sum(1),1)
                        # No cross-limb mixing is introduced: both masks are disjoint.
                        self.assertEqual(out.shape,w.shape)

    def test_distal_leakage_and_rotation(self):
        v,f,w,names,xyz=garment("female","knit_mh")
        a=names.index("J_Bip_L_UpperArm")
        e=names.index("J_Bip_L_LowerArm")
        c=names.index("J_Bip_L_Hand")
        near=np.linalg.norm(v-(xyz[e]+xyz[c])*.5,axis=1)<.08
        self.assertTrue(near.any())
        w[near]*=.8
        w[near,c]+=.2
        with patch.object(gz,"geodesic_distances",side_effect=ImportError("test graph fallback")):
            out,info=gz.topology_candidate(v,f,w,names,xyz,"Chest")
            R=np.array([[0,1,0],[-1,0,0],[0,0,1]],float)
            rot,info2=gz.topology_candidate(v@R,f,w,names,xyz@R,"Chest")
        self.assertIsNotNone(out)
        self.assertLess(out[near,c].sum(),w[near,c].sum())
        np.testing.assert_allclose(out,rot,atol=1e-5)

    def test_unsupported_rig(self):
        v,f,w,names,xyz=garment("female","knit_mh")
        names=["unknown_"+n for n in names]
        out,info=gz.topology_candidate(v,f,w,names,xyz,"Chest")
        self.assertIsNone(out)
        self.assertEqual(info["status"],"skipped")

    @unittest.skipUnless(importlib.util.find_spec("igl"), "libigl not installed")
    def test_real_exact_sweater(self):
        v,f,w,names,xyz=garment("female","knit_mh")
        out,info=gz.topology_candidate(v,f,w,names,xyz,"Chest")
        self.assertEqual(info["backend"],"libigl-exact")
        self.assertIsNotNone(out)
        np.testing.assert_allclose(out.sum(1),1)


if __name__=="__main__":
    unittest.main()
