"""Build a loopback-only harness from separately provided release and candidate assets."""
from pathlib import Path
import hashlib,io,os,shutil,subprocess,sys,tarfile
out,stock,old,new=map(Path,sys.argv[1:5]);here=Path(__file__).resolve().parent
out.mkdir(parents=True,exist_ok=True);w=out/'world';(w/'test').mkdir(parents=True,exist_ok=True)
for p,d in [(old,'c1ba948fcc63c9b8de24def2f58ee3a6abec311b1ca38109973776ca0b2ef43f'),(new,'4ea484a1322d896782e591d0559fa895a08ada839204aaf174d079c8d72a6a3d')]:
 assert hashlib.sha256(p.read_bytes()).hexdigest()==d
 t=w/'assets'/d;t.mkdir(parents=True,exist_ok=True);shutil.copy2(p,t/'world.pack')
for version in ('stock','candidate'):
 if not (w/version).exists(): shutil.copytree(stock,w/version)
shutil.copy2(here/'case.html',w/'test/index.html')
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
