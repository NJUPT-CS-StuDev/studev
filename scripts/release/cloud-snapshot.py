"""Expand the exact public snapshot artifact produced alongside the native Windows binary."""
from pathlib import Path, PurePosixPath
import hashlib, json, sys, tarfile, zipfile
from datetime import datetime
archive, expected = sys.argv[1:3]
with tarfile.open(archive, 'r:', encoding='utf-8') as t:
    for m in t:
        name=m.name.rstrip('/')
        parts=PurePosixPath(name).parts
        exact={'.data/campus-release.json','scripts/parity/golden.json','node_modules/.cache/parity/navigation.json'}
        if not (m.isfile() or m.isdir()) or name.startswith('/') or '..' in parts or '/'.join(parts)!=name or any(':' in part or chr(92) in part for part in parts) or not (name.startswith('public/') or name in exact):
            raise ValueError('unexpected public resource path')
    t.extractall('.', filter='data')
snap=json.loads(Path('.data/campus-release.json').read_text('utf-8'))
other=json.loads(Path(expected).read_text('utf-8'))
if snap != other: raise ValueError('Android and Windows did not use the same published campus snapshot')
campus=json.loads(Path('product.json').read_text('utf-8'))['campus']['id']
graph=Path('public',snap['map_base'].lstrip('/'),campus,'network.json')
if hashlib.sha256(graph.read_bytes()).hexdigest() != json.loads(Path('node_modules/.cache/parity/navigation.json').read_text('utf-8'))['graphSha']:
    raise ValueError('campus UTF-8 path or graph differs from parity fixture')
if len(sys.argv)>3:
    with zipfile.ZipFile(sys.argv[3]) as z:
        projected={k:v for k,v in snap.items() if k not in ('all','offline','core')}
        projected['formats']={k:snap['formats'][k] for k in ('search','twin','wayfind')}
        bundled=json.loads(z.read('release.json').decode('utf-8-sig'))
        # PowerShell JSON round-trips ISO dates (e.g. .000Z -> Z). Compare instants, never omit the timestamp.
        for manifest in [bundled,projected]:
            stamp=datetime.fromisoformat(manifest['built_at'].replace('Z','+00:00'))
            if stamp.tzinfo is None: raise ValueError('campus build timestamp lacks an offset')
            manifest['built_at']=stamp
        if bundled!=projected: raise ValueError('compiled Windows campus snapshot differs')
