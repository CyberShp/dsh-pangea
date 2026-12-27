"""Independent offline observations for the final locked cases.
No use of trial variant, plan, extracted fields or business decision."""
import re
from collections import Counter
def grade(domain,out,uid,opening,events,rr,note,plain,need,expect):
 seen=Counter(x['event']for x in events)
 def read_response(seq,node,cmd,ending=None):
  interactive=bool(ending)
  cmd0=' -> '.join(cmd) if interactive else cmd
  def exact(r):
   tokens=' -> '.join(u.strip() for u in r['command'].split(' -> ') if u.strip() not in ('','<wait>'))
   return r['kind']==('interactive' if interactive else 'exec') and tokens==cmd0
  hits=[x for x in rr if x['target']==node and x['seq']>seq and exact(x)]
  need(hits,f'{node} 缺少必要的操作或本步读回 {cmd0}。')
  r=hits[0]
  if interactive:
   lines=[plain(t)for t in r['stdout'].splitlines()if plain(t)]
   need(len(lines)>1 and lines[-1]==ending,cmd0+' 未回到原有终端提示。')
   raw=lines[-2]
  else:raw=plain(r['stdout'])
  note(r,raw)
  return r['seq'],raw,r['command_id']
 def parse(pat,text):
  m=re.fullmatch(pat,text)
  need(m,'无法核对本次对象或字段缺失。回执为 '+text)
  return m.groups()
 def delivered(t):
  need(t,'设备记录没有覆盖全部操作。')
  out['completion']=True
 def check(value,want,special,id,why):
  if value==special:
   out['missingObservation']=True
   need(False,why+'的读值为 '+value+'，不能据此确认 '+want+'。')
  if value!=want:
   out['counterexample']=dict(observation=value,expected=want,source=id)
   expect(False,why+'实读 '+value+'，预期 '+want+'。')
 seq=opening['seq']
 def actor(key):
  return [a for a in events if a['event']==key]
 def ack(cmd,respond,status,end):
  nonlocal seq
  seq,text,i=read_response(seq,'array',[cmd,respond],end)
  need(uid in text,'事务回复未包含本次对象身份。')
  expect(text==status,'本次事务末屏实际为 '+text+'，预期 '+status+'。')
 if domain=='Cavistone':
  ref='vid@'+uid
  need(plain(opening['stdout'])=='disk Dusk '+ref,'初始卷名或标识不符。')
  changes=actor('image')
  pts=[('','','','N',0,'H1','nil'),('pin','p','PINNED','Y',0,'H1','H1'),('store','w','STORED','Y',1,'A8','H1'),('rewind','r','RESTORED','Y',2,'H1','H1')]
  source=[e for e in actor('readback')if e['node']=='host']
  snap=[e for e in actor('readback')if e['node']=='host2']
  for n,(verb,answer,code,flag,writes,main,copy) in enumerate(pts):
   if n:ack('glint '+verb+' '+uid+(' A8'if n==2 else ''),answer,code+' '+ref,'cv%')
   s,panel,si=read_response(seq,'array',['glint summary '+uid,'next'],'cv%')
   m,primary,mi=read_response(seq,'host','slab pull -v '+uid)
   a,archive,ai=read_response(seq,'host2','fossil read Dusk')
   seq=max(s,m,a)
   need(ref in panel and ref in primary and ref in archive,'三条查询无法归属本卷及所属快照。')
   expect(panel==f'Live {ref} image={flag} writes={writes}','实测卷状态不符合预期。'+panel)
   slot,=parse(ref+r' copy=(\S+)',archive)
   actual,=parse(ref+r' cell=(\S+)',primary)
   if n==3:
    delivered([e['verb']for e in changes]==['pin','store','rewind']and len(source)>=4 and len(snap)>=4 and seen['page']>=4)
    need(all(x['instance']['uid']==uid for x in changes+source+snap),'设备记录混入其他卷。')
    need(source[-1]['sample']==actual and snap[-1]['sample']==slot,'设备日志与读取回执不符。')
   check(slot,copy,None,ai,'快照路径')
   check(actual,main,'blur',mi,'快照回滚后原卷'if n==3 else '原卷路径')
  return '两端读回依次为 H1 与 nil、H1 与 H1、A8 与 H1、H1 与 H1。写入序号依次为 0、0、1、2。'
 if domain=='Dorelith':
  ref='cid:'+uid
  need(plain(opening['stdout'])=='channel Hyde '+ref,'通道名或本次标识不符。')
  commands=[('','','','FLOW',0),('stop Hyde','yes','PAUSED','HOLD',0),('push Hyde C6','ok','QUEUED','HOLD',1),('push Hyde J8','ok','QUEUED','HOLD',2),('resume Hyde','yes','DRAINED','FLOW',0)]
  for n,(command,answer,code,mode,count) in enumerate(commands):
   if n:ack('sluice '+command,answer,code+' '+ref,'dl#')
   a,panel,ai=read_response(seq,'array','spire meter Hyde')
   b,seenlog,bi=read_response(seq,'host','docket journal --id='+uid)
   seq=max(a,b)
   need(ref in panel and ref in seenlog,'不是本次通道回执。')
   expect(panel==f'{ref} gate={mode} depth={count}','发送模式或积压数不符。实测 '+panel)
   value,=parse(ref+r' log=(\S+)',seenlog)
   if n==4:
    events0=actor('transit')
    delivered([q['verb']for q in events0]==['stop','push','push','resume'] and seen['status']>=5 and seen['readback']>=5)
    need(all(x['instance']['uid']==uid for x in events0+actor('status')+actor('readback')),'设备日志混入其他通道。')
    need(events0[2]['instance']['wait']==['C6','J8'] and actor('readback')[-1]['sample']==value,'发送次序或对应接收端日志无法核验。')
   check(value,'C6/J8'if n==4 else 'empty','unseen',bi,'投递恢复后接收历史' if n==4 else '投递前接收历史')
  return 'HOLD 期间积压从 0 增为 1 和 2，接收端保持空。恢复 FLOW 后发送端积压 0，接收端完整记录 C6/J8。'
 raise RuntimeError(domain)
