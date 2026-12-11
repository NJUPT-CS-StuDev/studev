"""Build a loopback-only harness from separately provided release and candidate assets."""
from pathlib import Path
import hashlib,io,json,os,shutil,subprocess,sys,tarfile
out,stock,old,new=map(Path,sys.argv[1:5]);here=Path(__file__).resolve().parent
out.mkdir(parents=True,exist_ok=True);w=out/'world';(w/'test').mkdir(parents=True,exist_ok=True)
target_sha=sys.argv[5] if len(sys.argv)>5 else '4ea484a1322d896782e591d0559fa895a08ada839204aaf174d079c8d72a6a3d'
assert len(target_sha)==64 and all(c in '0123456789abcdef' for c in target_sha)
modes={}
for p,d in [(old,'c1ba948fcc63c9b8de24def2f58ee3a6abec311b1ca38109973776ca0b2ef43f'),(new,target_sha)]:
 assert hashlib.sha256(p.read_bytes()).hexdigest()==d
 raw=subprocess.check_output(['zstd','-dc',p])
 with tarfile.open(fileobj=io.BytesIO(raw)) as f:mt=f.extractfile('luanti/worlds/njupt/world.mt').read().decode()
 settings=dict(tuple(part.strip() for part in ln.split('=',1)) for ln in mt.splitlines() if '=' in ln)
 assert settings['gameid']=='njupt'
 modes[d]={k:settings[k] for k in ('creative_mode','enable_damage')}
 assert all(v in ('true','false') for v in modes[d].values())
 t=w/'assets'/d;t.mkdir(parents=True,exist_ok=True);shutil.copy2(p,t/'world.pack')
for version in ('stock','candidate'):
 if not (w/version).exists(): shutil.copytree(stock,w/version)
(w/'test/index.html').write_text((here/'case.html').read_text().replace('@TARGET_SHA256@',target_sha).replace('@MODE_VALUES@',json.dumps(modes)))
tar=io.BytesIO()
with tarfile.open(fileobj=tar,mode='w') as f:
 for name,data in [('init.lua',(here/'probe.lua').read_bytes()),('mod.conf',b'name = save_probe\ndepends = default, campus\n')]:
  t=tarfile.TarInfo('luanti/worlds/njupt/worldmods/save_probe/'+name);t.size=len(data);f.addfile(t,io.BytesIO(data))
(w/'test/probe.pack').write_bytes(subprocess.check_output(['zstd','-qc'],input=tar.getvalue()))

tar=io.BytesIO()
with tarfile.open(fileobj=tar,mode='w') as f:
 data=b'separate world survives\n';t=tarfile.TarInfo('luanti/worlds/save_scope_control/personal.txt');t.size=len(data);f.addfile(t,io.BytesIO(data))
(w/'test/control.pack').write_bytes(subprocess.check_output(['zstd','-qc'],input=tar.getvalue()))
(w/'test/shell.html').write_text('<!doctype html><title>Loopback state</title>')
