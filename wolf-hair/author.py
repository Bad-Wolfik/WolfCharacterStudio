# SPDX-License-Identifier: GPL-3.0-or-later
"""Command-line authoring. HairMesh and Wolf communicate via OBJ files only."""
import pathlib,subprocess,sys,re,datetime
from generate import generate
import json
HERE=pathlib.Path(__file__).resolve().parent

def main():
 print('Wolf Hair authoring / HairMesh 1.2.0')
 sex=input('Base: female / male [female]: ').strip().lower() or 'female';style=input('Style: short / bob [short]: ').strip().lower() or 'short'
 if sex not in ('female','male') or style not in ('short','bob'):raise ValueError('Choose female/male and short/bob')
 length=float(input('Length (0.85–1.35) [1]: ').strip().replace(',','.') or 1);volume=float(input('Volume (1–1.20) [1]: ').strip().replace(',','.') or 1)
 color=input('Color #RRGGBB [#765045]: ').strip() or '#765045';
 if not re.fullmatch(r'#[0-9a-fA-F]{6}',color):raise ValueError('Invalid color')
 suffix=datetime.datetime.now().strftime('%y%m%d_%H%M%S');ident='hm_'+style+'_'+suffix
 label=input('Catalog name [Wolf '+style+']: ').strip() or ('Wolf '+style+' '+suffix);label=label[:80]
 out=HERE/'projects'/sex/ident;head=json.loads((HERE/'projects'/sex/'head.json').read_text(encoding='utf-8'));generate(head,style,out,length,volume)
 subprocess.run([sys.executable,str(HERE/'pack_hair.py'),sex,str(out.with_suffix('.obj')),ident,label,'--color',color],check=True)
 print('Saved:',out.with_suffix('.hairmesh'));print('Reload Wolf Studio to see the new item.')
if __name__=='__main__':main()
