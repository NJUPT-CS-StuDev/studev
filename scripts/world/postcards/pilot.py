"""Capture signed postcard diagnostics with the producer's unchanged renderer. Private, no dispatch."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile

from batch import pinned, blob, sha, private_dir, write_json

from src.acquire.panorama_source import legacy_face_bytes
from src.world.review import camera, capture, gate


def get(repo, rev, key):
    return json.loads(blob(repo, rev, key))


def signed(repo, rev):
    pinned(repo, rev)
    prefix = "bindings/panoramas/"
    reg = get(repo, rev, prefix+"studies/postcard-camera-roster.json")
    ground = blob(repo, rev, prefix+"ground-visual.json")
    if hashlib.sha256(ground).hexdigest() != reg["pose_source_sha256"]:
        raise ValueError("roster's ground source changed")
    catalog = get(repo, rev, "observations/panoramas/scenes.json")["scenes"]
    assert len(catalog) == len({r["scene"] for r in catalog}) == 117
    by_scene = {c["scene"]:c for c in catalog}
    views = get(repo, rev, prefix+"views.json")["views"]
    cards = reg["postcards"]
    assert list(cards) == [r[0] for r in json.loads(Path(__file__).with_name('views.json').read_bytes())['views']]
    result = {}
    for sid, row in cards.items():
        if "camera_recipe" not in row: continue
        cfg = row["camera_recipe"]
        intent = row["framed_photo"]
        if "views_binding" in intent:
            assert intent["views_binding"] == "views.json#views."+sid
            intent = views[sid]
            assert intent["view_status"] == "framed"
        if row["pose_stage"] == "supported_pose" and row["pose_binding"] == "ground-visual.json#scenes."+sid:
            binding = json.loads(ground)["scenes"][sid]
            control_key = prefix + "visual/" + sid + ".json"
            control = blob(repo,rev,control_key)
            assert hashlib.sha256(control).hexdigest() == binding["input_sha256"]
        elif row["pose_stage"] == "supported_aerial_pose" and row["pose_binding"] == "dingshan-postcard.json#binding":
            control_key = prefix+"studies/dingshan-postcard.json"
            control = blob(repo,rev,control_key)
            proof = json.loads(control); binding = proof["binding"]
            assert proof["scene"] == sid and proof["camera_recipe"] == cfg and proof["framed_photo"] == intent
            for key, check in proof["input_files"].items():
                assert hashlib.sha256(blob(repo,rev,key)).hexdigest() == check
        else:
            continue
        assert cfg == camera.recipe(sid, binding, intent["ath"],intent["atv"],**intent["frustum"])
        result[sid] = (cfg, intent, binding, control, by_scene[sid]["face"])
    return result


def stage_reference(sid, cfg, intent, binding, control, width, source, work):
    # Both reviewed archival JPEG bytes and later PNG-picked controls come from the same private tile source.
    folder = work / sid; folder.mkdir(parents=True, exist_ok=True)
    pngs = source / sid
    for f in "frblud":
        jpg = legacy_face_bytes(pngs/(f+'.png'), width, intent['faces_sha256'][f])
        (folder/(f+'.jpg')).write_bytes(jpg)
    if sid.startswith('xl_gro_'):
        doc = json.loads(control)
        measurements = folder/'controls.json'; measurements.write_bytes(control)
        # Ground controls pin either the original stitched PNG or archival JPEG; never translate a digest.
        for ext in ('png','jpg'):
            base = pngs if ext == 'png' else folder
            actual = {f:sha(base/(f+'.'+ext)) for f in 'frblud'}
            if all(actual.get(f) == h for f,h in doc['face_sha256'].items()):
                capture.validate_controls(measurements, sid, binding, actual)
                break
        else:
            raise ValueError('measured controls do not identify either exact face representation')
    pic = camera.crop(folder, (cfg['width'],cfg['height']),cfg['ath'],cfg['atv'],cfg['vfov_deg'],cfg['cube_to_grid_rdf'])
    pic.save(folder/'reference.png')
    photo = sha(folder/'reference.png')
    if intent.get('leveled_reference_png_sha256', photo) != photo:
        raise ValueError('signed crop fingerprint mismatch')
    return folder, photo


def main():
    p = argparse.ArgumentParser(description=__doc__)
    for k in ('repo','source','work'): p.add_argument('--'+k,type=Path,required=True)
    for k in ('revision','producer'): p.add_argument('--'+k,required=True)
    p.add_argument('--scene',action='append')
    p.add_argument('--pack',type=Path); p.add_argument('--pack-sha256')
    p.add_argument('--www',type=Path);p.add_argument('--chrome',type=Path)
    a = p.parse_args(); os.umask(0o077); work = private_dir(a.work)
    pinned(a.repo,a.producer)
    for mod in (camera,capture,gate):
        assert Path(mod.__file__).read_bytes() == blob(a.repo,a.producer,'src/world/review/'+Path(mod.__file__).name)
    cards = signed(a.repo,a.revision)
    for sid in a.scene or list(cards):
        cfg, intent, binding, control, width = cards[sid]
        folder, ref = stage_reference(sid, cfg, intent, binding, control, width, a.source, work/'references')
        write_json(folder/'recipe.json',cfg)
        if a.pack:
            assert a.pack_sha256 == sha(a.pack) and a.www and a.chrome
            dest = work/a.pack_sha256/sid; dest.parent.mkdir(exist_ok=True)
            control_sha = hashlib.sha256(control).hexdigest()
            if not dest.exists():
                with tempfile.TemporaryDirectory(dir=dest.parent) as temp:
                    tmp = Path(temp)/'capture'
                    capture.capture(a.www,a.pack,cfg,tmp,str(a.chrome),folder,control_sha)
                    gate.load_frame(tmp)
                    tmp.rename(dest)
            d = gate.load_frame(dest)
            assert (d['camera'],d['pack_sha256'],d['faces_sha256'],d['ground_control_sha256'],d['reference_sha256']) == (
                cfg,a.pack_sha256,intent['faces_sha256'],control_sha,ref)
            assert d['engine_wasm_sha256'] == sha(next(a.www.glob('*/luanti.wasm')))
            assert d['launcher_sha256'] == sha(next(a.www.glob('*/launcher.js')))
            assert d['camera_overlay_sha256'] == hashlib.sha256(capture.probe_pack(cfg)).hexdigest()
        print(json.dumps(dict(scene=sid,referenceSHA256=ref,state='captured' if a.pack else 'reference-rebuilt')),flush=True)


if __name__ == '__main__':
    if not __debug__: raise SystemExit('enable evidence assertions; -O is unsupported')
    main()
