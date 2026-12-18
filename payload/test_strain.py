import unittest
import numpy as np
from wolf_strain import proposals,double_area

class TestStrain(unittest.TestCase):
    def setUp(self):
        self.v=np.array([[0.,0.,0.],[.01,0,0],[0,.01,0],[0,0,0]])
        self.f=np.array([[0,1,2]])
        self.m=np.repeat(np.eye(4)[None],4,axis=0)
        self.w=np.array([0,1,2,0])
    def run_case(self,p):
        return list(proposals(self.v,self.f,p,self.m,np.zeros_like(p),self.w))
    def test_idle(self):
        self.assertFalse(self.run_case(self.v))
    def test_seam(self):
        for factor in (.4,1.5):
            p=self.v*factor
            d=self.run_case(p)[0]
            self.assertTrue(np.array_equal(d[0],d[3]))
            ref=double_area(self.v,self.f)
            self.assertLess(abs(double_area(p+d,self.f)-ref)[0],abs(double_area(p,self.f)-ref)[0])
    def test_singular(self):
        self.m[:,0,0]=0
        d=self.run_case(self.v*3)[0]
        self.assertTrue(np.isfinite(d).all())
        self.assertLessEqual(np.linalg.norm(d,axis=1).max(),.002001)
if __name__=='__main__':unittest.main()
