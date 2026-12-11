#!/usr/bin/env python3
"""Bind separate private firsthand route notes to immutable recorded evidence; never a renderer."""
import argparse
import json
from pathlib import Path

from batch import sha, write_json


def assess(status, notes, recording, route, reviewer):
    if not notes:
        return {'state':'pending-real-walk-run-fly-turn-near-far','passes':None}
    pins=status['inputs']
    if not reviewer or any(notes.get(k)!=v for k,v in
            [('job',status['job']),('reviewer',reviewer),('worldSHA256',pins['world']),
             ('engineArchiveSHA256',pins['archive']),('recordingSHA256',sha(recording)),('routeSHA256',sha(route))]):
        raise ValueError('playback evidence belongs to a different run, route, artifact or reviewer')
    # Only explicit firsthand notes can be bound; the caller verifies real playable
    # media and the actual runtime in a trusted private lane, not by parsing text.
    fields=('walk','run','fly','turn','near','far')
    for k in fields:
        row=notes.get('observations',{}).get(k,{})
        if not all(isinstance(row.get(f),str) and row[f].strip() for f in ('whatITried','whatISaw')):
            raise ValueError('missing firsthand field for '+k)
        if type(row.get('timeMs'))!=int or row['timeMs']<0:
            raise ValueError('missing recording timestamp for '+k)
    return {'state':'recording-and-observations-bound-awaiting-independent-viewing','passes':None,
            'reviewer':reviewer,'job':status['job'],'routeSHA256':notes['routeSHA256'],
            'recordingSHA256':notes['recordingSHA256'],'observations':notes['observations']}


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    for field in ('run','route','recording','notes'):p.add_argument('--'+field,type=Path,required=True)
    p.add_argument('--verified-reviewer',required=True)
    a=p.parse_args()
    data=json.loads(a.notes.read_bytes())
    result=assess(json.loads((a.run/'status.json').read_bytes()),data,a.recording,a.route,a.verified_reviewer)
    result['notesSHA256']=sha(a.notes)
    write_json(a.run/('playback-'+result['notesSHA256']+'.json'),result)
    print(result['state'])
