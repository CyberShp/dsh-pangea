"""Synthetic PTY with a real forked tty. The CLI cannot execute a shell."""
import os,sys,time
from pathlib import Path
from pty_link import Terminal
from device import key,audit,cfg,unit,tag,history,operation,change,exec_request,watch,name,log
node,mode=sys.argv[1:3]
prompt,question,turn,yes,page,old={
 'l':('kt% ','Commit choice? ','next >> ','yes','pg','Active | config=FILTER rev=02 · retained line'),
 'm':('nuv> ','Seal now: ','Sheet II? ','ok','r','Final slip tag=Q2 proposed=P9 attempts=1 reply=SETTLED (cached)'),
 'n':('tv# ','Apply! ','Tap space: ','run','go','Now : pulse=2 mode=LAPSED end=2 / last connection'),
 'o':('br> ','Proceed now? ','more / 2: ','yes','read','Ticket CLOSED | EAST / last session')
}[key]
def raw(x):os.write(1,x if isinstance(x,bytes)else x.encode())
def fragment(x):
 b=x.encode()
 for i in range(0,len(b),13):
  raw(b[i:i+13]);time.sleep(.006)
def command(line):
 if line.startswith('echo PANGEA_PREFLIGHT_OK') or '---PANGEA_SNAP_BEGIN---' in line:
  tool=cfg['tool'] if node=='array' else {'l':'ferry','m':'vellum','n':'portico','o':'boreal'}[key] if node=='host' or key in 'lo' else ''
  addr={'array':'7','host':'8','host2':'9'}[node]
  print('PANGEA_PREFLIGHT_OK\n---PANGEA_SNAP_BEGIN---\nSSH_CONN:192.0.2.44 55133 192.0.2.'+addr+' 22\nSSH_DEV:mgmt0\nADDR:2: mgmt0 inet 192.0.2.'+addr+'/24\nLINK:mgmt0 UP\nTOOLS: '+tool+'\n'+'\n'.join('TOOL_PATH:'+t+'='+t for t in tool.split())+'\n---PANGEA_SNAP_END---');return 0
 if key=='o' and line=='boreal meter '+name:return watch(node)
 code,text=exec_request(node,line)
 log('exec',node=node,command=line,code=code,response=text)
 print(text);return code
def kind(line):return {'act':question,'page':turn}.get(operation(line),'')
def console():
 assert os.isatty(0) and os.isatty(1)
 raw('\x1b[36m'+cfg['domain']+' · '+cfg['version']+'\x1b[0m\r\n')
 time.sleep(.018);raw(prompt)
 pending=previous=''
 for line in sys.stdin:
  cmd=line.rstrip('\r\n');raw(('' if cfg['silent'] else cmd)+'\r\n')
  stop=prompt
  if pending:
   if pending==turn and cmd==page:text=history()
   elif pending==question and cmd==yes:text=change(previous)
   else:text='cancelled'
   pending=previous=''
  elif kind(cmd)==question:
   stop=pending=question;previous=cmd
   text='\x1b[33mquestion\x1b[0m · '+tag(unit())
  elif kind(cmd)==turn:
   stop=pending=turn;previous=cmd
   text='\x1b[34m'+old+'\x1b[0m\r\nloading 12%\r\x1b[2Kloading 81%\r\x1b[2K记录 / '+tag(unit())
  else:text='invalid'
  fragment(text+'\r\n');raw('\x1b[0m');time.sleep(.008);raw(stop)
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
