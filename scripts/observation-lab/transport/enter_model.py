"""Each invocation starts a fresh non-resumable Codex session. No local skills."""
import pathlib, json, sys, os, subprocess, time
from pathlib import Path
dest = Path(__file__).resolve().parent / 'logs'
cwd = Path(sys.argv[1]).resolve()
name = sys.argv[2]
model = os.environ['OBS_LAB_MODEL']
paths=set()
for base in [Path.home()/'.agents/skills', Path.home()/'.codex/skills']:
    for p in base.rglob('SKILL.md'):
        paths.update([str(p),str(p.resolve())])
opts='skills.config=['+','.join('{path='+json.dumps(p)+',enabled=false}' for p in sorted(paths))+']'
cmd=['codex','exec','--ephemeral','--skip-git-repo-check','--ignore-user-config','-m',model,
     '--disable','memories','--disable','plugins','--disable','apps','--disable','multi_agent','--disable','skill_search',
     '-c',opts,'-c','model_reasoning_effort="medium"','--sandbox','workspace-write','--json','-C',str(cwd),'-o',str(dest/(name+'.txt'))]
if len(sys.argv)>3 and sys.argv[3]=='loopback':
    cmd+=['-c','sandbox_workspace_write.network_access=true']
if len(sys.argv)>4 and sys.argv[3]=='schema':
    cmd[cmd.index('workspace-write')]='read-only'
    cmd+=['--output-schema',sys.argv[4]]
cmd+=['-']
prompt=sys.stdin.buffer.read()
(dest/(name+'.prompt.md')).write_bytes(prompt)
start=time.time()
env={k:v for k,v in os.environ.items() if not k.startswith(('PANGEA_', 'LAB_', 'OBS_LAB'))}
with open(dest/(name+'.jsonl'),'wb') as out, open(dest/(name+'.err'),'wb') as err:
    run=subprocess.run(cmd,cwd=cwd,input=prompt,stdout=out,stderr=err,env=env)
meta={'cwd':str(cwd),'model':model,'disabled_skills_count':len(paths),'ephemeral':True,'memories':False,'started':start,'ended':time.time(),'exit':run.returncode}
(dest/(name+'.run.json')).write_text(json.dumps(meta,indent=2))
print(json.dumps(meta),flush=True)
sys.exit(run.returncode)
