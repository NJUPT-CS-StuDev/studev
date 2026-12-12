"""Plan and validate a cold WebView2 A/B replay; never score a line from RAF."""
from pathlib import Path
import hashlib
import json
import math
import re
import statistics
import subprocess
import sys
import tarfile

BASE = '80b28fa5ad1f369d42a9a380653b9d3f0ed9e263'
HEAD = '92f932ae38c4125d73072d24f8083eff309fed30'
PILOT = 'aa73326de5a28c2ab458b54b401a08a2bb67fd22'
MANIFEST = 'f6bb4497eb7d6a8f7b9ee1a8d01d252e2e18bca7731158c58a5cdbc5115d02e1'
SCENE = 'world/next/assets/'
PAGE = 'world/next/index.html'


def check(ok, reason):
    if not ok:
        raise ValueError(reason)


def digest(file):
    h = hashlib.sha256()
    for chunk in iter(lambda: file.read(1024 * 1024), b''):
        h.update(chunk)
    return h.hexdigest()


def inventory(archive, layout):
    paths, assets, html = set(), {}, None
    with archive.open('rb') as f:
        sha = digest(f)
    with tarfile.open(archive, 'r|gz') as tf:
        for entry in tf:
            raw = entry.name
            name = raw[2:] if raw.startswith('./') else raw
            check(not raw.startswith('/') and not any(c in name for c in ':\\')
                  and '..' not in name.split('/'), f'Unsafe archive path: {raw!r}')
            if entry.isdir():
                continue
            check(entry.isfile() and name not in paths, f'Unexpected or duplicate archive entry: {raw!r}')
            paths.add(name)
            if name.startswith(SCENE):
                assets[name] = digest(tf.extractfile(entry))
            elif name == PAGE:
                html = tf.extractfile(entry).read()
    check(assets.get(SCENE+'manifest.json') == MANIFEST, f'{layout}: wrong production manifest')
    check(html and b'data-world-next' in html and
          (b'data-world-next-fill' in html) == (layout == 'head'), f'{layout}: wrong layout marker')
    return sha, assets


def plan(base, head, codes, width, height, blocks):
    check(1 <= blocks <= 10 and 480 <= width <= 8192 and 360 <= height <= 8192, 'Bad matrix geometry/count')
    check(len(codes) == len(set(codes)) and all(re.fullmatch(r'(W1|P4)-web(gpu|gl2)', c) for c in codes),
          'Cases must be unique supported camera/backend pairs')
    archived = {}
    expected = None
    for layout, filename, web in [('base', base, BASE), ('head', head, HEAD)]:
        sha, assets = inventory(Path(filename), layout)
        if expected is None:
            expected = assets
        check(expected == assets, 'Scene assets differ across layouts')
        archived[layout] = dict(sha256=sha, web=web)
    runs = []
    for block in range(blocks):
        modes = ('natural', 'matched') if block % 2 == 0 else ('matched', 'natural')
        for mode in modes:
            order = ['base','head','head','base'] if (block+(mode=="matched")) % 2 == 0 else ['head','base','base','head']
            # Counterbalance within the block and rotate the first layout across repeats.
            for pos, layout in enumerate(order):
                runs.append(dict(id=f'{block+1:02d}-{mode}-{pos+1}-{layout}',layout=layout,mode=mode))
    return dict(schema=1, archive=archived, files=expected, manifest=MANIFEST, pilot=PILOT,
                client=[width,height], cases=codes, runs=runs)


def summarize(p, data):
    series = {}
    check(set(data) == {r['id'] for r in p['runs']}, 'Missing or unexpected runs')
    for code in p['cases']:
        rows = [data[r['id']][code] for r in p['runs']]
        reference = rows[0]
        same = tuple(reference['geometry'][key] for key in ('viewport','dpr'))
        check(all((cell['geometry']['viewport'],cell['geometry']['dpr'])==same
                  and cell['native']==reference['native'] for cell in rows), f'{code}: host/viewport changed')
        groups = {}
        for mode in ('natural','matched'):
            selected = [(r,cell) for r,cell in zip(p['runs'],rows) if r['mode']==mode]
            sizes = {layout: {tuple(c['canvas']) for r,c in selected if r['layout']==layout}
                     for layout in ('base','head')}
            check(all(len(s)==1 for s in sizes.values()), f'{code}: {mode} sizes changed')
            b,h = (next(iter(sizes[k])) for k in ('base','head'))
            if mode=='matched':
                check(b==h, f'{code}: unequal matched buffers')
                for _,c in selected:
                    g=c['geometry']
                    check(g['css']==[480,270] and g['left']>=-1 and g['top']>=-1 and
                          g['left']+480<=g['viewport'][0]+1 and g['top']+270<=g['viewport'][1]+1,
                          f'{code}: matched canvas not fully visible')
            else:
                check(math.prod(b)<math.prod(h), f'{code}: natural mode did not enlarge the buffer')
                for r,c in selected:
                    if r['layout']=='head':
                        g=c['geometry']
                        check(abs(g['left'])<=1 and abs(g['top'])<=1 and
                              all(abs(a-b)<=1 for a,b in zip(g['css'],g['viewport'])),
                              f'{code}: head does not fill native viewport')
            deltas = []
            for (r,a),(s,bcell) in zip(selected[::2],selected[1::2]):
                check(r['layout']!=s['layout'],'Not an interleaved pair')
                base, head = (a,bcell) if r['layout']=='base' else (bcell,a)
                deltas.append(dict(firstPresentationMs=head['firstPresentationMs']-base['firstPresentationMs'],
                                   encodedBytes=head['bytes']['atFirstPresentation']-base['bytes']['atFirstPresentation'],
                                   stationaryP95Ms=head['stationary']['p95Ms']-base['stationary']['p95Ms'],
                                   **({'walkP95Ms':head['walk']['p95Ms']-base['walk']['p95Ms']}
                                      if 'walk' in base else {})))
            groups[mode]=dict(baseBuffer=b,headBuffer=h,pairDeltas=deltas,
                              medianDelta={key:statistics.median(v[key] for v in deltas) for key in deltas[0]})
        series[code]=groups
    return dict(cases=series, runs=data)


def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def report(folder):
    p=read(folder/'plan.json')
    data={}
    for run in p['runs']:
        where=folder/run['id']
        v=read(where/'versions.json')
        archive=p['archive'][run['layout']]
        check(v['web']==archive['web'] and v['archive']==archive['sha256'] and
              v['manifest']==p['manifest'] and v['pilot']==p['pilot'] and v['viewport']==run['mode'] and
              v['requestedClient']==p['client'], f"{run['id']}: run does not match plan")
        cell_data=json.loads(subprocess.check_output([
            sys.executable,str(Path(__file__).with_name('analyze.py')),str(where),*p['cases']]))
        data[run['id']]=cell_data['cells']
    return summarize(p,data)


if __name__=='__main__':
    mode,*args=sys.argv[1:]
    if mode=='plan':
        base,head,cases,width,height,blocks=args
        result=plan(base,head,cases.split(','),int(width),int(height),int(blocks))
    elif mode=='report':
        result=report(Path(args[0]))
    else:
        raise ValueError('Use plan or report')
    print(json.dumps(result,indent=2))
