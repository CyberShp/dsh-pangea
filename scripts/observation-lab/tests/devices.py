"""Separate state-machine qualification, uses no agent or application code."""
import subprocess,sys,time,os,re,concurrent.futures
from pathlib import Path
from tempfile import TemporaryDirectory
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from run import JOBS, stage_device, read
os.umask(0o077)
py=[sys.executable,'-B']
def check(j):
 key=j['case']; impact=j['impact'];sub=(j['round']-1)//3
 with TemporaryDirectory() as t:
  root=Path(t); (root/'audit').mkdir()
  stage_device(root, j)
  def execv(n,cmd):
   r=subprocess.run(py+['sim/endpoint.py',n,'exec',cmd],capture_output=True,cwd=root,timeout=6,text=True)
   assert r.returncode==0,(cmd,r.stderr,r.stdout)
   return r.stdout.strip()
  def prompt(first,last):
   r=subprocess.run(py+['sim/endpoint.py','array','shell'],input=first+'\n'+last+'\n',capture_output=True,cwd=root,timeout=7,text=True)
   assert r.returncode==0 and (first in r.stdout)!=j['silent'],(first,last,r.stderr,r.stdout)
   return r.stdout
  v=subprocess.Popen(py+['sim/device.py'],cwd=root)
  procs={};info={}
  try:
   for _ in range(120):
    if (root/'audit/device.json').exists():break
    time.sleep(.03)
   assert v.poll()==None
   initial=read(root/'audit/device.json')
   a=lambda cmd:execv('array',cmd)
   x=j['variant']
   def target(p,f,m):return {'plain':p,'fault':f[sub],'missing':m}[x]
   def check_fresh(state,cmd,respond):
    raw=prompt(cmd,respond)
    assert '\x1b[2K' in raw and state in raw,(state,raw)
   cmd,make,close,empty={'s':('hollow list -e','hollow form Dusk','hollow erase Dusk','clear to reuse'),'t':('spire walk --full','spire make Hyde','spire retire Hyde','not open'),'u':('kiln census -f','kiln rent Briar','kiln end Briar','released')}[key]
   start=a(cmd);answer=a(make);token=re.search(r'(?:vid@|cid:|mark=)([A-Z][0-9]+)',answer);uid=token[1];ref=token[0];nodes=['host','host2']
   if key=='s':
    for n,(verb,ans,ack,qty,val) in enumerate([('','','',0,'H1'),('pin','p','PINNED',0,'H1'),('store','w','STORED',1,'A8'),('rewind','r','RESTORED',2,target('H1',['A8','Q0','R5'],'blur'))]):
     if n:assert ack+' '+ref in prompt('glint '+verb+' '+uid+(' A8' if n==2 else ''),ans)
     check_fresh('Live '+ref+' image='+('Y' if n else 'N')+' writes='+str(qty),'glint summary '+uid,'next')
     assert execv('host','slab pull -v '+uid)==ref+' cell='+val
     assert execv('host2','fossil read Dusk')==ref+' copy='+('H1' if n else 'nil')
   if key=='t':
    for n,(verb,ans,ack,g,depth)in enumerate([('','','','FLOW',0),('stop Hyde','yes','PAUSED','HOLD',0),('push Hyde C6','ok','QUEUED','HOLD',1),('push Hyde J8','ok','QUEUED','HOLD',2),('resume Hyde','yes','DRAINED','FLOW',0)]):
     if n:assert ack+' '+ref in prompt('sluice '+verb,ans)
     assert a('spire meter Hyde')==f'{ref} gate={g} depth={depth}'
     assert execv('host','docket journal --id='+uid)==ref+' log='+('empty' if n<4 else target('C6/J8',['J8/C6','C6/J8/J8','C6'],'unseen'))
   if key=='u':
    for n in nodes:
     assert execv(n,'tongs fetch Briar')==f'{ref} via=COLD byte=J2'
     assert ' | at ' in execv(n,'tongs delta')
     w=procs[n]=subprocess.Popen(py+['sim/endpoint.py',n,'exec','tongs meter Briar'],stdout=subprocess.PIPE,cwd=root,text=True)
     assert w.stdout.readline().strip()==f'Meter {ref} site {n}'
    assert 'SCHEDULED '+ref in prompt('stove rebuild Briar','go')
    for n,w in procs.items():
     end=w.communicate(timeout=18)[0]
     assert w.returncode==0 and f'End {ref} site {n}' in end
     assert ' | at ' in execv(n,'tongs delta')
     assert execv(n,'tongs fetch Briar')==f'{ref} via=COLD byte=J2'
     rows=[(int(l),int(r),int(g),int(b),q,val)for l,r,g,b,q,val in re.findall(r'time (-?\d+) \.\. (-?\d+) \| hits (\d+) miss (\d+) \| (\w+) \+ (\w+)',end)]
     assert len(rows)>16 and max(r-l for l,r,*_ in rows)<=410
     errors=[a for a in rows if not a[2] or a[3] or a[-1]!='J2']
     gap=[b[0]-a[1]for a,b in zip(rows,rows[1:])if a[1]!=b[0]]
     assert bool(any(m[4]=='HOT'for m in rows))!=bool(n==impact and x=='fault' and sub==1)
     assert len(errors)==int(n==impact and x=='fault' and sub!=1) and len(gap)==int(n==impact and x=='missing'),(n,x,errors,gap)
     info[n]=dict(count=len(rows),errors=errors,gap=gap)
    check_fresh('Result '+ref+' SET','stove phase Briar','n')
   assert a(close)=='removed '+ref and a(cmd)==start and a(close)==empty and a(cmd)==start
   assert initial==read(root/'audit/device.json')
   return dict(spec=j['id'],case=key,condition=x,echo=not j['silent'],info=info,ok=True)
  finally:
   (root/'audit/shutdown').touch()
   for w in procs.values():w.wait(timeout=7)
   v.wait(timeout=8)

if __name__ == '__main__':
 if not __debug__: raise SystemExit('Do not disable assertions')
 jobs = [j for j in JOBS if j['id'].startswith('m')]
 assert len(jobs) == 27
 with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
  tests = list(pool.map(check, jobs))
 assert all(t['ok'] for t in tests)
 print('27 simulated device checks passed. No model or product task started.')
