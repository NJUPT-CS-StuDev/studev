"""Read *synthetic* exported fixtures only. Decode the pinned v1 volume schema."""
import hashlib,json,sqlite3,sys
from pathlib import Path
def inspect(path):
 db=sqlite3.connect('file:'+str(path.resolve())+'?mode=ro',uri=True);db.row_factory=sqlite3.Row
 assert db.execute('pragma quick_check').fetchone()[0]=='ok'
 assert db.execute('pragma user_version').fetchone()[0]==1
 files={r[1]:r for r in db.execute('''WITH RECURSIVE tree(ino,path,size) AS (
 SELECT ino,'',size FROM nodes WHERE ino=1 UNION ALL
 SELECT n.ino,t.path||'/'||n.name,n.size FROM nodes n JOIN tree t ON n.parent=t.ino)
 SELECT ino,path,size FROM tree''')}
 def payload(key):
  ino,_,size=files[key];b=bytearray(size)
  for idx,data in db.execute('SELECT id,bytes FROM data WHERE id>=? AND id<? ORDER BY id',(ino<<24,(ino+1)<<24)):
   start=(idx-(ino<<24))*65536;b[start:start+len(data)]=data
  return bytes(b)
 out={'volumeSchema':1,'worldFiles':{},'worldDb':{}}
 for k,r in files.items():
  if not (k.startswith('/worlds/njupt/') or k in ('/.pack-world','/minetest.conf','/worlds/save_scope_control/personal.txt')):continue
  if k.startswith('/worlds/njupt/worldmods/'):continue
  if r[2]==0:continue
  b=payload(k);out['worldFiles'][k]={'bytes':len(b),'sha256':hashlib.sha256(b).hexdigest()}
  if k=='/worlds/njupt/map.sqlite':
   mem=sqlite3.connect(':memory:');mem.deserialize(b)
   assert mem.execute('pragma quick_check').fetchone()[0]=='ok'
   out['worldDb']['blocks']=mem.execute('select count(*) from blocks').fetchone()[0]
   for x,y,z in [(-9,-1,-54),(-9,-2,-54),(3,-1,-51)]:
    v=mem.execute('select data from blocks where x=? and y=? and z=?',(x,y,z)).fetchone()
    out['worldDb'][f'{x},{y},{z}']=hashlib.sha256(v[0]).hexdigest() if v else None
 return out
print(json.dumps({Path(p).stem:inspect(Path(p)) for p in sys.argv[1:]},indent=2))
