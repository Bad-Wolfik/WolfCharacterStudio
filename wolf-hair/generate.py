# SPDX-License-Identifier: GPL-3.0-or-later
"""Independent HairMesh CLI. Input: head JSON (bounds and reference OBJ); output OBJ and editable .hairmesh.
Original HairMesh core is distributed unmodified with its license and credits.
"""
import argparse,json,math,pathlib
from core.edit import new_project, addItem, makeCurve,newAnchor
from core.vec3 import Vec3
from core.model import Head
from core.headobj import box_frame
from core.walls import makeSurface
from core.rows import buildRowTables
from core.convert import convert_groups
from core.hairmesh_io import write_project
from core.meshdata import clean_mesh

def generate(head,style,out,length=1.0,volume=1.0):
    if not .85<=length<=1.35 or not 1<=volume<=1.2:raise ValueError("Length .85–1.35, volume 1–1.2")
    lo,hi=head['bounds']; cx=(lo[0]+hi[0])/2; top=hi[1]; cy=top-.121; cz=(lo[2]+hi[2])/2
    rx=.107; ry=.137; rz=(hi[2]-lo[2])*.5+.013
    p=new_project(style);p.S=box_frame(lo,hi);p.head=Head(id=p.uid,name='Wolf head reference',src={'ext':'obj','text':head['obj']});p.uid+=1
    p.settings.step=.008;p.settings.mergeTrunks=False;p.settings.proxy=False
    root=addItem(p,'group',None,{'name':'Wolf '+style,'color':'#4b3430'});p.settings.convChecked=[root.id]
    def point(theta,phi,lift=0):
        x=cx+(rx+lift)*volume*math.sin(theta)*math.sin(phi);y=cy+(ry+lift)*math.cos(theta);z=cz+(rz+lift)*volume*math.sin(theta)*math.cos(phi)
        return Vec3(x,y+max(0,cy-y)*(1-length) if theta>1.57 else y,z)
    # continuous cap; short at forehead, covers sides and back. Front is +Z.
    N=32;cap=[];pole=newAnchor(p,point(0,0))
    for i in range(N):
        phi=2*math.pi*i/N; back=(1-math.cos(phi))/2; side=abs(math.sin(phi))
        end=1.08+(.98 if style=='short' else 1.25)*back+.38*side
        c=makeCurve(p,root.id);c.anchors=[pole]+[newAnchor(p,point(end*k/7,phi)) for k in range(1,8)];cap.append(c)
    for i in range(N):
        s=makeSurface(p,cap[i],cap[(i+1)%N]);s.p.update(segs=1,bulge=.04)
    # overlapping stylised locks along the cap; front fringe sweeps to the right.
    for i in range(18):
        phi=2*math.pi*i/18;back=(1-math.cos(phi))/2;side=abs(math.sin(phi));end=1.24+(1.0 if style=='short' else 1.30)*back+.38*side
        if style=='bob':end+=.10*side
        group=addItem(p,'group',root.id,{'name':f'Lock {i+1:02d}'})
        curves=[];tipphi=phi+.22*(1-back);tip=point(min(end,2.52),tipphi,.018)
        if style=='bob' and back>.27: tip.y-=.045+.033*back
        anchor=newAnchor(p,tip)
        for col in [-1,0,1]:
            c=makeCurve(p,group.id);arr=[]
            for k in range(7):
                t=k/7;th=.18+(min(end,2.52)-.18)*t;ph=phi+.22*(1-back)*t+col*.15*(.35+.65*math.sin(math.pi*t));lift=.012+.012*math.sin(math.pi*t)+(0.009 if col==0 else 0)*math.sin(math.pi*t);q=point(th,ph,lift)
                if style=='bob' and back>.27:q.y-=(.045+.033*back)*t**3
                arr.append(newAnchor(p,q))
            c.anchors=arr+[anchor];curves.append(c)
        for a,b in zip(curves,curves[1:]):
            s=makeSurface(p,a,b);s.p.update(segs=2,bulge=.08)
    from core.scene import settle
    settle(p); T=buildRowTables(p).T; meshes=convert_groups(p,T,[root.id]);assert len(meshes)==1
    m=meshes[0].data;v,f,_=clean_mesh([q.toArray() for q in m.pos],m.faces)
    if len(v)<100 or len(f)<100:raise ValueError('Empty HairMesh output')
    # Auxiliary closed crown shell, separately generated to cover UV seams/poles.
    # The visible locks above are converted by HairMesh. Shell is intentionally
    # slightly underneath those locks, but outside the reference scalp.
    off=len(v);v.append(tuple(point(0,0,.002).toArray()));nr=24;ns=96
    for k in range(1,nr+1):
        for i in range(ns):
            ph=2*math.pi*i/ns;back=(1-math.cos(ph))/2;side=abs(math.sin(ph));end=min(2.42,1.08+(.98 if style=='short' else 1.25)*back+.38*side)
            v.append(tuple(point(end*k/nr,ph,.002).toArray()))
    for i in range(ns):f.append([off,off+1+i,off+1+(i+1)%ns])
    for k in range(nr-1):
        for i in range(ns):
            a=off+1+k*ns+i;b=off+1+k*ns+(i+1)%ns;f.append([a,a+ns,b+ns,b])

    out=pathlib.Path(out);out.parent.mkdir(parents=True,exist_ok=True)
    out.with_suffix('.obj').write_text(''.join(f'v {x:.8f} {y:.8f} {z:.8f}\n' for x,y,z in v)+''.join('f '+' '.join(str(i+1) for i in face)+'\n' for face in f),encoding='utf-8')
    write_project(str(out.with_suffix('.hairmesh')),p)
    print(style,len(v),len(f))
    return v,f
if __name__=='__main__':
    a=argparse.ArgumentParser();a.add_argument('head');a.add_argument('style',choices=['short','bob']);a.add_argument('output');a.add_argument('--length',type=float,default=1);a.add_argument('--volume',type=float,default=1);x=a.parse_args();generate(json.loads(pathlib.Path(x.head).read_text(encoding='utf-8')),x.style,x.output,x.length,x.volume)
