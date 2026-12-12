"""Recompute the four cells from the WebView2 host, filtered trace and HTTP receipts."""
from pathlib import Path
from collections import Counter
import math, statistics, json, hashlib, sys

folder=Path(sys.argv[1])
def read(name):
    return json.loads((folder/name).read_text(encoding='utf-8-sig'))
def require(ok, msg):
    if not ok:
        raise ValueError(msg)
def dist(a,b):
    return math.hypot(a[0]-b[0],a[2]-b[2])
def stats(timestamps_us, elapsed_us):
    intervals=[(b-a)/1000 for a,b in zip(timestamps_us,timestamps_us[1:])]
    require(bool(intervals) and min(intervals)>0, 'Not enough ordered timing events')
    return dict(frames=len(timestamps_us),windowMs=round(elapsed_us/1000,3),
                fps=round(1e6*len(timestamps_us)/elapsed_us,3),
                medianMs=round(statistics.median(intervals),4),
                p95Ms=sorted(intervals)[math.ceil(.95*len(intervals))-1],worstMs=max(intervals))
def total(rows, field):
    return sum(row[field] for row in rows)
versions=read('versions.json')
require(hashlib.sha256((folder/'manifest.json').read_bytes()).hexdigest()==versions['manifest'],'Manifest mismatch')
manifest=read('manifest.json')
journal=[json.loads(line) for line in (folder/'server.jsonl').read_text().splitlines() if line]
out={'web':versions['web'],'manifest':versions['manifest'],'cells':{}}
for code in (sys.argv[2:] or ('W1-webgpu','W1-webgl2','P4-webgpu','P4-webgl2')):
    view,backend=code.split('-')
    d=read(code+'.json')
    t=read(code+'-presentation.json')
    h=read(code+'-host.json')
    require(d['success'] and d['active']==backend and d['spawn']==view and d['finalView']=='walk',code+' wrong scene')
    require(d['visible']=='visible' and not d['flags'] and not d['errors'] and d['secure'],code+' invalid focus, state, or render error')
    require(not h['trace']['dataLossOccurred'], code+' trace lost data')
    require(d['geometry']['buffer'][0]>0 and d['geometry']['buffer'][1]>0, code+' empty canvas')
    require(dist(d['frames'][0][2:],manifest['cameras'][view]['position'])<.1,code+' spawn mismatch')
    marks=t['marks']; first=marks['first-render']
    viewport=versions.get('viewport','legacy')
    if viewport!='legacy':
        require(d['viewportMode']==viewport and h['clientPixels']==versions['requestedClient'],
                code+' unexpected viewport or native client')
        require(d['focused'] and not h['navToCapturedSceneMs'],code+' focus or in-band capture')
        require(all(r['geometry']['buffer']==d['geometry']['buffer'] for r in d['snapshots']),
                code+' changing drawing buffer')
        if viewport=='matched':
            require(d['geometry']['css']==[480,270],code+' CSS match not applied')

    display=set(t['displayed'])
    presented=[r for r in t['frames'] if r['state']=='STATE_PRESENTED_ALL' and r.get('present') in display and r.get('submit',0)>=first['ts']]
    frames=sorted({r['present'] for r in presented})
    require(bool(frames),code+' no full frame and display match')
    def after(mark):
        m=marks[mark]
        display_at=min(r['present'] for r in presented if r['submit']>=m['ts'])
        return round(m['offset']+(display_at-m['ts'])/1000,3)
    cell={'firstRenderMs':round(first['offset'],3),'firstPresentationMs':after('first-render'),
          'stationary':{},'canvas':d['geometry']['buffer'],'geometry':d['geometry'],
          'native':{key:h[key] for key in ('runtime','sdk','os','screen','clientPixels','dpi','ac')}}
    # Loading can report pending=0 while another prepared block still awaits attachment.
    initial=[r for r in d.get('blockLog',[]) if r['phase']=='warm']
    if initial:
        last=initial[-1]
        require(last['pending']==0 and last['failed']==0,code+' initial blocks not settled')
        finalSubmit=first['ts']+(last['at']-first['offset'])*1000
        finalPresentation=min(r['present'] for r in presented if r['submit']>=finalSubmit)
        cell['warmBlocks']=last['loaded']
        cell['initialStreamPresentationMs']=round(first['offset']+(finalPresentation-first['ts'])/1000,3)
    hrows=[r for r in journal if r['run']==code and r['code']==200]
    require(Counter((r['path'],r['encoded']) for r in hrows)==Counter((r['path'],r['encoded']) for r in d['resources']),code+' HTTP mismatch')
    rows=d['resources']; early=d['snapshots'][0]['resources']; steady=[r for r in rows if r['endMs']<=marks['stationary-start']['offset']]
    require(all(any(r['path'].endswith('/'+name) for r in early) for name in ['manifest.json',manifest['context']['file']]+[m['file'] for m in manifest['models'] if view in m.get('cameras',[])]),code+' missing spawn resources')
    cell['bytes']={'atFirstRender':total(early,'encoded'),'atFirstPresentation':total([r for r in rows if r['endMs']<=cell['firstPresentationMs']],'encoded'),
                   'atStationaryStart':total(steady,'encoded'),'total':total(hrows,'encoded'),
                   'decoded':total(hrows,'decoded'),'resourceTimingTransferEstimate':total(rows,'transfer')}
    cell['stream']=d.get('blockLog',[])
    cell['bytes']['appearanceBlocks']=total([r for r in rows if '/assets/blocks/' in r['path']],'encoded')
    cell['bytes']['blocksRequestedBeforeFirstRender']=sum('/assets/blocks/' in r['path'] and r['startMs']<=first['offset'] for r in rows)
    for phase in ['stationary']+(['walk'] if view=='W1' else []):
        a,b=[marks[phase+'-'+x]['ts'] for x in ['start','end']]
        scope=[v for v in frames if a<=v<b]
        cell[phase]=stats(scope,b-a)
        cell[phase]['renderCallbacks']=sum(v[0]==phase for v in d['frames'])
        cell[phase]['allDisplayEvents']=sum(a<=v<b for v in display)
        points=[v[2:] for v in d['frames'] if v[0]==phase]
        if phase=='stationary':
            require(max(dist(points[0],v) for v in points)<.05,code+' moved in stationary section')
        else:
            delta=[dist(a,b) for a,b in zip(points,points[1:])]
            cell[phase]['pathM']=round(sum(delta),4)
            cell[phase]['endpointErrorM']=round(dist(points[0],points[-1]),4)
            cell[phase]['maxFromStartM']=round(max(dist(points[0],v) for v in points),4)
            cell[phase]['maxStepM']=round(max(delta),4)
            cell[phase]['keySequence']=''.join(r['key'] for r in d['route'])
            cell[phase]['newBodyBytes']=total([r for r in rows if r['startMs']>=marks['walk-start']['offset']],'encoded')
            if viewport!='legacy':
                motion=marks['first-route-motion']
                cell[phase]['firstRouteMotionMs']=round((motion['ts']-a)/1000,3)
                cell[phase]['encodedAtFirstRouteMotion']=total([r for r in rows if r['endMs']<=motion['offset']],'encoded')
            require(max(delta)<.25 and sum(delta)>20,code+' no continuous walking')
    out['cells'][code]=cell
print(json.dumps(out,ensure_ascii=False,indent=2))
