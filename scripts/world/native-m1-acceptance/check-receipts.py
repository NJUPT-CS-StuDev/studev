"""Check the admissibility of locked M1 native receipts, not a release approval."""
from bisect import bisect_right
from collections import Counter, defaultdict
import argparse
import json
from pathlib import Path
import re
import statistics

LOCK_FIELDS = {'webSha':40,'manifestSha256':64,'sceneArchiveSha256':64,'routeSha256':64}
FRAME_SOURCE = {'windows':'webview2_world_display_join','android':'surfaceflinger_webview_display_join'}
DEVICE_CLASS = {'windows':'desktop','android':'midrange_phone'}
NS = 1_000_000_000


def integer(v):
    return type(v) is int and v >= 0


def hex_id(v, n=64):
    return isinstance(v,str) and re.fullmatch('[0-9a-f]{'+str(n)+'}',v) is not None


def valid_lock(lock):
    return isinstance(lock,dict) and all(hex_id(lock.get(k),n) for k,n in LOCK_FIELDS.items())


def has_text(v):
    return isinstance(v,str) and bool(v.strip())


def pair(v):
    return isinstance(v,list) and len(v)==2 and all(integer(n) and n>0 for n in v)


def cadence(walk):
    """Return true present-to-present timing and minimum 10 s update count."""
    start,end = (walk.get(k) for k in ('startNs','endNs'))
    frames = walk.get('presentNs')
    if not (integer(start) and integer(end) and end-start>=60*NS and isinstance(frames,list)
            and len(frames)>=2 and all(integer(t) and start<=t<=end for t in frames)):
        raise ValueError('incomplete_scored_walk')
    intervals=[b-a for a,b in zip(frames,frames[1:])]
    if min(intervals)<=0:
        raise ValueError('duplicate_or_unordered_presents')
    width=10*NS
    # The count over (t,t+10s] only decreases when its left edge
    # crosses a presentation; also evaluate both boundaries.
    edges=[start,end-width,*[t for t in frames if start<t<end-width]]
    count=min(bisect_right(frames,t+width)-bisect_right(frames,t) for t in edges)
    return dict(presents=len(frames),walkDurationNs=end-start,medianNs=statistics.median(intervals),
                p95Ns=sorted(intervals)[(95*len(intervals)+99)//100-1],
                worstNs=max(intervals),worst10sFps=count/10)


def validate_plan(plan):
    if (plan.get('schema')!=1 or plan.get('scope')!='m1_native' or not valid_lock(plan.get('lock')) or
            not isinstance(plan.get('cases'),list)):
        raise ValueError('Expected an explicit M1 lock and case matrix')
    cases={}
    for c in plan['cases']:
        k=c.get('id')
        p=c.get('platform')
        if (not has_text(k) or k in cases or p not in FRAME_SOURCE or
                c.get('requested') not in ('auto','webgpu','webgl2') or c.get('actual') not in ('webgl2','webgpu') or
                (c['requested']!='auto' and c['requested']!=c['actual']) or
                not has_text(c.get('deviceKey')) or not pair(c.get('buffer')) or not pair(c.get('viewportCss')) or
                c.get('delivery') not in ('release_https','release_equivalent_https','loopback_fixture')):
            raise ValueError('Invalid device/backend/viewport/delivery case')
        cases[k]=c
    if any(not any(c['platform']==p and c['requested']=='auto' for c in cases.values()) for p in FRAME_SOURCE):
        raise ValueError('Auto case required for each client; forced cases are separately identified')
    return cases


def boundary_reasons(plan,case,s):
    out=[]
    if s.get('hostKind')!='physical_device':
        out.append('not_physical_device')
    if s.get('evidenceKind')!='m1_native_device':
        out.append('wrong_evidence_scope')
    declared=s.get('lock')
    if not isinstance(declared,dict) or any(declared.get(k)!=v for k,v in plan['lock'].items()):
        out.append('build_pack_or_route_lock_mismatch')
    if (s.get('platform')!=case['platform'] or s.get('deviceKey')!=case['deviceKey'] or
            s.get('deviceClass')!=DEVICE_CLASS[case['platform']] or not has_text(s.get('osBuild')) or
            not has_text(s.get('providerVersion')) or not hex_id(s.get('deviceReceiptSha256'))):
        out.append('device_or_provider_unqualified')
    if s.get('requested')!=case['requested'] or s.get('actual')!=case['actual']:
        out.append('backend_mismatch_or_fallback')
    if s.get('buffer')!=case['buffer'] or s.get('viewportCss')!=case['viewportCss']:
        out.append('viewport_or_buffer_mismatch')
    if (s.get('delivery')!=case['delivery'] or s.get('coldCache') is not True or
            (s.get('delivery')=='release_equivalent_https' and not hex_id(s.get('deliveryEquivalenceSha256')))):
        out.append('delivery_or_cache_mismatch')
    return out


def examine(plan,case,s):
    out=boundary_reasons(plan,case,s)
    if out:
        return dict(status='unverified',reasons=out)
    display=s.get('display') or {}
    startup=s.get('startup') or {}
    network=s.get('network') or {}
    walk=s.get('walk') or {}
    if (display.get('source')!=FRAME_SOURCE[case['platform']] or
            display.get('traceLoss')!='none' or display.get('coverage')!='complete' or
            display.get('visibleWorld') is not True or not hex_id(display.get('traceSha256')) or
            not has_text(display.get('witness'))):
        out.append('world_presentation_not_attributed')
    milestones=[startup.get(k) for k in ('navigationNs','firstWorldPresentNs','firstInputNs','firstMoveNs','nearbyReadyNs','downloadCutoffNs')]
    if not all(integer(v) for v in milestones):
        out.append('missing_startup_milestone')
    else:
        nav,first,key,move,near,cut=milestones
        motion=startup.get('firstMoveMillimeters')
        if not (nav<first<=cut and nav<=key<=move and nav<=near<=cut and integer(motion) and motion>=50):
            out.append('invalid_startup_chronology_or_motion')
    bytes_=[network.get(k) for k in ('atFirstPresentBytes','atFirstMoveBytes','atNearbyReadyBytes','firstDownloadBytes')]
    network_ok=(network.get('basis')=='reconciled_encoded_body' and hex_id(network.get('ledgerSha256'))
                and all(integer(n) for n in bytes_) and bytes_[-1]>0)
    if network_ok and all(integer(v) for v in milestones):
        cuts = sorted(zip((first,move,near,cut),bytes_))
        network_ok=all(a[1]<=b[1] and (a[0]!=b[0] or a[1]==b[1]) for a,b in zip(cuts,cuts[1:]))
    if not network_ok:
        out.append('cold_transfer_not_reconciled')
    if walk.get('routeVerified') is not True or not hex_id(walk.get('evidenceSha256')):
        out.append('route_not_verified')
    try:
        cadence_report=cadence(walk)
    except ValueError as e:
        out.append(str(e))
    if out:
        return dict(status='unverified',reasons=out)
    metrics=dict(firstWorldPresentNs=first-nav,firstMoveNs=move-nav,keyToMoveNs=move-key,
                 nearbyReadyNs=near-nav,firstDownloadBytes=bytes_[-1],**cadence_report)
    if case['platform']=='windows' and first-nav>5*NS:
        out.append('desktop_first_frame_over_5s')
    if case['platform']=='android' and cadence_report['worst10sFps']<30:
        out.append('android_stable_fps_below_30')
    if s['delivery']!='loopback_fixture' and bytes_[-1]>30_000_000:
        out.append('first_download_over_30mb')
    if s['delivery']=='loopback_fixture':
        return dict(status='diagnostic_only',reasons=out+['loopback_not_release_delivery'],metrics=metrics)
    return dict(status='out_of_bounds' if out else 'within_bounds',reasons=out,metrics=metrics)


def check(plan,bundle):
    cases=validate_plan(plan)
    items=bundle.get('runs')
    if bundle.get('schema')!=1 or not isinstance(items,list):
        raise ValueError('Expected receipt schema 1 and a run list')
    run_ids=Counter(s.get('captureId') for s in items)
    trace_ids=Counter((s.get('display') or {}).get('traceSha256') for s in items)
    grouped=defaultdict(list)
    for s in items:
        case=cases.get(s.get('caseId'))
        cid=s.get('captureId')
        if case is None:
            raise ValueError('Receipt does not reference a locked case')
        result=examine(plan,case,s)
        trace=(s.get('display') or {}).get('traceSha256')
        if not has_text(cid) or run_ids[cid]!=1 or (hex_id(trace) and trace_ids[trace]!=1):
            result=dict(status='unverified',reasons=result['reasons']+['missing_or_reused_capture'])
        grouped[case['id']].append(dict(captureId=cid,**result))
    matrix={}
    for k in cases:
        runs=grouped[k]
        complete=len(runs)>=3 and all(r['status']=='within_bounds' for r in runs)
        matrix[k]=dict(status='ready_for_human_review' if complete else 'incomplete',
                       reasons=[] if len(runs)>=3 else ['fewer_than_three_cold_runs'],runs=runs)
    return dict(scope='m1_native_evidence_review_only', releaseDecision='not_assessed',cases=matrix)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('plan',type=Path)
    parser.add_argument('receipts',type=Path)
    args=parser.parse_args()
    try:
        value=check(*(json.loads(p.read_text(encoding='utf-8-sig')) for p in (args.plan,args.receipts)))
    except (ValueError,TypeError,KeyError,AttributeError) as e:
        parser.error(str(e))
    print(json.dumps(value,indent=2))
    return 0 if all(c['status']=='ready_for_human_review' for c in value['cases'].values()) else 2


if __name__=='__main__':
    raise SystemExit(main())
