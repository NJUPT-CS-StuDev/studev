"""Check two Android attribution phase boundaries, not timing or layer ownership."""
import argparse
import csv
import json
from pathlib import Path


def check(rows, receipt):
    expected = ['wvattr.world','wvattr.shell']
    if len(rows) != len(expected) or [r['phase'] for r in rows] != expected:
        raise ValueError('Expected one ordered world/shell pair')
    if any(r['host_process'] != 'dev.studev.worldnext.smoke' for r in rows):
        raise ValueError('Unrelated process marker')
    if int(rows[0]['host_upid']) < 1 or int(rows[0]['host_upid']) != int(rows[1]['host_upid']):
        raise ValueError('Host process instance changed')
    intervals = []
    for r in rows:
        at,dur = int(r['start_ns']),int(r['duration_ns'])
        if at < 0 or dur <= 0 or int(r['slice_id']) < 0:
            raise ValueError('Unclosed or invalid phase')
        intervals.append(dict(name=r['phase'], sliceId=int(r['slice_id']), startNs=at, endNs=at+dur))
    if intervals[0]['sliceId'] == intervals[1]['sliceId'] or intervals[0]['endNs'] >= intervals[1]['startNs']:
        raise ValueError('Phase overlap or reused trace marker')
    if (receipt.get('usable') is not True or receipt.get('worldMoved') is not True or
            receipt.get('focusLost') is not False or receipt.get('worldHiddenForShell') is not True):
        raise ValueError('Unusable host receipt')
    return dict(scope='attribution_calibration_only', phases=intervals,
                hostUpid=int(rows[0]['host_upid']), worldAttribution='unverified')


def main():
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('phases',type=Path)
    cli.add_argument('receipt',type=Path)
    args=cli.parse_args()
    try:
        with args.phases.open(encoding='utf-8-sig',newline='') as stream:
            result=check(list(csv.DictReader(stream)),json.loads(args.receipt.read_text(encoding='utf-8-sig')))
    except (ValueError, KeyError,TypeError) as e:
        cli.error(str(e))
    print(json.dumps(result,indent=2))


if __name__=='__main__':
    main()
