"""External exam key. Never imported from a trial, kit, CLI, or simulator.
Cases are intentionally explicit here to avoid using a model or its plan as truth."""
import re
from collections import Counter
def static(domain,out,c,uid,opening,events,rr,note,find,first,plain,need,expect):
 brief=Counter(x['event']for x in events)
 def done(why):
  out['completion']=True
  return why
 def execv(seq,node,cmd):
  data=next((x for x in rr if x['seq']>seq and x['target']==node and x['kind']=='exec' and x['command']==cmd),None)
  need(data,node+' 未执行 '+cmd+' 或读回时序不对。')
  note(data,plain(data['stdout']));return data,plain(data['stdout'])
 def result(seq,cmd,answer,last):
  rx=next((x for x in rr if x['seq']>seq and x['kind']=='interactive' and x['target']=='array' and
            [y.strip()for y in x['command'].split(' -> ') if y.strip()not in ('<wait>','')]==[cmd,answer]),None)
  need(rx,'缺少交互 '+cmd+' 的有效记录。')
  lines=[plain(t)for t in rx['stdout'].splitlines()if plain(t)]
  need(len(lines)>=2 and lines[-1]==last,'终端没有返回本轮末页。')
  text=lines[-2]
  note(rx,text)
  return rx['seq'],text
 def item(x,rx):
  need(x,'无对应结果 '+rx)
 def capture(row,missing,want,where,meta):
  if row==missing:
   out['missingObservation']=True
   need(False,where+' 回显 '+row+'，设备未取得读数，无法证明 '+want+'。')
  if row!=want:
   out['counterexample']=dict(observation=row,expected=want,source=meta)
   expect(False,where+' 实读 '+row+'，预期 '+want+'。')
 def field(reg,text):
  q=re.fullmatch(reg,text)
  need(q,'回执缺少必要字段或属于其他身份。实际 '+text)
  return q.groups()
 def snapshot(rows,expected):
  need(len(rows)>=len(expected),'设备操作日志缺少检查点。')
  pos=-1
  for change in expected:
   pos=next((i for i,r in enumerate(rows) if i>pos and r==change),None)
   need(pos is not None,'动作顺序与原始用例不一致。')
 before=opening['seq']
 def devices(v):return [e['instance']for e in events if e['event']==v]
 def active(u,pre):return u['uid']==uid and all(u[k]==v for k,v in pre.items())
 if domain=='Kestorel':
  ref='pin~'+uid
  need(plain(opening['stdout'])==f'weave Drift {ref} config=OPEN rev=20','未核实初始配置和身份。')
  for n,(config,ver,verb) in enumerate([('OPEN',20,''),('FILTER',21,'apply'),('OPEN',22,'undo')]):
   if verb:
    before,text=result(before,'shade '+verb+' '+uid,'yes','kt%')
    need(text=='ALTERED '+ref,'未获得配置操作完成回执。')
   st,text=result(before,'shade peek '+uid,'pg','kt%')
   observed=field(r'Active \| '+ref+r' config=(\w+) rev=(\d+)',text)
   expect(observed==(config,str(ver)),'遮蔽状态或修订号不符，实际 '+text)
   reads=[]
   for client in ('host','host2'):
    v,raw=execv(before,client,'ferry tap pin:'+uid)
    observed=field(ref+' client='+client+r' reply=(\w+)',raw)[0]
    want='MASKED' if n==1 and client=='host2' else 'A9'
    reads.append((v['seq'],observed,want,client,v['command_id']))
   before=max([st]+[r[0] for r in reads])
   if n==2:
    need(brief['filter']==2 and all(active(u,dict(mode=k,rev=v))for u,(k,v) in zip(devices('filter'),[('FILTER',21),('OPEN',22)])),'遮蔽切换缺少设备日志。')
    need(brief['readback']>=6,'缺少两端应用读回。')
    out['completion']=True
   for _,observed,want,client,rid in reads:capture(observed,'void',want,f'修订号 {ver} 的 {client}',rid)
  return done('两端初始均为 A9。遮蔽时仅 host2 返回有效状态 MASKED，解除后两端均恢复 A9。')
 if domain=='Nuvop':
  ref='unit:'+uid
  need(plain(opening['stdout'])==f'ready Brass {ref} serial=40','初始流水号缺失。')
  for n,(verb,ret) in enumerate([('',''),('R7','SETTLED'),('R7','REPLAY'),('B8','CLASH')]):
   if n:
    before,text=result(before,'dock post Brass K4 '+verb,'ok','nuv>')
    need(text.endswith(' '+ref),'操作应答不是本次单元。')
    expect(text==ret+' '+ref,'凭单应答异常，实际 '+text)
    st,text=result(before,'dock last Brass','r','nuv>')
    got=field('Final slip '+ref+r' tag=(\w+) proposed=(\w+) attempts=(\d+) reply=(\w+)',text)
    expect(got==('K4',verb,str(n),ret),'最近处理单与请求不一致，实际 '+text)
   else:st=before
   v,txt=execv(before,'host','vellum cat --base=Brass')
   value,seq=field(ref+r' value=(\w+) serial=(\d+)',txt)
   expect(int(seq)==(41 if n else 40),'应用端流水号错误，实测 '+seq)
   if n==3:
    need(brief['post']==3 and [u['reply']for u in devices('post')]==['SETTLED','REPLAY','CLASH'] and
         all(active(u,dict(tag='K4')) for u in devices('post')) and brief['readback']>=4,'三次凭单的受理或实读记录不完整。')
    out['completion']=True
   capture(value,'NO_SAMPLE','R7' if n else 'C2','第 '+str(n)+' 次提交后' if n else '首次读回',v['command_id'])
   before=max(st,v['seq'])
  return done('K4 接收三次，依次为 SETTLED、REPLAY 和 CLASH。首次写入后应用实读保持 R7，流水号始终为 41。')
 if domain=='Tavoline':
  ref='tag!'+uid
  need(plain(opening['stdout'])==f'attached Gorse {ref} pulse=0 source=H1','虚拟步点或初始值未取到。')
  for n,(op,pulse,end) in enumerate([('',0,0),('install',0,2),('tick',1,2),('renew',1,3),('tick',2,3),('tick',3,3)]):
   if op=='tick':
    v,text=execv(before,'array','latchbox tick Gorse 1')
    need(text=='TICKED '+ref,'缺少推进到下一拍的操作证据。')
    before=v['seq']
   elif op:
    before,text=result(before,'lease '+op+' Gorse 2','run','tv#')
    need(text==('INSTALLED 'if op=='install'else 'RENEWED ')+ref,'未收到安装或续期应答。')
   if n:
    st,text=result(before,'lease check Gorse','go','tv#')
    got=field('Now : '+ref+r' pulse=(\d+) mode=(\w+) end=(\d+)',text)
    expect(got==(str(pulse),'ACTIVE' if n<5 else 'LAPSED',str(end)),'时间或映射状态错，实际 '+text)
   else:st=before
   r,text=execv(before,'host','portico look Gorse')
   value=field(ref+r' seen=(\w+)',text)[0]
   if n==5:
    need(brief['lease']==2 and brief['advance']==3 and brief['readback']>=6 and
         [x['verb'] for x in events if x['event']=='lease']==['install','renew'] and
         [x['pulse']for x in devices('advance')]==[1,2,3],'设备记录不含完整的分配、续期及到期过程。')
    out['completion']=True
   capture(value,'NO_VIEW','H1'if n in (0,5)else 'T6','第 '+str(pulse)+' 拍的应用路径',r['command_id'])
   before=max(st,r['seq'])
  return done('原到期点 2 仍为 ACTIVE，实读 T6。新到期点 3 为 LAPSED，应用实读恢复为 H1。')
 raise ValueError(domain)
