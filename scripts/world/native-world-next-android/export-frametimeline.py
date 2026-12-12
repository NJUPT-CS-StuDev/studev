"""Run the offline FrameTimeline diagnostics; never emit world FPS."""
import argparse
from collections import Counter
import csv
import hashlib
import io
import json
from pathlib import Path
import subprocess


def query(tool, trace, sql_path):
    return subprocess.check_output([tool, 'query', '--format', 'csv', '-f', str(sql_path), str(trace)],
                                   encoding='utf-8')


def sha256(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024*1024), b''):
            digest.update(block)
    return digest.hexdigest()


def read_csv(text):
    return list(csv.DictReader(io.StringIO(text)))


def summarize(frame_data, stats_data):
    frames = read_csv(frame_data)
    counters = read_csv(stats_data)
    loss_names = ('traced_buf_trace_writer_packet_loss','traced_buf_chunks_overwritten',
                  'traced_buf_chunks_discarded')
    seen = {r['name'] for r in counters}
    nonzero = [dict(row, value=int(row['value'])) for row in counters if int(row['value']) != 0]
    missing = sorted(set(loss_names) - seen)
    return dict(scope='frametimeline_diagnostics_only', worldAttribution='unverified',
                rowCount=len(frames), rowKinds=dict(Counter(r['row_kind'] for r in frames)),
                dispositions=dict(Counter(r['disposition'] for r in frames)),
                positiveJoinCandidates=sum(bool(r['joined_display_slice_id'].strip()) and
                    r['joined_display_slice_id'] not in ('[NULL]','NULL') for r in frames),
                loss=dict(status='indicated' if nonzero else 'counters_missing' if missing else 'no_loss_indicated',
                          counterRows=len(counters), missingExpected=missing, nonzero=nonzero))


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('trace', type=Path)
    p.add_argument('output', type=Path)
    p.add_argument('--processor', default='trace_processor')
    a = p.parse_args()
    root = Path(__file__).resolve().parent
    frame_data=query(a.processor,a.trace,root/'frametimeline-diagnostics.sql')
    stats_data=query(a.processor,a.trace,root/'frametimeline-loss.sql')
    report=summarize(frame_data,stats_data)
    report['traceSha256']=sha256(a.trace)
    report['processor']=subprocess.check_output([a.processor,'--version'],encoding='utf-8').splitlines()[0]
    a.output.mkdir()
    (a.output/'actual-frames.csv').write_text(frame_data,encoding='utf-8')
    (a.output/'loss-counters.csv').write_text(stats_data,encoding='utf-8')
    (a.output/'summary.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8')
    print(json.dumps(report))


if __name__ == '__main__':
    main()
