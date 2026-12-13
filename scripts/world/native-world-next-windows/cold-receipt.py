"""Reconcile one cold W1 run. This is not a benchmark or hardware attestation."""
import argparse
import hashlib
import json
import math
import subprocess
from pathlib import Path

NAMES = ('instrumented', 'first-render', 'cold-key-down', 'cold-first-motion', 'cold-key-up',
         'cold-near-ready')
ASSETS = '/world/next/assets/'


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def real(n):
    return type(n) in (int, float) and math.isfinite(n)


def planar(a, b):
    require(a and b and len(a) == len(b) == 3 and all(map(real, a + b)), 'invalid pose')
    return math.hypot(a[0]-b[0], a[2]-b[2])


def derive(page, trace, host, manifest, rows, backend):
    require(page['schema'] == 'cold-first-motion/1' and page['success']
            and page['reason'] == 'complete' and page['spawn'] == 'W1'
            and page['backend'] == page['active'] == backend and page['finalView'] == 'walk'
            and page['secure'] and page['visible'] == 'visible' and page['focused']
            and not page['errors'] and page['viewport'] in ('natural', 'matched'),
            'not a clean focused cold W1 run')
    require(real(page['timeOrigin']) and page['timeOrigin'] > 0, 'invalid browser time origin')
    require(host['trace']['dataLossOccurred'] is False and host['navToCapturedSceneMs'] == 0,
            'trace loss or in-band capture')
    g = page['geometry']
    require(real(g['dpr']) and g['dpr'] > 0 and len(g['css']) == 2
            and all(type(n) is int and n > 0 for n in g['css'])
            and (page['viewport'] != 'matched' or g['css'] == [480, 270])
            and g['buffer'] == [math.floor(n * min(g['dpr'], 1.5)) for n in g['css']]
            and g['buffer'] != [300, 150], 'invalid drawing buffer')
    marks = {}
    anchor = trace['marks']['first-render']
    for name in NAMES:
        row = trace['marks'][name]
        ms = page['marks'][name]
        require(trace['markCounts'].get(name) == 1 and type(row['pid']) is int
                and row['pid'] > 0 and row['pid'] == anchor['pid']
                and all(map(real, (row['ts'], row['offset'], ms)))
                and ms >= 0 and abs(ms - row['offset']) <= .002
                and abs((row['ts'] - anchor['ts'])/1000 - (ms - anchor['offset'])) <= 1,
                'clock mismatch: '+name)
        marks[name] = ms
    boot, first, key, motion, release, near = (marks[n] for n in NAMES)
    require(boot <= first <= key < motion <= release and first <= near, 'invalid cold mark order')
    i, b, m, r = (page[k] for k in ('input', 'below', 'motion', 'ready'))
    require(i['trusted'] is True and i['code'] == 'KeyW' and real(i['eventMs'])
            and first <= i['eventMs'] <= key + .1, 'not an observed trusted W event')
    require(planar(page['start'], manifest['cameras']['W1']['position']) < .1
            and planar(page['start'], i['eye']) < .05
            and key <= b['at'] < motion and planar(i['eye'], b['eye']) < .05
            and m['at'] == motion and planar(i['eye'], m['eye']) >= .05, 'invalid 5 cm crossing')

    models = manifest['models']
    spawn_files = {m['file'] for m in models if 'W1' in m.get('cameras', [])}
    refs = manifest['chunks'] + [m for m in models if m['file'] not in spawn_files]

    def around(eye):
        planar(eye, eye)
        return sorted(v['file'] for v in refs if math.hypot(
            max(v['bounds'][0]-eye[0], 0, eye[0]-v['bounds'][2]),
            max(v['bounds'][1]-eye[2], 0, eye[2]-v['bounds'][3])) <= 52)

    expected = around(page['start'])
    require(expected == page['expected'] == around(r['eye'])
            and len(set(expected)) == len(expected) and r['at'] == near
            and r['blocks'] == dict(loaded=len(expected), pending=0, failed=0),
            'initial nearby set not attached')

    displayed = set(trace['displayed'])
    first_us = anchor['ts']
    full = [v['present'] for v in trace['frames']
            if v['state'] == 'STATE_PRESENTED_ALL' and real(v.get('submit')) and real(v.get('present'))
            and first_us <= v['submit'] <= v['present'] and v['present'] in displayed]
    require(bool(full), 'no compositor presentation match')
    present = first + (min(full) - first_us)/1000
    captured = page['capturedMs']
    require(real(captured) and captured >= max(present, near, release),
            'resource snapshot predates a required cutoff')

    resources = {}
    for x in page['resources']:
        require(x['path'] not in resources and real(x['startMs']) and real(x['endMs'])
                and 0 <= x['startMs'] <= x['endMs'] <= captured and type(x['encoded']) is int and x['encoded'] > 0
                and type(x['decoded']) is int and x['decoded'] > 0, 'invalid resource timing')
        resources[x['path']] = x
    server = {}
    for x in rows:
        require(x['code'] == 200 and x['path'] not in server, 'HTTP failure or duplicate')
        server[x['path']] = x
    require(all(p in server and (x['encoded'], x['decoded']) == (server[p]['encoded'], server[p]['decoded'])
                for p, x in resources.items()), 'HTTP body mismatch')

    def completed(cutoff):
        return {p for p, x in resources.items() if x['endMs'] <= cutoff}

    base = {'/world/next/', ASSETS+'manifest.json', ASSETS+manifest['context']['file']}
    base |= {ASSETS+p for p in spawn_files}
    require(base <= completed(first) and {ASSETS+p for p in expected} <= completed(near),
            'required scene responses not completed by the reported cutoff')

    def receipt_at(cutoff):
        paths = completed(cutoff)
        return dict(encodedCompleted=sum(resources[p]['encoded'] for p in paths),
                    completedResources=len(paths),
                    observedCrossingCutoff=sum(x['startMs'] <= cutoff < x['endMs'] for x in resources.values()))

    return dict(scope='cold-loopback-diagnostic', backend=backend,
                firstWorldRenderMarkerMs=first, firstMatchedCompositorPresentationMs=present,
                pageKeydownMs=key, navigationToMotionIncludingOperatorMs=motion,
                pageKeyTo5cmMs=motion-key, releaseMs=release, nearbyAttachedMarkerMs=near,
                nearbyFiles=expected, displacementM=planar(i['eye'], m['eye']),
                completedBodies=dict(presentation=receipt_at(present), motion=receipt_at(motion), nearby=receipt_at(near)),
                httpRowsWithoutCompletedTiming=sorted(set(server) - resources.keys()))


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('run', type=Path)
    cli.add_argument('backend', choices=('webgpu', 'webgl2'))
    args = cli.parse_args()
    prefix = 'W1-'+args.backend

    def read(name):
        return json.loads((args.run/name).read_text(encoding='utf-8-sig'))

    try:
        versions = read('versions.json')
        require(versions.get('probe') == 'cold-motion', 'not a cold probe run folder')
        require(hashlib.sha256((args.run/'manifest.json').read_bytes()).hexdigest() ==
                versions['manifest'], 'manifest mismatch')
        page, host = (read(prefix+s+'.json') for s in ('', '-host'))
        replay = subprocess.run(['node', str(Path(__file__).with_name('trace-archive.cjs')),
                                 'replay', str(args.run/prefix)], capture_output=True, check=True)
        require(replay.stdout == (args.run/(prefix+'-presentation.json')).read_bytes(),
                'stored presentation does not match rebuilt raw trace')
        trace = json.loads(replay.stdout)
        require(host['clientPixels'] == versions['requestedClient'] and page['viewport'] == versions['viewport'],
                'native dimensions or viewport mode mismatch')
        lines = [json.loads(line) for line in (args.run/'server.jsonl').read_text().splitlines() if line]
        result = derive(page, trace, host, read('manifest.json'), [r for r in lines if r['run'] == prefix], args.backend)
    except subprocess.CalledProcessError as exc:
        cli.exit(2, exc.stderr.decode('utf-8', errors='replace'))
    except (KeyError, TypeError, ValueError, OSError) as exc:
        cli.exit(2, 'Unverified cold run: '+str(exc)+'\n')
    print(json.dumps(result, indent=2))


if __name__ == '__main__':
    main()
