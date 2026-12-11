import gzip,json,statistics as S,sys
from pathlib import Path
P=Path(sys.argv[1]) if len(sys.argv)>1 else Path(__file__).resolve().parent/'records'
def stats(t):
 e={x['type'] if x['type']!='position' else x['phase']:x['t'] for x in t['events']}
 res=t['resources']; tx=t['transfers']
 pick=lambda suffix:[x for x in res if x['path'].endswith('/'+suffix)]
 release,wasm,glue=(pick(s) for s in ['release.json','luanti.wasm','luanti.js'])
 assert len(release)==1 and len(wasm)==1 and len(glue)==1, (len(release),len(wasm),len(glue))
 wasm=wasm[0]; release=release[0]
 assert e['player-ready']>=max(e['world-frame'],e['join'])
 w=[x for x in tx if x['path'].endswith('/luanti.wasm')]
 assert len(w)<=1 and all(x['status']==200 and x['bytes']==14055550 for x in w)
 return {'releaseToWasmStart': wasm['start']-release['end'],'releaseToWasmEnd':wasm['end']-release['end'],'navigationToWasmEnd':wasm['end'],
   'wasmEndToNative':e['first-frame']-wasm['end'],'nativeToJoin':e['join']-e['first-frame'],'joinToWorld':e['world-frame']-e['join'],'nativeToWorld':e['world-frame']-e['first-frame'],'wasmEndToWorld':e['world-frame']-wasm['end'],
   'firstNative':e['first-frame'],'worldFrame':e['world-frame'],'join':e['join'],'playerReady':e['player-ready'],'wasmServerRequests':len(w),'worldAssetBytes':sum(x['bytes'] for x in tx if x['path'].startswith('/world/assets/')),'totalBytes':sum(x['bytes'] for x in tx)}
summary={}
for profile in ['desktop','mobile']:
 for i,tag in enumerate(['cold','return']):
  rows=[]
  for run in range(1,4):
   ps=[P/f'{profile}-{run}-{label}.json' for label in 'AB']
   if not all(p.exists() for p in ps):ps=[Path(str(path)+'.gz') for path in ps]
   assert all(p.exists() for p in ps), 'incomplete pair: '+str(ps)
   legs=[json.load(gzip.open(p,'rt') if p.suffix=='.gz' else p.open()) for p in ps]
   assert legs[0]['release']==legs[1]['release']
   a,b=(stats(leg['trials'][i]) for leg in legs)
   rows.append({'pair':run,'a':a,'b':b,'delta':{k:b[k]-v for k,v in a.items()}})
  if rows:
   grp=summary[f'{profile} {tag}']={j:{k:round(S.median(r[j][k] for r in rows),2) for k in rows[0]['a']} for j in ['a','b','delta']}
   grp['pairs']=rows
print(json.dumps(summary,indent=2))
