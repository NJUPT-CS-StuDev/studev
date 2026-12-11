"""Offline three-pass visual compass. Only game pixels ever enter reviewer folders."""
import argparse
import collections
import json
from pathlib import Path
import os
import secrets
from PIL import Image

from batch import blob, pinned, sha, private_dir, write_json
from src.world.review.gate import load_frame


def game(src, dst):
    with Image.open(src) as im:
        rgb = im.convert('RGB')
        Image.frombytes('RGB',rgb.size,rgb.tobytes()).save(dst, format='PNG')


def choices(rows):
    rng = secrets.SystemRandom(); rows = list(rows); rng.shuffle(rows)
    assert len(rows) == len({r['scene'] for r in rows}) == 117
    counter = collections.Counter((r['campus'],r['title']) for r in rows)
    names = {}; key = {}
    for i,r in enumerate(rows,1):
        s = r['scene']; name = r['campus']+' · '+r['title']
        if counter[(r['campus'],r['title'])] > 1:
            time = s.rsplit('_',1)[-1]
            if time not in ('day','night'): raise ValueError('ambiguous catalog label')
            name += '（'+{'day':'日景','night':'夜景'}[time]+'）'
        code = '%03d'%i; names[code] = name; key[s] = code
    assert len(set(names.values())) == 117
    return names, key


def issue(a):
    root = private_dir(a.out); keyfile = root/'curator-only.json'
    pinned(a.repo,a.revision)
    if keyfile.exists() or (root/'recognition').exists(): raise FileExistsError('issue a fresh private assignment')
    if a.before == a.after: raise ValueError('baseline and candidate are the same pack')
    names, lookup = choices(json.loads(blob(a.repo,a.revision,'observations/panoramas/scenes.json'))['scenes'])
    reg = json.loads(blob(a.repo,a.revision,'bindings/panoramas/studies/postcard-camera-roster.json'))['postcards']
    cards = [(s,c) for s,c in reg.items() if c.get('camera_recipe')]; secrets.SystemRandom().shuffle(cards)
    dest = root/'recognition'; dest.mkdir()
    write_json(dest/'117.json',names)
    key = {}; unavailable = {}
    for sid,c in cards:
        folder = a.frames/a.after/sid
        if not (folder/'capture.json').exists(): unavailable[sid] = 'candidate frame not available'; continue
        current = load_frame(folder)
        if current['camera'] != c['camera_recipe'] or current['pack_sha256'] != a.after:
            raise ValueError('unverified candidate camera or pack')
        code = secrets.token_hex(6); outfile=dest/(code+'.png')
        game(folder/'game.png',outfile)
        key[code] = dict(scene=sid,choice=lookup[sid],image=sha(outfile),game=current['game_sha256'],
                         capture=sha(folder/'capture.json'))
    write_json(keyfile,dict(assignedDot=a.reviewer,registered=20,target=16,expectedCards=key,unavailable=unavailable,
               before=a.before,after=a.after,bindings=a.revision,catalogSHA256=sha(dest/'117.json')))
    return dict(available=len(key),registered=20,state='staged-not-sent')


def compare(a):
    root = private_dir(a.out); rec = json.loads((root/'curator-only.json').read_bytes())
    if rec['assignedDot'] != a.reviewer or rec['bindings'] != a.revision:
        raise ValueError('not the same immutable assignment')
    response = json.loads(a.response.read_bytes()); cards=rec['expectedCards']
    for code,k in cards.items():
        row=response['answers'][code]; assert row['imageSHA256'] == k['image']
        assert row['choice'] == 'unknown' or row['choice'] in json.loads((root/'recognition'/'117.json').read_bytes())
    assert set(response['answers'])==set(cards)
    if sha(root/'recognition'/'117.json') != rec['catalogSHA256']: raise ValueError('choice catalog changed')
    dest=root/'comparison'; dest.mkdir(exist_ok=False); keys={}; receipts={}
    for rcode,k in cards.items():
        sid = k['scene']; latest=a.frames/rec['after']/sid; prior=a.frames/rec['before']/sid
        if not (prior/'capture.json').exists(): continue
        if sha(latest/'capture.json') != k['capture']: raise ValueError('issued frame changed')
        new=load_frame(latest); old=load_frame(prior)
        if new['game_sha256'] != k['game'] or (old['pack_sha256'],new['pack_sha256']) != (rec['before'],rec['after']):
            raise ValueError('pack mismatch')
        for field in ('camera','reference_sha256','faces_sha256','engine_wasm_sha256','launcher_sha256',
                      'camera_overlay_sha256','ground_control_sha256','browser_version'):
            if new[field] != old[field]: raise ValueError('A/B differs in '+field)
        code=secrets.token_hex(6); folder=dest/code; folder.mkdir()
        swap=bool(secrets.randbits(1)); sides=(latest,prior) if swap else (prior,latest)
        for label,path in zip(('left','right'),sides): game(path/'game.png',folder/(label+'.png'))
        # No place is given until the recognition answer is sealed. Only a local reconstruction
        # instruction and its digests are appropriate for round two; never copy the photo.
        write_json(folder/'local-reference.json',dict(camera=new['camera'],facesSHA256=new['faces_sha256'],
                   referenceSHA256=new['reference_sha256'],bindings=a.revision))
        keys[code]=dict(scene=sid,newSide='left' if swap else 'right',recognition=rcode,
                        oldCapture=sha(prior/'capture.json'),newCapture=k['capture'])
        receipts[code]={side:sha(folder/(side+'.png')) for side in ('left','right')}
    write_json(root/'comparison-curator-only.json',dict(answerSHA256=sha(a.response),sides=keys,
              assignedDot=a.reviewer,frames=receipts))
    return dict(available=len(keys),state='staged-not-sent')


if __name__=='__main__':
    if not __debug__: raise SystemExit('enable evidence assertions; -O is unsupported')
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('phase',choices=['recognition','comparison'])
    for field in ('out','frames','repo'):p.add_argument('--'+field,type=Path,required=True)
    for field in ('revision','reviewer'):p.add_argument('--'+field,required=True)
    p.add_argument('--before');p.add_argument('--after');p.add_argument('--response',type=Path)
    a=p.parse_args();os.umask(0o077)
    if a.phase=='recognition' and (not a.before or not a.after):p.error('recognition needs both pack fingerprints')
    if a.phase=='comparison' and not a.response:p.error('seal the actual recognition answers before comparison')
    print(json.dumps((issue if a.phase=='recognition' else compare)(a)))
