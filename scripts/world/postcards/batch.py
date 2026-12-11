#!/usr/bin/env python3
"""Offline, immutable-source staging for the twenty postcards. No publishing or dispatch."""
import argparse
import hashlib
import json
from importlib import metadata
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

from preflight import evaluate, FILES as BINDINGS

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import stage

REV = re.compile(r"[a-f0-9]{40}\Z")
FACES = "frblud"


def fail(message):
    raise ValueError(message)


def sha(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def fingerprint(data):
    return hashlib.sha256(json.dumps(data, sort_keys=True, allow_nan=False,
                                     separators=(',', ':')).encode()).hexdigest()


def write_json(path, data):
    with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=path.parent,
                                     prefix='.receipt-', delete=False) as f:
        json.dump(data, f, ensure_ascii=False, indent=2, allow_nan=False)
        f.write('\n')
    Path(f.name).replace(path)


def git(repo, *args):
    return subprocess.check_output(['git', '-C', repo, *args])


def pinned(repo, commit):
    if not REV.fullmatch(commit) or git(repo, 'rev-parse', '--verify', commit + '^{commit}').decode().strip() != commit:
        fail('expected full immutable Git commit')
    return commit


def blob(repo, rev, key):
    return git(repo, 'show', rev + ':' + key)


def private_dir(path):
    path = path.absolute()
    existing = next(p for p in (path, *path.parents) if p.is_dir())
    in_git = subprocess.run(['git','-C',existing,'rev-parse','--git-dir'],capture_output=True).returncode == 0
    if path.resolve() != path or in_git:
        fail('work directory must be outside checkouts and may not use symlinks')
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    if path.stat().st_mode & 0o077:
        fail('work directory is not private (requires chmod 700)')
    return path


def official_world(repo, ref, lock):
    url = lock['world']['url']
    match = re.fullmatch(r'https://github\.com/hicancan/njupt-map/releases/download/(world-v[0-9A-Za-z.-]+)/world\.pack', url)
    if not match:
        fail('world must identify an official published world.pack')
    tag = match[1]
    named = {'refs/tags/' + tag, 'refs/remotes/postcard-source/' + tag}
    if not any(subprocess.run(['git', '-C', repo, 'rev-parse', '--verify', r + '^{commit}'],
                              capture_output=True).stdout.decode().strip() == ref for r in named):
        fail('published world tag must resolve to supplied appearance commit in the trusted read-only mirror')
    return tag


def producer_tree(author, commit, scenes, target):
    # Read blobs by exact object ID, not dirty/untracked Python or binding files.
    keys = ['src/world/__init__.py', 'observations/panoramas/scenes.json']
    keys += ['src/world/review/' + n for n in ('__init__.py','camera.py','capture.py','camera_probe.lua','gate.py')]
    keys += ['bindings/panoramas/' + n + '.json' for n in BINDINGS]
    keys += ['bindings/panoramas/visual/' + n + '.json' for n in scenes]
    for key in keys:
        dest = target / key
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(blob(author, commit, key))
    # Isolate the src namespace from every other checkout on the host.
    (target / 'src/__init__.py').touch()


def private_sources(external, local, scene, intent):
    dst = local / scene
    dst.mkdir()
    for face in FACES:
        name = face + '.jpg'
        src = external / scene / name
        if not src.is_file():
            return 'private-reference-faces-missing'
        if sha(src) != intent['faces_sha256'][face]:
            return 'private-reference-face-hash-mismatch'
        shutil.copyfile(src, dst / name)
    return None


def presentation_policy(digest):
    result = {'probeSHA256':digest, 'evidence':'matched-camera-diagnostic',
              'authoredRuntimeAtmosphere':'not-verified','eligibleForReleaseAppearance':False}
    if digest == '9f42f12f8fad639e2b6836164886474b4bf1cd02d9b730549eef5137d24fc62f':
        result.update(timeOfDay=.47,cloudDensity=0,reason='producer calibration overlay fixes time and disables clouds')
    else:
        result['reason']='new probe has no approved atmosphere-runtime evidence policy'
    return result


def frame_checks(prod, out, scene, intent, binding, cfg, pins):
    data = prod.load_frame(out)  # Upstream re-derives and checks calibration pins, dimensions and image hashes.
    expected = {'camera': cfg, 'pack_sha256': pins['world'], 'engine_wasm_sha256': pins['wasm'],
                'launcher_sha256': pins['launcher'], 'ground_control_sha256': binding['input_sha256'],
                'faces_sha256': intent['faces_sha256']}
    if data['camera']['scene'] != scene or any(data.get(k) != v for k,v in expected.items()):
        fail('capture does not match the pinned release, camera or controls')
    # The proof is tied to this exact overlay and runtime readback, not a PNG alone.
    expected_overlay = hashlib.sha256(prod.probe_pack(cfg)).hexdigest()
    if data.get('camera_overlay_sha256') != expected_overlay:
        fail('camera overlay differs from producer revision')
    return dict(game=data['game_sha256'], reference=data['reference_sha256'],
                calibration=data['calibration_sha256'], capture=sha(out/'capture.json'))


def run(a):
    os.umask(0o077)
    out = private_dir(a.work)
    app = pinned(a.app, a.app_commit)
    auth = pinned(a.author, a.binding_commit)
    world = pinned(a.author, a.appearance_commit)
    lock = json.loads(blob(a.app, app, 'world.release.json'))
    engine_revision = blob(a.app, app, 'world.rev').decode().strip()
    if lock['schema'] != 1 or not REV.fullmatch(engine_revision): fail('invalid release lock')
    world_tag = official_world(a.author, world, lock)
    expected = lock['engine']['sha256']
    if sha(a.engine) != expected or sha(a.pack) != lock['world']['sha256']:
        fail('official asset hash mismatch')
    if not re.fullmatch('[0-9a-f]{64}',a.chrome_sha256) or sha(a.chrome) != a.chrome_sha256:
        fail('browser differs from the predeclared trusted runner binary')
    decision = evaluate(a.author, auth)
    candidates = [r['scene'] for r in decision['views'] if r['state'] == 'capture-preflight-ready']
    with tempfile.TemporaryDirectory(dir=out, prefix='.prepare-') as name:
        scratch = Path(name)
        tree = scratch/'source'
        producer_tree(a.author, auth, candidates, tree)
        sys.path.insert(0, str(tree))
        from src.world.review import capture as cap, gate
        www = stage.normal_archive(a.engine, scratch)
        engine_files = stage.engine_files(www, engine_revision)
        stage.safe_world(a.pack)
        pins = dict(app=app, bindings=auth, appearance=world, worldTag=world_tag, world=sha(a.pack),
                    engine=engine_revision, archive=expected, wasm=sha(engine_files['luanti.wasm']),
                    launcher=sha(engine_files['launcher.js']), browser=a.chrome_sha256,
                    python=sys.version.split()[0],dependencies={pkg:metadata.version(pkg) for pkg in ('numpy','Pillow','scipy','zstandard')},
                    bindingFiles=decision['sourceDigests'], registry=sha(Path(__file__).with_name('views.json')),
                    orchestration=sha(Path(__file__)), packetTool=sha(Path(__file__).with_name('blind.py')),
                    projection=sha(tree/'src/world/review/camera_probe.lua'))
        pins['presentation'] = presentation_policy(pins['projection'])
        job = fingerprint(pins)
        dest = out/job
        dest.mkdir(exist_ok=True)
        frames = dest/'frames'
        frames.mkdir(exist_ok=True)
        bindings = tree/'bindings/panoramas'
        rows = json.loads((bindings/'ground-visual.json').read_bytes())['scenes']
        intents = json.loads((bindings/'views.json').read_bytes())['views']
        photos = tree/'observations/panoramas'
        verified = []
        for row in decision['views']:
            scene = row['scene']
            if scene not in candidates: continue
            intent, b = intents[scene], rows[scene]
            if not a.sources:
                row['state'] = 'private-reference-root-not-provided'; continue
            issue = private_sources(a.sources, photos, scene, intent)
            if issue:
                row['state'] = issue; continue
            try:
                cap.validate_faces(photos, scene, intent['faces_sha256'])
                cap.validate_controls(bindings/'visual'/(scene+'.json'), scene, b, intent['faces_sha256'])
                cfg = cap.recipe(scene,b,intent['ath'],intent['atv'],**intent['frustum'])
                saved = frames/scene
                if not saved.exists() and not a.capture:
                    row['state'] = 'verified-inputs-not-rendered'; continue
                if not saved.exists():
                    temp = scratch/('capture-'+scene)
                    cap.capture(www,a.pack,cfg,temp,str(a.chrome),photos/scene,b['input_sha256'])
                    hashes = frame_checks(gate_adapter(gate, cap), temp, scene, intent, b, cfg, pins)
                    write_json(temp/'job.json', {'job':job,'hashes':hashes})
                    temp.rename(saved)
                hashes = frame_checks(gate_adapter(gate, cap), saved, scene, intent, b, cfg, pins)
                if json.loads((saved/'job.json').read_bytes()) != {'job':job,'hashes':hashes}:
                    fail('saved capture receipt changed; quarantine this run and restage')
                row['state'] = 'verified-pair'; verified.append((scene,saved,hashes))
            except (ValueError, KeyError, TypeError, OSError, RuntimeError, ImportError) as exc:
                row['state'] = 'producer-proof-failed'
                row['reason'] = str(exc)
        decision.update(stage='verified-private-captures',job=job,inputs=pins,verifiedPairs=len(verified),
                        verifiedInputs=sum(r['state'] in ('verified-inputs-not-rendered','verified-pair') for r in decision['views']),
                        independentVisualInspection='not-run-by-capture',
                        routePlayback='pending-real-walk-run-fly-turn-near-far',
                        authoredAtmosphere='pending-approved-runtime-capture',
                        heroImage='separate-optional-game-only-not-blind-evidence')
        write_json(dest/'status.json', decision)
        if a.packet or a.partial_packet:
            if not a.partial_packet and len(verified)!=decision['registered']: fail('release packet held: incomplete capture coverage')
            from blind import prepare
            assignment = fingerprint({'reviewer':a.reviewer,'set':[(scene,h) for scene,_,h in verified]})
            folder = dest/'assignments'/assignment
            folder.mkdir(parents=True,exist_ok=True)
            prepare(folder,job,verified,a.reviewer,pins['presentation'],partial=a.partial_packet)
        failures = sum(r['state'] == 'producer-proof-failed' for r in decision['views'])
        print(json.dumps({'job':job,'registered':20,'poseAndFramingEligible':len(candidates),
                          'verifiedPairs':len(verified),'proofFailures':failures,'blindReviewsRun':0,
                          'eligibleForReleaseAppearance':False,
                          'status':'private-curator-staging-only'}, indent=2))
        if failures: raise SystemExit('producer verification failed; see private status receipt')


def gate_adapter(gate, cap):
    from types import SimpleNamespace
    return SimpleNamespace(load_frame=gate.load_frame, probe_pack=cap.probe_pack)


if __name__ == '__main__':
    p=argparse.ArgumentParser(description=__doc__)
    for key in ('app','author','engine','pack','chrome','work'):
        p.add_argument('--'+key,type=Path,required=True)
    for key in ('app-commit','binding-commit','appearance-commit'):
        p.add_argument('--'+key,required=True)
    p.add_argument('--chrome-sha256',required=True,help='trusted runner browser binary digest frozen before capture')
    p.add_argument('--sources',type=Path,help='private hydrated six-face root; never sent off-host')
    p.add_argument('--capture',action='store_true',help='run verified producer capture for eligible slots')
    group=p.add_mutually_exclusive_group()
    group.add_argument('--packet',action='store_true',help='stage only, refuse partial coverage')
    group.add_argument('--partial-packet',action='store_true',help='local diagnostic assignment only, never release')
    p.add_argument('--reviewer',help='curator-verified independent reviewer ID for binding; not dispatch')
    args=p.parse_args()
    if (args.packet or args.partial_packet) and not (args.reviewer or '').strip(): p.error('--packet requires --reviewer')
    run(args)
