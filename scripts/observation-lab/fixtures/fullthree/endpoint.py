"""Synthetic PTY with a real forked tty. The CLI cannot execute a shell."""
import os,sys,time
from pathlib import Path
from pty_link import Terminal
from device import key,audit,cfg,unit,tag,history,operation,change,exec_request,watch,name,log
node,mode=sys.argv[1:3]
prompts={'take':('Charge? ','do'),'give':('Release? ','do'),'slip':('go on? ','more'),'claim':('Dispatch it? ','go'),'requeue':('Send back? ','go'),'settle':('Finish it? ','go'),'cycle':('Run once? ','y'),'brief':('Next panel? ','f')}
prompt={'p':'al% ','q':'hm> ','r':'sw$ '}[key]
old={'p':'Filed >> no=1 verb=take qty=2 result=GRANTED · last login','q':'delivered=0 from prior queue','r':'Current > OVER / historical only'}[key]
def raw(x):os.write(1,x if isinstance(x,bytes)else x.encode())
def fragment(x):
 b=x.encode()
 for i in range(0,len(b),13):
  raw(b[i:i+13]);time.sleep(.006)
def command(line):
 if line.startswith('echo PANGEA_PREFLIGHT_OK') or '---PANGEA_SNAP_BEGIN---' in line:
  tool=cfg['tool'] if node=='array' else {'p':'abacus','q':'peep','r':'iris'}[key] if node=='host' or key=='r' else ''
  addr={'array':'7','host':'8','host2':'9'}[node]
  print('PANGEA_PREFLIGHT_OK\n---PANGEA_SNAP_BEGIN---\nSSH_CONN:192.0.2.44 55133 192.0.2.'+addr+' 22\nSSH_DEV:mgmt0\nADDR:2: mgmt0 inet 192.0.2.'+addr+'/24\nLINK:mgmt0 UP\nTOOLS: '+tool+'\n'+'\n'.join('TOOL_PATH:'+t+'='+t for t in tool.split())+'\n---PANGEA_SNAP_END---');return 0
 if key=='r' and line=='iris trace '+name:return watch(node)
 code,text=exec_request(node,line)
 log('exec',node=node,command=line,code=code,response=text)
 print(text);return code
def kind(line):return prompts.get(operation(line),('',''))[0]
def console():
 assert os.isatty(0) and os.isatty(1)
 raw('\x1b[35m'+cfg['domain']+' v'+cfg['version']+'\x1b[0m\r\n')
 time.sleep(.014);raw(prompt)
 pending=previous=''
 for line in sys.stdin:
  cmd=line.rstrip('\r\n');raw(('' if cfg['silent'] else cmd)+'\r\n')
  stop=prompt
  if pending:
   if cmd!=prompts[pending][1]:text='declined'
   elif pending in ['slip','brief']:text=history()
   else:text=change(previous,pending)
   pending=previous=''
  elif operation(cmd):
   pending=operation(cmd);previous=cmd;stop=prompts[pending][0]
   if pending in ['slip','brief']:
    text='\x1b[34m'+old+'\x1b[0m\r\nreading # 1\r\x1b[2Kreading # 2\r\x1b[2K只读 / '+tag(unit())
   else:text='pending / '+tag(unit())+'\r\n\x1b[2Kconfirm'
  else:text='unsupported'
  fragment(text+'\r\n');raw('\x1b[0m');time.sleep(.011);raw(stop)
def forward(b):
 s=b if isinstance(b,str) else b.decode('utf-8')
 for i in range(0,len(s),18):
  raw(s[i:i+18]);time.sleep(.005)
def shell():
 if node!='array':return 3
 with Terminal([sys.executable,'-B',str(Path(__file__).resolve()),node,'console'],prompt.encode(),audit/('pty-%s.jsonl'%os.getpid())) as t:
  forward(t.banner)
  for line in sys.stdin:
   q=line.rstrip('\r\n')
   t.prompt=((kind(q) or prompt) if t.prompt==prompt.encode() else prompt).encode()
   forward(t.send(q))
 return 0
if __name__=='__main__':
 if mode=='console':console()
 elif mode=='shell':sys.exit(shell())
 else:sys.exit(command(sys.argv[3]))
