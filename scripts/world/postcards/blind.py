#!/usr/bin/env python3
"""Private offline pair packets and response binding. No network or reviewer dispatch."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import secrets
import tempfile
import zipfile

from PIL import Image


def digest(b):
    return hashlib.sha256(b).hexdigest()


def jbytes(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode()


def pair(frame, reverse):
    import io
    images=[]
    for key in ('reference','game'):
        with Image.open(frame/(key+'.png')) as src:
            # Deliberately discard EXIF/text/ICC, thumbnails and original names.
            img=src.convert('RGB')
            images.append(Image.frombytes('RGB', img.size, img.tobytes()))
    if images[0].size != images[1].size: raise ValueError('source rasters differ')
    if reverse: images.reverse()
    w,h=images[0].size
    canvas=Image.new('RGB',(w*2,h))
    for i,im in enumerate(images): canvas.paste(im,(i*w,0))
    out=io.BytesIO()
    canvas.save(out, format='PNG')
    return out.getvalue()


def prepare(root, job, frames, reviewer, presentation, partial=False):
    if (not (1<=len(frames)<=20) or (not partial and len(frames)!=20)
            or len({s for s,_,_ in frames})!=len(frames) or not (reviewer or '').strip()):
        raise ValueError('complete verified capture set and assigned independent reviewer required')
    if (root/'review').exists(): raise ValueError('review already staged; do not replace an issued assignment')
    with tempfile.TemporaryDirectory(dir=root, prefix='.review-') as tmp:
        stage=Path(tmp)/'stage'; stage.mkdir(mode=0o700)
        rows={}; manifest=[]
        candidates=list(frames); secrets.SystemRandom().shuffle(candidates)
        with zipfile.ZipFile(stage/'reviewer.zip','x') as z:
            for scene,frame,hashes in candidates:
                for key,name in [('game','game.png'),('reference','reference.png'),('capture','capture.json')]:
                    if digest((frame/name).read_bytes()) != hashes[key]: raise ValueError('frame changed before packet')
                token=secrets.token_hex(12); reverse=bool(secrets.randbelow(2))
                if token in rows: raise ValueError('neutral ID collision')
                image=pair(frame,reverse); sh=digest(image)
                # Fixed ZIP timestamps, no image labels, paths, original metadata or guide.
                z.writestr(zipfile.ZipInfo(token+'.png', (2000,1,1,0,0,0)),image)
                rows[token]=dict(scene=scene,gameFirst=reverse,pair=sh,**hashes)
                manifest.append({'id':token,'imageSHA256':sh})
            z.writestr(zipfile.ZipInfo('pairs.json',(2000,1,1,0,0,0)),jbytes(manifest))
        key={'schema':1,'registered':20,'target':16,'partial':partial,'presentation':presentation,'job':job,'reviewer':reviewer.strip(),'packetSHA256':digest((stage/'reviewer.zip').read_bytes()),
             'pairs':rows}
        (stage/'curator-only.json').write_bytes(jbytes(key))
        stage.rename(root/'review')
    # Only reviewer.zip is suitable for an explicitly authorized private recipient.
    return key


def bind(root, reply, authenticated_reviewer, attestation):
    key=json.loads((root/'curator-only.json').read_bytes())
    if digest((root/'reviewer.zip').read_bytes())!=key['packetSHA256']:
        raise ValueError('packet differs from issued assignment')
    if not authenticated_reviewer or authenticated_reviewer!=key['reviewer']:
        raise ValueError('actual reviewer differs from the assigned identity')
    if reply.get('packetSHA256')!=key['packetSHA256'] or reply.get('reviewer')!=authenticated_reviewer:
        raise ValueError('reply reviewer or packet hash mismatch')
    # This record is supplied by the trusted curator/runner, not inside the blind reply.
    # Checking fields does not authenticate a runner; authenticated delivery is external.
    if (attestation.get('packetSHA256') != key['packetSHA256'] or attestation.get('reviewer')!=authenticated_reviewer
        or attestation.get('independent') is not True or not isinstance(attestation.get('model'),str)
        or 'astra' not in attestation['model'].lower() or not (attestation.get('visionRunRef') or '').strip()
        or not isinstance(attestation.get('openedPairSHA256'),list)):
        raise ValueError('trusted independent visual review receipt missing')
    expected=key['pairs']; seen=set(); evaluations=[]
    with zipfile.ZipFile(root/'reviewer.zip') as z:
        rows=json.loads(z.read('pairs.json'))
        if len(rows)!=len(expected) or {r['id']:r['imageSHA256'] for r in rows}!={k:v['pair'] for k,v in expected.items()}:
            raise ValueError('curator key no longer describes this packet')
    if not isinstance(reply.get('answers'),list):raise ValueError('answers list required')
    for a in reply['answers']:
        code=a['id']; source=expected.get(code)
        if code in seen or not source or source['pair']!=a.get('imageSHA256'):
            raise ValueError('duplicate, unknown or mismatched pair')
        if source['pair'] not in attestation['openedPairSHA256']:
            raise ValueError('runner did not attest viewing this exact pair')
        if not isinstance(a.get('firsthandObservation'),str) or not a['firsthandObservation'].strip():
            raise ValueError('firsthand free-text observation required before scoring')
        seen.add(code)
        if not isinstance(a.get('identifiedPlace'),str) or not a['identifiedPlace'].strip():
            raise ValueError('a free place identification or explicit unknown is required')
        if a.get('likeness') not in ('recognizable','unrecognizable','uncertain'):
            raise ValueError('explicit likeness judgement required')
        if not isinstance(a.get('differences'),list) or not a['differences'] or not all(
            isinstance(s,str) and s.strip() for s in a['differences']):
            raise ValueError('explicit observed differences required')
        evaluations.append({**a, 'scene':source['scene'],'captureSHA256':source['capture'],
                            'gameSHA256':source['game'],'referenceSHA256':source['reference']})
    return {'schema':1,'job':key['job'],'packetSHA256':key['packetSHA256'],'reviewer':authenticated_reviewer,
            'checkedAnswers':len(seen),'unansweredInPacket':len(expected)-len(seen),
            'unreviewedOfTwenty':20-len(seen),'target':16,'registered':20,'reviewReceiptSHA256':digest(jbytes(attestation)),
            'reviewerModel':attestation['model'],'routePlayback':'pending-real-walk-run-fly-turn-near-far',
            'presentation':key['presentation'],'eligibleForReleaseAppearance':False,
            'identityAdjudication':'pending-independent-curator','passes':None,'answers':evaluations}


if __name__=='__main__':
    # The caller authenticates the response channel. A name typed in JSON is not a signature.
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--review',type=Path,required=True);p.add_argument('--response',type=Path,required=True)
    p.add_argument('--verified-reviewer',required=True)
    p.add_argument('--runner-receipt',type=Path,required=True,help='trusted independent dispatch receipt, never provided to reviewer')
    a=p.parse_args();os.umask(0o077)
    receipt=bind(a.review,json.loads(a.response.read_bytes()),a.verified_reviewer,json.loads(a.runner_receipt.read_bytes()))
    receipt['responseSHA256']=digest(a.response.read_bytes())
    with (a.review/('bound-'+receipt['responseSHA256']+'.json')).open('xb') as fp: fp.write(jbytes(receipt))
    print(json.dumps({k:receipt[k] for k in ('checkedAnswers','unanswered','identityAdjudication','passes')}))
