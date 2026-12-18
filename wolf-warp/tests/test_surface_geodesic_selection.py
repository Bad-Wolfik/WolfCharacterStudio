import sys
import unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from pose_fit import prefer_topology_variant

class Selection(unittest.TestCase):
    def setUp(self):
        self.base=[dict(pose='rest',contacts=10,self=2,collapsed=3,expanded=4),dict(pose='raise',contacts=20,self=3,collapsed=4,expanded=5)]
    def test_strict_improvement(self):
        improved=[dict(x) for x in self.base]
        improved[1]['contacts']-=1
        self.assertTrue(prefer_topology_variant(1,self.base,.9,improved))
    def test_no_regression_in_any_pose(self):
        for key in ('contacts','self','collapsed','expanded'):
            with self.subTest(key=key):
                worse=[dict(x) for x in self.base]
                worse[1][key]+=1
                self.assertFalse(prefer_topology_variant(1,self.base,.9,worse))
    def test_reject_invalid_or_incomplete(self):
        for loss in (1,2,float('nan')):
            self.assertFalse(prefer_topology_variant(1,self.base,loss,self.base))
        self.assertFalse(prefer_topology_variant(1,self.base,.9,self.base[:1]))
        invalid=[dict(x) for x in self.base];invalid[1]['self']=None
        self.assertFalse(prefer_topology_variant(1,self.base,.9,invalid))
        invalid=[dict(x) for x in self.base];invalid[1]['pose']='other'
        self.assertFalse(prefer_topology_variant(1,self.base,.9,invalid))
