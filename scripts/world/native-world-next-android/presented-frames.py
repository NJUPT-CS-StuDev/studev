"""Analyze normalized WebView→SurfaceFlinger presentation evidence offline."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import statistics


def ns(value):
    # Booleans and sub-nanosecond floating point values are not trace times.
    return type(value) is int and value >= 0


def identifier(value):
    return isinstance(value, str) and bool(value.strip())


def need(ok, reason):
    if not ok:
        raise ValueError(reason)


def score(data, trace_sha256=None):
    need(data.get('schema') == 1, 'unknown evidence schema')
    scope = data['scope']
    need(scope in ('synthetic', 'device'), 'unknown capture scope')
    window = data['window']
    start, end = window['startNs'], window['endNs']
    need(ns(start) and ns(end) and start < end and window['phase'] in ('static', 'walk'), 'invalid scoring window')
    capture = data['capture']
    lo, hi = capture['startNs'], capture['endNs']
    need(ns(lo) and ns(hi) and lo < hi, 'invalid capture window')
    layer = data['content']
    result = dict(scope=scope, phase=window['phase'], status='unverified',
                  counts={}, confirmed=[], intervalsNs=[], metrics=None, reasons=[])
    reasons = result['reasons']
    if scope == 'device':
        need(trace_sha256 is not None and trace_sha256 == capture.get('traceSha256'), 'raw trace hash not verified')
        need(identifier(capture.get('webViewProvider')) and identifier(capture.get('extractor')),
             'missing provider or extractor identity')
    if capture.get('clock') != 'trace_ns' or not lo <= start < end <= hi:
        reasons.append('window_or_clock_unverified')
    loss = capture.get('loss')
    if loss != 'none':
        reasons.append('trace_loss' if loss == 'detected' else 'trace_loss_unverified')
    if capture.get('coverage') != 'complete':
        reasons.append('coverage_unverified')
    layer_key = tuple(layer.get(key) for key in ('layerId', 'ownerUpid', 'generation'))
    target_display = layer.get('displayId')
    if (layer.get('role') != 'world' or
            not all(identifier(v) for v in (*layer_key, target_display)) or
            not identifier(layer.get('worldChangeWitness')) or not identifier(layer.get('shellControlWitness')) or
            layer['worldChangeWitness'] == layer['shellControlWitness']):
        reasons.append('content_attribution_unverified')

    stats = Counter()
    displays = {}
    for row in data['displays']:
        need(all(identifier(row.get(k)) for k in ('id', 'token', 'source')) and ns(row.get('timeNs')),
             'invalid display evidence')
        if row['id'] != target_display or row['source'] != 'sf-actual-display':
            continue
        t = row['timeNs']
        need(lo <= t < hi, 'display outside capture')
        token = row['token']
        if token in displays and displays[token] != t:
            reasons.append('contradictory_display_token')
        displays[token] = t

    joins = {}
    drops = set()
    feedback = set()
    for row in data['surface']:
        t, state, frame = row.get('timeNs'), row.get('state'), row.get('frameId')
        need(ns(t) and lo <= t < hi and state in ('joined', 'dropped', 'feedback') and identifier(frame),
             'invalid content evidence')
        if tuple(row.get(k) for k in ('layerId', 'ownerUpid', 'generation')) != layer_key:
            if start <= t < end:
                stats['otherLayerRows'] += 1
                if row.get('layerId') == layer.get('layerId') and layer.get('layerId') is not None:
                    reasons.append('content_identity_changed')
            continue
        source = row.get('source')
        if state == 'feedback':
            # Synthetic/latch-time Chromium feedback has no authority here.
            if start <= t < end:
                feedback.add(frame)
            continue
        if state == 'dropped':
            if source != 'sf-explicit-drop':
                if start <= t < end:
                    reasons.append('drop_evidence_unverified')
            elif start <= t < end:
                drops.add(frame)
            continue
        if row.get('displayId') != target_display:
            continue
        token = row.get('displayToken')
        need(identifier(token), 'missing display token in joined row')
        display_time = displays.get(token)
        if source not in ('sf-layer-join', 'sf-webview-chain') or display_time is None or display_time < t:
            # A missing join in the lead-in may in fact present in-window.
            if t < end or (display_time is not None and start <= display_time < end):
                reasons.append('display_join_unverified')
            continue
        if token in joins:
            if joins[token] != frame:
                reasons.append('contradictory_content_join')
            elif start <= display_time < end:
                stats['duplicateJoinRows'] += 1
        joins[token] = frame

    # Initialize through the lead-in: a held pre-window frame doesn't become
    # a new world update just because the shell composites it again in-window.
    if scope == 'device' and not any(displays[token] < start for token in joins):
        reasons.append('content_lead_in_unverified')
    if drops.intersection(joins.values()):
        reasons.append('dropped_and_presented')
    seen = set()
    points = []
    for token, frame in sorted(joins.items(), key=lambda kv: displays[kv[0]]):
        t = displays[token]
        if t >= end:
            break
        if frame in seen:
            if start <= t:
                stats['recompositedContentRows'] += 1
            continue
        seen.add(frame)
        if start <= t:
            if points and points[-1]['timeNs'] == t:
                reasons.append('ambiguous_simultaneous_presentation')
            points.append(dict(displayToken=token, frameId=frame, timeNs=t))
    # Join/drop counts are descriptive; a feedback-only row never proves a drop.
    stats['confirmedUpdates'] = len(points)
    stats['explicitDroppedFrames'] = len(drops)
    stats['feedbackOnlyFrames'] = len(feedback - seen - drops)
    result['counts'] = dict(stats)
    if len(points) < 2:
        reasons.append('insufficient_confirmed_updates')
    result['reasons'] = sorted(set(reasons))
    if result['reasons']:
        return result
    times = [row['timeNs'] for row in points]
    intervals = [b-a for a,b in zip(times,times[1:])]
    p95 = sorted(intervals)[(95*len(intervals)+99)//100-1]
    result.update(status='fixture_pass' if scope == 'synthetic' else 'attributed',
                  confirmed=points, intervalsNs=intervals,
                  metrics=dict(windowNs=end-start, updatesPerSecond=len(times)*1e9/(end-start),
                               presentToPresentHz=len(intervals)*1e9/(times[-1]-times[0]),
                               intervalMedianNs=statistics.median(intervals), intervalP95Ns=p95,
                               intervalWorstNs=max(intervals)))
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('evidence', type=Path)
    parser.add_argument('--trace', type=Path, help='required raw trace for device-mode checksum')
    args = parser.parse_args()
    trace_sha = None
    if args.trace:
        h = hashlib.sha256()
        with args.trace.open('rb') as stream:
            for chunk in iter(lambda: stream.read(1024*1024), b''):
                h.update(chunk)
        trace_sha = h.hexdigest()
    try:
        result = score(json.loads(args.evidence.read_text(encoding='utf-8')), trace_sha)
    except (ValueError, KeyError, TypeError) as exc:
        parser.error(str(exc))
    print(json.dumps(result, indent=2))
    return 2 if result['status'] == 'unverified' else 0


if __name__ == '__main__':
    raise SystemExit(main())
