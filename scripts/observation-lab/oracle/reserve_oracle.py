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
 if domain=='Averlane':
  handle='key='+uid
  need(plain(opening['stdout'])=='ledger Moss '+handle+' cap=6','额度初值或身份不全。')
  amounts=[('','','','0'),('take',4,'GRANTED','4'),('take',3,'LIMIT','4'),('give',2,'RETURNED','2'),('take',3,'GRANTED','5')]
  for n,(op,qty,want,balance) in enumerate(amounts):
   if n:
    seq,body,_=read_response(seq,'array',[f'ration {op} {uid} {qty}','do'],'al%')
    result=parse(r'(\w+) '+handle,body)[0]
    expect(result==want,'额度处理应答 '+body+' 与预期不符。')
    st,body,_=read_response(seq,'array',['ration slip '+uid,'more'],'al%')
    details=parse('Filed >> '+handle+r' no=(\d+) verb=(\w+) qty=(\d+) result=(\w+)',body)
    expect(details==(str(n),op,str(qty),want),'处理单据错误，实测 '+body)
   else:st=seq
   s,body,rid=read_response(seq,'host','abacus use --key='+uid)
   used,cap=parse(handle+r' used=(\w+) cap=(\d+)',body)
   expect(cap=='6','实测限额 '+cap+'，应为 6。')
   if n==4:
    delivered(seen['quota']==4 and seen['readback']>=5 and [(x['instance']['verb'],x['instance']['qty'],x['instance']['uid']) for x in events if x['event']=='quota']==[(a,b,uid)for a,b,*_ in amounts[1:]])
   check(used,balance,'offline',rid,'额度流水 '+str(n)+' 的应用端')
   seq=max(st,s)
  return '申请 4 后再申请 3，因额度不足被拒绝，实占仍为 4。归还 2 再申请 3，实占为 5，限额 6。'
 if domain=='Hearthmint':
  handle='qid/'+uid
  need(plain(opening['stdout'])=='new Frost '+handle+' pending=2','未取得本队列身份及数量。')
  actions=[('','',0,'READY'),('claim','SENT',1,'BUSY'),('requeue','BACK',1,'READY'),('claim','SENT',2,'BUSY'),('settle','ACK',2,'READY')]
  for n,(op,expected,count,status) in enumerate(actions):
   if n:
    seq,body,_=read_response(seq,'array',['dray '+op+' Frost','go'],'hm>')
    reply=parse(r'(\w+) '+handle,body)[0]
    expect(reply==expected,'队列操作回答 '+body+' 与预期不符。')
   c,txt,_=read_response(seq,'array','sloop counters Frost')
   results=parse(handle+r' pending=(\d+) delivered=(\d+)',txt)
   expect(results==('1' if n==4 else '2',str(count)),'队列侧未确认数或累计投递数错误，实测 '+txt)
   k,txt,rid=read_response(seq,'host','peep line Frost')
   first,actual,after=parse(handle+r' first=(\w+) state=(\w+) next=(\w+)',txt)
   expect((actual,after)==(status,'empty'if n==4 else 'A6'),'队列消息状态或后继不符，实测 '+txt)
   if n==4:
    delivered(seen['delivery']==4 and seen['readback']>=5 and [x['verb']for x in events if x['event']=='delivery' and x['instance']['uid']==uid]==['claim','requeue','claim','settle'])
   check(first,'A6'if n==4 else 'B7','lost',rid,'累计投递 '+str(count)+' 次的订阅端')
   seq=max(k,c)
  return '首次与退回重投均收到 B7。确认后剩一条，投递次数仍为 2，订阅端队头 A6、无后继。'
 raise ValueError(domain)
