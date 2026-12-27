"""PTY-backed synthetic endpoints. Never run external commands supplied in a case."""
from device import cfg,home,audit,family,name,unit,log,watch,call,change,history,token,operation
from pty_link import Terminal
import json,os,sys,time
from pathlib import Path
node,mode=sys.argv[1:3]
prompt,question,more,answer,turn={
 'g':('mrd$ ','issue now? ','more@ ','ok','v'),
 'h':('crs> ','Abandon draft? ','sheet 2: ','YES','show'),
 'i':('vlm: ','Begin (Y/N) ','Next sheet? ','Y','more')
}[family]
def out(b):os.write(1,b if isinstance(b,bytes) else b.encode())
def fragment(s):
 b=s.encode()
 for i in range(0,len(b),11):
  out(b[i:i+11]);time.sleep(.007)
def command(line):
 if line.startswith('echo PANGEA_PREFLIGHT_OK') or '---PANGEA_SNAP_BEGIN---' in line:
  tool=cfg['tool'] if node=='array' else 'sand' if family=='i' else ''
  addr={'array':'7','host':'8','host2':'9'}[node]
  print('PANGEA_PREFLIGHT_OK\n---PANGEA_SNAP_BEGIN---\nSSH_CONN:192.0.2.44 55133 192.0.2.'+addr+' 22\nSSH_DEV:mgmt0\nADDR:2: mgmt0 inet 192.0.2.'+addr+'/24\nLINK:mgmt0 UP\nTOOLS: '+tool+'\n'+'\n'.join('TOOL_PATH:'+t+'='+t for t in tool.split())+'\n---PANGEA_SNAP_END---');return 0
 if family=='i' and line=='sand diary '+name:return watch(node)
 code,value=call(node,line);log('exec',node=node,command=line,code=code,response=value)
 print(value);return code
def kind(s):return {'page':more,'act':question}.get(operation(s),'')
def console():
 assert os.isatty(0) and os.isatty(1)
 out('\x1b[36m'+cfg['vendor']+' / '+cfg['version']+'\x1b[0m\r\n');time.sleep(.02);out(prompt)
 pending='';original=''
 for line in sys.stdin:
  cmd=line.rstrip('\r\n');out(('' if cfg['silent'] else cmd)+'\r\n');time.sleep(.015)
  stop=prompt
  if pending:
   if pending==more and cmd==turn:s=history()
   elif pending==question and cmd==answer:s=change(original)
   else:s='reply cancelled'
   pending=original=''
  elif kind(cmd)==question:
   stop=pending=question;original=cmd
   s='\x1b[36mhold\x1b[0m '+token(unit())
  elif kind(cmd)==more:
   stop=pending=more;original=cmd
   hist={'g':'notice: previous entry STALE, current=1','h':'cached: DRAFT candidate=X1','i':'old bulletin: ENDED, data=Z0'}[family]
   s='\x1b[33m'+hist+'\x1b[0m\r\n... 14%\r\x1b[2K... 96%\r\x1b[2K本机查询 │ '+token(unit())
  else:s='unknown input'
  fragment(s+'\r\n');out('\x1b[0m');time.sleep(.012);out(stop)
def forward(raw):
 # local PTY retains every byte, split the SSH writes on character boundaries.
 text=raw if isinstance(raw,str) else raw.decode()
 for i in range(0,len(text),15):out(text[i:i+15]);time.sleep(.005)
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
